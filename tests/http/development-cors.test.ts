import { describe, expect, it } from "vitest";
import { parseCorsOrigins, parseDevelopmentCorsOrigins } from "../../src/http/development-cors.js";

describe("parseDevelopmentCorsOrigins", () => {
  it("defaults to the local Next.js development origins", () => {
    expect(parseDevelopmentCorsOrigins(undefined)).toEqual([
      "http://localhost:3000",
      "http://127.0.0.1:3000",
    ]);
  });

  describe("parseCorsOrigins", () => {
    it("uses exact production origins and the production variable name in errors", () => {
      expect(parseCorsOrigins(
        "https://pearlhub-staging.web.app, https://dllm-libray.web.app",
        "PEARLHUB_CORS_ORIGINS",
      )).toEqual([
        "https://pearlhub-staging.web.app",
        "https://dllm-libray.web.app",
      ]);
      expect(() => parseCorsOrigins("ftp://example.test", "PEARLHUB_CORS_ORIGINS"))
        .toThrow("PEARLHUB_CORS_ORIGINS");
    });
  });

  it("normalizes and deduplicates configured origins", () => {
    expect(parseDevelopmentCorsOrigins(" https://web.example.test/,https://web.example.test ")).toEqual([
      "https://web.example.test",
    ]);
  });

  it("accepts an empty list to disable development CORS", () => {
    expect(parseDevelopmentCorsOrigins(" , ")).toEqual([]);
  });

  it.each([
    "*",
    "ftp://web.example.test",
    "http://user:password@localhost:3000",
    "http://localhost:3000/path",
    "http://localhost:3000/?q=1",
  ])("rejects unsafe or non-origin configuration %s", (value) => {
    expect(() => parseDevelopmentCorsOrigins(value)).toThrow("PEARLHUB_DEV_CORS_ORIGINS");
  });
});
