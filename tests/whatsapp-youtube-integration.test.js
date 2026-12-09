"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {createSharedYoutubeInvite,whatsappPolicy,managerAllowed}=require("../lib/shared-youtube-invite-engine");
const {createHandler}=require("../lib/whatsapp-youtube-invite-handler");
const {notify}=require("../lib/whatsapp-youtube-notify");
const t=1700000000000,identity={id:"123",membership:"membership"},address="member@example.com",manager="manager@example.com";
function setup(){
 const r={active:true,createdAt:"membership",creditAuthorized:true,allowPersonalInvite:true,youtubeFamilyAuto:{enabled:true,since:t-1000},whatsappYoutubeAuto:{enabled:true,since:t-1000},whatsappFamilyAccess:{manager,eligibleEmails:[address],personal:true,commerceAuthorized:true}};
 const data={resellers:{123:r},youtubeFamilyManagers:[{email:manager,personalOwnerId:"123"},{email:"other@example.com"}],youtubeRequests:[],ledger:[],youtubeFamilyInvites:[]};
 let fail=false,price=25,progress=0;
 const engine=createSharedYoutubeInvite({data,saveData:async()=>{if(fail)throw Error("save");},getCatalog:()=>[{id:"yt",name:"YouTube",durationDays:30}],quote:()=>price,classifyOrder:o=>whatsappPolicy(data,o)?"Auto":"Manual",startOrderProgress:async()=>{progress++;},refreshNotice:async()=>{},now:()=>t,log:()=>{}});
 const handler=createHandler({engine,identity:from=>from==="test"?identity:null,data,now:()=>t});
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
test("WhatsApp opens email entry directly and submitting once creates one order",async()=>{
 const h=setup(),menu=await h.handler.handle("yt:start",null,"test");
 assert.equal(menu.header.text,"YOUTUBE FAMILY INVITE");assert.match(menu.body.text,/25\.00/);
 assert.equal(h.data.youtubeRequests.length,0);
 const out=await h.handler.handle(null,address,"test",{id:"msg-1",timestamp:t});assert.match(out.header.text,/INVITATION PROCESSING/);assert.match(out.body.text,/25%/);
 await h.handler.handle("yt:start",null,"test");
 await h.handler.handle(null,address,"test",{id:"msg-1",timestamp:t});assert.equal(h.data.youtubeRequests.length,1);assert.equal(h.data.ledger.length,1);
});
test("verified outcome notification checks current linked identity and customer service window",async()=>{
 const h=setup(),{order}=await h.engine.submit(request()),out=[];
 const env={WHATSAPP_PHONE_NUMBER_ID:"1234567890",WHATSAPP_TEST_RECIPIENT:"8801700000000",WHATSAPP_ACCESS_TOKEN:"fake"};
 const opts={order,job:{state:"sent"},identity:()=>identity,env,now:()=>t,fetcher:async(u,o)=>{out.push(JSON.parse(o.body));return {ok:true,json:async()=>({messages:[{id:"mock"}]})};},log:()=>{}};
 assert.equal(await notify(opts),true);assert.equal(out[0].interactive.header.text,"✅ INVITATION SENT");assert.equal(await notify({...opts,identity:()=>null}),false);assert.equal(await notify({...opts,now:()=>t+86400000}),false);assert.equal(out.length,1);
});

test("direct flow uses the same existing Telegram catalogue without a new product flag",()=>{
 const h=setup();const engine=createSharedYoutubeInvite({data:h.data,saveData:async()=>{},getCatalog:()=>[{id:"existing",name:"YouTube Premium",active:true,price:20},{id:"later",name:"YouTube Other",price:99}],quote:(id,p)=>p.price,classifyOrder:()=>"Auto"});
 assert.equal(engine.directPackage("123").code,"paid:existing");assert.equal(engine.directPackage("123").price,20);
 h.r.whatsappYoutubeAuto.enabled=false;assert.equal(engine.directPackage("123"),null);
});
test("draft survives restart and inbound message stays single-use",async()=>{
 const h=setup();await h.handler.handle("yt:start",null,"test");
 const next=createHandler({engine:h.engine,data:h.data,identity:from=>from==="test"?identity:null,now:()=>t});
 const meta={id:"unique-inbound",timestamp:t};
 await next.handle(null,address,"test",meta);assert.equal(h.data.youtubeRequests.length,1);
 await next.handle("yt:start",null,"test");await next.handle(null,address,"test",meta);assert.equal(h.data.youtubeRequests.length,1);
});
test("WhatsApp channel permission is independent of Telegram and never binds a manager",async()=>{
 const h=setup();h.r.allowPersonalInvite=false;h.r.youtubeFamilyAuto.enabled=false;
 assert.equal(h.engine.directPackage("123").code,"paid:yt");
 const {order}=await h.engine.submit(request("paid:yt","a".repeat(32),25));
 assert.equal(order.waManager,null);assert.equal(managerAllowed(order,h.data.youtubeFamilyManagers[1],whatsappPolicy(h.data,order)),true);
 h.r.whatsappYoutubeAuto.enabled=false;assert.equal(h.engine.directPackage("123"),null);assert.equal(whatsappPolicy(h.data,order),null);
});
function realRunnerFixture(){
 const token="test-worker-token-"+"x".repeat(40),old=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
 const now=Date.now(),id={id:"123",membership:"2025-01-01T00:00:00.000Z"};
 const data={resellers:{123:{active:true,createdAt:id.membership,creditAuthorized:true,allowPersonalInvite:true,youtubeFamilyAuto:{enabled:true,since:now-10000,adminChatId:99},whatsappYoutubeAuto:{enabled:true,since:now-10000,adminChatId:99}}},youtubeFamilyManagers:[{email:manager,initialUsed:0,personalOwnerId:"123"},{email:"production@example.com",initialUsed:0}],youtubeRequests:[],ledger:[],youtubeFamilyInvites:[]};
 const routes=new Map(),notices=[];
 const app={post:(p,fn)=>routes.set(p,fn)};
 const bot={command:()=>{},telegram:{sendMessage:async()=>({})}};
 const updateParent=o=>{o.status=o.items.every(i=>i.status==="Completed"||i.status==="Cancelled")?(o.items.some(i=>i.status==="Completed")?"Completed":"Cancelled"):"In Progress";};
 let runner;
 try{process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;runner=require("../lib/youtube-family-invites").mount({app,bot,data,save:async()=>{},requireAdmin:()=>false,updateParent,notifyOwner:async()=>{},notifyWhatsapp:async(o,j)=>{notices.push({id:o.id,state:j.state});}});}
 finally{if(old===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=old;}
 const engine=createSharedYoutubeInvite({data,saveData:async()=>{},getCatalog:()=>[{id:"yt",name:"YouTube",durationDays:30}],quote:()=>25,classifyOrder:runner.classifyOrder,startOrderProgress:runner.startOrderProgress,refreshNotice:runner.refreshNotice,log:()=>{}});
 async function post(action,account,body={},auth=token){
  let result,status=200;
  const res={headersSent:false,set:()=>res,status:n=>{status=n;return res;},sendStatus:n=>{status=n;res.headersSent=true;return res;},json:x=>{result=x;res.headersSent=true;return res;}};
  await routes.get("/api/youtube-family/"+action)({body:{manager:account,...body},get:k=>k==="authorization"?"Bearer "+auth:undefined},res);
  return {status,result};
 }
 return {data,engine,id,post,notices};
}
test("real worker claim/result endpoints route personal invitation to its designated manager and save actual sent result",async()=>{
 const h=realRunnerFixture(),{order}=await h.engine.submit({...request(),identity:h.id});
 assert.equal(order.deliveryMode,"Auto");assert.equal(h.data.ledger.length,0);
 assert.equal((await h.post("claim","production@example.com")).result.job,null);
 assert.equal((await h.post("claim",manager,{},"wrong")).status,403);
 const claim=await h.post("claim",manager);assert.equal(claim.status,200);assert.equal(claim.result.job.email,address);
 const job=claim.result.job;
 assert.equal((await h.post("result",manager,{id:job.id,claim:"wrong",outcome:"sent"})).status,409);
 assert.equal((await h.post("result",manager,{id:job.id,claim:job.claim,outcome:"sent"})).result.state,"sent");
 assert.equal(order.status,"Completed");assert.equal(h.engine.status(h.id)[0].status,"INVITE SENT");
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(h.notices,[{id:order.id,state:"sent"}]);
 assert.equal((await h.post("result",manager,{id:job.id,claim:job.claim,outcome:"sent"})).result.state,"sent");
 assert.equal(h.data.youtubeFamilyInvites.length,1);
});
test("actual runner refunds a definite pre-send failure once, but never refunds unknown outcomes",async()=>{
 for(const [outcome,reason,refund] of [["failed","GOOGLE_INVITE_UNAVAILABLE",true],["review","RESULT_UNKNOWN",false],["failed","GOOGLE_PAGE_UNAVAILABLE",false]]){
  const h=realRunnerFixture(),{order}=await h.engine.submit({...request("paid:yt","a".repeat(32),25),identity:h.id});
  const {result:{job}}=await h.post("claim","production@example.com");
  const body={id:job.id,claim:job.claim,outcome,reason};
  assert.equal((await h.post("result","production@example.com",body)).status,200);
  await h.post("result","production@example.com",body);
  const ledger=h.data.ledger;
  assert.equal(ledger.filter(x=>x.type==="SALE_REFUND").length,refund?1:0);
  assert.equal(ledger.reduce((a,x)=>a+x.debit-x.credit,0),refund?0:25);
  assert.equal(order.status,refund?"Cancelled":"Pending Review");
  if(refund)assert.equal(h.engine.status(h.id)[0].status,"FAILED / REFUNDED");
 }
});
test("actual EH logo renders to a PNG media header without SVG fonts",async()=>{
 const sharp=require("sharp"),{renderBanner}=require("../lib/whatsapp-brand-banner");
 const output=await renderBanner(),meta=await sharp(output).metadata();
 assert.equal(meta.format,"png");assert.equal(meta.width,960);assert.equal(meta.height,480);
});

test("direct reseller submission uses an existing shared manager's final free slot",async()=>{
 const h=realRunnerFixture(),mgr=h.data.youtubeFamilyManagers[1];mgr.initialUsed=4;
 h.data.resellers["123"].youtubeFamilyAuto.enabled=false;
 const {order}=await h.engine.submit({...request("paid:yt","a".repeat(32),25),identity:h.id});
 assert.equal(order.waManager,null);assert.equal(mgr.personalOwnerId,undefined);
 const res=await h.post("claim",mgr.email);assert.equal(res.status,200);assert.equal(res.result.job.email,address);
 const job=res.result.job;await h.post("result",mgr.email,{id:job.id,claim:job.claim,outcome:"sent"});assert.equal(order.status,"Completed");assert.equal(h.data.ledger.length,1);
});

test("both channels share the same order price and ledger schema",()=>{
 const {createResellerYoutubeRecords}=require("../lib/shared-reseller-youtube-order");
 const h=setup(),args={resellerId:"123",type:"family",emails:[address],unit:25,createdAt:new Date(t).toISOString()};
 const tg=createResellerYoutubeRecords(h.data,args);
 const wa=createResellerYoutubeRecords(h.data,{...args,source:"reseller_whatsapp",channelMeta:{waMembership:identity.membership,waInviteKey:"a".repeat(32)}});
 for(const key of ["resellerId","customerId","product","packageName","unitPrice","price","status","type"])assert.equal(tg.order[key],wa.order[key]);
 for(const key of ["type","debit","credit","balanceDelta","note"])assert.equal(tg.entry[key],wa.entry[key]);
 assert.equal(wa.order.source,"reseller_whatsapp");assert.equal(tg.order.source,"reseller_telegram");
});
test("a cancelled historical invitation does not block an otherwise valid new submission",async()=>{
 const h=setup();h.data.youtubeRequests.push({id:"old",type:"family",items:[{id:"old-item",email:address,status:"Completed"}]});
 h.data.youtubeFamilyInvites.push({orderId:"old",itemId:"old-item",email:address,state:"cancelled"});
 const {order}=await h.engine.submit(request("paid:yt","a".repeat(32),25));
 assert.equal(order.price,25);assert.equal(h.data.ledger.length,1);
});

test("progress cards reflect real milestones and media does not contain private details",async()=>{
 const {progressCard}=require("../lib/whatsapp-invite-progress");
 for(const [phase,pct] of [["waiting",25],["queued",50],["sending",50],["prepared",75],["sent",100]]){
  const card=progressCard("YT1234",phase,{media:true});assert.match(card.body.text,new RegExp(pct+"%"));assert.equal(card.header.type,phase==="sent"?"image":"text");
  assert.equal(card.action.buttons.length,2);
  if(phase!=="sent")assert.doesNotMatch(card.body.text,/Invitation sent successfully/);
 }
 const sharp=require("sharp"),{renderSuccessBanner}=require("../lib/whatsapp-brand-banner");
 const meta=await sharp(await renderSuccessBanner()).metadata();assert.equal(meta.format,"png");assert.equal(meta.width,960);assert.equal(meta.height,480);
});
test("prepared notification is gated by accepted initial card and emitted at most once before the final result",async()=>{
 const {notifyProgress,initialAccepted,notify}=require("../lib/whatsapp-youtube-notify");
 const order={id:"YT-progress-test",resellerId:"123",waMembership:identity.membership,createdAt:new Date(t).toISOString(),status:"In Progress"};
 const out=[],opts={order,identity:()=>identity,env:{WHATSAPP_PHONE_NUMBER_ID:"1234567890",WHATSAPP_TEST_RECIPIENT:"8801700000000",WHATSAPP_ACCESS_TOKEN:"fake",WHATSAPP_MEDIA_HEADER:"1"},now:()=>t,fetcher:async(u,o)=>{out.push(JSON.parse(o.body));return {ok:true,json:async()=>({messages:[{id:"mock"}]})};},log:()=>{}};
 const progress={...opts,job:{state:"sending",preparedAt:t},phase:"prepared"};
 assert.equal(await notifyProgress(progress),false);initialAccepted(order.id,t);
 assert.equal(await notifyProgress(progress),true);assert.equal(await notifyProgress(progress),false);
 assert.equal(await notify({...opts,job:{state:"sent"}}),true);
 assert.equal(await notifyProgress(progress),false);assert.equal(out.length,2);
 assert.match(out[0].interactive.body.text,/75%/);assert.match(out[1].interactive.body.text,/100%/);assert.equal(out[1].interactive.header.type,"image");
});
test("definite media rejection falls back to a native text header",async()=>{
 const {notify}=require("../lib/whatsapp-youtube-notify");const out=[];
 const order={id:"YT-media-test",resellerId:"123",waMembership:identity.membership,createdAt:new Date(t).toISOString()};
 const opts={order,job:{state:"sent"},identity:()=>identity,env:{WHATSAPP_PHONE_NUMBER_ID:"1234567890",WHATSAPP_TEST_RECIPIENT:"8801700000000",WHATSAPP_ACCESS_TOKEN:"fake",WHATSAPP_MEDIA_HEADER:"1"},now:()=>t,fetcher:async(u,o)=>{out.push(JSON.parse(o.body));return out.length===1?{ok:false,status:400,json:async()=>({error:{code:131053}})}:{ok:true,json:async()=>({messages:[{id:"mock"}]})};},log:()=>{}};
 assert.equal(await notify(opts),true);assert.equal(out.length,2);assert.equal(out[0].interactive.header.type,"image");assert.equal(out[1].interactive.header.text,"✅ INVITATION SENT");
});

test("cancellation status does not present an old completed invitation as delivered",async()=>{
 const h=realRunnerFixture(),{order}=await h.engine.submit({...request("paid:yt","a".repeat(32),25),identity:h.id});
 const {result:{job}}=await h.post("claim","production@example.com");
 await h.post("result","production@example.com",{id:job.id,claim:job.claim,outcome:"sent"});
 const stored=h.data.youtubeFamilyInvites.find(j=>j.id===job.id);
 for(const [state,label] of [["cancel_queued","CANCELLATION PROCESSING"],["cancelling","CANCELLATION PROCESSING"],["cancel_review","CANCELLATION UNCONFIRMED"],["cancelled","INVITATION CANCELLED"]]){
  stored.state=state;const row=h.engine.status(h.id,order.id)[0];assert.equal(row.status,label);assert.equal(row.phase,null);
 }
 stored.state="sent";stored.cancelReason="CHECK_GOOGLE_FAMILY";
 assert.equal(h.engine.status(h.id,order.id)[0].status,"CANCELLATION NOT CONFIRMED");
 assert.equal(h.engine.status(h.id,order.id)[0].phase,null);
});
test("cancellation notification distinguishes verified release from uncertain cancellation",async()=>{
 const out=[],order={id:"YT-cancel-test",resellerId:"123",waMembership:identity.membership,createdAt:new Date(t).toISOString()};
 const opts={order,event:"cancel",identity:()=>identity,env:{WHATSAPP_PHONE_NUMBER_ID:"1234567890",WHATSAPP_TEST_RECIPIENT:"8801700000000",WHATSAPP_ACCESS_TOKEN:"fake"},now:()=>t,fetcher:async(u,o)=>{out.push(JSON.parse(o.body));return {ok:true,json:async()=>({messages:[{id:"mock"}]})};},log:()=>{}};
 for(const state of ["cancel_review","cancelled","sent"])assert.equal(await notify({...opts,job:{state}}),true);
 assert.equal(out[0].interactive.header.text,"CANCELLATION UNCONFIRMED");assert.match(out[0].interactive.body.text,/remains reserved/);
 assert.equal(out[1].interactive.header.text,"INVITATION CANCELLED");assert.match(out[1].interactive.body.text,/slot is released/);
 assert.equal(out[2].interactive.header.text,"CANCELLATION NOT CONFIRMED");
});
test("progress card has an inline code reference and compact footer",()=>{
 const {progressCard}=require("../lib/whatsapp-invite-progress");const card=progressCard("YT1234","waiting");
 assert.ok(card.body.text.includes(String.fromCharCode(96)+"YT1234"+String.fromCharCode(96)));
 assert.ok(card.body.text.includes("⚙︎"));assert.ok(!card.body.text.includes("🤖"));assert.equal(card.footer.text,"ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ • ᴀᴜᴛᴏ ᴅᴇʟɪᴠᴇʀʏ");
});
