'use strict';
const domain=require('./domain');
const delivery=require('./customer-delivery');
const direct=require('./direct-delivery');
const closed=new Set(['Completed','Rejected','Cancelled','Canceled','Refunded','Expired','Replaced','Void']);
const key=v=>String(v??'');
function eligible(data,o,i){
 if(!o||!i||o.isTest||i.isTest||o.deliveryMode!=='Auto'||!o.resellerId||!data.resellers?.[key(o.resellerId)]?.active||closed.has(o.status)||!['Due','Paid','Verified','Partially Paid'].includes(o.paymentStatus)||direct.kind(i.product||o.product,data)||o.orderType==='Free Fire Top-up')return false;
 if(!['Awaiting Stock','Processing'].includes(i.status)||i.deliveryAttempt||i.autoQueueReview||i.deliveryError||i.deliveredAt||i.deliverySnapshot||i.directDelivery||i.manualDelivery||i.profileReleasedAt||(i.telegramMessages||[]).some(r=>r.kind==='delivery'))return false;
 if(delivery.error(o,i)||delivery.recipient(o,i)!==key(o.resellerId))return false;
 // Never resume an arbitrary old reservation. Only assignments recorded by this queue are safe to resume.
 if(i.stockId||i.stockProfileId||i.accountEmail||i.accountPassword||i.customerValidityPending)return i.autoQueueAssigned===true&&!!i.stockId&&!!i.stockProfileId;
 return !(data.stocks||[]).some(s=>(s.profiles||[]).some(p=>key(p.assignedOrderItemId)===key(i.id)||key(p.reservedForItemId)===key(i.id)));
}
function pick(data,o,i,today=domain.todayKey()){
 if(!eligible(data,o,i))return null;
 const stocks=(data.stocks||[]).slice().sort((a,b)=>key(a.originalExpiry).localeCompare(key(b.originalExpiry))||key(a.id).localeCompare(key(b.id)));
 for(const stock of stocks)for(const profile of stock.profiles||[]){
  if(i.autoQueueAssigned===true&&(key(stock.id)!==key(i.stockId)||key(profile.id)!==key(i.stockProfileId)))continue;
  if(!delivery.stockError(o,i,stock,profile,today))return {stock,profile};
 }
 return null;
}
function pending(data){return (data.orders||[]).filter(o=>o.items?.some(i=>eligible(data,o,i))).slice().sort((a,b)=>(Date.parse(a.createdAt)||0)-(Date.parse(b.createdAt)||0)||key(a.id).localeCompare(key(b.id)));}
module.exports={eligible,pick,pending};
