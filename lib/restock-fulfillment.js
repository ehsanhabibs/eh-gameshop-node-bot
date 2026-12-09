'use strict';
// Only already-placed, unassigned Auto Delivery items may enter the restock queue.
const domain=require('./domain');
const delivery=require('./customer-delivery');
const direct=require('./direct-delivery');
const sandbox=require('./sandbox-reseller');
const closed=new Set(['Completed','Rejected','Cancelled','Canceled','Refunded']);
function eligible(data,order,item){
 if(!order||!item||order.deliveryMode!=='Auto'||closed.has(order.status))return false;
 const reseller=!!order.resellerId;
 const permitted=reseller?data.resellers?.[String(order.resellerId)]?.active&&(!order.isTest||sandbox.isOrder(order))&&delivery.recipient(order,item)===String(order.resellerId):
  order.source==='customer_telegram'&&order.orderType==='Subscription'&&order.paymentStatus==='Verified'&&!order.isTest&&!order.sandbox&&delivery.recipient(order,item)===String(order.customerId);
 return Boolean(permitted&&order.orderType!=='Free Fire Top-up'&&item.status==='Awaiting Stock'&&!item.stockId&&!item.stockProfileId&&!item.deliveryAttempt&&!item.deliveryError
  &&!item.deliveredAt&&!(item.telegramMessages||[]).some(r=>r.kind==='delivery')
  &&!delivery.error(order,item)&&!direct.kind(item.product||order.product,data));
}
function choice(data,order,item,today){
 if(!eligible(data,order,item))return null;
 const stocks=(data.stocks||[]).slice().sort((a,b)=>String(a.originalExpiry||'').localeCompare(String(b.originalExpiry||''))||String(a.id).localeCompare(String(b.id)));
 for(const stock of stocks){
  if(stock.vpnUnit)continue;
  for(const profile of stock.profiles||[]){
   if(domain.isAvailableProfile(profile)&&!delivery.stockError(order,item,stock,profile,today))return {stock,profile};
  }
 }
 return null;
}
function ordered(data,excludeId){
 return (data.orders||[]).filter(o=>o.id!==excludeId&&!o.isTest&&!o.sandbox&&!sandbox.isOwner(o.resellerId)&&(o.items||[]).some(i=>eligible(data,o,i)))
 .sort((a,b)=>Number(Boolean(a.isTest))-Number(Boolean(b.isTest))||String(a.createdAt||a.date||'').localeCompare(String(b.createdAt||b.date||''))||String(a.id).localeCompare(String(b.id)));
}
function serial(){
 let tail=Promise.resolve();
 return fn=>{const job=tail.then(fn);tail=job.catch(()=>{});return job;};
}
async function fulfill(data,order,{today,assign,deliver,onError=()=>{}}){
 const results=[];
 for(const item of order.items||[]){
  const pick=choice(data,order,item,today());if(!pick)continue;
  try{
   await assign(order,item,pick.stock,pick.profile);
   await deliver(order,item);
   results.push({itemId:item.id,delivered:true});
  }catch(e){
   // The existing durable attempt/reservation remains for admin review if a send is uncertain.
   // Never allocate a second profile or create a second order/ledger entry.
   onError(order,item,e);
   results.push({itemId:item.id,delivered:item.status==='Completed',error:'Delivery requires review'});
  }
 }
 return results;
}
module.exports={eligible,choice,ordered,serial,fulfill};
