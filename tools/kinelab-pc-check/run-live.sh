#!/bin/bash
# Task 2.5: every prepared clip through the live engine (MediaPipe Full in Edge, outside requests refused).
# Usage: run-live.sh WORKTREE PYTHON   Skips clips that already have a result, so it can be restarted.
W="$1"; PY="$2"; IN=/c/kinelab-data/opencap-prepared; OUT=/c/kinelab-data/opencap-runs/live-full
export PYTHONIOENCODING=utf-8; cd "$W" || exit 1
n=0; fail=0
while IFS=$'\t' read -r clip info; do
  frames=${info#*,}; name=${clip%.mp4}; trial=${name#*/}
  case "$trial" in squats*) ex=squat;; STS*) ex=sit_to_stand;; *) continue;; esac
  mkdir -p "$OUT/${name%/*}"; out="$OUT/$name.json"
  if [ ! -s "$out" ]; then
    secs=$(awk -v f="$frames" 'BEGIN{printf "%.3f", (f-1)/30}')
    "$PY" tools/kinelab-pc-check/live_clip_run.py run "C:/kinelab-data/trackers" "C:/kinelab-data/opencap-prepared/$clip" "C:/kinelab-data/opencap-runs/live-full/$name.json" --seconds "$secs" --fps 30 --exercise "$ex" --channel msedge > "$OUT/$name.report.txt" 2>&1 || { fail=$((fail+1)); echo "FAILED $clip: $(tail -1 "$OUT/$name.report.txt" | cut -c1-200)"; }
  fi
  n=$((n+1)); [ $((n % 12)) -eq 0 ] && echo "$(date +%T) done $n, failed $fail"
done < <(grep -E "squats" "$IN/durations.tsv"; grep -E "STS" "$IN/durations.tsv")
echo "LIVE-DONE clips $n failed $fail results $(ls "$OUT"/*/*.json 2>/dev/null | wc -l)"
