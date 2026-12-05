import * as semver from "semver";
import { stringify } from "yaml";

import { FflateBundleArchive } from "../adapters/bundle-zip.js";
import { Artifact } from "../domain/artifact.js";
import { ArtifactVersion } from "../domain/artifact-version.js";
import { Dependency } from "../domain/dependency.js";
import { DependencyResolutionRun } from "../domain/dependency-resolution-run.js";
import { hashDraftContent } from "../domain/draft.js";
import { DomainError } from "../domain/errors.js";
import {
  PEARLHUB_BUNDLE_FORMAT_VERSION,
  assertSafeArchivePath,
  hashText,
  makeSafeBundleFilename,
  parseCompletePearlSnapshot,
  type PortableBundleFile,
  type PortableBundleManifest,
  type PortableBundleModel,
} from "../domain/portable-bundle.js";
import {
  hashResolutionManifest,
  RESOLUTION_MANIFEST_VERSION,
  RESOLUTION_POLICY_VERSION,
  type ResolutionManifest,
  type ResolutionManifestDependency,
} from "./source-version-dependency-resolution.js";
import type {
  ArtifactRepository,
  ArtifactVersionRepository,
  DependencyRepository,
  DependencyResolutionRunRepository,
  ResolutionArtifactLockRepository,
} from "../ports/repositories.js";
import type { BundleArchiveEntry, BundleArchivePort } from "../ports/export.js";
import type { AccessPolicy } from "./services.js";

export interface BundleExportResult {
  filename: string;
  archive: Uint8Array;
}

export interface PublicCompositionManifest {
  format: "pearlhub-public-manifest";
  formatVersion: 1;
  source: {
    artifactId: string;
    name: string;
    slug: string;
    artifactVersionId: string;
    version: string;
    contentHash: string;
    skill: { url: string };
  };
  resolution: {
    runId: string;
    manifestVersion: number;
    resolverPolicyVersion: string;
    manifestHash: string;
    dependencies: Array<{
      targetArtifactId: string;
      declaredRange: string;
      resolvedArtifactVersionId: string;
      resolvedVersion: string;
      resolvedContentHash: string;
      skillUrl: string;
    }>;
  };
}

export class PortableBundleService {
  constructor(
    private readonly artifacts: ArtifactRepository & ResolutionArtifactLockRepository,
    private readonly versions: ArtifactVersionRepository,
    private readonly dependencies: DependencyRepository & DependencyResolutionRunRepository,
    private readonly access: AccessPolicy,
    private readonly archive: BundleArchivePort = new FflateBundleArchive(),
  ) {}

  async execute(input: {
    actorId: string | null;
    artifactId: string;
    version: string;
    runId: string;
  }): Promise<BundleExportResult> {
    const model = await this.buildModel(input);
    const entries: BundleArchiveEntry[] = [
      { path: "pearl.yaml", content: stringify(model.manifest, { sortMapEntries: true }) },
      ...model.files,
    ];
    const archive = await this.archive.create(entries);
    if (archive.byteLength > 64 * 1024 * 1024) {
      throw new DomainError("INVALID_REQUEST", "The Bundle archive exceeds the supported size limit.");
    }
    return { filename: model.filename, archive };
  }

