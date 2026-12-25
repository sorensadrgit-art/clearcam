#!/bin/bash
# Task 2.8: the REHAB24-6 squat clips through the live engine, as in task 2.5. For fitting only, never for scoring.
# Usage: run-live-rehab.sh WORKTREE PYTHON   Needs rehab_prepare.py's output. Skips clips that already have a result.
W="$1"; PY="$2"; IN=/c/kinelab-data/rehab-prepared; OUT=/c/kinelab-data/rehab-runs/live-full
export PYTHONIOENCODING=utf-8; cd "$W" && mkdir -p "$OUT" || exit 1
n=0; fail=0
while read -r name frames; do
  if [ ! -s "$OUT/$name.json" ]; then
    secs=$(awk -v f="$frames" 'BEGIN{printf "%.3f", (f-1)/30}')
    "$PY" tools/kinelab-pc-check/live_clip_run.py run C:/kinelab-data/trackers "C:/kinelab-data/rehab-prepared/$name.mp4" "C:/kinelab-data/rehab-runs/live-full/$name.json" --seconds "$secs" --fps 30 --exercise squat --channel msedge > "$OUT/$name.report.txt" 2>&1 || { fail=$((fail+1)); echo "FAILED $name: $(tail -1 "$OUT/$name.report.txt" | cut -c1-200)"; }
  fi
  n=$((n+1)); echo "$(date +%T) $n $name"
done < <("$PY" -c "import json;[print(c['name'],c['frames']) for c in json.load(open('C:/kinelab-data/rehab-prepared/clips.json'))]" | tr -d '\r')
echo "LIVE-REHAB-DONE clips $n failed $fail results $(ls "$OUT"/*.json 2>/dev/null | wc -l)"
