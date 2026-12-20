'use strict';
const crypto=require('node:crypto');
const closed=s=>['cancelled','canceled','rejected','refunded','void'].includes(String(s||'').toLowerCase());
const cents=n=>Math.round(Number(n||0)*100);
const types=new Set(['SALE_DUE','SALE_REFUND','ORDER_CANCELLATION','PRICE_ADJUSTMENT']);
function reconcile(data,{onlyOrder=null}={}){
 const orders=[...(data.orders||[]),...(data.youtubeRequests||[])].filter(o=>!o.isTest&&!o.sandbox&&o.resellerId&&o.id);
 const ledger=data.ledger||=[],added=[],review=[];
 for(const o of orders){
  if(onlyOrder&&o!==onlyOrder)continue;
  const rid=String(o.resellerId),id=String(o.id),items=o.items||[];
  if(!closed(o.status)&&!(items.length&&items.every(i=>closed(i.status))))continue;
  const rows=ledger.filter(l=>!l.isTest&&!l.sandbox&&String(l.resellerId)===rid&&String(l.orderId)===id);
  const charges=rows.filter(l=>l.type==='SALE_DUE');
  const net=rows.filter(l=>types.has(l.type)).reduce((n,l)=>n+cents(l.debit)-cents(l.credit),0);
  if(net<=0||!charges.length)continue;
  if(charges.length!==1||orders.filter(x=>String(x.resellerId)===rid&&String(x.id)===id).length!==1||rows.some(l=>!types.has(l.type))||net>cents(o.price)||(!onlyOrder&&ledger.some(l=>!l.isTest&&String(l.resellerId)===rid&&l.type==='DUE_ADJUSTMENT'&&cents(l.credit)>0))){review.push({rid,id,net:net/100});continue;}
  const entry={id:'CANCEL-RECON-'+crypto.randomUUID(),resellerId:rid,orderId:id,type:'ORDER_CANCELLATION',debit:0,credit:net/100,balanceDelta:-net/100,createdAt:new Date().toISOString(),note:'Final cancelled order due reversal'};
  ledger.push(entry);added.push(entry);
 }
 return {added,review};
}
module.exports={reconcile,closed};
