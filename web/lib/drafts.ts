import { buildPearlHubApiUrl, PearlHubApiConfigurationError } from "./api-config";

export type ArtifactVisibility = "private" | "unlisted" | "public";

export interface CurrentUser {
  userId: string;
}

export interface DraftContent {
  instructions: string;
  knowledgeFiles: Array<{ path: string; content: string }>;
  dependencies: Array<{ targetArtifactId: string; declaredRange: string }>;
  tags?: string[];
}

export interface DraftInput {
  name: string;
  slug: string;
  visibility: ArtifactVisibility;
  content: DraftContent;
}

export interface Draft extends DraftInput {
  id: string;
  ownerId: string;
  artifactId: string | null;
  baseVersionId: string | null;
  forkOrigin?: { artifactId: string; versionId: string } | null;
  provenance?: {
    sourceType: string;
    sourceUrl: string;
    sourceRef: string;
    importedAt: string;
  } | null;
  state: "active" | "published" | "discarded";
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface DraftSummary {
  id: string;
  artifactId: string | null;
  baseVersionId: string | null;
  name: string;
  slug: string;
  visibility: ArtifactVisibility;
  state: "active";
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublishedContent extends Omit<DraftContent, "knowledgeFiles"> {
  knowledgeFiles: Array<{ path: string; content: string; contentHash: string }>;
}

export interface PublishedVersion {
  artifact: {
    id: string;
    ownerId: string;
    name: string;
    slug: string;
    visibility: ArtifactVisibility;
    status: "active" | "tombstone";
    createdAt: string;
    updatedAt: string;
  };
  version: {
    id: string;
    artifactId: string;
    version: string;
    contentHash: string;
    publishedAt: string;
    content: PublishedContent;
  };
}

export interface ArtifactVersionDependencyResolution {
  version: string;
  resolvedAt: string;
}

export interface ArtifactVersionDependency {
  targetArtifactId: string;
  declaredRange: string;
  resolutionState: "none" | "available" | "redacted";
  resolutions: ArtifactVersionDependencyResolution[];
}

export interface ArtifactVersionDependencies {
  artifactId: string;
  version: string;
  dependencies: ArtifactVersionDependency[];
}

export interface CompatibilityReport {
  id: string;
  artifactVersionId: string;
  targetArtifactVersionId: string | null;
  status: string;
  report: Record<string, unknown>;
  createdAt: string;
  availability: "available" | "redacted";
}

export interface DependencyResolutionManifestEntry {
  dependencyId: string;
  targetArtifactId: string;
  declaredRange: string;
  resolvedArtifactVersionId: string;
  resolvedVersion: string;
  resolvedContentHash: string;
  resolvedAt: string;
}

export interface DependencyResolutionRun {
  runId: string;
  sourceArtifactVersionId: string;
  createdAt: string;
  manifestVersion: number;
  resolverPolicyVersion: string;
  manifestHash: string;
  dependencies: DependencyResolutionManifestEntry[];
}

export interface ArtifactMetadata {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  visibility: ArtifactVisibility;
  status: "active" | "tombstone";
  createdAt: string;
  updatedAt: string;
}

export interface ArtifactLineageEntry {
  id: string;
  parentArtifactId: string;
  childArtifactId: string;
  sourceVersionId: string | null;
  relationshipType: "fork";
  createdAt: string;
  artifact: ArtifactMetadata;
}

export interface ArtifactLineage {
  parents: ArtifactLineageEntry[];
  children: ArtifactLineageEntry[];
}

export class DraftRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = "DraftRequestError";
  }
}

export async function createDraft(input: DraftInput, signal?: AbortSignal): Promise<Draft> {
  const response = await request("/drafts", "POST", input, signal);
  return readDraft(response);
}

export async function createForkDraft(
  artifactId: string,
  input: { sourceVersion: string; name: string; slug: string; visibility: ArtifactVisibility },
): Promise<Draft> {
  return readDraft(await request(`/artifacts/${encodeURIComponent(artifactId)}/fork`, "POST", input));
}

