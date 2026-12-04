'use strict';

const { lstatSync, readdirSync, rmSync, statfsSync } = require('node:fs');
const { join } = require('node:path');

const caches = ['Cache', 'Code Cache', 'GPUCache', 'ShaderCache', 'GrShaderCache', 'DawnGraphiteCache', 'DawnWebGPUCache'];
const MiB = 1024 * 1024;

function directoryExists(path) {
  try { return lstatSync(path).isDirectory(); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function clearBrowserCaches(volume) {
  const accounts = join(volume, 'accounts');
  const roots = [volume];
  if (directoryExists(accounts)) {
    for (const entry of readdirSync(accounts, { withFileTypes: true })) {
      if (entry.isDirectory() && /^STK-\d{4}$/.test(entry.name)) roots.push(join(accounts, entry.name));
    }
  }
  for (const root of roots) {
    const chrome = join(root, 'chrome');
    const home = join(root, 'home');
    const oldCache = join(home, '.cache', 'google-chrome');
    if (directoryExists(home) && directoryExists(join(home, '.cache')) && directoryExists(oldCache)) {
      rmSync(oldCache, { recursive: true, force: true });
    }
    if (!directoryExists(chrome)) continue;
    const profiles = readdirSync(chrome, { withFileTypes: true }).filter(entry => entry.isDirectory() &&
      /^(?:Default|Profile \d+|Guest Profile|System Profile)$/.test(entry.name));
    for (const profile of [chrome, ...profiles.map(entry => join(chrome, entry.name))]) {
      for (const name of caches) {
        const cache = join(profile, name);
        if (directoryExists(cache)) rmSync(cache, { recursive: true, force: true });
      }
    }
  }
}

function browserStorage(volume) {
  try {
    const { blocks, bavail, bsize } = statfsSync(volume);
    const total = blocks * bsize;
    const free = bavail * bsize;
    return { freeMiB: Math.floor(free / MiB), totalMiB: Math.floor(total / MiB),
      low: total > 0 && free < Math.min(2 * 1024 * MiB, total / 10) };
  } catch { return null; }
}

module.exports = { browserStorage, clearBrowserCaches };
