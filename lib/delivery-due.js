'use strict';
// Preserve the original authorization ledger; recognize only delivered value in balances.
const done=s=>['completed','delivered','invited','sent'].includes(String(s||'').toLowerCase());
const closed=s=>['cancelled','canceled','rejected','refunded','void'].includes(String(s||'').toLowerCase());
const cents=n=>Math.round(Number(n||0)*100);
const types=new Set(['SALE_DUE','SALE_REFUND','ORDER_CANCELLATION','PRICE_ADJUSTMENT']);
function effectiveRows(data,id){
 const rid=String(id),rows=(data.ledger||[]).filter(r=>!r.isTest&&!r.sandbox&&String(r.resellerId)===rid);
 const orders=new Map(),groups=new Map();
 for(const o of [...data.orders||[],...data.youtubeRequests||[]]){
  if(o.isTest||o.sandbox||String(o.resellerId||o.sellerId||'')!==rid)continue;
  const key=String(o.id||o.orderCode||'');if(!key)continue;
  orders.set(key,orders.has(key)?null:o);
 }
 for(const r of rows){const key=String(r.orderId||'');if(!key)continue;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r);}
 const deductions=new Map();
 for(const [key,entries] of groups){
  const o=orders.get(key),charges=entries.filter(r=>r.type==='SALE_DUE');
  if(!o||charges.length!==1||entries.some(r=>!types.has(r.type)))continue;
  const charge=charges[0],net=entries.reduce((n,r)=>n+cents(r.debit)-cents(r.credit),0);
  if(net<=0)continue;
  const items=o.items||[],explicit=items.some(i=>i.status);
  let recognized=net;
  if(closed(o.status))recognized=0;
  else if(explicit)recognized=items.reduce((n,i)=>n+(done(i.status)||(!i.status&&done(o.status))?Math.max(0,cents(i.price??o.unitPrice??Number(o.price||0)/items.length)):0),0);
  else if(o.status&&!done(o.status))recognized=0;
  const deduction=Math.max(0,net-Math.min(net,recognized));
  if(deduction)deductions.set(charge,deduction);
 }
 return rows.map(r=>deductions.has(r)?{...r,originalDebit:Number(r.debit||0),debit:(cents(r.debit)-deductions.get(r))/100,balanceDelta:(cents(r.debit)-deductions.get(r)-cents(r.credit))/100}:r);
}
function balance(data,id){return effectiveRows(data,id).reduce((n,r)=>n+cents(r.debit)-cents(r.credit),0)/100;}
module.exports={effectiveRows,balance};