export async function createCloneDraft(
  artifactId: string,
  input: { sourceVersion: string; name: string; slug: string; visibility: ArtifactVisibility },
): Promise<Draft> {
  return readDraft(await request(`/artifacts/${encodeURIComponent(artifactId)}/clone`, "POST", input));
}

export async function createImportDraft(
  input:
    | { sourceType: "pasted"; name: string; slug: string; visibility: ArtifactVisibility; content: string }
    | { sourceType: "github"; name: string; slug: string; visibility: ArtifactVisibility; sourceUrl: string },
): Promise<Draft> {
  return readDraft(await request("/imports/github", "POST", input));
}

export async function getDraft(draftId: string, signal?: AbortSignal): Promise<Draft> {
  return readDraft(await request(`/drafts/${encodeURIComponent(draftId)}`, "GET", undefined, signal));
}

export async function listDrafts(signal?: AbortSignal): Promise<DraftSummary[]> {
  const response = await request("/drafts", "GET", undefined, signal);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DraftRequestError("The API returned an invalid Draft list response.", response.status, "INVALID_RESPONSE");
  }
  if (!Array.isArray(payload) || !payload.every(isDraftSummary)) {
    throw new DraftRequestError("The API returned an unexpected Draft list response.", response.status, "INVALID_RESPONSE");
  }
  return payload;
}

export async function updateDraft(draft: DraftInput & { revision: number; id: string }, signal?: AbortSignal): Promise<Draft> {
  const { id, ...body } = draft;
  return readDraft(await request(`/drafts/${encodeURIComponent(id)}`, "PUT", body, signal));
}

export async function discardDraft(draft: Pick<Draft, "id" | "revision">): Promise<void> {
  const response = await request(`/drafts/${encodeURIComponent(draft.id)}?revision=${draft.revision}`, "DELETE", undefined);
  if (response.status !== 204) throw await readError(response);
}

export async function tombstoneArtifact(artifactId: string): Promise<void> {
  const response = await request(`/artifacts/${encodeURIComponent(artifactId)}`, "DELETE", undefined);
  if (response.status !== 204) throw await readError(response);
}

export async function publishDraft(draft: Pick<Draft, "id" | "revision">): Promise<PublishedVersion> {
  const response = await request(`/drafts/${encodeURIComponent(draft.id)}/publish`, "POST", { revision: draft.revision });
  return readPublishedVersion(response);
}

export async function listVersions(artifactId: string): Promise<PublishedVersion[]> {
  const response = await request(`/artifacts/${encodeURIComponent(artifactId)}/versions`, "GET", undefined);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DraftRequestError("The API returned an invalid versions response.", response.status, "INVALID_RESPONSE");
  }
  if (!Array.isArray(payload) || !payload.every(isPublishedVersion)) {
    throw new DraftRequestError("The API returned an unexpected versions response.", response.status, "INVALID_RESPONSE");
  }
  return payload;
}

export async function getPublishedVersion(
  artifactId: string,
  version: string,
  signal?: AbortSignal,
): Promise<PublishedVersion> {
  return readPublishedVersion(await request(
    `/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(version)}`,
    "GET",
    undefined,
    signal,
  ));
}

export async function getVersionDependencies(
  artifactId: string,
  version: string,
  signal?: AbortSignal,
): Promise<ArtifactVersionDependencies> {
  const response = await request(
    `/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(version)}/dependencies`,
    "GET",
    undefined,
    signal,
  );
  return readArtifactVersionDependencies(response);
}

export async function getVersionCompatibilityReports(
  artifactId: string,
  version: string,
): Promise<CompatibilityReport[]> {
  const response = await request(
    `/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(version)}/compatibility`,
    "GET",
    undefined,
  );
  return readCompatibilityReports(response);
}

