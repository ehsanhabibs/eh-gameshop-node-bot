#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
if [[ "$(id -u)" != 0 ]]; then echo "Rebuild using the Railway copy devcontainer (root startup required)."; exit 1; fi
if [[ ! -x /app/hosted-worker/entrypoint.sh ]]; then echo "Rebuild this Codespace with its Railway Dockerfile first."; exit 1; fi
install -d -m 0755 /data
install -d -m 0700 /data/lab
if [[ ! -s /data/lab/config.json ]]; then
 node -e 'const fs=require("fs"),crypto=require("crypto"),rand=()=>crypto.randomBytes(32).toString("base64url");const stockId="STK-0005",email="fixture@example.test";fs.writeFileSync("/data/lab/config.json",JSON.stringify({stockId,email,key:"cr1."+Buffer.from(stockId+":"+email).toString("base64url")+"."+rand(),bridge:rand(),ticket:rand(),admin:rand()}),{mode:0o600})'
fi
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
 bridge="$(node -p 'require("/data/lab/config.json").bridge')"
 setsid -f env -i PATH="$PATH" HOME=/data/home DISPLAY=:99 PORT=8080 NODE_ENV=production RAILWAY_VOLUME_MOUNT_PATH=/data CRUNCHYROLL_STOCK_ID=STK-0005 CRUNCHYROLL_PROFILE_PIN_BRIDGE="$bridge" NODE_EXTRA_CA_CERTS=/tmp/eh-lab-ca.crt CHROME_NO_SANDBOX=1 /app/hosted-worker/entrypoint.sh >/data/lab/runner.log 2>&1 </dev/null
fi
for i in {1..60}; do
 if curl -fsS http://127.0.0.1:8080/ready >/dev/null 2>&1; then
  echo "Railway copy: DESKTOP_RUNNING"
  ticket="$(node -p 'require("/data/lab/config.json").ticket')"
  domain="$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN"
  echo "Private first-use dashboard: https://$CODESPACE_NAME-8080.$domain/access#$ticket"
  exit 0
 fi
 sleep 1
done
echo 'Desktop did not become ready; see /data/lab/runner.log' >&2
tail -n 25 /data/lab/runner.log >&2
exit 1
