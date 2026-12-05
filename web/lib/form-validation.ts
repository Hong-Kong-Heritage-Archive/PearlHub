import * as semver from "semver";

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const TAG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function validateName(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "Name is required.";
  if (trimmed.length > 200) return "Name must be 200 characters or fewer.";
  return null;
}

export function validateSlug(value: string): string | null {
  if (!value) return "Slug is required.";
  if (!SLUG_PATTERN.test(value)) {
    return "Slug must use lowercase letters, numbers, and single hyphens.";
  }
  return null;
}

export function validateVisibility(value: string): string | null {
  if (!["private", "unlisted", "public"].includes(value)) {
    return "Visibility must be private, unlisted, or public.";
  }
  return null;
}

export function validateInstructions(value: string): string | null {
  if (typeof value !== "string" || !value.trim()) return "Instructions are required.";
  return null;
}

export function validateKnowledgePath(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "Knowledge file path is required.";
  const normalized = trimmed.replaceAll("\\", "/").replace(/\/+/g, "/");
  if (normalized.startsWith("/")
    || /^[a-z]:\//i.test(normalized)
    || normalized.split("/").some((part) => part === "." || part === ".." || part === "")) {
    return "Knowledge file path must be a safe relative path without traversal segments.";
  }
  return null;
}

export function validateTag(value: string): string | null {
  if (!TAG_PATTERN.test(value)) {
    return "Tags must use lowercase letters, numbers, and single hyphens.";
  }
  if (value.length > 50) return "Each tag must be 50 characters or fewer.";
  return null;
}

export function validateSemVerRange(value: string): string | null {
  if (!value.trim()) return "Declared SemVer range is required.";
  if (semver.validRange(value, { loose: false }) === null) {
    return "Declared SemVer range is invalid.";
  }
  return null;
}

export function validateArtifactId(value: string): string | null {
  if (!value.trim()) return "Target Artifact ID is required.";
  return null;
}

export function validatePastedContent(value: string, maxBytes = 1_048_576): string | null {
  if (!value.trim()) return "Pasted Markdown/Skill content is required.";
  if (new TextEncoder().encode(value).byteLength > maxBytes) {
    return "Pasted content must be no larger than 1 MiB.";
  }
  return null;
}

export function validateRawGitHubUrl(value: string): string | null {
  if (!value.trim()) return "GitHub raw URL is required.";
  if (value.length > 2048) return "GitHub raw URL must be 2048 characters or fewer.";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "GitHub raw URL is invalid.";
  }
  if (url.protocol !== "https:" || url.hostname !== "raw.githubusercontent.com") {
    return "Only HTTPS URLs from raw.githubusercontent.com are supported.";
  }
  return null;
}

export function validateEmail(value: string): string | null {
  if (!value.trim()) return "Email is required.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) return "Enter a valid email address.";
  return null;
}

export function validatePassword(value: string, creatingAccount: boolean): string | null {
  if (!value) return "Password is required.";
  if (creatingAccount && value.length < 6) return "Password must be at least 6 characters.";
  return null;
}