export async function resolveVersionDependencies(
  artifactId: string,
  version: string,
  signal?: AbortSignal,
): Promise<DependencyResolutionRun> {
  const response = await request(
    `/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(version)}/dependency-resolutions`,
    "POST",
    undefined,
    signal,
  );
  return readDependencyResolutionRun(response);
}

export async function downloadPortableBundle(
  artifactId: string,
  version: string,
  runId: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob; filename: string }> {
  const response = await request(
    `/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(version)}/exports/${encodeURIComponent(runId)}/bundle.zip`,
    "GET",
    undefined,
    signal,
  );
  if (!response.ok) throw await readError(response);
  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const match = /filename="([^"]+)"/.exec(disposition);
  return { blob, filename: match?.[1] ?? "pearl-bundle.zip" };
}

export function getPublicSkillUrl(artifactId: string, version: string): string {
  return buildPearlHubApiUrl(
    `/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(version)}/skill.md`,
  ).toString();
}

export function getPublicManifestUrl(artifactId: string, version: string, runId: string): string {
  return buildPearlHubApiUrl(
    `/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(version)}/manifest/${encodeURIComponent(runId)}`,
  ).toString();
}

export async function getArtifact(artifactId: string, signal?: AbortSignal): Promise<ArtifactMetadata> {
  const response = await request(`/artifacts/${encodeURIComponent(artifactId)}`, "GET", undefined, signal);
  return readArtifactMetadata(response);
}

export async function getCurrentUser(signal?: AbortSignal): Promise<CurrentUser> {
  const response = await request("/me", "GET", undefined, signal);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DraftRequestError("The API returned an invalid identity response.", response.status, "INVALID_RESPONSE");
  }
  if (!isCurrentUser(payload)) {
    throw new DraftRequestError("The API returned an unexpected identity response.", response.status, "INVALID_RESPONSE");
  }
  return payload;
}

export async function updateArtifactVisibility(
  artifactId: string,
  visibility: ArtifactVisibility,
  signal?: AbortSignal,
): Promise<ArtifactMetadata> {
  return readArtifactMetadata(await request(
    `/artifacts/${encodeURIComponent(artifactId)}`,
    "PATCH",
    { visibility },
    signal,
  ));
}

export async function getArtifactLineage(artifactId: string, signal?: AbortSignal): Promise<ArtifactLineage> {
  const response = await request(`/artifacts/${encodeURIComponent(artifactId)}/lineage`, "GET", undefined, signal);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DraftRequestError("The API returned an invalid lineage response.", response.status, "INVALID_RESPONSE");
  }
  if (!isArtifactLineage(payload)) {
    throw new DraftRequestError("The API returned an unexpected lineage response.", response.status, "INVALID_RESPONSE");
  }
  return payload;
}

export async function createWorkCopy(artifactId: string, version: string): Promise<Draft> {
  return readDraft(await request(`/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(version)}/work-copy`, "POST", undefined));
}

async function request(path: string, method: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  const url = buildApiUrl(path);
  const headers = new Headers({ Accept: "application/json" });
  let token: string | null;
  try {
    token = await getCurrentFirebaseIdToken();
  } catch {
    notifyFirebaseAuthenticationRejected();
    throw new DraftRequestError("Your Firebase session could not be refreshed. Sign in again.", 401, "UNAUTHENTICATED");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new DraftRequestError("Could not reach the PearlHub API. Check your connection and try again.", 0, "NETWORK_ERROR");
  }
  if (response.status === 401) notifyFirebaseAuthenticationRejected();
  if (!response.ok) throw await readError(response);
  return response;
}

function buildApiUrl(path: string): URL {
  try {
    return buildPearlHubApiUrl(path);
  } catch (error) {
    if (error instanceof PearlHubApiConfigurationError) {
      throw new DraftRequestError(error.message, 0, error.code);
    }
    throw error;
  }
}

