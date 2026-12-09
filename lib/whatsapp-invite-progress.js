"use strict";
const BASE="https://eh-gameshop-node-bot-production.up.railway.app/whatsapp/invite-success.png?v=1";
const FOOTER="EH GAMESHOP • AUTOMATED DELIVERY";
const LABELS=["Request received","Manager & slot assigned","Invitation prepared","Invitation sent"];
const phases={waiting:1,queued:2,sending:2,prepared:3,sent:4};
function progressCard(orderId,phase,{media=false}={}){
 const done=phases[phase];
 if(!done)throw Error("Unknown progress phase");
 const complete=done===4;
 const title=complete?"✅ INVITATION SENT":"◈ INVITATION PROCESSING";
 const bar="█".repeat(done*2)+"░".repeat(8-done*2);
 const steps=LABELS.map((label,i)=>"> "+(i<done?"✓":"○")+" "+label).join("\n");
 const label=["","REQUEST RECEIVED","SLOT ASSIGNED","PREPARED","COMPLETED"][done];
 return {type:"button",header:complete&&media?{type:"image",image:{link:BASE}}:{type:"text",text:title},body:{text:(complete&&media?"*"+title+"*\n\n":"")+"*ORDER ID · "+orderId+"*\n\n*"+(done*25)+"% · "+label+"*\n"+bar+"\n\n"+steps+"\n\n"+(complete?"Invitation sent successfully. Recipient acceptance is pending.":"🤖 Automatic delivery in progress.")},footer:{text:FOOTER},action:{buttons:[{type:"reply",reply:{id:"ehwa:yt:status",title:"Check status"}},{type:"reply",reply:{id:"ehwa:home",title:"Main menu"}}]}};
}
module.exports={progressCard};
