'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {resolveAccountDirectory,accountInventory}=require('./account-profile');
const {clearBrowserCaches,resetRequestedProfiles,redirectBrowserCaches}=require('./chrome-storage');
const {retireCrunchyrollTabs}=require('./chrome-tabs');
const key=(stock,email)=>'cr1.'+Buffer.from(stock+':'+email).toString('base64url')+'.'+'x'.repeat(43);
function setup(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'session-hygiene-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;}
function bind(root,id,email){fs.mkdirSync(path.join(root,'home'),{recursive:true});fs.mkdirSync(path.join(root,'chrome'),{recursive:true});fs.writeFileSync(path.join(root,'home','crunchyroll-worker-key'),key(id,email));fs.writeFileSync(path.join(root,'chrome','Cookies'),'fixture');}
test('replacement email gets its own directory without deleting previous session',t=>{
 const root=setup(t),old=path.join(root,'accounts','STK-0003');bind(old,'STK-0003','old@example.test');
 const next=resolveAccountDirectory(root,'STK-0003',key('STK-0003','new@example.test'));
 assert.notEqual(next,old);assert.match(path.basename(next),/^STK-0003-[a-f0-9]{16}$/);
 assert.equal(fs.readFileSync(path.join(old,'chrome','Cookies'),'utf8'),'fixture');
 bind(next,'STK-0003','new@example.test');
 assert.equal(resolveAccountDirectory(root,'STK-0003',key('STK-0003','new@example.test')),next);
 assert.equal(resolveAccountDirectory(root,'STK-0003',key('STK-0003','old@example.test')),old);
 assert.throws(()=>resolveAccountDirectory(root,'STK-0003',key('STK-0004','new@example.test')),/SCOPE_MISMATCH/);
 assert.equal(accountInventory(root).profileCount,2);
});
test('cleanup covers replacement directories but preserves cookies until explicit reset',t=>{
 const root=setup(t),dir=path.join(root,'accounts','STK-0003-0123456789abcdef');bind(dir,'STK-0003','new@example.test');
 fs.mkdirSync(path.join(dir,'chrome','Default','Cache'),{recursive:true});clearBrowserCaches(root);
 assert.equal(fs.existsSync(path.join(dir,'chrome','Default','Cache')),false);
 assert.equal(fs.existsSync(path.join(dir,'chrome','Cookies')),true);
 fs.mkdirSync(path.join(root,'runner'));fs.writeFileSync(path.join(root,'runner','browser-reset-requested'),'RESET_BROWSER_PROFILES_V1\n');
 assert.equal(resetRequestedProfiles(root),true);assert.equal(fs.existsSync(path.join(dir,'chrome')),false);
});
function mockTabs(initial){let rows=initial.map(x=>({...x})),events=[];const response=data=>({ok:true,json:async()=>data});
 return {events,rows:()=>rows,request:async(url,opts)=>{const u=new URL(url);if(u.pathname==='/json/list')return response(rows.map(x=>({...x})));
 if(u.pathname==='/json/new'){assert.equal(opts.method,'PUT');events.push('blank');const item={id:'blank',type:'page',url:'about:blank'};rows.push(item);return response(item);}
 if(u.pathname.startsWith('/json/close/')){const id=u.pathname.split('/').at(-1);events.push(id);rows=rows.filter(x=>x.id!==id);return response({});}
 throw Error('unexpected route');}};
}
test('retire completed CR tabs without closing Google or other services',async()=>{
 const m=mockTabs([{id:'cr',type:'page',url:'https://www.crunchyroll.com/discover'},{id:'google',type:'page',url:'https://families.google.com/families'},{id:'sso',type:'page',url:'https://sso.crunchyroll.com/login'}]);
 const result=await retireCrunchyrollTabs(9222,{request:m.request,canRetire:()=>true});assert.equal(result.closed,2);assert.deepEqual(m.events,['cr','sso']);assert.deepEqual(m.rows().map(x=>x.id),['google']);
});
test('keep Chrome alive with blank tab, and defer retirement when active',async()=>{
 const m=mockTabs([{id:'cr',type:'page',url:'https://www.crunchyroll.com/discover'}]);
 assert.equal((await retireCrunchyrollTabs(9222,{request:m.request,canRetire:()=>false})).deferred,true);assert.deepEqual(m.events,[]);
 assert.equal((await retireCrunchyrollTabs(9222,{request:m.request,canRetire:()=>true})).closed,1);assert.deepEqual(m.events,['blank','cr']);assert.equal(m.rows()[0].url,'about:blank');
});

test('first-launch cache redirection preserves login data',t=>{
 const root=setup(t),chrome=path.join(root,'chrome'),temporary=fs.mkdtempSync(path.join(os.tmpdir(),'cr-browser-cache-'));t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
 fs.mkdirSync(chrome);redirectBrowserCaches(chrome,temporary);
 const profile=path.join(chrome,'Default');assert.ok(fs.lstatSync(path.join(profile,'Cache')).isSymbolicLink());
 fs.writeFileSync(path.join(profile,'Cookies'),'fixture');fs.mkdirSync(path.join(profile,'Local Storage'));fs.mkdirSync(path.join(profile,'IndexedDB'));fs.mkdirSync(path.join(profile,'Service Worker'));
 redirectBrowserCaches(chrome,temporary);assert.equal(fs.readFileSync(path.join(profile,'Cookies'),'utf8'),'fixture');assert.ok(fs.existsSync(path.join(profile,'Local Storage')));assert.ok(fs.existsSync(path.join(profile,'IndexedDB')));assert.ok(fs.lstatSync(path.join(profile,'Service Worker','ScriptCache')).isSymbolicLink());
});

test('dashboard resume and service selection guard live account verification before draining',()=>{
 const source=fs.readFileSync(path.join(__dirname,'gateway.js'),'utf8');
 const start=source.indexOf('  function activeCrLogin(){'),end=source.indexOf('  function canRefreshSignIn()',start);
 assert.ok(start>=0&&end>start);
 const check=new Function('worker','stoppingWorker','paused','resetLoginId','status',source.slice(start,end)+';return activeCrLogin();');
 assert.equal(check({},false,false,'fresh-request','CONNECTING_TO_CHROME'),true);
 assert.equal(check({},false,false,'','WAITING_FOR_CRUNCHYROLL_APPROVAL'),true);
 assert.equal(check({},false,false,'','BROWSER_WORKER_READY'),false);
 assert.equal(check(null,false,false,'old-request','STOPPED'),false);
 for(const route of ['/service/login','/service/resume']){
  const i=source.indexOf("route==='"+route+"'"),j=source.indexOf('drainChild()',i);
  assert.ok(i>=0&&source.indexOf('if(activeCrLogin())',i)<j);
 }
 const i=source.indexOf("route==='/service/resume'");
 assert.ok(source.indexOf('SERVICE_RESUME_AWAITING_VERIFIED_LOGIN',i)<source.indexOf('drainChild()',i));
});

test('gateway permits bounded crash diagnostics without forwarding arbitrary page content',()=>{
 const source=fs.readFileSync(path.join(__dirname,'gateway.js'),'utf8');
 const start=source.indexOf('      if(/^(?:CR_PROFILE_SCAN_'),end=source.indexOf('{console.log(line);return;}',start);
 assert.ok(start>=0&&end>start);
 const check=new Function('line','return '+source.slice(start,end).trim().slice(3,-1));
 for(const line of ['CR_PROFILE_SCAN_STAGE EMAIL_CHECK','CR_PROFILE_SCAN_STAGE IDENTITY_5','CR_PROFILE_SCAN_CRASH_STAGE PICKER_OPEN','CR_PROFILE_SYNC_ATTEMPT_FAILED 2 CHROME_TAB_CRASHED','CR_CDP_TARGET_CRASH crashed 11','CR_PROFILE_SYNC_FINISHED verified'])assert.equal(check(line),true,line);
 for(const line of ['CR_PROFILE_SCAN_STAGE person@example.test','CR_CDP_TARGET_CRASH https://example.test 1','CR_PROFILE_SCAN_IDENTITY_READ 99 99'])assert.equal(check(line),false,line);
});

test('scan link fast path requires complete exact unique same-origin routes',()=>{
 const {verifiedManageLinks}=require('./cr-scan-memory'),origin='https://www.crunchyroll.com';
 const names=['One','Two'],rows=[{name:'One',href:'/profiles/manage/a'},{name:'Two',href:'/profiles/manage/b'}];
 assert.deepEqual(verifiedManageLinks(names,rows,origin),[{name:'One',route:'/profiles/manage/a'},{name:'Two',route:'/profiles/manage/b'}]);
 for(const bad of [[rows[0]],[rows[0],{...rows[1],href:'/profiles/manage/a'}],[rows[0],{...rows[1],href:'https://elsewhere.example/profiles/manage/b'}],[rows[0],{...rows[1],name:'Other'}],[rows[0],{...rows[1],href:'/profiles/manage/b?x=1'}]])assert.equal(verifiedManageLinks(names,bad,origin),null);
});
test('scan memory guard waits and resumes or fails closed under sustained pressure',async()=>{
 const {createScanMemoryGuard,scanMemoryHigh}=require('./cr-scan-memory');
 assert.equal(scanMemoryHigh({usage:950,limit:1000,workingSet:400}),false);
 assert.equal(scanMemoryHigh({usage:850,limit:1000,workingSet:800}),true);
 let usage=850,now=0,events=[];
 const read=p=>p.endsWith('memory.current')?String(usage):p.endsWith('memory.max')?'1000':p.endsWith('memory.stat')?'inactive_file 0':(()=>{throw Error('missing')})();
 const guard=createScanMemoryGuard({read,now:()=>now,wait:async ms=>{now+=ms;},collect:async()=>{usage=500;},report:state=>events.push(state)});
 await guard();assert.deepEqual(events,['WAIT','RESUME']);
 usage=850;now=0;
 await assert.rejects(createScanMemoryGuard({read,now:()=>now,wait:async ms=>{now+=ms;},maxWaitMs:3000})(),/SCAN_MEMORY_PRESSURE/);
});

test('recycled scan preserves all five identities and fails closed on changed account or roster',async()=>{
 const {recycledSnapshot}=require('./cr-scan-memory');
 const names=['One','Two','Three','Four','Five'],email='fixture@example.test';
 const calls=[];
 const reader=async(kind,name,index)=>{calls.push(kind);if(kind==='email')return email;if(kind==='list')return names;return {route:'/profiles/manage/id'+index,primary:index===1};};
 const result=await recycledSnapshot(email,reader);
 assert.equal(result.profiles.length,5);assert.equal(result.profiles[0].primary,true);
 assert.deepEqual(calls,['email','list','identity','identity','identity','identity','identity','list','email']);
 let lists=0;await assert.rejects(recycledSnapshot(email,async(k,n,i)=>k==='list'&&++lists===2?['One','Changed']:reader(k,n,i)),/INCOMPLETE_PROFILE_SNAPSHOT/);
 let emails=0;await assert.rejects(recycledSnapshot(email,async(k,n,i)=>k==='email'&&++emails===2?'other@example.test':reader(k,n,i)),/ACCOUNT_EMAIL_MISMATCH/);
 await assert.rejects(recycledSnapshot(email,async(k,n,i)=>k==='identity'?{route:'/profiles/manage/duplicate',primary:i===1}:reader(k,n,i)),/INCOMPLETE_PROFILE_SNAPSHOT/);
});

test('scan email recovery only handles the profile picker and remains fail closed',async()=>{
 const {readScanEmail,recycledSnapshot}=require('./cr-scan-memory');
 const email='fixture@example.test';let restored=0,checks=0;
 const gate=async()=>{throw Error('CRUNCHYROLL_PROFILE_SELECTION_REQUIRED');};
 const recover=async()=>{restored++;return email;};
 assert.equal(await readScanEmail(async()=>email,recover),email);
 assert.equal(restored,0);
 assert.equal(await readScanEmail(gate,recover,async()=>{checks++;}),email);
 assert.equal(restored,1);assert.equal(checks,2);
 for(const code of ['VERIFICATION_REQUIRED','SIGN_IN_REQUIRED','SCAN_MEMORY_PRESSURE','ACCOUNT_EMAIL_MISMATCH']){
  await assert.rejects(readScanEmail(async()=>{throw Error(code);},recover),new RegExp(code));
 }
 assert.equal(restored,1);
 await assert.rejects(readScanEmail(gate,async()=>{throw Error('CHROME_RECOVERY_PROFILE_REQUIRED');}),/CHROME_RECOVERY_PROFILE_REQUIRED/);
 await assert.rejects(readScanEmail(gate,recover,async()=>{throw Error('SCAN_MEMORY_PRESSURE');}),/SCAN_MEMORY_PRESSURE/);
 assert.equal(restored,1);
 await assert.rejects(recycledSnapshot(email,async(kind)=>kind==='email'?readScanEmail(gate,async()=> 'wrong@example.test'):[]),/ACCOUNT_EMAIL_MISMATCH/);
});

test('Google password submission waits for the official route and exact visible account header',async()=>{
 const {attemptGoogleSignIn,verifiedPasswordIdentity}=require('./google-login');
 const manager='fixture@example.test';
 assert.equal(verifiedPasswordIdentity(['',manager,manager.toUpperCase()],manager),true);
 assert.equal(verifiedPasswordIdentity(['',null],manager),false);
 assert.equal(verifiedPasswordIdentity([manager,'other@example.test'],manager),false);
 assert.equal(verifiedPasswordIdentity(['Sign in as '+manager],manager),false);
 function fixture({evidence=[manager],initial='identifier',after='challenge/pwd',delayIdentity=0,missingPassword=false}={}){
  let route=initial,reads=0;const actions=[],logs=[];
  const loc=kind=>({filter(){return this;},count:async()=>kind==='field'&&missingPassword?0:1,isEnabled:async()=>true,
   fill:async value=>{assert.equal(value,kind==='email'?manager:'test-only-password');actions.push(kind+'-fill');},
   click:async()=>{actions.push(kind+'-click');},evaluateAll:async()=>++reads<=delayIdentity?[]:evidence});
  const page={url:()=> 'https://accounts.google.com/v3/signin/'+route,locator:s=>loc(s.includes('identifierId')?'email':s.includes('identifierNext')?'email-next':s.includes('Passwd')?'field':s.includes('passwordNext')?'submit':'identity'),
   waitForURL:async predicate=>{route=after;if(!predicate(new URL(page.url())))throw Error('timeout');}};
  return {actions,logs,run:()=>attemptGoogleSignIn(page,manager,'test-only-password',{sleep:async()=>{},trace:code=>logs.push(code)})};
 }
 const ok=fixture({delayIdentity:2});assert.equal(await ok.run(),'SUBMITTED');
 assert.deepEqual(ok.actions,['email-fill','email-next-click','field-fill','submit-click']);
 assert.ok(ok.logs.includes('YOUTUBE_FAMILY_LOGIN_PASSWORD_SUBMITTED'));
 for(const [options,code] of [
  [{evidence:['other@example.test']},'ACCOUNT_IDENTITY_MISMATCH'],
  [{evidence:[]},'ACCOUNT_IDENTITY_UNAVAILABLE'],
  [{after:'challenge/totp'},'MANUAL_STEP_OR_UNEXPECTED_PAGE'],
  [{missingPassword:true},'PASSWORD_FIELD_UNAVAILABLE']
 ]){
  const bad=fixture(options);assert.equal(await bad.run(),'MANUAL_REQUIRED');
  assert.ok(!bad.actions.includes('field-fill')&&!bad.actions.includes('submit-click'));
  assert.ok(bad.logs.includes('YOUTUBE_FAMILY_LOGIN_'+code));
 }
});

test('family binding recovery uses only explicit scoped request and rejects mismatched keys',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'gateway.js'),'utf8');
 const start=source.indexOf('async function recoverFamilyKey('),end=source.indexOf('async function body(req)',start);
 assert.ok(start>=0&&end>start);
 const {workerIdentity}=require('./account-profile');
 const recover=new Function('botUrl','workerIdentity',source.slice(start,end)+';return recoverFamilyKey;')('https://fixture.example.test',workerIdentity);
 const stockId='STK-0003',manager='fixture@example.test',requestId='fixture-request',bridge='b'.repeat(32),familyToken='f'.repeat(32);
 const args={stockId,manager,requestId,bridge,familyToken};
 const fixtureKey=id=>'cr1.'+Buffer.from(id+':'+manager).toString('base64url')+'.'+'s'.repeat(43);
 let calls=0;
 const keyValue=fixtureKey(stockId);
 const ok=await recover({...args,fetcher:async(url,options)=>{
  calls++;assert.equal(new URL(url).pathname,'/api/cr-worker/family-binding-recovery');
  assert.equal(options.headers.Authorization,'Bearer '+familyToken);
  assert.equal(options.headers['X-Cr-Profile-Bridge'],bridge);
  assert.deepEqual(JSON.parse(options.body),{stockId,manager,requestId});
  return {ok:true,json:async()=>({stockId,key:keyValue})};
 }});
 assert.equal(ok.key,keyValue);
 assert.equal((await recover({...args,bridge:'',fetcher:async()=>{calls++;}})).reason,'CREDENTIALS_UNAVAILABLE');assert.equal(calls,1);
 assert.equal((await recover({...args,fetcher:async()=>({ok:false,status:403})})).reason,'HTTP_403');
 assert.equal((await recover({...args,fetcher:async()=>({ok:true,json:async()=>({stockId,key:fixtureKey('STK-0004')})})})).reason,'SCOPE_MISMATCH');
});

