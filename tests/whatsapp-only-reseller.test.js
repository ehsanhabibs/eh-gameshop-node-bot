"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {createLinkPilot}=require("../lib/whatsapp-reseller-link");
const {createPanel}=require("../lib/whatsapp-reseller-panel");
const {createSharedYoutubeInvite,whatsappPolicy}=require("../lib/shared-youtube-invite-engine");
const {financialSummary}=require("../lib/reseller-finance");
const env={WHATSAPP_MULTI_RESELLER:"1",WHATSAPP_PHONE_NUMBER_ID:"1234567890",WHATSAPP_ACCESS_TOKEN:"fixture",WHATSAPP_APP_SECRET:"fixture-secret"};
const t=1700000000000,phone="8801800000001",other="8801800000002";
function setup(){
 const data={resellers:{},ledger:[],youtubeRequests:[]},calls=[],notices=[];
 const opts={data,env,now:()=>t,saveData:async()=>{},fetcher:async(_url,opts)=>{calls.push(JSON.parse(opts.body));return {ok:true,json:async()=>({messages:[{id:"out"}]})};},log:()=>{}};
 const pilot=createLinkPilot(opts),panel=createPanel({...opts,linkPilot:pilot,notifyRegistration:async r=>notices.push(r)});
 const event=(from,id,action="home")=>({entry:[{changes:[{field:"messages",value:{messaging_product:"whatsapp",metadata:{phone_number_id:env.WHATSAPP_PHONE_NUMBER_ID},contacts:[{wa_id:from,profile:{name:"Example Reseller"}}],messages:[{from,id,timestamp:String(t/1000),...(action==="home"?{type:"text",text:{body:"MENU"}}:{type:"interactive",interactive:{type:"button_reply",button_reply:{id:"ehwa:"+action}}})}]}}]}]});
 return {data,calls,notices,pilot,panel,event};
}
test("WhatsApp-only registration from sender creates one pending shared record without Telegram UID",async()=>{
 const h=setup();
 await h.panel(h.event(phone,"1"));assert.equal(h.calls.at(-1).interactive.action.buttons[0].reply.id,"ehwa:register");
 await h.panel(h.event(phone,"2","register"));await h.panel(h.event(phone,"3","register"));
 const [id]=Object.keys(h.data.resellers);const r=h.data.resellers[id];
 assert.match(id,/^WA-[a-f0-9]{12}$/);assert.equal(Object.keys(h.data.resellers).length,1);
 assert.equal(r.name,"Example Reseller");assert.equal(r.active,false);assert.equal(r.creditAuthorized,false);
 assert.equal(h.notices.length,1);assert.equal(h.notices[0].id,id);assert.equal(h.pilot.youtubeIdentity(phone),null);
 assert.ok(!JSON.stringify(h.data).includes(phone));assert.equal(h.calls.at(-1).interactive.header.text,"REGISTRATION PENDING");
 r.active=true;assert.equal(h.pilot.youtubeIdentity(phone).id,id);assert.equal(h.pilot.panelAccount(phone).creditAuthorized,false);
 assert.equal(h.pilot.youtubeIdentity.recipientFor(id,r.createdAt),phone);assert.equal(h.pilot.youtubeIdentity(other),null);
});
test("standalone membership orders use shared rate and ledger only after activation and credit",async()=>{
 const old=process.env.WHATSAPP_MULTI_RESELLER;process.env.WHATSAPP_MULTI_RESELLER="1";
 try{
 const h=setup(),{id}=await h.pilot.registerStandalone(phone,"Example"),r=h.data.resellers[id];
 const engine=createSharedYoutubeInvite({data:h.data,now:()=>t+1000,saveData:async()=>{},getCatalog:()=>[{id:"yt",name:"YouTube Premium"}],quote:()=>55,classifyOrder:()=>"Auto",startOrderProgress:async()=>{},refreshNotice:async()=>{},log:()=>{}});
 assert.equal(engine.directPackage(id),null);r.active=true;assert.equal(engine.directPackage(id),null);
 r.creditAuthorized=true;assert.equal(engine.directPackage(id).price,55);
 const {order}=await engine.submit({identity:h.pilot.youtubeIdentity(phone),packageCode:"paid:yt",email:"member@example.test",idempotencyKey:"a".repeat(32),quotedPrice:55});
 assert.equal(order.resellerId,id);assert.equal(h.data.ledger[0].resellerId,id);assert.equal(financialSummary(h.data,id).due,55);
 assert.ok(whatsappPolicy(h.data,order));assert.equal(h.pilot.panelDetails(phone).due,55);
 r.active=false;assert.equal(h.pilot.youtubeIdentity(phone),null);assert.equal(await h.pilot.registerStandalone(phone,"Duplicate"),null);
 }finally{if(old===undefined)delete process.env.WHATSAPP_MULTI_RESELLER;else process.env.WHATSAPP_MULTI_RESELLER=old;}
});
test("admin directory and credit/rate callbacks recognize WhatsApp IDs",()=>{
 const s=fs.readFileSync(path.join(__dirname,"..","reseller-system.js"),"utf8");
 assert.match(s,/ADD WHATSAPP USER/);assert.match(s,/WHATSAPP ONLY/);assert.match(s,/WA-\[a-f0-9\]\{12\}/);
 assert.match(s,/Activate the account before enabling credit/);
});

test("admin reply-keyboard management opens the WhatsApp registration action",()=>{
 const s=fs.readFileSync(path.join(__dirname,"..","index.js"),"utf8");
 const handler=s.split("\n").find(line=>line.includes("bot.hears('🤝 RESELLER MANAGEMENT'"));
 assert.ok(handler);assert.match(handler,/ADD WHATSAPP USER/);assert.match(handler,/rs:waadd/);
});
