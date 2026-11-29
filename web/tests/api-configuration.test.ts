import { afterEach, describe, expect, it, vi } from "vitest";
import { requestArtifacts, type DiscoveryFilters } from "../lib/discovery";
import { listDrafts } from "../lib/drafts";

const filters: DiscoveryFilters = {
  q: "",
  tags: [],
  sort: "createdAt",
  order: "desc",
  limit: 20,
  visibility: "",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("API configuration", () => {
  it("uses same-origin discovery by default", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [], nextCursor: null }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubEnv("NEXT_PUBLIC_PEARLHUB_API_BASE_URL", "");
    vi.stubGlobal("fetch", fetch);

    await expect(requestArtifacts(filters, null, new AbortController().signal)).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(new URL(String(fetch.mock.calls[0]?.[0])).pathname).toBe("/api/v1/artifacts");
  });

  it("uses same-origin Draft requests by default", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify([]), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubEnv("NEXT_PUBLIC_PEARLHUB_API_BASE_URL", "");
    vi.stubGlobal("fetch", fetch);

    await expect(listDrafts()).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(new URL(String(fetch.mock.calls[0]?.[0])).pathname).toBe("/api/v1/drafts");
  });
});
