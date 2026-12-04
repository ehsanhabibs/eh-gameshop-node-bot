'use strict';

const { spawn, spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { connect } = require('node:net');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const binary = '/opt/cr-chrome-comparison/opt/google/chrome/chrome';
const display = ':98';
const vncPort = 5902;
const comparisonWebPort = 6081;
const duration = 20 * 60 * 1000;

function isListening(port) {
  return new Promise(resolve => {
    const socket = connect({ host: '127.0.0.1', port });
    const finish = result => { socket.destroy(); resolve(result); };
    socket.setTimeout(200, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function createChromeComparison() {
  let active;
  let status = 'idle';

  function stopTrial(trial, outcome = 'idle') {
    if (active !== trial || trial.stopping) return;
    trial.stopping = true;
    clearTimeout(trial.timer);
    status = outcome;
    for (const process of [...trial.children].reverse()) process.kill('SIGTERM');
    cleanup(trial);
  }

  function cleanup(trial) {
    if (active !== trial || !trial.stopping || trial.children.size) return;
    active = null;
    try { rmSync(trial.directory, { recursive: true, force: true }); }
    catch (error) { console.error('Comparison Chrome cleanup:', error.code || error.name); }
  }

  function startProcess(trial, command, args, env) {
    const child = spawn(command, args, { env, stdio: 'ignore' });
    trial.children.add(child);
    child.once('error', error => console.error('Comparison desktop startup:', command, error.code));
    child.once('close', (code, signal) => {
      trial.children.delete(child);
      if (!trial.stopping) {
        if (code !== 0) console.error('Comparison desktop exited:', command, code ?? signal);
        stopTrial(trial, code === 0 ? 'idle' : 'failed');
      }
      cleanup(trial);
    });
    return child;
  }

  async function untilReady(trial, probe) {
    for (let i = 0; i < 35 && !trial.stopping; i++) {
      if (await probe()) return !trial.stopping;
      await wait(100);
    }
    return false;
  }

  async function launch(trial) {
    const env = {
      PATH: process.env.PATH,
      DISPLAY: display,
      DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
      HOME: trial.directory,
      XDG_CONFIG_HOME: trial.directory,
      XDG_CACHE_HOME: join(trial.directory, 'cache')
    };
    const version = spawnSync(binary, ['--version'], { env, encoding: 'utf8', timeout: 2000 });
    if (!/\b158\.0\.8127\.88\b/.test(version.stdout || '')) return false;

    startProcess(trial, 'Xvfb', [display, '-screen', '0', '1024x768x24', '-nolisten', 'tcp'], env);
    if (!await untilReady(trial, () => spawnSync('xdpyinfo', [], { env, stdio: 'ignore', timeout: 300 }).status === 0)) return false;
    startProcess(trial, 'openbox', [], env);
    startProcess(trial, 'x11vnc', ['-display', display, '-localhost', '-rfbport', String(vncPort), '-forever', '-shared', '-nopw'], env);
    if (!await untilReady(trial, () => isListening(vncPort))) return false;
    startProcess(trial, 'websockify', [`127.0.0.1:${comparisonWebPort}`, `127.0.0.1:${vncPort}`], env);
    if (!await untilReady(trial, () => isListening(comparisonWebPort))) return false;

    const args = [
      '--user-data-dir=' + join(trial.directory, 'profile'),
      '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--start-maximized', 'https://www.crunchyroll.com/', 'chrome://version'
    ];
    if (process.env.CHROME_NO_SANDBOX === '1') args.unshift('--no-sandbox');
    if (process.env.CHROME_SANDBOX_MODE === 'userns') args.unshift('--disable-setuid-sandbox');
    const browser = startProcess(trial, binary, args, env);
    const started = await new Promise(resolve => {
      browser.once('spawn', () => resolve(true));
      browser.once('error', () => resolve(false));
    });
    if (!started) return false;
    await wait(450);
    if (trial.stopping) return false;
    status = 'open';
    trial.timer = setTimeout(() => stopTrial(trial), duration);
    trial.timer.unref();
    return true;
  }

  function start() {
    if (active) return active.stopping ? Promise.resolve(false) : active.ready;
    const trial = { directory: mkdtempSync(join(tmpdir(), 'cr-chrome-comparison-')), children: new Set() };
    active = trial;
    status = 'opening';
    trial.ready = launch(trial).catch(error => {
      console.error('Comparison Chrome startup failed:', error.code || error.name);
      return false;
    }).then(ready => {
      if (!ready) stopTrial(trial, 'failed');
      return ready;
    });
    return trial.ready;
  }

  return { start, stop: () => { if (active) stopTrial(active); }, status: () => status };
}

module.exports = { createChromeComparison, comparisonWebPort };
