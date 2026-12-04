'use strict';
const { spawn, spawnSync } = require('node:child_process');
const { accessSync, constants } = require('node:fs');
const { setTimeout: wait } = require('node:timers/promises');
const { startGateway } = require('./gateway');

const chromeDebugPort = 9222;
const children = new Set();
let stopping = false;
let desktopStatus = 'STARTING';
let debugStartup = 'NOT_ANNOUNCED';

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => process.exit(code), 2500).unref();
}

function start(command, args) {
  const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'pipe'] });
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
    if (command === 'google-chrome-stable' && desktopStatus === 'DESKTOP_RUNNING') return stop(1);
    if (desktopStatus.includes('_FAILED')) return;
    desktopStatus = `${command.toUpperCase().replaceAll('-', '_')}_FAILED_${detail || signal || code}`;
  });
  return child;
}

async function main() {
  if (!process.env.CRUNCHYROLL_STOCK_ID) throw Error('Missing CRUNCHYROLL_STOCK_ID');
  const chromeDir = process.env.CRUNCHYROLL_CHROME_DIR;
  startGateway({ chromeDir, chromeDebugPort, health: () => !stopping, desktop: () => desktopStatus });
  try {
    for (const dir of [chromeDir, process.env.HOME, process.env.XDG_CONFIG_HOME]) {
      accessSync(dir, constants.R_OK | constants.W_OK | constants.X_OK);
    }
  } catch (error) {
    console.error('Chrome profile storage unavailable', error.code);
    desktopStatus = 'PROFILE_STORAGE_FAILED';
    return;
  }
  start('Xvfb', [':99', '-screen', '0', '1024x768x24', '-nolisten', 'tcp']);
  const displayReady = () => spawnSync('xdpyinfo', [], { stdio: 'ignore', timeout: 500 }).status === 0;
  let displayStarted = false;
  for (let i = 0; i < 40; i++) {
    if (displayReady()) { displayStarted = true; break; }
    await wait(150);
  }
  if (!displayStarted) { desktopStatus = 'DISPLAY_FAILED'; return; }
  start('openbox', []);
  start('x11vnc', ['-display', ':99', '-localhost', '-rfbport', '5901', '-forever', '-shared', '-nopw']);
  start('websockify', ['--web', '/usr/share/novnc', '127.0.0.1:6080', '127.0.0.1:5901']);
  const chromeArgs = [
    '--user-data-dir=' + chromeDir, '--disk-cache-size=33554432',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + chromeDebugPort,
    '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check',
    '--start-maximized', 'https://www.crunchyroll.com/'
  ];
  if (process.env.CHROME_NO_SANDBOX === '1') chromeArgs.unshift('--no-sandbox');
  if (process.env.CHROME_SANDBOX_MODE === 'userns') chromeArgs.unshift('--disable-setuid-sandbox');
  start('google-chrome-stable', chromeArgs);
  let probe = 'NO_RESPONSE';
  for (let i = 0; i < 60 && desktopStatus === 'STARTING'; i++) {
    try {
      const url = `http://127.0.0.1:${chromeDebugPort}/json/version`;
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      probe = 'HTTP_' + response.status;
      const version = response.ok && await response.json();
      if (version?.webSocketDebuggerUrl && version.Browser) {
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
