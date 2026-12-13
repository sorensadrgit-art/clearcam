"""Run behavioral tests and check the frozen V8 function inventory in an isolated directory."""
import csv
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
APP = REPO / "apps/kinelab-motion"


def observed(folder):
    for path in folder.glob("*.json"):
        scripts = json.loads(path.read_bytes())
        if path.parent.name == "valid":
            scripts = scripts["result"]
        for script in scripts:
            url = urlsplit(script["url"]).path
            if url.startswith("/anatomy/"):
                url = "/src" + url
            if "/src/" not in url:
                continue
            module = "src/" + url.rsplit("/src/", 1)[1]
            for func in script["functions"]:
                outer = func["ranges"][0]
                if outer["count"]:
                    yield module, str(outer["startOffset"])


def main(chrome):
    with (HERE / "targets.tsv").open(encoding="utf8") as stream:
        targets = list(csv.reader(stream, delimiter="\t"))[1:]
    if len({(m, offset) for m, _, _, offset in targets}) != 112:
        raise ValueError("Expected 112 distinct supplemental targets")
    with tempfile.TemporaryDirectory() as scratch:
        work = Path(scratch)
        shutil.copytree(HERE / "fixture", work / "fixture", ignore=shutil.ignore_patterns("node_modules"))
        for name in ("extra.mjs", "probe.mjs", "t21.cjs"):
            shutil.copy(HERE / name, work)
        env = dict(os.environ, REPO=REPO.as_posix())
        def run(*args, **settings):
            subprocess.run(args, cwd=work, env=env | settings, check=True)

        run(shutil.which("npm"), "ci", "--prefix", "fixture", "--ignore-scripts", "--no-audit")
        run("node", "t21.cjs")
        run("node", "t21.mjs", "fixture/node_modules/playwright/index.mjs",
            "fixture/node_modules/three/build/three.module.js", chrome)
        run("node", "probe.mjs", APP.as_posix(), chrome)
        run("node", "extra.mjs", REPO.as_posix(), NODE_V8_COVERAGE=str(work / "valid"))
        hits = set(observed(work)) | set(observed(work / "valid"))
        missing = [f"{m}:{line} {name}" for m, line, name, offset in targets if (m, offset) not in hits]
        if missing:
            raise SystemExit("Unobserved or moved targets:\n" + "\n".join(missing))
        print(f"Observed all {len(targets)} supplemental JavaScript functions")


if __name__ == "__main__":
    main(str(Path(sys.argv[1]).resolve(strict=True)))