test('idle family tab cleanup preserves active tab, standby, login, security, unknown and edited pages',async()=>{
 const {idleTabKind,pruneIdleTabs}=require('./idle-tabs');
 const closed=[];
 const make=(id,url,{dialog=false,edited=false,manager=true}={})=>{let done=false;const loc=count=>({or(){return this},filter(){return this},count:async()=>count});return {url:()=>url,isClosed:()=>done,close:async()=>{done=true;closed.push(id)},getByRole:()=>loc(dialog?1:0),locator:()=>loc(edited?1:0),getByText:()=>loc(manager?1:0)};};
 const keep=make('active','https://myaccount.google.com/u/2/family/details?hl=en');
 const tabs=[keep,make('old','https://myaccount.google.com/u/0/family/details'),make('blank','about:blank'),make('cr','https://www.crunchyroll.com/discover'),make('cr2','https://www.crunchyroll.com/discover'),make('login','https://accounts.google.com/AccountChooser'),make('security','https://accounts.google.com/v3/signin/challenge/pwd'),make('dialog','https://myaccount.google.com/family/details',{dialog:true}),make('edited','https://myaccount.google.com/family/details',{edited:true}),make('unverified','https://myaccount.google.com/family/details',{manager:false}),make('other','https://example.test/'),make('detail','https://myaccount.google.com/family/member/g/abc')];
 const ctx={pages:()=>tabs.filter(p=>!p.isClosed())};
 assert.equal(await pruneIdleTabs(ctx,keep,{canClose:()=>false,verifyKeep:()=>true}),0);
 assert.equal(await pruneIdleTabs(ctx,keep,{canClose:()=>true,verifyKeep:()=>false}),0);
 assert.equal(await pruneIdleTabs(ctx,keep,{canClose:()=>true,verifyKeep:()=>true}),3);
 assert.deepEqual(closed,['old','blank','cr2']);assert.equal(keep.isClosed(),false);
 assert.equal(idleTabKind('https://myaccount.google.com.evil.test/family/details'),null);
});
test('idle cleanup stops if viewer or worker permission is withdrawn before next close',async()=>{
 const {pruneIdleTabs}=require('./idle-tabs');let calls=0,closed=0;
 const keep={isClosed:()=>false,url:()=> 'https://myaccount.google.com/family/details'};
 const blank={isClosed:()=>false,url:()=> 'about:blank',close:async()=>closed++};
 assert.equal(await pruneIdleTabs({pages:()=>[keep,blank]},keep,{canClose:()=>++calls===1,verifyKeep:()=>true}),0);assert.equal(closed,0);
});

