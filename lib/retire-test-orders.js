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

// Explicitly authorized cleanup of dedicated sandbox YouTube records.
// Does not claim to cancel external Google invitations or release live-manager capacity.
function retireYoutube(data){
 const sandbox=require('./sandbox-reseller'),rows=data.youtubeRequests||[],all=[...(data.orders||[]),...rows],jobs=data.youtubeFamilyInvites||[],ledger=data.ledger||[],tickets=data.tickets||[],managers=data.youtubeFamilyManagers||[];
 const ids=new Set(),removedJobs=new Set(),removedTickets=new Set(),itemIds=new Set(),refs=[],blocked=[];
 for(const o of rows){
  if(o.isTest!==true||!sandbox.isOwner(o.resellerId)||!['family','individual'].includes(o.type))continue;
  const items=o.items||[],keys=new Set(items.map(i=>String(i.id))),related=jobs.filter(j=>j.orderId===o.id),charges=ledger.filter(l=>l.orderId===o.id),linkedTickets=tickets.filter(t=>t.orderId===o.id);
  const reason=!o.id||!Array.isArray(o.items)||items.some(i=>!i.id)||all.filter(a=>a.id===o.id).length!==1?'ambiguous test identity':
   (data.stocks||[]).some(st=>[st,...(st.profiles||[])].some(p=>p.testOrderId===o.id||keys.has(String(p.assignedOrderItemId))||keys.has(String(p.reservedForItemId))))||items.some(i=>i.stockId||i.stockProfileId||i.accountEmail||i.accountPassword)?'real stock reference':
   charges.some(l=>l.isTest!==true||!sandbox.isOwner(l.resellerId))||o.paymentVerifiedAt||o.paymentStatus==='Verified'||o.transactionId||o.paymentTransfer||(data.dueClearanceRequests||[]).some(r=>r.orderId===o.id)?'unverified financial reference':
   linkedTickets.some(t=>!sandbox.isOwner(t.customerId))?'non-test support owner':
   related.some(j=>!keys.has(String(j.itemId))||j.source!=='sandbox_live'&&!['failed','cancelled'].includes(j.state))?'unverified invitation ownership':
   related.some(j=>['sending','cancelling'].includes(j.state))?'worker currently processing':
   related.some(j=>['review','sent','cancel_queued','cancel_review'].includes(j.state)&&!managers.some(m=>m.email===j.manager&&m.testOnly===true))?'production manager invitation requires reconciliation':null;
  if(reason){blocked.push({id:o.id,reason});continue;}
  ids.add(o.id);for(const k of keys)itemIds.add(k);
  refs.push(...(o.telegramMessages||[]),...items.flatMap(i=>i.telegramMessages||[]));
  for(const t of linkedTickets){removedTickets.add(t);refs.push(...(t.telegramMessages||[]));}
  for(const j of related){removedJobs.add(j);if(Number.isInteger(j.testNoticeMessageId)&&j.adminChatId)refs.push({chatId:j.adminChatId,messageId:j.testNoticeMessageId});if(j.source==='sandbox_live'&&o.sandbox===true&&Number.isInteger(j.progressMessageId))refs.push({chatId:sandbox.UID,messageId:j.progressMessageId});}
 }
 const previous={youtubeRequests:data.youtubeRequests,youtubeFamilyInvites:data.youtubeFamilyInvites,ledger:data.ledger,tickets:data.tickets,youtubeAdminSelections:data.youtubeAdminSelections,youtubeFamilyManagers:data.youtubeFamilyManagers};
 const account=data.resellers?.[sandbox.UID],oldPolicy=account?.youtubeFamilyLiveTest,policyDisabled=oldPolicy?.enabled===true;
 if(policyDisabled)account.youtubeFamilyLiveTest={...oldPolicy,enabled:false,repeat:false};
 if(ids.size){
  data.youtubeRequests=rows.filter(o=>!ids.has(o.id));data.youtubeFamilyInvites=jobs.filter(j=>!removedJobs.has(j));data.ledger=ledger.filter(l=>!ids.has(l.orderId));data.tickets=tickets.filter(t=>!removedTickets.has(t));
  data.youtubeAdminSelections=Object.fromEntries(Object.entries(data.youtubeAdminSelections||{}).filter(([k])=>!ids.has(k.split(':').at(-1))).map(([k,v])=>[k,Array.isArray(v)?v.filter(id=>!ids.has(id)&&!itemIds.has(id)):v]));
  // Retain conservative physical occupancy for dedicated test managers; only a verified Google scan may reduce it.
  data.youtubeFamilyManagers=managers.map(m=>{if(!m.testOnly)return m;const n=[...removedJobs].filter(j=>j.manager===m.email&&['review','sent','cancel_queued','cancel_review'].includes(j.state)&&!j.reviewCapacityReleasedAt).length;return n?{...m,initialUsed:Math.min(5,Math.max(0,Number(m.initialUsed)||0)+n)}:m;});
 }
 return {removed:ids.size,jobsRemoved:removedJobs.size,ticketsRemoved:removedTickets.size,policyDisabled,blocked,refs,rollback(){Object.assign(data,previous);if(policyDisabled)account.youtubeFamilyLiveTest=oldPolicy;}};
}
module.exports={retire,retireYoutube};

