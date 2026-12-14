"use strict";
const crypto = require("node:crypto");
function equal(a,b){
 if(typeof a!=="string"||typeof b!=="string"||!a||!b)return false;
 const x=Buffer.from(a),y=Buffer.from(b);
 return x.length===y.length&&crypto.timingSafeEqual(x,y);
}
function verifyQuery(query,token){
 return typeof token==="string"&&token.length>=24&&query["hub.mode"]==="subscribe"&&equal(query["hub.verify_token"],token)&&typeof query["hub.challenge"]==="string"&&query["hub.challenge"].length>0&&query["hub.challenge"].length<=512;
}
function verifySignature(raw,signature,secret){
 if(!Buffer.isBuffer(raw)||typeof secret!=="string"||!secret||typeof signature!=="string")return false;
 return equal(signature,"sha256="+crypto.createHmac("sha256",secret).update(raw).digest("hex"));
}
function mount(app,express,{linkPilot,youtube,payment,notifyRegistration}={}){
 const testReply=require("./whatsapp-test-reply").createTestReply();
 const panel=require("./whatsapp-reseller-panel").createPanel({linkPilot,youtube,payment,notifyRegistration});
 const url="/webhook/whatsapp";
 // Public static branding only. No account-specific information or tracking.
 let banner;
 app.get("/whatsapp/reseller-banner.png",async(req,res)=>{
  try{
   if(!banner)banner=require("./whatsapp-brand-banner").renderBanner().catch(e=>{banner=null;throw e;});
   res.set("Cache-Control","public, max-age=3600");return res.type("png").send(await banner);
  }catch{return res.sendStatus(503);}
 });
 let successBanner;
 app.get("/whatsapp/invite-success.png",async(req,res)=>{
  try{
   if(!successBanner)successBanner=require("./whatsapp-brand-banner").renderSuccessBanner().catch(e=>{successBanner=null;throw e;});
   res.set("Cache-Control","public, max-age=3600");return res.type("png").send(await successBanner);
  }catch{return res.sendStatus(503);}
 });
 app.get(url,(req,res)=>{
  res.set("Cache-Control","no-store");
  const token=process.env.WHATSAPP_VERIFY_TOKEN;
  if(!token||token.length<24)return res.sendStatus(503);
  if(!verifyQuery(req.query,token))return res.sendStatus(403);
  return res.type("text/plain").send(req.query["hub.challenge"]);
 });
 app.post(url,express.raw({type:"application/json",limit:"256kb",inflate:false}),(req,res)=>{
  const secret=process.env.WHATSAPP_APP_SECRET;
  if(!secret)return res.sendStatus(503);
  if(!verifySignature(req.body,req.get("x-hub-signature-256"),secret))return res.sendStatus(401);
  let event;try{event=JSON.parse(req.body.toString("utf8"));}catch{return res.sendStatus(400);}
  if(event?.object!=="whatsapp_business_account"||!Array.isArray(event.entry))return res.sendStatus(400);
  // Acknowledge authenticated events; reply only to an explicitly configured tester.
  console.info("WHATSAPP_WEBHOOK_TEST_RECEIVED");
  res.sendStatus(200);
  if(linkPilot)void linkPilot.handle(event).catch(()=>console.info("WHATSAPP_LINK_INTERNAL_ERROR"));
  void panel(event).then(handled=>{if(!handled)return testReply(event);}).catch(()=>console.info("WHATSAPP_PANEL_INTERNAL_ERROR"));
  return;
 });
}
module.exports={mount,verifyQuery,verifySignature};
