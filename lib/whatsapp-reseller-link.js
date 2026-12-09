"use strict";
const crypto=require("node:crypto");
const {config}=require("./whatsapp-test-reply");
const membership=require("./reseller-membership");
const TTL=10*60*1000;
const active=r=>membership.registered(r)&&r.active===true&&typeof r.createdAt==="string"&&!!r.createdAt;
const digest=(secret,phone)=>crypto.createHmac("sha256",secret).update("eh-whatsapp-link:"+phone).digest("hex");
function createLinkPilot({data,saveData,env=process.env,now=Date.now,fetcher=globalThis.fetch,log=console.info}){
 let pending=null,busy=false;
 const setup=()=>{const cfg=config(env);return cfg&&env.WHATSAPP_APP_SECRET?{...cfg,secret:env.WHATSAPP_APP_SECRET}:null;};
 const liveLink=r=>Boolean(active(r)&&r.whatsappLink?.membershipCreatedAt===r.createdAt&&r.whatsappLink?.phoneHash);
 const linked=(r,cfg)=>Boolean(cfg&&liveLink(r)&&r.whatsappLink.phoneHash===digest(cfg.secret,cfg.recipient));
 const owner=cfg=>Object.entries(data.resellers||{}).find(([,r])=>linked(r,cfg))?.[0];
 function status(id){return liveLink(data.resellers?.[String(id)])?"LINKED":"NOT LINKED";}
 function issue(id){
  const cfg=setup(),key=String(id),r=data.resellers?.[key];
  if(!cfg||busy||!active(r))throw Error("Pilot unavailable or reseller inactive.");
  if(liveLink(r)||owner(cfg))throw Error("A WhatsApp link already exists. Unlink it first.");
  if(pending&&pending.expires>now())throw Error("A link request is already pending. Use the existing code or cancel it.");
  const code=crypto.randomBytes(16).toString("hex");
  pending={id:key,membership:r.createdAt,hash:digest(cfg.secret,code),phoneHash:digest(cfg.secret,cfg.recipient),issued:now(),expires:now()+TTL};
  return {code,expires:pending.expires};
 }
 function cancel(id){if(!busy&&pending?.id===String(id))pending=null;}
 async function unlink(id){
  if(busy)throw Error("Link update in progress.");
  const key=String(id),r=data.resellers?.[key];
  cancel(key);
  if(!r?.whatsappLink)return;
  busy=true;const old=r.whatsappLink;delete r.whatsappLink;
  try{await saveData({strict:true});}catch(e){if(data.resellers?.[key]===r)r.whatsappLink=old;throw e;}finally{busy=false;}
 }
 async function consume(code,from,cfg,time){
  if(busy||!pending||time>pending.expires||from!==cfg.recipient||digest(cfg.secret,from)!==pending.phoneHash||digest(cfg.secret,code)!==pending.hash)return false;
  const p=pending,r=data.resellers?.[p.id];
  pending=null;
  if(!active(r)||r.createdAt!==p.membership||liveLink(r)||owner(cfg))return false;
  busy=true;const old=r.whatsappLink;
  r.whatsappLink={phoneHash:p.phoneHash,membershipCreatedAt:r.createdAt,linkedAt:new Date(time).toISOString()};
  try{await saveData({strict:true});log("WHATSAPP_RESELLER_LINK_SAVED");return true;}catch{if(data.resellers?.[p.id]===r){if(old)r.whatsappLink=old;else delete r.whatsappLink;}log("WHATSAPP_RESELLER_LINK_SAVE_FAILED");return false;}finally{busy=false;}
 }
 async function reply(cfg){
  try{
   const res=await fetcher("https://graph.facebook.com/"+cfg.version+"/"+cfg.phone+"/messages",{method:"POST",headers:{Authorization:"Bearer "+cfg.token,"Content-Type":"application/json"},body:JSON.stringify({messaging_product:"whatsapp",recipient_type:"individual",to:cfg.recipient,type:"text",text:{preview_url:false,body:"✅ EH Gameshop\nWhatsApp account linked successfully.\nThis is a linking test only. Ordering is not enabled."}}),signal:AbortSignal.timeout(10000)});
   log(res.ok?"WHATSAPP_LINK_REPLY_ACCEPTED":"WHATSAPP_LINK_REPLY_FAILED");
  }catch{log("WHATSAPP_LINK_REPLY_NETWORK_ERROR");}
 }
 async function handle(event){
  const cfg=setup();if(!cfg||!pending||busy)return;
  for(const e of event.entry||[]){
   if(!Array.isArray(e?.changes))continue;
   for(const c of e.changes){
    const v=c?.value;
    if(c?.field!=="messages"||v?.messaging_product!=="whatsapp"||v?.metadata?.phone_number_id!==cfg.phone||!Array.isArray(v.messages))continue;
    for(const m of v.messages){
     const t=now(),at=Number(m?.timestamp)*1000;
     if(m?.from!==cfg.recipient||m.type!=="text"||!Number.isFinite(at)||at<t-TTL||at>t+60000||typeof m.text?.body!=="string")continue;
     const match=/^LINK ([a-f0-9]{32})$/i.exec(m.text.body.trim());
     if(match&&await consume(match[1].toLowerCase(),m.from,cfg,t)){await reply(cfg);return;}
    }
   }
  }
 }
 function panelAccount(from){
  const cfg=setup();if(!cfg||busy||from!==cfg.recipient)return null;
  const matches=Object.values(data.resellers||{}).filter(r=>linked(r,cfg));
  return matches.length===1?{creditAuthorized:matches[0].creditAuthorized===true}:null;
 }
 function panelDetails(from){
  const cfg=setup();if(!cfg||busy||from!==cfg.recipient)return null;
  const matches=Object.entries(data.resellers||{}).filter(([,r])=>linked(r,cfg));
  if(matches.length!==1)return null;
  const [id,r]=matches[0],sandbox=require("./sandbox-reseller"),domain=require("./domain");
  const test=sandbox.isOwner(id);
  const allowed=o=>String(o.resellerId||"")===id&&(test?sandbox.isOrder(o):!o.isTest&&!o.sandbox);
  const rows=[...(data.orders||[]),...(data.youtubeRequests||[])].filter(allowed).sort((a,b)=>(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0));
  const safeId=x=>typeof x==="string"&&/^[A-Za-z0-9-]{1,40}$/.test(x)?x:"Order";
  const safeStatus=x=>["Completed","Pending","Pending Review","Processing","Accepted","Awaiting Stock","Manual Delivery","Rejected","Cancelled","Canceled","Refunded","Partially Completed"].includes(x)?x:"Check with support";
  const due=test?sandbox.due(data,id):domain.dueForReseller(data,id);
  return {creditAuthorized:r.creditAuthorized===true,test,due:Number.isFinite(due)?due:null,orderCount:rows.length,recent:rows.slice(0,5).map(o=>({id:safeId(o.id),status:safeStatus(o.status)}))};
 }
 function checkoutIdentity(from){
  const cfg=setup();if(!cfg||busy||from!==cfg.recipient)return null;
  const matches=Object.entries(data.resellers||{}).filter(([,r])=>linked(r,cfg));
  if(matches.length!==1)return null;
  const [id,r]=matches[0];if(require("./sandbox-reseller").isOwner(id))return null;
  return {id,membership:r.createdAt,creditAuthorized:r.creditAuthorized===true};
 }
 return {status,issue,cancel,unlink,handle,panelAccount,panelDetails,checkoutIdentity};
}
module.exports={createLinkPilot};