  async buildModel(input: {
    actorId: string | null;
    artifactId: string;
    version: string;
    runId: string;
  }): Promise<PortableBundleModel> {
    const sourceArtifact = await this.artifacts.findById(input.artifactId);
    if (!sourceArtifact) throw new DomainError("ARTIFACT_NOT_FOUND", "Source Artifact was not found.");
    await this.authorizeSourceRead(input.actorId, sourceArtifact);

    const sourceVersion = await this.versions.findByArtifactAndVersion(sourceArtifact.id, input.version);
    if (!sourceVersion) throw new DomainError("VERSION_NOT_FOUND", "Source Artifact Version was not found.");
    const run = await this.dependencies.findRunById(input.runId);
    if (!run || run.sourceArtifactVersionId !== sourceVersion.id) {
      throw new DomainError("INVALID_REQUEST", "The resolution run does not belong to the selected source Artifact Version.");
    }
    if (run.manifestVersion !== RESOLUTION_MANIFEST_VERSION
      || run.resolverPolicyVersion !== RESOLUTION_POLICY_VERSION
      || !run.manifestHash) {
      throw new DomainError("INVALID_REQUEST", "The resolution run is incomplete or invalid.");
    }

    const declarations = await this.dependencies.findForVersion(sourceVersion.id);
    const resolutions = await this.dependencies.findResolutionsForRun(run.id);
    const resolutionByDependencyId = new Map(resolutions.map((resolution) => [resolution.dependencyId, resolution]));
    if (resolutionByDependencyId.size !== resolutions.length) {
      throw new DomainError("INVALID_REQUEST", "The resolution run is incomplete or invalid.");
    }
    if (declarations.length !== resolutions.length) {
      throw new DomainError("INVALID_REQUEST", "The resolution run is incomplete or invalid.");
    }

    const manifestDependencies: ResolutionManifestDependency[] = [];
    for (const declaration of [...declarations].sort((left, right) => left.id.localeCompare(right.id))) {
      const resolution = resolutionByDependencyId.get(declaration.id);
      if (!resolution) throw new DomainError("INVALID_REQUEST", "The resolution run is incomplete or invalid.");
      const target = await this.artifacts.findById(declaration.targetArtifactId);
      if (!target) throw new DomainError("DEPENDENCY_RESOLUTION_FAILED", "A required dependency is inaccessible.");
      await this.authorizeDependencyRead(input.actorId, target);
      const resolvedVersion = await this.versions.findById(resolution.resolvedArtifactVersionId);
      if (!resolvedVersion
        || resolvedVersion.artifactId !== target.id
        || !semver.satisfies(resolvedVersion.version, declaration.declaredRange)) {
        throw new DomainError("DEPENDENCY_RESOLUTION_FAILED", "A required dependency resolution is invalid.");
      }
      if ((await this.dependencies.findForVersion(resolvedVersion.id)).length > 0) {
        throw new DomainError("DEPENDENCY_RESOLUTION_FAILED", "Recursive dependency composition is not supported by this export.");
      }
      manifestDependencies.push({
        dependencyId: declaration.id,
        targetArtifactId: target.id,
        declaredRange: declaration.declaredRange,
        resolvedArtifactVersionId: resolvedVersion.id,
        resolvedVersion: resolvedVersion.version,
        resolvedContentHash: resolvedVersion.contentHash,
      });
    }

    const resolutionManifest: ResolutionManifest = {
      manifestVersion: run.manifestVersion,
      resolverPolicyVersion: run.resolverPolicyVersion,
      sourceArtifactVersionId: sourceVersion.id,
      dependencies: manifestDependencies,
    };
    const manifestHash = hashResolutionManifest(resolutionManifest);
    if (manifestHash !== run.manifestHash) {
      throw new DomainError("INVALID_REQUEST", "The resolution manifest hash mismatch is invalid.");
    }

    const sourceSnapshot = parseCompletePearlSnapshot(sourceVersion.contentSnapshot);
    assertVersionHash(sourceVersion, sourceSnapshot);
    const sourceSkillPath = `skills/${sourceArtifact.id}/SKILL.md`;
    const sourceKnowledge = sourceSnapshot.knowledgeFiles.map((file) => ({
      path: `knowledge/${sourceArtifact.id}/${file.path}`,
      contentHash: file.contentHash,
    }));
    const files: PortableBundleFile[] = [
      { path: sourceSkillPath, content: sourceSnapshot.instructions },
      ...sourceSnapshot.knowledgeFiles.map((file) => ({
        path: `knowledge/${sourceArtifact.id}/${file.path}`,
        content: file.content,
      })),
    ];

    const bundleDependencies = [];
    for (const manifestDependency of [...manifestDependencies].sort((left, right) =>
      left.dependencyId.localeCompare(right.dependencyId))) {
      const target = await this.artifacts.findById(manifestDependency.targetArtifactId);
      if (!target) throw new DomainError("DEPENDENCY_NOT_FOUND", "A required dependency is unavailable.");
      const resolvedVersion = await this.versions.findById(manifestDependency.resolvedArtifactVersionId);
      if (!resolvedVersion) throw new DomainError("VERSION_NOT_FOUND", "A resolved dependency Version was not found.");
      const snapshot = parseCompletePearlSnapshot(resolvedVersion.contentSnapshot);
      assertVersionHash(resolvedVersion, snapshot);
      if (snapshot.dependencies.length > 0) {
        throw new DomainError("DEPENDENCY_RESOLUTION_FAILED", "Recursive dependency composition is not supported by this export.");
      }
      const skillPath = `dependencies/${target.id}/SKILL.md`;
      const knowledge = snapshot.knowledgeFiles.map((file) => ({
        path: `dependencies/${target.id}/knowledge/${file.path}`,
        contentHash: file.contentHash,
      }));
      for (const file of sourceKnowledge) assertSafeArchivePath(file.path);
      for (const item of knowledge) assertSafeArchivePath(item.path);
      assertSafeArchivePath(skillPath);
      assertSafeArchivePath(sourceSkillPath);
      files.push({ path: skillPath, content: snapshot.instructions });
      files.push(...snapshot.knowledgeFiles.map((file) => ({
        path: `dependencies/${target.id}/knowledge/${file.path}`,
        content: file.content,
      })));
      bundleDependencies.push({
        dependencyId: manifestDependency.dependencyId,
        targetArtifactId: target.id,
        targetArtifactName: target.name,
        targetArtifactSlug: target.slug,
        declaredRange: manifestDependency.declaredRange,
        resolvedArtifactVersionId: resolvedVersion.id,
        resolvedVersion: resolvedVersion.version,
        resolvedContentHash: resolvedVersion.contentHash,
        skill: { path: skillPath, contentHash: hashText(snapshot.instructions) },
        knowledge,
      });
    }

    for (const file of files) assertSafeArchivePath(file.path);
    const manifest: PortableBundleManifest = {
      format: "pearlhub-pearl-bundle",
      formatVersion: PEARLHUB_BUNDLE_FORMAT_VERSION,
      source: {
        platform: "PearlHub",
        artifactId: sourceArtifact.id,
        artifactName: sourceArtifact.name,
        artifactSlug: sourceArtifact.slug,
        artifactVersionId: sourceVersion.id,
        version: sourceVersion.version,
        contentHash: sourceVersion.contentHash,
        skill: { path: sourceSkillPath, contentHash: hashText(sourceSnapshot.instructions) },
        knowledge: sourceKnowledge,
      },
      resolution: {
        runId: run.id,
        manifestVersion: run.manifestVersion,
        resolverPolicyVersion: run.resolverPolicyVersion,
        manifestHash: run.manifestHash,
        dependencies: bundleDependencies,
      },
    };
    return {
      filename: makeSafeBundleFilename(sourceArtifact.slug, sourceVersion.version),
      manifest,
      files,
    };
  }

