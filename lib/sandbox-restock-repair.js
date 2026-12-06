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
module.exports={targets,plan,apply,run};
