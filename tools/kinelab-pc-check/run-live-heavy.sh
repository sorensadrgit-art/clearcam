#!/bin/bash
# The 36 gate clips through the live engine with the Heavy model, on the owner's PC (Git Bash). Rules: PROTOCOL.md, "Heavy model". Needs the owner's go.
# Usage: run-live-heavy.sh WORKTREE PYTHON [MAX_NEW_CLIPS]     Skips finished clips, never touches live-full, stops at the first failure.
# Before it starts, and after each clip, the finished files are checked the way the score will check them. It deletes nothing and never scores.
W="${1//\\//}"; PY="${2//\\//}"; MAX=${3:-36}; D="${KINELAB_DATA:-C:/kinelab-data}"; D="${D//\\//}"; IN="$D/opencap-prepared"; OUT="$D/opencap-runs/live-heavy"
export PYTHONIOENCODING=utf-8; cd "$W" || exit 1
[[ "$MAX" =~ ^[0-9]+$ ]] || { echo "MAX_NEW_CLIPS is not a number: $MAX. Not started"; exit 1; }
[ -f "$IN/SHA256SUMS.txt" ] || { echo "no $IN/SHA256SUMS.txt: is KINELAB_DATA right? Not started"; exit 1; }
new=0; t0=$(date +%s)
sums=$(grep -E ' \*?P0[1-9]/(squats1|squatsAsym1)_Cam[04]\.mp4' "$IN/SHA256SUMS.txt" | tr -d '\r')
[ "$(echo "$sums" | wc -l)" -eq 36 ] || { echo "SHA256SUMS.txt does not list the 36 gate clips: not started"; exit 1; }
(cd "$IN" && echo "$sums" | sha256sum -c --quiet) || { echo "a clip is missing or changed: not started"; exit 1; }
[ "$(tr -d '\r' < "$IN/durations.tsv" | grep -cE $'^P0[1-9]/(squats1|squatsAsym1)_Cam[04]\\.mp4\t[^,]*,[0-9]+')" -eq 36 ] || { echo "durations.tsv does not list the 36 gate clips once each: not started"; exit 1; }
code=$(cd tools/kinelab-pc-check && "$PY" -c "import live_clip_run; print(live_clip_run.code_digest())" | tr -d '\r')
[ "${#code}" -eq 64 ] || { echo "Python ($PY) or live_clip_run.py did not start: not started"; exit 1; }
check() { node tools/kinelab-pc-check/score-pbl.mjs "$D" heavy check "$code" $1; }
check || { echo "not started: see the lines above. Finished results are kept. Move a bad file out of $OUT and its clip runs again;"
  echo "if the code changed, rename the whole live-heavy folder and run all 36 again (PROTOCOL.md)."; exit 1; }
for p in P01 P02 P03 P04 P05 P06 P07 P08 P09; do for t in squats1 squatsAsym1; do for c in Cam0 Cam4; do
  name=$p/${t}_$c; out="$OUT/$name.json"; [ -s "$out" ] && continue
  [ "$new" -ge "$MAX" ] && break 3
  secs=$(tr -d '\r' < "$IN/durations.tsv" | awk -F'\t' -v clip="$name.mp4" '$1 == clip { sub(/^[^,]*,/, "", $2); printf "%.3f", ($2 - 1) / 30 }')
  [ -n "$secs" ] || { echo "STOPPED: $name.mp4 is not in durations.tsv"; exit 1; }
  mkdir -p "$OUT/$p"; t1=$(date +%s)
  if ! "$PY" tools/kinelab-pc-check/live_clip_run.py run "$D/trackers" "$IN/$name.mp4" "$out" --seconds "$secs" --fps 30 --exercise squat \
      --model heavy --delegate GPU --channel msedge > "$OUT/$name.report.txt" 2>&1 < /dev/null; then
    echo "$(date +%T) STOPPED at $name: $(tail -1 "$OUT/$name.report.txt" | cut -c1-200). All of it: $OUT/$name.report.txt"; exit 1
  fi
  why=$(check "$name" 2>&1) || { echo "$(date +%T) STOPPED at $name: this result would not count: $why. The file is kept"; exit 1; }
  new=$((new+1)); echo "$(date +%T) $name $(( $(date +%s) - t1 )) s for $secs s of video"
done; done; done
echo "LIVE-HEAVY-DONE new $new results $(ls "$OUT"/P*/*.json 2>/dev/null | wc -l) of 36 seconds $(( $(date +%s) - t0 ))"
