export class PearlHubApiConfigurationError extends Error {
  constructor(message: string, readonly code: "API_URL_NOT_CONFIGURED" | "INVALID_API_URL") {
    super(message);
    this.name = "PearlHubApiConfigurationError";
  }
}

export function buildPearlHubApiUrl(path: string): URL {
  const base = process.env.NEXT_PUBLIC_PEARLHUB_API_BASE_URL?.trim();
  if (!base) {
    const origin = typeof window === "undefined"
      ? "http://pearlhub.local"
      : window.location.origin;
    return new URL(`/api/v1${path}`, origin);
  }

  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new PearlHubApiConfigurationError("The PearlHub API base URL is invalid.", "INVALID_API_URL");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new PearlHubApiConfigurationError(
      "The PearlHub API base URL must use HTTP(S) and must not include credentials.",
      "INVALID_API_URL",
    );
  }
  const root = url.pathname.replace(/\/+$/, "");
  const apiRoot = root.endsWith("/api/v1") ? root : `${root}/api/v1`;
  return new URL(`${apiRoot}${path}`, url.origin);
}