  async getPublicSkill(input: { artifactId: string; version: string }): Promise<{ instructions: string }> {
    const artifact = await this.artifacts.findById(input.artifactId);
    if (!artifact || artifact.status !== "active" || artifact.visibility !== "public") {
      throw new DomainError("ARTIFACT_NOT_FOUND", "Public Artifact was not found.");
    }
    const version = await this.versions.findByArtifactAndVersion(artifact.id, input.version);
    if (!version) throw new DomainError("VERSION_NOT_FOUND", "Public Artifact Version was not found.");
    const snapshot = parseCompletePearlSnapshot(version.contentSnapshot);
    assertVersionHash(version, snapshot);
    return { instructions: snapshot.instructions };
  }

  async getPublicManifest(input: {
    artifactId: string;
    version: string;
    runId: string;
  }): Promise<PublicCompositionManifest> {
    const artifact = await this.artifacts.findById(input.artifactId);
    if (!artifact || artifact.status !== "active" || artifact.visibility !== "public") {
      throw new DomainError("ARTIFACT_NOT_FOUND", "Public Artifact was not found.");
    }
    const model = await this.buildModel({ actorId: null, ...input });
    const dependencies = model.manifest.resolution.dependencies.map((dependency) => ({
      targetArtifactId: dependency.targetArtifactId,
      declaredRange: dependency.declaredRange,
      resolvedArtifactVersionId: dependency.resolvedArtifactVersionId,
      resolvedVersion: dependency.resolvedVersion,
      resolvedContentHash: dependency.resolvedContentHash,
      skillUrl: `/api/v1/artifacts/${encodeURIComponent(dependency.targetArtifactId)}/versions/${encodeURIComponent(dependency.resolvedVersion)}/skill.md`,
    }));
    return {
      format: "pearlhub-public-manifest",
      formatVersion: 1,
      source: {
        artifactId: model.manifest.source.artifactId,
        name: model.manifest.source.artifactName,
        slug: model.manifest.source.artifactSlug,
        artifactVersionId: model.manifest.source.artifactVersionId,
        version: model.manifest.source.version,
        contentHash: model.manifest.source.contentHash,
        skill: {
          url: `/api/v1/artifacts/${encodeURIComponent(model.manifest.source.artifactId)}/versions/${encodeURIComponent(model.manifest.source.version)}/skill.md`,
        },
      },
      resolution: {
        runId: model.manifest.resolution.runId,
        manifestVersion: model.manifest.resolution.manifestVersion,
        resolverPolicyVersion: model.manifest.resolution.resolverPolicyVersion,
        manifestHash: model.manifest.resolution.manifestHash,
        dependencies,
      },
    };
  }

