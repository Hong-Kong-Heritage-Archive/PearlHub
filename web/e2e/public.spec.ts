import { expect, test } from "@playwright/test";
import { readE2EEnvironment } from "./support/env";

test("homepage loads with static assets and same-origin public API", async ({ page, request }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Discover Pearls" })).toBeVisible();
  await expect(page.getByRole("link", { name: "PearlHub home" })).toBeVisible();

  const base = readE2EEnvironment().baseURL;
  const discovery = await request.get(new URL("/api/v1/artifacts", base).toString());
  expect(discovery.status()).toBe(200);

  const me = await request.get(new URL("/api/v1/me", base).toString());
  expect(me.status()).toBe(401);
  const invalid = await request.get(new URL("/api/v1/me", base).toString(), {
    headers: { Authorization: "Bearer not-a-valid-firebase-token" },
  });
  expect(invalid.status()).toBe(401);

  expect(errors).toEqual([]);
});

test("dynamic route refresh uses the application shell", async ({ page }) => {
  const env = readE2EEnvironment();
  test.skip(!env.artifactId, "PEARLHUB_E2E_ARTIFACT_ID is required for dynamic route fixtures.");

  const routes = [
    `/artifacts/${encodeURIComponent(env.artifactId)}`,
    `/artifacts/${encodeURIComponent(env.artifactId)}/versions`,
  ];
  if (env.version) {
    routes.push(
      `/artifacts/${encodeURIComponent(env.artifactId)}/versions/${encodeURIComponent(env.version)}`,
      `/artifacts/${encodeURIComponent(env.artifactId)}/versions/${encodeURIComponent(env.version)}/playground`,
    );
  }

  for (const route of routes) {
    await page.goto(route);
    await expect(page.locator("body")).not.toContainText("Discover Pearls");
    await page.reload();
    await expect(page.locator("body")).not.toContainText("Discover Pearls");
  }
});
