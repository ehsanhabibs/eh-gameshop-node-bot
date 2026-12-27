'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {decideLogin,adaptiveSignIn,enterLogin,hasLoginContext,classifyLoginFailure,watchAuthNetwork,chooseHomeLogin,activeLoginForm}=require('../hosted-worker/cr-adaptive-login');
test('recognizes staged login and legacy combined form',()=>{
 const base={email:0,password:0,login:0,continueCount:0,passwordMode:0,emailEntered:false};
 for(const [s,expected] of [
 [{continueCount:1},'CONTINUE'],[{login:1},'LOGIN'],[{email:1,passwordMode:1},'EMAIL'],
 [{email:1,passwordMode:1,emailEntered:true},'PASSWORD_MODE'],[{password:1,emailEntered:true},'PASSWORD'],
 [{email:1,password:1},'PASSWORD'],[{email:2},'AMBIGUOUS'],[{email:1,emailEntered:true},'WAIT'],[{email:1,emailEntered:true,continueCount:1},'CONTINUE']
 ])assert.equal(decideLogin({...base,...s}),expected);
});
function fixture({wrong=false,challenge=false,foreign=false}={}){
 let stage=0,filled=false;const events=[];
 const states=[['continue'],['login'],['email','passwordMode'],['password','submit']];
 const visible=key=>states[stage]?.includes(key);
 function locator(keys,kind=''){
  return {filter(){return this},or(other){return locator([...new Set([...keys,...other.keys])],kind)},keys,
   count:async()=>kind==='form'?+(stage===3):keys.filter(visible).length,
   evaluate:async(fn,arg)=>kind==='body'?(wrong?['wrong@example.test']:['owner@example.test']):true,
   fill:async value=>{events.push(keys[0]);if(keys[0]==='email')filled=true;},
   isEnabled:async()=>true,
   click:async options=>{if(options?.trial)return;const key=keys.find(visible);events.push(key);if(key==='passwordMode')assert.ok(filled);stage++},
   getByRole:(role,{name})=>locator(role==='link'?[]:roleKeys(name)),
   locator:selector=>locator(selector.includes('data-t')?['submit']:['submit'])
  };
 }
 const roleKeys=name=>['Continue','Log In','Log in with password'].flatMap((label,i)=>name.test(label)?[i===0?'continue':i===1?(stage===3?'submit':'login'):'passwordMode']:[]);
 const page={url:()=>foreign&&stage===2?'https://example.test/login':'https://sso.crunchyroll.com/login',
  locator:s=>s==='body'?locator([],'body'):s==='form'?locator([],'form'):s.startsWith('button')?locator(['passwordMode']):s.includes('type="password"')?locator(['password']):locator(['email']),
  getByRole:(role,{name})=>locator(role==='link'?[]:roleKeys(name))};
 const options={allowed:u=>u.origin==='https://sso.crunchyroll.com',verification:async()=>challenge&&stage===3,read:x=>x,delay:async()=>{},beforeSubmit:async()=>events.push('authorized'),trace:()=>{}};
 return {page,options,events};
}
test('runs Continue, Log In, email, password mode, password and exactly one final submit',async()=>{
 const f=fixture();
 await adaptiveSignIn(f.page,{email:'owner@example.test',password:'fixture'},f.options);
 assert.deepEqual(f.events,['continue','login','email','passwordMode','password','authorized','submit']);
});
test('wrong identity, verification challenge and foreign navigation stop before password entry',async()=>{
 for(const [cfg,reason] of [[{wrong:true},/IDENTITY_UNCONFIRMED/],[{challenge:true},/VERIFICATION_REQUIRED/],[{foreign:true},/FORM_UNEXPECTED/]]){
  const f=fixture(cfg);
  await assert.rejects(adaptiveSignIn(f.page,{email:'owner@example.test',password:'fixture'},f.options),reason);
  assert.ok(!f.events.includes('password'));assert.ok(!f.events.includes('submit'));
 }
});

