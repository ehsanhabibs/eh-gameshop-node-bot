'use strict';
const {randomBytes}=require('node:crypto');
const {isYoutubeRequestId}=require('./short-ids');
const ts=v=>{const n=Date.parse(v||'');return Number.isFinite(n)?n:0};
const closed=o=>['rejected','cancelled','canceled','refunded','void'].includes(String(o?.status||'').toLowerCase());
function purchaseTimes(data){
 const result=new Map();
 for(const o of [...(data.orders||[]),...(data.youtubeRequests||[])]){
  if(o.isTest||closed(o)||!o.resellerId||!(Number(o.price)>0))continue;
  const id=String(o.resellerId),at=ts(o.createdAt||o.date);
  if(at>(result.get(id)||0))result.set(id,at);
 }
 return result;
}
function directoryRows(data,mode='recent'){
 const times=purchaseTimes(data);
 return Object.entries(data.resellers||{}).filter(([,r])=>!r.removedAt).sort(([a,x],[b,y])=>{
  const ax=times.get(a)||0,bx=times.get(b)||0,aj=ts(x.createdAt),bj=ts(y.createdAt);
  const score=(p,j)=>mode==='purchase'?p:mode==='newest'?j:Math.max(p,j);
  return score(bx,bj)-score(ax,aj)||bj-aj||String(x.name||a).localeCompare(String(y.name||b))||a.localeCompare(b);
 });
}
const cents=v=>{const n=Number(v);if(!Number.isFinite(n)||n<0||n>1e9||Math.abs(n*100-Math.round(n*100))>1e-5)throw Error('Invalid price or amount. Use at most two decimals.');return Math.round(n*100)};
const idOf=o=>String(o.id);
function findOrder(data,rid,id){
 const matches=[...(data.orders||[]),...(data.youtubeRequests||[])].filter(o=>idOf(o)===String(id)&&String(o.resellerId)===String(rid)&&!o.isTest);
 if(matches.length!==1)throw Error('Order not found or ambiguous.');
 return matches[0];
}
function groupsFor(order){
 if(closed(order)||['paid','verified','completed','refunded','partially paid'].includes(String(order.paymentStatus||'').toLowerCase()))throw Error('Paid or closed orders require manual review.');
 const items=order.items||[];if(!items.length||items.some(closed))throw Error('Orders with closed or missing items require manual review.');
 const yt=isYoutubeRequestId(order.id)&&['family','individual'].includes(order.type);
 if(yt){const unit=cents(order.unitPrice);if(!unit||unit*items.length!==cents(order.price))throw Error('Request price does not match its items.');return [{product:'YouTube Premium',packageName:order.type==='family'?'Family Invite':'Individual',unit:unit/100,ids:items.map(i=>String(i.id)),youtube:true}];}
 if(items.some(i=>!i.id||['paid','verified','completed','refunded','partially paid'].includes(String(i.paymentStatus||'').toLowerCase())))throw Error('Paid items require manual review.');
 if(new Set(items.map(i=>String(i.id))).size!==items.length||items.reduce((n,i)=>n+cents(i.price),0)!==cents(order.price))throw Error('Order total does not match its items.');
 const map=new Map();
 for(const i of items){const product=String(i.product||order.product||'Product'),packageName=String(i.packageName||order.packageName||'Standard'),unit=cents(i.price)/100,key=JSON.stringify([product,packageName,unit]);if(unit<=0)continue;const g=map.get(key)||{product,packageName,unit,ids:[],youtube:false};g.ids.push(String(i.id));map.set(key,g);}
 return [...map.values()];
}
function ledgerFor(data,order){
 const rows=(data.ledger||[]).filter(x=>!x.isTest&&String(x.resellerId)===String(order.resellerId)&&String(x.orderId)===idOf(order));
 if(rows.filter(x=>x.type==='SALE_DUE').length!==1||rows.some(x=>!['SALE_DUE','PRICE_ADJUSTMENT'].includes(x.type)))throw Error('Order has a payment or an unsupported ledger entry. Review manually.');
 if(rows.reduce((n,x)=>n+cents(x.debit||0)-cents(x.credit||0),0)!==cents(order.price))throw Error('Order and ledger totals do not match. Review manually.');
 return rows;
}
function eligibleOrders(data,rid){
 return [...(data.orders||[]),...(data.youtubeRequests||[])].filter(o=>!o.isTest&&String(o.resellerId)===String(rid)).filter(o=>{try{return groupsFor(o).length>0&&ledgerFor(data,o).length>0}catch{return false}}).sort((a,b)=>ts(b.createdAt||b.date)-ts(a.createdAt||a.date));
}
function quoteAdjustment(data,rid,id,group,newPrice){
 const order=findOrder(data,rid,id),groups=groupsFor(order),g=groups.find(x=>JSON.stringify(x)===JSON.stringify(group));if(!g)throw Error('Order changed. Reopen and select again.');
 ledgerFor(data,order);
 const next=cents(newPrice),old=cents(g.unit);if(next<=0||next>=old)throw Error('Enter a positive price lower than the current unit price.');
 const delta=(old-next)*g.ids.length;
 const due=(data.ledger||[]).filter(x=>!x.isTest&&String(x.resellerId)===String(rid)).reduce((n,x)=>n+cents(x.debit||0)-cents(x.credit||0),0);
 if(delta>due)throw Error('Reduction exceeds outstanding due. Paid balances require manual review.');
 if((data.dueClearanceRequests||[]).some(x=>String(x.resellerId)===String(rid)&&String(x.status).toLowerCase()==='pending'))throw Error('Resolve the pending payment request before adjusting prices.');
 return {id:idOf(order),rid:String(rid),group:g,oldTotal:cents(order.price)/100,newTotal:(cents(order.price)-delta)/100,newPrice:next/100,reduction:delta/100,dueBefore:due/100,dueAfter:(due-delta)/100};
}
function applyAdjustment(data,q,adminId){
 const current=quoteAdjustment(data,q.rid,q.id,q.group,q.newPrice);
 if(JSON.stringify(current)!==JSON.stringify(q))throw Error('Price or balance changed. Reopen and confirm again.');
 const order=findOrder(data,q.rid,q.id),now=new Date().toISOString(),items=order.items.filter(i=>q.group.ids.includes(String(i.id)));
 const snapshot={price:order.price,unitPrice:order.unitPrice,originalPrice:order.originalPrice,priceAdjustments:order.priceAdjustments,items:items.map(i=>({i,price:i.price,originalPrice:i.originalPrice}))};
 const entry={id:'ADJ-'+randomBytes(8).toString('hex'),resellerId:q.rid,orderId:q.id,type:'PRICE_ADJUSTMENT',debit:0,credit:q.reduction,balanceDelta:-q.reduction,amount:q.reduction,createdAt:now,confirmedBy:String(adminId),note:'Admin price reduction',oldTotal:q.oldTotal,newTotal:q.newTotal,oldUnitPrice:q.group.unit,newUnitPrice:q.newPrice,itemIds:q.group.ids.slice()};
 order.originalPrice??=order.price;
 order.price=q.newTotal;
 if(q.group.youtube)order.unitPrice=q.newPrice;
 else for(const i of items){i.originalPrice??=i.price;i.price=q.newPrice;}
 order.priceAdjustments=[...(order.priceAdjustments||[]),{...entry}];
 (data.ledger||=[]).push(entry);
 const restore=(obj,k,v)=>{if(v===undefined)delete obj[k];else obj[k]=v};
 return {order,entry,rollback(){for(const k of ['price','unitPrice','originalPrice','priceAdjustments'])restore(order,k,snapshot[k]);for(const v of snapshot.items){restore(v.i,'price',v.price);restore(v.i,'originalPrice',v.originalPrice)}const idx=data.ledger.indexOf(entry);if(idx>=0)data.ledger.splice(idx,1)}};
}
module.exports={purchaseTimes,directoryRows,eligibleOrders,groupsFor,quoteAdjustment,applyAdjustment};
