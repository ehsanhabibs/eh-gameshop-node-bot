'use strict';
const {memoryPressure}=require('./memory-guard');
const mib=n=>Math.round(n/1048576);
// Prefer working set; raw usage also includes reclaimable cache.
function scanMemoryHigh(m){
 if(!m||!Number.isFinite(m.limit)||m.limit<=0)return false;
 const raw=100*m.usage/m.limit,working=m.workingSet==null?raw:100*m.workingSet/m.limit;
 return working>=75||(raw>=90&&working>=65);
}
function createScanMemoryGuard({read,wait,collect=async()=>{},now=Date.now,maxWaitMs=10000,report=()=>{}}){
 return async()=>{
  const start=now();let m=memoryPressure(read);
  if(!scanMemoryHigh(m))return;
  report('WAIT',mib(m.usage),mib(m.limit));
  await Promise.race([Promise.resolve().then(collect).catch(()=>{}),wait(2000)]);
  for(let tries=0;tries<20;tries++){
   m=memoryPressure(read);
   if(!scanMemoryHigh(m)){report('RESUME',m?mib(m.usage):0,m?mib(m.limit):0);return;}
   if(now()-start>=maxWaitMs)break;
   await wait(500);
  }
  throw Error('SCAN_MEMORY_PRESSURE');
 };
}
// Only accept complete, exact one-to-one links from the visible manage page.
function verifiedManageLinks(names,rows,origin){
 if(!Array.isArray(names)||!Array.isArray(rows)||names.length<1||names.length>5||new Set(names).size!==names.length||rows.length!==names.length)return null;
 const routes=[];
 for(const name of names){
  const match=rows.filter(row=>row.name===name);
  if(match.length!==1||typeof match[0].href!=='string'||!match[0].href)return null;
  try{
   const u=new URL(match[0].href,origin);
   if(u.origin!==origin||u.search||u.hash||!/^\/profiles\/manage\/[\w-]{1,128}$/.test(u.pathname))return null;
   routes.push({name,route:u.pathname});
  }catch{return null;}
 }
 return new Set(routes.map(p=>p.route)).size===routes.length?routes:null;
}
// Each segment uses a separate, recycled page in the same authenticated context.
// Partial observations are never sent to the bot, including on interrupted scans.
async function recycledSnapshot(expected,read,report=()=>{}){
 const fail=()=>{throw Error('INCOMPLETE_PROFILE_SNAPSHOT');};
 const validNames=names=>Array.isArray(names)&&names.length>=1&&names.length<=5&&names.every(n=>typeof n==='string'&&n.trim()===n&&n.length>0&&n.length<=60)&&new Set(names).size===names.length;
 if(await read('email')!==expected)throw Error('ACCOUNT_EMAIL_MISMATCH');
 const names=await read('list');
 if(!validNames(names))fail();
 report('LIST',names.length);
 const profiles=[];
 for(const name of names){
  const row=await read('identity',name,profiles.length+1);
  if(!row||typeof row.primary!=='boolean'||!/^\/profiles\/manage\/[\w-]{1,128}$/.test(row.route)||profiles.some(p=>p.route===row.route))fail();
  profiles.push({name,route:row.route,primary:row.primary});
  report('IDENTITY',profiles.length,names.length);
 }
 const finalNames=await read('list');
 if(!validNames(finalNames)||JSON.stringify([...names].sort())!==JSON.stringify([...finalNames].sort())||profiles.filter(p=>p.primary).length!==1)fail();
 if(await read('email')!==expected)throw Error('ACCOUNT_EMAIL_MISMATCH');
 return {email:expected,profiles};
}
// Retry only an ordinary profile-selection prompt; never ignore email verification.
async function readScanEmail(read,restore,check=async()=>{}){
 try{return await read();}
 catch(error){
  if(error?.message!=='CRUNCHYROLL_PROFILE_SELECTION_REQUIRED')throw error;
  await check();
  const email=await restore();
  await check();
  return email;
 }
}
module.exports={scanMemoryHigh,createScanMemoryGuard,verifiedManageLinks,recycledSnapshot,readScanEmail};