async function readDraft(response: Response): Promise<Draft> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DraftRequestError("The API returned an invalid Draft response.", response.status, "INVALID_RESPONSE");
  }
  if (!isDraft(payload)) throw new DraftRequestError("The API returned an unexpected Draft response.", response.status, "INVALID_RESPONSE");
  return payload;
}

async function readPublishedVersion(response: Response): Promise<PublishedVersion> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DraftRequestError("The API returned an invalid published-version response.", response.status, "INVALID_RESPONSE");
  }
  if (!isPublishedVersion(payload)) throw new DraftRequestError("The API returned an unexpected published-version response.", response.status, "INVALID_RESPONSE");
  return payload;
}

async function readArtifactVersionDependencies(response: Response): Promise<ArtifactVersionDependencies> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DraftRequestError("The API returned an invalid dependency response.", response.status, "INVALID_RESPONSE");
  }
  if (!isArtifactVersionDependencies(payload)) {
    throw new DraftRequestError("The API returned an unexpected dependency response.", response.status, "INVALID_RESPONSE");
  }
  return payload;
}

async function readCompatibilityReports(response: Response): Promise<CompatibilityReport[]> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DraftRequestError("The API returned an invalid compatibility response.", response.status, "INVALID_RESPONSE");
  }
  if (!Array.isArray(payload) || !payload.every(isCompatibilityReport)) {
    throw new DraftRequestError("The API returned an unexpected compatibility response.", response.status, "INVALID_RESPONSE");
  }
  return payload;
}

async function readDependencyResolutionRun(response: Response): Promise<DependencyResolutionRun> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DraftRequestError("The API returned an invalid dependency-resolution response.", response.status, "INVALID_RESPONSE");
  }
  if (!isDependencyResolutionRun(payload)) {
    throw new DraftRequestError("The API returned an unexpected dependency-resolution response.", response.status, "INVALID_RESPONSE");
  }
  return payload;
}

async function readArtifactMetadata(response: Response): Promise<ArtifactMetadata> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DraftRequestError("The API returned an invalid Artifact response.", response.status, "INVALID_RESPONSE");
  }
  if (!isArtifactMetadata(payload)) {
    throw new DraftRequestError("The API returned an unexpected Artifact response.", response.status, "INVALID_RESPONSE");
  }
  return payload;
}

async function readError(response: Response): Promise<DraftRequestError> {
  let message: string | undefined;
  let code = "API_ERROR";
  try {
    const payload: unknown = await response.json();
    if (isRecord(payload) && isRecord(payload.error)) {
      if (typeof payload.error.message === "string") message = payload.error.message;
      if (typeof payload.error.code === "string") code = payload.error.code;
    }
  } catch {
    message = undefined;
  }
  if (response.status >= 500) message = "PearlHub could not complete the request. Try again.";
  return new DraftRequestError(message ?? `The PearlHub API returned HTTP ${response.status}.`, response.status, code);
}

function isDraft(value: unknown): value is Draft {
  return isRecord(value)
    && typeof value.id === "string" && value.id.length > 0 && typeof value.ownerId === "string"
    && (typeof value.artifactId === "string" || value.artifactId === null)
    && (typeof value.baseVersionId === "string" || value.baseVersionId === null)
    && typeof value.name === "string" && typeof value.slug === "string"
    && isVisibility(value.visibility) && isDraftContent(value.content)
    && (value.forkOrigin === undefined || value.forkOrigin === null || (
      isRecord(value.forkOrigin) && typeof value.forkOrigin.artifactId === "string" && typeof value.forkOrigin.versionId === "string"
    ))
    && (value.provenance === undefined || value.provenance === null || (
      isRecord(value.provenance) && typeof value.provenance.sourceType === "string"
      && typeof value.provenance.sourceUrl === "string" && typeof value.provenance.sourceRef === "string"
      && typeof value.provenance.importedAt === "string"
    ))
    && ["active", "published", "discarded"].includes(String(value.state))
    && Number.isInteger(value.revision) && typeof value.createdAt === "string" && typeof value.updatedAt === "string";
}

