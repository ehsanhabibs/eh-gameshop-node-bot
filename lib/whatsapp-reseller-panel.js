"use strict";
const {config}=require("./whatsapp-test-reply");
const FOOTER="ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ • ʀᴇꜱᴇʟʟᴇʀ ɴᴇᴛᴡᴏʀᴋ";
const button=(id,title)=>({type:"reply",reply:{id:"ehwa:"+id,title}});
const buttons=(header,body,actions)=>({type:"button",header:{type:"text",text:header},body:{text:body},footer:{text:FOOTER},action:{buttons:actions.map(([id,title])=>button(id,title))}});
const row=(id,title,description)=>({id:"ehwa:"+id,title,description});
const back=[["home","⌂ Main menu"],["directory","Explore panel"]];
function screen(action,account){
 const credit=account.creditAuthorized===true;
 switch(action){
 case "home":return buttons("✦ EH GAMESHOP | RESELLER","*RESELLER PRIVILEGE PANEL*\n_Your business. One connected account._\n\n🟢 *Account*  ·  CONNECTED\n"+(credit?"🟢":"🔴")+" *Credit*  ·  "+(credit?"ENABLED":"DISABLED")+"\n\nChoose a shortcut to continue.\n_Preview mode · no orders or charges._",[["directory","Explore panel"],["account","Account status"],["help","Help & support"]]);
 case "directory":return {type:"list",header:{type:"text",text:"✦ RESELLER DIRECTORY"},body:{text:"*YOUR BUSINESS PANEL*\n\nChoose a section to explore.\n_Interactive preview · ordering and payment disabled._"},footer:{text:FOOTER},action:{button:"Open directory",sections:[{title:"SHOP & ORDERS",rows:[row("shop","🛒 Order centre","Preview the ordering journey"),row("orders","📦 My orders","Order history screen preview")]},{title:"ACCOUNT & FINANCE",rows:[row("account","👤 Account status","Live membership and credit status"),row("finance","💳 Account statement","Statement screen preview")]},{title:"ASSISTANCE",rows:[row("help","🛟 Help & support","Linking and support information"),row("home","⌂ Main menu","Return to the welcome panel")]}]}};
 case "account":return buttons("✦ ACCOUNT STATUS","*RESELLER PROFILE*\n\n🟢 *Membership*  ·  ACTIVE\n🟢 *WhatsApp*  ·  LINKED\n"+(credit?"🟢":"🔴")+" *Credit access*  ·  "+(credit?"ON":"OFF")+"\n\nYour existing Telegram membership is connected. No financial records are displayed in this pilot.",back);
 case "shop":return buttons("✦ ORDER CENTRE","*ORDER JOURNEY — PREVIEW*\n\n01  ·  Select product\n02  ·  Choose package\n03  ·  Review order\n04  ·  Confirm & track\n\n_Ordering is not enabled on WhatsApp yet. No stock will be reserved._",back);
 case "orders":return buttons("✦ ORDER HISTORY","*MY ORDERS — PREVIEW*\n\nThis screen will show your purchase history and order status when the read-only order connection is enabled.\n\n_No order records are displayed in this pilot._",back);
 case "finance":return buttons("✦ ACCOUNT STATEMENT","*FINANCIAL OVERVIEW — PREVIEW*\n\n• Outstanding due\n• Recent purchases\n• Payment history\n\n_Financial access and payment submission are not enabled in this pilot._",back);
 case "help":return buttons("✦ HELP & SUPPORT","*NEED ASSISTANCE?*\n\nUse your existing EH Gameshop Telegram support channel for account and order assistance.\n\nTo disconnect WhatsApp, ask the Admin to unlink your account.\n\n_Send MENU at any time to reopen the panel._",back);
 default:return null;
 }
}
function createPanel({linkPilot,env=process.env,now=Date.now,fetcher=globalThis.fetch,log=console.info}){
 const seen=new Map();let last=-Infinity,busy=false;
 const allowed=new Set(["home","directory","account","shop","orders","finance","help"]);
 return async event=>{
  const cfg=config(env);if(!cfg||!linkPilot)return false;
  let handled=false;
  for(const e of event.entry||[]){
   if(!Array.isArray(e?.changes))continue;
   for(const c of e.changes){
    const v=c?.value;
    if(c?.field!=="messages"||v?.messaging_product!=="whatsapp"||v?.metadata?.phone_number_id!==cfg.phone||!Array.isArray(v.messages))continue;
    for(const m of v.messages){
     const t=now(),age=t-Number(m?.timestamp)*1000;
     if(m?.from!==cfg.recipient||typeof m.id!=="string"||!m.id||m.id.length>512||!Number.isFinite(age)||age< -60000||age>600000)continue;
     let action;
     if(m.type==="text"&&typeof m.text?.body==="string"&&["hi","hello","menu","start"].includes(m.text.body.trim().toLowerCase()))action="home";
     if(m.type==="interactive"){
      const i=m.interactive;
      const id=i?.type==="button_reply"?i.button_reply?.id:i?.type==="list_reply"?i.list_reply?.id:null;
      if(typeof id==="string"&&id.startsWith("ehwa:"))action=id.slice(5);
     }
     if(!allowed.has(action))continue;
     const account=linkPilot.panelAccount(m.from);
     if(!account)continue;
     handled=true;
     for(const [id,at] of seen)if(t-at>600000)seen.delete(id);
     if(busy||seen.has(m.id)||seen.size>=1000||t-last<700)continue;
     seen.set(m.id,t);last=t;busy=true;
     try{
      const interactive=screen(action,account);
      const response=await fetcher("https://graph.facebook.com/"+cfg.version+"/"+cfg.phone+"/messages",{method:"POST",headers:{Authorization:"Bearer "+cfg.token,"Content-Type":"application/json"},body:JSON.stringify({messaging_product:"whatsapp",recipient_type:"individual",to:cfg.recipient,type:"interactive",interactive}),signal:AbortSignal.timeout(10000)});
      const result=await response.json().catch(()=>null);
      if(response.ok&&result?.messages?.[0]?.id)log("WHATSAPP_PANEL_ACCEPTED",action);
      else log("WHATSAPP_PANEL_FAILED",Number(response.status)||0,Number(result?.error?.code)||0);
     }catch{log("WHATSAPP_PANEL_NETWORK_ERROR");}finally{busy=false;}
    }
   }
  }
  return handled;
 };
}
module.exports={screen,createPanel};
