#!/bin/sh
# C2 completion: lens-eval on fixture v6, n=2 per pack, 4 packs in parallel per round.
RUN=tiger/hunts/2026-11-25-scan-engine
OUT=$RUN/c2v6-runs
mkdir -p "$OUT"
cd C:/t/ts || exit 1
for round in 1 2; do
  for lens in opportunity ux-friction doc-drift security-cra; do
    node tools/lens-eval.mjs --lens $lens --model claude-opus-5-5 --budget-usd 6 --evals "$RUN/c2v6-evals.jsonl" > "$OUT/$lens-$round.json" 2> "$OUT/$lens-$round.err" &
  done
  wait
  echo "round $round done $(date -u +%FT%TZ)" >> "$OUT/done.txt"
done
