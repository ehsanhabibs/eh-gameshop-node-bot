#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
if [[ "$(id -u)" != 0 ]]; then echo "Rebuild using the Railway copy devcontainer (root startup required)."; exit 1; fi
if [[ ! -x /app/hosted-worker/entrypoint.sh ]]; then echo "Rebuild this Codespace with its Railway Dockerfile first."; exit 1; fi
if ! grep -Fq "const botUrl = 'https://127.0.0.1:8443';" /app/hosted-worker/gateway.js; then
 echo "Refusing to start: this image is not the isolated runner copy. Rebuild the Codespace." >&2
 exit 1
fi
install -d -m 0755 /data
install -d -m 0700 /data/lab
if [[ ! -s /data/lab/config.json ]]; then
 node -e 'const fs=require("fs"),crypto=require("crypto"),rand=()=>crypto.randomBytes(32).toString("base64url");const stockId="STK-0005",email="fixture@example.test";fs.writeFileSync("/data/lab/config.json",JSON.stringify({stockId,email,key:"cr1."+Buffer.from(stockId+":"+email).toString("base64url")+"."+rand(),bridge:rand(),ticket:rand(),admin:rand()}),{mode:0o600})'
fi
if [[ "${EH_LAB_SMOKE:-0}" == 1 ]]; then
 export EH_LAB_EXPECTED_HOST="127.0.0.1:8080"
else
 : "${CODESPACE_NAME:?Open this inside the Codespace}"
 domain="${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
 export EH_LAB_EXPECTED_HOST="$CODESPACE_NAME-8080.$domain"
fi
# Only fixture identity; never import real credentials or Railway sessions.
install -d -m 0700 -o desktop -g desktop /data/runner
node -e 'const fs=require("fs"),{stockId,key,admin}=require("/data/lab/config.json");if(stockId!=="STK-0005"||!key||!admin)throw Error("Invalid lab fixture");fs.writeFileSync("/data/lab/dashboard-access.json",JSON.stringify({stockId,key,admin}),{mode:0o600})'
install -m 0600 -o desktop -g desktop /data/lab/dashboard-access.json /data/runner/lab-dashboard-access.json
if [[ ! -s /data/lab/tls.crt ]]; then
 openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj '/CN=127.0.0.1' -addext 'subjectAltName=IP:127.0.0.1' -keyout /data/lab/tls.key -out /data/lab/tls.crt >/dev/null 2>&1
 chmod 0644 /data/lab/tls.crt
fi
install -m 0644 /data/lab/tls.crt /tmp/eh-lab-ca.crt
if ! curl -fsS --cacert /tmp/eh-lab-ca.crt https://127.0.0.1:8443/health >/dev/null 2>&1; then
 setsid -f env -i PATH="$PATH" HOME=/root node "$PWD/.devcontainer/mock-api.cjs" >/data/lab/api.log 2>&1 </dev/null
fi
for i in {1..20}; do
 if curl -fsS --cacert /tmp/eh-lab-ca.crt https://127.0.0.1:8443/health >/dev/null 2>&1; then break; fi
 sleep 1
done
curl -fsS --cacert /tmp/eh-lab-ca.crt https://127.0.0.1:8443/health >/dev/null
if ! curl -fsS http://127.0.0.1:8080/health >/dev/null 2>&1; then
 install -d -m 0755 /usr/local/lib/eh-runner
 install -m 0700 .devcontainer/dashboard-update.sh /usr/local/lib/eh-runner/dashboard-update.sh
 if [[ ! -f /data/runner/lab-update-status.json ]]; then
  tmpstatus=$(mktemp /data/lab/status.XXXXXX)
  printf '{"state":"READY","commit":"","at":0}\n' > "$tmpstatus"
  chmod 0640 "$tmpstatus"; chgrp desktop "$tmpstatus"; mv -Tf "$tmpstatus" /data/runner/lab-update-status.json
 fi
 setsid -f bash "$PWD/.devcontainer/supervise-copy.sh" >/data/lab/runner.log 2>&1 </dev/null
fi
for i in {1..60}; do
 if curl -fsS http://127.0.0.1:8080/ready >/dev/null 2>&1; then
  echo "Railway copy: DESKTOP_RUNNING"
  echo "Open Port 8080 (Private) to enter the dashboard directly."
  exit 0
 fi
 sleep 1
done
echo 'Desktop did not become ready; see /data/lab/runner.log' >&2
tail -n 25 /data/lab/runner.log >&2
exit 1
