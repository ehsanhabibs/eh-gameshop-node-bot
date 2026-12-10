'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {resetRequestedProfiles}=require('../hosted-worker/chrome-storage');
const {accountInventory}=require('../hosted-worker/account-profile');
const key='cr1.'+Buffer.from('STK-0008:sample@example.test').toString('base64url')+'.'+'a'.repeat(43);
test('full reset clears browser identity, verification, bindings and selected manager without destroying queue or dashboard authorization',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'runner-full-reset-'));
 const put=(name,value='fixture')=>{const p=path.join(root,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,value);};
 try{
  const prefix='accounts/STK-0008/';
  for(const base of ['',prefix]){
   put(base+'chrome/Default/Network/Cookies');
   put(base+'chrome/Default/History');
   put(base+'home/crunchyroll-worker-key',key);
   put(base+'home/crunchyroll-last-verified',JSON.stringify({email:'sample@example.test',at:Date.now()}));
   put(base+'home/crunchyroll-selected','1');
   put(base+'home/crunchyroll-chrome-recovery','recovery');
   put(base+'home/unrelated-data');
  }
  const remove=['selection','selection.tmp','exclusive-service-mode','youtube-family-selected-manager','youtube-family-active-manager','youtube-family-chrome','youtube-family-chrome-0123456789abcdef01234567','youtube-family-last-verified','youtube-family-manual-until','youtube-family-overview-url','youtube-family-active-manager.tmp'];
  for(const n of remove)put('runner/'+n);
  put('runner/dashboard-sessions/admins/example');
  put('runner/pending-job-test');
  put('runner/browser-reset-requested','RESET_BROWSER_PROFILES_V1\n');
  assert.equal(resetRequestedProfiles(root),true);
  for(const base of ['',prefix]){
   for(const n of ['chrome','home/crunchyroll-worker-key','home/crunchyroll-last-verified','home/crunchyroll-selected','home/crunchyroll-chrome-recovery'])assert.equal(fs.existsSync(path.join(root,base+n)),false,n);
   assert.ok(fs.existsSync(path.join(root,base+'home/unrelated-data')));
  }
  for(const n of remove)assert.equal(fs.existsSync(path.join(root,'runner',n)),false,n);
  for(const n of ['dashboard-sessions/admins/example','pending-job-test','browser-reset-clean-slate','browser-reset-hold'])assert.ok(fs.existsSync(path.join(root,'runner',n)),n);
  // Startup may create an empty browser directory; an admin access token is not login evidence.
  fs.mkdirSync(path.join(root,prefix+'chrome'),{recursive:true});
  const inventory=accountInventory(root,{activeChrome:path.join(root,prefix+'chrome'),activeKey:key,verifiedOnly:true});
  assert.equal(inventory.profileCount,0);assert.deepEqual(inventory.accounts,[]);
  put(prefix+'home/crunchyroll-worker-key',key);
  put(prefix+'home/crunchyroll-last-verified',JSON.stringify({email:'sample@example.test',at:Date.now()}));
  assert.equal(accountInventory(root,{verifiedOnly:true}).profileCount,1);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('gateway guards automated routing after reset and keeps service controls together',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../hosted-worker/gateway.js'),'utf8');
 assert.match(source,/if\(resetHold\|\|exclusiveMode\|\|modeChanging\|\|!familyEnabled/);
 assert.match(source,/if\(resetHold\|\|exclusiveMode\|\|modeChanging\|\|familySelecting/);
 assert.match(source,/verifiedOnly:cleanSlate/);
 assert.match(source,/cleanSlate\?\(familyChosen\(\)\?\[familyManager\]:\[\]\)/);
 for(const c of ['service-card cr-card','service-card yt-card','service-card prime-card'])assert.ok(source.includes(c));
});
