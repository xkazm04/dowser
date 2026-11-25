#!/bin/sh
# C2 completion: ux-friction re-run on fixture v6 after the delete-dialog fix (8fc7770), n=2 in parallel.
RUN=tiger/hunts/2026-11-25-scan-engine
OUT=$RUN/c2v6-runs
cd C:/t/ts || exit 1
for i in 3 4; do
  node tools/lens-eval.mjs --lens ux-friction --model claude-opus-5-5 --budget-usd 6 --evals "$RUN/c2v6-evals.jsonl" > "$OUT/ux-friction-$i.json" 2> "$OUT/ux-friction-$i.err" &
done
wait
echo "ux rerun done $(date -u +%FT%TZ)" >> "$OUT/done.txt"
