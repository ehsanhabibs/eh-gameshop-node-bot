"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createPersonalInvite}=require("../lib/whatsapp-personal-invite");
const user={id:"12345",membership:"m1"};
function setup(){let t=1000,a=user,fail=false,notices=0;const data={orders:[],ledger:[],youtubeRequests:[]};const p=createPersonalInvite({data,identity:from=>from==="test"?a:null,saveData:async()=>{if(fail)throw Error("write");},notifyAdmin:async()=>{notices++;},now:()=>t,log:()=>{}});return {p,data,setFail:v=>fail=v,advance:v=>t+=v,setIdentity:v=>a=v,notices:()=>notices};}
async function draft(h){await h.p.handle("personal",null,"test");const r=await h.p.handle(null,"member@example.com","test");return r.action.buttons[0].reply.id.slice(5);}
test("personal request is persisted exactly once; no order or ledger changes",async()=>{
 const h=setup(),c=await draft(h);const r=await h.p.handle(c,null,"test");assert.match(r.body.text,/PENDING REVIEW/);await h.p.handle(c,null,"test");assert.equal(h.data.whatsappPersonalInvites.length,1);assert.equal(h.notices(),1);assert.equal(h.data.whatsappPersonalInvites[0].charge,0);assert.deepEqual(h.data.ledger,[]);assert.deepEqual(h.data.youtubeRequests,[]);assert.deepEqual(h.data.orders,[]);
 const id=h.data.whatsappPersonalInvites[0].id;
 assert.equal(await h.p.review(id,"sent"),true);assert.equal(await h.p.review(id,"sent"),false);const s=await h.p.handle("personal:status",null,"test");assert.match(s.body.text,/SENT \(ADMIN REPORTED\)/);assert.doesNotMatch(s.body.text,/member@example/);
});
test("expiry, changed membership and invalid sender cannot submit",async()=>{
 for(const mutate of [h=>h.advance(600001),h=>h.setIdentity({id:"12345",membership:"m2"}),h=>h.setIdentity(null)]){
 const h=setup(),c=await draft(h);mutate(h);await h.p.handle(c,null,"test");assert.equal(h.data.whatsappPersonalInvites?.length||0,0);}
});
test("failed database save does not report a saved request",async()=>{
 const h=setup(),c=await draft(h);h.setFail(true);const r=await h.p.handle(c,null,"test");assert.match(r.header.text,/NOT SAVED/);assert.equal(h.data.whatsappPersonalInvites.length,0);assert.equal(h.notices(),0);
});
