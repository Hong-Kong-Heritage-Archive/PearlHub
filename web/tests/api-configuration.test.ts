import { afterEach, describe, expect, it, vi } from "vitest";
import { requestArtifacts, type DiscoveryFilters } from "../lib/discovery";
import { listDrafts } from "../lib/drafts";
import {
  buildPearlHubApiUrl,
  PearlHubApiConfigurationError,
} from "../lib/api-config";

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
  it("uses same-origin URLs when the API base is unset", () => {
    vi.stubEnv("NEXT_PUBLIC_PEARLHUB_API_BASE_URL", undefined);
    expect(buildPearlHubApiUrl("/me").toString()).toBe("http://localhost:3000/api/v1/me");
  });

  it("uses same-origin URLs when the API base is empty", () => {
    vi.stubEnv("NEXT_PUBLIC_PEARLHUB_API_BASE_URL", "");
    expect(buildPearlHubApiUrl("/artifacts").toString()).toBe("http://localhost:3000/api/v1/artifacts");
  });

  it("preserves explicit local cross-origin configuration", () => {
    vi.stubEnv("NEXT_PUBLIC_PEARLHUB_API_BASE_URL", "http://localhost:8080");
    expect(buildPearlHubApiUrl("/me").toString()).toBe("http://localhost:8080/api/v1/me");
  });

  it("preserves an explicitly configured HTTPS API URL", () => {
    vi.stubEnv("NEXT_PUBLIC_PEARLHUB_API_BASE_URL", "https://api.example.test");
    expect(buildPearlHubApiUrl("/artifacts").toString()).toBe("https://api.example.test/api/v1/artifacts");
  });

  it("rejects invalid and credential-bearing API URLs", () => {
    vi.stubEnv("NEXT_PUBLIC_PEARLHUB_API_BASE_URL", "not a URL");
    expect(() => buildPearlHubApiUrl("/me")).toThrow(PearlHubApiConfigurationError);

    vi.stubEnv("NEXT_PUBLIC_PEARLHUB_API_BASE_URL", "https://user:password@api.example.test");
    expect(() => buildPearlHubApiUrl("/me")).toThrow(
      "The PearlHub API base URL must use HTTP(S) and must not include credentials.",
    );
  });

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
