#!/usr/bin/env bash
# Stops any demo stack, starts a fresh one in the background, and prints its URLs (tools/demo/stack.mjs).
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { \$_.CommandLine -match 'demo[\\\\/]stack\.mjs|local-forge\.mjs|vite.*local-forge' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force -ErrorAction SilentlyContinue }"
out="${TMPDIR:-/tmp}/dowser-demo-stack.out"
rm -f "$out"
(node "$(dirname "$0")/stack.mjs" > "$out" 2>&1 &)
for _ in $(seq 1 60); do grep -q '"ui"' "$out" 2>/dev/null && break; sleep 1; done
cat "$out"
