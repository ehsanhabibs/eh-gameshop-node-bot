"use strict";
const {config}=require("./whatsapp-test-reply");
const {progressCard}=require("./whatsapp-invite-progress");
// At most one automatic intermediate update per order. Never emit intermediate
// notifications before the initial API response was accepted or after a final result.
const lifecycle=new Map();
function initialAccepted(orderId,now=Date.now()){
 if(typeof orderId!=="string"||!orderId)return;
 for(const [id,v] of lifecycle)if(now-v.at>24*3600000)lifecycle.delete(id);
 if(!lifecycle.has(orderId))lifecycle.set(orderId,{at:now,accepted:true,intermediate:false,final:false,chain:Promise.resolve()});
}
function eligible({order,identity,env,now}){
 const cfg=config(env);
 if(!cfg||!order?.waMembership)return null;
 const a=identity(cfg.recipient);
 if(!a||a.id!==String(order.resellerId)||a.membership!==order.waMembership)return null;
 const age=now()-Date.parse(order.createdAt);
 return Number.isFinite(age)&&age>=0&&age<23*3600000?cfg:null;
}
async function send(cfg,interactive,fetcher,log,marker,phase){
 const body={messaging_product:"whatsapp",recipient_type:"individual",to:cfg.recipient,type:"interactive",interactive};
 const url="https://graph.facebook.com/"+cfg.version+"/"+cfg.phone+"/messages";
 const post=async()=>{const res=await fetcher(url,{method:"POST",headers:{Authorization:"Bearer "+cfg.token,"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});return {res,result:await res.json().catch(()=>null)};};
 try{
  let {res,result}=await post();
  // Retry text-only only on a definite media/parameter rejection, never a timeout.
  if(!res.ok&&interactive.header?.type==="image"&&[100,131051,131053].includes(Number(result?.error?.code))){
   body.interactive={...interactive,header:{type:"text",text:"✅ INVITATION SENT"}};
   ({res,result}=await post());
  }
  if(res.ok&&result?.messages?.[0]?.id){log(marker+"_ACCEPTED",phase);return true;}
  log(marker+"_FAILED",Number(res.status)||0);return false;
 }catch{log(marker+"_NETWORK_ERROR");return false;}
}
async function notifyProgress({order,job,phase,identity,env=process.env,now=Date.now,fetcher=globalThis.fetch,log=console.info}){
 if(phase!=="prepared"||!job?.preparedAt||job.state!=="sending"||order?.status==="Completed"||order?.status==="Cancelled")return false;
 const cfg=eligible({order,identity,env,now}),v=lifecycle.get(order?.id);
 if(!cfg||!v?.accepted||v.intermediate||v.final)return false;
 v.intermediate=true;
 v.chain=v.chain.then(()=>v.final?false:send(cfg,progressCard(order.id,"prepared"),fetcher,log,"WHATSAPP_YOUTUBE_PROGRESS",phase));
 return v.chain;
}
async function notify({order,job,identity,env=process.env,now=Date.now,fetcher=globalThis.fetch,log=console.info}){
 const cfg=eligible({order,identity,env,now});
 if(!cfg||!["sent","failed","review"].includes(job?.state))return false;
 const v=lifecycle.get(order.id)||{at:now(),accepted:false,chain:Promise.resolve()};
 lifecycle.set(order.id,v);
 v.final=true;
 const status=order.waRefundedAt?"FAILED / REFUNDED":job.state==="review"?"RESULT UNCONFIRMED":"INVITATION ATTEMPT FAILED";
 const interactive=job.state==="sent"?progressCard(order.id,"sent",{media:env.WHATSAPP_MEDIA_HEADER==="1"}):{type:"button",header:{type:"text",text:status},body:{text:"*Order "+order.id+"*\n\n"+(order.waRefundedAt?"The invitation was confirmed unsuccessful. The charge has been credited back to your account.":"Check the current runner status before retrying.")},footer:{text:"EH GAMESHOP • RESELLER NETWORK"},action:{buttons:[{type:"reply",reply:{id:"ehwa:yt:status",title:"Check status"}},{type:"reply",reply:{id:"ehwa:home",title:"Main menu"}}]}};
 v.chain=v.chain.then(()=>send(cfg,interactive,fetcher,log,"WHATSAPP_YOUTUBE_RESULT",job.state));
 return v.chain;
}
module.exports={notify,notifyProgress,initialAccepted};
