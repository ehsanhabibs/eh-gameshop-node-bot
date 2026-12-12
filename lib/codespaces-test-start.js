'use strict';
// Lifecycle control for the owner's development/testing workspace only.
// No production order routing, keepalive, or automatic retry.
const repo='ehsanhabibs/eh-gameshop-node-bot',branch='codespaces-railway-runner-copy';
const expectedName='solid-guide-x5w7q4wgpxx6cx7q';
function createStarter({fetcher=fetch,env=process.env}={}){
 let inFlight;
 async function run(){
  const token=env.EH_CODESPACES_TEST_TOKEN||'',name=env.EH_CODESPACES_TEST_NAME||expectedName;
  if(!token||name!==expectedName)return {state:'NOT_CONFIGURED'};
  const url='https://api.github.com/user/codespaces/'+encodeURIComponent(name);
  const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10','User-Agent':'EH-Gameshop-Dev-Runner'};
  const call=(suffix='',method='GET')=>fetcher(url+suffix,{method,headers,redirect:'error',signal:AbortSignal.timeout(10000)});
  const failure=status=>({state:status===402?'BILLING':[401,403,404].includes(status)?'DENIED':'UNAVAILABLE'});
  const link='https://'+name+'-8080.app.github.dev';
  try{
   const response=await call();
   if(!response.ok)return failure(response.status);
   const info=await response.json();
   if(info.name!==name||info.repository?.full_name?.toLowerCase()!==repo||info.git_status?.ref!==branch)return {state:'DENIED'};
   if(info.state==='Available')return {state:'AVAILABLE',url:link};
   if(['Starting','Queued','Provisioning','Rebuilding','Updating'].includes(info.state))return {state:'STARTING',url:link};
   if(!['Shutdown','Stopped'].includes(info.state))return {state:'UNAVAILABLE'};
   const started=await call('/start','POST');
   if(started.ok||started.status===304)return {state:'START_ACCEPTED',url:link};
   if(started.status===409)return {state:'STARTING',url:link};
   return failure(started.status);
  }catch{return {state:'UNAVAILABLE'};}
 }
 return ()=>{if(!inFlight)inFlight=run().finally(()=>{inFlight=null;});return inFlight;};
}
module.exports={createStarter,startTestCodespace:createStarter()};
