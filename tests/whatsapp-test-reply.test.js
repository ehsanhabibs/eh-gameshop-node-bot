"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createTestReply,config,select}=require("../lib/whatsapp-test-reply");
const now=1700000000000,env={WHATSAPP_PHONE_NUMBER_ID:"1234567890",WHATSAPP_TEST_RECIPIENT:"8801700000000",WHATSAPP_ACCESS_TOKEN:"fake-test-token"};
function event(overrides={},meta="1234567890",field="messages"){
 return {entry:[{changes:[{field,value:{messaging_product:"whatsapp",metadata:{phone_number_id:meta},messages:[{from:env.WHATSAPP_TEST_RECIPIENT,type:"text",id:"test-id",timestamp:String(now/1000),text:{body:"Hi"},...overrides}]}}]}]};
}
test("disabled without explicit test recipient; filters exact sender, phone, text and freshness",()=>{
 assert.equal(config({...env,WHATSAPP_TEST_RECIPIENT:""}),null);
 const cfg=config(env);assert.deepEqual(select(event(),cfg,now),["test-id"]);
 for(const e of [event({from:"8801800000000"}),event({text:{body:"buy"}}),event({timestamp:"1"}),event({type:"image"}),event({},"0000000000"),event({},"1234567890","message_echoes")])assert.deepEqual(select(e,cfg,now),[]);
});
test("sends fixed reply only once, never logs payload or token",async()=>{
 const calls=[],logs=[];const reply=createTestReply({env,now:()=>now,fetcher:async(url,opts)=>{calls.push([url,opts]);return {ok:true,json:async()=>({messages:[{id:"out"}]})}},log:(...a)=>logs.push(a)});
 await reply(event());await reply(event());await reply(event({id:"other"}));await reply(event({from:"8801800000000"}));
 assert.equal(calls.length,1);assert.equal(calls[0][0],"https://graph.facebook.com/v27.0/1234567890/messages");
 assert.equal(JSON.parse(calls[0][1].body).to,env.WHATSAPP_TEST_RECIPIENT);
 assert.deepEqual(logs,[["WHATSAPP_AUTO_REPLY_ACCEPTED"]]);
});
test("logs only numeric API error code and HTTP status",async()=>{
 const logs=[];const reply=createTestReply({env,now:()=>now,fetcher:async()=>({ok:false,status:403,json:async()=>({error:{code:190,message:"private"}})}),log:(...a)=>logs.push(a)});
 await reply(event());assert.deepEqual(logs,[["WHATSAPP_AUTO_REPLY_FAILED",403,190]]);
});
