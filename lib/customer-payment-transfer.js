'use strict';
const domain=require('./domain');
const {randomBytes}=require('node:crypto');
const money=v=>{const n=Number(v);if(!Number.isFinite(n)||n<0||n>1e9||Math.abs(n*100-Math.round(n*100))>1e-5)throw Error('Invalid amount.');return Math.round(n*100)};
const key=v=>String(v??'');
const productSignature=o=>(o.items||[]).map(i=>JSON.stringify([domain.normalizeProductKey(i.product||o.product),String(i.packageName||o.packageName||'').trim().toLowerCase(),Number(i.durationDays||0)])).sort().join('|');
function sourceError(data,o){
 if(!o||o.isTest||o.resellerId||o.orderType!=='Subscription'||o.paymentStatus!=='Verified'||o.status!=='Awaiting Stock'||o.paymentTransfer||!o.customerId||!String(o.transactionId||'').trim())return 'Select a verified, undelivered customer subscription with a recorded transaction.';
 if(!(o.items||[]).length||o.items.some(i=>i.status!=='Awaiting Stock'||i.stockId||i.stockProfileId||i.deliveredAt||i.deliveryAttempt||i.directDelivery||i.manualDelivery||i.accountEmail||i.accountPassword||(i.telegramMessages||[]).some(r=>r.kind==='delivery')))return 'The original order has an assignment, delivery attempt or completed item. Review manually.';
 if((data.stocks||[]).some(s=>(s.profiles||[]).some(p=>o.items.some(i=>key(i.id)===key(p.assignedOrderItemId)||key(i.id)===key(p.reservedForItemId)))))return 'Original order still reserves stock.';
 const trx=String(o.transactionId).trim().toLowerCase();
 if((data.ledger||[]).some(x=>String(x.transactionId||'').trim().toLowerCase()===trx)||(data.orders||[]).some(x=>x!==o&&['Verified','Paid'].includes(x.paymentStatus)&&String(x.transactionId||'').trim().toLowerCase()===trx))return 'Payment transaction is already used elsewhere. Review manually.';
 if(money(o.price)<=0)return 'Original payment amount is invalid.';
 return '';
}
function quote(data,sourceId,targetId){
 const source=(data.orders||[]).find(o=>key(o.id)===key(sourceId)),target=(data.orders||[]).find(o=>key(o.id)===key(targetId));
 const issue=sourceError(data,source);if(issue)throw Error(issue);
 if(!target||target.isTest||key(target.resellerId)!==key(source.customerId)||target.status!=='Completed'||!['Due','Partially Paid'].includes(target.paymentStatus)||target.paymentTransfer||!target.items?.length||target.items.some(i=>i.status!=='Completed'||i.deliveryAttempt||!i.deliveredAt)||target.createdAt<source.createdAt||productSignature(source)!==productSignature(target))throw Error('Choose the same customer’s later completed reseller order for the same product, package and quantity.');
 if((data.dueClearanceRequests||[]).some(x=>key(x.resellerId)===key(target.resellerId)&&String(x.status).toLowerCase()==='pending'))throw Error('Resolve pending due payment verification first.');
 const rows=(data.ledger||[]).filter(x=>!x.isTest&&key(x.resellerId)===key(target.resellerId)&&key(x.orderId)===key(target.id));
 if(rows.filter(x=>x.type==='SALE_DUE').length!==1||rows.some(x=>!['SALE_DUE','PRICE_ADJUSTMENT'].includes(x.type)))throw Error('This order has an existing settlement or unsupported ledger entry.');
 const outstanding=rows.reduce((n,x)=>n+money(x.debit||0)-money(x.credit||0),0),due=money(domain.dueForReseller(data,target.resellerId));
 if(outstanding!==money(target.price)||outstanding<=0||outstanding>due)throw Error('Order balance cannot be safely reconciled. Review existing settlements.');
 const payment=money(source.price),applied=Math.min(payment,outstanding);
 return {sourceId:key(source.id),targetId:key(target.id),resellerId:key(target.resellerId),sourcePayment:payment/100,purchaseAmount:money(target.price)/100,applied:applied/100,remainingOrderDue:(outstanding-applied)/100,unappliedPayment:(payment-applied)/100,totalDueAfter:(due-applied)/100,transactionId:source.transactionId};
}
function candidates(data,sourceId){
 const o=(data.orders||[]).find(x=>key(x.id)===key(sourceId));const issue=sourceError(data,o);if(issue)return {eligible:false,reason:issue,choices:[]};
 return {eligible:true,choices:(data.orders||[]).flatMap(t=>{try{return [{...quote(data,sourceId,t.id),product:t.product,createdAt:t.createdAt}]}catch{return []}})};
}
function apply(data,q,actor){
 const nowQuote=quote(data,q.sourceId,q.targetId);if(JSON.stringify(nowQuote)!==JSON.stringify(q))throw Error('Payment or balance changed. Review again.');
 const source=data.orders.find(o=>key(o.id)===q.sourceId),target=data.orders.find(o=>key(o.id)===q.targetId),now=new Date().toISOString();
 const oldSource={...source},oldTarget={...target},oldItems=source.items.map(i=>({...i}));
 const entry={id:'XFER-'+randomBytes(8).toString('hex'),type:'CUSTOMER_PAYMENT_TRANSFER',resellerId:q.resellerId,orderId:q.targetId,sourceOrderId:q.sourceId,debit:0,credit:q.applied,balanceDelta:-q.applied,amount:q.applied,transactionId:q.transactionId,paymentMethod:source.paymentMethod||'',paymentReceivedAt:source.paymentVerifiedAt||source.createdAt,createdAt:now,confirmedBy:key(actor),note:'Verified customer payment applied to previously delivered reseller purchase'};
 source.status='Cancelled';source.cancelReason='Duplicate order; payment transferred';source.cancelledAt=now;source.paymentTransfer={...q,entryId:entry.id,at:now,by:key(actor)};source.history=[...(source.history||[]),{action:'DUPLICATE_ORDER_CANCELLED_PAYMENT_TRANSFERRED',actor:key(actor),details:{targetId:q.targetId,applied:q.applied,unappliedPayment:q.unappliedPayment},at:now}];
 for(const i of source.items){i.status='Cancelled';i.cancelledAt=now;}
 target.paymentTransfer={...q,entryId:entry.id,at:now,by:key(actor)};target.paymentStatus=q.remainingOrderDue===0?'Paid':'Partially Paid';target.appliedPayment=q.applied;target.remainingDue=q.remainingOrderDue;target.history=[...(target.history||[]),{action:'CUSTOMER_PAYMENT_APPLIED',actor:key(actor),details:{sourceId:q.sourceId,applied:q.applied,remainingDue:q.remainingOrderDue},at:now}];
 (data.ledger||=[]).push(entry);
 const restore=(obj,old)=>{for(const k of Object.keys(obj))delete obj[k];Object.assign(obj,old)};
 return {source,target,entry,rollback(){restore(source,oldSource);restore(target,oldTarget);source.items.forEach((i,n)=>restore(i,oldItems[n]));const ix=data.ledger.indexOf(entry);if(ix>=0)data.ledger.splice(ix,1);}};
}
module.exports={sourceError,quote,candidates,apply};
