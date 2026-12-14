"use strict";
const {paymentNumbers,paymentInstructions}=require("./v1216-corrections");
const {verificationState}=require("./reseller-due-payment");
const {config,channelConfig}=require("./whatsapp-test-reply");
const money=n=>"৳"+Number(n).toFixed(2);
const footer="ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ • ᴀᴜᴛᴏ ᴘᴀʏᴍᴇɴᴛ";
const home=["home","Main menu"],status=["pay:status","Payment status"],finance=["finance","Account statement"],cancel=["pay:cancel","Cancel"];
const card=(title,body,buttons)=>({type:"button",header:{type:"text",text:title},body:{text:body},footer:{text:footer},action:{buttons:buttons.map(([id,title])=>({type:"reply",reply:{id:"ehwa:"+id,title}}))}});
function resultCard(r,due){
 const state=verificationState(r),verified=state==="Verified",auto=r.confirmedBy==="SMS Activity";
 const title=verified?"✓ PAYMENT VERIFIED":state==="Rejected"?"PAYMENT REJECTED":state==="Verifying"?"◈ VERIFYING PAYMENT":"PAYMENT PENDING REVIEW";
 return card(title,"*REQUEST ·* `"+r.id+"`\n\n> Method · "+r.paymentMethod+"\n> Transaction ID · `"+r.transactionId+"`\n> Amount · "+money(r.amount)+"\n\n*REMAINING DUE*\n"+money(due)+"\n\n"+(verified?(auto?"⚙︎ Automatically verified & updated.":"Payment verified & updated."):state==="Verifying"?"Checking the existing SMS receipt. Do not submit again.":state==="Rejected"?"Payment could not be verified. Contact support.":"Automatic matching has not confirmed this payment. Existing review process applies."),[status,finance,home]);
}
function createPayment({data,identity,submit,dueFor,env=process.env,now=Date.now,saveData,fetcher=globalThis.fetch,log=console.info}){
 const drafts=new Map(),inFlight=new Set();
 const key=a=>a.id+":"+a.membership;
 const get=from=>{const a=identity(from);if(!a)return null;const k=key(a),d=drafts.get(k);if(d&&d.expires<=now())drafts.delete(k);return {a,k,d:drafts.get(k)};};
 const isInput=(action,text,from)=>typeof action==="string"&&action.startsWith("pay:")||(!action&&typeof text==="string"&&!!get(from)?.d);
 const clear=from=>{const x=get(from);if(x)drafts.delete(x.k);};
 const owned=a=>(data.dueClearanceRequests||[]).filter(r=>r.source==="whatsapp"&&String(r.resellerId)===String(a.id)&&r.waMembership===a.membership);
 async function handle(action,input,from){
  const x=get(from);if(!x)return null;const {a,k,d}=x;
  if(action==="pay:cancel"){clear(from);return card("PAYMENT CANCELLED","No new payment request submitted.",[finance,home]);}
  if(action==="pay:status"){const r=owned(a).at(-1);return r?resultCard(r,dueFor(a.id)):card("PAYMENT STATUS","No WhatsApp payment submissions yet.",[finance,home]);}
  if(action==="pay:start"){const r=data.resellers?.[a.id],due=dueFor(a.id);clear(from);if(!r?.creditAuthorized||!Number.isFinite(due)||due<=0)return card("CLEAR DUE","No eligible outstanding balance.",[finance,home]);drafts.set(k,{step:"amount",expires:now()+900000});return card("CLEAR DUE","*OUTSTANDING DUE*\n"+money(due)+"\n\nEnter the amount to clear.",[cancel,home]);}
  if(!d)return card("PAYMENT SESSION EXPIRED","Start a new payment request.",[["pay:start","Clear due"],status,home]);
  if(!action&&d.step==="amount"){const amount=Number(String(input||"").replace(/[,৳\s]/g,""));const due=dueFor(a.id);if(!Number.isFinite(amount)||amount<=0||amount>due||Math.abs(amount*100-Math.round(amount*100))>0.000001)return card("INVALID AMOUNT","Enter up to "+money(due)+".",[cancel,home]);const methods=Object.entries(paymentNumbers(env)).filter(([,number])=>number);if(!methods.length){clear(from);return card("PAYMENT UNAVAILABLE","No receiving numbers configured. Contact support.",[home]);}drafts.set(k,{...d,step:"method",amount});return card("PAYMENT METHOD","Choose your configured receiving method.",methods.map(([method])=>["pay:method:"+method,method]));}
  if(d.step==="method"&&/^pay:method:(bKash|Nagad|Rocket)$/.test(action||"")){const method=action.split(":")[2],number=paymentNumbers(env)[method];if(!number)return card("PAYMENT UNAVAILABLE","Choose a configured payment method.",[cancel,home]);drafts.set(k,{...d,step:"trx",method});return card("PAYMENT INSTRUCTIONS",paymentInstructions(method,number,d.amount),[cancel,home]);}
  if(!action&&d.step==="trx"){const trx=String(input||"").trim().toUpperCase();if(!/^[A-Z0-9]{4,100}$/.test(trx))return card("INVALID TRANSACTION ID","Enter the Transaction ID only. Never send a PIN or OTP.",[cancel,home]);try{const result=await submit({resellerId:a.id,amount:d.amount,paymentMethod:d.method,transactionId:trx,source:"whatsapp",waMembership:a.membership});clear(from);return resultCard(result.item,result.due);}catch(e){clear(from);return card("PAYMENT NOT CONFIRMED",e.persistenceUncertain?"Check payment status before retrying.": "Submission was not accepted. Check the current balance and Transaction ID before retrying.",[status,finance,home]);}}
  return card("PAYMENT","Continue the current payment step or cancel.",[cancel,home]);
 }
 async function notifyResults(){
  const multi=env.WHATSAPP_MULTI_RESELLER==="1",base=multi?channelConfig(env):config(env);if(!base)return;
  const rows=multi?(data.dueClearanceRequests||[]).filter(r=>r.source==="whatsapp"&&r.waMembership):(()=>{const a=identity(base.recipient);return a?owned(a):[];})();
  for(const r of rows){const cfg={...base,recipient:multi?identity.recipientFor?.(String(r.resellerId),r.waMembership):base.recipient};if(!cfg.recipient)continue;const a=identity(cfg.recipient);if(!a||a.id!==String(r.resellerId)||a.membership!==r.waMembership)continue;const age=now()-Date.parse(r.createdAt),state=verificationState(r);if(!Number.isFinite(age)||age<0||age>=23*3600000||state==="Verifying"||state==="Pending Review"||r.waPaymentNoticeState===state||inFlight.has(r.id))continue;
   // Wait until the submit reply is out of the webhook path. Save the delivery marker before sending; status lookup remains available if transport fails.
   if(age<5000)continue;inFlight.add(r.id);const before=r.waPaymentNoticeState;r.waPaymentNoticeState=state;
   try{await saveData({strict:true});const current=identity(cfg.recipient);if(current?.id!==a.id||current.membership!==a.membership)continue;const response=await fetcher("https://graph.facebook.com/"+cfg.version+"/"+cfg.phone+"/messages",{method:"POST",headers:{Authorization:"Bearer "+cfg.token,"Content-Type":"application/json"},body:JSON.stringify({messaging_product:"whatsapp",recipient_type:"individual",to:cfg.recipient,type:"interactive",interactive:resultCard(r,dueFor(a.id))}),signal:AbortSignal.timeout(10000)});log(response.ok?"WHATSAPP_PAYMENT_NOTICE_ACCEPTED":"WHATSAPP_PAYMENT_NOTICE_FAILED",state);}catch{if(before===undefined)delete r.waPaymentNoticeState;else r.waPaymentNoticeState=before;log("WHATSAPP_PAYMENT_NOTICE_ERROR");}finally{inFlight.delete(r.id);}
  }
 }
 return {isInput,clear,handle,notifyResults};
}
module.exports={createPayment,resultCard};
