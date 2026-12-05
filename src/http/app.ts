import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { cors } from "hono/cors";
import type { ListArtifactsService } from "../application/discovery.js";
import type { ArtifactReadService, DeleteArtifactService, DraftWorkflow, DraftWorkflowService, ImportDraftService, UpdateArtifactMetadataService } from "../application/services.js";
import type { SourceVersionDependencyResolution } from "../application/source-version-dependency-resolution.js";
import type { PortableBundleService } from "../application/portable-bundle.js";
import { parseArtifactDiscoveryQuery } from "../contracts/discovery.js";
import { toArtifactDiscoveryResponse, toArtifactLineageResponse, toArtifactResponse, toCompatibilityReportResponse } from "../contracts/dto.js";
import { DomainError } from "../domain/errors.js";
import { parseSemVer } from "../domain/semver.js";
import type { AuthenticatedPrincipal, Authenticator } from "./authentication.js";
import { mapHttpError } from "./error-mapping.js";

const artifactSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const createArtifactBodySchema = z.object({
  name: z.string().trim().min(1).max(200),
  slug: z.string().regex(artifactSlugPattern),
  visibility: z.enum(["private", "unlisted", "public"]),
}).strict().openapi("CreateArtifactRequest");
const artifactMetadataPatchSchema = z.object({
  visibility: z.enum(["private", "unlisted", "public"]),
}).strict().refine((value) => Object.keys(value).length > 0, "At least one mutable metadata field is required.")
  .openapi("ArtifactMetadataPatch");

const draftContentSchema = z.object({
  instructions: z.string().trim().min(1),
  knowledgeFiles: z.array(z.object({ path: z.string().trim().min(1), content: z.string().min(1) }).strict()),
  dependencies: z.array(z.object({ targetArtifactId: z.string().min(1), declaredRange: z.string() }).strict()),
  tags: z.array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(50)).max(10).optional(),
}).strict().openapi("DraftContent");
const draftInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  slug: z.string().regex(artifactSlugPattern),
  visibility: z.enum(["private", "unlisted", "public"]),
  content: draftContentSchema,
}).strict().openapi("DraftInput");
const draftResponseSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  artifactId: z.string().nullable(),
  baseVersionId: z.string().nullable(),
  name: z.string(),
  slug: z.string(),
  visibility: z.enum(["private", "unlisted", "public"]),
  content: draftContentSchema,
  forkOrigin: z.object({ artifactId: z.string(), versionId: z.string() }).nullable(),
  provenance: z.object({
    sourceType: z.string(),
    sourceUrl: z.string(),
    sourceRef: z.string(),
    importedAt: z.string().datetime(),
  }).nullable(),
  state: z.enum(["active", "published", "discarded"]),
  revision: z.number().int(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).openapi("Draft");
const draftSummaryResponseSchema = z.object({
  id: z.string(),
  artifactId: z.string().nullable(),
  baseVersionId: z.string().nullable(),
  name: z.string(),
  slug: z.string(),
  visibility: z.enum(["private", "unlisted", "public"]),
  state: z.literal("active"),
  revision: z.number().int(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).openapi("DraftSummary");
const draftIdParams = z.object({ draftId: z.string().min(1) });
const artifactVersionParams = z.object({ artifactId: z.string().min(1), version: z.string().min(1) });
const dependencyVersionParams = z.object({
  artifactId: z.string().uuid(),
  version: z.string().min(1).openapi({ description: "Exact SemVer 2.x version." }),
});
const artifactIdParams = z.object({ artifactId: z.string().min(1) });

const artifactResponseSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  name: z.string(),
  slug: z.string(),
  visibility: z.enum(["private", "unlisted", "public"]),
  status: z.enum(["active", "tombstone"]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).openapi("Artifact");
const currentUserResponseSchema = z.object({
  userId: z.string().min(1),
}).strict().openapi("CurrentUser");
const artifactVersionDependenciesResponseSchema = z.object({
  artifactId: z.string(),
  version: z.string(),
  dependencies: z.array(z.object({
    targetArtifactId: z.string(),
    declaredRange: z.string(),
    resolutionState: z.enum(["none", "available", "redacted"]),
    resolutions: z.array(z.object({
      version: z.string(),
      resolvedAt: z.string().datetime(),
    }).strict()),
  }).strict()),
}).openapi("ArtifactVersionDependencies");
const compatibilityReportResponseSchema = z.object({
  id: z.string(),
  artifactVersionId: z.string(),
  targetArtifactVersionId: z.string().nullable(),
  status: z.string(),
  report: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
  availability: z.enum(["available", "redacted"]),
}).strict().openapi("CompatibilityReport");
const dependencyResolutionRunResponseSchema = z.object({
  runId: z.string().min(1),
  sourceArtifactVersionId: z.string().min(1),
  createdAt: z.string().datetime(),
  manifestVersion: z.number().int().positive(),
  resolverPolicyVersion: z.string().min(1),
  manifestHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  dependencies: z.array(z.object({
    dependencyId: z.string().min(1),
    targetArtifactId: z.string().min(1),
    declaredRange: z.string(),
    resolvedArtifactVersionId: z.string().min(1),
    resolvedVersion: z.string().min(1),
    resolvedContentHash: z.string().min(1),
    resolvedAt: z.string().datetime(),
  }).strict()),
}).strict().openapi("DependencyResolutionRun");

const exportParams = z.object({
  artifactId: z.string().min(1),
  version: z.string().min(1),
  runId: z.string().min(1),
});
const publicSkillParams = z.object({
  artifactId: z.string().uuid(),
  version: z.string().min(1),
});
const publicManifestParams = z.object({
  artifactId: z.string().uuid(),
  version: z.string().min(1),
  runId: z.string().uuid(),
});
const publicManifestResponseSchema = z.object({
  format: z.literal("pearlhub-public-manifest"),
  formatVersion: z.literal(1),
  source: z.object({
    artifactId: z.string(),
    name: z.string(),
    slug: z.string(),
    artifactVersionId: z.string(),
    version: z.string(),
    contentHash: z.string(),
    skill: z.object({ url: z.string() }).strict(),
  }).strict(),
  resolution: z.object({
    runId: z.string(),
    manifestVersion: z.number().int().positive(),
    resolverPolicyVersion: z.string(),
    manifestHash: z.string(),
    dependencies: z.array(z.object({
      targetArtifactId: z.string(),
      declaredRange: z.string(),
      resolvedArtifactVersionId: z.string(),
      resolvedVersion: z.string(),
      resolvedContentHash: z.string(),
      skillUrl: z.string(),
    }).strict()),
  }).strict(),
}).strict().openapi("PublicCompositionManifest");

const artifactLineageEntrySchema = z.object({
  id: z.string(),
  parentArtifactId: z.string(),
  childArtifactId: z.string(),
  sourceVersionId: z.string().nullable(),
  relationshipType: z.literal("fork"),
  createdAt: z.string().datetime(),
  artifact: artifactResponseSchema,
}).openapi("ArtifactLineageEntry");
const artifactLineageResponseSchema = z.object({
  parents: z.array(artifactLineageEntrySchema),
  children: z.array(artifactLineageEntrySchema),
}).openapi("ArtifactLineage");

const publishedVersionResponseSchema = z.object({
  artifact: artifactResponseSchema,
  version: z.object({
    id: z.string(),
    artifactId: z.string(),
    version: z.string(),
    contentHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    publishedAt: z.string().datetime(),
    content: z.object({
      instructions: z.string(),
      tags: z.array(z.string()).optional(),
      knowledgeFiles: z.array(z.object({
        path: z.string(),
        content: z.string(),
        contentHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
      })),
      dependencies: z.array(z.object({ targetArtifactId: z.string(), declaredRange: z.string() })),
    }),
  }),
}).openapi("PublishedVersion");

const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()),
  }),
}).openapi("ApiError");

const artifactSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  visibility: z.enum(["private", "unlisted", "public"]),
  tags: z.array(z.string()),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).openapi("ArtifactSummary");

const artifactDiscoveryResponseSchema = z.object({
  items: z.array(artifactSummarySchema),
  nextCursor: z.string().nullable(),
}).openapi("ArtifactDiscoveryPage");

const discoveryQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  tag: z.union([z.string(), z.array(z.string())]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().min(1).max(1024).optional(),
  sort: z.enum(["createdAt", "updatedAt", "name"]).optional(),
  order: z.enum(["asc", "desc"]).optional(),
  visibility: z.enum(["public", "private", "unlisted"]).optional(),
}).strict();

const listArtifactsRoute = createRoute({
  method: "get",
  path: "/api/v1/artifacts",
  tags: ["Artifacts"],
  summary: "Discover Artifacts",
  description: "Lists active Artifacts visible to the caller, with optional text and tag filters.",
  security: [{}, { BearerAuth: [] }],
  request: { query: discoveryQuerySchema },
  responses: {
    200: {
      description: "Artifacts matching the discovery filters.",
      content: { "application/json": { schema: artifactDiscoveryResponseSchema } },
    },
    400: {
      description: "Malformed or invalid query parameters.",
      content: { "application/json": { schema: errorResponseSchema } },
    },
    500: {
      description: "Unexpected internal error.",
      content: { "application/json": { schema: errorResponseSchema } },
    },
    503: {
      description: "Discovery is unavailable until its index has been built.",
      content: { "application/json": { schema: errorResponseSchema } },
    },
  },
});
const getArtifactRoute = createRoute({
  method: "get",
  path: "/api/v1/artifacts/{artifactId}",
  tags: ["Artifacts"],
  summary: "Read a visible Artifact",
  description: "Returns canonical Artifact metadata. Public Artifacts are readable anonymously; private and unlisted Artifacts require owner authorization. Tombstoned Artifacts return 410.",
  operationId: "getArtifact",
  security: [{}, { BearerAuth: [] }],
  request: { params: artifactIdParams },
  responses: {
    200: { description: "Canonical metadata for an active Artifact.", content: { "application/json": { schema: artifactResponseSchema } } },
    400: { description: "Invalid Artifact identifier.", content: { "application/json": { schema: errorResponseSchema } } },
    403: { description: "The authenticated caller cannot read this Artifact.", content: { "application/json": { schema: errorResponseSchema } } },
    404: { description: "Artifact was not found or is not visible to an anonymous caller.", content: { "application/json": { schema: errorResponseSchema } } },
    410: { description: "Artifact has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } },
    500: { description: "Unexpected internal error.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const getCurrentUserRoute = createRoute({
  method: "get",
  path: "/api/v1/me",
  tags: ["Users"],
  summary: "Read the authenticated caller identity",
  description: "Returns only the stable user ID associated with the authenticated bearer token.",
  operationId: "getCurrentUser",
  security: [{ BearerAuth: [] }],
  responses: {
    200: { description: "Authenticated caller identity.", content: { "application/json": { schema: currentUserResponseSchema } } },
    401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const updateArtifactMetadataRoute = createRoute({
  method: "patch",
  path: "/api/v1/artifacts/{artifactId}",
  tags: ["Artifacts"],
  summary: "Update Artifact metadata",
  description: "Updates only mutable Artifact metadata. Visibility is currently the only supported field; Artifact identity and Version history are unchanged.",
  operationId: "updateArtifactMetadata",
  security: [{ BearerAuth: [] }],
  request: {
    params: artifactIdParams,
    body: { required: true, content: { "application/json": { schema: artifactMetadataPatchSchema } } },
  },
  responses: {
    200: { description: "Updated canonical Artifact metadata.", content: { "application/json": { schema: artifactResponseSchema } } },
    400: { description: "Malformed, empty, unknown, immutable, or invalid metadata patch.", content: { "application/json": { schema: errorResponseSchema } } },
    401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } },
    403: { description: "The caller is not the Artifact owner.", content: { "application/json": { schema: errorResponseSchema } } },
    404: { description: "Artifact was not found.", content: { "application/json": { schema: errorResponseSchema } } },
    410: { description: "Artifact has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } },
    500: { description: "Unexpected internal error.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const getArtifactLineageRoute = createRoute({
  method: "get",
  path: "/api/v1/artifacts/{artifactId}/lineage",
  tags: ["Lineage"],
  summary: "Read visible Fork lineage",
  description: "Returns persisted parent and child Fork relationships. Related Artifacts are included only when readable by the caller; hidden edges are omitted.",
  operationId: "getArtifactLineage",
  security: [{}, { BearerAuth: [] }],
  request: { params: artifactIdParams },
  responses: {
    200: { description: "Visible persisted Fork relationships, or empty collections when none are visible.", content: { "application/json": { schema: artifactLineageResponseSchema } } },
    400: { description: "Invalid Artifact identifier.", content: { "application/json": { schema: errorResponseSchema } } },
    403: { description: "The authenticated caller cannot read this Artifact.", content: { "application/json": { schema: errorResponseSchema } } },
    404: { description: "Artifact was not found or is not visible to an anonymous caller.", content: { "application/json": { schema: errorResponseSchema } } },
    410: { description: "Artifact has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } },
    500: { description: "Unexpected internal error.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const forkRoute = createRoute({
  method: "post", path: "/api/v1/artifacts/{artifactId}/fork", tags: ["Forks"], summary: "Create a Fork Draft",
  description: "Copies the selected immutable Version into a private Draft. The Artifact and permanent lineage are created atomically when the Draft is first published.",
  security: [{ BearerAuth: [] }],
  request: {
    params: artifactIdParams,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            sourceVersion: z.string().min(1).max(128),
            name: z.string().trim().min(1).max(200),
            slug: z.string().regex(artifactSlugPattern),
            visibility: z.enum(["private", "unlisted", "public"]),
          }).strict(),
        },
      },
    },
  },
  responses: {
    201: { description: "Editable Fork Draft created from the selected Version.", content: { "application/json": { schema: draftResponseSchema } } },
    400: { description: "Invalid Fork request or unavailable source snapshot.", content: { "application/json": { schema: errorResponseSchema } } },
    401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } },
    403: { description: "The caller cannot read the source Artifact.", content: { "application/json": { schema: errorResponseSchema } } },
    404: { description: "Source Artifact or Version was not found.", content: { "application/json": { schema: errorResponseSchema } } },
    410: { description: "Source Artifact has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const cloneRoute = createRoute({
  method: "post", path: "/api/v1/artifacts/{artifactId}/clone", tags: ["Clones"], summary: "Create a Clone Draft",
  description: "Copies the explicitly selected immutable Version into a private Draft. First publication creates a new Artifact and 0.1.0 Version; Clone creates no PearlHub lineage or provenance.",
  security: [{ BearerAuth: [] }],
  request: {
    params: artifactIdParams,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            sourceVersion: z.string().min(1).max(128),
            name: z.string().trim().min(1).max(200),
            slug: z.string().regex(artifactSlugPattern),
            visibility: z.enum(["private", "unlisted", "public"]),
          }).strict(),
        },
      },
    },
  },
  responses: {
    201: { description: "Editable Clone Draft created from the selected Version.", content: { "application/json": { schema: draftResponseSchema } } },
    400: { description: "Invalid Clone request.", content: { "application/json": { schema: errorResponseSchema } } },
    401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } },
    403: { description: "The caller cannot read the source Artifact.", content: { "application/json": { schema: errorResponseSchema } } },
    404: { description: "Source Artifact or Version was not found.", content: { "application/json": { schema: errorResponseSchema } } },
    409: { description: "The source Version has no usable complete content snapshot.", content: { "application/json": { schema: errorResponseSchema } } },
    410: { description: "Source Artifact has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } },
    500: { description: "Unexpected internal error.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const deleteArtifactRoute = createRoute({
  method: "delete", path: "/api/v1/artifacts/{artifactId}", tags: ["Artifacts"], summary: "Tombstone an Artifact",
  security: [{ BearerAuth: [] }],
  request: { params: artifactIdParams },
  responses: {
    204: { description: "Artifact tombstoned; historical content and relationships are retained." },
    401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } },
    403: { description: "The caller cannot delete this Artifact.", content: { "application/json": { schema: errorResponseSchema } } },
    404: { description: "Artifact was never found.", content: { "application/json": { schema: errorResponseSchema } } },
    410: { description: "Artifact has already been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } },
    500: { description: "Unexpected internal error.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const importBodySchema = z.discriminatedUnion("sourceType", [
  z.object({
    sourceType: z.literal("pasted"),
    name: z.string().trim().min(1).max(200),
    slug: z.string().regex(artifactSlugPattern),
    visibility: z.enum(["private", "unlisted", "public"]),
    content: z.string().min(1).max(1_048_576),
  }).strict(),
  z.object({
    sourceType: z.literal("github"),
    name: z.string().trim().min(1).max(200),
    slug: z.string().regex(artifactSlugPattern),
    visibility: z.enum(["private", "unlisted", "public"]),
    sourceUrl: z.string().trim().min(1).max(2_048).url().refine((value) => {
      try {
        const url = new URL(value);
        return url.protocol === "https:" && url.hostname === "raw.githubusercontent.com";
      } catch {
        return false;
      }
    }, "Only HTTPS URLs from raw.githubusercontent.com are supported."),
  }).strict(),
]).openapi("ImportRequest");
const importRoute = createRoute({
  method: "post", path: "/api/v1/imports/github", tags: ["Imports"], summary: "Create an Import Draft",
  description: "Accepts pasted Markdown/Skill content or fetches an allowlisted raw.githubusercontent.com URL. Returns an editable Draft; publication is a separate operation.",
  security: [{ BearerAuth: [] }],
  request: { body: { required: true, content: { "application/json": { schema: importBodySchema } } } },
  responses: {
    201: { description: "Editable Import Draft created.", content: { "application/json": { schema: draftResponseSchema } } },
    400: { description: "Invalid input, unsupported URL, or invalid content.", content: { "application/json": { schema: errorResponseSchema } } },
    401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } },
    502: { description: "GitHub source could not be retrieved.", content: { "application/json": { schema: errorResponseSchema } } },
    504: { description: "GitHub source request timed out.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});

const createArtifactRoute = createRoute({
  method: "post",
  path: "/api/v1/artifacts",
  tags: ["Artifacts"],
  summary: "Create an Artifact (retired)",
  description: "Retired: create a Draft and publish it to create its Artifact identity atomically.",
  deprecated: true,
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: {
        "application/json": {
          schema: createArtifactBodySchema,
        },
      },
      required: true,
    },
  },
  responses: {
    410: {
      description: "Artifact creation must use the Draft and Publish workflow.",
      content: { "application/json": { schema: errorResponseSchema } },
    },
    400: {
      description: "Malformed or invalid request.",
      content: { "application/json": { schema: errorResponseSchema } },
    },
    401: {
      description: "Authentication is required.",
      content: { "application/json": { schema: errorResponseSchema } },
    },
    409: {
      description: "The owner already has an Artifact with this slug.",
      content: { "application/json": { schema: errorResponseSchema } },
    },
    500: {
      description: "Unexpected internal error.",
      content: { "application/json": { schema: errorResponseSchema } },
    },
  },
});

const createDraftRoute = createRoute({
  method: "post", path: "/api/v1/drafts", tags: ["Drafts"], summary: "Create a private Draft",
  security: [{ BearerAuth: [] }],
  request: { body: { required: true, content: { "application/json": { schema: draftInputSchema } } } },
  responses: { 201: { description: "Draft created.", content: { "application/json": { schema: draftResponseSchema } } }, 400: { description: "Invalid Draft.", content: { "application/json": { schema: errorResponseSchema } } }, 401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } } },
});
const listDraftsRoute = createRoute({
  method: "get", path: "/api/v1/drafts", tags: ["Drafts"], summary: "List the caller's active Drafts",
  security: [{ BearerAuth: [] }],
  responses: {
    200: { description: "Active Draft summaries owned by the authenticated caller.", content: { "application/json": { schema: z.array(draftSummaryResponseSchema) } } },
    401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const revisionBody = z.object({ revision: z.number().int().positive() }).strict();
const publishRoute = createRoute({
  method: "post", path: "/api/v1/drafts/{draftId}/publish", tags: ["Drafts"], summary: "Publish a Draft",
  description: "Publishing an Artifact work-copy applies its Draft visibility to the Artifact in the same transaction that creates the next immutable Version.",
  security: [{ BearerAuth: [] }], request: { params: draftIdParams, body: { required: true, content: { "application/json": { schema: revisionBody } } } },
  responses: { 201: { description: "Artifact and immutable version published atomically.", content: { "application/json": { schema: publishedVersionResponseSchema } } }, 400: { description: "Invalid Draft or version.", content: { "application/json": { schema: errorResponseSchema } } }, 401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } }, 409: { description: "Stale Draft, slug, or version conflict.", content: { "application/json": { schema: errorResponseSchema } } }, 410: { description: "The Artifact associated with this Draft has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } } },
});
const getDraftRoute = createRoute({
  method: "get", path: "/api/v1/drafts/{draftId}", tags: ["Drafts"], summary: "Read a Draft",
  security: [{ BearerAuth: [] }], request: { params: draftIdParams },
  responses: { 200: { description: "Owner-authorized Draft.", content: { "application/json": { schema: draftResponseSchema } } }, 401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } }, 404: { description: "Draft not found.", content: { "application/json": { schema: errorResponseSchema } } } },
});
const updateDraftRoute = createRoute({
  method: "put", path: "/api/v1/drafts/{draftId}", tags: ["Drafts"], summary: "Update a Draft",
  description: "For an Artifact work-copy, changing Draft visibility takes effect on the Artifact only when the updated Draft revision is published.",
  security: [{ BearerAuth: [] }], request: { params: draftIdParams, body: { required: true, content: { "application/json": { schema: draftInputSchema.extend({ revision: z.number().int().positive() }) } } } },
  responses: { 200: { description: "Draft updated.", content: { "application/json": { schema: draftResponseSchema } } }, 400: { description: "Invalid Draft.", content: { "application/json": { schema: errorResponseSchema } } }, 401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } }, 409: { description: "Stale Draft revision.", content: { "application/json": { schema: errorResponseSchema } } } },
});
const deleteDraftRoute = createRoute({
  method: "delete", path: "/api/v1/drafts/{draftId}", tags: ["Drafts"], summary: "Discard a Draft",
  security: [{ BearerAuth: [] }], request: { params: draftIdParams, query: z.object({ revision: z.coerce.number().int().positive() }) },
  responses: { 204: { description: "Draft discarded." }, 401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } }, 409: { description: "Stale Draft revision.", content: { "application/json": { schema: errorResponseSchema } } } },
});
const listVersionsRoute = createRoute({
  method: "get", path: "/api/v1/artifacts/{artifactId}/versions", tags: ["Artifact Versions"], summary: "List published versions",
  security: [{}, { BearerAuth: [] }], request: { params: artifactIdParams },
  responses: { 200: { description: "Published versions of a visible Artifact.", content: { "application/json": { schema: z.array(publishedVersionResponseSchema) } } }, 404: { description: "Artifact not found.", content: { "application/json": { schema: errorResponseSchema } } }, 409: { description: "A legacy version has no stored PostgreSQL content snapshot.", content: { "application/json": { schema: errorResponseSchema } } }, 410: { description: "Artifact has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } } },
});
const getVersionRoute = createRoute({
  method: "get", path: "/api/v1/artifacts/{artifactId}/versions/{version}", tags: ["Artifact Versions"], summary: "Read a published version",
  security: [{}, { BearerAuth: [] }], request: { params: artifactVersionParams },
  responses: { 200: { description: "Complete immutable version snapshot.", content: { "application/json": { schema: publishedVersionResponseSchema } } }, 404: { description: "Artifact or version not found.", content: { "application/json": { schema: errorResponseSchema } } }, 410: { description: "Artifact has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } } },
});
const getVersionDependenciesRoute = createRoute({
  method: "get",
  path: "/api/v1/artifacts/{artifactId}/versions/{version}/dependencies",
  tags: ["Dependencies"],
  summary: "Read dependencies for a published version",
  description: "Returns declarations and persisted resolution history for exactly the requested Artifact Version. The path requires a UUID and strict SemVer 2.x version. This read does not resolve dependencies or mutate data.",
  operationId: "getArtifactVersionDependencies",
  security: [{}, { BearerAuth: [] }],
  request: { params: dependencyVersionParams },
  responses: {
    200: { description: "Recorded declarations and any stored resolution history.", content: { "application/json": { schema: artifactVersionDependenciesResponseSchema } } },
    400: { description: "Invalid Artifact identifier or Version.", content: { "application/json": { schema: errorResponseSchema } } },
    403: { description: "The caller cannot read this Artifact.", content: { "application/json": { schema: errorResponseSchema } } },
    404: { description: "Artifact or Version was not found or is not visible to the caller.", content: { "application/json": { schema: errorResponseSchema } } },
    410: { description: "Artifact has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } },
    500: { description: "Unexpected internal error.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const getVersionCompatibilityReportsRoute = createRoute({
  method: "get",
  path: "/api/v1/artifacts/{artifactId}/versions/{version}/compatibility",
  tags: ["Compatibility"],
  summary: "Read compatibility reports for a published version",
  description: "Returns persisted compatibility reports for exactly the requested source Artifact Version. This read does not recompute compatibility or mutate data.",
  operationId: "getArtifactVersionCompatibilityReports",
  security: [{}, { BearerAuth: [] }],
  request: { params: artifactVersionParams },
  responses: {
    200: { description: "Persisted compatibility reports, ordered by creation time and report ID; an empty array means no reports are stored.", content: { "application/json": { schema: z.array(compatibilityReportResponseSchema) } } },
    400: { description: "Invalid Artifact identifier or Version.", content: { "application/json": { schema: errorResponseSchema } } },
    403: { description: "The caller cannot read this Artifact.", content: { "application/json": { schema: errorResponseSchema } } },
    404: { description: "Artifact or Version was not found or is not visible to the caller.", content: { "application/json": { schema: errorResponseSchema } } },
    410: { description: "Artifact has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } },
    500: { description: "Unexpected internal error.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const createVersionDependencyResolutionRoute = createRoute({
  method: "post",
  path: "/api/v1/artifacts/{artifactId}/versions/{version}/dependency-resolutions",
  tags: ["Dependencies"],
  summary: "Resolve direct dependencies for a published version",
  description: "Creates a persisted immutable resolution run for the exact published source Version. Requires source write access and current read access to every resolved target. The request has no body.",
  operationId: "createArtifactVersionDependencyResolution",
  security: [{ BearerAuth: [] }],
  request: { params: dependencyVersionParams },
  responses: {
    200: { description: "The newly persisted direct-dependency resolution manifest.", content: { "application/json": { schema: dependencyResolutionRunResponseSchema } } },
    400: { description: "Invalid source Version or a declared dependency could not be resolved.", content: { "application/json": { schema: errorResponseSchema } } },
    401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } },
    403: { description: "The caller cannot write to the source Artifact.", content: { "application/json": { schema: errorResponseSchema } } },
    404: { description: "Source Artifact or Version was not found or is not visible.", content: { "application/json": { schema: errorResponseSchema } } },
    409: { description: "Source Version content is unavailable.", content: { "application/json": { schema: errorResponseSchema } } },
    410: { description: "Source Artifact has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } },
    500: { description: "Unexpected internal error.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const exportBundleRoute = createRoute({
  method: "get",
  path: "/api/v1/artifacts/{artifactId}/versions/{version}/exports/{runId}/bundle.zip",
  tags: ["Exports"],
  summary: "Download a locked Portable Bundle",
  description: "Exports the exact source Artifact Version and explicitly selected resolution run. It does not resolve dependencies again.",
  operationId: "exportArtifactVersionBundle",
  security: [{}, { BearerAuth: [] }],
  request: { params: exportParams },
  responses: {
    200: { description: "A reproducible ZIP Portable Bundle.", content: { "application/zip": { schema: z.string().base64() } } },
    400: { description: "The run or composition is invalid or unsupported.", content: { "application/json": { schema: errorResponseSchema } } },
    403: { description: "The caller cannot read the source or a required dependency.", content: { "application/json": { schema: errorResponseSchema } } },
    404: { description: "Source, Version, run or readable dependency was not found.", content: { "application/json": { schema: errorResponseSchema } } },
    409: { description: "Required content is unavailable or invalid.", content: { "application/json": { schema: errorResponseSchema } } },
    410: { description: "The source Artifact or dependency has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const getPublicSkillRoute = createRoute({
  method: "get",
  path: "/api/v1/artifacts/{artifactId}/versions/{version}/skill.md",
  tags: ["Public AI"],
  summary: "Read canonical public Skill Markdown",
  operationId: "getPublicArtifactVersionSkill",
  security: [{}],
  request: { params: publicSkillParams },
  responses: {
    200: { description: "Canonical Skill instructions verbatim.", content: { "text/markdown": { schema: z.string() } } },
    404: { description: "The public Artifact or exact Version was not found.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const getPublicManifestRoute = createRoute({
  method: "get",
  path: "/api/v1/artifacts/{artifactId}/versions/{version}/manifest/{runId}",
  tags: ["Public AI"],
  summary: "Read a public locked composition manifest",
  operationId: "getPublicArtifactVersionManifest",
  security: [{}],
  request: { params: publicManifestParams },
  responses: {
    200: { description: "Exact public composition manifest.", content: { "application/json": { schema: publicManifestResponseSchema } } },
    400: { description: "The run or composition is invalid or unsupported.", content: { "application/json": { schema: errorResponseSchema } } },
    404: { description: "The public source or required dependency was not found.", content: { "application/json": { schema: errorResponseSchema } } },
  },
});
const workCopyRoute = createRoute({
  method: "post", path: "/api/v1/artifacts/{artifactId}/versions/{version}/work-copy", tags: ["Drafts"], summary: "Create a Draft work-copy",
  security: [{ BearerAuth: [] }], request: { params: artifactVersionParams },
  responses: { 201: { description: "New Draft based on the selected immutable version.", content: { "application/json": { schema: draftResponseSchema } } }, 401: { description: "Authentication is required.", content: { "application/json": { schema: errorResponseSchema } } }, 409: { description: "An active Draft already exists or source content is unavailable.", content: { "application/json": { schema: errorResponseSchema } } }, 410: { description: "Artifact has been tombstoned.", content: { "application/json": { schema: errorResponseSchema } } } },
});

type HttpEnvironment = {
  Variables: {
    principal: AuthenticatedPrincipal;
  };
};

export interface HttpAppDependencies {
  listArtifacts: Pick<ListArtifactsService, "execute">;
  artifactReads?: ArtifactReadService;
  artifactVersionDependencies?: Pick<DraftWorkflowService, "getVersionDependencies">;
  artifactVersionCompatibilityReports?: Pick<DraftWorkflowService, "getVersionCompatibilityReports">;
  resolveSourceVersionDependencies?: Pick<SourceVersionDependencyResolution, "execute">;
  portableBundle?: PortableBundleService;
  updateArtifactMetadata?: Pick<UpdateArtifactMetadataService, "execute">;
  drafts?: DraftWorkflow;
  deleteArtifact?: Pick<DeleteArtifactService, "execute">;
  importDraft?: Pick<ImportDraftService, "execute">;
  authenticator: Authenticator;
  corsOrigins?: string[];
  readinessCheck?: () => Promise<void>;
}

export function createHttpApp(dependencies: HttpAppDependencies) {
  const app = new OpenAPIHono<HttpEnvironment>({
    defaultHook: (result) => {
      if (!result.success) {
          const issue = result.error.issues[0];
          const field = issue?.path[0];
          if (field === "slug") {
            throw new DomainError(
              "INVALID_REQUEST",
              "Slug must use lowercase letters, numbers, and single hyphens.",
            );
          }
          if (field === "name") {
            throw new DomainError("INVALID_REQUEST", "Name is required and must be 200 characters or fewer.");
          }
          if (field === "visibility") {
            throw new DomainError("INVALID_REQUEST", "Visibility must be private, unlisted, or public.");
          }
          if (field === "sourceUrl") {
            throw new DomainError("INVALID_REQUEST", "Only an HTTPS raw.githubusercontent.com URL is supported.");
          }
          if (field === "content") {
            const contentField = issue?.path[1];
            if (contentField === "instructions") {
              throw new DomainError("INVALID_REQUEST", "Instructions are required.");
            }
            if (contentField === "knowledgeFiles") {
              throw new DomainError("INVALID_REQUEST", "Knowledge file paths and content are required.");
            }
            if (contentField === "dependencies") {
              throw new DomainError("INVALID_REQUEST", "Each dependency requires a Target Artifact ID and declared SemVer range.");
            }
            if (contentField === "tags") {
              throw new DomainError("INVALID_REQUEST", "Tags must be lowercase kebab-case, 50 characters or fewer, with at most 10 tags.");
            }
          }
        throw new DomainError("INVALID_REQUEST", "Request body is invalid.");
      }
    },
  });

  if (dependencies.corsOrigins !== undefined) {
    app.use("/api/*", cors({
      origin: dependencies.corsOrigins,
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Authorization", "Content-Type"],
      maxAge: 600,
    }));
  }

  app.get("/healthz", (context) => context.json({ status: "ok" }, 200));
  app.get("/health", (context) => context.json({ status: "ok" }, 200));
  app.get("/readyz", async (context) => {
    if (dependencies.readinessCheck) {
      try {
        await dependencies.readinessCheck();
      } catch {
        console.error("Readiness check failed.");
        return context.json({ status: "unavailable" }, 503);
      }
    }
    return context.json({ status: "ready" }, 200);
  });

  app.use("/api/v1/artifacts", async (context, next) => {
    if (context.req.method !== "POST" || context.req.path !== "/api/v1/artifacts") {
      await next();
      return;
    }
    const principal = await dependencies.authenticator.authenticate(context.req.raw.headers);
    if (!principal) throw new DomainError("UNAUTHENTICATED", "Authentication is required.");
    if (!context.req.header("content-type")?.toLowerCase().startsWith("application/json")) {
      throw new DomainError("INVALID_REQUEST", "Content-Type must be application/json.");
    }
    try {
      await context.req.raw.clone().json();
    } catch {
      throw new DomainError("INVALID_REQUEST", "Request body must contain valid JSON.");
    }
    await next();
  });

  app.openapi(listArtifactsRoute, async (context) => {
    const principal = await dependencies.authenticator.authenticate(context.req.raw.headers);
    const query = parseArtifactDiscoveryQuery(new URL(context.req.url).searchParams, principal?.userId ?? null);
    const page = await dependencies.listArtifacts.execute(query);
    return context.json(toArtifactDiscoveryResponse(page), 200);
  });

  app.openapi(getArtifactRoute, async (context) => {
    if (!dependencies.artifactReads) throw new Error("Artifact read workflow is not configured.");
    const principal = await dependencies.authenticator.authenticate(context.req.raw.headers);
    const artifact = await dependencies.artifactReads.getArtifact({
      actorId: principal?.userId ?? null,
      artifactId: context.req.valid("param").artifactId,
    });
    return context.json(toArtifactResponse(artifact), 200);
  });

  app.openapi(getCurrentUserRoute, async (context) => {
    const principal = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    return context.json({ userId: principal.userId }, 200);
  });

  app.openapi(updateArtifactMetadataRoute, async (context) => {
    const actor = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    if (!dependencies.updateArtifactMetadata) throw new Error("Artifact metadata update is not configured.");
    const { visibility } = context.req.valid("json");
    const artifact = await dependencies.updateArtifactMetadata.execute({
      actorId: actor.userId,
      artifactId: context.req.valid("param").artifactId,
      visibility,
    });
    return context.json(toArtifactResponse(artifact), 200);
  });

  app.openapi(getArtifactLineageRoute, async (context) => {
    if (!dependencies.artifactReads) throw new Error("Artifact read workflow is not configured.");
    const principal = await dependencies.authenticator.authenticate(context.req.raw.headers);
    const lineage = await dependencies.artifactReads.getArtifactLineage({
      actorId: principal?.userId ?? null,
      artifactId: context.req.valid("param").artifactId,
    });
    return context.json(toArtifactLineageResponse(lineage), 200);
  });

  app.openapi(createArtifactRoute, async (context) => {
    throw new DomainError("ARTIFACT_CREATION_REQUIRES_DRAFT", "Create a Draft and publish it to create an Artifact.");
  });

  app.openapi(createDraftRoute, async (context) => {
    const actor = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    if (!dependencies.drafts) throw new Error("Draft workflow is not configured.");
    const input = context.req.valid("json");
    const { name, slug, visibility, content } = input;
    const draft = await dependencies.drafts.create({ actorId: actor.userId, name, slug, visibility, content });
    return context.json(toDraftResponse(draft), 201);
  });
  app.openapi(forkRoute, async (context) => {
    const actor = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    if (!dependencies.drafts) throw new Error("Draft workflow is not configured.");
    const { artifactId } = context.req.valid("param");
    const draft = await dependencies.drafts.createFork({ actorId: actor.userId, sourceArtifactId: artifactId, ...context.req.valid("json") });
    return context.json(toDraftResponse(draft), 201);
  });
  app.openapi(cloneRoute, async (context) => {
    const actor = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    if (!dependencies.drafts) throw new Error("Draft workflow is not configured.");
    const { artifactId } = context.req.valid("param");
    const draft = await dependencies.drafts.createClone({ actorId: actor.userId, sourceArtifactId: artifactId, ...context.req.valid("json") });
    return context.json(toDraftResponse(draft), 201);
  });
  app.openapi(deleteArtifactRoute, async (context) => {
    const actor = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    if (!dependencies.deleteArtifact) throw new Error("Artifact deletion is not configured.");
    await dependencies.deleteArtifact.execute({ actorId: actor.userId, artifactId: context.req.valid("param").artifactId });
    return context.body(null, 204);
  });
  app.openapi(importRoute, async (context) => {
    const actor = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    if (!dependencies.importDraft) throw new Error("Import workflow is not configured.");
    const body = context.req.valid("json");
    const draft = await dependencies.importDraft.execute({ actorId: actor.userId, ...body });
    return context.json(toDraftResponse(draft), 201);
  });
  app.openapi(listDraftsRoute, async (context) => {
    const actor = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    if (!dependencies.drafts) throw new Error("Draft workflow is not configured.");
    const drafts = await dependencies.drafts.list({ actorId: actor.userId });
    return context.json(drafts.map(toDraftSummaryResponse), 200);
  });
  app.openapi(getDraftRoute, async (context) => {
    const actor = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    if (!dependencies.drafts) throw new Error("Draft workflow is not configured.");
    return context.json(toDraftResponse(await dependencies.drafts.get({ actorId: actor.userId, draftId: context.req.valid("param").draftId })), 200);
  });
  app.openapi(updateDraftRoute, async (context) => {
    const actor = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    if (!dependencies.drafts) throw new Error("Draft workflow is not configured.");
    const { revision, ...input } = context.req.valid("json");
    return context.json(toDraftResponse(await dependencies.drafts.update({ actorId: actor.userId, draftId: context.req.valid("param").draftId, revision, ...input })), 200);
  });
  app.openapi(deleteDraftRoute, async (context) => {
    const actor = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    if (!dependencies.drafts) throw new Error("Draft workflow is not configured.");
    await dependencies.drafts.discard({ actorId: actor.userId, draftId: context.req.valid("param").draftId, revision: context.req.valid("query").revision });
    return context.body(null, 204);
  });
  app.openapi(publishRoute, async (context) => {
    const actor = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    if (!dependencies.drafts) throw new Error("Draft workflow is not configured.");
    const result = await dependencies.drafts.publish({ actorId: actor.userId, draftId: context.req.valid("param").draftId, revision: context.req.valid("json").revision });
    return context.json(toPublishedResponse(result.artifact, result.version), 201);
  });
  app.openapi(workCopyRoute, async (context) => {
    const actor = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    if (!dependencies.drafts) throw new Error("Draft workflow is not configured.");
    const { artifactId, version } = context.req.valid("param");
    return context.json(toDraftResponse(await dependencies.drafts.createWorkCopy({ actorId: actor.userId, artifactId, version })), 201);
  });
  app.openapi(listVersionsRoute, async (context) => {
    if (!dependencies.drafts) throw new Error("Draft workflow is not configured.");
    const principal = await dependencies.authenticator.authenticate(context.req.raw.headers);
    const { artifactId } = await context.req.valid("param");
    const result = await dependencies.drafts.listPublishedVersions({ actorId: principal?.userId ?? null, artifactId });
    if (result.versions.some((version) => !version.contentSnapshot || !isCompleteSnapshot(version.contentSnapshot))) {
      throw new DomainError("VERSION_CONTENT_UNAVAILABLE", "One or more legacy Artifact Versions have no PostgreSQL content snapshot.");
    }
    return context.json(result.versions.map((version) => toVersionResponse(result.artifact, version, requireCompleteSnapshot(version.contentSnapshot))), 200);
  });
  app.openapi(getVersionRoute, async (context) => {
    if (!dependencies.drafts) throw new Error("Draft workflow is not configured.");
    const principal = await dependencies.authenticator.authenticate(context.req.raw.headers);
    const { artifactId, version } = await context.req.valid("param");
    const result = await dependencies.drafts.getPublishedVersion({ actorId: principal?.userId ?? null, artifactId, version });
    return context.json(toVersionResponse(result.artifact, result.version, requireCompleteSnapshot(result.version.contentSnapshot)), 200);
  });
  app.openapi(getVersionDependenciesRoute, async (context) => {
    const { artifactId, version } = context.req.valid("param");
    parseSemVer(version);
    if (!dependencies.artifactVersionDependencies) throw new Error("Artifact Version dependency reads are not configured.");
    const principal = await dependencies.authenticator.authenticate(context.req.raw.headers);
    const result = await dependencies.artifactVersionDependencies.getVersionDependencies({
      actorId: principal?.userId ?? null,
      artifactId,
      version,
    });
    return context.json({
      artifactId: result.artifactId,
      version: result.version,
      dependencies: result.dependencies.map((dependency) => ({
        targetArtifactId: dependency.targetArtifactId,
        declaredRange: dependency.declaredRange,
        resolutionState: dependency.resolutionState,
        resolutions: dependency.resolutions.map((resolution) => ({
          version: resolution.version,
          resolvedAt: resolution.resolvedAt.toISOString(),
        })),
      })),
    }, 200);
  });
  app.openapi(getVersionCompatibilityReportsRoute, async (context) => {
    if (!dependencies.artifactVersionCompatibilityReports) throw new Error("Artifact Version compatibility reads are not configured.");
    const principal = await dependencies.authenticator.authenticate(context.req.raw.headers);
    const { artifactId, version } = await context.req.valid("param");
    const reports = await dependencies.artifactVersionCompatibilityReports.getVersionCompatibilityReports({
      actorId: principal?.userId ?? null,
      artifactId,
      version,
    });
    return context.json(reports.map(toCompatibilityReportResponse), 200);
  });
  app.openapi(createVersionDependencyResolutionRoute, async (context) => {
    if (!dependencies.drafts) throw new Error("Draft workflow is not configured.");
    if (!dependencies.resolveSourceVersionDependencies) throw new Error("Artifact Version dependency resolution is not configured.");
    const principal = await requirePrincipal(dependencies.authenticator, context.req.raw.headers);
    const { artifactId, version } = context.req.valid("param");
    parseSemVer(version);
    const source = await dependencies.drafts.getPublishedVersion({
      actorId: principal.userId,
      artifactId,
      version,
    });
    const result = await dependencies.resolveSourceVersionDependencies.execute({
      actorId: principal.userId,
      sourceArtifactVersionId: source.version.id,
    });
    return context.json({
      runId: result.runId,
      sourceArtifactVersionId: result.sourceArtifactVersionId,
      createdAt: result.createdAt.toISOString(),
      manifestVersion: result.manifestVersion,
      resolverPolicyVersion: result.resolverPolicyVersion,
      manifestHash: result.manifestHash,
      dependencies: result.dependencies.map((dependency) => ({
        dependencyId: dependency.dependencyId,
        targetArtifactId: dependency.targetArtifactId,
        declaredRange: dependency.declaredRange,
        resolvedArtifactVersionId: dependency.resolvedArtifactVersionId,
        resolvedVersion: dependency.resolvedVersion,
        resolvedContentHash: dependency.resolvedContentHash,
        resolvedAt: dependency.resolvedAt.toISOString(),
      })),
    }, 200);
  });
  app.openapi(exportBundleRoute, async (context) => {
    if (!dependencies.portableBundle) throw new Error("Portable Bundle export is not configured.");
    const principal = await dependencies.authenticator.authenticate(context.req.raw.headers);
    const { artifactId, version, runId: rawRunId } = context.req.valid("param");
    const runId = rawRunId.endsWith(".zip") ? rawRunId.slice(0, -4) : rawRunId;
    parseSemVer(version);
    const result = await dependencies.portableBundle.execute({
      actorId: principal?.userId ?? null,
      artifactId,
      version,
      runId,
    });
    const body = result.archive.buffer.slice(
      result.archive.byteOffset,
      result.archive.byteOffset + result.archive.byteLength,
    ) as ArrayBuffer;
    return context.body(body, 200, {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
      "Cache-Control": "private, max-age=0",
    });
  });
  app.openapi(getPublicSkillRoute, async (context) => {
    if (!dependencies.portableBundle) throw new Error("Portable Bundle public access is not configured.");
    const { artifactId, version } = context.req.valid("param");
    parseSemVer(version);
    const result = await dependencies.portableBundle.getPublicSkill({ artifactId, version });
    return context.body(result.instructions, 200, {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    });
  });
  app.openapi(getPublicManifestRoute, async (context) => {
    if (!dependencies.portableBundle) throw new Error("Portable Bundle public access is not configured.");
    const { artifactId, version, runId } = context.req.valid("param");
    parseSemVer(version);
    const result = await dependencies.portableBundle.getPublicManifest({ artifactId, version, runId });
    return context.json(result, 200);
  });

  app.onError((error, context) => {
    const mapped = mapHttpError(error);
    if (mapped.status === 500) {
      console.error("Unhandled HTTP error", {
        method: context.req.method,
        path: new URL(context.req.url).pathname,
        ...getHttpErrorLogDetails(error),
      });
    }
    return context.json(mapped.body, mapped.status);
  });

  app.openAPIRegistry.registerComponent("securitySchemes", "BearerAuth", {
    type: "http",
    scheme: "bearer",
  });
  app.doc("/openapi.json", {
    openapi: "3.1.0",
    info: {
      title: "PearlHub API",
      version: "1.0.0",
    },
  });

  return app;
}

function getHttpErrorLogDetails(error: unknown) {
  const errorCode = getErrorCode(error);
  const details = {
    errorName: error instanceof Error ? error.name : typeof error,
    ...(errorCode === undefined ? {} : { errorCode }),
  };
  if (!(error instanceof Error) || process.env.NODE_ENV === "production") return details;

  return {
    ...details,
    message: error.message.slice(0, 1_000),
    ...(error.stack === undefined ? {} : { stack: error.stack.slice(0, 5_000) }),
  };
}

function getErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code.slice(0, 64) : undefined;
}

function toDraftResponse(draft: import("../domain/draft.js").Draft) {
  const value = draft.snapshot();
  return { ...value, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() };
}

function toDraftSummaryResponse(draft: import("../domain/draft.js").Draft) {
  const value = draft.snapshot();
  return {
    id: value.id,
    artifactId: value.artifactId,
    baseVersionId: value.baseVersionId,
    name: value.name,
    slug: value.slug,
    visibility: value.visibility,
    state: "active" as const,
    revision: value.revision,
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString(),
  };
}

interface CompleteSnapshot {
  [key: string]: unknown;
  instructions: string;
  knowledgeFiles: Array<{ path: string; content: string; contentHash: string }>;
  dependencies: Array<{ targetArtifactId: string; declaredRange: string }>;
}

function toVersionResponse(
  artifact: import("../domain/artifact.js").Artifact,
  version: import("../domain/artifact-version.js").ArtifactVersion,
  content: CompleteSnapshot,
) {
  return {
    artifact: toArtifactResponse(artifact),
    version: {
      id: version.id, artifactId: version.artifactId, version: version.version, contentHash: version.contentHash,
      publishedAt: version.publishedAt.toISOString(), content,
    },
  };
}

function toPublishedResponse(artifact: import("../domain/artifact.js").Artifact, version: import("../domain/artifact-version.js").ArtifactVersion) {
  return toVersionResponse(artifact, version, requireCompleteSnapshot(version.contentSnapshot));
}

function isCompleteSnapshot(content: Record<string, unknown> | null): content is CompleteSnapshot {
  if (!content) return false;
  return typeof content.instructions === "string"
    && Array.isArray(content.knowledgeFiles)
    && content.knowledgeFiles.every((file) => file !== null && typeof file === "object"
      && "path" in file && typeof file.path === "string"
      && "content" in file && typeof file.content === "string"
      && "contentHash" in file && typeof file.contentHash === "string")
    && Array.isArray(content.dependencies)
    && content.dependencies.every((dependency) => dependency !== null && typeof dependency === "object"
      && "targetArtifactId" in dependency && typeof dependency.targetArtifactId === "string"
      && "declaredRange" in dependency && typeof dependency.declaredRange === "string");
}

function requireCompleteSnapshot(content: Record<string, unknown> | null): CompleteSnapshot {
  if (!isCompleteSnapshot(content)) {
    throw new DomainError("VERSION_CONTENT_UNAVAILABLE", "This legacy Artifact Version has no PostgreSQL content snapshot.");
  }
  return content;
}

async function requirePrincipal(authenticator: Authenticator, headers: Headers): Promise<AuthenticatedPrincipal> {
  const principal = await authenticator.authenticate(headers);
  if (!principal) throw new DomainError("UNAUTHENTICATED", "Authentication is required.");
  return principal;
}
