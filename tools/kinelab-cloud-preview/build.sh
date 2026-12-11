#!/usr/bin/env bash
# Builds the deployable KineLab preview artifact from a checkout.
#
# The artifact is the runtime surface of apps/kinelab-motion: the app entry,
# its stylesheet and src/. Tests, benchmarks, docs and the local dev server are
# NOT deployed - they are repository-only. This script makes the deployed file
# set explicit and reproducible, and writes a manifest with a SHA-256 per file
# so a deployment can be tied to an exact artifact.
#
# Usage:  bash tools/kinelab-cloud-preview/build.sh <output-dir>
# Output: <output-dir>/            the artifact, ready for `wrangler pages project upload`
#         <output-dir>-manifest.json  { "files": { path: sha256 } }
#
# The build is a pure copy: there is no bundler, transpiler or dependency install.
# A byte-for-byte comparison against the deployed artifact proves the artifact
# matches what a given commit produced.
set -euo pipefail

cd "$(dirname "$0")/../.."
APP="apps/kinelab-motion"
OUT="${1:-}"

if [ -z "$OUT" ]; then
  echo "usage: bash tools/kinelab-cloud-preview/build.sh <output-dir>" >&2
  exit 2
fi

rm -rf "$OUT"
mkdir -p "$OUT"

# Runtime surface only.
cp "$APP/index.html" "$OUT/"
cp "$APP/styles.css" "$OUT/"
cp -r "$APP/src" "$OUT/src"

# A Pages _headers file pins the security and camera policy for every response.
# The anatomy preview and the motion preview must carry the same policy.
cat > "$OUT/_headers" <<'HEADERS'
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(self), microphone=(), geolocation=(), accelerometer=(self), gyroscope=(self)
HEADERS

python - "$OUT" <<'PY'
import hashlib, json, os, sys

out = sys.argv[1]
files = {}
for root, dirs, names in os.walk(out):
    dirs[:] = sorted(d for d in dirs if d != "__pycache__")
    for name in sorted(names):
        path = os.path.join(root, name)
        rel = os.path.relpath(path, out).replace(os.sep, "/")
        with open(path, "rb") as handle:
            files[rel] = hashlib.sha256(handle.read()).hexdigest()

manifest_path = out + "-manifest.json"
with open(manifest_path, "w", encoding="utf-8") as handle:
    json.dump({"files": files}, handle, indent=1, sort_keys=True)

print(f"artifact: {out} ({len(files)} files)")
print(f"manifest: {manifest_path}")
PY
