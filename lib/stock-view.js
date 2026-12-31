'use strict';
const domain=require('./domain');
const {validDate}=require('./expiry-maintenance');
const active=s=>(s.profiles||[]).filter(p=>p.active!==false&&p.status!=='Deleted');
function capacity(s,today=domain.todayKey()){
 if(!validDate(s.originalExpiry)||s.originalExpiry<today||['Expired','Archived'].includes(s.status)||['Expired','Archived'].includes(s.lifecycleStatus))return {usable:false,ready:0,empty:0};
 if(s.deliveryPaused===true||s.deliveryPauseSaving)return {usable:true,ready:0,empty:0};
 if(s.vpnUnit)return {usable:true,ready:Number(s.status==='Available'&&!s.assignedOrderItemId&&!s.reservedForItemId),empty:0};
 const p=active(s);return {usable:true,ready:p.filter(domain.isAvailableProfile).length,empty:Math.max(0,domain.slotLimit(s.product)-p.length)};
}
function sortedAccounts(stocks,product,today=domain.todayKey()){
 const rows=stocks.filter(s=>s.product===product&&s.lifecycleStatus!=='Archived'&&s.status!=='Archived');
 const rank=s=>{const c=capacity(s,today);return !c.usable?2:c.ready+c.empty>0?0:1;};
 return rows.sort((a,b)=>rank(a)-rank(b)||String(a.originalExpiry||'9999').localeCompare(String(b.originalExpiry||'9999'))||String(a.id).localeCompare(String(b.id)));
}
function expiredRemovalError(data,stock,p,today=domain.todayKey()){
 if(!p||p.active===false||p.status==='Deleted')return 'Profile not found or inactive.';
 if(!validDate(p.customerExpiry)||p.customerExpiry>=today)return 'Only an expired customer profile can be removed.';
 if(p.reservedForItemId)return 'Profile has a pending reservation or automation job.';
 const linked=(data.orders||[]).flatMap(o=>o.items||[]).filter(i=>String(i.stockId)===String(stock.id)&&String(i.stockProfileId)===String(p.id)&&!i.profileReleasedAt);
 if(linked.some(i=>['Pending','Accepted','Processing','Awaiting Stock','Manual Delivery'].includes(i.status)||(!['Rejected','Cancelled','Canceled','Refunded','Replaced','Expired'].includes(i.status)&&(!validDate(i.customerExpiry||p.customerExpiry)||(i.customerExpiry||p.customerExpiry)>=today))))return 'An order is still active or its expiry is unknown.';
 return '';
}
function markHistoryReleased(data,stock,ids,now=new Date().toISOString(),by=''){
 const changes=[];
 for(const o of data.orders||[])for(const i of o.items||[])if(String(i.stockId)===String(stock.id)&&ids.includes(String(i.stockProfileId))&&!i.profileReleasedAt){
 changes.push([i,i.profileReleasedAt,i.profileReleasedBy]);i.profileReleasedAt=now;i.profileReleasedBy=String(by);
 }
 return ()=>{for(const [i,at,actor] of changes){if(at===undefined)delete i.profileReleasedAt;else i.profileReleasedAt=at;if(actor===undefined)delete i.profileReleasedBy;else i.profileReleasedBy=actor;}};
}
function removeExpired(data,stock,p,by,today=domain.todayKey()){
 const error=expiredRemovalError(data,stock,p,today);if(error)throw Error(error);
 if(/crunchyroll/i.test(stock.product))throw Error('Use verified Crunchyroll removal.');
 const old={...p},oldStatus=stock.status,oldUpdated=stock.updatedAt,now=new Date().toISOString();
 const undo=markHistoryReleased(data,stock,[String(p.id)],now,by);
 Object.assign(p,{active:false,status:'Deleted',deletedAt:now,deletedBy:String(by)});
 if(capacity(stock,today).usable){const occupied=active(stock).filter(v=>v.customerId||v.customerLinked||v.resellerId||v.assignedOrderItemId||v.reservedForItemId).length;stock.status=occupied>=domain.slotLimit(stock.product)?'Fully Allocated':occupied?'Partially Allocated':'Available';}
 stock.updatedAt=now;return ()=>{for(const k of Object.keys(p))delete p[k];Object.assign(p,old);stock.status=oldStatus;stock.updatedAt=oldUpdated;undo();};
}

function manualRemovalError(data,stock,p,today=domain.todayKey()){
 if(!p||p.active===false||p.status==='Deleted')return 'Profile not found or inactive.';
 if(p.reservedForItemId)return 'Profile has a pending reservation or automation job.';
 if(stock.lifecycleStatus==='Archived'||stock.status==='Archived')return 'Archived account cannot be modified here.';
 if(!expiredRemovalError(data,stock,p,today))return '';
 const history=(p.history||[]).filter(h=>h.type==='EXPIRED_PROFILE_RELEASED'&&validDate(h.customerExpiry)&&h.customerExpiry<today);
 if(!history.length||p.customerId||p.customerLinked||p.resellerId||p.assignedOrderItemId||p.customerExpiry||p.status!=='Available')return 'Only an expired or previously reactivated unassigned profile can be removed manually.';
 const linked=(data.orders||[]).flatMap(o=>o.items||[]).filter(i=>String(i.stockId)===String(stock.id)&&String(i.stockProfileId)===String(p.id)&&!i.profileReleasedAt);
 if(linked.length)return 'An unreleased order still references this profile.';
 return '';
}
function removeManually(data,stock,p,by,today=domain.todayKey()){
 const error=manualRemovalError(data,stock,p,today);if(error)throw Error(error);
 const old={...p},oldStatus=stock.status,oldUpdated=stock.updatedAt,now=new Date().toISOString();
 const undo=markHistoryReleased(data,stock,[String(p.id)],now,by);
 Object.assign(p,{active:false,status:'Deleted',deletedAt:now,deletedBy:String(by),deletionMethod:'manual_verified_absent',history:[...(p.history||[]),{type:'MANUAL_STOCK_REMOVAL',at:now,by:String(by),reason:'Admin confirmed profile absent on service'}]});
 if(capacity(stock,today).usable){const occupied=active(stock).filter(v=>v.customerId||v.customerLinked||v.resellerId||v.assignedOrderItemId||v.reservedForItemId).length;stock.status=occupied>=domain.slotLimit(stock.product)?'Fully Allocated':occupied?'Partially Allocated':'Available';}
 stock.updatedAt=now;return ()=>{for(const k of Object.keys(p))delete p[k];Object.assign(p,old);stock.status=oldStatus;stock.updatedAt=oldUpdated;undo();};
}
// A worker hold prevents allocation; it is not evidence of a sale.
function profileDisplay(p,jobs={}){
 const sold=Boolean(p.customerId||p.customerLinked||p.resellerId||p.assignedOrderItemId);
 const hold=p.reservedForItemId;
 const automation=String(hold||'').startsWith('crrep-');
 const job=automation?jobs[hold]:null;
 const state=sold?'SOLD':automation?(job?.mode==='pin'?(job.status==='review'?'PIN REVIEW':'PIN UPDATING'):(job?.status==='review'?'REVIEW':'AUTOMATION HOLD')):hold?'RESERVED':p.primeImportPinPending?'PIN REVIEW':domain.isAvailableProfile(p)?'AVAILABLE':'UNAVAILABLE';
 return {sold,held:Boolean(hold),state,customer:p.customerName||(sold?'Linked':state==='AVAILABLE'?'Available':state)};
}
module.exports={profileDisplay,capacity,sortedAccounts,expiredRemovalError,markHistoryReleased,removeExpired,manualRemovalError,removeManually};
