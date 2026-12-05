import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";

import { FflateBundleArchive } from "../../src/adapters/bundle-zip.js";
import {
  makeSafeBundleFilename,
  parseCompletePearlSnapshot,
} from "../../src/domain/portable-bundle.js";

describe("Portable Bundle", () => {
  it("uses a safe deterministic download filename", () => {
    expect(makeSafeBundleFilename("My / Pearl", "1.0.0")).toBe("My---Pearl-1.0.0-bundle.zip");
  });

  it("rejects mismatched Knowledge file hashes", () => {
    expect(() => parseCompletePearlSnapshot({
      instructions: "Use the Skill",
      knowledgeFiles: [{
        path: "guide.md",
        content: "Changed",
        contentHash: `sha256:${"a".repeat(64)}`,
      }],
      dependencies: [],
    })).toThrow();
  });

  it("creates a stable ZIP with deterministic entry order and data", async () => {
    const archive = new FflateBundleArchive();
    const first = await archive.create([
      { path: "skills/source/SKILL.md", content: "Canonical Skill" },
      { path: "pearl.yaml", content: "format: pearlhub-pearl-bundle\n" },
    ]);
    const second = await archive.create([
      { path: "pearl.yaml", content: "format: pearlhub-pearl-bundle\n" },
      { path: "skills/source/SKILL.md", content: "Canonical Skill" },
    ]);

    expect(first).toEqual(second);
    const entries = unzipSync(first);
    expect(strFromU8(entries["skills/source/SKILL.md"]!)).toBe("Canonical Skill");
    expect(strFromU8(entries["pearl.yaml"]!)).toContain("pearlhub-pearl-bundle");
  });
});
