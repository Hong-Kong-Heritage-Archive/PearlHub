# Firebase Hosting + Static Next.js Staging

## Architecture

- The Next.js frontend uses `output: "export"` and writes static files to `web/out`.
- Firebase Hosting serves static assets and rewrites `/api/**` to the existing Hono Cloud Run service.
- The browser uses same-origin `/api/v1` URLs. `NEXT_PUBLIC_PEARLHUB_API_BASE_URL` is only for local cross-origin development and must contain public configuration only.
- Dynamic Artifact, Version, Playground and Draft routes use build-time shell parameters. Firebase Hosting's `**` rewrite serves `index.html` for real post-build routes.
- This slice does not add SSR, App Hosting, Data Connect, a frontend Cloud Run service or database migrations.

## Verified local baseline

- Current implementation branch starts from `main` HEAD `e1409ff0a59062b2231d966bde661ff18fb802c9`.
- Static export build: verified.
- Earlier live deployment and browser E2E claims remain historical until an acceptance run is executed.

The current staging site is:

- [https://pearlhub-staging.web.app/](https://pearlhub-staging.web.app/)

Browser API requests use same-origin `/api/v1`. Firebase Hosting rewrites `/api/**` to the verified Hono Cloud Run service. Do not configure `NEXT_PUBLIC_PEARLHUB_API_BASE_URL` for a Hosting build; it is reserved for deliberately configured local or external cross-origin development. An unset or empty value is the required Hosting behavior.

## Automated E2E

The dedicated `.github/workflows/staging-e2e.yml` workflow:

- Runs only against an already deployed staging site.
- Does not deploy application code or run database migrations.
- Requires dedicated staging owner and second-user credentials.
- Uses Playwright Chromium and publishes the HTML report as an artifact.
- Uploads screenshots and traces only on failure and does not intentionally log credentials or tokens.

Required secrets:

- `PEARLHUB_E2E_OWNER_EMAIL`
- `PEARLHUB_E2E_OWNER_PASSWORD`
- `PEARLHUB_E2E_SECOND_USER_EMAIL`
- `PEARLHUB_E2E_SECOND_USER_PASSWORD`

Optional repository variables:

- `PEARLHUB_STAGING_URL` (defaults to `https://pearlhub-staging.web.app/`)
- `PEARLHUB_E2E_ARTIFACT_ID`
- `PEARLHUB_E2E_VERSION`

Provision two Firebase Email/Password accounts explicitly in the staging Firebase project. Provision a reusable public or unlisted fixture Artifact and Version owned by the owner account if dynamic route and publish coverage is required.

Run the workflow manually from the GitHub Actions **Staging browser acceptance** entry. It does not deploy code and must only be triggered after the staging deployment is ready.

Local execution:

```sh
cd web
npm ci
npx playwright install chromium
PEARLHUB_E2E_BASE_URL=https://pearlhub-staging.web.app \
PEARLHUB_E2E_OWNER_EMAIL="<staging owner>" \
PEARLHUB_E2E_OWNER_PASSWORD="<staging password>" \
PEARLHUB_E2E_SECOND_USER_EMAIL="<staging second user>" \
PEARLHUB_E2E_SECOND_USER_PASSWORD="<staging password>" \
PEARLHUB_E2E_ARTIFACT_ID="<fixture artifact id>" \
PEARLHUB_E2E_VERSION="<fixture semver>" \
npm run test:e2e
```

## Remaining manual acceptance

- Google sign-in remains a manual check if popup automation is restricted by browser or provider policy.
- Verify the Hosting service identity can invoke private Cloud Run through the existing least-privilege IAM binding.
- For rewrite failures, check Hosting logs and Cloud Run logs without printing Authorization headers or ID tokens.
- Temporary E2E Drafts must be deleted when possible; do not add cleanup that targets records outside dedicated E2E data.

## Required owner configuration

Provide repository variables only after confirming the staging project and resources:

- `FIREBASE_STAGING_PROJECT_ID`
- `FIREBASE_STAGING_HOSTING_SITE` (optional documentation/site identifier; not used by the template command)
- `PEARLHUB_STAGING_CLOUD_RUN_SERVICE`
- `PEARLHUB_STAGING_CLOUD_RUN_REGION`
- `NEXT_PUBLIC_FIREBASE_API_KEY`
- `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`
- `NEXT_PUBLIC_FIREBASE_PROJECT_ID`
- `NEXT_PUBLIC_FIREBASE_APP_ID`
- `GCP_STAGING_WORKLOAD_IDENTITY_PROVIDER`
- `GCP_STAGING_SERVICE_ACCOUNT`

The owner must also authorize the Firebase Hosting service identity to invoke the private Cloud Run service with least privilege. Public Cloud Run invocation is not required.

## Generate and deploy

```sh
cd web
npm ci
npm run lint
npm run typecheck
npm test
npm run build
cd ..

CLOUD_RUN_SERVICE="<verified-service>" \
CLOUD_RUN_REGION="<verified-region>" \
node scripts/render-firebase-config.mjs

firebase deploy --only hosting --project "<verified-project>"
```

Do not create `.firebaserc` from `.firebaserc.example` until the Firebase project and Hosting site are verified.

## Browser smoke checks

After staging deployment, verify:

1. HTTPS loads and static JS/CSS/fonts/assets return successfully.
2. Direct navigation and refresh work for:
   - `/artifacts/<artifact-id>`
   - `/artifacts/<artifact-id>/versions`
   - `/artifacts/<artifact-id>/versions/<version>`
   - `/draft/<draft-id>`
3. `/api/v1/me` is reachable through the Hosting rewrite.
4. Signed-out and invalid-token requests return `401`.
5. Authenticated owner actions work and unauthorized actions return `403`.
6. Create/edit/publish/discover workflows persist after reload.
7. Sign-out clears the Firebase session.
8. No ID token or Authorization header appears in browser/application logs.

Automated Google OAuth is allowed to remain a manual check if provider automation is restricted.

## Rollback

Firebase Hosting:

```sh
firebase hosting:channel:list --project "<verified-project>"
firebase hosting:rollback --project "<verified-project>"
```

Rollback Cloud Run to a known-good revision through the existing Cloud Run deployment tooling; this Hosting rewrite only exposes it and does not change backend revisions.
