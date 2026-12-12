'use strict';
// Lifecycle control for the owner's development/testing workspace only.
// No production order routing, keepalive, or automatic retry.
const repo='ehsanhabibs/eh-gameshop-node-bot',branch='codespaces-railway-runner-copy';
const expectedName='solid-guide-x5w7q4wgpxx6cx7q';
function createStarter({fetcher=fetch,env=process.env,checkOnly=false}={}){
 let inFlight;
 async function run(){
  const token=(env.EH_CODESPACES_TEST_TOKEN||'').trim(),name=env.EH_CODESPACES_TEST_NAME||expectedName;
  if(!token||name!==expectedName)return {state:'NOT_CONFIGURED'};
  const url='https://api.github.com/user/codespaces/'+encodeURIComponent(name);
  const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10','User-Agent':'EH-Gameshop-Dev-Runner'};
  const call=(suffix='',method='GET')=>fetcher(url+suffix,{method,headers,redirect:'error',signal:AbortSignal.timeout(10000)});
  const failure=(status,stage)=>({state:status===402?'BILLING':[401,403,404].includes(status)?'DENIED':'UNAVAILABLE',reason:status===401?'TOKEN_INVALID':status===403?(stage==='READ'?'READ_FORBIDDEN':'START_FORBIDDEN'):status===404?(stage==='READ'?'CODESPACE_NOT_VISIBLE':'START_NOT_VISIBLE'):status===429?'RATE_LIMIT':status===402?'BILLING':'HTTP_ERROR',stage,httpStatus:status});
  const link='https://'+name+'-8080.app.github.dev';
  try{
   const response=await call();
   if(!response.ok)return failure(response.status,'READ');
   const info=await response.json();
   if(info.name!==name||info.repository?.full_name?.toLowerCase()!==repo)return {state:'DENIED',reason:'WORKSPACE_MISMATCH',stage:'IDENTITY'};
   if(![branch,'refs/heads/'+branch].includes(info.git_status?.ref))return {state:'DENIED',reason:'BRANCH_MISMATCH',stage:'IDENTITY'};
   if(checkOnly)return {state:'READ_OK',reason:'READ_OK',stage:'READ',httpStatus:response.status||200,idleMinutes:Number.isInteger(info.idle_timeout_minutes)?info.idle_timeout_minutes:null};
   if(info.state==='Available')return {state:'AVAILABLE',url:link};
   if(['Starting','Queued','Provisioning','Rebuilding','Updating'].includes(info.state))return {state:'STARTING',url:link};
   if(!['Shutdown','Stopped'].includes(info.state))return {state:'UNAVAILABLE'};
   const started=await call('/start','POST');
   if(started.ok||started.status===304)return {state:'START_ACCEPTED',url:link};
   if(started.status===409)return {state:'STARTING',url:link};
   return failure(started.status,'START');
  }catch{return {state:'UNAVAILABLE',reason:'NETWORK_OR_API_ERROR'};}
 }
 return ()=>{if(!inFlight)inFlight=run().finally(()=>{inFlight=null;});return inFlight;};
}
module.exports={createStarter,startTestCodespace:createStarter(),checkTestCodespace:createStarter({checkOnly:true})};
