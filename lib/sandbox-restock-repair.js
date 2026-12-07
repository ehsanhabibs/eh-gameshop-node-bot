'use strict';
const sandbox=require('./sandbox-reseller');
const domain=require('./domain');
// Exact items reported by the 2026-12-06 incident deployment log. No blanket deletion.
const targets=[['EHG-6B4FDFF3F1','EHG-6B4FDFF3F1-01'],['EH-91BUB1','EH-91BUB1-03'],['EH-26BPE9','EH-26BPE9-01'],['EH-10HHB5','EH-10HHB5-01'],['EHG-7866','EHG-7866-01']];
const incident='sandbox-crunchyroll-restock-20261206';
function plan(data,orderId,itemId,today){
 const o=(data.orders||[]).find(o=>o.id===orderId);
 if(!o)return {reason:'not present'};
 const i=(o.items||[]).find(i=>i.id===itemId);
 if(!i)return {reason:'item not present'};
 const product=domain.normalizeProductKey(i.product||o.product);
 if(product!=='crunchyroll')return {reason:'preserved '+product};
 if(!sandbox.isOrder(o)||String(i.customerId||o.customerId)!==sandbox.UID)return {reason:'not verified sandbox'};
 if(i.status!=='Completed'||i.deliveryAttempt||i.profileReleasedAt||i.vpnUnit||i.manualDelivery)return {reason:'not safely restorable'};
 const event=(o.history||[]).find(e=>e.action==='ITEM_DELIVERED'&&e.actor==='auto-restock'&&e.details?.itemId===itemId&&String(e.at)>='2026-12-06T07:56:00'&&String(e.at)<'2026-12-06T08:05:00');
 if(!event)return {reason:'incident delivery not verified'};
 const st=(data.stocks||[]).find(st=>st.id===i.stockId),p=st?.profiles?.find(p=>p.id===i.stockProfileId);
 if(!p||domain.normalizeProductKey(st.product)!=='crunchyroll'||sandbox.isRestoreLocked(st)||p.active===false||p.customerLinked||p.testOrderId!==o.id||p.assignedOrderItemId!==i.id||String(p.customerId)!==sandbox.UID||p.reservedForItemId)return {reason:'profile ownership changed'};
 if(o.items.length===1)return {o,i,st,p,whole:true};
 // Partial restore: never remove unrelated items or alter real ledger rows.
 const rows=(data.ledger||[]).filter(l=>l.orderId===o.id);
 const l=rows[0],amount=Number(i.price),total=Number(o.price);
 if(rows.length!==1||!l.isTest||!l.sandbox||String(l.resellerId)!==sandbox.UID||l.type!=='SALE_DUE'||Number(l.credit||0)!==0||Number(l.debit)!==total||!Number.isFinite(amount)||amount<=0||amount>=total||o.items.some(x=>x!==i&&['Processing','Accepted'].includes(x.status)))return {reason:'partial ledger or order needs review'};
 return {o,i,st,p,l,amount,total};
}
function apply(data,plan,today){
 const {o,i,st,p,l,amount,total}=plan;
 if(plan.whole)return sandbox.restore(data,o.id,'incident-repair',today,domain.slotLimit);
 const before=[o,st,l].map(x=>[x,JSON.parse(JSON.stringify(x))]);
 const prior=(data.sandboxRestores||[]).slice();
 const refs=(i.telegramMessages||[]).filter(r=>r.kind==='delivery');
 const expired=['Expired','Archived'].includes(st.status)||['Expired','Archived'].includes(st.lifecycleStatus)||!st.originalExpiry||st.originalExpiry<today;
 Object.assign(p,{customerId:null,customerLinked:false,customerName:'',resellerId:null,customerExpiry:null,extraDaysRequired:0,reservedForItemId:null,assignedOrderItemId:null,testOrderId:null,customerExpiryReminderSent:{},status:expired?'Expired':'Available',telegramMessages:[],linkedAt:null});
 const occupied=st.profiles.filter(p=>p.active!==false&&(p.customerId||p.customerLinked||p.assignedOrderItemId||p.reservedForItemId)).length;
 st.status=expired?'Expired':occupied>=domain.slotLimit(st.product)?'Fully Allocated':occupied?'Partially Allocated':'Available';
 st.updatedAt=new Date().toISOString();
 o.items=o.items.filter(x=>x!==i);o.quantity=o.items.length;o.price=total-amount;o.status=domain.aggregateOrderStatus(o);o.updatedAt=st.updatedAt;
 l.debit=total-amount;l.balanceDelta=total-amount;
 (data.sandboxRestores||=[]).push({orderId:o.id,itemId:i.id,resellerId:sandbox.UID,amount,by:'incident-repair',at:st.updatedAt});
 return {refs,partialOrder:o,unlock(){},rollback(){for(const [x,old] of before){for(const k of Object.keys(x))delete x[k];Object.assign(x,old);}data.sandboxRestores=prior;}};
}
async function run(data,{today,save,removeMessage,syncOrder,log=()=>{}}){
 const state=data.settings||={};
 if(state[incident])return;
 const outcomes=[];
 for(const [oid,iid] of targets){
  const p=plan(data,oid,iid,today());
  if(!p.o){outcomes.push({order:oid,item:iid,status:p.reason});continue;}
  let result;
  try{result=apply(data,p,today());await save({strict:true});result.unlock();}
  catch(e){result?.rollback();outcomes.push({order:oid,item:iid,status:'restore failed'});continue;}
  let deleted=0;
  const seen=new Set();
  for(const r of result.refs||[]){
   if(String(r.chatId)!==sandbox.UID||seen.has(String(r.messageId)))continue;seen.add(String(r.messageId));
   try{await removeMessage(r);deleted++;}catch{}
  }
  if(result.partialOrder)try{await syncOrder(result.partialOrder);}catch{}
  outcomes.push({order:oid,item:iid,status:'restored',deleted});
 }
 state[incident]={at:new Date().toISOString(),outcomes};
 try{await save({strict:true});}catch(e){delete state[incident];throw e;}
 log(outcomes);
 return outcomes;
}

