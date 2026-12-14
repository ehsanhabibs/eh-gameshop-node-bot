"use strict";
const {createYoutubeItems,VALID_EMAIL,updateYoutubeItemStatus}=require("./youtube-requests");
const {newYoutubeRequestId}=require("./short-ids");
const {createResellerYoutubeRecords,appendResellerYoutubeRecords}=require("./shared-reseller-youtube-order");
const sandbox=require("./sandbox-reseller");
const membership=require("./reseller-membership");
const normalize=v=>String(v||"").trim().toLowerCase().replace(/@googlemail\.com$/,"@gmail.com");
const valid=v=>typeof v==="string"&&v.length<=200&&/^[a-z0-9.!#$%&'+/=?^_{}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(v)&&VALID_EMAIL.test(v);
const committing=new WeakSet();
const waSource=o=>["reseller_whatsapp","personal_whatsapp"].includes(o?.source);
function whatsappGrant(r,id){
 if(r?.whatsappYoutubeAuto)return r.whatsappYoutubeAuto;
 if(process.env.WHATSAPP_MULTI_RESELLER!=="1"||r?.whatsappLink?.membershipCreatedAt!==r?.createdAt||!r?.whatsappLink?.phoneHash)return null;
 const since=Date.parse(r.whatsappLink.linkedAt);if(!Number.isFinite(since))return null;
 return {enabled:true,since,adminChatId:String(process.env.ADMIN_IDS||"").split(/[ ,]+/).find(x=>/^\d+$/.test(x))||id};
}
function familyAccess(data,id,mode,email,{legacy=false}={}){
 const r=data.resellers?.[String(id)];
 if(!membership.registered(r)||r.active!==true||sandbox.isOwner(id))return null;
 if(email&&!valid(normalize(email)))return null;
 if(mode==="RESELLER_ORDER"){
  const grant=legacy?r.youtubeFamilyAuto:whatsappGrant(r,id);
  if(r.creditAuthorized!==true||grant?.enabled!==true||!Number.isFinite(grant.since))return null;
  return {r,manager:null,adminChatId:grant.adminChatId||id,since:grant.since};
 }
 if(mode==="PERSONAL_INVITE"){
  if(!(r.allowPersonalInvite===true||r.isVerifiedPersonal===true))return null;
  const managers=(data.youtubeFamilyManagers||[]).filter(m=>!m.testOnly&&String(m.personalOwnerId||"")===String(id));
  if(managers.length!==1)return null;
  return {r,manager:managers[0].email,adminChatId:r.youtubeFamilyAuto?.adminChatId||id};
 }
 return null;
}
function whatsappPolicy(data,order){
 if(committing.has(order)||!waSource(order)||order.type!=="family"||order.isTest||order.sandbox||String(order.customerId)!==String(order.resellerId)||!["Pending Review","In Progress"].includes(order.status))return null;
 const options={legacy:order.waChannelGrant!==true&&!data.resellers?.[String(order.resellerId)]?.whatsappYoutubeAuto};
 const a=familyAccess(data,order.resellerId,order.mode,undefined,options);
 if(!a||a.r.createdAt!==order.waMembership||a.manager!==order.waManager||!order.items?.length||order.items.some(i=>!familyAccess(data,order.resellerId,order.mode,i.email,options)))return null;
 if(order.mode==="PERSONAL_INVITE"&&order.source==="personal_whatsapp"&&order.price===0&&!(data.ledger||[]).some(x=>x.orderId===order.id&&x.type==="SALE_DUE"))return {enabled:true,manager:a.manager,adminChatId:a.adminChatId};
 if(order.mode==="RESELLER_ORDER"&&order.source==="reseller_whatsapp"&&Number(order.price)>0&&Date.parse(order.createdAt)>=Number(a.since)&&
 (data.ledger||[]).some(x=>x.orderId===order.id&&String(x.resellerId)===String(order.resellerId)&&x.type==="SALE_DUE"&&Number(x.debit)===Number(order.price)&&!x.isTest&&!x.sandbox))return {enabled:true,adminChatId:a.adminChatId};
 return null;
}
function managerAllowed(order,manager,policy){
 if(!manager||manager.testOnly)return false;
 if(order?.customerFamilyAuto)return !!policy&&!manager.personalOwnerId;
 if(order?.source==="personal_whatsapp")return !!policy&&policy.manager===manager.email&&String(manager.personalOwnerId||"")===String(order.resellerId);
 if(order?.source==="reseller_whatsapp")return !!policy&&!manager.personalOwnerId;
 return !manager.personalOwnerId;
}
function createSharedYoutubeInvite({data,saveData,getCatalog,quote,classifyOrder,startOrderProgress,refreshNotice,notifyAdmin=async()=>{},now=Date.now,log=console.info}){
 let busy=false;
 function packages(id){
  const rows=[];
  if(familyAccess(data,id,"RESELLER_ORDER")){
   // Match the existing Telegram one-month YouTube service and reseller rate.
   const p=(getCatalog()||[]).find(p=>p.active!==false&&String(p.name||"").toLowerCase().includes("youtube"));
   if(p){
    const price=Number(quote(id,p));
    if(Number.isFinite(price)&&price>0)rows.push({code:"paid:"+String(p.id||p.name),title:"YouTube Premium · 1 Month",price,mode:"RESELLER_ORDER",productId:String(p.id||p.name)});
   }
  }
  if(familyAccess(data,id,"PERSONAL_INVITE"))rows.push({code:"personal",title:"Personal Family Invite",price:0,mode:"PERSONAL_INVITE"});
  return rows.slice(0,10);
 }
 async function submit({identity,packageCode,email,idempotencyKey,quotedPrice}){
  const id=String(identity?.id||""),r=data.resellers?.[id],address=normalize(email);
  if(!membership.registered(r)||!r.active||r.createdAt!==identity?.membership||!valid(address)||!/^[a-f0-9]{32}$/.test(String(idempotencyKey||"")))throw Error("Invalid or expired request.");
  const previous=(data.youtubeRequests||[]).find(o=>waSource(o)&&String(o.resellerId)===id&&o.waMembership===identity.membership&&o.waInviteKey===idempotencyKey);
  if(previous){if(committing.has(previous))throw Error("Request is still being saved. Check status.");return {order:previous,duplicate:true};}
  const p=packages(id).find(x=>x.code===packageCode),a=p&&familyAccess(data,id,p.mode,address);
  if(!p||!a||p.price!==quotedPrice)throw Error("Package, permission or rate changed. Open the menu again.");
  if(busy)throw Error("Another request is being saved. Check status.");
  // Global duplicate guard, without returning any other account's information.
  if((data.youtubeRequests||[]).some(o=>o.type==="family"&&!o.isTest&&!o.sandbox&&(o.items||[]).some(i=>normalize(i.email)===address&&!["Completed","Cancelled","Rejected"].includes(i.status)))||
     (data.youtubeFamilyInvites||[]).some(j=>normalize(j.email)===address&&["queued","sending","review","sent","cancel_queued","cancelling","cancel_review"].includes(j.state)))throw Error("An existing invitation needs to be resolved before submitting another.");
  const createdAt=new Date(now()).toISOString();
  let records;
  if(p.mode==="RESELLER_ORDER"){
   records=createResellerYoutubeRecords(data,{resellerId:id,type:"family",emails:[address],unit:p.price,source:"reseller_whatsapp",createdAt,channelMeta:{waMembership:identity.membership,waInviteKey:idempotencyKey}});
  }else{
   const orderId=newYoutubeRequestId(data);
   records={order:{id:orderId,customerId:id,resellerId:id,customerName:String(r.name||id),product:"YouTube Premium",packageName:"Personal Family Invite",unitPrice:0,price:0,type:"family",mode:p.mode,status:"Pending Review",items:createYoutubeItems({type:"family",emails:[address],now:createdAt,idPrefix:"YTI-"+orderId}),createdAt,source:"personal_whatsapp",waInviteKey:idempotencyKey,waChannelGrant:true,waMembership:identity.membership,waManager:a.manager,telegramMessages:[]},entry:null};
  }
  const {order,entry}=records;
  busy=true;
  try{
   if(entry)appendResellerYoutubeRecords(data,records);else (data.youtubeRequests||=[]).push(order);
   try{
    order.deliveryMode=classifyOrder(order);
    if(order.deliveryMode!=="Auto")throw Error("Existing automatic invitation engine is unavailable.");
    committing.add(order);
    await saveData({strict:true});
    committing.delete(order);
   }catch(e){
    committing.delete(order);
    data.youtubeRequests=data.youtubeRequests.filter(o=>o!==order);if(entry)data.ledger=data.ledger.filter(x=>x!==entry);
    throw e;
   }
   log("WHATSAPP_YOUTUBE_REQUEST_SAVED");
   // The real worker owns the queue and its result. Notification errors
   // must never turn a saved request into a second charge or resend.
   try{await notifyAdmin(order,r);}catch{log("WHATSAPP_YOUTUBE_NOTICE_FAILED");}
   try{await startOrderProgress(order);}catch{log("WHATSAPP_YOUTUBE_PROGRESS_FAILED");}
   try{await refreshNotice(order);}catch{log("WHATSAPP_YOUTUBE_REFRESH_FAILED");}
   return {order,duplicate:false};
  }finally{busy=false;}
 }
 function status(identity,query=null){
  const term=String(query||"").trim().toLowerCase().slice(0,254);
  return (data.youtubeRequests||[]).filter(o=>!o.sandbox&&!o.isTest&&String(o.resellerId)===String(identity.id)&&(waSource(o)?o.waMembership===identity.membership:(Number.isFinite(Date.parse(identity.membership))&&Date.parse(o.createdAt)>=Date.parse(identity.membership)))&&(!term||String(o.id).toLowerCase()===term||(o.items||[]).some(i=>normalize(i.email)===normalize(term)))).slice(-5).reverse().map(o=>{
   const j=(data.youtubeFamilyInvites||[]).filter(j=>j.orderId===o.id).slice(-1)[0];
   const label=j?.state==="cancel_review"?"CANCELLATION UNCONFIRMED":j?.state==="cancel_queued"||j?.state==="cancelling"?"CANCELLATION PROCESSING":j?.state==="cancelled"?"INVITATION CANCELLED":j?.state==="sent"&&j.cancelReason?"CANCELLATION NOT CONFIRMED":o.waRefundedAt?"FAILED / REFUNDED":o.waFailureAt?"INVITATION FAILED":o.status==="Cancelled"?"CANCELLED":j?.state==="sent"?"INVITE SENT":j?.state==="review"?"RESULT UNCONFIRMED":j?.state==="failed"?"FAILED / RETRY CHECK":j?.state==="sending"?"PROCESSING":j?.state==="queued"?"QUEUED":o.status==="Cancelled"?"CANCELLED":o.status==="Completed"?"COMPLETED (RECORDED)":o.deliveryMode==="Manual"?"MANUAL DELIVERY":o.status==="Hold"?"ON HOLD":"WAITING FOR RUNNER";
   return {id:o.id,status:label,price:o.price,phase:j?.state==='sending'&&j.preparedAt?'prepared':j?.state==='sent'&&!j.cancelReason&&o.status!=='Cancelled'?'sent':j?.state==='queued'?'queued':j?.state==='sending'?'sending':!j&&o.status==='Pending Review'?'waiting':null};
  });
 }
 function directPackage(id){return packages(id).find(p=>p.mode==="RESELLER_ORDER")||null;}
 return {packages,directPackage,submit,status};
}

// Existing worker reports a definite pre-send failure separately from an
// uncertain post-send result. Never refund or re-send an uncertain invite.
const retryable=new Set(["GOOGLE_SEND_NOT_READY","GOOGLE_PAGE_UNAVAILABLE"]);
const confirmedUnsent=new Set(["MANAGER_NOT_VERIFIED","GOOGLE_INVITE_UNAVAILABLE","GOOGLE_APPROVAL_REQUIRED","GOOGLE_EMAIL_FIELD_AMBIGUOUS","GOOGLE_EMAIL_CHOICE_AMBIGUOUS","GOOGLE_EMAIL_NOT_VERIFIED","CONFIRMED_UNSENT"]);
function settleConfirmedFailure(data,order,item,job,updateParent){
 if(!waSource(order)||!item||job?.state!=="failed"||order.waFailureAt||["Completed","Cancelled","Rejected"].includes(item.status)||normalize(item.email)!==normalize(job.email))return null;
 if(!confirmedUnsent.has(job.reason)&&!(retryable.has(job.reason)&&Number(job.retryAttempt)>=2))return null;
 if((data.youtubeFamilyInvites||[]).some(j=>j!==job&&j.orderId===order.id&&["queued","sending","sent","review","cancel_queued","cancelling","cancel_review"].includes(j.state)))return null;
 const at=new Date().toISOString(),ledger=data.ledger||[];
 let refund=null;
 if(order.mode==="RESELLER_ORDER"){
  const charges=ledger.filter(x=>x.orderId===order.id&&String(x.resellerId)===String(order.resellerId)&&x.type==="SALE_DUE"&&!x.isTest&&!x.sandbox);
  if(charges.length!==1||Number(charges[0].debit)!==Number(order.price)||!(order.price>0)||ledger.some(x=>x.orderId===order.id&&x.type==="SALE_REFUND"))return null;
  refund={id:"LED-WA-REFUND-"+order.id,resellerId:String(order.resellerId),orderId:order.id,type:"SALE_REFUND",debit:0,credit:Number(order.price),balanceDelta:-Number(order.price),createdAt:at,note:"Verified failed YouTube invitation"};
  (data.ledger||=[]).push(refund);
  order.waRefundedAt=at;
 }
 order.waFailureAt=at;
 updateYoutubeItemStatus(item,"Cancelled","youtube-family-runner",at);updateParent(order);
 return {refund};
}

module.exports={whatsappGrant,createSharedYoutubeInvite,whatsappPolicy,managerAllowed,waSource,normalize,valid,familyAccess,settleConfirmedFailure};
