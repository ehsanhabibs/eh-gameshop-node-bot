"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createLinkPilot}=require("../lib/whatsapp-reseller-link");
const {createHandler}=require("../lib/whatsapp-youtube-invite-handler");
const {createPanel}=require("../lib/whatsapp-reseller-panel");
const {notify}=require("../lib/whatsapp-youtube-notify");
const {whatsappGrant,familyAccess}=require("../lib/shared-youtube-invite-engine");
const env={WHATSAPP_MULTI_RESELLER:"1",WHATSAPP_PHONE_NUMBER_ID:"1234567890",WHATSAPP_ACCESS_TOKEN:"fixture",WHATSAPP_APP_SECRET:"fixture-secret"};
const phones=["8801800000001","8801800000002"],ids=["12345","67890"],member="2024-01-01T00:00:00Z",t=1700000000000;
const event=(from,id,text)=>({entry:[{changes:[{field:"messages",value:{messaging_product:"whatsapp",metadata:{phone_number_id:env.WHATSAPP_PHONE_NUMBER_ID},messages:[{from,id,type:"text",timestamp:String(t/1000),text:{body:text}}]}}]}]});
function harness(){
 const data={resellers:Object.fromEntries(ids.map(id=>[id,{active:true,creditAuthorized:true,createdAt:member}])),ledger:[],youtubeRequests:[]},calls=[];
 const fetcher=async(_url,opts)=>{calls.push(JSON.parse(opts.body));return {ok:true,json:async()=>({messages:[{id:"out"}]})};};
 const opts={data,env,now:()=>t,saveData:async()=>{},fetcher,log:()=>{}};
 return {data,calls,opts,pilot:createLinkPilot(opts)};
}
async function connect(h){const a=h.pilot.issue(ids[0]),b=h.pilot.issue(ids[1]);await h.pilot.handle(event(phones[0],"l1","LINK "+a.code));await h.pilot.handle(event(phones[1],"l2","LINK "+b.code));}
test("multi links are unique, concurrent codes isolated, persisted number encrypted and old membership invalid",async()=>{
 const h=harness();await connect(h);
 assert.deepEqual(h.calls.map(c=>c.to),phones);assert.ok(!JSON.stringify(h.data).includes(phones[0]));assert.ok(!JSON.stringify(h.data).includes(phones[1]));
 const p=createLinkPilot(h.opts);
 assert.equal(p.youtubeIdentity(phones[0]).id,ids[0]);assert.equal(p.youtubeIdentity(phones[1]).id,ids[1]);
 assert.equal(p.youtubeIdentity.recipientFor(ids[1],member),phones[1]);
 await p.unlink(ids[1]);const code=p.issue(ids[1]).code;await p.handle(event(phones[0],"l3","LINK "+code));assert.equal(p.status(ids[1]),"NOT LINKED");
 h.data.resellers[ids[0]].createdAt="2025-01-01";assert.equal(p.youtubeIdentity(phones[0]),null);
});
test("two linked accounts retain separate invitation drafts, submit using own quoted prices, and route menu responses",async()=>{
 const h=harness();await connect(h);const submitted=[];
 const engine={directPackage:id=>({title:"YouTube",price:id===ids[0]?50:70,code:"paid"}),submit:async input=>{submitted.push(input);return {order:{id:"YT-"+submitted.length}};},status:()=>[]};
 const youtube=createHandler({...h.opts,engine,identity:h.pilot.youtubeIdentity});
 const panel=createPanel({...h.opts,linkPilot:h.pilot,youtube});
 await panel(event(phones[0],"a1","invite"));await panel(event(phones[1],"b1","invite"));
 assert.ok(youtube.isInput(null,"a@example.test",phones[0]));assert.ok(youtube.isInput(null,"b@example.test",phones[1]));assert.equal(youtube.isInput(null,"a@example.test","8801800000003"),false);
 await panel(event(phones[0],"a2","a@example.test"));assert.ok(youtube.isInput(null,"b@example.test",phones[1]));
 await panel(event(phones[1],"b2","b@example.test"));
 assert.deepEqual(submitted.map(x=>[x.identity.id,x.email,x.quotedPrice]),[[ids[0],"a@example.test",50],[ids[1],"b@example.test",70]]);
 assert.deepEqual(h.calls.filter(c=>c.type==="interactive").map(c=>c.to),[phones[0],phones[1],phones[0],phones[1]]);
});
test("result notification resolves the exact linked order owner, and fails closed after removal",async()=>{
 const h=harness();await connect(h);const before=h.calls.length;
 const order={id:"YT-1",resellerId:ids[1],waMembership:member,createdAt:new Date(t).toISOString()};
 const opts={order,job:{state:"sent"},identity:h.pilot.youtubeIdentity,env,now:()=>t,fetcher:h.opts.fetcher,log:()=>{}};
 assert.equal(await notify(opts),true);assert.equal(h.calls[before].to,phones[1]);
 await h.pilot.unlink(ids[1]);assert.equal(await notify(opts),false);assert.equal(h.calls.length,before+1);
});
test("default grant applies only to verified link and active credit, explicit OFF is retained",()=>{
 const prior=process.env.WHATSAPP_MULTI_RESELLER;process.env.WHATSAPP_MULTI_RESELLER="1";
 try{const h=harness(),r=h.data.resellers[ids[0]];assert.equal(whatsappGrant(r,ids[0]),null);r.whatsappLink={phoneHash:"fixture",linkedAt:new Date(t).toISOString(),membershipCreatedAt:member};assert.equal(whatsappGrant(r,ids[0]).enabled,true);assert.ok(familyAccess(h.data,ids[0],"RESELLER_ORDER"));r.creditAuthorized=false;assert.equal(familyAccess(h.data,ids[0],"RESELLER_ORDER"),null);r.creditAuthorized=true;r.whatsappYoutubeAuto={enabled:false,since:t};assert.equal(familyAccess(h.data,ids[0],"RESELLER_ORDER"),null);}finally{if(prior===undefined)delete process.env.WHATSAPP_MULTI_RESELLER;else process.env.WHATSAPP_MULTI_RESELLER=prior;}
});