test('verification routing yields only idle unattended family worker and keeps hold feedback across failed requests',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'gateway.js'),'utf8');
 const start=source.indexOf('      const verifiedFullManagers=new Set('),end=source.indexOf('      const availableManager=list=>',start);
 assert.ok(start>=0&&end>start);
 const snippet=source.slice(start,end);
 const run=new Function('ctx','return (async()=>{const {route,familyStatus,familyBusy,pendingFamilySetup,familyWindowOpen,adminViewerSockets,scopedViewerSockets,familyManager,familyKind,unreportedFamilyHolds,report,fs,priorityFile,familyWorker,familyMessage}=ctx;let familyDeliveryHolds,handoffAt,priorityNotice;'+snippet+'return {held:[...familyDeliveryHolds]};})()');
 const calls=[],pending=new Set(),manager='fixture@example.test';
 const fixture={route:{},familyStatus:'WAITING_FOR_MANAGER_VERIFICATION',familyBusy:false,pendingFamilySetup:null,familyWindowOpen:()=>false,adminViewerSockets:new Set(),scopedViewerSockets:new Set(),familyManager:manager,familyKind:()=> 'FAMILY MANAGER',unreportedFamilyHolds:pending,report:async(m,r)=>{calls.push([m,r]);return false;},fs:{rmSync:()=>{}},priorityFile:'fixture',familyWorker:{},familyMessage:x=>calls.push(x)};
 assert.equal(await run(fixture),true);assert.deepEqual(calls,[[manager,'VERIFICATION_REQUIRED'],'drain']);assert.ok(pending.has(manager));
 calls.length=0;assert.deepEqual(await run({...fixture,familyStatus:'DISCONNECTED',familyWorker:null}),{held:[manager]});assert.deepEqual(calls,[[manager,'VERIFICATION_REQUIRED']]);
 assert.deepEqual(await run({...fixture,route:{heldManagers:[manager]},familyStatus:'DISCONNECTED',familyWorker:null}),{held:[manager]});assert.equal(pending.size,0);
 calls.length=0;assert.deepEqual(await run({...fixture,adminViewerSockets:new Set(['viewer'])}),{held:[]});assert.deepEqual(calls,[]);
 assert.deepEqual(await run({...fixture,familyBusy:true}),{held:[]});
 assert.deepEqual(await run({...fixture,route:{testManager:manager}}),{held:[]});
 assert.deepEqual(await run({...fixture,route:{heldManagers:[manager],loginManagers:[{email:manager,explicit:true}]}}),{held:[manager]});assert.ok(!calls.includes('drain'));
 calls.length=0;
 assert.equal(await run({...fixture,route:{verifiedFullManagers:[manager]}}),true);
 assert.deepEqual(calls,['drain']);assert.equal(pending.size,0);
 calls.length=0;
 assert.deepEqual(await run({...fixture,route:{verifiedFullManagers:[manager],inspectManagers:[manager]},familyStatus:'WORKER_READY'}),{held:[manager]});
 assert.deepEqual(calls,[]);
});
test('no proactive standby or warm Family login without actual queued work',()=>{
 const source=fs.readFileSync(path.join(__dirname,'gateway.js'),'utf8');
 assert.match(source,/const actionable=real\|\|requested\|\|pendingTest;/);
 assert.doesNotMatch(source,/YOUTUBE_FAMILY_PROACTIVE_STANDBY|const standby=!heldManagers/);
 assert.match(source,/\/\/ No queued work means no automatic login or warm restart\.\n\s*if\(!next\?\.key\)return;/);
 assert.match(source,/state==='verified'&&setup&&setup\.automatic!==true/);
});

