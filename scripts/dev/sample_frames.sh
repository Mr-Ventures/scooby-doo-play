#!/bin/sh
# Usage: sample_frames.sh <outdir> <youtube-id>...
# For each id: grab one 360p frame at 10%, 35%, 60% and 85% of the video, tile them in a row
# into <outdir>/<id>.jpg (a 4-frame strip), so the whole video's look can be checked at a glance.
set -u
out="$1"; shift
mkdir -p "$out"
for id in "$@"; do
  dur=$(yt-dlp --no-playlist --print duration "https://www.youtube.com/watch?v=$id" 2>/dev/null)
  [ -z "$dur" ] && { echo "$id: no duration"; continue; }
  dur=${dur%.*}
  n=0
  for pct in 10 35 60 85; do
    t=$((dur * pct / 100))
    rm -f "$out/$id-$n".*
    yt-dlp --no-playlist --quiet -f "bv*[height<=360]" --download-sections "*$t-$((t + 2))" \
      -o "$out/$id-$n.%(ext)s" "https://www.youtube.com/watch?v=$id" 2>/dev/null
    f=$(ls "$out/$id-$n".* 2>/dev/null | head -1)
    [ -n "$f" ] && ffmpeg -y -loglevel error -i "$f" -frames:v 1 -vf scale=480:270 "$out/$id-f$n.jpg" && rm -f "$f"
    n=$((n + 1))
  done
  ffmpeg -y -loglevel error -i "$out/$id-f0.jpg" -i "$out/$id-f1.jpg" -i "$out/$id-f2.jpg" -i "$out/$id-f3.jpg" \
    -filter_complex hstack=inputs=4 "$out/$id.jpg" && echo "$id: ok ($dur s)"
done
