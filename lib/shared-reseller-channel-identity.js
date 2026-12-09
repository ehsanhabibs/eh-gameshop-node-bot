"use strict";
const crypto=require("node:crypto");
const membership=require("./reseller-membership");
const TTL=10*60*1000;
const phoneOk=x=>typeof x==="string"&&/^[1-9][0-9]{6,14}$/.test(x);
const tgOk=x=>typeof x==="string"&&/^[1-9][0-9]{0,15}$/.test(x)&&Number(x)<=4503599627370495;
const active=r=>membership.registered(r)&&r.active===true&&!!r.createdAt;
function createChannelIdentity({data,saveData,secret,legacyTestRecipient,now=Date.now,random=crypto.randomBytes,isAdmin=()=>false}){
 if(typeof secret!=="string"||secret.length<16)throw Error("Channel identity secret unavailable");
 const hash=x=>crypto.createHmac("sha256",secret).update("eh-whatsapp-link:"+x).digest("hex");
 const codeHash=x=>crypto.createHmac("sha256",secret).update("eh-channel-code:"+x).digest("hex");
 const entries=()=>Object.entries(data.resellers||{});
 const pending=new Map();
 let busy=false;
 const liveWA=r=>!!r.whatsappLink&&r.whatsappLink.membershipCreatedAt===r.createdAt&&typeof r.whatsappLink.phoneHash==="string";
 const liveTG=(id,r)=>r.telegramLink&&r.telegramLink.membershipCreatedAt===r.createdAt&&tgOk(r.telegramLink.telegramId)?r.telegramLink.telegramId:tgOk(id)&&r.registrationChannel!=="whatsapp"?id:null;
 function find(channel,external){
  if(channel==="whatsapp"&&!phoneOk(external)||channel==="telegram"&&!tgOk(external)||!["telegram","whatsapp"].includes(channel))return [];
  return entries().filter(([id,r])=>channel==="whatsapp"?liveWA(r)&&r.whatsappLink.phoneHash===hash(external):liveTG(id,r)===external);
 }
 function resolve(channel,external){
  if(busy)return null;
  const matches=find(channel,external);
  if(matches.length!==1||!active(matches[0][1]))return null;
  const [id,r]=matches[0];return {id,membership:r.createdAt};
 }
 function recipient(id,createdAt){
  const r=data.resellers?.[id];
  if(!active(r)||r.createdAt!==createdAt||!liveWA(r))return null;
  const phone=r.whatsappLink.phone||legacyTestRecipient;
  if(!phoneOk(phone))return null;
  const a=resolve("whatsapp",phone);
  return a?.id===id&&a.membership===createdAt?phone:null;
 }
 async function registerWhatsApp(phone,name){
  if(!phoneOk(phone)||busy)throw Error("Registration unavailable");
  const existing=find("whatsapp",phone);
  if(existing.length){const a=resolve("whatsapp",phone);if(a)return a;throw Error("Contact admin to restore existing membership");}
  const id="wa_"+random(16).toString("hex");
  if(data.resellers?.[id])throw Error("Account ID collision; retry");
  const createdAt=new Date(now()).toISOString();
  const r={id,name:String(name||"WhatsApp reseller").replace(/[\x00-\x1f\x7f]/g," ").trim().slice(0,80)||"WhatsApp reseller",username:"",registrationChannel:"whatsapp",tier:"Rate 1",active:true,creditAuthorized:false,specialPrices:{},createdAt,createdBy:"whatsapp-registration",whatsappLink:{phoneHash:hash(phone),phone,membershipCreatedAt:createdAt,linkedAt:createdAt}};
  busy=true;(data.resellers||={})[id]=r;
  try{await saveData({strict:true});return {id,membership:createdAt};}catch(e){if(data.resellers[id]===r)delete data.resellers[id];throw e;}finally{busy=false;}
 }
 function prune(){for(const [k,v] of pending)if(v.expires<=now())pending.delete(k);}
 function issue(source,external){
  prune();
  const a=resolve(source,external);if(!a||busy)throw Error("Active account required");
  const r=data.resellers[a.id],target=source==="telegram"?"whatsapp":"telegram";
  if(target==="telegram"&&liveTG(a.id,r)||target==="whatsapp"&&liveWA(r))throw Error("Account already linked");
  if(pending.size>=1000)throw Error("Link service busy");
  for(const [k,v] of pending)if(v.id===a.id)pending.delete(k);
  const code=random(24).toString("hex");
  pending.set(codeHash(code),{...a,source,external,target,expires:now()+TTL});
  return {code,expires:now()+TTL,target};
 }
 async function consume(target,external,code){
  prune();
  if(busy||typeof code!=="string"||!/^[a-f0-9]{48}$/.test(code))throw Error("Invalid or expired link");
  if(target==="telegram"&&(!tgOk(external)||isAdmin(external))||target==="whatsapp"&&!phoneOk(external))throw Error("Invalid link destination");
  const k=codeHash(code),p=pending.get(k);
  if(!p||p.target!==target||!["telegram","whatsapp"].includes(target))throw Error("Invalid or expired link");
  const a=resolve(p.source,p.external),r=data.resellers?.[p.id];
  if(!a||a.id!==p.id||a.membership!==p.membership||!active(r)||r.createdAt!==p.membership)throw Error("Membership changed");
  if(find(target,external).length||target==="telegram"&&liveTG(p.id,r)||target==="whatsapp"&&liveWA(r))throw Error("Account already linked; no automatic merge");
  const field=target==="telegram"?"telegramLink":"whatsappLink",old=r[field];
  const linkedAt=new Date(now()).toISOString();
  r[field]=target==="telegram"?{telegramId:external,membershipCreatedAt:r.createdAt,linkedAt}:{phoneHash:hash(external),phone:external,membershipCreatedAt:r.createdAt,linkedAt};
  pending.delete(k);busy=true;
  try{await saveData({strict:true});return {id:p.id,membership:r.createdAt};}catch(e){if(old===undefined)delete r[field];else r[field]=old;throw e;}finally{busy=false;}
 }
 return {resolve,recipient,registerWhatsApp,issue,consume};
}
module.exports={createChannelIdentity};
