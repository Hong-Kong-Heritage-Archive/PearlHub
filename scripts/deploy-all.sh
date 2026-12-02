#!/usr/bin/env sh
set -eu

ENV_FILE=".env.gcp"
FRONTEND_ENV_FILE="web/.env"
MODE="deploy"
BACKEND_ONLY=0
FRONTEND_ONLY=0
SKIP_TESTS=0
CONFIRM=0

usage() {
  cat <<'EOF'
Usage: sh scripts/deploy-all.sh [options]

Options:
  --env-file PATH           Backend GCP env file (default: .env.gcp)
  --frontend-env-file PATH  Frontend public env file (default: web/.env)
  --build-only              Build backend and frontend without pushing or deploying
  --dry-run                 Print the deployment plan without running it
  --backend-only            Deploy only Cloud Run
  --frontend-only           Build and deploy only Firebase Hosting
  --skip-tests              Skip test and lint/typecheck commands
  --confirm                 Confirm live deployment
  -h, --help                Show this help

Live deployment also requires CONFIRM_DEPLOY=1 or --confirm.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --env-file)
      ENV_FILE="${2:-}"
      [ -n "$ENV_FILE" ] || { echo "Missing value for --env-file." >&2; exit 2; }
      shift 2
      ;;
    --env-file=*)
      ENV_FILE="${1#*=}"
      shift
      ;;
    --frontend-env-file)
      FRONTEND_ENV_FILE="${2:-}"
      [ -n "$FRONTEND_ENV_FILE" ] || { echo "Missing value for --frontend-env-file." >&2; exit 2; }
      shift 2
      ;;
    --frontend-env-file=*)
      FRONTEND_ENV_FILE="${1#*=}"
      shift
      ;;
    --build-only)
      MODE="build"
      shift
      ;;
    --dry-run)
      MODE="dry-run"
      shift
      ;;
    --backend-only)
      BACKEND_ONLY=1
      shift
      ;;
    --frontend-only)
      FRONTEND_ONLY=1
      shift
      ;;
    --skip-tests)
      SKIP_TESTS=1
      shift
      ;;
    --confirm)
      CONFIRM=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [ "$BACKEND_ONLY" -eq 1 ] && [ "$FRONTEND_ONLY" -eq 1 ]; then
  echo "--backend-only and --frontend-only cannot be used together." >&2
  exit 2
fi

load_env_file() {
  file="$1"
  if [ ! -f "$file" ]; then
    echo "Missing environment file: $file" >&2
    exit 2
  fi
  set -a
  # shellcheck disable=SC1090
  . "$file"
  set +a
}

