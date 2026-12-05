'use strict';

const assert = require('node:assert/strict');
const { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const test = require('node:test');
const { browserStorage, clearBrowserCaches } = require('../hosted-worker/chrome-storage');

test('low storage warns without blocking work until the remaining space is critical', () => {
  const space = free => browserStorage('/data', () => ({ blocks: 433, bavail: free, bsize: 1024 ** 2 }));
  assert.deepEqual(space(40), { freeMiB: 40, totalMiB: 433, low: true, critical: false });
  assert.equal(space(5).critical, false);
  assert.equal(space(0).critical, true);
});

test('Chrome cache cleanup leaves account identities, cookies, and browsing sessions in place', () => {
  const volume = mkdtempSync(join(tmpdir(), 'chrome-storage-'));
  try {
    const first = join(volume, 'chrome');
    const second = join(volume, 'accounts', 'STK-0023', 'chrome');
    const cached = ['Crashpad/completed/old.dmp', 'optimization_guide_model_store/model',
      'Default/Service Worker/CacheStorage/asset', 'Default/Code Cache/compiled'];
    const kept = ['Local State', 'Default/Network/Cookies', 'Default/Preferences', 'Default/Local Storage/leveldb',
      'Default/Sessions/Session_1', 'Default/Service Worker/Database/registration'];
    for (const chrome of [first, second]) {
      for (const name of [...cached, ...kept]) {
        const file = join(chrome, name);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, 'fixture');
      }
    }
    const identity = join(volume, 'home', 'crunchyroll-worker-key');
    mkdirSync(dirname(identity));
    writeFileSync(identity, 'fixture');
    const linkedCache = join(second, 'Default', 'GPUCache');
    symlinkSync(join(first, 'Default', 'Network'), linkedCache);

    clearBrowserCaches(volume, { activeChrome: first });
    for (const name of cached) {
      assert.equal(existsSync(join(first, name)), true);
      assert.equal(existsSync(join(second, name)), false);
    }
    clearBrowserCaches(volume);
    for (const chrome of [first, second]) {
      for (const name of cached) assert.equal(existsSync(join(chrome, name)), false);
      for (const name of kept) assert.equal(existsSync(join(chrome, name)), true);
    }
    assert.equal(existsSync(identity), true);
    assert.equal(existsSync(linkedCache), true);
  } finally {
    rmSync(volume, { recursive: true, force: true });
  }
});
