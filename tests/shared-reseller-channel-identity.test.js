"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const {createChannelIdentity}=require("../lib/shared-reseller-channel-identity");
function fixture(){
 let time=Date.parse("2026-12-09T00:00:00Z"),fail=false;
 const secret="test-secret-0123456789abcdef";
 const data={resellers:{"123456789":{id:"123456789",active:true,createdAt:new Date(time).toISOString(),creditAuthorized:true,specialPrices:{YouTube:50}}},ledger:[{resellerId:"123456789",debit:50}]};
 const service=createChannelIdentity({data,secret,saveData:async()=>{if(fail)throw Error("write failed");},now:()=>time,isAdmin:id=>id==="999999999"});
 return {data,service,secret,tick:n=>time+=n,fail:()=>fail=true};
}
const p1="8801700000001",p2="8801700000002";
test("Telegram-first links WhatsApp without changing canonical ID, rate, due or credit",async()=>{
 const {data,service}=fixture(),a=service.resolve("telegram","123456789");
 const grant=service.issue("telegram","123456789");
 assert.deepEqual(await service.consume("whatsapp",p1,grant.code),a);
 assert.deepEqual(service.resolve("whatsapp",p1),a);
 assert.equal(service.recipient(a.id,a.membership),p1);
 assert.equal(data.resellers[a.id].specialPrices.YouTube,50);
 assert.equal(data.ledger[0].resellerId,a.id);
 assert.equal(data.resellers[a.id].creditAuthorized,true);
 await assert.rejects(service.consume("whatsapp",p2,grant.code));
});
test("WhatsApp-first registers once with credit off and may link Telegram later",async()=>{
 const {data,service}=fixture();
 const a=await service.registerWhatsApp(p1,"Example");
 assert.match(a.id,/^wa_[a-f0-9]{32}$/);
 assert.deepEqual(await service.registerWhatsApp(p1,"Different"),a);
 assert.equal(data.resellers[a.id].creditAuthorized,false);
 const grant=service.issue("whatsapp",p1);
 await assert.rejects(service.consume("telegram","999999999",grant.code));
 await assert.rejects(service.consume("telegram","123456789",grant.code));
 assert.deepEqual(await service.consume("telegram","222222222",grant.code),a);
 assert.deepEqual(service.resolve("telegram","222222222"),a);
 assert.equal(data.resellers[a.id].name,"Example");
 assert.equal(Object.keys(data.resellers).length,2);
});
test("expired links and removed memberships cannot authenticate or auto-rejoin",async()=>{
 const {data,service,tick}=fixture();
 const a=await service.registerWhatsApp(p1,"Example");
 const grant=service.issue("whatsapp",p1);tick(600001);
 await assert.rejects(service.consume("telegram","222222222",grant.code));
 data.resellers[a.id].removedAt=new Date().toISOString();
 data.resellers[a.id].active=false;
 assert.equal(service.resolve("whatsapp",p1),null);
 await assert.rejects(service.registerWhatsApp(p1,"Example"));
});
test("legacy pilot hash resolves only its actual recipient and duplicates fail closed",()=>{
 const {data,secret}=fixture();
 const r=data.resellers["123456789"];
 r.whatsappLink={membershipCreatedAt:r.createdAt,phoneHash:crypto.createHmac("sha256",secret).update("eh-whatsapp-link:"+p1).digest("hex")};
 const service=createChannelIdentity({data,secret,legacyTestRecipient:p1,saveData:async()=>{}});
 assert.equal(service.resolve("whatsapp",p1).id,r.id);
 assert.equal(service.recipient(r.id,r.createdAt),p1);
 assert.equal(service.resolve("whatsapp",p2),null);
 data.resellers["234567890"]={...r,id:"234567890"};
 assert.equal(service.resolve("whatsapp",p1),null);
 assert.equal(service.recipient(r.id,r.createdAt),null);
});
test("failed registration write does not grant access",async()=>{
 const {data,service,fail}=fixture();fail();
 await assert.rejects(service.registerWhatsApp(p1,"Example"));
 assert.equal(service.resolve("whatsapp",p1),null);
 assert.equal(Object.keys(data.resellers).length,1);
});
