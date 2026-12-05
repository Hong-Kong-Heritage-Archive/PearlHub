# PearlHub Thin UI

This isolated `web/` application is a small Next.js 16 App Router + TypeScript client for Artifact discovery and the Draft-to-publish content workflow. Next.js requires Node.js 26 or newer; frontend CI currently runs Node.js 26, while backend CI runs Node.js 22. Frontend dependencies and the npm lockfile are kept separate from the backend.

## Local development

Start PostgreSQL and the API from the repository root in one terminal:

```sh
sh scripts/setup-env.sh
set -a && . ./.env && set +a
docker compose up -d postgres
npm install
npm run db:migrate
```

For an existing or manually migrated database, follow the backend's [development environment guide](../docs/backend/DEV_ENVIRONMENT_SETUP.md) before running migrations.

The backend requires an explicit authentication mode. For normal browser
sign-in, configure the Firebase Web app in `web/.env.local` with
`NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`,
`NEXT_PUBLIC_FIREBASE_PROJECT_ID`, and `NEXT_PUBLIC_FIREBASE_APP_ID`. These are
public client settings, not secrets. Enable Google and Email/Password in the
confirmed Firebase project, then start the backend with
`PEARLHUB_AUTH_MODE=firebase` and `FIREBASE_PROJECT_ID` set to that same project.
The backend uses Application Default Credentials; see the [backend setup
guide](../docs/backend/DEV_ENVIRONMENT_SETUP.md). Firebase project access and
provider enablement are not verified by this repository.

The backend's development fake mode remains available for local API/manual
testing, but the web UI no longer accepts developer-entered bearer tokens. That
fake mode cannot authenticate the Firebase browser session.

Start the backend with the selected local mode. For Firebase browser sign-in:

```sh
PEARLHUB_AUTH_MODE=firebase FIREBASE_PROJECT_ID="$FIREBASE_PROJECT_ID" npm start
```

For local API/manual testing with the development fake, use the local values
from `.env` and `npm start`; the web UI does not accept a developer token.

In a second terminal:

```sh
cd web
npm ci
npm run dev
```

Open <http://localhost:3000>. By default, browser API calls use same-origin `/api/v1`; set `NEXT_PUBLIC_PEARLHUB_API_BASE_URL` only for local/development cross-origin backend access. For the local backend's default port:

```sh
NEXT_PUBLIC_PEARLHUB_API_BASE_URL=http://localhost:8080 npm run dev
```

To use another backend origin, set the same variable to that origin. If it is invalid, API requests show a configuration error instead of silently targeting a local server.

The value is a public API origin/base path, not a credential. In development mode, the backend allows the default frontend origins `http://localhost:3000` and `http://127.0.0.1:3000`. Set `PEARLHUB_DEV_CORS_ORIGINS` in the backend environment to a comma-separated list of exact HTTP(S) origins if your frontend uses another origin. This allowlist is enabled only in development; the UI calls the configured API directly and does not proxy requests.

For Firebase Hosting deployments, leave `NEXT_PUBLIC_PEARLHUB_API_BASE_URL` unset or empty. The browser then uses `<hosting-origin>/api/v1`, with Firebase Hosting forwarding `/api/**` to Cloud Run.

## Staging browser tests

The Playwright suite targets the existing staging deployment and does not deploy or migrate anything:

```sh
cd web
npm ci
npx playwright install chromium
PEARLHUB_E2E_BASE_URL=https://pearlhub-staging.web.app \
PEARLHUB_E2E_OWNER_EMAIL="<staging owner>" \
PEARLHUB_E2E_OWNER_PASSWORD="<staging password>" \
PEARLHUB_E2E_SECOND_USER_EMAIL="<staging second user>" \
PEARLHUB_E2E_SECOND_USER_PASSWORD="<staging password>" \
npm run test:e2e
```

Set `PEARLHUB_E2E_ARTIFACT_ID` and `PEARLHUB_E2E_VERSION` when reusable staging fixtures are available. Never commit credentials or ID tokens. GitHub Actions stores them in repository secrets and runs the dedicated `Staging browser acceptance` workflow.

## Supported features and limitations

