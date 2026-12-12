#!/usr/bin/env bash
set -euo pipefail
exec 9>/data/lab/runner.lock
flock -n 9 || exit 0
bridge="$(node -p 'require("/data/lab/config.json").bridge')"
while true; do
  rc=0
  env -i PATH="$PATH" HOME=/data/home DISPLAY=:99 PORT=8080 NODE_ENV=production RAILWAY_VOLUME_MOUNT_PATH=/data CRUNCHYROLL_STOCK_ID=STK-0005 CRUNCHYROLL_PROFILE_PIN_BRIDGE="$bridge" NODE_EXTRA_CA_CERTS=/tmp/eh-lab-ca.crt EH_LAB_EXPECTED_HOST="$EH_LAB_EXPECTED_HOST" CHROME_NO_SANDBOX=1 /app/hosted-worker/entrypoint.sh || rc=$?
  if [[ -f /data/runner/lab-update-request && ! -L /data/runner/lab-update-request ]]; then
    rm -f -- /data/runner/lab-update-request
    /usr/local/lib/eh-runner/dashboard-update.sh || true
    continue
  fi
  if [[ "$rc" == 0 ]]; then exit 0; fi
  echo "Lab desktop exited with status $rc; restarting"
  sleep 3
done