test('homepage notice and login link establish real return context without direct SSO navigation',async()=>{
 let stage=0,url='https://sso.crunchyroll.com/login';const events=[];
 const knownLogin=u=>u.origin==='https://sso.crunchyroll.com'&&u.pathname==='/login';
 const loc=(n,click)=>({filter(){return this},or(other){return loc(n+other.n,click)},n,count:async()=>n,evaluate:async()=>true,click:async()=>click?.()});
 const page={
  url:()=>url,
  goto:async address=>{events.push(address);url=address;stage=1},
  getByText:()=>loc(stage===1?1:0),
  getByRole:(role,{name})=>name.test('Continue')?loc(role==='button'&&stage===1?1:0,()=>{stage=2;events.push('continue')}):
    loc(role==='link'&&stage===2?1:0,()=>{}).or(loc(0)),
 };
 // The click callback belongs to the returned combined login locator.
 page.getByRole=(role,{name})=>name.test('Continue')?loc(role==='button'&&stage===1?1:0,()=>{stage=2;events.push('continue')}):
   loc(role==='button'&&stage===2?1:0,()=>{stage=3;url='https://sso.crunchyroll.com/login?return_url=fixture';events.push('login')});
 const options={knownLogin,verification:async()=>false,read:x=>x,delay:async()=>{},trace:x=>events.push(x)};
 await enterLogin(page,options);
 assert.deepEqual(events,['CR_LOGIN_STEP_OPEN_HOME','https://www.crunchyroll.com/','continue','CR_LOGIN_STEP_CONTINUE','login','CR_LOGIN_STEP_HOME_LOGIN','CR_LOGIN_STEP_CONTEXT_READY']);
 assert.equal(hasLoginContext(new URL(url),knownLogin),true);
 assert.equal(hasLoginContext(new URL('https://sso.crunchyroll.com/login'),knownLogin),false);
 const before=events.length;await enterLogin(page,options);assert.deepEqual(events.slice(before),['CR_LOGIN_STEP_CONTEXT_REUSED']);
});
test('classifies only evidence-based errors and emits no raw alert content',()=>{
 assert.equal(classifyLoginFailure('Incorrect email or password'),'CRUNCHYROLL_LOGIN_CREDENTIALS_REJECTED');
 assert.equal(classifyLoginFailure('Too many attempts. Try again later.'),'CRUNCHYROLL_LOGIN_RATE_LIMITED');
 assert.equal(classifyLoginFailure('Account suspended'),'CRUNCHYROLL_LOGIN_ACCOUNT_UNAVAILABLE');
 assert.equal(classifyLoginFailure('Something went wrong'),'CRUNCHYROLL_LOGIN_SITE_ERROR');
 assert.equal(classifyLoginFailure('Log in with password'),'');
 assert.equal(classifyLoginFailure(''),'');
});
test('existing dashboard relays only fixed login step codes and keeps verification and queue guards',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const gateway=fs.readFileSync(path.join(__dirname,'../hosted-worker/gateway.js'),'utf8');
 const worker=fs.readFileSync(path.join(__dirname,'../scripts/crunchyroll-worker.js'),'utf8');
 assert.ok(gateway.includes('^CR_LOGIN_(?:STEP|STATE)_[A-Z_]{1,40}$'));
 assert.ok(gateway.includes('crLoginError=line.split'));
 assert.ok(worker.includes('await enterLogin(page,'));
 assert.ok(worker.includes('CR_LOGIN_STEP_ACCOUNT_VERIFIED'));
 assert.ok(worker.includes("stopUnless(!expectedEmail || email === expectedEmail"));
});

