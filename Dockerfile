FROM node:22-bookworm-slim
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl dbus-x11 gosu tini xvfb x11vnc x11-utils xauth openbox \
      novnc websockify fonts-liberation \
 && install -d /etc/apt/keyrings \
 && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub -o /etc/apt/keyrings/google-chrome.asc \
 && printf '%s\n' 'deb [arch=amd64 signed-by=/etc/apt/keyrings/google-chrome.asc] https://dl.google.com/linux/chrome/deb/ stable main' >/etc/apt/sources.list.d/google-chrome.list \
 && apt-get update && apt-get install -y --no-install-recommends google-chrome-stable \
 && install -d /etc/opt/chrome/policies/managed \
 && printf '%s\n' '{"PasswordManagerEnabled":false}' >/etc/opt/chrome/policies/managed/runner-password-manager.json \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -U -u 1234 -m desktop
WORKDIR /app
COPY hosted-worker/package*.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund
COPY hosted-worker/ /app/hosted-worker/
RUN node --test /app/hosted-worker/session-hygiene.test.js
RUN node /app/hosted-worker/fix-novnc-touch.js /usr/share/novnc/core/input/gesturehandler.js
RUN cat /app/hosted-worker/mobile-view.css >> /usr/share/novnc/app/styles/base.css
COPY scripts/crunchyroll-worker.js /app/scripts/crunchyroll-worker.js
COPY scripts/youtube-family-worker.js /app/scripts/youtube-family-worker.js
COPY scripts/prime-profile-name-worker.js /app/scripts/prime-profile-name-worker.js
ENV HOME=/data/home DISPLAY=:99 PORT=8080
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--", "/app/hosted-worker/entrypoint.sh"]
