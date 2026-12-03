'use strict';
const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { setTimeout: wait } = require('node:timers/promises');
const { startGateway } = require('./gateway');

const children = new Set();
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => process.exit(code), 2500).unref();
}

function start(command, args) {
  const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit'] });
  children.add(child);
  child.on('error', error => { console.error(command, error.code); stop(1); });
  child.on('exit', code => {
    children.delete(child);
    if (stopping) return;
    console.error(command, 'exited', code);
    stop(1);
  });
  return child;
}

async function main() {
  if (!process.env.CRUNCHYROLL_STOCK_ID) throw Error('Missing CRUNCHYROLL_STOCK_ID');
  const chromeDir = '/data/chrome';
  start('Xvfb', [':99', '-screen', '0', '1024x768x24', '-nolisten', 'tcp']);
  for (let i = 0; i < 80 && !existsSync('/tmp/.X11-unix/X99'); i++) await wait(100);
  if (!existsSync('/tmp/.X11-unix/X99')) throw Error('Display did not start');
  start('openbox', []);
  start('x11vnc', ['-display', ':99', '-localhost', '-rfbport', '5901', '-forever', '-shared', '-nopw']);
  start('websockify', ['--web', '/usr/share/novnc', '127.0.0.1:6080', '127.0.0.1:5901']);
  const chromeArgs = [
    '--user-data-dir=' + chromeDir, '--disk-cache-size=33554432',
    '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check',
    '--start-maximized', 'https://www.crunchyroll.com/'
  ];
  if (process.env.CHROME_NO_SANDBOX === '1') chromeArgs.unshift('--no-sandbox');
  start('google-chrome-stable', chromeArgs);
  startGateway({ chromeDir, health: () => !stopping });
}

process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));
main().catch(error => { console.error(error.message); stop(1); });
