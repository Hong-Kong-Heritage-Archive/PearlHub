import { Pool } from "pg";
import { RebuildArtifactDiscoveryIndexService, ListArtifactsService } from "./application/discovery.js";
import { DeleteArtifactService, DraftWorkflowService, ImportDraftService, UpdateArtifactMetadataService } from "./application/services.js";
import { ResolveSourceVersionDependenciesService } from "./application/source-version-dependency-resolution.js";
import { PortableBundleService } from "./application/portable-bundle.js";
import { assertPostgresMigrationsCurrent } from "./adapters/postgres-migrations.js";
import { FirebaseAuthenticator, createFirebaseAdminIdTokenVerifier } from "./adapters/firebase-authenticator.js";
import {
  PostgresArtifactDiscoveryRepository,
  PostgresDraftRepository,
  PostgresDependencyRepository,
  PostgresCompatibilityReportRepository,
  PostgresArtifactRepository,
  PostgresArtifactVersionRepository,
  PostgresDiscoveryReindexLock,
  PostgresLineageRepository,
  PostgresProvenanceRepository,
  PostgresTransactionManager,
  PostgresUserIdentityRepository,
} from "./adapters/postgres.js";
import { SafeGitHubRawSource } from "./adapters/github-raw-source.js";
import { createHttpApp } from "./http/app.js";
import type { Authenticator } from "./http/authentication.js";
import type { ArtifactContentStore } from "./ports/repositories.js";

interface PostgresRuntimeBaseOptions {
  databaseUrl: string;
  contentStore: ArtifactContentStore;
  pool?: Pool;
  corsOrigins?: string[];
}

export type PostgresRuntimeOptions = PostgresRuntimeBaseOptions & (
  | { authenticator: Authenticator; firebaseProjectId?: never }
  | { authenticator?: never; firebaseProjectId: string }
);

export async function createPostgresRuntime(options: PostgresRuntimeOptions) {
  validateDatabaseUrl(options.databaseUrl);
  const ownsPool = options.pool === undefined;
  const pool = options.pool ?? new Pool({
    connectionString: options.databaseUrl,
    max: readPositiveIntegerEnvironment(process.env.PG_POOL_MAX, 10),
    idleTimeoutMillis: readPositiveIntegerEnvironment(process.env.PG_IDLE_TIMEOUT_MS, 30_000),
    connectionTimeoutMillis: readPositiveIntegerEnvironment(process.env.PG_CONNECTION_TIMEOUT_MS, 10_000),
  });

  try {
    await assertPostgresMigrationsCurrent(pool);
    const transactions = new PostgresTransactionManager(pool);
    const identityRepository = new PostgresUserIdentityRepository(transactions.database, transactions);
    const authenticator = options.authenticator ?? new FirebaseAuthenticator(
      await createFirebaseAdminIdTokenVerifier(options.firebaseProjectId),
      identityRepository,
    );
    const artifacts = new PostgresArtifactRepository(transactions.database);
    const versions = new PostgresArtifactVersionRepository(transactions.database);
    const lineage = new PostgresLineageRepository(transactions.database);
    const provenances = new PostgresProvenanceRepository(transactions.database);
    const discovery = new PostgresArtifactDiscoveryRepository(transactions.database);
    await new RebuildArtifactDiscoveryIndexService(
      discovery,
      versions,
      options.contentStore,
      transactions,
      new PostgresDiscoveryReindexLock(pool),
    ).execute();
    const access = {
      canRead: async (actorId: string, artifact: import("./domain/artifact.js").Artifact) => artifact.ownerId === actorId || artifact.visibility === "public",
      canWrite: async (actorId: string, artifact: import("./domain/artifact.js").Artifact) => artifact.ownerId === actorId,
    };
    const dependencyRepository = new PostgresDependencyRepository(transactions.database);
    const compatibilityReports = new PostgresCompatibilityReportRepository(transactions.database);
    const drafts = new DraftWorkflowService(
      new PostgresDraftRepository(transactions.database),
      artifacts,
      versions,
      dependencyRepository,
      access,
      discovery,
      transactions,
      undefined,
      undefined,
      lineage,
      provenances,
      compatibilityReports,
    );
    const resolveSourceVersionDependencies = new ResolveSourceVersionDependenciesService(
      artifacts,
      versions,
      artifacts,
      versions,
      dependencyRepository,
      dependencyRepository,
      dependencyRepository,
      access,
      transactions,
    );
    const portableBundle = new PortableBundleService(
      artifacts,
      versions,
      dependencyRepository,
      access,
    );
    const deleteArtifact = new DeleteArtifactService(artifacts, access, undefined, transactions);
    const updateArtifactMetadata = new UpdateArtifactMetadataService(artifacts, access, undefined, transactions);
    const importDraft = new ImportDraftService(new SafeGitHubRawSource(), drafts);
    const listArtifacts = new ListArtifactsService(discovery);
    return {
      app: createHttpApp({
        artifactReads: drafts,
        artifactVersionDependencies: drafts,
        artifactVersionCompatibilityReports: drafts,
        resolveSourceVersionDependencies,
        portableBundle,
        drafts,
        deleteArtifact,
        updateArtifactMetadata,
        importDraft,
        listArtifacts,
        authenticator,
        readinessCheck: async () => {
          await pool.query("SELECT 1");
        },
        ...(options.corsOrigins === undefined ? {} : { corsOrigins: options.corsOrigins }),
      }),
      resolveSourceVersionDependencies,
      close: async () => {
        if (ownsPool) await pool.end();
      },
    };
  } catch (error) {
    if (ownsPool) await pool.end();
    throw error;
  }
}

export function requireDatabaseUrl(environment: NodeJS.ProcessEnv = process.env): string {
  const databaseUrl = environment.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to start PearlHub or run migrations.");
  }
  validateDatabaseUrl(databaseUrl);
  return databaseUrl;
}

function validateDatabaseUrl(databaseUrl: string): void {
  let parsed: URL;
  try {
    const urlForValidation = databaseUrl.replace(
      /^(postgres(?:ql)?:\/\/[^/?#]*)@\/(?=[^?]*(?:\?|$))/,
      "$1@localhost/",
    );
    parsed = new URL(urlForValidation);
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL with reserved credentials URL-encoded.");
  }
  const socketHost = parsed.searchParams.get("host");
  if (
    !["postgres:", "postgresql:"].includes(parsed.protocol)
    || (!parsed.hostname && !socketHost?.startsWith("/"))
    || parsed.pathname.length < 2
  ) {
    throw new Error("DATABASE_URL must include a PostgreSQL protocol, host or socket path, and database name.");
  }
}

function readPositiveIntegerEnvironment(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error("PostgreSQL pool environment values must be positive integers.");
  }
  return parsed;
}