test('network diagnostics observe only bounded first-party auth status and remove listeners',()=>{
 const {EventEmitter}=require('node:events');
 const page=new EventEmitter(),events=[];
 const network=watchAuthNetwork(page,x=>events.push(x));
 const request=(url,method='POST')=>({url:()=>url,method:()=>method});
 const safe=request('https://sso.crunchyroll.com/api/login?private=fixture');
 const other=request('https://example.test/login');
 const asset=request('https://sso.crunchyroll.com/assets/logo');
 page.emit('request',safe);assert.equal(events.length,0);
 network.arm();page.emit('request',other);page.emit('request',asset);page.emit('request',safe);
 page.emit('response',{request:()=>other,status:()=>403});
 page.emit('response',{request:()=>safe,status:()=>401});
 assert.deepEqual(events,['CR_LOGIN_NETWORK_REQUEST','CR_LOGIN_NETWORK_HTTP_401']);
 assert.equal(network.failure(),'CRUNCHYROLL_LOGIN_HTTP_REJECTED');
 network.finish();assert.equal(page.listenerCount('request'),0);
 assert.equal(page.listenerCount('response'),0);
 assert.equal(page.listenerCount('requestfailed'),0);
});
test('no observed request, network failure, security rejection, rate limit and redirect timeout are distinct',()=>{
 const {EventEmitter}=require('node:events');
 const run=(status,failed=false)=>{
  const page=new EventEmitter(),net=watchAuthNetwork(page);
  net.arm();
  const req={url:()=> 'https://api.crunchyroll.com/auth/v1/token',method:()=> 'POST'};
  if(status!==null||failed)page.emit('request',req);
  if(status!==null)page.emit('response',{request:()=>req,status:()=>status});
  if(failed)page.emit('requestfailed',req);
  const result=net.failure();net.finish();return result;
 };
 assert.equal(run(null),'CRUNCHYROLL_LOGIN_REQUEST_NOT_OBSERVED');
 assert.equal(run(null,true),'CRUNCHYROLL_LOGIN_NETWORK_FAILED');
 assert.equal(run(403),'CRUNCHYROLL_LOGIN_ACCESS_DENIED');
 assert.equal(run(429),'CRUNCHYROLL_LOGIN_RATE_LIMITED');
 assert.equal(run(503),'CRUNCHYROLL_LOGIN_SITE_ERROR');
 assert.equal(run(200),'CRUNCHYROLL_LOGIN_REDIRECT_TIMEOUT');
});
test('runner dispatch shares sanitized failure reason and fresh login uses network observation',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const gateway=fs.readFileSync(path.join(__dirname,'../hosted-worker/gateway.js'),'utf8');
 const worker=fs.readFileSync(path.join(__dirname,'../scripts/crunchyroll-worker.js'),'utf8');
 assert.ok(gateway.includes('loginFailureCode:crLoginError'));
 assert.ok(gateway.includes('CR_LOGIN_NETWORK_(?:REQUEST|FAILED|HTTP_'));
 assert.ok(worker.includes('const fresh=explicitRetry;'));
 assert.ok(worker.includes('delay,fresh,trace:'));
 assert.ok(worker.includes('session.signIn(credentials,undefined,{fresh})'));
 assert.ok(worker.includes('finally{network.finish();}'));
});

test('duplicate login controls choose one trusted header action or identical destination only',()=>{
 const candidate=(index,header=false,href='',safe=true)=>({index,header,href,safe});
 const link='https://sso.crunchyroll.com/login?return_url=fixture';
 assert.equal(chooseHomeLogin([candidate(0),candidate(1,true)]),1);
 assert.equal(chooseHomeLogin([candidate(0,false,link),candidate(1,false,link)]),0);
 assert.equal(chooseHomeLogin([candidate(0,true,link,false),candidate(1,false,link)]),1);
 assert.equal(chooseHomeLogin([candidate(0),candidate(1)]),-1);
 assert.equal(chooseHomeLogin([candidate(0,true,'https://sso.crunchyroll.com/login'),candidate(1,true,'https://sso.crunchyroll.com/authorize')]),-1);
 assert.equal(chooseHomeLogin([candidate(0,false,'',false)]),-1);
});
test('admin Live Desktop supports manual input while the separate read-only viewer retains server protection',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const gateway=fs.readFileSync(path.join(__dirname,'../hosted-worker/gateway.js'),'utf8');
 const start=fs.readFileSync(path.join(__dirname,'../hosted-worker/start.js'),'utf8');
 assert.ok(start.includes("'-rfbport', '5902'"));
 assert.ok(start.includes("'-viewonly', '-nosel', '-noremote'"));
 assert.ok(start.includes("'127.0.0.1:6081', '127.0.0.1:5902'"));
 assert.ok(gateway.includes("const liveDesktopPath='/vnc.html?autoconnect=1&resize=scale&view_only=0&reconnect=1&path=websockify'"));
 assert.ok(gateway.includes("view_only=1&reconnect=1&path=websockify-live"));
 const live=gateway.slice(gateway.indexOf("if(path==='/websockify-live')"),gateway.indexOf("if (path !== '/websockify'"));
 assert.ok(live.includes("!session?.admin"));
 assert.ok(live.includes("liveProxy.ws(req,socket,head);return"));
 assert.ok(!live.includes('exclusiveMode='));
 const route=gateway.slice(gateway.indexOf("if(route==='/live-desktop'"),gateway.indexOf("if (route === '/viewer'"));
 assert.ok(route.includes('if(!session.admin)'));
 assert.ok(route.includes('redirect(res,liveDesktopPath)'));
 assert.ok(gateway.includes('primeStockPage(escapeHtml(liveDesktopPath))'));
 assert.ok(!route.includes('drainChild'));
 assert.ok(gateway.includes("if(session.admin&&(handoffAt||priorityActive()||freshLoginInProgress))"));
});
test('operation timeout does not mark a healthy tab crashed and recovery reads without repeated login',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const worker=fs.readFileSync(path.join(__dirname,'../scripts/crunchyroll-worker.js'),'utf8');
 const read=worker.slice(worker.indexOf('async function tabRead('),worker.indexOf('const count = locator'));
 assert.ok(read.includes("else reject(Error('CHROME_OPERATION_TIMEOUT'))"));
 assert.ok(!read.includes('tabCrashed = true'));
 assert.ok(worker.includes("page.on('crash', () => { tabCrashed = true;"));
 assert.ok(worker.includes('confirmAccount(true,{autoSignIn:!responseTimeout,queuedPinEntry})'));
 assert.ok(worker.includes("error.message==='CHROME_OPERATION_TIMEOUT'&&!session.hasCrashed()"));
});

