#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(id -u)" == 0 && "$(git branch --show-current)" == codespaces-railway-runner-copy ]] || { echo "Open the new isolated Codespace first."; exit 1; }
for file in hosted-worker/gateway.js /app/hosted-worker/gateway.js; do
 grep -Fq "const botUrl = 'https://127.0.0.1:8443';" "$file" || { echo "Not an isolated lab image. Refusing update."; exit 1; }
done
for file in hosted-worker/gateway.js hosted-worker/start.js hosted-worker/chrome-storage.js hosted-worker/codespaces-local-scan.js scripts/crunchyroll-worker.js; do
 node --check "$file"
done
sh -n hosted-worker/entrypoint.sh
mapfile -t pids < <(pgrep -u desktop -f '^([^ ]*/)?node /app/hosted-worker/start\.js$' || true)
if (( ${#pids[@]} > 1 )); then echo "Unexpected runner processes; rebuild this Codespace."; exit 1; fi
if (( ${#pids[@]} == 0 )) && curl -fsS --max-time 2 http://127.0.0.1:8080/health >/dev/null 2>&1; then echo "Unrecognized runner process; rebuild this Codespace."; exit 1; fi
if (( ${#pids[@]} == 1 )); then
 echo "Restarting only the isolated lab desktop..."
 kill -TERM "${pids[0]}"
 for i in {1..30}; do
  if ! kill -0 "${pids[0]}" 2>/dev/null && ! curl -fsS --max-time 1 http://127.0.0.1:8080/health >/dev/null 2>&1; then break; fi
  sleep 1
 done
 if kill -0 "${pids[0]}" 2>/dev/null || curl -fsS --max-time 1 http://127.0.0.1:8080/health >/dev/null 2>&1; then echo "Desktop did not stop safely; rebuild this Codespace."; exit 1; fi
fi
for file in hosted-worker/gateway.js hosted-worker/start.js hosted-worker/chrome-storage.js hosted-worker/codespaces-local-scan.js scripts/crunchyroll-worker.js; do
 install -m 0644 "$file" "/app/$file"
done
install -m 0755 hosted-worker/entrypoint.sh /app/hosted-worker/entrypoint.sh
bash .devcontainer/start-copy.sh
