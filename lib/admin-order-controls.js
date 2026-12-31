'use strict';
// Admin lifecycle controls. Keep underlying order/payment state intact on Hold.
// Financial cancellation delegates to existing verified cancellation helpers.
const sandbox=require('./sandbox-reseller');
const credit=require('./customer-payment-credit');
const reseller=require('./reseller-cancel-restock');
const closed=new Set(['Completed','Rejected','Cancelled','Canceled','Refunded','Expired','Replaced','Partially Completed']);
const busyStates=new Set(['sending','cancelling','cancel_queued','cancel_review','review','sent']);
function lookup(data,id){
 const matches=[...(data.orders||[]),...(data.youtubeRequests||[])].filter(o=>String(o.id)===String(id));
 if(matches.length!==1||matches[0].isTest||matches[0].sandbox||sandbox.isOrder(matches[0]))throw Error('Unique production order required.');
 return matches[0];
}
function checkHold(data,o){
 if(closed.has(o.status)||!o.items?.length||o.items.some(i=>closed.has(i.status)||i.deliveryAttempt||i.deliveryError||i.deliveredAt||i.stockId||i.stockProfileId||i.purchaseCompletedAt))throw Error('Closed, assigned, partially delivered or uncertain order. Review before holding.');
 const ids=new Set(o.items.map(i=>String(i.id)));
 if((data.stocks||[]).some(s=>[s,...(s.profiles||[])].some(p=>[p.assignedOrderItemId,p.reservedForItemId].some(v=>v&&ids.has(String(v))))))throw Error('Stock already assigned or reserved. Resolve delivery before holding.');
 if((data.youtubeFamilyInvites||[]).some(j=>j.orderId===o.id&&busyStates.has(j.state)))throw Error('Invitation already sent or under review. Resolve its status first.');
}
function hold(data,o,actor,on,at=new Date().toISOString()){
 if(on){checkHold(data,o);if(o.adminHold)return false;o.adminHold={by:String(actor),at};}
 else{if(!o.adminHold)return false;if(closed.has(o.status))throw Error('Closed order cannot resume.');if((data.youtubeFamilyInvites||[]).some(j=>j.orderId===o.id&&['cancel_queued','cancelling','cancel_review'].includes(j.state)))throw Error('Invitation cancellation is unresolved. Wait for Google verification before resuming.');delete o.adminHold;}
 o.history=[...(o.history||[]),{action:on?'ORDER_HOLD':'ORDER_RESUMED',actor:String(actor),at}];return true;
}
function isFamily(o){return o.type==='family'&&(o.customerFamilyAuto===true||o.resellerId||o.source==='reseller_telegram');}
function unpaidError(data,o){
 if(closed.has(o.status)||o.resellerId||o.paymentStatus!=='Pending'||o.transactionId||o.paymentSubmittedAt||o.paymentVerifiedAt||o.paymentTransfer||o.customerCredit||o.customerCreditIssued||!o.items?.length||o.items.some(i=>closed.has(i.status)||i.paymentStatus!=='Pending'||i.deliveryAttempt||i.deliveryError||i.deliveredAt||i.stockId||i.stockProfileId||i.purchaseCompletedAt||i.accountEmail||i.accountPassword||i.directDelivery||i.manualDelivery||(i.telegramMessages||[]).some(r=>r.kind==='delivery')))return 'Order is not an unsubmitted, undelivered payment. Review before cancellation.';
 const ids=new Set(o.items.map(i=>String(i.id)));
 if((data.stocks||[]).some(s=>[s,...(s.profiles||[])].some(p=>[p.assignedOrderItemId,p.reservedForItemId].some(v=>v&&ids.has(String(v)))))||(data.youtubeFamilyInvites||[]).some(j=>j.orderId===o.id)||(data.ledger||[]).some(l=>l.orderId===o.id))return 'Stock, invitation or financial link exists. Review manually.';
 return '';
}
function plan(data,o,today){
 if(o.customerCreditIssued)throw Error('Previous payment already credited.');
 if(isFamily(o)&&!closed.has(o.status))return {kind:'family'};
 if(o.resellerId){
  if(!(data.orders||[]).includes(o))throw Error('Use the existing YouTube request cancellation flow.');
  const q=reseller.quote(data,o.id,today);if(q.secured||q.assignments.length)throw Error('Assigned or delivered order: use existing cancellation and access-revocation flow.');
  return {kind:'reseller',q};
 }
 if(o.paymentStatus==='Verified'){
  const err=credit.sourceError(data,o);if(err)throw Error(err);
  return {kind:'credit',signature:JSON.stringify([o.id,o.status,o.price,o.transactionId,o.paymentStatus,o.customerId,o.items.map(i=>[i.id,i.status])])};
 }
 const error=unpaidError(data,o);if(error)throw Error(error);
 return {kind:'unpaid',signature:JSON.stringify([o.id,o.status,o.price,o.paymentStatus,o.items.map(i=>[i.id,i.status])])};
}
function apply(data,o,p,actor,today){
 const current=plan(data,o,today);if(JSON.stringify(current)!==JSON.stringify(p))throw Error('Order changed. Reopen confirmation.');
 if(p.kind==='family')throw Error('Family cancellation must use verified invitation workflow.');
 if(p.kind==='reseller'){const r=reseller.apply(data,p.q,actor,today,false);delete r.order.adminHold;return r;}
 if(p.kind==='credit'){credit.issue(data,o,actor);return {order:o,credit:true};}
 const at=new Date().toISOString();o.status='Cancelled';o.paymentStatus='Cancelled';o.cancelledAt=at;o.cancelledBy=String(actor);o.cancelReason='ADMIN_UNPAID_CANCELLED';delete o.adminHold;
 for(const i of o.items){i.status='Cancelled';i.paymentStatus='Cancelled';i.cancelledAt=at;}
 o.history=[...(o.history||[]),{action:'ORDER_CANCELLED_UNPAID',actor:String(actor),at}];return {order:o};
}
module.exports={lookup,checkHold,hold,isFamily,plan,apply};
