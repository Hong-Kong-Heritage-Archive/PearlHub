# Firebase Hosting + Static Next.js Staging

## Architecture

- The Next.js frontend uses `output: "export"` and writes static files to `web/out`.
- Firebase Hosting serves static assets and rewrites `/api/**` to the existing Hono Cloud Run service.
- The browser uses same-origin `/api/v1` URLs. `NEXT_PUBLIC_PEARLHUB_API_BASE_URL` is only for local cross-origin development and must contain public configuration only.
- Dynamic Artifact, Version, Playground and Draft routes use build-time shell parameters. Firebase Hosting's `**` rewrite serves `index.html` for real post-build routes.
- This slice does not add SSR, App Hosting, Data Connect, a frontend Cloud Run service or database migrations.

## Verified local baseline

- Current implementation branch starts from `main` HEAD `78753bb`.
- Static export build: verified.
- Frontend tests: 67 passed.
- Frontend typecheck: verified.
- Browser static fallback: direct navigation to `/artifacts/<id>/versions/<semver>` rendered the Published Version shell locally.
- GCP access: the active account could not list the configured `notechain-50785` Cloud Run resources due permission denied.
- Firebase CLI: accessible, but no PearlHub project or Hosting site could be identified.
- Live deployment and browser E2E: **BLOCKED**.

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