function isDraftSummary(value: unknown): value is DraftSummary {
  return isRecord(value)
    && typeof value.id === "string"
    && (typeof value.artifactId === "string" || value.artifactId === null)
    && (typeof value.baseVersionId === "string" || value.baseVersionId === null)
    && typeof value.name === "string" && typeof value.slug === "string"
    && isVisibility(value.visibility) && value.state === "active"
    && Number.isInteger(value.revision)
    && typeof value.createdAt === "string" && typeof value.updatedAt === "string";
}

function isPublishedVersion(value: unknown): value is PublishedVersion {
  if (!isRecord(value) || !isRecord(value.artifact) || !isRecord(value.version)) return false;
  return typeof value.artifact.id === "string" && typeof value.artifact.name === "string"
    && typeof value.artifact.slug === "string" && isVisibility(value.artifact.visibility)
    && typeof value.version.id === "string" && typeof value.version.artifactId === "string"
    && typeof value.version.version === "string" && typeof value.version.contentHash === "string"
    && typeof value.version.publishedAt === "string" && isPublishedContent(value.version.content);
}

function isArtifactVersionDependencies(value: unknown): value is ArtifactVersionDependencies {
  return isRecord(value)
    && hasExactKeys(value, ["artifactId", "version", "dependencies"])
    && typeof value.artifactId === "string"
    && typeof value.version === "string"
    && Array.isArray(value.dependencies)
    && value.dependencies.every(isArtifactVersionDependency);
}

function isArtifactVersionDependency(value: unknown): value is ArtifactVersionDependency {
  if (!isRecord(value)
    || !hasExactKeys(value, ["targetArtifactId", "declaredRange", "resolutionState", "resolutions"])
    || typeof value.targetArtifactId !== "string"
    || typeof value.declaredRange !== "string"
    || (value.resolutionState !== "none" && value.resolutionState !== "available" && value.resolutionState !== "redacted")
    || !Array.isArray(value.resolutions)
    || !value.resolutions.every(isArtifactVersionDependencyResolution)
  ) {
    return false;
  }
  return value.resolutionState === "available" || value.resolutions.length === 0;
}

function isArtifactVersionDependencyResolution(value: unknown): value is ArtifactVersionDependencyResolution {
  return isRecord(value)
    && hasExactKeys(value, ["version", "resolvedAt"])
    && typeof value.version === "string"
    && isDateTime(value.resolvedAt);
}

function isCompatibilityReport(value: unknown): value is CompatibilityReport {
  if (!isRecord(value)
    || !hasExactKeys(value, ["id", "artifactVersionId", "targetArtifactVersionId", "status", "report", "createdAt", "availability"])
    || typeof value.id !== "string"
    || typeof value.artifactVersionId !== "string"
    || (typeof value.targetArtifactVersionId !== "string" && value.targetArtifactVersionId !== null)
    || typeof value.status !== "string"
    || !isRecord(value.report)
    || !isDateTime(value.createdAt)
  ) {
    return false;
  }
  if (value.availability === "redacted") {
    return value.targetArtifactVersionId === null
      && value.status === "unavailable"
      && Object.keys(value.report).length === 0;
  }
  return value.availability === "available" && typeof value.targetArtifactVersionId === "string";
}

function isDependencyResolutionRun(value: unknown): value is DependencyResolutionRun {
  return isRecord(value)
    && hasExactKeys(value, [
      "runId",
      "sourceArtifactVersionId",
      "createdAt",
      "manifestVersion",
      "resolverPolicyVersion",
      "manifestHash",
      "dependencies",
    ])
    && typeof value.runId === "string"
    && typeof value.sourceArtifactVersionId === "string"
    && isDateTime(value.createdAt)
    && Number.isInteger(value.manifestVersion)
    && Number(value.manifestVersion) > 0
    && typeof value.resolverPolicyVersion === "string"
    && typeof value.manifestHash === "string"
    && /^sha256:[0-9a-f]{64}$/.test(value.manifestHash)
    && Array.isArray(value.dependencies)
    && value.dependencies.every(isDependencyResolutionManifestEntry);
}

