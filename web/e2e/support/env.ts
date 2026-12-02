export interface E2EEnvironment {
  baseURL: string;
  ownerEmail: string;
  ownerPassword: string;
  secondEmail: string;
  secondPassword: string;
  artifactId: string;
  version: string;
}

export function readE2EEnvironment(): E2EEnvironment {
  return {
    baseURL: process.env.PEARLHUB_E2E_BASE_URL?.trim() || "https://pearlhub-staging.web.app/",
    ownerEmail: process.env.PEARLHUB_E2E_OWNER_EMAIL?.trim() || "",
    ownerPassword: process.env.PEARLHUB_E2E_OWNER_PASSWORD || "",
    secondEmail: process.env.PEARLHUB_E2E_SECOND_USER_EMAIL?.trim() || "",
    secondPassword: process.env.PEARLHUB_E2E_SECOND_USER_PASSWORD || "",
    artifactId: process.env.PEARLHUB_E2E_ARTIFACT_ID?.trim() || "",
    version: process.env.PEARLHUB_E2E_VERSION?.trim() || "",
  };
}
