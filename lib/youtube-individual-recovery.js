'use strict';

// A process restart is not evidence that an external subscription purchase failed.
// Preserve order and ledger records; flag only nonterminal in-flight individual items.
function recoveryCandidates(requests) {
  const out=[];
  for(const order of Array.isArray(requests)?requests:[]) {
    if(order?.type!=='individual'||order.sandbox||order.isTest)continue;
    if(['Completed','Cancelled','Rejected','Refunded'].includes(order.status))continue;
    for(const item of Array.isArray(order.items)?order.items:[]) {
      if(item.status!=='Processing')continue;
      const marker=item.individualRestartReview;
      if(marker && marker.processingVersion===String(item.updatedAt||item.createdAt||order.createdAt||''))continue;
      out.push({order,item,processingVersion:String(item.updatedAt||item.createdAt||order.createdAt||'')});
    }
  }
  return out;
}
async function recoverOnStartup({data,save,notifyAdmins=async()=>{},now=new Date().toISOString()}) {
  const rows=recoveryCandidates(data.youtubeRequests);
  if(!rows.length)return [];
  const old=rows.map(({item})=>[item,item.individualRestartReview]);
  for(const {item,processingVersion} of rows) item.individualRestartReview={reason:'RESULT_UNKNOWN_AFTER_RESTART',at:now,processingVersion};
  try{await save({strict:true});}catch(error){
    for(const [item,marker] of old){if(marker===undefined)delete item.individualRestartReview;else item.individualRestartReview=marker;}
    throw error;
  }
  const ids=[...new Set(rows.map(({order})=>String(order.id)))];
  await notifyAdmins(ids);
  return ids;
}
function requiresRestartReview(item,order){
  return item?.status==='Processing'&&item.individualRestartReview?.processingVersion===String(item.updatedAt||item.createdAt||order?.createdAt||'');
}
module.exports={recoveryCandidates,recoverOnStartup,requiresRestartReview};
