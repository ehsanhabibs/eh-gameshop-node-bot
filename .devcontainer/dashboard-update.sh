#!/usr/bin/env bash
set -euo pipefail
umask 077
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0
unset GITHUB_TOKEN GH_TOKEN GIT_ASKPASS SSH_ASKPASS GIT_CONFIG_COUNT GIT_CONFIG_PARAMETERS || true
state=/data/runner
tmp=$(mktemp -d /data/lab/update.XXXXXX)
commit=''
success=0
changed=0
files=(hosted-worker/gateway.js hosted-worker/start.js hosted-worker/chrome-storage.js hosted-worker/codespaces-local-scan.js scripts/crunchyroll-worker.js hosted-worker/entrypoint.sh)
status(){
 local s="$1"; local out; out=$(mktemp /data/lab/status.XXXXXX)
 printf '{"state":"%s","commit":"%s","at":%s}\n' "$s" "$commit" "$(date +%s%3N)" > "$out"
 chmod 0640 "$out"; chgrp desktop "$out"; mv -Tf "$out" "$state/lab-update-status.json"
}
finish(){
 local rc=$?; trap - EXIT
 if (( success == 0 )); then
  if (( changed == 1 )); then for f in "${files[@]}"; do cp -p -- "$tmp/backup/$f" "/app/$f"; done; fi
  status FAILED; echo LAB_UPDATE_FAILED
 fi
 rm -rf -- "$tmp"; exit "$rc"
}
trap finish EXIT
status UPDATING
git init --bare -q "$tmp/repo"
timeout 90 git -C "$tmp/repo" -c credential.helper= -c core.hooksPath=/dev/null fetch --no-tags --depth=1 https://github.com/ehsanhabibs/eh-gameshop-node-bot.git refs/heads/codespaces-railway-runner-copy
commit=$(git -C "$tmp/repo" rev-parse FETCH_HEAD)
[[ "$commit" =~ ^[a-f0-9]{40}$ ]]
for f in "${files[@]}"; do
 mkdir -p "$tmp/stage/$(dirname "$f")" "$tmp/backup/$(dirname "$f")"
 git -C "$tmp/repo" show "$commit:$f" > "$tmp/stage/$f"
 [[ -f "/app/$f" && ! -L "/app/$f" ]]
 cp -p -- "/app/$f" "$tmp/backup/$f"
 if [[ "$f" == *.js ]]; then node --check "$tmp/stage/$f"; else sh -n "$tmp/stage/$f"; fi
done
grep -Fq "const botUrl = 'https://127.0.0.1:8443';" "$tmp/stage/hosted-worker/gateway.js"
changed=1
for f in "${files[@]}"; do mode=0644; [[ "$f" != *.sh ]] || mode=0755; install -m "$mode" "$tmp/stage/$f" "/app/$f"; done
status UPDATED
success=1
echo LAB_UPDATE_INSTALLED
