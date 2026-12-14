"use strict";
const crypto=require("node:crypto");
const {config,channelConfig}=require("./whatsapp-test-reply");
const membership=require("./reseller-membership");
const TTL=10*60*1000;
const active=r=>membership.registered(r)&&r.active===true&&typeof r.createdAt==="string"&&!!r.createdAt;
const digest=(secret,phone)=>crypto.createHmac("sha256",secret).update("eh-whatsapp-link:"+phone).digest("hex");
function createLinkPilot({data,saveData,env=process.env,now=Date.now,fetcher=globalThis.fetch,log=console.info}){
 const multi=env.WHATSAPP_MULTI_RESELLER==="1";
 let pending=null,busy=false;const requests=new Map();
 const number=v=>typeof v==="string"&&/^\d{7,15}$/.test(v);
 const key=secret=>crypto.createHash("sha256").update("eh-wa-recipient:"+secret).digest();
 function seal(secret,phone){const iv=crypto.randomBytes(12),c=crypto.createCipheriv("aes-256-gcm",key(secret),iv);const bytes=Buffer.concat([c.update(phone,"utf8"),c.final()]);return [iv,c.getAuthTag(),bytes].map(x=>x.toString("base64url")).join(".");}
 function unseal(secret,value){try{const [iv,tag,bytes]=String(value).split(".").map(x=>Buffer.from(x,"base64url"));const d=crypto.createDecipheriv("aes-256-gcm",key(secret),iv);d.setAuthTag(tag);return Buffer.concat([d.update(bytes),d.final()]).toString("utf8");}catch{return null;}}
 const setup=()=>{const cfg=multi?channelConfig(env):config(env);return cfg&&env.WHATSAPP_APP_SECRET?{...cfg,secret:env.WHATSAPP_APP_SECRET}:null;};
 const liveLink=r=>Boolean(active(r)&&r.whatsappLink?.membershipCreatedAt===r.createdAt&&r.whatsappLink?.phoneHash);
 const linked=(r,cfg,from=cfg?.recipient)=>Boolean(cfg&&number(from)&&liveLink(r)&&r.whatsappLink.phoneHash===digest(cfg.secret,from));
 const owner=(cfg,from=cfg?.recipient)=>Object.entries(data.resellers||{}).find(([,r])=>linked(r,cfg,from))?.[0];
 const phoneRecords=(cfg,from)=>Object.entries(data.resellers||{}).filter(([,r])=>r.whatsappLink?.phoneHash===digest(cfg.secret,from));
 function standaloneState(from){
  const cfg=setup();if(!multi||!cfg||!number(from))return null;
  const rows=phoneRecords(cfg,from);
  if(!rows.length)return "new";
  if(rows.length!==1)return "blocked";
  const [,r]=rows[0];
  return r.channel==="whatsapp_only"&&!r.removedAt&&r.active!==true?"pending":"blocked";
 }
 async function registerStandalone(from,rawName){
  const cfg=setup();if(!multi||!cfg||!number(from)||busy||standaloneState(from)!=="new")return null;
  const name=String(rawName||"").replace(/[\p{Cc}\p{Cf}]/gu," ").trim().slice(0,80)||"WhatsApp reseller";
  const records=data.resellers||={};let id;
  do{id="WA-"+crypto.randomBytes(6).toString("hex");}while(records[id]);
  const at=new Date(now()).toISOString();
  const r={id,name,username:"",channel:"whatsapp_only",active:false,creditAuthorized:false,tier:"Rate 1",specialPrices:{},createdAt:at,createdBy:"whatsapp_registration",lastSeen:at,whatsappLink:{phoneHash:digest(cfg.secret,from),recipientCipher:seal(cfg.secret,from),membershipCreatedAt:at,linkedAt:at}};
  busy=true;records[id]=r;
  try{await saveData({strict:true});return {id,name};}catch(e){if(records[id]===r)delete records[id];throw e;}finally{busy=false;}
 }
 function status(id){const r=data.resellers?.[String(id)];return liveLink(r)?"LINKED":r?.channel==="whatsapp_only"&&!r.removedAt&&r.whatsappLink?.phoneHash?"LINKED · PENDING":"NOT LINKED";}
 function issue(id){
  const cfg=setup(),key=String(id),r=data.resellers?.[key];
  if(!cfg||busy||!active(r))throw Error("WhatsApp linking unavailable or reseller inactive.");
  if(liveLink(r)||!multi&&owner(cfg))throw Error("A WhatsApp link already exists. Unlink it first.");
  if((multi?requests.get(key):pending)?.expires>now())throw Error("A link request is already pending. Use the existing code or cancel it.");
  const code=crypto.randomBytes(16).toString("hex");
  const request={id:key,membership:r.createdAt,hash:digest(cfg.secret,code),...(multi?{}:{phoneHash:digest(cfg.secret,cfg.recipient)}),issued:now(),expires:now()+TTL};
  if(multi){for(const [id,p] of requests)if(p.expires<=now())requests.delete(id);requests.set(key,request);}else pending=request;
  return {code,expires:request.expires};
 }
 function cancel(id){if(!busy){if(multi)requests.delete(String(id));else if(pending?.id===String(id))pending=null;}}
 async function unlink(id){
  if(busy)throw Error("Link update in progress.");
  const key=String(id),r=data.resellers?.[key];
  cancel(key);
  if(!r?.whatsappLink)return;
  busy=true;const old=r.whatsappLink;delete r.whatsappLink;
  try{await saveData({strict:true});}catch(e){if(data.resellers?.[key]===r)r.whatsappLink=old;throw e;}finally{busy=false;}
 }
 async function consume(code,from,cfg,time){
  if(busy||!number(from)||!multi&&from!==cfg.recipient)return false;
  const hash=digest(cfg.secret,code),p=multi?[...requests.values()].find(p=>p.hash===hash):pending;
  if(!p||time>p.expires||p.hash!==hash||!multi&&digest(cfg.secret,from)!==p.phoneHash)return false;
  const r=data.resellers?.[p.id];
  if(multi)requests.delete(p.id);else pending=null;
  if(!active(r)||r.createdAt!==p.membership||liveLink(r)||owner(cfg,from)||multi&&phoneRecords(cfg,from).some(([id])=>id!==p.id))return false;
  busy=true;const old=r.whatsappLink;
  r.whatsappLink={phoneHash:digest(cfg.secret,from),...(multi?{recipientCipher:seal(cfg.secret,from)}:{}),membershipCreatedAt:r.createdAt,linkedAt:new Date(time).toISOString()};
  try{await saveData({strict:true});log("WHATSAPP_RESELLER_LINK_SAVED");return true;}catch{if(data.resellers?.[p.id]===r){if(old)r.whatsappLink=old;else delete r.whatsappLink;}log("WHATSAPP_RESELLER_LINK_SAVE_FAILED");return false;}finally{busy=false;}
 }
 async function reply(cfg,from=cfg.recipient){
  try{
   const res=await fetcher("https://graph.facebook.com/"+cfg.version+"/"+cfg.phone+"/messages",{method:"POST",headers:{Authorization:"Bearer "+cfg.token,"Content-Type":"application/json"},body:JSON.stringify({messaging_product:"whatsapp",recipient_type:"individual",to:from,type:"text",text:{preview_url:false,body:multi?"✅ EH Gameshop\nWhatsApp account linked successfully.\nSend MENU to open your reseller account.": "✅ EH Gameshop\nWhatsApp account linked successfully.\nThis is a linking test only. Ordering is not enabled."}}),signal:AbortSignal.timeout(10000)});
   log(res.ok?"WHATSAPP_LINK_REPLY_ACCEPTED":"WHATSAPP_LINK_REPLY_FAILED");
  }catch{log("WHATSAPP_LINK_REPLY_NETWORK_ERROR");}
 }
 async function handle(event){
  const cfg=setup();if(!cfg||!(multi?requests.size:pending)||busy)return;
  for(const e of event.entry||[]){
   if(!Array.isArray(e?.changes))continue;
   for(const c of e.changes){
    const v=c?.value;
    if(c?.field!=="messages"||v?.messaging_product!=="whatsapp"||v?.metadata?.phone_number_id!==cfg.phone||!Array.isArray(v.messages))continue;
    for(const m of v.messages){
     const t=now(),at=Number(m?.timestamp)*1000;
     if(!number(m?.from)||!multi&&m.from!==cfg.recipient||m.type!=="text"||!Number.isFinite(at)||at<t-TTL||at>t+60000||typeof m.text?.body!=="string")continue;
     const match=/^LINK ([a-f0-9]{32})$/i.exec(m.text.body.trim());
     if(match&&await consume(match[1].toLowerCase(),m.from,cfg,t)){await reply(cfg,m.from);if(!multi)return;}
    }
   }
  }
 }
 function panelAccount(from){
  const cfg=setup();if(!cfg||busy||!number(from)||!multi&&from!==cfg.recipient)return null;
  const matches=Object.values(data.resellers||{}).filter(r=>linked(r,cfg,from));
  return matches.length===1?{creditAuthorized:matches[0].creditAuthorized===true}:null;
 }
 function panelDetails(from){
  const cfg=setup();if(!cfg||busy||!number(from)||!multi&&from!==cfg.recipient)return null;
  const matches=Object.entries(data.resellers||{}).filter(([,r])=>linked(r,cfg,from));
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
 function youtubeIdentity(from){
  const cfg=setup();if(!cfg||busy||!number(from)||!multi&&from!==cfg.recipient)return null;
  const matches=Object.entries(data.resellers||{}).filter(([,r])=>linked(r,cfg,from));
  if(matches.length!==1)return null;
  const [id,r]=matches[0];if(require("./sandbox-reseller").isOwner(id))return null;
  return {id,membership:r.createdAt};
 }
 function recipientFor(id,member){const cfg=setup(),r=data.resellers?.[String(id)];if(!cfg||!liveLink(r)||r.createdAt!==member)return null;const from=multi&&r.whatsappLink.recipientCipher?unseal(cfg.secret,r.whatsappLink.recipientCipher):cfg.recipient;const a=youtubeIdentity(from);return a&&a.id===String(id)&&a.membership===member?from:null;}
 if(multi)youtubeIdentity.recipientFor=recipientFor;
 return {status,issue,cancel,unlink,handle,panelAccount,panelDetails,youtubeIdentity,standaloneState,registerStandalone};
}
module.exports={createLinkPilot};