function isDependencyResolutionManifestEntry(value: unknown): value is DependencyResolutionManifestEntry {
  return isRecord(value)
    && hasExactKeys(value, [
      "dependencyId",
      "targetArtifactId",
      "declaredRange",
      "resolvedArtifactVersionId",
      "resolvedVersion",
      "resolvedContentHash",
      "resolvedAt",
    ])
    && typeof value.dependencyId === "string"
    && typeof value.targetArtifactId === "string"
    && typeof value.declaredRange === "string"
    && typeof value.resolvedArtifactVersionId === "string"
    && typeof value.resolvedVersion === "string"
    && typeof value.resolvedContentHash === "string"
    && /^sha256:[0-9a-f]{64}$/.test(value.resolvedContentHash)
    && isDateTime(value.resolvedAt);
}

function isArtifactMetadata(value: unknown): value is ArtifactMetadata {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.ownerId === "string"
    && typeof value.name === "string"
    && typeof value.slug === "string"
    && isVisibility(value.visibility)
    && (value.status === "active" || value.status === "tombstone")
    && typeof value.createdAt === "string"
    && typeof value.updatedAt === "string";
}

function isCurrentUser(value: unknown): value is CurrentUser {
  return isRecord(value)
    && Object.keys(value).length === 1
    && typeof value.userId === "string"
    && value.userId.length > 0;
}

function isArtifactLineageEntry(value: unknown): value is ArtifactLineageEntry {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.parentArtifactId === "string"
    && typeof value.childArtifactId === "string"
    && (typeof value.sourceVersionId === "string" || value.sourceVersionId === null)
    && value.relationshipType === "fork"
    && typeof value.createdAt === "string"
    && isArtifactMetadata(value.artifact);
}

function isArtifactLineage(value: unknown): value is ArtifactLineage {
  return isRecord(value)
    && Array.isArray(value.parents)
    && value.parents.every(isArtifactLineageEntry)
    && Array.isArray(value.children)
    && value.children.every(isArtifactLineageEntry);
}

function isDraftContent(value: unknown): value is DraftContent {
  return isRecord(value) && typeof value.instructions === "string"
    && (value.tags === undefined || (Array.isArray(value.tags) && value.tags.every((tag) => typeof tag === "string")))
    && Array.isArray(value.knowledgeFiles) && value.knowledgeFiles.every((file) => isRecord(file) && typeof file.path === "string" && typeof file.content === "string")
    && Array.isArray(value.dependencies) && value.dependencies.every((dependency) => isRecord(dependency) && typeof dependency.targetArtifactId === "string" && typeof dependency.declaredRange === "string");
}

function isPublishedContent(value: unknown): value is PublishedContent {
  return isRecord(value) && typeof value.instructions === "string"
    && (value.tags === undefined || (Array.isArray(value.tags) && value.tags.every((tag) => typeof tag === "string")))
    && Array.isArray(value.knowledgeFiles) && value.knowledgeFiles.every((file) => isRecord(file) && typeof file.path === "string" && typeof file.content === "string" && typeof file.contentHash === "string")
    && Array.isArray(value.dependencies) && value.dependencies.every((dependency) => isRecord(dependency) && typeof dependency.targetArtifactId === "string" && typeof dependency.declaredRange === "string");
}

function isVisibility(value: unknown): value is ArtifactVisibility {
  return value === "private" || value === "unlisted" || value === "public";
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === expected.length && expected.every((key) => Object.hasOwn(value, key));
}

function isDateTime(value: unknown): value is string {
  return typeof value === "string"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
import { getCurrentFirebaseIdToken, notifyFirebaseAuthenticationRejected } from "./firebase-auth";