test('legacy crash hold keeps PIN and login budget but permits one safe non-PIN selection across restarts',()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const {recoveryGuard}=require('../scripts/crunchyroll-worker');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cr-recovery-'));
 try{
  const file=path.join(dir,'hold');
  fs.writeFileSync(file,'login-attempted,profile-attempted\n');
  let guard=recoveryGuard(file);
  assert.equal(guard.pending,true);
  assert.equal(guard.allowLogin(),false);assert.equal(guard.allowProfile(),false);
  assert.equal(guard.allowUnlocked(),true);assert.equal(guard.allowUnlocked(),false);
  guard=recoveryGuard(file);
  assert.equal(guard.allowUnlocked(),false);assert.equal(guard.allowProfile(),false);
  assert.equal(guard.allowLogin(),false);
  guard.verified();assert.equal(fs.existsSync(file),false);
  guard.enter();assert.equal(guard.allowUnlocked(),true);
  assert.equal(guard.allowProfile(),true);assert.equal(guard.allowProfile(),false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('automatic entry excludes queued mutation targets and selected-service verification resumes without reloading or draining worker',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const worker=fs.readFileSync(path.join(__dirname,'../scripts/crunchyroll-worker.js'),'utf8');
 const gateway=fs.readFileSync(path.join(__dirname,'../hosted-worker/gateway.js'),'utf8');
 const storage=fs.readFileSync(path.join(__dirname,'../hosted-worker/chrome-storage.js'),'utf8');
 assert.ok(worker.includes('...(options.avoidProfiles||[])'));
 assert.ok(worker.includes('!excluded.has(name)&&!excluded.has(liveName(name))'));
 assert.ok(worker.includes('isPinned=>isPinned?recovery.allowProfile():recovery.allowUnlocked()'));
 const handoffStart=gateway.indexOf("if(((exclusiveMode==='crunchyroll'&&exclusiveRun)||(resetHold&&resetLoginId))&&!modeChanging)");
 const handoffEnd=gateway.indexOf("console.log('CR_ACCOUNT_VERIFIED_AUTO_RESUMED')",handoffStart);
 assert.ok(handoffStart>=0&&handoffEnd>handoffStart);
 const handoff=gateway.slice(handoffStart,handoffEnd);
 assert.ok(handoff.includes("fs.rmSync(exclusiveFile,{force:true})"));
 assert.ok(handoff.includes("exclusiveMode='';exclusiveRun=false;resetHold=false"));
 assert.ok(!handoff.includes('drainChild'));
 assert.ok(gateway.includes('if(worker!==launchedWorker||stoppingWorker||switching||shuttingDown)return'));
 assert.ok(gateway.includes("overviewMode:(exclusiveMode&&!exclusiveRun)"));
 assert.ok(storage.includes("'crunchyroll-recovery-hold'"));
});

test('reuses a recognized first-party SSO form without forcing homepage navigation',async()=>{
 const events=[];
 const page={url:()=> 'https://sso.crunchyroll.com/login',
  goto:async()=>{throw Error('unexpected navigation')},
  locator:selector=>({filter(){return this},count:async()=>selector.includes('type="email"')?1:0})};
 const options={knownLogin:u=>u.origin==='https://sso.crunchyroll.com'&&u.pathname==='/login',verification:async()=>false,read:x=>x,delay:async()=>{},trace:x=>events.push(x)};
 await enterLogin(page,options);
 assert.deepEqual(events,['CR_LOGIN_STEP_FORM_REUSED']);
 await assert.rejects(enterLogin(page,{...options,verification:async()=>true}),/VERIFICATION_REQUIRED/);
});
test('ambiguous login fields are not considered a reusable form',async()=>{
 const page={locator:()=>({filter(){return this},count:async()=>2})};
 assert.equal(await activeLoginForm(page,x=>x),false);
});
test('homepage missing login action falls back once to official first-party login',async()=>{
 const oldNow=Date.now;let now=0,url='https://www.crunchyroll.com/discover';const events=[];
 const loc=n=>({filter(){return this},or(other){return loc(n+other.n)},n,count:async()=>n});
 const page={url:()=>url,goto:async address=>{events.push(address);url=address.endsWith('/login')?'https://sso.crunchyroll.com/login':address},
 getByText:()=>loc(0),getByRole:()=>loc(0),
 locator:selector=>loc(url.includes('sso.')&&selector.includes('type="email"')?1:0)};
 Date.now=()=>now;
 try{
 await enterLogin(page,{knownLogin:u=>u.origin==='https://sso.crunchyroll.com'&&u.pathname==='/login',verification:async()=>false,read:x=>x,delay:async ms=>{now+=ms},trace:x=>events.push(x)});
 assert.deepEqual(events,['CR_LOGIN_STEP_OPEN_HOME','https://www.crunchyroll.com/','CR_LOGIN_STEP_OFFICIAL_LOGIN','https://www.crunchyroll.com/login','CR_LOGIN_STEP_CONTEXT_READY']);
 }finally{Date.now=oldNow;}
});

test('normal-resource runner preserves complete identity checks without forced renderer recycling',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const worker=read('scripts/crunchyroll-worker.js'),gateway=read('hosted-worker/gateway.js'),start=read('hosted-worker/start.js');
 const from=worker.indexOf('async function scanWithNormalBrowser('),to=worker.indexOf('const failureCode',from);
 assert.ok(from>=0&&to>from);
 const scan=worker.slice(from,to);
 assert.ok(scan.includes('recycledSnapshot(email,'));
 assert.ok(scan.includes('confirmAccount(false,{autoSignIn:false'));
 assert.ok(!scan.includes('.newPage('));
 assert.ok(!worker.includes('route.abort()'));
 assert.ok(!start.includes('--renderer-process-limit'));
 assert.ok(!start.includes('--disk-cache-size='));
 assert.ok(!gateway.includes('IDLE_MEMORY_RESTART'));
 assert.ok(!gateway.includes('CR_IDLE_TABS_RETIRED'));
 assert.ok(start.includes('redirectBrowserCaches(chromeDir'));
 assert.ok(gateway.includes('WAITING_FOR_CHROME_STORAGE'));
});

test('PIN response evidence matches only the requested profile write',()=>{
 const {isProfilePinSaveRequest}=require('../scripts/crunchyroll-worker');
 const base='https://www.crunchyroll.com/accounts/v1/account-1/pin/profile-1';
 const pin='0042';
 const request=(url,method,body)=>({url:()=>url,method:()=>method,postDataJSON:()=>body});
 for(const [expected,url,method,body] of [
  [true,base,'PUT',{pin}],
  [true,base.replace('www.crunchyroll.com','beta-api.crunchyroll.com'),'PUT',{pin}],
  [false,base+'/verify','POST',{pin}],
  [false,base+'-other','PUT',{pin}],
  [false,base.replace('www.crunchyroll.com','example.com'),'PUT',{pin}],
  [false,base,'GET',{pin}],
  [false,base,'DELETE',{pin}],
  [false,base,'PUT',{pin:42}],
  [false,base,'PUT',{pin:'7777'}],
  [false,base,'PUT',{profile_pin:pin}],
  [false,base,'PUT',null],
  [false,'https://www.crunchyroll.com/accounts/v2/me/multiprofile/profile-1','PATCH',{pin}],
 ])assert.equal(isProfilePinSaveRequest(request(url,method,body),'profile-1',pin),expected);
});
test('PIN save observes fresh confirmation without reloading or opening a second PIN challenge',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const worker=fs.readFileSync(path.join(__dirname,'../scripts/crunchyroll-worker.js'),'utf8');
 const start=worker.indexOf('async function setupNewProfilePin('),end=worker.indexOf('async function replace(',start);
 assert.ok(start>=0&&end>start);
 const pin=worker.slice(start,end);
 assert.ok(pin.includes("step('DIRECT_PROFILE_ENTRY')"));
 assert.ok(pin.includes('await disableExistingPin()'));
 assert.ok(pin.includes("await passwordStep('DISABLE')"));
 const observe=pin.indexOf('page.waitForResponse(');
 const submit=pin.indexOf("step('SUBMIT_NEW_PIN')");
 const response=pin.indexOf('Promise.race([saveResponse,saveNotice])',submit);
 assert.ok(observe>=0&&observe<submit&&submit<response);
 assert.ok(!pin.slice(submit).includes('page.reload('));
 assert.ok(!pin.includes('enterProfilePin(pin)'));
 assert.ok(pin.includes("step('PIN_SAVE_CONFIRMED')"));
 const pinLoop=worker.slice(worker.indexOf("stage='VERIFY_EXISTING_PIN_TARGET'"),worker.indexOf("stage='VERIFY_EXISTING_PRIMARY'"));
 assert.ok(pinLoop.includes("pinBatch:[...completed.values()]"));
 assert.ok(pinLoop.includes("return {outcome:'success',changes:[...completed.values()]}"));
 assert.ok(!pinLoop.includes("code:'pinned'"));
});

