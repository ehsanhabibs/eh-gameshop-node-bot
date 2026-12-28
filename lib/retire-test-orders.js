'use strict';
// Retirement deliberately does not release credentials that may still be in use.
// Only positively identified, unfulfilled tests without stock/financial/external references are purged.
function retire(data){
 const rows=[...(data.orders||[]),...(data.youtubeRequests||[])],ledger=data.ledger||[],jobs=data.youtubeFamilyInvites||[],stocks=data.stocks||[];
 const ids=new Set(),blocked=[],refs=[];
 for(const o of rows){
  if(o.isTest!==true)continue;
  const items=o.items||[],itemIds=new Set(items.map(i=>String(i.id)));
  const linked=stocks.some(st=>[st,...(st.profiles||[])].some(p=>p.testOrderId===o.id||itemIds.has(String(p.assignedOrderItemId))||itemIds.has(String(p.reservedForItemId))));
  const relatedLedger=ledger.filter(l=>l.orderId===o.id);
  const reason=rows.filter(x=>x.id===o.id).length!==1?'duplicate order ID':
   !o.id||!Array.isArray(o.items)||items.some(i=>!i.id)?'invalid order identity':
   relatedLedger.some(l=>l.isTest!==true||String(l.resellerId)!==String(o.resellerId))?'unverified ledger ownership':
   linked||items.some(i=>i.stockId||i.stockProfileId||i.deliveryAttempt||i.deliveredAt||i.directDelivery||i.accountEmail||i.accountPassword||!['Pending','Pending Review','Pending Purchase','Awaiting Stock','Manual Delivery','Rejected','Cancelled','Canceled','Expired'].includes(i.status))?'stock or delivery requires review':
   ['Completed','Processing','Accepted'].includes(o.status)||o.paymentVerifiedAt||o.paymentStatus==='Verified'||o.transactionId||o.paymentTransfer?'payment or delivery requires review':
   jobs.some(j=>j.orderId===o.id)|| (data.tickets||[]).some(t=>t.orderId===o.id)?'external job or support reference':
   (data.dueClearanceRequests||[]).some(r=>r.orderId===o.id)?'payment reference':null;
  if(reason){blocked.push({id:o.id,reason});continue;}
  ids.add(o.id);refs.push(...(o.telegramMessages||[]),...items.flatMap(i=>i.telegramMessages||[]));
 }
 const before={orders:data.orders,youtubeRequests:data.youtubeRequests,ledger:data.ledger};
 if(ids.size){
  data.orders=(data.orders||[]).filter(o=>!ids.has(o.id));
  data.youtubeRequests=(data.youtubeRequests||[]).filter(o=>!ids.has(o.id));
  data.ledger=ledger.filter(l=>!ids.has(l.orderId));
 }
 return {removed:ids.size,blocked,refs,rollback(){Object.assign(data,before);}};
}
module.exports={retire};
