"use strict";
const {config,channelConfig}=require("./whatsapp-test-reply");
const {initialAccepted}=require("./whatsapp-youtube-notify");
const {valid,normalize}=require("./shared-youtube-invite-engine");
const FOOTER="EH GAMESHOP  •  RESELLER NETWORK";
const BRAND="https://eh-gameshop-node-bot-production.up.railway.app/whatsapp/reseller-banner.png?v=3";
const button=(id,title)=>({type:"reply",reply:{id:"ehwa:"+id,title}});
const buttons=(header,body,actions)=>({type:"button",header:{type:"text",text:header},body:{text:body},footer:{text:FOOTER},action:{buttons:actions.map(([id,title])=>button(id,title))}});
const row=(id,title,description)=>({id:"ehwa:"+id,title,description});
const back=[["home","⌂ Main menu"],["directory","More options"]];
const money=n=>Number.isFinite(n)?"৳"+n.toLocaleString("en-BD",{minimumFractionDigits:2,maximumFractionDigits:2}):"Unavailable";
function screen(action,account){
 const credit=account.creditAuthorized===true,scope=account.test?"_Sandbox account_":"_Linked account_";
 switch(action){
 case "home":return buttons("✦ RESELLER PANEL","*Your account at a glance*\n\n> Account  ·  🟢 ACTIVE\n> Credit  ·  "+(credit?"🟢 ENABLED":"🔴 DISABLED")+"\n\nTrack existing orders or view your account statement.\n"+scope,[["orders","My orders"],["finance","Account statement"],["directory","More options"]]);
 case "directory":return {type:"list",header:{type:"text",text:"✦ RESELLER DIRECTORY"},body:{text:"*Manage your existing account*\n\nChoose a section below."},footer:{text:FOOTER},action:{button:"View options",sections:[{title:"ACCOUNT & ORDERS",rows:[row("orders","📦 My orders","Latest existing order statuses"),row("finance","💳 Account statement","Current outstanding balance"),row("account","👤 Account status","Membership and credit access")]},{title:"ASSISTANCE",rows:[row("help","🛟 Help & support","Account and order assistance"),row("home","⌂ Main menu","Return to the home panel")]}]}};
 case "account":return buttons("✦ ACCOUNT STATUS","*Membership*\n\n> Account  ·  🟢 ACTIVE\n> WhatsApp  ·  🟢 LINKED\n> Credit  ·  "+(credit?"🟢 ON":"🔴 OFF")+"\n\n"+scope,back);
 case "shop":return buttons("✦ ORDER CENTRE","New orders are not available in this WhatsApp panel. Existing orders can be tracked below.",[["orders","My orders"],["home","⌂ Main menu"]]);
 case "orders":return buttons("✦ MY ORDERS","*Recent order status*\n\n"+(Array.isArray(account.recent)&&account.recent.length?account.recent.map(o=>"> *"+o.id+"*  ·  "+o.status).join("\n"):"No existing orders found.")+"\n\n_Total orders: "+(Number.isInteger(account.orderCount)?account.orderCount:0)+"_\n"+scope,[["orders","Refresh status"],["home","⌂ Main menu"]]);
 case "finance":return buttons("✦ ACCOUNT STATEMENT","*OUTSTANDING BALANCE*\n\n"+(Number.isFinite(account.due)?"*"+money(account.due)+"*":"Unavailable")+"\n\n> Credit access  ·  "+(credit?"ON":"OFF")+"\n\n_Read-only balance from your existing account. No payment or new charge._\n"+scope,[["finance","Refresh balance"],["home","⌂ Main menu"]]);
 case "help":return buttons("✦ HELP & SUPPORT","*Need assistance?*\n\nContact EH Gameshop support for help with an existing account or order.\n\nTo disconnect WhatsApp, ask the Admin to unlink your account.\n\n_Send MENU to return home._",back);
 default:return null;
 }
}
function createPanel({linkPilot,youtube,payment,notifyRegistration=async()=>{},env=process.env,now=Date.now,fetcher=globalThis.fetch,log=console.info}){
 const multi=env.WHATSAPP_MULTI_RESELLER==="1",seen=new Map(),lastByPhone=new Map();let last=-Infinity,busy=false;let chain=Promise.resolve();
 const allowed=new Set(["home","directory","account","shop","orders","finance","help"]);
 const process=async event=>{
  const cfg=multi?channelConfig(env):config(env);if(!cfg||!linkPilot)return false;
  let handled=false;
  for(const e of event.entry||[]){
   if(!Array.isArray(e?.changes))continue;
   for(const c of e.changes){
    const v=c?.value;
    if(c?.field!=="messages"||v?.messaging_product!=="whatsapp"||v?.metadata?.phone_number_id!==cfg.phone||!Array.isArray(v.messages))continue;
    for(const m of v.messages){
     const t=now(),age=t-Number(m?.timestamp)*1000;
     if(typeof m?.from!=="string"||!/^\d{7,15}$/.test(m.from)||!multi&&m.from!==cfg.recipient||typeof m.id!=="string"||!m.id||m.id.length>512||!Number.isFinite(age)||age< -60000||age>600000)continue;
     let action;
     if(m.type==="text"&&typeof m.text?.body==="string"&&["hi","hello","menu","start"].includes(m.text.body.trim().toLowerCase()))action="home";
     if(m.type==="interactive"){
      const i=m.interactive;
      const id=i?.type==="button_reply"?i.button_reply?.id:i?.type==="list_reply"?i.list_reply?.id:null;
      if(typeof id==="string"&&id.startsWith("ehwa:"))action=id.slice(5);
     }
     const input=m.type==="text"&&typeof m.text?.body==="string"?m.text.body:null;
     if(!action&&["invite","/invite","youtube","yt","yt invite"].includes(input?.trim().toLowerCase()))action="yt:start";
     if(!action&&["status","/status","orders"].includes(input?.trim().toLowerCase()))action="yt:status";
     if(!action&&/^check\s+\S/i.test(input?.trim()||""))action="yt:lookup";
     if(action==="shop"&&youtube)action="yt:start";
     if(!action&&["cancel","/cancel"].includes(input?.trim().toLowerCase()))action="yt:cancel";
     if(!action&&["pay","clear due","/pay"].includes(input?.trim().toLowerCase()))action="pay:start";
     if(!action&&["payment status","/paystatus"].includes(input?.trim().toLowerCase()))action="pay:status";
     const paymentInput=payment&&payment.isInput(action,input,m.from);
     const youtubeInput=!paymentInput&&youtube&&youtube.isInput(action,input,m.from);
     if(!allowed.has(action)&&!(multi&&action==="register")&&!youtubeInput&&!paymentInput)continue;
     const account=linkPilot.panelDetails?linkPilot.panelDetails(m.from):linkPilot.panelAccount(m.from);
     if(!account){
      if(!multi||!["home","register"].includes(action))continue;
      const state=linkPilot.standaloneState?.(m.from);
      if(!["new","pending","blocked"].includes(state))continue;
      handled=true;
      for(const [id,at] of seen)if(t-at>600000)seen.delete(id);
      if(seen.has(m.id)||seen.size>=1000)continue;
      seen.set(m.id,t);
      let registered=null;
      try{
       if(state==="new"&&action==="register"){
        const contact=(v.contacts||[]).find(c=>c.wa_id===m.from);
        registered=await linkPilot.registerStandalone(m.from,contact?.profile?.name);
        if(registered)try{await notifyRegistration(registered);}catch{log("WHATSAPP_REGISTRATION_ADMIN_NOTICE_FAILED");}
       }
       const next=registered||state==="pending"?"pending":linkPilot.standaloneState(m.from);
       const interactive=next==="new"?buttons("EH GAMESHOP","No Telegram account required. Register your WhatsApp reseller account. The administrator must approve access and set your rate before credit orders.",[["register","Register account"]]):next==="pending"?buttons("REGISTRATION PENDING","Your WhatsApp number is registered. Admin approval and credit activation are required before ordering.",[["home","Check status"]]):buttons("ACCOUNT UNAVAILABLE","This number has an existing restricted account. Please contact support.",[["home","Check status"]]);
       await fetcher("https://graph.facebook.com/"+cfg.version+"/"+cfg.phone+"/messages",{method:"POST",headers:{Authorization:"Bearer "+cfg.token,"Content-Type":"application/json"},body:JSON.stringify({messaging_product:"whatsapp",recipient_type:"individual",to:m.from,type:"interactive",interactive}),signal:AbortSignal.timeout(10000)});
      }catch{log("WHATSAPP_REGISTRATION_FAILED");}
      continue;
     }
     handled=true;
     for(const [id,at] of seen)if(t-at>600000)seen.delete(id);for(const [phone,at] of lastByPhone)if(t-at>600000)lastByPhone.delete(phone);
     if(busy||seen.has(m.id)||seen.size>=1000||(!youtubeInput&&!paymentInput&&t-(multi?(lastByPhone.get(m.from)??-Infinity):last)<700))continue;
     seen.set(m.id,t);last=t;if(multi)lastByPhone.set(m.from,t);busy=true;
     try{
      if((action==="home"||action==="pay:start")&&youtube)await youtube.clear(m.from);
      if(payment&&(action==="home"||action==="yt:start"))payment.clear(m.from);
      if(youtubeInput&&!action&&valid(normalize(input))){
       try{await fetcher("https://graph.facebook.com/"+cfg.version+"/"+cfg.phone+"/messages",{method:"POST",headers:{Authorization:"Bearer "+cfg.token,"Content-Type":"application/json"},body:JSON.stringify({messaging_product:"whatsapp",status:"read",message_id:m.id,typing_indicator:{type:"text"}}),signal:AbortSignal.timeout(2500)});}catch{log("WHATSAPP_TYPING_UNAVAILABLE");}
      }
      const interactive=paymentInput?await payment.handle(action,input,m.from):youtubeInput?await youtube.handle(action,input,m.from,{id:m.id,timestamp:Number(m.timestamp)*1000}):screen(action,account);
      if(!interactive)continue;
      if(action==="directory"&&youtube&&linkPilot.youtubeIdentity?.(m.from))interactive.action.sections.push({title:"YOUTUBE INVITATION",rows:[row("yt:start","YouTube invitation","Submit invitation email"),row("yt:status","Invitation status","Check the runner result")]});
      if(action==="finance"&&payment&&linkPilot.youtubeIdentity?.(m.from)&&account.creditAuthorized){interactive.body.text=interactive.body.text.replace("_Read-only balance from your existing account. No payment or new charge._","_Shared account balance._");interactive.action.buttons=[button("pay:start","Clear due"),button("pay:status","Payment status"),button("home","Main menu")];}
      if(action==="directory"&&payment&&linkPilot.youtubeIdentity?.(m.from)&&account.creditAuthorized)interactive.action.sections.push({title:"PAYMENT",rows:[row("pay:start","Clear due","Verify payment with Transaction ID"),row("pay:status","Payment status","Check latest submission")]});
      if(action==="home"&&youtube&&linkPilot.youtubeIdentity?.(m.from)){interactive.action.buttons=[button("yt:start","YouTube invitation"),button("orders","My orders"),button("directory","More options")];}
      if(action==="home"&&env.WHATSAPP_MEDIA_HEADER==="1")interactive.header={type:"image",image:{link:BRAND}};
      const response=await fetcher("https://graph.facebook.com/"+cfg.version+"/"+cfg.phone+"/messages",{method:"POST",headers:{Authorization:"Bearer "+cfg.token,"Content-Type":"application/json"},body:JSON.stringify({messaging_product:"whatsapp",recipient_type:"individual",to:m.from,type:"interactive",interactive}),signal:AbortSignal.timeout(10000)});
      const result=await response.json().catch(()=>null);
      if(response.ok&&result?.messages?.[0]?.id){log("WHATSAPP_PANEL_ACCEPTED",paymentInput?"payment":youtubeInput?"youtube":action);if(youtubeInput&&interactive.header?.text==="◈ INVITATION PROCESSING"){const id=/\*ORDER ID ·\* `([A-Za-z0-9-]+)`/.exec(interactive.body?.text||"")?.[1];if(id)initialAccepted(id,now());}}
      else log("WHATSAPP_PANEL_FAILED",Number(response.status)||0,Number(result?.error?.code)||0);
     }catch{log("WHATSAPP_PANEL_NETWORK_ERROR");}finally{busy=false;}
    }
   }
  }
  return handled;
 };
 return event=>{const next=chain.then(()=>process(event));chain=next.catch(()=>{});return next;};
}
module.exports={screen,createPanel};
