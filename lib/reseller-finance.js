'use strict';
const reports=require('./reports');
const sandbox=require('./sandbox-reseller');
const excluded=o=>o.isTest||['rejected','cancelled','canceled','refunded','void'].includes(String(o.status||'').toLowerCase());
function chargedOrders(data,id){
 const rid=String(id),regular=(data.orders||[]).filter(o=>!excluded(o)&&String(o.resellerId||o.sellerId||'')===rid);
 const seen=new Set(regular.map(o=>String(o.id||o.orderCode)));
 const charged=new Set((data.ledger||[]).filter(x=>!x.isTest&&String(x.resellerId)===rid&&x.type==='SALE_DUE').map(x=>String(x.orderId)));
 const yt=(data.youtubeRequests||[]).filter(o=>!excluded(o)&&String(o.resellerId||'')===rid&&charged.has(String(o.id))&&!seen.has(String(o.id))).map(o=>({...o,product:'YouTube Premium',paymentStatus:o.paymentStatus||'Due',items:(o.items||[]).map(i=>({...i,product:'YouTube Premium',price:Number(o.unitPrice||0)}))}));
 return [...regular,...yt];
}
function financialSummary(data,id,now=new Date()){
 const rid=String(id),today=reports.dateKey(now),orders=chargedOrders(data,rid);
 const ledger=(data.ledger||[]).filter(x=>!x.isTest&&String(x.resellerId)===rid);
 const due=ledger.reduce((n,x)=>n+Number(x.debit||0)-Number(x.credit||0),0);
 const payments=ledger.filter(x=>['FULL_SETTLEMENT','PARTIAL_SETTLEMENT','ADVANCE_PAYMENT','CUSTOMER_PAYMENT_TRANSFER'].includes(x.type));
 const received=payments.reduce((n,x)=>n+Number(x.credit||0),0);
 const sumPayments=pred=>payments.filter(x=>pred(reports.dateKey(x.paymentReceivedAt||x.createdAt))).reduce((n,x)=>n+Number(x.credit||0),0);
 const daily=reports.dailyReport(orders,today),todayLedger=ledger.filter(x=>reports.dateKey(x.createdAt)===today);
 const newDue=todayLedger.filter(x=>x.type==='SALE_DUE').reduce((n,x)=>n+Number(x.debit||0),0);
 const dailyMovement=todayLedger.reduce((n,x)=>n+Number(x.debit||0)-Number(x.credit||0),0);
 const todayOrders=orders.filter(o=>reports.dateKey(o.createdAt||o.date)===today).map(o=>{
  const id=String(o.id||o.orderCode||''),charges=ledger.filter(x=>String(x.orderId||'')===id&&x.type==='SALE_DUE');
  return {id,product:o.productName||o.product||(o.items||[]).map(i=>i.product).filter(Boolean).join(', ')||'Order',quantity:Number(o.quantity)||o.items?.length||1,amount:Number(o.price||0),charged:charges.length>0,status:o.status||'Pending',createdAt:o.createdAt||o.date||null};
 }).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))||String(a.id).localeCompare(String(b.id)));
 const [year,month]=today.split('-').map(Number),monthly=reports.monthlyReport(orders,year,month),lifetime=reports.sums(orders);
 return {id:rid,name:data.resellers?.[rid]?.name||rid,active:Boolean(data.resellers?.[rid]?.active),today,daily:{orders:daily.orders,sales:daily.sales,products:daily.products,received:sumPayments(d=>d===today),newDue,movement:dailyMovement,details:todayOrders},monthly:{orders:monthly.orders,sales:monthly.sales,products:monthly.products,received:sumPayments(d=>d.startsWith(today.slice(0,7)))},lifetime:{orders:lifetime.orders,sales:lifetime.sales},due,received,pendingPayment:(data.dueClearanceRequests||[]).some(x=>String(x.resellerId)===rid&&String(x.status).toLowerCase()==='pending')};
}
function financialRows(data,now=new Date()){
 return Object.keys(data.resellers||{}).map(id=>financialSummary(data,id,now)).sort((a,b)=>b.daily.orders-a.daily.orders||b.daily.sales-a.daily.sales||b.due-a.due||a.name.localeCompare(b.name));
}
function reminderRecipients(data,id=null){
 return financialRows(data).filter(r=>r.active&&!sandbox.isOwner(r.id)&&r.due>0&&!r.pendingPayment&&(!id||String(id)===r.id));
}
module.exports={chargedOrders,financialSummary,financialRows,reminderRecipients};
