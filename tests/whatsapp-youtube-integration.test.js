"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {createSharedYoutubeInvite,whatsappPolicy,managerAllowed}=require("../lib/shared-youtube-invite-engine");
const {createHandler}=require("../lib/whatsapp-youtube-invite-handler");
const {notify}=require("../lib/whatsapp-youtube-notify");
const t=1700000000000,identity={id:"123",membership:"membership"},address="member@example.com",manager="manager@example.com";
function setup(){
 const r={active:true,createdAt:"membership",creditAuthorized:true,allowPersonalInvite:true,youtubeFamilyAuto:{enabled:true,since:t-1000},whatsappFamilyAccess:{manager,eligibleEmails:[address],personal:true,commerceAuthorized:true}};
 const data={resellers:{123:r},youtubeFamilyManagers:[{email:manager,personalOwnerId:"123"},{email:"other@example.com"}],youtubeRequests:[],ledger:[],youtubeFamilyInvites:[]};
 let fail=false,price=25,progress=0;
 const engine=createSharedYoutubeInvite({data,saveData:async()=>{if(fail)throw Error("save");},getCatalog:()=>[{id:"yt",name:"YouTube",durationDays:30,whatsappCommerceApproved:true}],quote:()=>price,classifyOrder:o=>whatsappPolicy(data,o)?"Auto":"Manual",startOrderProgress:async()=>{progress++;},refreshNotice:async()=>{},now:()=>t,log:()=>{}});
 const handler=createHandler({engine,identity:from=>from==="test"?identity:null,now:()=>t});
 return {data,r,engine,handler,fail:()=>fail=true,setPrice:x=>price=x,progress:()=>progress};
}
const request=(mode="personal",key="a".repeat(32),price=0)=>({identity,packageCode:mode,email:address,idempotencyKey:key,quotedPrice:price});
test("personal request uses existing order schema, zero ledger and no duplicate invitation",async()=>{
 const h=setup(),x=await h.engine.submit(request());
 assert.equal(x.order.deliveryMode,"Auto");assert.equal(x.order.source,"personal_whatsapp");assert.equal(h.data.ledger.length,0);assert.equal(h.progress(),1);
 assert.ok(whatsappPolicy(h.data,x.order));assert.equal(managerAllowed(x.order,h.data.youtubeFamilyManagers[0],whatsappPolicy(h.data,x.order)),true);assert.equal(managerAllowed(x.order,h.data.youtubeFamilyManagers[1],whatsappPolicy(h.data,x.order)),false);
 const duplicate=await h.engine.submit(request());assert.equal(duplicate.duplicate,true);assert.equal(h.data.youtubeRequests.length,1);await assert.rejects(h.engine.submit(request("personal","b".repeat(32))));
 h.data.youtubeFamilyInvites.push({orderId:x.order.id,state:"sent"});assert.equal(h.engine.status(identity)[0].status,"INVITE SENT");assert.equal(h.engine.status({id:"123",membership:"other"}).length,0);
});
test("authorized paid package uses actual quote and single existing SALE_DUE row",async()=>{
 const h=setup();const req=request("paid:yt","a".repeat(32),25);await assert.rejects(h.engine.submit({...req,quotedPrice:30}));const x=await h.engine.submit(req);
 assert.equal(x.order.price,25);assert.equal(h.data.ledger.length,1);assert.equal(h.data.ledger[0].debit,25);assert.equal(h.data.ledger[0].orderId,x.order.id);
 await h.engine.submit(req);assert.equal(h.data.ledger.length,1);h.r.creditAuthorized=false;assert.equal(whatsappPolicy(h.data,x.order),null);
});
test("unverified access, invalid recipient and database error cannot create a charge",async()=>{
 for(const mutate of [h=>{h.r.allowPersonalInvite=false;},h=>{delete h.data.youtubeFamilyManagers[0].personalOwnerId;},h=>h.fail(),h=>h.r.active=false]){
 const h=setup();mutate(h);await assert.rejects(h.engine.submit(request()));assert.equal(h.data.youtubeRequests.length,0);assert.equal(h.data.ledger.length,0);}
});
test("WhatsApp package and email confirmation invoke the shared engine only once",async()=>{
 const h=setup(),menu=await h.handler.handle("yt:start",null,"test"),pick=menu.action.sections[0].rows[1].id.slice(5);
 await h.handler.handle(pick,null,"test");const preview=await h.handler.handle(null,address,"test");assert.equal(h.data.youtubeRequests.length,0);
 const confirm=preview.action.buttons[0].reply.id.slice(5);const out=await h.handler.handle(confirm,null,"test");assert.match(out.header.text,/REQUEST SUBMITTED/);await h.handler.handle(confirm,null,"test");assert.equal(h.data.youtubeRequests.length,1);
});
test("verified outcome notification checks current linked identity and customer service window",async()=>{
 const h=setup(),{order}=await h.engine.submit(request()),out=[];
 const env={WHATSAPP_PHONE_NUMBER_ID:"1234567890",WHATSAPP_TEST_RECIPIENT:"8801700000000",WHATSAPP_ACCESS_TOKEN:"fake"};
 const opts={order,job:{state:"sent"},identity:()=>identity,env,now:()=>t,fetcher:async(u,o)=>{out.push(JSON.parse(o.body));return {ok:true,json:async()=>({messages:[{id:"mock"}]})};},log:()=>{}};
 assert.equal(await notify(opts),true);assert.equal(out[0].interactive.header.text,"INVITATION SENT");assert.equal(await notify({...opts,identity:()=>null}),false);assert.equal(await notify({...opts,now:()=>t+86400000}),false);assert.equal(out.length,1);
});
