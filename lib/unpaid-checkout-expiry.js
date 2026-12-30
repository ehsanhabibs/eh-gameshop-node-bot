'use strict';
const {recordOrderEvent}=require('./order-support');
const PAYMENT_WINDOW_MINUTES=30;
const PAYMENT_WINDOW_MS=PAYMENT_WINDOW_MINUTES*60*1000;
const cancelling=new WeakSet();
const OPEN_STATUSES=new Set(['Pending','Awaiting Stock','Pending Purchase']);
const evidence=o=>Boolean(o.transactionId||o.paymentSubmittedAt||o.paymentVerifiedAt||o.paymentVerifiedBy||o.paymentTransfer||o.deliveredAt||o.assignedAt||o.stockId||o.stockProfileId||o.deliveryAttempt);
function candidate(order){
 return Boolean(order&&!order.customerCreditReleasedAt&&order.source==='customer_telegram'&&!order.resellerId&&!order.isTest&&!order.sandbox&&order.paymentStatus==='Pending'&&OPEN_STATUSES.has(order.status)&&!evidence(order)&&Array.isArray(order.items)&&order.items.length&&order.items.every(i=>OPEN_STATUSES.has(i.status)&&i.paymentStatus==='Pending'&&!evidence(i)&&!i.accountEmail&&!i.accountPassword&&!i.reservedForItemId&&!i.assignedOrderItemId&&!(i.telegramMessages||[]).some(r=>r.kind==='delivery')));
}
function deadline(order){
 const created=Date.parse(order?.createdAt);
 return Number.isFinite(created)?created+PAYMENT_WINDOW_MS:NaN;
}
function expired(order,now=Date.now()){const end=deadline(order);return candidate(order)&&Number.isFinite(end)&&now>=end;}
function resumable(order,now=Date.now()){return candidate(order)&&!expired(order,now);}
function cancelExpired(order,now=Date.now()){
 if(!expired(order,now))return false;
 const at=new Date(now).toISOString();
 order.preExpiryStatus=order.status;order.status='Cancelled';order.paymentStatus='Expired';order.cancelledAt=at;order.cancelledBy='system';order.cancelReason='UNPAID_CHECKOUT_TIMEOUT';
 for(const item of order.items){item.preExpiryStatus=item.status;item.status='Cancelled';item.paymentStatus='Expired';}
 recordOrderEvent(order,'UNPAID_CHECKOUT_EXPIRED','system',{paymentWindowMinutes:PAYMENT_WINDOW_MINUTES},at);
 return true;
}
// A late claim supplies the original transaction ID for normal verification; it is not proof of payment.
function lateClaimable(order){
 return Boolean(order&&!order.customerCreditReleasedAt&&order.source==='customer_telegram'&&!order.resellerId&&!order.isTest&&!order.sandbox&&!cancelling.has(order)&&order.status==='Cancelled'&&order.paymentStatus==='Expired'&&order.cancelReason==='UNPAID_CHECKOUT_TIMEOUT'&&OPEN_STATUSES.has(order.preExpiryStatus)&&!evidence(order)&&(order.paymentMethodAuto===true||['bKash','Nagad','Rocket'].includes(order.nativePaymentMethod))&&Array.isArray(order.items)&&order.items.length&&order.items.every(i=>i.status==='Cancelled'&&i.paymentStatus==='Expired'&&OPEN_STATUSES.has(i.preExpiryStatus)&&!evidence(i)&&!i.accountEmail&&!i.accountPassword&&!i.reservedForItemId&&!i.assignedOrderItemId&&!(i.telegramMessages||[]).some(r=>r.kind==='delivery')));
}
function reopenForPaymentClaim(data,order,actor,now=Date.now()){
 if(!lateClaimable(order)||hasFinancialOrStockLinks(data,order))return false;
 const previousCancellation=order.cancelledAt;
 order.status=order.preExpiryStatus;order.paymentStatus='Pending';
 delete order.cancelReason;delete order.cancelledAt;delete order.cancelledBy;delete order.preExpiryStatus;
 for(const item of order.items){item.status=item.preExpiryStatus;item.paymentStatus='Pending';delete item.preExpiryStatus;}
 recordOrderEvent(order,'EXPIRED_CHECKOUT_PAYMENT_CLAIM',actor,{previousCancellation},new Date(now).toISOString());
 return true;
}
function hasFinancialOrStockLinks(data,order){
 const ids=new Set((order.items||[]).map(i=>String(i.id||'')).filter(Boolean));
 return (data.ledger||[]).some(l=>String(l.orderId)===String(order.id))||(data.stocks||[]).some(s=>(s.profiles||[]).some(p=>[p.reservedForItemId,p.assignedOrderItemId].some(id=>id&&ids.has(String(id)))));
}
async function sweep(data,{save,now=Date.now,sync=async()=>{},log=()=>{}}){
 const changed=[];
 for(const order of data.orders||[]){
  if(!expired(order,now())||hasFinancialOrStockLinks(data,order))continue;
  const before={...order,history:order.history?[...order.history]:undefined,items:order.items.map(i=>({...i}))};
  if(cancelExpired(order,now())){cancelling.add(order);changed.push({order,before});}
 }
 if(!changed.length)return 0;
 try{await save({strict:true});}catch(error){
  for(const {order,before} of changed){
   for(const key of Object.keys(order))if(!Object.hasOwn(before,key))delete order[key];
   Object.assign(order,before);cancelling.delete(order);
  }
  throw error;
 }
 for(const {order} of changed)cancelling.delete(order);
 for(const {order} of changed){try{await sync(order);}catch{log('UNPAID_CHECKOUT_STATUS_SYNC_FAILED',order.id);}}
 return changed.length;
}
module.exports={PAYMENT_WINDOW_MINUTES,PAYMENT_WINDOW_MS,candidate,deadline,expired,resumable,cancelExpired,lateClaimable,reopenForPaymentClaim,sweep};
