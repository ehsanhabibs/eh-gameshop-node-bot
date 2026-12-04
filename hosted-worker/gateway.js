'use strict';

const http = require('node:http');
const fs = require('node:fs');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createProxyServer } = require('http-proxy');

const botUrl = 'https://eh-gameshop-node-bot-production.up.railway.app';
const cookieName = '__Host-crdesktop';
const cookieLifetime = 12 * 60 * 60;
const desktopPath = '/vnc.html?autoconnect=1&resize=scale&path=websockify';
const styles = '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font:16px system-ui;max-width:34rem;margin:2rem auto;padding:0 1rem}input,button,a{font:inherit}input{width:95%;padding:.5rem}button{padding:.55rem;margin:.5rem 0}code{word-break:break-word}</style>';

function html(res, status, content) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html lang="bn"><head><title>Crunchyroll runner</title>' + styles + '</head><body>' + content + '</body></html>');
}

function redirect(res, location = '/') {
  res.writeHead(303, { Location: location });
  res.end();
}

async function keyWorks(key, stockId, fetcher = fetch) {
  const parts = key.match(/^cr1\.([\w-]{1,420})\.([\w-]{43})$/);
  if (!parts || Buffer.from(parts[1], 'base64url').toString().split(':')[0] !== stockId) return false;
  // An empty email can never select a job. This request checks the bot's scoped-key authorization.
  const response = await fetcher(botUrl + '/api/cr-worker/claim', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: '' })
  });
  return response.ok && (await response.json()).job === null;
}

async function body(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 2048) throw new Error('Request too large');
  }
  return new URLSearchParams(data);
}

