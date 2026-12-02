import { expect, test } from "@playwright/test";
import { readE2EEnvironment } from "./support/env";

test("email and password sign-in, reload, and sign-out", async ({ page }) => {
  const env = readE2EEnvironment();
  test.skip(!env.ownerEmail || !env.ownerPassword, "Dedicated staging owner credentials are required.");

  await page.goto("/");
  await page.getByLabel("Email").fill(env.ownerEmail);
  await page.getByLabel("Password").fill(env.ownerPassword);
  await page.getByRole("button", { name: "Sign in with email" }).click();

  await expect(page.getByText(/Signed in as/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Signed in as/)).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in with email" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign in with email" })).toBeVisible();

  const me = await page.request.get(new URL("/api/v1/me", env.baseURL).toString());
  expect(me.status()).toBe(401);
});

test("owner Draft workflow", async ({ page }) => {
  const env = readE2EEnvironment();
  test.skip(!env.ownerEmail || !env.ownerPassword, "Dedicated staging owner credentials are required.");

  await page.goto("/");
  await page.getByLabel("Email").fill(env.ownerEmail);
  await page.getByLabel("Password").fill(env.ownerPassword);
  await page.getByRole("button", { name: "Sign in with email" }).click();
  await expect(page.getByText(/Signed in as/)).toBeVisible();

  await page.goto("/create");
  const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await page.getByLabel("Name (required)").fill(`E2E Draft ${runId}`);
  await page.getByLabel("Slug (required)").fill(`e2e-draft-${runId}`);
  await page.getByLabel("Intended visibility").selectOption("private");
  await page.locator("#draft-instructions").fill("Staging acceptance E2E instructions.");
  await page.getByRole("button", { name: "Create Draft" }).click();
  await expect(page.getByText("Draft saved.", { exact: true }).or(page.getByText("Draft saved. It is not published."))).toBeVisible();

  const draftLink = page.getByRole("link", { name: "open this Draft" });
  await expect(draftLink).toBeVisible();
  await draftLink.click();
  await expect(page.getByRole("button", { name: "Load Draft" })).toBeVisible();
  await page.getByRole("button", { name: "Load Draft" }).click();
  await expect(page.getByLabel("Name (required)")).toHaveValue(`E2E Draft ${runId}`);
  await page.reload();
  await expect(page.getByRole("button", { name: "Load Draft" })).toBeVisible();
});
