#!/bin/bash
# Task 2.7: RTMPose on the 36 gate clips, in WSL on the owner's PC. Skips finished clips, stops at the first failure.
# Usage: run-rtm.sh [MAX_NEW_CLIPS]      Not while PBL is running: both need the graphics card.
T="$(cd "$(dirname "$0")" && pwd)"; IN=/mnt/c/kinelab-data/opencap-prepared; OUT=/mnt/c/kinelab-data/opencap-runs/rtmpose
MAX=${1:-36}; new=0; t0=$(date +%s)
if pgrep -f 'pc_check\.py' > /dev/null; then echo "PBL is running: not started"; exit 1; fi
mkdir -p "$OUT" || exit 1
. /opt/kinelab-pc/rtm-env.sh
(cd ~/.cache/rtmlib/hub/checkpoints && sha256sum -c /opt/kinelab-pc/rtm-models.sha256) || { echo "models missing or changed: not started"; exit 1; }
sha256sum "$T/rtm_check.py"
for p in P01 P02 P03 P04 P05 P06 P07 P08 P09; do for t in squats1 squatsAsym1; do for c in Cam0 Cam4; do
  out=$OUT/$p/${t}_$c.json; [ -s "$out" ] && continue
  [ "$new" -ge "$MAX" ] && break 3
  mkdir -p "$OUT/$p"; t1=$(date +%s)
  if ! ~/.venv/rtm/bin/python "$T/rtm_check.py" "$IN/$p/${t}_$c.mp4" --capture-id "$p-$t-$c" --out "$out" > "$OUT/$p/${t}_$c.log" 2>&1 < /dev/null; then
    echo "$(date +%T) STOPPED at $p ${t}_$c: $(tail -1 "$OUT/$p/${t}_$c.log" | cut -c1-200)"; exit 1
  fi
  new=$((new+1)); echo "$(date +%T) $p ${t}_$c $(( $(date +%s) - t1 )) s; $(tail -1 "$OUT/$p/${t}_$c.log" | cut -c1-160)"
done; done; done
echo "RTM-DONE new $new results $(ls "$OUT"/P*/*.json 2>/dev/null | wc -l) of 36 seconds $(( $(date +%s) - t0 ))"
