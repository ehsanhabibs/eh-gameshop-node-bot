'use strict';
const UID='7206988750';
const restoringStocks=new WeakSet();
const isRestoreLocked=st=>restoringStocks.has(st);
const isOwner=id=>String(id)===UID;
const isOrder=o=>o?.sandbox===true&&o.isTest===true&&isOwner(o.resellerId);
const isRow=x=>x?.sandbox===true&&x.isTest===true&&isOwner(x.resellerId);
const due=(data,id)=>isOwner(id)?(data.ledger||[]).filter(isRow).reduce((n,x)=>n+Number(x.debit||0)-Number(x.credit||0),0):0;
function mark(data,o){
 if(!isOwner(o.resellerId))return o;
 o.isTest=true;o.sandbox=true;o.testMode=true;
 for(const i of o.items||[]){i.isTest=true;i.sandbox=true;}
 for(const l of data.ledger||[])if(l.orderId===o.id&&isOwner(l.resellerId)){l.isTest=true;l.sandbox=true;}
 return o;
}
function preview(data,id){
 if(!isOwner(id))return data;
 const only=rows=>(rows||[]).filter(isOrder).map(o=>({...o,isTest:false,items:(o.items||[]).map(i=>({...i,isTest:false}))}));
 return {...data,orders:only(data.orders),youtubeRequests:only(data.youtubeRequests),ledger:(data.ledger||[]).filter(isRow).map(x=>({...x,isTest:false}))};
}
function restorable(data,id){
 const o=[...(data.orders||[]),...(data.youtubeRequests||[])].find(x=>x.id===id&&isOrder(x));
 if(!o)throw Error('Sandbox order not found.');
 if((o.items||[]).some(i=>['Processing','Accepted'].includes(i.status)))throw Error('Delivery is in progress. Wait until it finishes.');
 if((data.youtubeRequests||[]).includes(o)){
  const jobs=(data.youtubeFamilyInvites||[]).filter(j=>j.orderId===o.id);
  if(jobs.some(j=>!['failed','cancelled'].includes(j.state)))throw Error('Live invitation still active or unverified. Cancel/review it in Google Family before Restore.');
  const untouched=o.status==='Pending Review'&&(o.items||[]).every(i=>i.status==='Pending Review');
  const cleaned=o.type==='family'&&jobs.length>0&&(o.items||[]).every(i=>i.status==='Pending Review'||
   (i.status==='Completed'&&jobs.some(j=>j.source==='sandbox_live'&&j.itemId===i.id&&j.email===String(i.email||'').trim().toLowerCase()&&j.state==='cancelled')));
  if(!untouched&&!cleaned)throw Error('YouTube activation may have external effects. Manual review required.');
  return o;
 }
 for(const i of o.items||[]){
  if(!i.stockId&&!i.stockProfileId){if(i.status==='Completed'&&!i.directDelivery)throw Error('Externally delivered item requires manual review.');continue;}
  const st=(data.stocks||[]).find(x=>x.id===i.stockId);
  if(!st)throw Error('Original stock missing.');if(isRestoreLocked(st))throw Error('Stock restore is in progress.');
  if(i.vpnUnit){
   if(st.testOrderId!==o.id||st.assignedOrderItemId!==i.id)throw Error('VPN stock ownership changed.');
   continue;
  }
  const p=(st.profiles||[]).find(x=>x.id===i.stockProfileId);
  if(!p||p.testOrderId!==o.id||!isOwner(p.customerId)||p.assignedOrderItemId!==i.id||p.active===false||p.customerLinked||i.profileReleasedAt)throw Error('Profile ownership changed. Manual review required.');
 }
 return o;
}
function restore(data,id,actor,today,slotLimit){
 const o=restorable(data,id),snap=new Map();
 const refs=[...(o.telegramMessages||[]),...(o.items||[]).flatMap(i=>i.telegramMessages||[])];
 const inYoutube=(data.youtubeRequests||[]).includes(o),removedLedger=(data.ledger||[]).filter(x=>isRow(x)&&x.orderId===o.id);
 for(const i of o.items||[]){
  if(!i.stockId)continue;
  const st=data.stocks.find(x=>x.id===i.stockId);
  if(!snap.has(st)){snap.set(st,JSON.parse(JSON.stringify(st)));restoringStocks.add(st);}
  const expired=st.lifecycleStatus==='Archived'||st.lifecycleStatus==='Expired'||st.status==='Archived'||st.status==='Expired'||Boolean(st.originalExpiry&&st.originalExpiry<today);
  if(i.vpnUnit){Object.assign(st,{assignedOrderItemId:null,reservedForItemId:null,testOrderId:null,status:expired?'Expired':'Available'});}
  else{
   const p=st.profiles.find(x=>x.id===i.stockProfileId);
   Object.assign(p,{customerId:null,customerLinked:false,customerName:'',resellerId:null,customerExpiry:null,extraDaysRequired:0,reservedForItemId:null,assignedOrderItemId:null,testOrderId:null,customerExpiryReminderSent:{},status:expired?'Expired':'Available',telegramMessages:[],linkedAt:null});
   const occupied=st.profiles.filter(p=>p.active!==false&&(p.customerId||p.customerLinked||p.assignedOrderItemId||p.reservedForItemId)).length;
   st.status=expired?'Expired':occupied>=slotLimit(st.product)?'Fully Allocated':occupied?'Partially Allocated':'Available';
  }
  st.updatedAt=new Date().toISOString();
 }
 data.orders=(data.orders||[]).filter(x=>x!==o);data.youtubeRequests=(data.youtubeRequests||[]).filter(x=>x!==o);
 data.ledger=(data.ledger||[]).filter(x=>!(isRow(x)&&x.orderId===o.id));
 const entry={orderId:o.id,resellerId:UID,amount:o.price,by:String(actor),at:new Date().toISOString()};
 (data.sandboxRestores||=[]).push(entry);
 const unlock=()=>{for(const st of snap.keys())restoringStocks.delete(st);};
 return {refs,unlock,rollback(){for(const [obj,old] of snap){for(const k of Object.keys(obj))delete obj[k];Object.assign(obj,old);}const rows=inYoutube?(data.youtubeRequests||=[]):(data.orders||=[]);if(!rows.some(v=>v.id===o.id))rows.push(o);for(const l of removedLedger)if(!(data.ledger||[]).includes(l))(data.ledger||=[]).push(l);data.sandboxRestores=(data.sandboxRestores||[]).filter(a=>a!==entry);unlock();}};
}
module.exports={UID,isOwner,isOrder,due,mark,preview,restorable,restore,isRestoreLocked};
