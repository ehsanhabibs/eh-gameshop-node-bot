'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { recoveryGuard, recoveryEntryCandidates } = require('../scripts/crunchyroll-worker');

test('recovery guard persists across worker instances, clears only on verified account', () => {
  const root = mkdtempSync(join(tmpdir(), 'cr-recovery-'));
  try {
    const marker = join(root, 'hold');
    const first = recoveryGuard(marker);
    assert.equal(first.pending, false);
    first.enter();
    assert.equal(first.pending, true);
    assert.equal(readFileSync(marker, 'utf8'), 'recovery\n');
    const restarted = recoveryGuard(marker);
    assert.equal(restarted.pending, true);
    restarted.verified();
    assert.equal(restarted.pending, false);
    assert.equal(existsSync(marker), false);
    assert.equal(recoveryGuard(marker).pending, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('local recovery guard blocks repeat automatic profile selection until verification', () => {
  const guard = recoveryGuard(null);
  assert.equal(guard.pending, false);
  guard.enter(); guard.enter();
  assert.equal(guard.pending, true);
  guard.verified();
  assert.equal(guard.pending, false);
});

test('recovery allows one automatic login across restarts, but keeps PIN hold', () => {
  const root = mkdtempSync(join(tmpdir(), 'cr-recovery-login-'));
  try {
    const marker = join(root, 'hold');
    const first = recoveryGuard(marker); first.enter();
    assert.equal(first.allowLogin(), true);
    assert.equal(first.pending, true);
    const again = recoveryGuard(marker); again.enter();
    assert.equal(again.allowLogin(), false);
    assert.equal(again.allowLogin(true), true);
    assert.equal(again.pending, true);
    again.verified();
    assert.equal(recoveryGuard(marker).pending, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('one recovery profile attempt is persisted across restarts and login retries',()=>{
 const root=mkdtempSync(join(tmpdir(),'cr-recovery-profile-'));
 try{
  const marker=join(root,'hold');const first=recoveryGuard(marker);first.enter();
  assert.equal(first.allowProfile(),true);
  assert.equal(first.allowProfile(),false);
  assert.equal(first.allowLogin(),true);
  const next=recoveryGuard(marker);next.enter();
  assert.equal(next.allowProfile(),false);
  assert.equal(next.allowLogin(true),true);
  assert.equal(recoveryGuard(marker).allowProfile(),false);
  next.verified();
  const newCrash=recoveryGuard(marker);newCrash.enter();
  assert.equal(newCrash.allowProfile(),true);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('live profile entry candidates survive stale stock names and exclude deletion targets',()=>{
 const result=recoveryEntryCandidates({names:['Old stock name','Known free'],pinned:['PIN locked'],avoidProfiles:['Delete target']},['Current live name','Known free','Delete target','PIN locked','']);
 assert.deepEqual(result,[{name:'Old stock name',isPinned:false},{name:'Known free',isPinned:false},{name:'Current live name',isPinned:false},{name:'PIN locked',isPinned:true}]);
});
test('rejected saved PIN does not consume independent unlocked recovery attempt',()=>{
 const g=recoveryGuard(null);g.enter();
 assert.equal(g.allowProfile(),true);assert.equal(g.allowProfile(),false);
 assert.equal(g.allowUnlocked(),true);assert.equal(g.allowUnlocked(),false);
 g.verified();assert.equal(g.pending,false);
});
