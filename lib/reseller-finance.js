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
// Report recognized sale amounts by delivery day, without rewriting financial history.
function dailyNewDue(data,rid,ledger,day){
 const orders=[...(data.orders||[]),...(data.youtubeRequests||[])].filter(o=>!o.isTest&&String(o.resellerId||o.sellerId||'')===rid);
 const map=new Map(orders.map(o=>[String(o.id||o.orderCode||''),o]));
 const groups=new Map();
 for(const row of ledger.filter(x=>x.type==='SALE_DUE')){
  const key=String(row.orderId||'')||row;
  if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);
 }
 const done=x=>['completed','delivered','invited','sent'].includes(String(x||'').toLowerCase());
 const closed=x=>['cancelled','canceled','rejected','refunded','void'].includes(String(x||'').toLowerCase());
 let total=0;
 for(const [key,charges] of groups){
  const order=typeof key==='string'?map.get(key):null;
  if(order&&closed(order.status))continue;
  const gross=charges.reduce((n,x)=>n+Number(x.debit||0)-Number(x.credit||0),0);
  const reversals=typeof key==='string'?ledger.filter(x=>String(x.orderId||'')===key&&['ORDER_CANCELLATION','SALE_REFUND','PRICE_ADJUSTMENT'].includes(x.type)).reduce((n,x)=>n+Number(x.credit||0)-Number(x.debit||0),0):0;
  const net=Math.max(0,gross-reversals);
  if(!net)continue;
  const fallback=charges[0].createdAt||order?.createdAt||order?.date;
  const items=order?.items||[],explicit=items.some(i=>i.status||i.deliveredAt||i.completedAt);
  if(order&&explicit){
   let left=net;
   const delivered=items.filter(i=>!closed(i.status)&&(done(i.status)||(!i.status&&done(order.status)))).map(i=>({amount:Number(i.price??order.unitPrice??(Number(order.price||0)/items.length)),at:i.deliveredAt||i.completedAt||i.purchaseCompletedAt||(i.history||[]).filter(h=>done(h.status)).at(-1)?.at||i.updatedAt||order.completedAt||fallback})).sort((a,b)=>String(a.at||'').localeCompare(String(b.at||'')));
   for(const i of delivered){const amount=Math.min(left,Math.max(0,i.amount||0));left-=amount;if(reports.dateKey(i.at)===day)total+=amount;}
  }else if(!order||!order.status||done(order.status)){
   if(reports.dateKey(order?.deliveredAt||order?.completedAt||fallback)===day)total+=net;
  }
 }
 return Math.round(total*100)/100;
}
function financialSummary(data,id,now=new Date()){
 const rid=String(id),today=reports.dateKey(now),orders=chargedOrders(data,rid);
 const ledger=(data.ledger||[]).filter(x=>!x.isTest&&String(x.resellerId)===rid);
 const due=ledger.reduce((n,x)=>n+Number(x.debit||0)-Number(x.credit||0),0);
 const payments=ledger.filter(x=>['FULL_SETTLEMENT','PARTIAL_SETTLEMENT','ADVANCE_PAYMENT','CUSTOMER_PAYMENT_TRANSFER'].includes(x.type));
 const received=payments.reduce((n,x)=>n+Number(x.credit||0),0);
 const sumPayments=pred=>payments.filter(x=>pred(reports.dateKey(x.paymentReceivedAt||x.createdAt))).reduce((n,x)=>n+Number(x.credit||0),0);
 const daily=reports.dailyReport(orders,today),todayLedger=ledger.filter(x=>reports.dateKey(x.createdAt)===today);
 const newDue=dailyNewDue(data,rid,ledger,today);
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
