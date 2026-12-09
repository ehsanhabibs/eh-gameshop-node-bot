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
function mount(app,express){
 const url="/webhook/whatsapp";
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
  // Diagnostic receiver only: do not persist or log contact details, chat content or payload.
  // Never reply, create an order, change stock, or charge an account.
  console.info("WHATSAPP_WEBHOOK_TEST_RECEIVED");
  return res.sendStatus(200);
 });
}
module.exports={mount,verifyQuery,verifySignature};
