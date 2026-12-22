#!/usr/bin/env bash
# A quick look at some beats: bash film/check/look.sh <pictures a beat> <columns> <out.jpg> beat...
cd "$(dirname "$0")" && n=$1 c=$2 o=$3; shift 3
node take.mjs --quick --only "$(IFS=,; echo "$*")" 2>&1 | grep -v "^{"
f=(); for b in "$@"; do a=(out/quick/$b/*.jpg); for ((i=0;i<n;i++)); do [ -e "${a[0]}" ] && f+=("${a[$((i*(${#a[@]}-1)/(n-1)))]}"); done; done
node sheet.mjs "$o" "$c" "${f[@]}"