load_optional_env_file() {
  file="$1"
  if [ -f "$file" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$file"
    set +a
  fi
}

if [ "$MODE" != "dry-run" ] || [ -f "$ENV_FILE" ]; then
  load_env_file "$ENV_FILE"
fi

load_optional_env_file "$FRONTEND_ENV_FILE"

if [ -n "${GCP_PROJECT_ID:-}" ] && [ -z "${FIREBASE_PROJECT_ID:-}" ]; then
  FIREBASE_PROJECT_ID="$GCP_PROJECT_ID"
fi

require_backend_env() {
  missing=""
  for name in GCP_PROJECT_ID GCP_REGION ARTIFACT_REGISTRY_REPOSITORY CLOUD_RUN_RUNTIME_SERVICE_ACCOUNT CLOUD_SQL_INSTANCE CLOUD_SQL_DATABASE_URL_SECRET; do
    eval "value=\${$name:-}"
    if [ -z "$value" ]; then
      missing="${missing}${missing:+, }$name"
    fi
  done
  if [ -n "$missing" ]; then
    echo "Missing backend deployment variables: $missing" >&2
    exit 2
  fi
}

require_frontend_env() {
  missing=""
  for name in NEXT_PUBLIC_FIREBASE_API_KEY NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN NEXT_PUBLIC_FIREBASE_PROJECT_ID NEXT_PUBLIC_FIREBASE_APP_ID; do
    eval "value=\${$name:-}"
    if [ -z "$value" ]; then
      missing="${missing}${missing:+, }$name"
    fi
  done
  if [ -n "$missing" ]; then
    echo "Missing frontend environment variables: $missing" >&2
    exit 2
  fi

  case "$NEXT_PUBLIC_PEARLHUB_API_BASE_URL" in
    http://localhost:*|http://127.0.0.1:*|http://0.0.0.0:*|https://localhost:*|https://127.0.0.1:*|https://0.0.0.0:*)
      echo "NEXT_PUBLIC_PEARLHUB_API_BASE_URL must be empty for Firebase Hosting deployment; localhost is for local development only." >&2
      exit 2
      ;;
  esac
}

if [ "$FRONTEND_ONLY" -ne 1 ]; then
  require_backend_env
fi
if [ "$BACKEND_ONLY" -ne 1 ]; then
  require_frontend_env
fi

if [ "$MODE" = "deploy" ] && [ "$CONFIRM" -ne 1 ] && [ "${CONFIRM_DEPLOY:-0}" != "1" ]; then
  echo "Live deployment requires --confirm or CONFIRM_DEPLOY=1." >&2
  echo "Use --build-only for local builds or --dry-run to inspect the plan." >&2
  exit 3
fi

require_command() {
  name="$1"
  if ! command -v "$name" >/dev/null 2>&1; then
    echo "Missing required command: $name" >&2
    exit 2
  fi
}

require_command node
require_command npm

if [ "$FRONTEND_ONLY" -ne 1 ] && [ "$MODE" != "dry-run" ]; then
  require_command docker
  require_command gcloud
fi
if [ "$BACKEND_ONLY" -ne 1 ] && [ "$MODE" = "deploy" ]; then
  require_command firebase
fi

plan_frontend() {
  echo "  - Frontend: npm ci, lint, typecheck, tests, Next.js static build"
  echo "  - Frontend: render firebase.json for ${CLOUD_RUN_SERVICE:-<Cloud Run service>} in ${GCP_REGION:-<region>}"
  echo "  - Frontend: firebase deploy --only hosting:pearlhub --project ${GCP_PROJECT_ID:-<GCP project>}"
}

plan_backend() {
  echo "  - Backend: build linux/amd64 image and push to $GCP_REGION-docker.pkg.dev/$GCP_PROJECT_ID/$ARTIFACT_REGISTRY_REPOSITORY/${ARTIFACT_REGISTRY_IMAGE:-pearlhub-backend}"
  echo "  - Backend: deploy Cloud Run service $CLOUD_RUN_SERVICE in $GCP_REGION"
}

if [ "$MODE" = "dry-run" ]; then
  echo "PearlHub deployment plan:"
  [ "$FRONTEND_ONLY" -ne 1 ] && plan_backend
  [ "$BACKEND_ONLY" -ne 1 ] && plan_frontend
  exit 0
fi

if [ "$MODE" = "build" ]; then
  if [ "$FRONTEND_ONLY" -ne 1 ]; then
    sh scripts/deploy-cloud-run.sh --build-only
  fi
  if [ "$BACKEND_ONLY" -ne 1 ]; then
    cd web
    npm ci
    NEXT_PUBLIC_FIREBASE_API_KEY="$NEXT_PUBLIC_FIREBASE_API_KEY" \
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN="$NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN" \
    NEXT_PUBLIC_FIREBASE_PROJECT_ID="$NEXT_PUBLIC_FIREBASE_PROJECT_ID" \
    NEXT_PUBLIC_FIREBASE_APP_ID="$NEXT_PUBLIC_FIREBASE_APP_ID" \
    NEXT_PUBLIC_PEARLHUB_API_BASE_URL="$NEXT_PUBLIC_PEARLHUB_API_BASE_URL" \
    npm run build
  fi
  exit 0
fi

if [ "$SKIP_TESTS" -ne 1 ]; then
  if [ "$FRONTEND_ONLY" -ne 1 ]; then
    npm test
  fi
  if [ "$BACKEND_ONLY" -ne 1 ]; then
    cd web
    npm run lint
    npm run typecheck
    npm test
    cd ..
  fi
fi

if [ "$FRONTEND_ONLY" -ne 1 ]; then
  CONFIRM_CLOUD_RUN_DEPLOY=1 sh scripts/deploy-cloud-run.sh
fi

if [ "$BACKEND_ONLY" -ne 1 ]; then
  cd web
  npm ci
  NEXT_PUBLIC_FIREBASE_API_KEY="$NEXT_PUBLIC_FIREBASE_API_KEY" \
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN="$NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN" \
  NEXT_PUBLIC_FIREBASE_PROJECT_ID="$NEXT_PUBLIC_FIREBASE_PROJECT_ID" \
  NEXT_PUBLIC_FIREBASE_APP_ID="$NEXT_PUBLIC_FIREBASE_APP_ID" \
  NEXT_PUBLIC_PEARLHUB_API_BASE_URL="$NEXT_PUBLIC_PEARLHUB_API_BASE_URL" \
  npm run build
  cd ..

  CLOUD_RUN_REGION="$GCP_REGION" \
  CLOUD_RUN_SERVICE="$CLOUD_RUN_SERVICE" \
  node scripts/render-firebase-config.mjs

  firebase deploy --only hosting:pearlhub --project "$GCP_PROJECT_ID"
fi
