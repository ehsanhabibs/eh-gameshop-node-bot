'use strict';
// A restart is considered only after sustained pressure AND a continuously idle window.
// Raw cgroup usage includes reclaimable file cache; use working-set pressure when available.
function memoryPressure(read) {
 const num=p=>Number(String(read(p,'utf8')).trim());
 for(const [base,u,l] of [['/sys/fs/cgroup/','memory.current','memory.max'],['/sys/fs/cgroup/memory/','memory.usage_in_bytes','memory.limit_in_bytes']]){
  try {
   const usage=num(base+u),limit=num(base+l);
   if(!Number.isFinite(usage)||usage<0||!Number.isFinite(limit)||limit<=0||limit>=1e13)continue;
   let inactive=null;
   try{const stat=String(read(base+'memory.stat','utf8'));const m=stat.match(/^(?:total_inactive_file|inactive_file)\s+(\d+)$/m);if(m)inactive=Math.min(usage,Number(m[1]));}catch{}
   return {usage,limit,inactive,workingSet:inactive===null?null:usage-inactive,percent:inactive===null?null:100*(usage-inactive)/limit};
  }catch{}
 }
 return null;
}
function createIdleMemoryGuard({threshold=93,idleMs=300000,cooldownMs=3600000}={}){
 let since=null;
 return ({now,pressure,idle,lastRestart=0})=>{
  if(!idle||!Number.isFinite(pressure)||pressure<threshold){since=null;return false;}
  if(since===null)since=now;
  if(now-since<idleMs||now-lastRestart<cooldownMs)return false;
  since=null;return true;
 };
}
module.exports={memoryPressure,createIdleMemoryGuard};
