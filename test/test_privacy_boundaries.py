"""Privacy boundaries for the NVR working tree: what must never become a commit.

clearcam.py writes recordings, playlists and a clip database under data/, symlinks ffmpeg into bin/,
and on this host the camera URLs (rtsp://user:pass@host) live in the camera database and in .env-style
files. Those are private by definition, so the ignore rules carry the guarantee — and the rules are
anchored (/data/, /bin/) precisely so that a real source directory named "data" elsewhere in the repo
stays committable. Both halves need a regression: an over-broad `data/` pattern would silently hide
apps/kinelab-motion/src/data, and an unanchored one would let a recording tree into a public commit.

Run: python test/test_privacy_boundaries.py
"""
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# (path, must_be_ignored, why)
CASES = [
    ("data/cameras/my_camera/streams/2026-11-26/stream.m3u8", True, "recorded playlist"),
    ("data/cameras/my_camera/streams/2026-11-26/stream_000042.m4s", True, "recorded segment"),
    ("data/cc_cache.db", True, "camera database holding rtsp credentials"),
    ("bin/ffmpeg", True, "host-local binary symlink"),
    (".venv/pyvenv.cfg", True, "local interpreter"),
    (".env.local", True, "local environment file"),
    (".env", True, "environment file at the root"),
    ("services/.env.production", True, "environment file in a subdirectory"),
    ("services/.env.example", False, "a committed template is not a secret"),
    ("__pycache__/clearcam.cpython-313.pyc", True, "build noise"),
    ("bench-ci.json", True, "CI bench output"),
    ("dist-preview/index.html", True, "preview build output"),
    ("apps/kinelab-motion/src/data/pose-frames.mjs", False, "real source directory named data"),
    ("clearcam.py", False, "the application itself"),
    ("test/test_privacy_boundaries.py", False, "this guard"),
    ("docs/engineering/DEPLOYMENT_LEDGER.md", False, "the ledger"),
]

SECRET_PATTERNS = (r"(^|/)\.env", r"(^|/)data/", r"\.db$", r"(^|/)(secrets?|credentials?)(/|$)",
                   r"\.pem$", r"id_rsa")


def git(*args):
  return subprocess.run(("git", "-C", str(ROOT), *args), capture_output=True, text=True)


def test_ignore_rules_hide_private_state_and_keep_source_visible():
  missing, leaked = [], []
  paths = [p for p, _, _ in CASES]
  probe = subprocess.run(("git", "-C", str(ROOT), "check-ignore", "--stdin"),
                         input="\n".join(paths) + "\n", capture_output=True, text=True)
  if probe.returncode not in (0, 1):
    raise AssertionError(f"git check-ignore failed ({probe.returncode}): {probe.stderr.strip()}")
  ignored = set(probe.stdout.split())
  for path, should_ignore, why in CASES:
    actual = path in ignored
    if actual != should_ignore:
      (missing if should_ignore else leaked).append(f"{path} ({why})")
  assert not missing, f"private paths NOT ignored, one commit away from leaking: {missing}"
  assert not leaked, f"source paths wrongly ignored by an over-broad rule: {leaked}"


def test_no_private_artifact_is_tracked():
  """The rules are new; the tree must also be clean of anything already committed."""
  files = git("ls-files").stdout.split()
  assert files, "git ls-files returned nothing; is this a checkout?"
  import re
  pattern = re.compile("|".join(SECRET_PATTERNS))
  offenders = [f for f in files if pattern.search(f)]
  assert not offenders, f"tracked files that look private: {offenders[:10]}"


def test_the_anchoring_is_explicit():
  """Unanchored data//bin/ patterns are the failure mode this file exists to catch."""
  rules = {line.strip() for line in (ROOT / ".gitignore").read_text().splitlines()
           if line.strip() and not line.startswith("#")}
  assert "/data/" in rules and "/bin/" in rules, \
      f"recording/binary rules lost their root anchor: {sorted(rules)}"
  assert "data/" not in rules and "bin/" not in rules, \
      "an unanchored data/ or bin/ rule would hide real source directories repo-wide"


if __name__ == "__main__":
  cases = [(k, v) for k, v in sorted(globals().items()) if k.startswith("test_")]
  failed = 0
  for name, fn in cases:
    try:
      fn(); print(f"PASS  {name}", flush=True)
    except BaseException as e:  # noqa: BLE001
      failed += 1
      print(f"FAIL  {name}: {type(e).__name__}: {e}", flush=True)
  print(f"---- {len(cases) - failed}/{len(cases)} passed", flush=True)
  sys.exit(1 if failed else 0)