const {createHash}=require('node:crypto');
const digest=s=>createHash('sha256').update(String(s||'').trim().toLowerCase()).digest('hex');
const legacyIncident='sandbox-crunchyroll-legacy-restock-20261207';
const reportedAccount='931e219ebae2170abfc157bef7a3e0480956e4b823da3a5e7fb151bdd731b6fc';
const reportedProfiles=new Set(['ddce093ffc3fe7895e818a21b8ceb4e02cf949d58c1705581e09a3863865ea0e','20d8a8fffabceb9c32615b4fd85f2956025c0dc429eeab1cf8422db6e1dec74e','19e05df6b2e5fb94f3ee7eed2c02d340a1128a00231f5f6949641a143ab3b57a','d94e004b1713f511d7678b49c6ea78559a7366b5229f70beabff7f48560f8c07']);
function legacyPlan(data,oid,iid,today){
 if(!targets.slice(0,4).some(([a,b])=>a===oid&&b===iid))return {reason:'outside incident'};
 const o=(data.orders||[]).find(x=>x.id===oid),i=o?.items?.find(x=>x.id===iid);
 if(!i)return {reason:'not present'};
 if(o.isTest||o.sandbox||String(o.resellerId)!==sandbox.UID||String(i.customerId||o.customerId)!==sandbox.UID||
    (i.resellerId&&String(i.resellerId)!==sandbox.UID))return {reason:'legacy sandbox ownership mismatch'};
 if(domain.normalizeProductKey(i.product||o.product)!=='crunchyroll'||i.status!=='Completed'||i.deliveryAttempt||
    i.profileReleasedAt||i.vpnUnit||i.manualDelivery||i.directDelivery)return {reason:'item not safely restorable'};
 const event=(o.history||[]).find(e=>e.action==='ITEM_DELIVERED'&&e.actor==='auto-restock'&&e.details?.itemId===iid&&String(e.at)>='2026-12-06T07:56:00'&&String(e.at)<'2026-12-06T08:05:00');
 if(!event)return {reason:'incident delivery not verified'};
 const st=(data.stocks||[]).find(x=>x.id===i.stockId),p=st?.profiles?.find(x=>x.id===i.stockProfileId);
 if(!p||domain.normalizeProductKey(st.product)!=='crunchyroll'||digest(st.email)!==reportedAccount||!reportedProfiles.has(digest(p.profile))||
    sandbox.isRestoreLocked(st)||p.active===false||p.status==='Deleted'||p.reservedForItemId||p.testOrderId||
    String(p.customerId)!==sandbox.UID||p.assignedOrderItemId!==iid||
    (p.resellerId&&String(p.resellerId)!==sandbox.UID))return {reason:'reported profile ownership changed'};
 if(!/^\d{4}-\d{2}-\d{2}$/.test(String(st.originalExpiry))||st.originalExpiry<today||
    ['Expired','Archived'].includes(st.status)||['Expired','Archived'].includes(st.lifecycleStatus))return {reason:'account no longer active'};
 const others=(data.orders||[]).flatMap(x=>x.items||[]).filter(x=>x!==i&&x.stockId===st.id&&x.stockProfileId===p.id&&!x.profileReleasedAt);
 if(others.length)return {reason:'another order references this profile'};
 const rows=(data.ledger||[]).filter(x=>x.orderId===oid),l=rows[0],amount=Number(i.price),total=Number(o.price);
 const sum=(o.items||[]).reduce((n,x)=>n+Number(x.price),0);
 if(rows.length!==1||l.isTest||l.sandbox||String(l.resellerId)!==sandbox.UID||l.type!=='SALE_DUE'||
    Number(l.credit||0)!==0||Number(l.debit)!==total||!Number.isFinite(amount)||amount<=0||
    !Number.isFinite(total)||Math.abs(sum-total)>0.001||amount>total||
    (o.items.length===1?amount!==total:amount>=total)||
    o.items.some(x=>x!==i&&['Processing','Accepted'].includes(x.status)))return {reason:'ledger or remaining items need review'};
 return {o,i,st,p,l,amount,total,whole:o.items.length===1};
}
function applyLegacy(data,x,today){
 const {o,i,st,p,l,amount,total,whole}=x;
 const before=[o,st,l].map(v=>[v,JSON.parse(JSON.stringify(v))]);
 const previousOrders=data.orders.slice(),previousLedger=data.ledger.slice(),prior=(data.sandboxRestores||[]).slice();
 const refs=[...(i.telegramMessages||[]),...(p.telegramMessages||[]),...(whole?(o.telegramMessages||[]):[])].filter(r=>r.kind==='delivery'&&String(r.chatId)===sandbox.UID);
 const now=new Date().toISOString();
 Object.assign(p,{customerId:null,customerLinked:false,customerName:'',resellerId:null,customerExpiry:null,extraDaysRequired:0,reservedForItemId:null,assignedOrderItemId:null,testOrderId:null,customerExpiryReminderSent:{},status:'Available',telegramMessages:[],linkedAt:null,updatedAt:now});
 const occupied=(st.profiles||[]).filter(v=>v.active!==false&&(v.customerId||v.customerLinked||v.resellerId||v.assignedOrderItemId||v.reservedForItemId)).length;
 st.status=occupied>=domain.slotLimit(st.product)?'Fully Allocated':occupied?'Partially Allocated':'Available';
 st.updatedAt=now;
 if(whole){
   data.orders=data.orders.filter(v=>v!==o);data.ledger=data.ledger.filter(v=>v!==l);
 }else{
   o.items=o.items.filter(v=>v!==i);o.quantity=o.items.length;o.price=Number((total-amount).toFixed(2));
   o.status=domain.aggregateOrderStatus(o);o.updatedAt=now;
   l.debit=o.price;l.balanceDelta=o.price;
   (o.history||=[]).push({action:'LEGACY_SANDBOX_ITEM_RESTOCKED',actor:'incident-repair',details:{itemId:i.id,amount},at:now});
 }
 (data.sandboxRestores||=[]).push({orderId:o.id,itemId:i.id,stockId:st.id,profileId:p.id,resellerId:sandbox.UID,amount,previousDebit:total,by:'legacy-incident-repair',at:now,reason:legacyIncident});
 return {refs,partialOrder:whole?null:o,stock:st,rollback(){for(const [v,old] of before){for(const k of Object.keys(v))delete v[k];Object.assign(v,old);}data.orders=previousOrders;data.ledger=previousLedger;data.sandboxRestores=prior;}};
}
async function runLegacy(data,{today,save,removeMessage,syncOrder,syncStock,log=()=>{}}){
 const state=data.settings||={};
 if(state[legacyIncident])return;
 const outcomes=[];
 for(const [oid,iid] of targets.slice(0,4)){
   const x=legacyPlan(data,oid,iid,today());
   if(!x.o){outcomes.push({order:oid,item:iid,status:x.reason});continue;}
   let result;
   try{result=applyLegacy(data,x,today());await save({strict:true});}
   catch(e){result?.rollback();outcomes.push({order:oid,item:iid,status:'restore failed'});continue;}
   let deleted=0;const seen=new Set();
   for(const ref of result.refs){if(seen.has(String(ref.messageId)))continue;seen.add(String(ref.messageId));try{await removeMessage(ref);deleted++;}catch{}}
   if(result.partialOrder)try{await syncOrder(result.partialOrder);}catch{}
   if(syncStock)try{await syncStock(result.stock);}catch{}
   outcomes.push({order:oid,item:iid,status:'restored',deleted,stockId:result.stock.id});
 }
 state[legacyIncident]={at:new Date().toISOString(),outcomes};
 try{await save({strict:true});}catch(e){delete state[legacyIncident];throw e;}
 log(outcomes);
 return outcomes;
}
module.exports={targets,plan,apply,run,legacyPlan,applyLegacy,runLegacy};