function startGateway({ chromeDir, chromeDebugPort, health, desktop = () => 'DESKTOP_RUNNING', port = Number(process.env.PORT || 8080) }) {
  const stockId = process.env.CRUNCHYROLL_STOCK_ID;
  const keyFile = process.env.HOME + '/crunchyroll-worker-key';
  const sessions = new Map();
  const proxy = createProxyServer({ target: 'http://127.0.0.1:6080', ws: true });
  proxy.on('error', (_error, _req, out) => {
    if (typeof out.writeHead === 'function') {
      if (!out.headersSent) out.writeHead(502);
      out.end('Desktop is starting.');
    } else out.destroy();
  });
  let worker;
  let status = 'STOPPED';
  let restart;
  let pendingLogin = 0;

  function readSession(req) {
    const cookie = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + cookieName + '=([a-f0-9]{64})'))?.[1];
    const session = cookie && sessions.get(cookie);
    if (!session || session.expires <= Date.now()) return null;
    return session;
  }

  function launch(key) {
    if (worker) return;
    clearTimeout(restart);
    if (desktop() === 'STARTING') {
      status = 'CONNECTING_TO_CHROME';
      restart = setTimeout(() => launch(key), 1000);
      return;
    }
    if (desktop() !== 'DESKTOP_RUNNING') { status = 'CHROME_DESKTOP_UNAVAILABLE'; return; }
    status = 'CONNECTING_TO_CHROME';
    worker = spawn(process.execPath, ['/app/scripts/crunchyroll-worker.js'], {
      env: { ...process.env, CRUNCHYROLL_WORKER_TOKEN: key, CRUNCHYROLL_CHROME_DIR: chromeDir,
        CRUNCHYROLL_CHROME_DEBUG_PORT: String(chromeDebugPort), CRUNCHYROLL_BOT_URL: botUrl },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const output = value => {
      const lines = value.toString().split('\n');
      for (const line of lines) {
        if (line === 'BROWSER_WORKER_READY' || line === 'WAITING_FOR_CRUNCHYROLL_PROFILE') status = line;
        else if (/^WORKER_STOPPED [A-Z0-9_]+$/.test(line)) status = line;
        else if (/^crrep-[a-f0-9-]+ review(?: [A-Z0-9_]+)?$/.test(line)) status = 'CHROME_PROFILE_REVIEW';
        if (/^(BROWSER_WORKER_READY|WAITING_FOR_CRUNCHYROLL_PROFILE|WORKER_STOPPED|PROGRESS_DELIVERY_FAILED|crrep-|RESULT_NOT_DELIVERED)/.test(line)) console.log(line);
      }
    };
    worker.stdout.on('data', output);
    worker.stderr.on('data', output);
    worker.once('error', () => { status = 'WORKER_START_FAILED'; });
    worker.once('close', () => {
      worker = null;
      if (/^WORKER_STOPPED WORKER_HTTP_5\d\d$/.test(status)) restart = setTimeout(() => launch(key), 30000);
      else if (['BROWSER_WORKER_READY', 'CONNECTING_TO_CHROME', 'WAITING_FOR_CRUNCHYROLL_PROFILE'].includes(status)) status = 'WORKER_STOPPED';
    });
  }

  function login(res, status = 200, message = '') {
    html(res, status, '<h1>Chrome runner</h1><p>Telegram-এর প্রাইভেট বট চ্যাটে <code>/crlink</code> দিয়ে পাওয়া অ্যাকাউন্টের key এখানে দাও।</p>' +
      (message ? '<p>' + message + '</p>' : '') +
      '<form method="post" action="/login"><label>Worker key<input name="key" type="password" autocomplete="off" required maxlength="512"></label><p><button>ডেস্কটপ খোলার অনুমতি দাও</button></p></form>');
  }

  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    // Chrome must send its origin on same-site form submissions. Keep referrers off other sites.
    res.setHeader('Referrer-Policy', 'same-origin');
    void (async () => {
      const route = new URL(req.url, 'http://localhost').pathname;
      if (route === '/health' && req.method === 'GET') {
        res.writeHead(health() ? 200 : 503);
        return res.end(health() ? 'ok' : 'stopping');
      }
      if (route === '/ready' && req.method === 'GET') {
        const state = desktop();
        res.writeHead(state === 'DESKTOP_RUNNING' ? 200 : 503);
        return res.end(state);
      }
      if (req.method === 'POST' && req.headers.origin && req.headers.origin !== 'https://' + req.headers.host) {
        return html(res, 403, '<h1>Chrome runner</h1><p>এই পেজ থেকে ফর্ম জমা দেওয়া যায়নি। ড্যাশবোর্ড আবার খুলে চেষ্টা করো।</p><a href="/">ড্যাশবোর্ড খোলো</a>');
      }
      if (route === '/login' && req.method === 'POST') {
        if (pendingLogin >= 4) return login(res, 429, 'একটু পরে আবার চেষ্টা করো।');
        pendingLogin++;
        try {
          const key = ((await body(req)).get('key') || '').trim();
          if (!await keyWorks(key, stockId)) return login(res, 401, 'এই Stock-এর Worker key মেলেনি।');
          const id = randomBytes(32).toString('hex');
          for (const [existing, entry] of sessions) if (entry.expires <= Date.now()) sessions.delete(existing);
          sessions.set(id, { key, expires: Date.now() + cookieLifetime * 1000 });
          res.setHeader('Set-Cookie', `${cookieName}=${id}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${cookieLifetime}`);
          return redirect(res);
        } finally { pendingLogin--; }
      }

      const session = readSession(req);
      if (!session) {
        if (route === '/') return login(res);
        res.writeHead(401);
        return res.end('Open the dashboard and sign in.');
      }
      if (route === '/start' && req.method === 'POST') {
        if (desktop() !== 'DESKTOP_RUNNING') return redirect(res);
        if (!await keyWorks(session.key, stockId)) return login(res, 401, 'এই Stock-এর নতুন key দিয়ে আবার ঢোকো।');
        const temp = keyFile + '.tmp';
        fs.writeFileSync(temp, session.key, { mode: 0o600 });
        fs.renameSync(temp, keyFile);
        launch(session.key);
        return redirect(res);
      }
      if (route === '/' && req.method === 'GET') {
        return html(res, 200, '<h1>Chrome runner</h1><p>স্ট্যাটাস <code>' + status + '</code></p>' +
          (status === 'WAITING_FOR_CRUNCHYROLL_PROFILE' ? '<p>Chrome ডেস্কটপে Crunchyroll-এর একটি প্রোফাইলে ঢোকো। PIN চাইলে সেখানে দাও। ঢোকার পর runner নিজেই কাজ নেবে।</p>' : '') +
          '<p>Stock <code>' + stockId + '</code></p>' +
          '<p>ডেস্কটপ <code>' + desktop() + '</code></p>' +
          '<p><a href="' + desktopPath.replaceAll('&', '&amp;') + '" target="_blank" rel="noopener">Chrome ডেস্কটপ খোলো</a></p>' +
          '<p>Crunchyroll-এ লগইন করে একটি প্রোফাইলে ঢোকো। তারপর এখানে <b>Start runner</b> চাপো। Runner প্রস্তুত দেখালে ফোনের এই ট্যাবগুলো বন্ধ করতে পারো।</p>' +
          '<form method="post" action="/start"><button>Start runner</button></form><p><a href="/">স্ট্যাটাস রিফ্রেশ করো</a></p>');
      }
      if (req.method !== 'GET' || !/^\/(?:vnc\.html$|app\/|core\/|vendor\/|utils\/)/.test(route)) {
        res.writeHead(404);
        return res.end();
      }
      delete req.headers.cookie;
      proxy.web(req, res);
    })().catch(() => {
      if (!res.headersSent) html(res, 503, '<h1>Chrome runner</h1><p>সার্ভার সাড়া দেয়নি। একটু পরে আবার চেষ্টা করো।</p><a href="/">ফিরে যাও</a>');
      else res.end();
    });
  });

  server.on('upgrade', (req, socket, head) => {
    if (req.url?.split('?')[0] !== '/websockify' || !readSession(req) ||
      req.headers.origin !== 'https://' + req.headers.host) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    delete req.headers.cookie;
    proxy.ws(req, socket, head);
  });

  server.listen(port, '0.0.0.0', () => {
    console.log('Protected Chrome dashboard is listening');
    try {
      const savedKey = fs.readFileSync(keyFile, 'utf8').trim();
      void keyWorks(savedKey, stockId).then(valid => {
        if (valid) launch(savedKey);
      }).catch(() => { if (!worker) status = 'WORKER_KEY_CHECK_FAILED'; });
    } catch (error) { if (error.code !== 'ENOENT') status = 'WORKER_KEY_CHECK_FAILED'; }
  });
  server.on('close', () => { clearTimeout(restart); worker?.kill('SIGTERM'); proxy.close(); });
  return server;
}

module.exports = { startGateway, keyWorks };
