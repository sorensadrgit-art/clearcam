#!/usr/bin/env bash
# Build from committed runtime bytes and stamp only the preview entry.
# Local-only tools, tests, docs and held assets are excluded.
set -euo pipefail
cd "$(dirname "$0")/../.."
python - "$@" <<'PY'
import hashlib, io, json, os, pathlib, subprocess, sys

if len(sys.argv) != 2 or not sys.argv[1]:
    sys.exit("usage: bash tools/kinelab-cloud-preview/build.sh <new-output-dir>")
out = pathlib.Path(sys.argv[1])
manifest = pathlib.Path(str(out) + "-manifest.json")
if out.exists() or out.is_symlink() or manifest.exists() or manifest.is_symlink():
    print("Output directory or manifest already exists; refusing to overwrite.", file=sys.stderr)
    sys.exit(2)
app = "apps/kinelab-motion/"
# The served anatomy descriptor files live in the PR0 bench, not in the app
# directory, but the deployed preview serves them at /assets/anatomy/. They are
# included here so the build output reproduces the deployed file set exactly.
pr0_assets = "tools/kinelab-anatomy-pr0/assets/anatomy/"
sources = [(app, "index.html"), (app, "export.html"), (app, "styles.css"), (app, "src")]
files = []
for base, sub in sources:
    entries = subprocess.check_output(["git", "ls-tree", "-r", "-z", "HEAD", "--", base + sub], timeout=30)
    for entry in entries.split(b"\0"):
        if not entry:
            continue
        metadata, name = entry.split(b"\t", 1)
        mode, kind, oid = metadata.split()
        path = pathlib.PurePosixPath(name.decode("utf-8"))
        relative = path.relative_to(base)
        if mode not in (b"100644", b"100755") or kind != b"blob" or ".." in relative.parts:
            raise RuntimeError(f"Unexpected runtime entry: {path}")
        files.append((str(relative), oid))
for sub in ("CREDITS.md", "manifest.json"):
    entries = subprocess.check_output(["git", "ls-tree", "-r", "-z", "HEAD", "--", pr0_assets + sub], timeout=30)
    for entry in entries.split(b"\0"):
        if not entry:
            continue
        metadata, name = entry.split(b"\t", 1)
        mode, kind, oid = metadata.split()
        path = pathlib.PurePosixPath(name.decode("utf-8"))
        relative = pathlib.PurePosixPath("assets/anatomy") / path.name
        if mode not in (b"100644", b"100755") or kind != b"blob":
            raise RuntimeError(f"Unexpected anatomy descriptor entry: {path}")
        files.append((str(relative), oid))
if not {"index.html", "export.html", "styles.css", "src/app.mjs", "src/sessions/continuity-export-page.mjs"}.issubset({name for name, _ in files}):
    raise RuntimeError("Missing unified runtime entry files")
cloud_marker = b'<meta name="kinelab-anatomy-preview" content="cloud-preview-v1" />'
head_end = b"</head>"
# One batch request reads exact Git blob bytes, irrespective of autocrlf.
batch = subprocess.run(["git", "cat-file", "--batch"], input=b"".join(oid + b"\n" for _, oid in files), stdout=subprocess.PIPE, check=True, timeout=60)
stream = io.BytesIO(batch.stdout)
out.mkdir(parents=True, exist_ok=False)
digests = {}
for name, oid in files:
    header = stream.readline().split()
    if len(header) != 3 or header[:2] != [oid, b"blob"]:
        raise RuntimeError(f"Missing or invalid runtime blob: {name}")
    size = int(header[2])
    content = stream.read(size)
    if len(content) != size or stream.read(1) != b"\n":
        raise RuntimeError(f"Truncated runtime blob: {name}")
    if name == "index.html":
        lower = content.lower()
        if (lower.count(head_end) != 1 or head_end not in content
                or b"kinelab-anatomy-dev" in lower or b"kinelab-anatomy-preview" in lower):
            raise RuntimeError("Preview build requires one unmarked index head")
        newline = b"\r\n" if b"\r\n" in content else b"\n"
        content = content.replace(head_end, b"  " + cloud_marker + newline + head_end, 1)
    path = out / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    digests[name] = hashlib.sha256(content).hexdigest()
# The standalone export page needs no camera or sensors and must not be framed (clickjacking would trigger a
# local download). Pages merges every matching rule, so the export rules detach the site-wide Permissions-Policy
# ("! Name") before setting their own. /export.html is served as /export by Pages clean URLs; both are listed.
EXPORT_PAGE_HEADERS = (
    "  ! Permissions-Policy\n"
    "  Permissions-Policy: camera=(), microphone=(), geolocation=(), accelerometer=(), gyroscope=(), magnetometer=()\n"
    "  Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline';"
    " object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\n"
    "  X-Frame-Options: DENY\n"
)
headers = (
    "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n"
    "  Permissions-Policy: camera=(self), microphone=(), geolocation=(), accelerometer=(self), gyroscope=(self)\n"
    "/export\n" + EXPORT_PAGE_HEADERS + "/export.html\n" + EXPORT_PAGE_HEADERS
).encode()
(out / "_headers").write_bytes(headers)
digests["_headers"] = hashlib.sha256(headers).hexdigest()
with manifest.open("x", encoding="utf-8", newline="\n") as handle:
    json.dump({"files": digests}, handle, indent=1, sort_keys=True)
print(f"artifact: {out} ({len(digests)} files)")
print(f"manifest: {manifest}")
PY
