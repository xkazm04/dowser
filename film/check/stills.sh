#!/usr/bin/env bash
# Finished frames of the film on one sheet: bash film/check/stills.sh <columns> <out.jpg> <seconds,seconds,...>   (KIT = the kit's folder)
cd "$(dirname "$0")" && rm -rf out/stills-overlay out/s && mkdir -p out/s
node "$KIT/tools/render.mjs" "$PWD" --balance overlay --stills "$3" 2>&1 | grep -iE "error|fail|warn" 
i=0; for f in $(ls -v out/stills-overlay/*.png); do ffmpeg -v error -y -i "$f" -q:v 2 "out/s/$(printf %04d $i).jpg"; i=$((i+1)); done
node sheet.mjs "$2" "$1" out/s/*.jpg
