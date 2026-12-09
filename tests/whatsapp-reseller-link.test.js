"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createLinkPilot}=require("../lib/whatsapp-reseller-link");
const env={WHATSAPP_PHONE_NUMBER_ID:"1234567890",WHATSAPP_TEST_RECIPIENT:"8801700000000",WHATSAPP_ACCESS_TOKEN:"fake-token",WHATSAPP_APP_SECRET:"fake-secret"};
function harness({fail=false}={}){
 let time=1700000000000,saves=0,replies=0;
 const data={resellers:{12345:{active:true,createdAt:"2024-01-01T00:00:00.000Z"},67890:{active:true,createdAt:"2024-01-01T00:00:00.000Z"}}};
 const pilot=createLinkPilot({data,env,now:()=>time,saveData:async opts=>{assert.equal(opts.strict,true);saves++;if(fail)throw Error("db failure");},fetcher:async(url,opts)=>{assert.equal(JSON.parse(opts.body).to,env.WHATSAPP_TEST_RECIPIENT);replies++;return {ok:true};},log:()=>{}});
 const event=(code,{from=env.WHATSAPP_TEST_RECIPIENT,phone=env.WHATSAPP_PHONE_NUMBER_ID,field="messages",timestamp=time/1000}={})=>({entry:[{changes:[{field,value:{messaging_product:"whatsapp",metadata:{phone_number_id:phone},messages:[{from,type:"text",timestamp:String(timestamp),text:{body:"LINK "+code}}]}}]}]});
 return {pilot,data,event,advance:ms=>time+=ms,saves:()=>saves,replies:()=>replies};
}
test("requires designated phone and valid code; persists only hashed identity; rejects duplicates",async()=>{
 const h=harness(),{code}=h.pilot.issue("12345");
 await h.pilot.handle(h.event(code,{from:"8801800000000"}));
 await h.pilot.handle(h.event(code,{phone:"0000000000"}));
 await h.pilot.handle(h.event(code,{field:"message_echoes"}));
 await h.pilot.handle(h.event("0".repeat(32)));
 assert.equal(h.saves(),0);
 await h.pilot.handle(h.event(code));
 await h.pilot.handle(h.event(code));
 assert.equal(h.saves(),1);assert.equal(h.replies(),1);
 assert.equal(h.pilot.status("12345"),"LINKED");
 assert.equal(h.data.resellers["12345"].whatsappLink.phoneHash.length,64);
 assert.ok(!JSON.stringify(h.data).includes(env.WHATSAPP_TEST_RECIPIENT));
 assert.throws(()=>h.pilot.issue("67890"));
 await h.pilot.unlink("12345");
 assert.equal(h.pilot.status("12345"),"NOT LINKED");
 assert.ok(h.pilot.issue("67890").code);
});
test("expiry, cancellation, inactive or changed membership fail closed",async()=>{
 const h=harness();let code=h.pilot.issue("12345").code;h.advance(600001);
 await h.pilot.handle(h.event(code));assert.equal(h.saves(),0);
 code=h.pilot.issue("12345").code;h.pilot.cancel("12345");await h.pilot.handle(h.event(code));
 code=h.pilot.issue("12345").code;h.data.resellers["12345"].active=false;await h.pilot.handle(h.event(code));
 assert.equal(h.saves(),0);assert.throws(()=>h.pilot.issue("12345"));
 h.data.resellers["12345"].active=true;code=h.pilot.issue("12345").code;h.data.resellers["12345"].createdAt="2025-01-01T00:00:00.000Z";await h.pilot.handle(h.event(code));
 assert.equal(h.saves(),0);
});
test("database failure rolls back and does not acknowledge link",async()=>{
 const h=harness({fail:true}),{code}=h.pilot.issue("12345");await h.pilot.handle(h.event(code));
 assert.equal(h.pilot.status("12345"),"NOT LINKED");assert.equal(h.replies(),0);
});
