'use strict';

const { spawn, spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { connect } = require('node:net');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const binary = '/opt/cr-chrome-comparison/opt/google/chrome/chrome';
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
  let failure = '';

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

  function fail(trial, code) {
    if (trial.stopping) return;
    failure = code;
    stopTrial(trial, 'failed');
  }

  function startProcess(trial, command, args, env, phase, displayFd = false) {
    const child = spawn(command, args, { env, stdio: displayFd ? ['ignore', 'ignore', 'ignore', 'pipe'] : 'ignore' });
    trial.children.add(child);
    child.once('error', error => {
      console.error('Comparison desktop startup:', phase, error.code);
      fail(trial, phase + '_' + (error.code === 'ENOENT' ? 'MISSING' : 'START_FAILED'));
    });
    child.once('close', (code, signal) => {
      trial.children.delete(child);
      if (!trial.stopping) {
        if (phase === 'CHROME' && code === 0) stopTrial(trial);
        else {
          console.error('Comparison desktop exited:', phase, code ?? signal);
          fail(trial, phase + '_EXITED');
        }
      }
      cleanup(trial);
    });
    return child;
  }

  async function untilReady(trial, probe) {
    for (let i = 0; i < 80 && !trial.stopping; i++) {
      if (await probe()) return !trial.stopping;
      await wait(100);
    }
    return false;
  }

  async function displayNumber(trial, server) {
    return new Promise(resolve => {
      const done = value => { clearTimeout(timer); resolve(value); };
      const timer = setTimeout(() => done(''), 10000);
      server.once('error', () => done(''));
      server.once('close', () => done(''));
      let output = '';
      server.stdio[3].on('data', chunk => {
        output += chunk;
        const match = output.match(/^(\d{1,4})\n/);
        if (match) done(trial.stopping ? '' : ':' + match[1]);
      });
    });
  }

  async function launch(trial) {
    const env = {
      PATH: process.env.PATH,
      DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
      HOME: trial.directory,
      XDG_CONFIG_HOME: trial.directory,
      XDG_CACHE_HOME: join(trial.directory, 'cache')
    };
    const version = spawnSync(binary, ['--version'], { env, encoding: 'utf8', timeout: 5000 });
    if (version.error || !/\b158\.0\.8127\.88\b/.test(version.stdout || '')) {
      fail(trial, version.error?.code === 'ENOENT' ? 'CHROME_PACKAGE_MISSING' : 'CHROME_VERSION_CHECK_FAILED');
      return false;
    }

    const xserver = startProcess(trial, 'Xvfb', ['-displayfd', '3', '-screen', '0', '1024x768x24', '-nolisten', 'tcp'], env, 'DISPLAY', true);
    const display = await displayNumber(trial, xserver);
    if (!display || trial.stopping) { fail(trial, 'DISPLAY_START_TIMEOUT'); return false; }
    env.DISPLAY = display;
    startProcess(trial, 'openbox', [], env, 'WINDOW_MANAGER');
    startProcess(trial, 'x11vnc', ['-display', display, '-localhost', '-listen', '127.0.0.1', '-rfbport', String(vncPort), '-forever', '-shared', '-nopw'], env, 'VNC');
    if (!await untilReady(trial, () => isListening(vncPort))) { fail(trial, 'VNC_START_TIMEOUT'); return false; }
    startProcess(trial, 'websockify', [`127.0.0.1:${comparisonWebPort}`, `127.0.0.1:${vncPort}`], env, 'VIEWER');
    if (!await untilReady(trial, () => isListening(comparisonWebPort))) { fail(trial, 'VIEWER_START_TIMEOUT'); return false; }

    const args = [
      '--user-data-dir=' + join(trial.directory, 'profile'),
      '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--start-maximized', 'https://www.crunchyroll.com/', 'chrome://version'
    ];
    if (process.env.CHROME_NO_SANDBOX === '1') args.unshift('--no-sandbox');
    if (process.env.CHROME_SANDBOX_MODE === 'userns') args.unshift('--disable-setuid-sandbox');
    const browser = startProcess(trial, binary, args, env, 'CHROME');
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
    failure = '';
    trial.ready = launch(trial).catch(error => {
      console.error('Comparison Chrome startup failed:', error.code || error.name);
      return false;
    }).then(ready => {
      if (!ready) fail(trial, 'COMPARISON_START_FAILED');
      return ready;
    });
    return trial.ready;
  }

  return { start, stop: () => { if (active) stopTrial(active); }, status: () => status, failure: () => failure };
}

module.exports = { createChromeComparison, comparisonWebPort };
