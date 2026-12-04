'use strict';

const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const binary = '/opt/cr-chrome-comparison/opt/google/chrome/chrome';
const duration = 20 * 60 * 1000;

function createChromeComparison() {
  let browser;
  let timer;
  let status = 'idle';

  function stop() {
    if (browser) browser.kill('SIGTERM');
  }

  function start() {
    if (browser) return;
    const directory = mkdtempSync(join(tmpdir(), 'cr-chrome-comparison-'));
    const env = {
      PATH: process.env.PATH,
      DISPLAY: process.env.DISPLAY,
      DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
      HOME: directory,
      XDG_CONFIG_HOME: directory,
      XDG_CACHE_HOME: join(directory, 'cache')
    };
    const args = [
      '--user-data-dir=' + join(directory, 'profile'),
      '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--start-maximized', 'https://www.crunchyroll.com/'
    ];
    if (process.env.CHROME_NO_SANDBOX === '1') args.unshift('--no-sandbox');
    if (process.env.CHROME_SANDBOX_MODE === 'userns') args.unshift('--disable-setuid-sandbox');

    status = 'opening';
    browser = spawn(binary, args, { env, stdio: 'ignore' });
    browser.once('spawn', () => { status = 'open'; });
    browser.once('error', error => {
      status = 'failed';
      console.error('Comparison Chrome failed to start:', error.code || error.name);
    });
    browser.once('close', (code, signal) => {
      clearTimeout(timer);
      browser = null;
      status = code === 0 || signal === 'SIGTERM' ? 'idle' : 'failed';
      if (status === 'failed') console.error('Comparison Chrome exited:', code || signal);
      try { rmSync(directory, { recursive: true, force: true }); }
      catch (error) { console.error('Comparison Chrome cleanup:', error.code || error.name); }
    });
    timer = setTimeout(stop, duration);
    timer.unref();
  }

  return { start, stop, status: () => status };
}

module.exports = { createChromeComparison };
