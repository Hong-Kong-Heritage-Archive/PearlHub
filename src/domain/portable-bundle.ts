import { createHash } from "node:crypto";

import { normalizeKnowledgePath } from "./draft.js";
import { DomainError } from "./errors.js";

export const PEARLHUB_BUNDLE_FORMAT_VERSION = 1;

export interface CompletePearlSnapshot {
  instructions: string;
  knowledgeFiles: Array<{ path: string; content: string; contentHash: string }>;
  dependencies: Array<{ targetArtifactId: string; declaredRange: string }>;
  tags?: string[];
}

export interface BundleDependency {
  dependencyId: string;
  targetArtifactId: string;
  targetArtifactName: string;
  targetArtifactSlug: string;
  declaredRange: string;
  resolvedArtifactVersionId: string;
  resolvedVersion: string;
  resolvedContentHash: string;
  skill: { path: string; contentHash: string };
  knowledge: Array<{ path: string; contentHash: string }>;
}

export interface PortableBundleManifest {
  format: "pearlhub-pearl-bundle";
  formatVersion: 1;
  source: {
    platform: "PearlHub";
    artifactId: string;
    artifactName: string;
    artifactSlug: string;
    artifactVersionId: string;
    version: string;
    contentHash: string;
    skill: { path: string; contentHash: string };
    knowledge: Array<{ path: string; contentHash: string }>;
  };
  resolution: {
    runId: string;
    manifestVersion: number;
    resolverPolicyVersion: string;
    manifestHash: string;
    dependencies: BundleDependency[];
  };
}

export interface PortableBundleFile {
  path: string;
  content: string;
}

export interface PortableBundleModel {
  filename: string;
  manifest: PortableBundleManifest;
  files: PortableBundleFile[];
}

export function parseCompletePearlSnapshot(value: Record<string, unknown> | null): CompletePearlSnapshot {
  if (!value || typeof value.instructions !== "string"
    || !Array.isArray(value.knowledgeFiles)
    || !Array.isArray(value.dependencies)) {
    throw new DomainError("VERSION_CONTENT_UNAVAILABLE", "This Artifact Version has no usable complete content snapshot.");
  }
  const knowledgeFiles = value.knowledgeFiles.map((file) => {
    if (!file || typeof file !== "object" || !("path" in file) || !("content" in file)
      || typeof file.path !== "string" || typeof file.content !== "string") {
      throw new DomainError("VERSION_CONTENT_UNAVAILABLE", "Artifact Version content snapshot is invalid.");
    }
    const path = normalizeKnowledgePath(file.path);
    const contentHash = "contentHash" in file && typeof file.contentHash === "string"
      ? file.contentHash
      : hashText(file.content);
    if (!/^sha256:[0-9a-f]{64}$/.test(contentHash)) {
      throw new DomainError("INVALID_REQUEST", "Artifact Knowledge file hash is invalid.");
    }
    if (hashText(file.content) !== contentHash) {
      throw new DomainError("INVALID_REQUEST", "Artifact Knowledge file content hash mismatch.");
    }
    return { path, content: file.content, contentHash };
  });
  const dependencies = value.dependencies.map((dependency) => {
    if (!dependency || typeof dependency !== "object" || !("targetArtifactId" in dependency)
      || !("declaredRange" in dependency) || typeof dependency.targetArtifactId !== "string"
      || typeof dependency.declaredRange !== "string") {
      throw new DomainError("VERSION_CONTENT_UNAVAILABLE", "Artifact Version dependency snapshot is invalid.");
    }
    return { targetArtifactId: dependency.targetArtifactId, declaredRange: dependency.declaredRange };
  });
  const paths = new Set<string>();
  for (const file of knowledgeFiles) {
    const key = file.path.toLocaleLowerCase("en-US");
    if (paths.has(key)) {
      throw new DomainError("INVALID_REQUEST", "Artifact Knowledge file paths must be unique.");
    }
    paths.add(key);
  }
  return {
    instructions: value.instructions,
    knowledgeFiles: knowledgeFiles.sort((left, right) => left.path.localeCompare(right.path)),
    dependencies: dependencies.sort((left, right) =>
      left.targetArtifactId.localeCompare(right.targetArtifactId)
      || left.declaredRange.localeCompare(right.declaredRange)),
    ...(Array.isArray(value.tags) ? { tags: value.tags.filter((tag): tag is string => typeof tag === "string") } : {}),
  };
}

export function hashText(content: string): string {
  return `sha256:${createHash("sha256").update(content, "utf8").digest("hex")}`;
}

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function makeSafeBundleFilename(slug: string, version: string): string {
  const safeSlug = slug.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^-+|-+$/g, "") || "pearl";
  const safeVersion = version.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^-+|-+$/g, "") || "version";
  return `${safeSlug}-${safeVersion}-bundle.zip`;
}

export function assertSafeArchivePath(path: string): void {
  if (!path || path.startsWith("/")
    || /^[a-z]:\//i.test(path)
    || path.includes("\\")
    || path.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new DomainError("INVALID_REQUEST", "Bundle archive paths must be safe normalized relative paths.");
  }
}
