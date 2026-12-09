"use strict";
const crypto=require("node:crypto");
const TTL=10*60*1000;
const FOOTER="EH GAMESHOP • PERSONAL ACCESS";
const buttons=(header,body,rows)=>({type:"button",header:{type:"text",text:header},body:{text:body},footer:{text:FOOTER},action:{buttons:rows.map(([id,title])=>({type:"reply",reply:{id:"ehwa:"+id,title}}))}});
const home=["home","Main menu"],start=["personal","New request"],status=["personal:status","Check status"];
const emailOf=v=>{const e=String(v||"").trim().toLowerCase();return e.length<=200&&/^[a-z0-9.!#$%&'+/=?^_{}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(e)?e.replace(/@googlemail\.com$/,"@gmail.com"):null;};
function createPersonalInvite({data,saveData,identity,notifyAdmin=async()=>{},now=Date.now,log=console.info}){
 let draft=null,busy=false;
 const list=()=>Array.isArray(data.whatsappPersonalInvites)?data.whatsappPersonalInvites:[];
 const belongs=(r,a)=>r.ownerId===a.id&&r.membership===a.membership;
 const same=(d,a)=>d&&belongs(d,a)&&d.expires>now();
 const matches=(a)=>list().filter(r=>belongs(r,a));
 function isInput(action,text){return action==="personal"||String(action||"").startsWith("personal:")||(!action&&typeof text==="string"&&!!draft);}
 async function handle(action,text,from){
  const a=identity(from);
  if(!a){draft=null;return null;}
  if(busy)return buttons("PERSONAL INVITATION","Request is being saved. Check status.",[status,home]);
  if(action==="personal:status"){
   const rows=matches(a).slice(-5).reverse();
   return buttons("INVITATION STATUS",rows.length?rows.map(r=>"> *"+r.id+"* · "+r.status).join("\n\n")+"\n\n_Sent (admin reported) is not acceptance confirmation._":"No personal requests found.",[start,home]);
  }
  if(action==="personal:cancel"){draft=null;return buttons("REQUEST CANCELLED","No new request was submitted.",[start,home]);}
  if(action==="personal"){
   draft={ownerId:a.id,membership:a.membership,expires:now()+TTL,step:"email"};
   return buttons("PERSONAL FAMILY INVITE","*Household invitation · Free*\n\nEnter the email address of an eligible member of your own household. This creates a request for review, not an automatic invitation.\n\nNo order charge or due.",[["personal:cancel","Cancel"],home]);
  }
  if(action==="personal:edit"&&same(draft,a)){draft={ownerId:a.id,membership:a.membership,expires:now()+TTL,step:"email"};return buttons("ENTER EMAIL","Send the eligible household member's email.",[["personal:cancel","Cancel"],home]);}
  if(action==="personal:status"||!same(draft,a)){draft=null;return buttons("PERSONAL INVITATION","This request session expired. Open a new request.",[start,status,home]);}
  if(!action&&draft.step==="email"){
   const email=emailOf(text);
   if(!email)return buttons("ENTER EMAIL","Enter a valid email address. Do not send passwords or OTPs.",[["personal:cancel","Cancel"],home]);
   draft={...draft,email,step:"confirm",nonce:crypto.randomBytes(16).toString("hex"),expires:now()+TTL};
   return buttons("REVIEW REQUEST","*Personal household invitation*\n\nEmail: "+email+"\nCharge: ৳0.00\n\nConfirm only if this recipient is eligible and lives in your household. The family manager must review and send the invitation separately.",[["personal:confirm:"+draft.nonce,"Confirm request"],["personal:edit","Change email"],["personal:cancel","Cancel"]]);
  }
  if(!action)return buttons("REVIEW REQUEST","Use the confirmation buttons, or cancel this request.",[["personal:cancel","Cancel"],home]);
  const m=/^personal:confirm:([a-f0-9]{32})$/.exec(action);
  if(!m||draft.step!=="confirm"||m[1]!==draft.nonce)return buttons("PERSONAL INVITATION","Invalid confirmation.",[status,home]);
  const d=draft;draft=null;
  const prior=matches(a).find(r=>r.nonce===d.nonce||r.email===d.email&&["PENDING REVIEW","SENT (ADMIN REPORTED)"].includes(r.status));
  if(prior)return buttons("REQUEST EXISTS","Request "+prior.id+" already exists. Status: "+prior.status,[status,home]);
  if(list().length>=5000)return buttons("PERSONAL INVITATION","Request storage limit reached. Contact support.",[home]);
  const record={id:"PI-"+crypto.randomBytes(10).toString("hex").toUpperCase(),nonce:d.nonce,ownerId:a.id,membership:a.membership,email:d.email,status:"PENDING REVIEW",createdAt:new Date(now()).toISOString(),charge:0};
  busy=true;
  try{
   (data.whatsappPersonalInvites||=[]).push(record);
   try{await saveData({strict:true});}catch{data.whatsappPersonalInvites=data.whatsappPersonalInvites.filter(r=>r!==record);log("WHATSAPP_PERSONAL_SAVE_FAILED");return buttons("REQUEST NOT SAVED","The request could not be saved. Start again.",[start,home]);}
   log("WHATSAPP_PERSONAL_REQUEST_SAVED");
   try{await notifyAdmin(record);}catch{log("WHATSAPP_PERSONAL_ADMIN_NOTICE_FAILED");}
   return buttons("REQUEST RECEIVED","*"+record.id+"*\n\n> Status · PENDING REVIEW\n> Charge · ৳0.00\n\nNo invitation has been sent yet.",[status,home]);
  }finally{busy=false;}
 }
 async function review(id,outcome){
  if(busy)throw Error("A request is being saved.");
  const r=list().find(x=>x.id===id);
  if(!r||r.status!=="PENDING REVIEW"||!["sent","declined"].includes(outcome))return false;
  const old={...r};busy=true;
  try{r.status=outcome==="sent"?"SENT (ADMIN REPORTED)":"DECLINED";r.reviewedAt=new Date(now()).toISOString();try{await saveData({strict:true});}catch(e){delete r.reviewedAt;Object.assign(r,old);throw e;}return true;}finally{busy=false;}
 }
 function pending(){return list().filter(r=>r.status==="PENDING REVIEW").slice(-10).map(r=>({id:r.id,email:r.email}));}
 return {isInput,handle,review,pending,clear:()=>{draft=null;}};
}
module.exports={createPersonalInvite,emailOf};
