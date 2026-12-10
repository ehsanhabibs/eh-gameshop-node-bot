'use strict';
// Interactive, one-shot test for an explicitly selected, already signed-in Chrome tab.
// Run on the machine hosting Chrome; no credentials, stock changes, or background queue.
const {createInterface}=require('node:readline/promises');
const {stdin,stdout}=require('node:process');
const {controller,validName,isPrimePage}=require('./prime-profile-name-worker');
function getChromium(){
 try{return require('../hosted-worker/node_modules/playwright').chromium;}
 catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e;return require('playwright').chromium;}
}
async function main(){
 if(!stdin.isTTY||!stdout.isTTY)throw Error('PRIME_INTERACTIVE_TERMINAL_REQUIRED');
 const endpoint=process.env.PRIME_LOCAL_CDP||'http://127.0.0.1:9222';
 const u=new URL(endpoint);
 if(u.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('PRIME_LOCAL_DEBUG_ENDPOINT_REQUIRED');
 const rl=createInterface({input:stdin,output:stdout});
 let browser;
 try{
  browser=await getChromium().connectOverCDP(endpoint,{timeout:10000});
  const pages=browser.contexts().flatMap(c=>c.pages()).filter(p=>!p.isClosed()&&isPrimePage(p.url()));
  if(pages.length!==1)throw Error('PRIME_OPEN_EXACTLY_ONE_SIGNED_IN_PRIME_VIDEO_TAB');
  const page=pages[0];
  await page.bringToFront();
  console.log('Open tab: '+new URL(page.url()).origin);
  console.log('Visually verify this is your authorized account. Open the profile picker or Manage profiles.');
  const name=(await rl.question('New test profile name: ')).trim();
  if(!validName(name))throw Error('PRIME_INVALID_PROFILE_NAME');
  const consent=await rl.question('Create exactly one profile on this account? Type CREATE: ');
  if(consent!=='CREATE'){console.log('PRIME_CANCELLED');return;}
  const context=page.context();
  const verified=async p=>!p.isClosed()&&p===page&&p.context()===context&&isPrimePage(p.url());
  const run=()=>controller(page,{verifyAccount:verified,report:async event=>console.log('PRIME_STAGE '+event)}).createNamedProfile({name,approved:true});
  let result=await run();
  if(result.reason==='PRIME_ACCOUNT_PIN_REQUIRED'&&!result.submitted){
   console.log('Account PIN required. Enter your PIN yourself in the browser. Never type it into this terminal.');
   const choice=await rl.question('After unlocking and verifying the screen, type CONTINUE (or anything else to stop): ');
   if(choice==='CONTINUE')result=await run();
  }
  console.log(JSON.stringify(result));
  if(result.outcome!=='verified')process.exitCode=2;
 }finally{rl.close();/* Do not close the user's browser or its tabs. */}
}
if(require.main===module)main().then(()=>process.exit(process.exitCode||0)).catch(e=>{console.error(/^PRIME_[A-Z_]+$/.test(e.message)?e.message:'PRIME_TEST_CONNECTION_OR_BROWSER_ERROR');process.exit(1);});
module.exports={main};