test('a queued PIN entry takes the target route before generic primary profile recovery',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const worker=fs.readFileSync(path.join(__dirname,'../scripts/crunchyroll-worker.js'),'utf8');
 const gate=worker.indexOf("if(!signIn&&queuedPinEntry&&await queuedPinEntry())");
 const primary=worker.indexOf('session.selectLivePrimary(',gate);
 const claim=worker.indexOf("post('claim', { email, version: workerVersion, ...(pinEntryJobId");
 assert.ok(gate>=0&&gate<primary&&primary<claim);
 const liveProbe=worker.indexOf("({pinEntryJobId}=await post('queue',{version:workerVersion,pinEntry:true}));");
 const wait=worker.indexOf('await checkAccount(findQueuedPinEntry)',liveProbe);
 assert.ok(liveProbe>=0&&liveProbe<wait&&wait<claim);
});


test('homepage deadline boundary falls back once without skipping a notice or verification',async()=>{
 const oldNow=Date.now;
 try{
  for(const mode of ['normal','notice','verification','missing-form']){
   let now=0,url='https://www.crunchyroll.com/discover';const events=[];
   const loc=n=>({filter(){return this},or(other){return loc(n+other.n)},n,count:async()=>n});
   const page={url:()=>url,goto:async address=>{events.push(address);url=address.endsWith('/login')?'https://sso.crunchyroll.com/login':address},
    getByText:()=>loc(mode==='notice'?1:0),getByRole:()=>loc(0),
    locator:selector=>loc(mode!=='missing-form'&&url.includes('sso.')&&selector.includes('type="email"')?1:0)};
   Date.now=()=>now++;
   const run=()=>enterLogin(page,{knownLogin:u=>u.origin==='https://sso.crunchyroll.com'&&u.pathname==='/login',
    verification:async()=>mode==='verification'&&now>=20000,read:x=>x,
    delay:async ms=>{now=now<20000?19999:now+ms},trace:x=>events.push(x)});
   if(mode==='normal')await run();
   else await assert.rejects(run(),mode==='notice'?/CRUNCHYROLL_HOME_LOGIN_MISSING/:mode==='verification'?/VERIFICATION_REQUIRED/:/CRUNCHYROLL_LOGIN_FORM_MISSING/);
   assert.equal(events.filter(x=>x==='https://www.crunchyroll.com/login').length,mode==='normal'||mode==='missing-form'?1:0);
   if(mode==='normal')assert.ok(events.includes('CR_LOGIN_STEP_CONTEXT_READY'));
  }
 }finally{Date.now=oldNow;}
});
