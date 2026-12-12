'use strict';
const { spawn, spawnSync } = require('node:child_process');
const { accessSync, constants, existsSync, lstatSync, mkdtempSync, readlinkSync, unlinkSync } = require('node:fs');
const { once } = require('node:events');
const { hostname, tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { startGateway } = require('./gateway');
const { resetChromeTabs } = require('./chrome-tabs');
const { browserStorage, clearBrowserCaches, redirectBrowserCaches } = require('./chrome-storage');

const chromeDebugPort = 9222;
const children = new Set();
let stopping = false;
let desktopStatus = 'STARTING';
let debugStartup = 'NOT_ANNOUNCED';
let chromeProcess;
let gateway;

function releaseStaleChromeLock(directory) {
  const lockPath = join(directory, 'SingletonLock');
  let lock;
  try { lock = readlinkSync(lockPath); }
  catch (error) { if (['ENOENT', 'EINVAL'].includes(error.code)) return; throw error; }
  const owner = lock.match(/^(.+)-(\d+)$/);
  if (!owner || Number(owner[2]) <= 0) return;
  if (owner[1] === hostname()) {
    try { process.kill(Number(owner[2]), 0); return; }
    catch (error) { if (error.code !== 'ESRCH') return; }
  }
  // Railway mounts this volume to only one deployment. These symlinks are process locks, not profile data.
  for (const file of ['SingletonSocket', 'SingletonCookie', 'SingletonLock']) {
    const candidate = join(directory, file);
    try { if (lstatSync(candidate).isSymbolicLink()) unlinkSync(candidate); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  console.log('Released a Chrome lock from a previous process');
}

function stop(code) {
  if (stopping) return;
  stopping = true;
  void (async () => {
    await Promise.race([gateway?.drainWorker(), wait(7000, undefined, { ref: false })]);
    if (chromeProcess && children.has(chromeProcess)) {
      const exited = once(chromeProcess, 'close');
      await requestChromeClose().catch(() => {});
      await Promise.race([exited, wait(6000, undefined, { ref: false })]);
    }
  })().catch(error => console.error('Desktop shutdown:', error.code || error.name)).finally(() => {
    for (const child of children) child.kill('SIGTERM');
    setTimeout(() => process.exit(code), 1500).unref();
  });
}

async function requestChromeClose() {
  const endpoint = '127.0.0.1:' + chromeDebugPort;
  const response = await fetch(`http://${endpoint}/json/version`, { signal: AbortSignal.timeout(750) });
  if (!response.ok) return;
  const { webSocketDebuggerUrl } = await response.json();
  if (!webSocketDebuggerUrl?.startsWith(`ws://${endpoint}/devtools/browser/`)) return;
  const socket = new WebSocket(webSocketDebuggerUrl);
  socket.addEventListener('open', () => socket.send(JSON.stringify({ id: 1, method: 'Browser.close' })), { once: true });
  const timeout = AbortSignal.timeout(1500);
  try { await once(socket, 'close', { signal: timeout }); }
  finally { if (socket.readyState < WebSocket.CLOSING) socket.close(); }
}

function start(command, args, optional = false) {
  const env = { ...process.env };
  delete env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;
  delete env.CRUNCHYROLL_PRIMARY_PROFILE_PIN;
  delete env.YOUTUBE_FAMILY_WORKER_TOKEN;
  delete env.YOUTUBE_FAMILY_LOGIN_VAULT;
  delete env.YOUTUBE_FAMILY_DEFAULT_PASSWORD;
  delete env.YOUTUBE_FAMILY_AUTO_LOGIN_PASSWORD;
  const child = spawn(command, args, { env, stdio: ['ignore', 'inherit', 'pipe'] });
  let detail;
  children.add(child);
  child.stderr.on('data', data => {
    process.stderr.write(data);
    if (command !== 'google-chrome-stable') return;
    const message = data.toString();
    if (/DevTools listening/i.test(message)) debugStartup = 'LISTENING';
    else if (/Cannot start http server for devtools|Address already in use/i.test(message)) debugStartup = 'BIND_FAILED';
    else if (/DevTools remote debugging requires/i.test(message)) debugStartup = 'PROFILE_PATH_REJECTED';
    if (/no usable sandbox|new namespace|setuid sandbox|suid sandbox|zygote_host_impl_linux/i.test(message)) { detail = 'SANDBOX'; return; }
    if (detail) return;
    if (/cannot open display|missing x server|platform failed to initialize/i.test(message)) detail = 'DISPLAY';
    else if (/crashpad_handler.*database is required/i.test(message)) detail = 'CRASHPAD_DATABASE';
    else if (/processsingleton|profile.*in use/i.test(message)) detail = 'PROFILE_LOCK';
    else if (/permission denied|failed to create.*directory/i.test(message)) detail = 'PERMISSION';
    else if (/error while loading shared libraries|not found/i.test(message)) detail = 'DEPENDENCY';
  });
  child.on('error', error => { console.error(command, error.code); detail = error.code; });
  child.on('close', (code, signal) => {
    children.delete(child);
    if (stopping) return;
    console.error(command, 'exited', code);
    if(optional){console.warn('LIVE_DESKTOP_OBSERVER_EXITED');return;}
    if (command === 'google-chrome-stable' && desktopStatus === 'DESKTOP_RUNNING') return stop(1);
    if (desktopStatus.includes('_FAILED')) return;
    desktopStatus = `${command.toUpperCase().replaceAll('-', '_')}_FAILED_${detail || signal || code}`;
  });
  return child;
}

async function main() {
  if (!process.env.CRUNCHYROLL_STOCK_ID) throw Error('Missing CRUNCHYROLL_STOCK_ID');
  const chromeDir = process.env.CRUNCHYROLL_CHROME_DIR;
  gateway = startGateway({ chromeDir, chromeDebugPort, health: () => !stopping, storage: () => browserStorage('/data'),
    reclaimStorage: () => clearBrowserCaches('/data', { activeChrome: chromeDir }),
    desktop: () => desktopStatus, restartDesktop: () => stop(1) });
  try {
    for (const dir of [chromeDir, process.env.HOME, process.env.XDG_CONFIG_HOME]) {
      accessSync(dir, constants.R_OK | constants.W_OK | constants.X_OK);
    }
    releaseStaleChromeLock(chromeDir);
  } catch (error) {
    console.error('Chrome profile storage unavailable', error.code);
    desktopStatus = 'PROFILE_STORAGE_FAILED';
    return;
  }
  const busSocket = join(mkdtempSync(join(tmpdir(), 'cr-desktop-bus-')), 'session');
  const busAddress = 'unix:path=' + busSocket;
  start('dbus-daemon', ['--session', '--nofork', '--nopidfile', '--address=' + busAddress]);
  for (let i = 0; i < 40 && !existsSync(busSocket) && !stopping; i++) await wait(100);
  if (stopping) return;
  if (!existsSync(busSocket)) { desktopStatus = 'DESKTOP_BUS_FAILED'; return; }
  process.env.DBUS_SESSION_BUS_ADDRESS = busAddress;
  start('Xvfb', [':99', '-screen', '0', '1024x768x24', '-nolisten', 'tcp']);
  const displayReady = () => spawnSync('xdpyinfo', [], { stdio: 'ignore', timeout: 500 }).status === 0;
  let displayStarted = false;
  for (let i = 0; i < 40; i++) {
    if (stopping) return;
    if (displayReady()) { displayStarted = true; break; }
    await wait(150);
  }
  if (!displayStarted) { desktopStatus = 'DISPLAY_FAILED'; return; }
  start('openbox', []);
  start('x11vnc', ['-display', ':99', '-localhost', '-rfbport', '5901', '-forever', '-shared', '-nopw']);
  start('websockify', ['--web', '/usr/share/novnc', '127.0.0.1:6080', '127.0.0.1:5901']);
  // Separate server-enforced read-only display: no keyboard, pointer or clipboard input.
  start('x11vnc', ['-display', ':99', '-localhost', '-rfbport', '5902', '-forever', '-shared', '-nopw', '-viewonly', '-nosel', '-noremote'], true);
  start('websockify', ['127.0.0.1:6081', '127.0.0.1:5902'], true);
  process.env.XDG_CACHE_HOME = mkdtempSync(join(tmpdir(), 'cr-browser-cache-'));
  try { redirectBrowserCaches(chromeDir, process.env.XDG_CACHE_HOME); }
  catch (error) { console.warn('CHROME_TEMP_CACHE_FAILED', error.code || error.name); }
  const chromeArgs = [
    '--user-data-dir=' + chromeDir, '--disk-cache-dir=' + join(process.env.XDG_CACHE_HOME, 'http'), '--disk-cache-size=16777216',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + chromeDebugPort,
    '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-component-update', '--disable-background-networking', '--disable-sync', '--renderer-process-limit=3',
    '--start-maximized', '--force-device-scale-factor=0.9', '--hide-crash-restore-bubble'
  ];
  // A fresh tab, not the previous collection of potentially crashed tabs.
  // The persistent Chrome profile still holds account cookies and login sessions.
  chromeArgs.push('about:blank');
  if (process.env.CHROME_NO_SANDBOX === '1') chromeArgs.unshift('--no-sandbox');
  if (process.env.CHROME_SANDBOX_MODE === 'userns') chromeArgs.unshift('--disable-setuid-sandbox');
  chromeProcess = start('google-chrome-stable', chromeArgs);
  let probe = 'NO_RESPONSE';
  for (let i = 0; i < 60 && !stopping && desktopStatus === 'STARTING'; i++) {
    try {
      const url = `http://127.0.0.1:${chromeDebugPort}/json/version`;
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      probe = 'HTTP_' + response.status;
      const version = response.ok && await response.json();
      if (version?.webSocketDebuggerUrl && version.Browser) {
        if (/^[A-Za-z0-9./ -]{1,100}$/.test(version.Browser)) console.log('CHROME_RUNTIME_VERSION', version.Browser);
        try {
          const tabs = await resetChromeTabs(chromeDebugPort);
          console.log('CHROME_TAB_RESET', 'closed=' + tabs.closed, 'remaining=' + tabs.remaining);
        } catch (error) {
          console.warn('CHROME_TAB_RESET_FAILED', /^[A-Z_]+$/.test(error.message || '') ? error.message : 'CDP_ERROR');
        }
        desktopStatus = 'DESKTOP_RUNNING';
        return;
      }
    } catch (error) {
      const reason = error.cause?.code || error.code || error.name;
      if (/^[A-Z0-9_]{1,32}$/i.test(reason)) probe = reason.toUpperCase();
    }
    await wait(500);
  }
  if (desktopStatus === 'STARTING') desktopStatus = 'CHROME_DEBUG_CONNECTION_FAILED_' + debugStartup + '_' + probe;
}

process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));
main().catch(error => { console.error(error.message); stop(1); });
