"use strict";
const {config}=require("./whatsapp-test-reply");
async function notify({order,job,identity,env=process.env,now=Date.now,fetcher=globalThis.fetch,log=console.info}){
 const cfg=config(env);
 if(!cfg||!["sent","failed","review"].includes(job?.state)||!order?.waMembership)return false;
 const a=identity(cfg.recipient);
 if(!a||a.id!==String(order.resellerId)||a.membership!==order.waMembership)return false;
 // The order was confirmed by the linked user. Do not initiate an
 // untemplated notification outside that conversation's 24-hour window.
 const age=now()-Date.parse(order.createdAt);
 if(!Number.isFinite(age)||age<0||age>=23*60*60*1000)return false;
 const status=order.waRefundedAt?"FAILED / REFUNDED":job.state==="sent"?"✅ INVITATION SENT":job.state==="review"?"RESULT UNCONFIRMED":"INVITATION ATTEMPT FAILED";
 const body={messaging_product:"whatsapp",recipient_type:"individual",to:cfg.recipient,type:"interactive",interactive:{type:"button",header:{type:"text",text:status},body:{text:"*Order "+order.id+"*\n\n"+(job.state==="sent"?"*SUCCESSFULLY DELIVERED*\n\n> Status · Invitation sent\n> Delivery · Automatic\n\nGoogle confirmed that the invitation was sent. Recipient acceptance is still pending.":order.waRefundedAt?"The invitation was confirmed unsuccessful. The charge has been credited back to your account.":"Check the current runner status before retrying.")},footer:{text:"EH GAMESHOP • RESELLER NETWORK"},action:{buttons:[{type:"reply",reply:{id:"ehwa:yt:status",title:"Check status"}},{type:"reply",reply:{id:"ehwa:home",title:"Main menu"}}]}}};
 try{
  const res=await fetcher("https://graph.facebook.com/"+cfg.version+"/"+cfg.phone+"/messages",{method:"POST",headers:{Authorization:"Bearer "+cfg.token,"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  const result=await res.json().catch(()=>null);
  if(res.ok&&result?.messages?.[0]?.id){log("WHATSAPP_YOUTUBE_RESULT_ACCEPTED",job.state);return true;}
  log("WHATSAPP_YOUTUBE_RESULT_FAILED",Number(res.status)||0);return false;
 }catch{log("WHATSAPP_YOUTUBE_RESULT_NETWORK_ERROR");return false;}
}
module.exports={notify};
