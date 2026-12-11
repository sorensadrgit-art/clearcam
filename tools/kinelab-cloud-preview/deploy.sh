#!/usr/bin/env bash
# Deploys the KineLab preview artifact to a Cloudflare Pages project.
#
# The artifact is built by tools/kinelab-cloud-preview/build.sh and is a static
# copy of apps/kinelab-motion. This script uploads it as a direct upload, with
# the branch and commit metadata recorded so the deployment can be traced back
# to a GitHub commit.
#
# Usage:
#   bash tools/kinelab-cloud-preview/deploy.sh <project> <branch> [commit-sha] [commit-message]
#
# Required environment:
#   CLOUDFLARE_API_TOKEN  API token with Pages edit permission for the account
#   CLOUDFLARE_ACCOUNT_ID account id that owns the Pages project
#
# The token is never written to disk and never echoed. The upload itself uses a
# short-lived upload JWT obtained from the project, so the API token is only
# used to create the deployment record.
set -euo pipefail

cd "$(dirname "$0")/../.."

PROJECT="${1:-}"
BRANCH="${2:-}"
COMMIT_SHA="${3:-}"
COMMIT_MESSAGE="${4:-}"

if [ -z "$PROJECT" ] || [ -z "$BRANCH" ]; then
  echo "usage: bash tools/kinelab-cloud-preview/deploy.sh <project> <branch> [commit-sha] [commit-message]" >&2
  exit 2
fi
if [ -z "${CLOUDFLARE_API_TOKEN:-}" ] || [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
  echo "CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set" >&2
  exit 2
fi

if [ -z "$COMMIT_SHA" ]; then
  COMMIT_SHA="$(git rev-parse HEAD)"
fi
if [ -z "$COMMIT_MESSAGE" ]; then
  COMMIT_MESSAGE="$(git log -1 --format=%s)"
fi

ARTIFACT="${TMPDIR:-/tmp}/kinelab-preview-$PROJECT"
bash tools/kinelab-cloud-preview/build.sh "$ARTIFACT"

echo "deploying $(python -c "import json,sys;print(len(json.load(open(sys.argv[1]))['files']))" "$ARTIFACT-manifest.json") files"
echo "  project : $PROJECT"
echo "  branch  : $BRANCH"
echo "  commit  : $COMMIT_SHA"

npx --yes wrangler@4 pages project upload "$ARTIFACT" \
  --project-name "$PROJECT" \
  --branch "$BRANCH" \
  --commit-hash "$COMMIT_SHA" \
  --commit-message "$COMMIT_MESSAGE" \
  --commit-dirty=false

echo "deploy complete: $ARTIFACT-manifest.json records the exact deployed bytes"
