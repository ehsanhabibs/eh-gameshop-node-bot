#!/bin/sh
set -eu
if [ "${RAILWAY_VOLUME_MOUNT_PATH:-}" != "/data" ]; then
  echo 'Mount the Railway profile volume at /data before starting.'
  exit 1
fi
export CRUNCHYROLL_RUNNER_STATE_DIR=/data/runner
gosu desktop node /app/hosted-worker/chrome-storage.js /data
install -d -m 0700 -o desktop -g desktop "$CRUNCHYROLL_RUNNER_STATE_DIR"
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
