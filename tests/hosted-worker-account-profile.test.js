'use strict';

const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { resolveAccountDirectory, workerIdentity, savedAccounts, accountInventory, labelUnknownProfiles } = require('../hosted-worker/account-profile');

function workerKey(stockId, email) {
  return 'cr1.' + Buffer.from(stockId + ':' + email).toString('base64url') + '.' + 'a'.repeat(43);
}

function saveProfile(root, stockId, email) {
  const directory = stockId === 'STK-0005' ? root : join(root, 'accounts', stockId);
  mkdirSync(join(directory, 'home'), { recursive: true });
  mkdirSync(join(directory, 'chrome'), { recursive: true });
  writeFileSync(join(directory, 'home', 'crunchyroll-worker-key'), workerKey(stockId, email));
  return directory;
}

test('a new stock ID reuses the saved Chrome profile for the same Crunchyroll email', () => {
  const root = mkdtempSync(join(tmpdir(), 'cr-profile-'));
  try {
    const previous = saveProfile(root, 'STK-0005', 'same@example.test');
    assert.equal(resolveAccountDirectory(root, 'STK-0088', workerKey('STK-0088', 'same@example.test')), previous);
    assert.equal(resolveAccountDirectory(root, 'STK-0088', workerKey('STK-0088', 'different@example.test')),
      join(root, 'accounts', 'STK-0088'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a later restart finds the profile using the newly saved stock key', () => {
  const root = mkdtempSync(join(tmpdir(), 'cr-profile-'));
  try {
    const previous = saveProfile(root, 'STK-0005', 'same@example.test');
    writeFileSync(join(previous, 'home', 'crunchyroll-worker-key'), workerKey('STK-0088', 'same@example.test'));
    assert.equal(resolveAccountDirectory(root, 'STK-0088'), previous);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('worker key identity parsing only accepts a valid stock ID and email', () => {
  assert.deepEqual(workerIdentity(workerKey('STK-0005', 'same@example.test')),
    { stockId: 'STK-0005', email: 'same@example.test' });
  assert.equal(workerIdentity('invalid'), null);
});

test('inventory deduplicates saved accounts and labels only matching verified records', () => {
 const root = mkdtempSync(join(tmpdir(), 'cr-inventory-'));
 try {
  const a = saveProfile(root, 'STK-0005', 'same@example.test');
  saveProfile(root, 'STK-0088', 'same@example.test');
  const b = saveProfile(root, 'STK-0089', 'other@example.test');
  const now = Date.now();
  writeFileSync(join(a,'home','crunchyroll-last-verified'),JSON.stringify({email:'same@example.test',at:now}));
  writeFileSync(join(b,'home','crunchyroll-last-verified'),JSON.stringify({email:'wrong@example.test',at:now}));
  assert.deepEqual(savedAccounts(root),[
   {stockId:'STK-0089',email:'other@example.test',verifiedAt:0},
   {stockId:'STK-0005',email:'same@example.test',verifiedAt:now}
  ]);
 } finally { rmSync(root,{recursive:true,force:true}); }
});

test('inventory includes legacy unkeyed profile directories and scoped active association',()=>{
 const root=mkdtempSync(join(tmpdir(),'cr-inventory-legacy-'));
 try {
  saveProfile(root,'STK-0005','known@example.test');
  const active=join(root,'accounts','STK-0001','chrome');
  mkdirSync(active,{recursive:true});
  mkdirSync(join(root,'accounts','STK-0002','chrome'),{recursive:true});
  const inventory=accountInventory(root,{activeChrome:active,activeKey:workerKey('STK-0001','active@example.test')});
  assert.equal(inventory.profileCount,3);
  assert.equal(inventory.accounts.length,2);
  assert.equal(inventory.accounts[0].identitySource,'active-key');
  assert.equal(inventory.accounts[0].verifiedNow,false);
  assert.deepEqual(inventory.unidentified,[{label:'STK-0002',current:false}]);
  const verified=accountInventory(root,{activeChrome:active,activeKey:workerKey('STK-0001','active@example.test'),activeVerified:true});
  assert.equal(verified.accounts[0].verifiedNow,true);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('unkeyed profiles show only exact current stock email association, not verified login',()=>{
 const inventory={unidentified:[{label:'STK-0002',current:false},{label:'Base profile',current:false},{label:'STK-0003',current:false}]};
 assert.deepEqual(labelUnknownProfiles(inventory,[{stockId:'STK-0002',email:'two@example.test'},{stockId:'STK-0005',email:'base@example.test'},{stockId:'STK-0003',email:'invalid'}]),[
 {label:'STK-0002',current:false,stockId:'STK-0002',email:'two@example.test'},
 {label:'Base profile',current:false,stockId:'STK-0005',email:'base@example.test'},
 {label:'STK-0003',current:false,stockId:'STK-0003',email:null}
 ]);
});
