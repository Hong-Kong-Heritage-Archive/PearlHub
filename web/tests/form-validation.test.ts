import { describe, expect, it } from "vitest";

import {
  validateArtifactId,
  validateEmail,
  validateInstructions,
  validateKnowledgePath,
  validateName,
  validatePassword,
  validatePastedContent,
  validateRawGitHubUrl,
  validateSemVerRange,
  validateSlug,
  validateTag,
  validateVisibility,
} from "../lib/form-validation";

describe("shared form validation", () => {
  it("validates names, slugs and visibility", () => {
    expect(validateName("")).toBe("Name is required.");
    expect(validateName("x".repeat(201))).toBe("Name must be 200 characters or fewer.");
    expect(validateSlug("ShelfScanCSV")).toBe("Slug must use lowercase letters, numbers, and single hyphens.");
    expect(validateSlug("shelf-scan-csv")).toBeNull();
    expect(validateVisibility("secret")).toBe("Visibility must be private, unlisted, or public.");
  });

  it("validates content, tags and dependencies", () => {
    expect(validateInstructions("  ")).toBe("Instructions are required.");
    expect(validateKnowledgePath("../guide.md")).toContain("safe relative path");
    expect(validateKnowledgePath("docs/guide.md")).toBeNull();
    expect(validateTag("Goodreads")).toContain("lowercase");
    expect(validateTag("goodreads")).toBeNull();
    expect(validateArtifactId("")).toBe("Target Artifact ID is required.");
    expect(validateSemVerRange("latest")).toBe("Declared SemVer range is invalid.");
    expect(validateSemVerRange("^2.1.0")).toBeNull();
  });

  it("validates import and authentication fields", () => {
    expect(validatePastedContent("")).toBe("Pasted Markdown/Skill content is required.");
    expect(validateRawGitHubUrl("https://example.com/Skill.md")).toContain("raw.githubusercontent.com");
    expect(validateRawGitHubUrl("https://raw.githubusercontent.com/owner/repo/main/SKILL.md")).toBeNull();
    expect(validateEmail("not-an-email")).toBe("Enter a valid email address.");
    expect(validatePassword("123", true)).toBe("Password must be at least 6 characters.");
  });
});
