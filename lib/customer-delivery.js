'use strict';
const domain=require('./domain');
const service=require('./service-delivery');
const direct=require('./direct-delivery');
const sandbox=require('./sandbox-reseller');
const {validDate}=require('./expiry-maintenance');
const closed=new Set(['Completed','Rejected','Cancelled','Canceled','Refunded','Expired','Replaced','Pending Purchase']);
const recipient=(o,i)=>String(i.customerId||o.customerId||o.resellerId||'');
function error(o,i){
 if(!o||!i)return 'Order item not found.';
 if(o.adminHold)return 'Order is on hold. Resume it before delivery.';
 if(require('./customer-payment-credit').isPending(o))return 'Credit checkout is not durably confirmed.';
 if(closed.has(i.status)||['Rejected','Cancelled','Canceled','Refunded'].includes(o.status))return 'Order item is closed.';
 if(service.manual(o)||service.manual(i))return 'Use service delivery confirmation; no account stock is required.';
 if(o.orderType==='Free Fire Top-up')return 'Use the top-up completion flow.';
 if(!o.resellerId&&o.paymentStatus!=='Verified')return 'Customer payment must be verified before delivery';
 if(o.resellerId&&['Rejected','Cancelled','Refunded','Pending Verification'].includes(o.paymentStatus))return 'Payment is not eligible for delivery.';
 if(!/^\d{5,20}$/.test(recipient(o,i)))return 'Original order recipient is missing.';
 if(i.deliveryAttempt)return 'A previous delivery attempt needs admin review. Do not send twice.';
 return '';
}
function stockError(o,i,s,p,today,{ignoreRemainingValidity=false}={}){
 const issue=error(o,i);if(issue)return issue;
 if(s?.deliveryPaused===true||s?.deliveryPauseSaving)return 'Stock delivery is paused by Admin.';
 if(!s||!p||p.active===false||['Deleted','Inactive','Expired','Replaced'].includes(p.status))return 'Active stock profile not found.';
 if(sandbox.isRestoreLocked(s)||!validDate(s.originalExpiry)||s.originalExpiry<today||['Expired','Archived'].includes(s.status)||['Expired','Archived'].includes(s.lifecycleStatus))return 'Stock account is expired, archived or restore-locked.';
 if(domain.normalizeProductKey(s.product)!==domain.normalizeProductKey(i.product||o.product))return 'Stock product does not match order product.';
 if(!domain.stockPlanMatches(s,i,today,{ignoreRemainingValidity:ignoreRemainingValidity||i.manualStockAssignment===true}))return 'Stock package duration or remaining validity does not match the order.';
 if(!String(p.profile||'').trim()||!String(s.email||'').trim()||!String(s.password||'').trim())return 'Stock account details are incomplete.';
 if(i.stockId&&(String(i.stockId)!==String(s.id)||String(i.stockProfileId)!==String(p.id)))return 'An account is already assigned. Review that assignment before changing it.';
 const same=String(i.stockId||'')===String(s.id)&&String(i.stockProfileId||'')===String(p.id);
 if((p.reservedForItemId&&String(p.reservedForItemId)!==String(i.id))||(p.assignedOrderItemId&&String(p.assignedOrderItemId)!==String(i.id)))return 'Profile belongs to another order or automation.';
 if(!domain.isAvailableProfile(p)&&!(same&&(!p.customerId||String(p.customerId)===recipient(o,i))&&(!p.resellerId||String(p.resellerId)===String(o.resellerId||''))&&(!p.customerLinked||p.customerId)))return 'Profile is not free for this order.';
 if(same&&p.customerExpiry&&p.customerExpiry<today)return 'Assigned profile has expired. Review the stock.';
 return '';
}
function assign(o,i,s,p,today){
 const problem=stockError(o,i,s,p,today,{ignoreRemainingValidity:true});if(problem)throw Error(problem);
 const before={...i},old={...p},oldStatus=o.status;
 Object.assign(i,{stockId:s.id,stockProfileId:p.id,accountEmail:s.email,accountPassword:s.password,profileName:p.profile,pin:p.pin||'N/A',assignedAt:new Date().toISOString(),manualStockAssignment:true,status:'Processing',customerValidityPending:true});
 Object.assign(p,{customerId:recipient(o,i),customerName:i.customerName||o.customerName||'',customerLinked:true,resellerId:o.resellerId||null,reservedForItemId:i.id,assignedOrderItemId:i.id,status:'Reserved',customerExpiryReminderSent:{}});
 if(o.isTest)p.testOrderId=o.id;
 o.status=domain.aggregateOrderStatus(o);
 return ()=>{for(const k of Object.keys(i))delete i[k];Object.assign(i,before);for(const k of Object.keys(p))delete p[k];Object.assign(p,old);o.status=oldStatus;};
}
function manualPayload(o,i,body,data,today){
 const problem=error(o,i);if(problem)throw Error(problem);
 if(o.resellerId)throw Error('Use the established reseller manual delivery flow.');
 if(i.stockId||i.stockProfileId)throw Error('This item already has stock assigned. Use assigned delivery.');
 if(body?.confirmExternal!==true)throw Error('Confirm these credentials are not assigned in Stock Center.');
 const kind=direct.kind(i.product||o.product,data);
 const mode=String(body.mode||'login');
 const days=Math.max(1,Number(i.durationDays||30)),expiry=direct.datePlus(today,days);
 if(kind==='link'||kind==='vpn'){
  if(kind==='link'&&mode!=='link'||kind==='vpn'&&!['login','code'].includes(mode))throw Error('Choose the required delivery type.');
  return {kind:'direct',payload:direct.credentials(mode,body),expiry};
 }
 if(mode!=='login')throw Error('This product requires account login details.');
 const payload=direct.credentials('login',body);
 const profile=String(body.profile||'').trim(),pin=String(body.pin||'').trim();
 if(profile.length>60||pin.length>40)throw Error('Profile or PIN is too long.');
 if((data.stocks||[]).some(s=>String(s.email||'').trim().toLowerCase()===payload.email.toLowerCase()&&domain.normalizeProductKey(s.product)===domain.normalizeProductKey(i.product||o.product)&&s.lifecycleStatus!=='Archived'&&s.status!=='Archived'))throw Error('This account is already in Stock Center. Assign its available profile instead.');
 return {kind:'account',payload:{...payload,profile:profile||'N/A',pin:pin||'N/A'},expiry};
}
function ownOrders(data,id,activeReseller){
 const key=String(id),own=domain.customerOwnOrders(data,key).filter(o=>!o.resellerId);
 return (data.orders||[]).filter(o=>own.includes(o)||(activeReseller&&String(o.resellerId||'')===key));
}
module.exports={error,recipient,stockError,assign,manualPayload,ownOrders};
