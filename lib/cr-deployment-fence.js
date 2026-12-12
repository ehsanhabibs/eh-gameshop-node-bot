'use strict';
// Deployment fences stop administrative browser operations, not customer orders.
// Running or partially mutated jobs must retain their reservations for review.
function cancelStaleCommands({jobs,stocks,cutoff,mutationPossible,committing=new Set()}){
 const undo=[],changed=[];
 for(const job of Object.values(jobs)){
  if(committing.has(job.id))continue;
  const at=Math.max(Number(job.queuedAt)||0,Number(job.wakeAt)||0,Date.parse(job.createdAt)||0);
  const oldCheck=['queued','running'].includes(job.reviewCheck?.state)&&Number(job.reviewCheck.at)<=cutoff;
  const stale=['queued','running'].includes(job.status)&&at<=cutoff;
  if(!stale&&!oldCheck)continue;
  const old={status:job.status,reason:job.reason,reviewCheck:job.reviewCheck};
  const slots=[];
  if(stale){
   const uncertain=job.status==='running'||Boolean(mutationPossible(job));
   job.status=uncertain?'review':'cancelled';
   job.reason=uncertain?'DEPLOYMENT_INTERRUPTED':'DEPLOYMENT_CANCELLED';
   if(!uncertain)for(const p of stocks.find(s=>s.id===job.stockId)?.profiles||[]){
    if(p.reservedForItemId===job.id){slots.push(p);p.reservedForItemId=null;}
   }
  }
  if(oldCheck)job.reviewCheck={...job.reviewCheck,state:'cancelled',at:cutoff};
  changed.push(job);
  undo.push(()=>{Object.assign(job,old);for(const p of slots)p.reservedForItemId=job.id;});
 }
 return {changed,rollback(){for(const f of undo.reverse())f();}};
}
module.exports={cancelStaleCommands};
