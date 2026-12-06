'use strict';

const assert = require('node:assert/strict');
const { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const test = require('node:test');
const { browserStorage, clearBrowserCaches, redirectBrowserCaches, profileStorageUsage } = require('../hosted-worker/chrome-storage');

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

test('profile cache redirect preserves persistent sessions and external symlinks across a new container', () => {
  const root = mkdtempSync(join(tmpdir(), 'cr-profile-redirect-'));
  const temp = mkdtempSync(join(tmpdir(), 'cr-browser-cache-'));
  const next = mkdtempSync(join(tmpdir(), 'cr-browser-cache-'));
  try {
    const chrome = join(root, 'chrome');
    const profile = join(chrome, 'Default');
    const kept = ['Network/Cookies', 'Local Storage/leveldb', 'IndexedDB/db', 'Sessions/Session_1'];
    for (const name of kept) {
      const file = join(profile, name); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, 'fixture');
    }
    const oldCache = join(profile, 'Code Cache');
    mkdirSync(oldCache); writeFileSync(join(oldCache, 'old'), 'fixture');
    symlinkSync(join(profile, 'Network'), join(profile, 'GPUCache'));
    redirectBrowserCaches(chrome, temp);
    assert.ok(lstatSync(oldCache).isSymbolicLink());
    assert.ok(readlinkSync(oldCache).startsWith(temp));
    assert.equal(existsSync(join(oldCache, 'old')), false);
    assert.equal(readlinkSync(join(profile, 'GPUCache')), join(profile, 'Network'));
    rmSync(temp, { recursive: true, force: true });
    redirectBrowserCaches(chrome, next);
    assert.ok(readlinkSync(oldCache).startsWith(next));
    for (const name of kept) assert.ok(existsSync(join(profile, name)));
  } finally {
    for (const folder of [root, temp, next]) rmSync(folder, { recursive: true, force: true });
  }
});

test('storage inventory scans only profile sizes and skips symlinked accounts',async()=>{
 const root=mkdtempSync(join(tmpdir(),'cr-usage-'));
 try{
  mkdirSync(join(root,'chrome'));mkdirSync(join(root,'accounts','STK-0001','chrome'),{recursive:true});
  symlinkSync(join(root,'accounts','STK-0001'),join(root,'accounts','STK-0002'));
  const rows=await profileStorageUsage(root,(cmd,args,options,cb)=>{
   assert.equal(cmd,'du');assert.ok(args.includes('--'));assert.equal(options.timeout,4000);
   assert.equal(args.length,4);
   cb(null,'5\t'+join(root,'chrome')+'\n18\t'+join(root,'accounts','STK-0001','chrome')+'\n');
  });
  assert.deepEqual(rows,[{label:'STK-0001',miB:18},{label:'Base profile',miB:5}]);
 }finally{rmSync(root,{recursive:true,force:true});}
});
