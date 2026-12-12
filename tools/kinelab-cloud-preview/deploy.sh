#!/usr/bin/env bash
# Deploy ONLY the unified KineLab application as an isolated candidate within
# the existing canonical Pages project. This never promotes the stable preview
# or releases the gated Anatomy runtime to a production domain.
# Usage: bash tools/kinelab-cloud-preview/deploy.sh kinelab-anatomy-preview kinelab-unified-candidate [commit-sha] [commit-message]
# The release ledger and owner approval still govern when any deployment may run.
set -euo pipefail
cd "$(dirname "$0")/../.."

PROJECT="${1:-}"
BRANCH="${2:-}"
if [[ "$PROJECT" != "kinelab-anatomy-preview" ]]; then
  echo "Only the canonical KineLab preview project (kinelab-anatomy-preview) is supported." >&2
  exit 2
fi
if [[ "$BRANCH" != "kinelab-unified-candidate" ]]; then
  echo "Only the isolated candidate branch (kinelab-unified-candidate) is supported; stable promotion requires a separate reviewed release." >&2
  exit 2
fi
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" || -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
  echo "CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set" >&2
  exit 2
fi
COMMIT_SHA="$(git rev-parse HEAD)"
COMMIT_MESSAGE="$(git log -1 --format=%s)"
if [[ "${3:-$COMMIT_SHA}" != "$COMMIT_SHA" || "${4:-$COMMIT_MESSAGE}" != "$COMMIT_MESSAGE" ]]; then
  echo "Deployment metadata must match the checked-out Git commit." >&2
  exit 2
fi
if [[ -n "$(git status --porcelain)" ]]; then
  echo "Deployment requires a clean, committed checkout." >&2
  exit 2
fi
# Use an isolated, newly-created directory; keep its manifest for the ledger.
WORK="$(mktemp -d "${TMPDIR:-/tmp}/kinelab-unified.XXXXXXXX")"
ARTIFACT="$WORK/artifact"
bash tools/kinelab-cloud-preview/build.sh "$ARTIFACT"
echo "Artifact: $ARTIFACT"
echo "Manifest: $ARTIFACT-manifest.json"
echo "Source commit: $COMMIT_SHA"
echo "Project: $PROJECT / $BRANCH"
npx --yes wrangler@4 pages deploy "$ARTIFACT" \
  --project-name "$PROJECT" \
  --branch "$BRANCH" \
  --commit-hash "$COMMIT_SHA" \
  --commit-message "$COMMIT_MESSAGE" \
  --commit-dirty=false
echo "Record the deployment ID and artifact manifest in the deployment ledger."