- Search by Artifact name or slug, repeated tag filters, sort field/direction, visibility narrowing, and page-size controls.
- Cursor-based “Load more” uses the opaque cursor returned by the API and deduplicates Artifact IDs.
- Loading, empty, validation, network/API error, retry, and discovery-unavailable states.
- Create Draft, find active private Drafts, edit/save with revision conflict handling, private preview, tag/knowledge-file/dependency editing, and one-request Publish are provided through `GET/POST /api/v1/drafts`, `PUT /api/v1/drafts/{draftId}`, and `POST /api/v1/drafts/{draftId}/publish`.
- Published-version lists and immutable version views use `GET /api/v1/artifacts/{artifactId}/versions` and `GET /api/v1/artifacts/{artifactId}/versions/{version}`. A specific selected Version can be Forked into a Draft with permanent lineage on publication, or Cloned into an independent Draft without lineage, using `POST /api/v1/artifacts/{artifactId}/fork` and `POST /api/v1/artifacts/{artifactId}/clone`.
- Published Version views read dependency resolution history and compatibility reports from the corresponding read-only `GET` endpoints. They distinguish `none`, `available`, and `redacted` dependency history, show declared ranges separately from resolved SemVer, and withhold redacted compatibility target IDs and report details. Compatibility reports are community evidence, not a platform guarantee; these reads do not trigger dependency resolution.
- The developer Playground is an **External AI Playground** for a selected immutable Version. It replaces the former single-turn PearlHub composer so Skills can use an external provider's own multi-turn conversation and model-native interaction UI. It loads the source snapshot, uses the authenticated bodyless `POST /api/v1/artifacts/{artifactId}/versions/{version}/dependency-resolutions` endpoint, then fetches each pinned dependency through the access-checked published-Version API. It verifies Version IDs, SemVer values and content hashes before preparing a Launch Package. The package captures the persisted run/manifest, declared ranges, exact resolved Versions, canonical Skill instructions and readable Knowledge content; it is a transient snapshot and is never silently re-resolved during provider hand-off.
- To test, choose Gemini, ChatGPT, Claude or Grok. Claude and Grok use `q` prompt-prefill links; ChatGPT prefill remains disabled (the `prompt` candidate has not passed manual QA), and Gemini has no prefill. Prefill is best-effort provider web-app behavior, not a stable URL API contract. Sign-in redirects may discard URL parameters, so check the provider composer; PearlHub never submits the prompt. The Launch Package is copied on explicit click when it fits the clipboard threshold.
- Provider entry points and current prefill configuration:

  | Provider | Entry point | Candidate parameter | Current status |
  |---|---|---|---|
  | Gemini | [gemini.google.com](https://gemini.google.com/) | None | Plain entry point; no prefill |
  | ChatGPT | [chatgpt.com](https://chatgpt.com/) | `prompt` (never fall back to `q`) | Disabled; not verified |
  | Claude | [claude.ai/new](https://claude.ai/new) | `q` | Enabled after user-reported signed-in manual testing; sign-in-return flow not independently verified |
  | Grok | [grok.com](https://grok.com/) | `q` | Enabled after user-reported signed-in manual testing; sign-in-return flow not independently verified |

- Manual browser observations: **2026-11-16, approximately 23:17 AEDT, Copilot integrated browser; signed out**. ChatGPT's plain entry point loaded, but the `?prompt=` candidate navigation failed (`ERR_FAILED`), so candidate prefill and non-submission are unverified. Claude redirected through sign-in/logout while preserving `q` in the return URL, but no composer was reached. Grok displayed the marker in a draft and an explicit “Send this message?” confirmation; it was not sent. Gemini's plain entry point loaded with an empty composer. At **23:35 AEDT on 2026-11-16**, the user reported signed-in manual testing for Claude and Grok and requested enabling their `q` links; browser/device and detailed outcome observations were not provided. Signed-out → sign-in → return behavior remains unverified for both.
- A prompt URL, if enabled, contains the complete Launch Package and sends it to the external provider; prompt text may be visible in browser history or provider-side logs. Users who prefer not to put package content in a URL should open the plain entry point and use Copy or Download. Pasting also shares included Skill, Knowledge and dependency content with the provider, which handles it under its own policies. Users should only share content they are authorized to send there.
- Knowledge file content is carried as UTF-8 text (`text/plain`); the current published-Version content contract provides file paths and strings, but no source MIME-type field.
- Launch Packages up to **65,536 UTF-8 bytes** are eligible for automatic clipboard transfer. For larger packages, automatic copy is skipped and the UI explicitly reminds users to download the Markdown file, then manually copy and paste its complete contents; the manual Copy Launch Package action remains available. Packages are never truncated, and clipboard/download use the same complete Markdown and manifest. The threshold is a PearlHub hand-off policy, not a provider input limit.
- The **8,192-byte** URL guard remains in the URL builder for any future explicitly enabled prefill adapter. If prefill is re-enabled, URLs over this limit must open the plain entry point and use copy/download instead; the guard is not a provider prompt-size guarantee.
- The package uses the current single-instructions Skill representation and includes direct dependencies only; it does not expand transitive dependencies.
- The Playground can explicitly select the newly persisted resolution run and download a reproducible ZIP Portable Bundle. Export uses that run only and never starts implicit re-resolution. Transitive dependency declarations are unsupported and return an explicit export error instead of a partial bundle.
- Public active Artifacts show copyable Raw Skill and exact Manifest URLs. Private, unlisted and tombstoned Artifacts do not expose public URLs as accessible; provider retrieval behavior remains outside PearlHub control.
- No Gemini API key or other provider credential is collected by PearlHub for this flow. Optional Gem or Custom GPT setup must be done manually in the provider's own UI; regular chat launch does not create or save those configurations.
- Import supports pasted Markdown/Skill content and a GitHub raw URL through `POST /api/v1/imports/github`; both return an editable Draft and GitHub provenance is shown in the Draft editor.
- - The owner can create a work-copy from a selected version.
- The Artifact detail page includes an owner-only visibility editor. It compares `GET /api/v1/me`'s authenticated caller identity with the Artifact's `ownerId`; the API independently enforces owner authorization for `PATCH /api/v1/artifacts/{artifactId}`.
- My Drafts supports deleting an unpublished Draft with confirmation. Published-version views support tombstoning an Artifact with confirmation; the backend enforces ownership, preserves history, and makes repeat deletion return `410 ARTIFACT_GONE`.
- Sign-in supports Google and email/password through Firebase Authentication. Firebase SDK `browserLocalPersistence` manages the session; API requests retrieve the current ID token for each request and send it only to the configured API origin. The application does not manually persist or render ID tokens.
- PearlHub uses Firebase Auth only. The Firebase package also installs its unused Firestore client, so the web package pins its transitive `@grpc/grpc-js` dependency to patched version `1.13.6`.
- A PearlHub API 401 signs out the Firebase session and returns the UI to the sign-in state. Public discovery remains available without signing in; owner permissions continue to be enforced by the backend.
- Direct `POST /api/v1/artifacts` is retired with HTTP 410 so a new Artifact cannot exist without its first version.
- All MVP Drafts and published snapshots are PostgreSQL-backed. Legacy versions created before migration 005 may have no recoverable complete content snapshot because the former content store was in-memory; those versions remain listed in persistence but cannot be read as full content or used for work-copy.
- Visibility and access control remain server-side. Drafts are private to their owner and never appear in discovery.

For local creation with the development-only fake authenticator, enter the `DEV_AUTH_TOKEN` value from your untracked root `.env` file. An optional second development-only identity (`DEV_AUTH_USER_ID_2` and `DEV_AUTH_TOKEN_2`) supports owner/non-owner checks; configure both values and provision that user in the database as described in the backend environment guide. These values are only for local development and are not production credentials. Development CORS permits only the configured frontend origins and does not bypass the API's bearer-token requirement.

## Checks

From this directory, `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` run the frontend checks.

## Firebase Hosting static export

`npm run build` produces the deployable static site in `web/out`. The repository includes `firebase.json.template` and `scripts/render-firebase-config.mjs`; render it only with an explicitly verified Cloud Run service name and region. Live Firebase/GCP resources and staging credentials are not assumed.

## Combined backend and frontend deployment

From the repository root, use the existing `.env.gcp` for GCP/Cloud Run values
and `web/.env` for the public Firebase web configuration. `web/.env.local`
may contain localhost development overrides and is not the combined deployment
default.

```sh
npm run deploy:all:dry-run
npm run deploy:all:build
npm run deploy:all -- --confirm
```

Live deployment requires `--confirm` or `CONFIRM_DEPLOY=1`. The combined script
builds the backend image, deploys Cloud Run, builds the Next.js static export,
renders `firebase.json`, and deploys Firebase Hosting. Use
`sh scripts/deploy-all.sh --backend-only --confirm` or
`sh scripts/deploy-all.sh --frontend-only --confirm` for one service.
