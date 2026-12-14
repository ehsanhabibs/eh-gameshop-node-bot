"use strict";
const {randomBytes,createHash}=require("node:crypto");
const {normalize,valid}=require("./shared-youtube-invite-engine");
const {progressCard}=require("./whatsapp-invite-progress");
const FOOTER="EH GAMESHOP • RESELLER NETWORK";
const money=n=>"৳"+Number(n).toFixed(2);
const btn=(header,body,rows)=>({type:"button",header:{type:"text",text:header},body:{text:body},footer:{text:FOOTER},action:{buttons:rows.map(([id,title])=>({type:"reply",reply:{id:"ehwa:"+id,title}}))}});
const home=["home","Main menu"],start=["yt:start","New invitation"],status=["yt:status","Check status"],cancel=["yt:cancel","Cancel"];
const clean=(x,n)=>Array.from(String(x||"").replace(/[\r\n*_\x60~]/g," ")).slice(0,n).join("");
function createHandler(options){
 const {identity,data={},env=process.env}=options;
 if(env.WHATSAPP_MULTI_RESELLER!=="1")return createSingleHandler(options);
 const scoped=from=>{
  const a=identity(from);if(!a)return null;
  const k=a.id+":"+a.membership;
  const store={};
  Object.defineProperty(store,"whatsappYoutubeDraft",{get(){return data.whatsappYoutubeDrafts?.[k]||(data.whatsappYoutubeDraft?.id===a.id&&data.whatsappYoutubeDraft?.membership===a.membership?data.whatsappYoutubeDraft:null);},set(v){(data.whatsappYoutubeDrafts||={})[k]=v;},configurable:true});
  const proxy=new Proxy(store,{deleteProperty(_target,p){if(p==="whatsappYoutubeDraft"){if(data.whatsappYoutubeDrafts)delete data.whatsappYoutubeDrafts[k];if(data.whatsappYoutubeDraft?.id===a.id&&data.whatsappYoutubeDraft?.membership===a.membership)delete data.whatsappYoutubeDraft;return true;}return Reflect.deleteProperty(_target,p);}});
  return createSingleHandler({...options,data:proxy,identity:f=>f===from?identity(f):null});
 };
 return {isInput:(action,text,from)=>scoped(from)?.isInput(action,text)||false,handle:(action,text,from,event)=>scoped(from)?.handle(action,text,from,event)||null,clear:async from=>{await scoped(from)?.clear();}};
}
function createSingleHandler({engine,identity,data={},saveData=async()=>{},now=Date.now}){
 let draft=data.whatsappYoutubeDraft||null;
 const persist=async next=>{const old=data.whatsappYoutubeDraft;draft=next;if(next)data.whatsappYoutubeDraft=next;else delete data.whatsappYoutubeDraft;try{await saveData({strict:true});}catch(e){draft=old||null;if(old)data.whatsappYoutubeDraft=old;else delete data.whatsappYoutubeDraft;throw e;}};
 const matches=a=>draft&&draft.id===a.id&&draft.membership===a.membership&&draft.expires>now();
 const isInput=(action,text)=>typeof action==="string"&&action.startsWith("yt:")||(!action&&typeof text==="string"&&!!data.whatsappYoutubeDraft);
 const clear=async()=>{if(data.whatsappYoutubeDraft)await persist(null);else draft=null;};
 async function handle(action,text,from,event={}){
  draft=data.whatsappYoutubeDraft||null;
  const a=identity(from);if(!a){await clear();return null;}
  if(action==="yt:status"||action==="yt:lookup"){const rows=engine.status(a,action==="yt:lookup"?String(text||"").trim().slice(6).trim():null);if(rows.length===1&&rows[0].phase)return progressCard(rows[0].id,rows[0].phase);if(action==="yt:status"&&rows[0]?.phase&&!["sent"].includes(rows[0].phase))return progressCard(rows[0].id,rows[0].phase);return btn("INVITATION STATUS",rows.length?rows.map(o=>"> `"+o.id+"` · "+o.status+" · "+money(o.price)).join("\n\n"):"No invitation requests yet.",[start,home]);}
  if(action==="yt:cancel"){await clear();return btn("CANCELLED","No new order submitted.",[start,home]);}
  if(action==="yt:start"){
   const p=engine.directPackage(a.id);
   if(!p){await clear();return btn("INVITATION UNAVAILABLE","WhatsApp Auto Invite, active credit, or the existing YouTube rate is not configured. Contact the administrator.",[status,home]);}
   const nonce=randomBytes(16).toString("hex");
   await persist({...a,expires:now()+900000,step:"email",direct:true,nonce,p,openedAt:now()});
   return btn("YOUTUBE FAMILY INVITE","*"+clean(p.title,80)+"*\n> Charge · "+money(p.price)+"\n\nSend the eligible household member's Google Account email. Sending submits the order automatically at your existing reseller rate.",[cancel,home]);
  }
  if(!matches(a)){await clear();return btn("SESSION EXPIRED","Open a new invitation request.",[start,status,home]);}
  const pick=/^yt:pkg:([a-f0-9]{32}):(\d)$/.exec(action||"");
  if(pick&&draft.step==="package"&&pick[1]===draft.nonce){
   const p=draft.packages[Number(pick[2])];if(!p)return btn("INVALID PACKAGE","Choose again.",[start,home]);
   await persist({...a,step:"email",p,expires:now()+900000});return btn("ENTER EMAIL","*"+clean(p.title,80)+"*\n> Charge · "+money(p.price)+"\n\nEnter the recipient's eligible Google Account email.",[cancel,home]);
  }
  if(action==="yt:edit"&&["email","confirm"].includes(draft.step)){await persist({...a,step:"email",p:draft.p,expires:now()+900000});return btn("ENTER EMAIL","Enter the corrected email address.",[cancel,home]);}
  if(!action&&draft.direct&&["email","submitting"].includes(draft.step)){
   const email=normalize(text);
   if(!valid(email))return btn("INVALID EMAIL","Enter a valid email address. Never send a password or OTP.",[cancel,home]);
   if(Number.isFinite(event.timestamp)&&event.timestamp+1000<draft.openedAt)return btn("INVITATION","This message predates your current session. Send the email again.",[cancel,home]);
   if(draft.step==="submitting"&&draft.email!==email)return btn("REQUEST STATUS","Check the previous submission before starting a new invitation.",[status,home]);
   const nonce=draft.step==="submitting"?draft.nonce:(event.id?createHash("sha256").update(String(event.id)).digest("hex").slice(0,32):draft.nonce);
   if(draft.step!=="submitting")await persist({...draft,step:"submitting",email,nonce});
   const d=draft;
   try{
    const r=await engine.submit({identity:a,packageCode:d.p.code,email:d.email,idempotencyKey:d.nonce,quotedPrice:d.p.price});
    try{await clear();}catch{}
    const current=engine.status(a,r.order.id)[0];
    if(current?.phase)return progressCard(r.order.id,current.phase);
    return btn("INVITATION STATUS","`"+r.order.id+"`\n\n> Status · "+(current?.status||"Request received"),[status,home]);
   }catch{return btn("REQUEST NOT CONFIRMED","Check status before trying again. Your existing rate, access or database may have changed.",[status,home]);}
  }
  if(!action&&draft.step==="email"){
   const email=normalize(text);
   if(!valid(email))return btn("INVALID EMAIL","Enter a valid email address. Never send a password or OTP.",[cancel,home]);
   await persist({...draft,email,step:"confirm",nonce:randomBytes(16).toString("hex"),expires:now()+600000});
   return btn("CONFIRM INVITATION","*"+clean(draft.p.title,80)+"*\n\n> Email · "+email+"\n> Charge · "+money(draft.p.price)+"\n\nConfirm only for an eligible household member. The existing runner will process this request automatically.",[["yt:confirm:"+draft.nonce,"Confirm invite"],["yt:edit","Change email"],cancel]);
  }
  const m=/^yt:confirm:([a-f0-9]{32})$/.exec(action||"");
  if(m&&draft.step==="confirm"&&m[1]===draft.nonce){
   const d=draft;
   try{const r=await engine.submit({identity:a,packageCode:d.p.code,email:d.email,idempotencyKey:d.nonce,quotedPrice:d.p.price});
    try{await clear();}catch{/* saved order is still authoritative; nonce prevents a duplicate */}
    return btn("REQUEST SUBMITTED","*"+r.order.id+"*\n\n> Status · "+(r.duplicate?"Existing request":"Waiting for runner")+"\n> Charge · "+money(r.order.price)+"\n\nInvitation sent will appear only after the worker confirms it.",[status,home]);
   }catch{return btn("REQUEST NOT CONFIRMED","Check status before trying again. The package, permission, recipient, or database may have changed.",[status,home]);}
  }
  return btn("INVITATION","Use the current selection or start again.",[start,cancel,home]);
 }
 return {isInput,handle,clear};
}
module.exports={createHandler};
