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
import unittest
from unittest import TestCase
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

# These mirror the ignore rules in .gitignore, and have to stay as narrow as those rules are.
#   \.env  — a committed template (.env.example / .sample / .template) is documentation, not a secret
#   ^data/  — recordings live at the repository root; an unanchored /data/ would flag a legitimate
#             source directory such as apps/kinelab-motion/src/data and make this guard fail the build
#             for a file that should be committed.
DOTENV_PATTERN = r"(^|/)\.env"
SECRET_PATTERNS = (DOTENV_PATTERN, r"^data/", r"\.db$",
                   r"(^|/)(secrets?|credentials?)(/|$)", r"\.pem$", r"id_rsa")
# A committed template is documentation, not a secret; .gitignore negates it with !.env.example.
TEMPLATE_SUFFIXES = (".example", ".sample", ".template")


def is_private(path):
  """True when a tracked path is something this repository must never commit.

  The template exemption is scoped to the dotenv pattern on purpose. Exempting every
  pattern by suffix — an earlier revision did exactly that — lets `secrets/aws.example`
  or `id_rsa.template` through the guard, and those are the files the exemption was
  never meant to cover.
  """
  import re
  hits = [p for p in SECRET_PATTERNS if re.search(p, path)]
  if not hits:
    return False
  return not (hits == [DOTENV_PATTERN] and path.endswith(TEMPLATE_SUFFIXES))

def git(*args):
  return subprocess.run(("git", "-C", str(ROOT), *args), capture_output=True, text=True)

# Discoverable by `python -m unittest discover -s test -p "test_privacy*"`, and runnable directly.
class PrivacyBoundaryTests(TestCase):
    def test_ignore_rules_hide_private_state_and_keep_source_visible(self):
      missing, leaked = [], []
      paths = [p for p, _, _ in CASES]
      probe = subprocess.run(("git", "-C", str(ROOT), "check-ignore", "-z", "--stdin"),
                             input=("\0".join(paths) + "\0").encode(), capture_output=True)
      self.assertIn(probe.returncode, (0, 1),
                    f"git check-ignore failed ({probe.returncode}): {probe.stderr.strip()}")
      ignored = set(probe.stdout.decode().split("\0")) - {""}
      for path, should_ignore, why in CASES:
        actual = path in ignored
        if actual != should_ignore:
          (missing if should_ignore else leaked).append(f"{path} ({why})")
      # assertX rather than bare assert: this is a privacy guard, and `python -O` strips bare
      # asserts, which would turn the whole file into a no-op that still reports success.
      self.assertFalse(missing, f"private paths NOT ignored, one commit away from leaking: {missing}")
      self.assertFalse(leaked, f"source paths wrongly ignored by an over-broad rule: {leaked}")

    def test_no_private_artifact_is_tracked(self):
      """The rules are new; the tree must also be clean of anything already committed."""
      files = git("ls-files").stdout.split()
      self.assertTrue(files, "git ls-files returned nothing; is this a checkout?")
      offenders = [f for f in files if is_private(f)]
      self.assertFalse(offenders, f"tracked files that look private: {offenders[:10]}")

    def test_the_patterns_stay_narrower_than_they_look(self):
      """A false positive blocks a legitimate commit; a false negative leaks a recording.

      Both directions are asserted because every case above shares these patterns. An earlier revision
      used an unanchored data/ and matched .env.example, so the guard failed on exactly the files the
      repository is supposed to keep; the revision after that exempted template suffixes from *every*
      pattern, which quietly allowed `secrets/aws.example`. Note the patterns deliberately mirror
      .gitignore and do not invent extra ones: `keys/refresh.sample` is not classified here because no
      rule covers it, and inventing a pattern the ignore file lacks would make the two drift.
      """
      for path, should_flag in (
          # templates that are documentation
          (".env.example", False), ("services/.env.example", False), ("services/.env.template", False),
          # source directories that merely share a name with the runtime one
          ("apps/kinelab-motion/src/data/pose-frames.mjs", False), ("src/data/model.mjs", False),
          # the recordings and credentials themselves
          (".env", True), ("services/.env.production", True), ("data/cc_cache.db", True),
          ("data/cameras/my_camera/streams/2026-11-26/stream.m3u8", True),
          ("secrets/api", True), ("credentials/aws", True), ("id_rsa", True), ("certs/server.pem", True),
          # a template suffix must not launder a secret-shaped path
          ("secrets/aws.example", True), ("id_rsa.template", True), ("credentials/refresh.sample", True),
      ):
        self.assertEqual(is_private(path), should_flag,
                         f"{path} classified as {'private' if should_flag else 'safe'}")

    def test_the_anchoring_is_explicit(self):
      """Unanchored data//bin/ patterns are the failure mode this file exists to catch."""
      rules = {line.strip() for line in (ROOT / ".gitignore").read_text().splitlines()
               if line.strip() and not line.startswith("#")}
      self.assertIn("/data/", rules, f"recording rule lost its root anchor: {sorted(rules)}")
      self.assertIn("/bin/", rules, f"binary rule lost its root anchor: {sorted(rules)}")
      self.assertNotIn("data/", rules, "an unanchored data/ rule would hide real source directories repo-wide")
      self.assertNotIn("bin/", rules, "an unanchored bin/ rule would hide real source directories repo-wide")

if __name__ == "__main__":
    unittest.main(verbosity=2)