  private async authorizeSourceRead(actorId: string | null, artifact: Artifact): Promise<void> {
    if (artifact.status !== "active") throw new DomainError("ARTIFACT_GONE", "Source Artifact has been tombstoned.");
    if (actorId === null) {
      if (artifact.visibility !== "public") throw new DomainError("ARTIFACT_NOT_FOUND", "Artifact was not found.");
      return;
    }
    if (artifact.ownerId !== actorId && !await this.access.canRead(actorId, artifact)) {
      throw new DomainError("FORBIDDEN", "Actor cannot read this Artifact.");
    }
  }

  private async authorizeDependencyRead(actorId: string | null, artifact: Artifact): Promise<void> {
    if (artifact.status !== "active") {
      throw new DomainError("DEPENDENCY_NOT_FOUND", "A required dependency is unavailable.");
    }
    if (actorId === null) {
      if (artifact.visibility !== "public") {
        throw new DomainError("DEPENDENCY_NOT_FOUND", "A required dependency is unavailable.");
      }
      return;
    }
    if (artifact.ownerId !== actorId && !await this.access.canRead(actorId, artifact)) {
      throw new DomainError("DEPENDENCY_NOT_FOUND", "A required dependency is unavailable.");
    }
  }
}

function assertVersionHash(version: ArtifactVersion, snapshot: ReturnType<typeof parseCompletePearlSnapshot>): void {
  const draftContent = {
    instructions: snapshot.instructions,
    knowledgeFiles: snapshot.knowledgeFiles.map((file) => ({ path: file.path, content: file.content })),
    dependencies: snapshot.dependencies,
    tags: snapshot.tags ?? [],
  };
  if (hashDraftContent(draftContent) !== version.contentHash) {
    throw new DomainError("INVALID_REQUEST", "Artifact Version content hash mismatch.");
  }
}
