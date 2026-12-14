"use strict";
const REPLY="✅ EH Gameshop\nWhatsApp Auto Reply Test successful.\nThis is a test only. No order has been placed.";
function channelConfig(env){
 const phone=String(env.WHATSAPP_PHONE_NUMBER_ID||"").trim();
 const recipient=String(env.WHATSAPP_TEST_RECIPIENT||"").trim().replace(/^\+/,"");
 const token=env.WHATSAPP_ACCESS_TOKEN;
 const version=String(env.WHATSAPP_GRAPH_VERSION||"v27.0");
 if(!/^\d{8,25}$/.test(phone)||typeof token!=="string"||!token||!/^v\d{1,3}\.0$/.test(version))return null;
 return {phone,recipient,token,version};
}
function config(env){const cfg=channelConfig(env);return cfg&&/^\d{7,15}$/.test(cfg.recipient)?cfg:null;}
function select(event,cfg,now){
 const matches=[];
 for(const entry of event.entry||[]){
  if(!Array.isArray(entry?.changes))continue;
  for(const change of entry.changes){
   const v=change?.value;
   if(change?.field!=="messages"||v?.messaging_product!=="whatsapp"||v?.metadata?.phone_number_id!==cfg.phone||!Array.isArray(v.messages))continue;
   for(const m of v.messages){
    const age=now-Number(m?.timestamp)*1000;
    if(m?.from!==cfg.recipient||m.type!=="text"||typeof m.id!=="string"||!m.id||m.id.length>512||!Number.isFinite(age)||age< -60000||age>600000)continue;
    if(typeof m.text?.body!=="string"||!["hi","eh gameshop test"].includes(m.text.body.trim().toLowerCase()))continue;
    matches.push(m.id);
   }
  }
 }
 return matches;
}
function createTestReply({env=process.env,fetcher=globalThis.fetch,now=Date.now,log=console.info}={}){
 const seen=new Map();let lastSend=-Infinity;
 return async event=>{
  const cfg=config(env);if(!cfg)return;
  const time=now();
  for(const [id,at] of seen)if(time-at>600000)seen.delete(id);
  const ids=select(event,cfg,time);
  for(const id of ids){
   if(seen.has(id)||seen.size>=1000||time-lastSend<10000)continue;
   seen.set(id,time);lastSend=time;
   try{
    const response=await fetcher("https://graph.facebook.com/"+cfg.version+"/"+cfg.phone+"/messages",{
     method:"POST",headers:{"Authorization":"Bearer "+cfg.token,"Content-Type":"application/json"},
     body:JSON.stringify({messaging_product:"whatsapp",recipient_type:"individual",to:cfg.recipient,type:"text",text:{preview_url:false,body:REPLY}}),
     signal:AbortSignal.timeout(10000)
    });
    const data=await response.json().catch(()=>null);
    if(response.ok&&Array.isArray(data?.messages)&&data.messages[0]?.id)log("WHATSAPP_AUTO_REPLY_ACCEPTED");
    else {const code=Number(data?.error?.code);log("WHATSAPP_AUTO_REPLY_FAILED",Number(response.status)||0,Number.isSafeInteger(code)?code:0);}
   }catch{log("WHATSAPP_AUTO_REPLY_NETWORK_ERROR");}
  }
 };
}
module.exports={createTestReply,config,channelConfig,select,REPLY};
