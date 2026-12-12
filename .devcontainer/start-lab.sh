#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
dir="$HOME/.eh-runner-lab"
mkdir -p "$dir"
if curl -fsS --max-time 2 http://127.0.0.1:8080/health >/dev/null; then exit 0; fi
node --check .devcontainer/runner-lab.cjs
if command -v setsid >/dev/null; then
  setsid -f node .devcontainer/runner-lab.cjs >"$dir/runner.log" 2>&1 </dev/null
else
  nohup node .devcontainer/runner-lab.cjs >"$dir/runner.log" 2>&1 </dev/null &
fi
for i in {1..30}; do
  if curl -fsS --max-time 2 http://127.0.0.1:8080/health >/dev/null; then
    echo "EH Runner Lab ready: http://localhost:8080"
    exit 0
  fi
  sleep 1
done
echo "Runner failed to start; see $dir/runner.log" >&2
tail -n 30 "$dir/runner.log" >&2 || true
exit 1
