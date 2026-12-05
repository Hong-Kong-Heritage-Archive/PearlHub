import { describe, expect, it, vi } from "vitest";

import { createHttpApp } from "../../src/http/app.js";

describe("Portable Bundle HTTP routes", () => {
  const authenticator = {
    authenticate: vi.fn(async (headers: Headers) => {
      if (headers.get("authorization") === "Bearer owner-token") {
        return { userId: "owner-id" };
      }
      return null;
    }),
  };

  it("returns a ZIP attachment with the selected run filename", async () => {
    const portableBundle = {
      execute: vi.fn(async () => ({
        filename: "alpha-1.0.0-bundle.zip",
        archive: new Uint8Array([80, 75, 3, 4]),
      })),
      getPublicSkill: vi.fn(),
      getPublicManifest: vi.fn(),
    };
    const app = createHttpApp({
      listArtifacts: { execute: vi.fn() } as never,
      authenticator,
      portableBundle: portableBundle as never,
    });

    const response = await app.request(
      "/api/v1/artifacts/00000000-0000-4000-8000-000000000001/versions/1.0.0/exports/00000000-0000-4000-8000-000000000002/bundle.zip",
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/zip");
    expect(response.headers.get("content-disposition")).toContain("alpha-1.0.0-bundle.zip");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([80, 75, 3, 4]));
  });

  it("returns canonical public Markdown and a public manifest", async () => {
    const portableBundle = {
      execute: vi.fn(),
      getPublicSkill: vi.fn(async () => ({ instructions: "# Skill\n\nDo the task verbatim.\n" })),
      getPublicManifest: vi.fn(async () => ({
        format: "pearlhub-public-manifest",
        formatVersion: 1,
        source: {
          artifactId: "00000000-0000-4000-8000-000000000001",
          name: "Alpha",
          slug: "alpha",
          artifactVersionId: "source-version",
          version: "1.0.0",
          contentHash: "sha256:source",
          skill: { url: "/api/v1/artifacts/source/versions/1.0.0/skill.md" },
        },
        resolution: {
          runId: "00000000-0000-4000-8000-000000000002",
          manifestVersion: 1,
          resolverPolicyVersion: "semver-highest-v1",
          manifestHash: "sha256:manifest",
          dependencies: [],
        },
      })),
    };
    const app = createHttpApp({
      listArtifacts: { execute: vi.fn() } as never,
      authenticator,
      portableBundle: portableBundle as never,
    });

    const skill = await app.request(
      "/api/v1/artifacts/00000000-0000-4000-8000-000000000001/versions/1.0.0/skill.md",
    );
    expect(skill.status).toBe(200);
    expect(skill.headers.get("content-type")).toContain("text/markdown");
    expect(await skill.text()).toBe("# Skill\n\nDo the task verbatim.\n");

    const manifest = await app.request(
      "/api/v1/artifacts/00000000-0000-4000-8000-000000000001/versions/1.0.0/manifest/00000000-0000-4000-8000-000000000002",
    );
    expect(manifest.status).toBe(200);
    expect(await manifest.json()).toMatchObject({
      format: "pearlhub-public-manifest",
      formatVersion: 1,
      resolution: { runId: "00000000-0000-4000-8000-000000000002" },
    });
  });
});
