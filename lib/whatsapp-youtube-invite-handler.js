"use strict";
const {randomBytes}=require("node:crypto");
const {normalize,valid}=require("./shared-youtube-invite-engine");
const FOOTER="EH GAMESHOP • RESELLER NETWORK";
const money=n=>"৳"+Number(n).toFixed(2);
const btn=(header,body,rows)=>({type:"button",header:{type:"text",text:header},body:{text:body},footer:{text:FOOTER},action:{buttons:rows.map(([id,title])=>({type:"reply",reply:{id:"ehwa:"+id,title}}))}});
const home=["home","Main menu"],start=["yt:start","New invitation"],status=["yt:status","Check status"],cancel=["yt:cancel","Cancel"];
const clean=(x,n)=>Array.from(String(x||"").replace(/[\r\n*_\x60~]/g," ")).slice(0,n).join("");
function createHandler({engine,identity,now=Date.now}){
 let draft=null;
 const matches=a=>draft&&draft.id===a.id&&draft.membership===a.membership&&draft.expires>now();
 const isInput=(action,text)=>typeof action==="string"&&action.startsWith("yt:")||(!action&&typeof text==="string"&&!!draft);
 const clear=()=>{draft=null;};
 async function handle(action,text,from){
  const a=identity(from);if(!a){clear();return null;}
  if(action==="yt:status"){const rows=engine.status(a);return btn("INVITATION STATUS",rows.length?rows.map(o=>"> *"+o.id+"* · "+o.status+" · "+money(o.price)).join("\n\n"):"No invitation requests yet.",[start,home]);}
  if(action==="yt:cancel"){clear();return btn("CANCELLED","No new order submitted.",[start,home]);}
  if(action==="yt:start"){
   const packages=engine.packages(a.id);
   if(!packages.length){clear();return btn("YOUTUBE INVITATION","No authorized invitation packages are configured for your account.",[status,home]);}
   const nonce=randomBytes(16).toString("hex");draft={...a,expires:now()+900000,step:"package",nonce,packages};
   return {type:"list",header:{type:"text",text:"YOUTUBE INVITATION"},body:{text:"*Choose your package*\n\nThe existing invitation engine processes confirmed requests."},footer:{text:FOOTER},action:{button:"Choose package",sections:[{title:"AVAILABLE PACKAGES",rows:packages.map((p,i)=>({id:"ehwa:yt:pkg:"+nonce+":"+i,title:clean(p.title,24),description:clean(money(p.price)+" · "+p.mode.replace(/_/g," "),72)}))}]}};
  }
  if(!matches(a)){clear();return btn("SESSION EXPIRED","Open a new invitation request.",[start,status,home]);}
  const pick=/^yt:pkg:([a-f0-9]{32}):(\d)$/.exec(action||"");
  if(pick&&draft.step==="package"&&pick[1]===draft.nonce){
   const p=draft.packages[Number(pick[2])];if(!p)return btn("INVALID PACKAGE","Choose again.",[start,home]);
   draft={...a,step:"email",p,expires:now()+900000};return btn("ENTER EMAIL","*"+clean(p.title,80)+"*\n> Charge · "+money(p.price)+"\n\nEnter the recipient's eligible Google Account email.",[cancel,home]);
  }
  if(action==="yt:edit"&&["email","confirm"].includes(draft.step)){draft={...a,step:"email",p:draft.p,expires:now()+900000};return btn("ENTER EMAIL","Enter the corrected email address.",[cancel,home]);}
  if(!action&&draft.step==="email"){
   const email=normalize(text);
   if(!valid(email))return btn("INVALID EMAIL","Enter a valid email address. Never send a password or OTP.",[cancel,home]);
   draft={...draft,email,step:"confirm",nonce:randomBytes(16).toString("hex"),expires:now()+600000};
   return btn("CONFIRM INVITATION","*"+clean(draft.p.title,80)+"*\n\n> Email · "+email+"\n> Charge · "+money(draft.p.price)+"\n\nConfirm only for an eligible household member. The existing runner will process this request automatically.",[["yt:confirm:"+draft.nonce,"Confirm invite"],["yt:edit","Change email"],cancel]);
  }
  const m=/^yt:confirm:([a-f0-9]{32})$/.exec(action||"");
  if(m&&draft.step==="confirm"&&m[1]===draft.nonce){
   const d=draft;clear();
   try{const r=await engine.submit({identity:a,packageCode:d.p.code,email:d.email,idempotencyKey:d.nonce,quotedPrice:d.p.price});
    return btn("REQUEST SUBMITTED","*"+r.order.id+"*\n\n> Status · "+(r.duplicate?"Existing request":"Waiting for runner")+"\n> Charge · "+money(r.order.price)+"\n\nInvitation sent will appear only after the worker confirms it.",[status,home]);
   }catch{return btn("REQUEST NOT CONFIRMED","Check status before trying again. The package, permission, recipient, or database may have changed.",[status,home]);}
  }
  return btn("INVITATION","Use the current selection or start again.",[start,cancel,home]);
 }
 return {isInput,handle,clear};
}
module.exports={createHandler};
