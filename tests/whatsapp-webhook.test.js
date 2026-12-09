"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const {verifyQuery,verifySignature,mount}=require("../lib/whatsapp-webhook");
test("webhook handshake requires configured matching token and challenge",()=>{
 const token="test-only-token-1234567890";
 const q={"hub.mode":"subscribe","hub.verify_token":token,"hub.challenge":"1234"};
 assert.equal(verifyQuery(q,token),true);
 for(const t of [undefined,"","wrong-token","test-only-token-1234567891"])assert.equal(verifyQuery(q,t),false);
 assert.equal(verifyQuery({...q,"hub.challenge":["1234"]},token),false);
 assert.equal(verifyQuery({...q,"hub.mode":"other"},token),false);
});
test("signature uses original bytes and rejects missing or mismatched secrets",()=>{
 const raw=Buffer.from('{"object":"whatsapp_business_account","entry":[]}');
 const secret="test-secret";const sig="sha256="+crypto.createHmac("sha256",secret).update(raw).digest("hex");
 assert.equal(verifySignature(raw,sig,secret),true);
 assert.equal(verifySignature(raw,sig,""),false);
 assert.equal(verifySignature(raw,sig,"wrong"),false);
 assert.equal(verifySignature(Buffer.concat([raw,Buffer.from(" ")]),sig,secret),false);
 assert.equal(verifySignature(raw,undefined,secret),false);
 assert.equal(verifySignature({},sig,secret),false);
});
test("mount registers both webhook methods and both public branding routes",()=>{
 const routes=[];const app={get:(p)=>routes.push(["GET",p]),post:(p)=>routes.push(["POST",p])};
 mount(app,{raw:()=>()=>{}});
 assert.deepEqual(routes,[["GET","/whatsapp/reseller-banner.png"],["GET","/whatsapp/invite-success.png"],["GET","/webhook/whatsapp"],["POST","/webhook/whatsapp"]]);
});
