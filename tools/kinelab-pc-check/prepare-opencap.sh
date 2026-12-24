#!/bin/bash
# Protocol preparation, once per clip: constant 30 frames a second, no sound. Output and checksums stay outside the repo.
D="/mnt/c/kinelab-data/opencap/LabValidation_withVideos"; O="/mnt/c/kinelab-data/opencap-prepared"; mkdir -p "$O"
subs=(2 3 4 5 7 8 9 10 11); n=0
for i in "${!subs[@]}"; do s=${subs[$i]}; p=$(printf "P%02d" $((i+1))); mkdir -p "$O/$p"
  for t in squats1 squatsAsym1 STS1 STSweakLegs1; do for c in Cam0 Cam4 Cam1 Cam3; do
    out="$O/$p/${t}_${c}.mp4"
    [ -s "$out" ] || ffmpeg -nostdin -v error -y -i "$D/subject$s/VideoData/Session0/$c/$t/${t}_syncdWithMocap.avi" -an -vf fps=30 -c:v libx264 -crf 16 "$out" || echo "FAILED $out"
    n=$((n+1)); echo "$n $p ${t}_${c}"
  done; done
done
(cd "$O" && sha256sum P*/*.mp4 > SHA256SUMS.txt && wc -l SHA256SUMS.txt)
echo PREPARE-DONE
