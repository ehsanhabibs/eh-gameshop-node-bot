#!/bin/sh
set -eu
if [ "${RAILWAY_VOLUME_MOUNT_PATH:-}" != "/data" ]; then
  echo 'Mount the Railway profile volume at /data before starting.'
  exit 1
fi
export CRUNCHYROLL_RUNNER_STATE_DIR=/data/runner
# Only the explicitly requested profile deletion needs root: /data itself is
# root-owned, so desktop cannot unlink the base profile directory.
if [ -L "$CRUNCHYROLL_RUNNER_STATE_DIR" ]; then
  echo 'Invalid runner state path'; exit 1
fi
install -d -m 0700 -o desktop -g desktop "$CRUNCHYROLL_RUNNER_STATE_DIR"
node -e '
const {browserStorage,applyResetNonce,resetRequestedProfiles}=require("/app/hosted-worker/chrome-storage");
const before=browserStorage("/data");
const reset=applyResetNonce("/data",process.env.EH_BROWSER_RESET_NONCE)||resetRequestedProfiles("/data");
const after=browserStorage("/data");
if(reset&&before&&after)console.log("BROWSER_RESET_STORAGE",before.freeMiB,after.freeMiB,after.totalMiB);
'
for name in browser-reset-completed-nonce exclusive-service-mode; do
  file="$CRUNCHYROLL_RUNNER_STATE_DIR/$name"
  if [ -f "$file" ] && [ ! -L "$file" ]; then chown desktop:desktop "$file"; fi
done
# Cache maintenance continues under the unprivileged Chrome user.
env -u EH_BROWSER_RESET_NONCE gosu desktop node /app/hosted-worker/chrome-storage.js /data
selection_key=
if [ -s "$CRUNCHYROLL_RUNNER_STATE_DIR/selection" ]; then
  {
    IFS= read -r CRUNCHYROLL_STOCK_ID || true
    IFS= read -r selection_key || true
  } < "$CRUNCHYROLL_RUNNER_STATE_DIR/selection"
  export CRUNCHYROLL_STOCK_ID
fi
case "${CRUNCHYROLL_STOCK_ID:-}" in
  STK-[0-9][0-9][0-9][0-9]) account_dir=$(node /app/hosted-worker/account-profile.js /data "$CRUNCHYROLL_STOCK_ID" "$selection_key") ;;
  *) echo 'Set CRUNCHYROLL_STOCK_ID to a valid stock ID.'; exit 1 ;;
esac
chmod 0755 /data
if [ "$account_dir" != /data ]; then
  install -d -m 0755 /data/accounts
  install -d -m 0700 -o desktop -g desktop "$account_dir"
fi
export HOME="$account_dir/home" CRUNCHYROLL_CHROME_DIR="$account_dir/chrome"
export XDG_CONFIG_HOME="$HOME/.config" XDG_CACHE_HOME="$HOME/.cache"
install -d -m 0700 -o desktop -g desktop "$HOME" "$CRUNCHYROLL_CHROME_DIR" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
install -d -m 1777 -o root -g root /tmp/.X11-unix
exec gosu desktop node /app/hosted-worker/start.js
