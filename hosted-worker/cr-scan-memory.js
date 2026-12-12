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
module.exports={scanMemoryHigh,createScanMemoryGuard,verifiedManageLinks};
