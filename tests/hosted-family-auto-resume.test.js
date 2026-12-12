'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../hosted-worker/gateway.js'),'utf8');
const fn=src.slice(src.indexOf('  function finishFamilySetup('),src.indexOf('  function startFamilyTab('));
function fixture({ready='WORKER_READY',wrong=false,fail=false,changing=false}={}){
 const events=[],child={},setup={child,manager:'sample@example.test',stock:'STK-0008',key:'mock'};
 const run=new Function('setup','child','events','ready','wrong','fail','changing',`
 let pendingFamilySetup=setup,familyManager=wrong?'other@example.test':setup.manager,stockId=setup.stock,familyStatus=ready,exclusiveMode='youtube',exclusiveRun=true,switching=false,shuttingDown=false,modeChanging=changing,familySelecting=false,familyBusy=false,resetHold=true,handoffAt=0,priorityNotice='';
 const exclusiveFile='exclusive',resetHoldFile='reset',familyWindowFile='manual';
 const familyFile=n=>n,writePrivateFile=(name,data)=>{events.push(name);if(fail&&name.includes('last-verified'))throw Error('fixture');};
 const fs={rmSync:n=>events.push('remove:'+n)},console={log(){},warn(){}};
 const loginAttemptFile=()=> 'login-attempt';
 const reportLoginSetup=async(_setup,status)=>{events.push('report:'+status);};
 ${fn}
 const ok=finishFamilySetup(child);return {ok,resetHold,exclusiveMode,pending:!!pendingFamilySetup};`);
 return {result:run(setup,child,events,ready,wrong,fail,changing),events};
}
test('only matching freshly ready worker saves binding and verification then releases hold',()=>{
 const {result,events}=fixture();
 assert.deepEqual(result,{ok:true,resetHold:false,exclusiveMode:'',pending:false});
 assert.deepEqual(events,['youtube-family-chrome','youtube-family-last-verified','remove:exclusive','remove:reset','remove:manual','remove:login-attempt','report:verified']);
});
test('wrong manager, waiting sign in, transitions and failed proof persistence never resume queue',()=>{
 for(const opts of [{wrong:true},{ready:'WAITING_FOR_GOOGLE_SIGN_IN'},{changing:true},{fail:true}]){
  const {result,events}=fixture(opts);assert.equal(result.ok,false);assert.equal(result.resetHold,true);assert.equal(result.pending,true);assert.ok(!events.includes('remove:manual'));
 }
});
test('selection starts verification while keeping worker queue on hold',()=>{
 const a=src.indexOf("if(route==='/youtube-family/select'"),b=src.indexOf("if (route === '/youtube-family/open'",a),route=src.slice(a,b);
 assert.ok(route.indexOf("writePrivateFile(familyWindowFile,'smart:'")<route.indexOf('pendingFamilySetup={manager:next'));
 assert.match(route,/finally\{familySelecting=false;if\(pendingFamilySetup.*startFamilyTab\(true,true\)/);
 assert.match(src,/if \(familyStatus === 'WORKER_READY' && pendingFamilySetup\) \{finishFamilySetup\(setupChild\);\}/);
 assert.match(src,/if\(pendingFamilySetup\)return html\(res,409,'<h1>Google login verification pending/);
});
