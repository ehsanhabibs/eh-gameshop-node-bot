#!/bin/sh
set -eu
if [ "${RAILWAY_VOLUME_MOUNT_PATH:-}" != "/data" ]; then
  echo 'Mount the Railway profile volume at /data before starting.'
  exit 1
fi
chmod 0755 /data
install -d -m 0700 -o desktop -g desktop /data/home /data/chrome
install -d -m 0700 -o desktop -g desktop /data/home/.config /data/home/.cache
install -d -m 1777 -o root -g root /tmp/.X11-unix
export XDG_CONFIG_HOME=/data/home/.config XDG_CACHE_HOME=/data/home/.cache
exec gosu desktop dbus-run-session -- node /app/hosted-worker/start.js
