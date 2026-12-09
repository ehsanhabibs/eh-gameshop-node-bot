"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {screen,createPanel}=require("../lib/whatsapp-reseller-panel");
const {createLinkPilot}=require("../lib/whatsapp-reseller-link");
const crypto=require("node:crypto");
const env={WHATSAPP_PHONE_NUMBER_ID:"1234567890",WHATSAPP_TEST_RECIPIENT:"8801700000000",WHATSAPP_ACCESS_TOKEN:"fake-token",WHATSAPP_APP_SECRET:"fake-secret"};
const t=1700000000000;
function event(message,extra={}){
 return {entry:[{changes:[{field:"messages",value:{messaging_product:"whatsapp",metadata:{phone_number_id:env.WHATSAPP_PHONE_NUMBER_ID},messages:[{from:env.WHATSAPP_TEST_RECIPIENT,id:"m1",timestamp:String(t/1000),...message,...extra}]}}]}]};
}
test("all menu screens use supported sizes and real navigation IDs",()=>{
 const actions=["home","directory","account","shop","orders","finance","help"];
 for(const action of actions){
  const p=screen(action,{creditAuthorized:true});
  assert.ok(p.header.text.length<=60);assert.ok(p.body.text.length<=1024);assert.ok(p.footer.text.length<=60);
  if(p.type==="button"){
   assert.ok(p.action.buttons.length<=3);
   for(const b of p.action.buttons){assert.ok(b.reply.title.length<=20);assert.ok(actions.includes(b.reply.id.slice(5)));}
  }else{
   const rows=p.action.sections.flatMap(s=>{assert.ok(s.title.length<=24);return s.rows;});
   assert.ok(rows.length<=10);assert.ok(p.action.button.length<=20);
   for(const r of rows){assert.ok(r.title.length<=24);assert.ok(r.description.length<=72);assert.ok(actions.includes(r.id.slice(5)));}
  }
 }
 assert.match(screen("home",{creditAuthorized:false}).body.text,/DISABLED/);
 assert.match(screen("shop",{}).body.text,/not available/);
});
test("linked tester can navigate, duplicate event is suppressed, other senders and unknown actions are ignored",async()=>{
 const requests=[],logs=[];let now=t,linked=true;
 const panel=createPanel({env,now:()=>now,linkPilot:{panelAccount:()=>linked?{creditAuthorized:true}:null},fetcher:async(url,opts)=>{requests.push(JSON.parse(opts.body));return {ok:true,json:async()=>({messages:[{id:"out"}]})};},log:(...x)=>logs.push(x)});
 const hi=event({type:"text",text:{body:"Hi"}});
 assert.equal(await panel(hi),true);assert.equal(await panel(hi),true);assert.equal(requests.length,1);
 now+=1000;
 assert.equal(await panel(event({type:"interactive",interactive:{type:"button_reply",button_reply:{id:"ehwa:directory"}}},{id:"m2"})),true);
 assert.equal(requests[1].interactive.type,"list");
 now+=1000;
 assert.equal(await panel(event({type:"interactive",interactive:{type:"list_reply",list_reply:{id:"ehwa:account"}}},{id:"m3"})),true);
 assert.match(requests[2].interactive.body.text,/Credit access/);
 assert.equal(await panel(event({type:"text",text:{body:"Hi"}},{id:"m4",from:"8801800000000"})),false);
 assert.equal(await panel(event({type:"text",text:{body:"EH Gameshop Test"}},{id:"m5"})),false);
 linked=false;
 assert.equal(await panel(event({type:"text",text:{body:"Hi"}},{id:"m6"})),false);
 assert.equal(requests.length,3);
});
test("lookup requires a unique active link and current membership, rechecks removal",()=>{
 const createdAt="2024-01-01T00:00:00Z";
 const phoneHash=crypto.createHmac("sha256",env.WHATSAPP_APP_SECRET).update("eh-whatsapp-link:"+env.WHATSAPP_TEST_RECIPIENT).digest("hex");
 const r={active:true,createdAt,creditAuthorized:false,whatsappLink:{phoneHash,membershipCreatedAt:createdAt}};
 const data={resellers:{123:r}};
 const p=createLinkPilot({data,env,saveData:async()=>{}});
 assert.deepEqual(p.panelAccount(env.WHATSAPP_TEST_RECIPIENT),{creditAuthorized:false});
 assert.equal(p.panelAccount("8801800000000"),null);
 data.resellers[456]={...r};assert.equal(p.panelAccount(env.WHATSAPP_TEST_RECIPIENT),null);delete data.resellers[456];
 r.removedAt="2025-01-01";assert.equal(p.panelAccount(env.WHATSAPP_TEST_RECIPIENT),null);
 delete r.removedAt;r.createdAt="new";assert.equal(p.panelAccount(env.WHATSAPP_TEST_RECIPIENT),null);
});

test("read-only views display scoped statuses and balance; never expose credentials or modify state",()=>{
 const createdAt="2024-01-01T00:00:00Z";
 const phoneHash=crypto.createHmac("sha256",env.WHATSAPP_APP_SECRET).update("eh-whatsapp-link:"+env.WHATSAPP_TEST_RECIPIENT).digest("hex");
 const r={active:true,createdAt,creditAuthorized:true,whatsappLink:{phoneHash,membershipCreatedAt:createdAt}};
 const data={resellers:{123:r},orders:[{id:"EH-1",resellerId:"123",status:"Completed",password:"SECRET",createdAt:"2025-01-01"},{id:"OTHER",resellerId:"456",status:"Completed"},{id:"TEST",resellerId:"123",isTest:true}],youtubeRequests:[],ledger:[{resellerId:"123",debit:70,credit:20},{resellerId:"456",debit:99},{resellerId:"123",debit:90,isTest:true}]};
 const before=JSON.stringify(data);const pilot=createLinkPilot({data,env,saveData:async()=>{throw Error("must not write");}});
 const a=pilot.panelDetails(env.WHATSAPP_TEST_RECIPIENT);
 assert.equal(a.due,50);assert.equal(a.orderCount,1);assert.deepEqual(a.recent,[{id:"EH-1",status:"Completed"}]);
 const output=JSON.stringify(screen("orders",a))+JSON.stringify(screen("finance",a));
 assert.ok(output.includes("EH-1"));assert.ok(output.includes("50.00"));assert.doesNotMatch(output,/SECRET|OTHER|TEST/);
 assert.equal(JSON.stringify(data),before);
 r.active=false;assert.equal(pilot.panelDetails(env.WHATSAPP_TEST_RECIPIENT),null);
});