test('last manual viewer exit has a three-second reconnect grace, retains holds and resumes safely',()=>{
 const source=fs.readFileSync(path.join(__dirname,'gateway.js'),'utf8');
 const start=source.indexOf('  function cancelManualExit(){'),end=source.indexOf('  function holdForFamily() {',start);
 assert.ok(start>=0&&end>start);
 const create=new Function('ctx',`
 let manualExitTimer=null,stopGeneration=0,exclusiveMode='crunchyroll',exclusiveRun=false,handoffAt=0,priorityNotice='',pendingFamilySetup=null,modeChanging=false,shuttingDown=false,switching=false,familySelecting=false,familyRouting=false,checkingQueue=false,stoppingWorker=false,familyBusy=false,crDisplayJob=false,familyDisplayJob=false,worker=null,queueHadJob=false,pendingLogin=0,familyWorker=null,familyStatus='WORKER_READY';
 const {adminViewerSockets,scopedViewerSockets,fs,setTimeout,clearTimeout}=ctx;
 const familyWindowOpen=()=>false,activeCrLogin=()=>false,priorityActive=()=>false,wakeForCommand=()=>ctx.calls.push('wake'),familyWindowFile='window',exclusiveFile='exclusive';
 `+source.slice(start,end)+`
 return {scheduleManualExit,cancelManualExit,setBusy:v=>familyBusy=v,setGeneration:()=>stopGeneration++,mode:()=>exclusiveMode};
 `);
 const fixture=()=>{const calls=[],timers=new Map();let seq=0;const ctx={calls,adminViewerSockets:new Set(),scopedViewerSockets:new Set(),fs:{rmSync:f=>calls.push(f)},setTimeout:(fn,ms)=>{const key=++seq;timers.set(key,{fn,ms});return key;},clearTimeout:k=>timers.delete(k)};
 const state=create(ctx);const tick=()=>{const [key,t]=timers.entries().next().value;timers.delete(key);t.fn();};return {...ctx,...state,timers,tick};};
 const a=fixture();a.scheduleManualExit();assert.equal([...a.timers.values()][0].ms,3000);assert.deepEqual(a.calls,[]);a.tick();assert.deepEqual(a.calls,['window','exclusive','wake']);assert.equal(a.mode(),'');
 const b=fixture();b.scheduleManualExit();b.cancelManualExit();b.adminViewerSockets.add('reopened');assert.equal(b.timers.size,0);assert.equal(b.mode(),'crunchyroll');
 const c=fixture();c.scheduleManualExit();c.setBusy(true);c.tick();assert.deepEqual(c.calls,[]);assert.equal([...c.timers.values()][0].ms,1000);c.setBusy(false);c.tick();assert.equal(c.mode(),'');
 const d=fixture();d.scheduleManualExit();d.setGeneration();d.tick();assert.deepEqual(d.calls,[]);assert.equal(d.mode(),'crunchyroll');
 const e=fixture();e.adminViewerSockets.add('remaining');e.scheduleManualExit();assert.equal(e.timers.size,0);
 assert.match(source,/cancelManualExit\(\);adminViewerSockets\.add\(socket\)/);
 assert.match(source,/if\(!adminViewerSockets\.size\)scheduleManualExit\(\)/);
});
