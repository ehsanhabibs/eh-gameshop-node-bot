FROM node:22-bookworm-slim
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl dbus-x11 gosu tini xvfb x11vnc x11-utils xauth openbox \
      novnc websockify fonts-liberation \
 && install -d /etc/apt/keyrings \
 && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub -o /etc/apt/keyrings/google-chrome.asc \
 && printf '%s\n' 'deb [arch=amd64 signed-by=/etc/apt/keyrings/google-chrome.asc] https://dl.google.com/linux/chrome/deb/ stable main' >/etc/apt/sources.list.d/google-chrome.list \
 && apt-get update && apt-get install -y --no-install-recommends google-chrome-stable \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -U -u 1234 -m desktop
RUN curl -fsSL --retry 3 -o /tmp/chrome-comparison.deb \
      https://dl.google.com/linux/chrome/deb/pool/main/g/google-chrome-stable/google-chrome-stable_158.0.8127.88-1_amd64.deb \
 && echo 'a656b2db00a8cb7f13a1d754f6aad91f84014906452c6dfb7f3ead93035da03b  /tmp/chrome-comparison.deb' | sha256sum -c - \
 && dpkg-deb -x /tmp/chrome-comparison.deb /opt/cr-chrome-comparison \
 && chmod 0755 /opt/cr-chrome-comparison \
 && gosu desktop /opt/cr-chrome-comparison/opt/google/chrome/chrome --version | grep -Ex 'Google Chrome 158[.]0[.]8127[.]88[[:space:]]*' \
 && rm /tmp/chrome-comparison.deb
WORKDIR /app
COPY hosted-worker/package*.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund
COPY hosted-worker/ /app/hosted-worker/
RUN node /app/hosted-worker/fix-novnc-touch.js /usr/share/novnc/core/input/gesturehandler.js
RUN cat /app/hosted-worker/mobile-view.css >> /usr/share/novnc/app/styles/base.css
COPY scripts/crunchyroll-worker.js /app/scripts/crunchyroll-worker.js
COPY scripts/youtube-family-worker.js /app/scripts/youtube-family-worker.js
ENV HOME=/data/home DISPLAY=:99 PORT=8080
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--", "/app/hosted-worker/entrypoint.sh"]
