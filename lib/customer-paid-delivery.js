'use strict';
const domain=require('./domain');
const paymentNotice=require('./customer-payment-notice');
const direct=require('./direct-delivery');
const {VALID_EMAIL}=require('./youtube-requests');
const norm=v=>String(v||'').trim().toLowerCase();
function paid(data,o){
 if(!o||o.adminHold||o.resellerId||o.isTest||o.sandbox||o.paymentTransfer||o.orderType!=='Subscription'||o.paymentStatus!=='Verified'||!/^\d{5,20}$/.test(String(o.customerId||''))||!Number.isFinite(Number(o.price))||Number(o.price)<=0||!Number.isFinite(Date.parse(o.paymentVerifiedAt))||!o.paymentVerifiedBy||['Rejected','Cancelled','Canceled','Refunded','Expired'].includes(o.status))return false;
 const credit=require('./customer-payment-credit');if(!credit.valid(data,o))return false;
 if(o.customerCredit&&credit.payable(o)===0)return o.paymentMethod==='Customer Credit'&&!o.transactionId;
 const trx=norm(o.transactionId);
 return trx.length>=5&&!(data.orders||[]).some(x=>x!==o&&norm(x.transactionId)===trx&&['Verified','Paid'].includes(x.paymentStatus))&&!(data.ledger||[]).some(x=>norm(x.transactionId)===trx);
}
function cleanItem(o,i){
 return !!i&&String(i.customerId||o.customerId)===String(o.customerId)&&!i.deliveryAttempt&&!i.deliveryError&&!i.deliveredAt&&!i.stockId&&!i.stockProfileId&&!i.directDelivery&&!i.manualDelivery&&!i.customerNotifiedAt&&!(i.telegramMessages||[]).some(r=>r.kind==='delivery');
}
function accountOrder(data,o){
 return paymentNotice.ready(o)&&paid(data,o)&&['customer_telegram','customer_miniapp',''].includes(o.source||'')&&(!o.deliveryMode||o.deliveryMode==='Auto')&&!['invite','activation','uid'].includes(o.fulfillmentType);
}
function familyEligible(data,o){
 const i=o?.items?.[0];
 return paymentNotice.ready(o)&&paid(data,o)&&o.fulfillmentType==='invite'&&/^youtube(?:\s+premium)?$/i.test(String(o.product||'').trim())&&!/individual|personal|activation/i.test(String(o.packageName||''))&&o.items?.length===1&&i?.fulfillmentType==='invite'&&cleanItem(o,i)&&VALID_EMAIL.test(norm(o.serviceTarget))&&norm(o.serviceTarget)===norm(i.serviceTarget)&&['Manual Delivery','Pending Review','In Progress'].includes(o.status)&&['Manual Delivery','Pending Review'].includes(i.status)&&!(data.youtubeRequests||[]).some(x=>x.id===o.id)&&!(data.youtubeFamilyInvites||[]).some(j=>j.orderId===o.id&&!o.customerFamilyAuto);
}
function prepareFamily(data,o){
 if(o.customerFamilyAuto||!familyEligible(data,o))return false;
 const i=o.items[0];o.customerFamilyAuto=true;o.type='family';o.deliveryMode='Auto';o.status='Pending Review';i.status='Pending Review';i.email=norm(o.serviceTarget);i.replacementCount=0;i.history||=[];return true;
}
function familyPolicy(data,o,adminChatId){
 if(!o?.customerFamilyAuto||!familyEligible(data,o)||norm(o.items[0].email)!==norm(o.serviceTarget))return null;
 return {enabled:true,adminChatId};
}
function finishFamily(o,item,now=new Date()){
 const at=now.toISOString();item.deliveredAt=at;item.customerExpiry=direct.datePlus(domain.todayKey(now),Math.max(1,Number(item.durationDays)||30));item.paymentStatus='Verified';o.completedAt=at;
}
function vpnItem(data,o,i){
 return accountOrder(data,o)&&cleanItem(o,i)&&i.status==='Awaiting Stock'&&direct.kind(i.product||o.product,data)==='vpn';
}
module.exports={paid,cleanItem,accountOrder,familyEligible,prepareFamily,familyPolicy,finishFamily,vpnItem};
