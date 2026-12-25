#!/bin/bash
# Task 2.6: PBL at the paper's settings on the 36 gate clips. Runs in WSL on the owner's PC, after make_cameras.py.
# Usage: run-pbl-paper.sh [MAX_NEW_CLIPS]     Skips finished clips, never touches pbl-demo, stops at the first failure.
T="$(cd "$(dirname "$0")" && pwd)"; IN=/mnt/c/kinelab-data/opencap-prepared; OUT=/mnt/c/kinelab-data/opencap-runs/pbl-paper
MAX=${1:-36}; new=0; t0=$(date +%s)
mkdir -p "$OUT" || exit 1
. /opt/kinelab-pc/pbl-env.sh   # also changes to PBL's folder
sha256sum "$T/pc_check.py"
for p in P01 P02 P03 P04 P05 P06 P07 P08 P09; do for t in squats1 squatsAsym1; do for c in Cam0 Cam4; do
  out=$OUT/$p/${t}_$c.json; [ -s "$out" ] && continue
  [ "$new" -ge "$MAX" ] && break 3
  mkdir -p "$OUT/$p"; t1=$(date +%s)
  if ! PYTHONPATH=. .venv/bin/python "$T/pc_check.py" "$IN/$p/${t}_$c.mp4" --recipe paper --camera "$IN/$p/$c.camera.json" \
      --capture-id "$p-$t-$c" --out "$out" > "$OUT/$p/${t}_$c.log" 2>&1 < /dev/null; then
    echo "$(date +%T) STOPPED at $p ${t}_$c: $(tail -1 "$OUT/$p/${t}_$c.log" | cut -c1-200)"; exit 1
  fi
  new=$((new+1)); echo "$(date +%T) $p ${t}_$c $(( $(date +%s) - t1 )) s; $(tail -1 "$OUT/$p/${t}_$c.log" | cut -c1-160)"
done; done; done
echo "PBL-PAPER-DONE new $new results $(ls "$OUT"/P*/*.json 2>/dev/null | wc -l) of 36 seconds $(( $(date +%s) - t0 ))"
