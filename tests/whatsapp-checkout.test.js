"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createCheckout,eligible}=require("../lib/whatsapp-checkout");
const p={id:"p1",name:"Approved test fixture",package:"Standard",price:25,active:true,whatsappCommerceApproved:true,whatsappCommerceCategory:"permitted"};
const action=s=>s.slice(5);
function setup(){
 let account={id:"123",membership:"m1",creditAuthorized:true},catalog=[p],price=25,time=1000;
 const calls=[];
 const run=createCheckout({identity:()=>account,getCatalog:()=>catalog,quote:()=>price,now:()=>time,placeOrder:async x=>{calls.push(x);return {order:{id:"EHG-TEST",status:"Completed"}}},log:()=>{}});
 return {run,calls,setPrice:x=>price=x,setAccount:x=>account=x,setCatalog:x=>catalog=x,advance:x=>time+=x};
}
async function review(h){
 const list=await h.run("shop","test");
 const select=action(list.action.sections[0].rows[0].id);
 const r=await h.run(select,"test");
 return action(r.action.buttons[0].reply.id);
}
test("only approved catalog items may be displayed; known subscription products are blocked",async()=>{
 assert.equal(eligible(p),true);
 assert.equal(eligible({...p,name:"YouTube Premium"}),false);
 assert.equal(eligible({...p,whatsappCommerceApproved:false}),false);
 const h=setup();h.setCatalog([{...p,name:"Netflix"}]);const s=await h.run("shop","test");assert.match(s.body.text,/No approved products/);assert.equal(h.calls.length,0);
});
test("selection, actual shared service invocation on confirm and one-time confirmation",async()=>{
 const h=setup(),confirm=await review(h);
 assert.equal(h.calls.length,0);
 const s=await h.run(confirm,"test");assert.equal(h.calls.length,1);assert.equal(h.calls[0].source,"whatsapp");assert.equal(h.calls[0].resellerId,"123");assert.match(s.body.text,/EHG-TEST/);
 await h.run(confirm,"test");assert.equal(h.calls.length,1);
});
test("recheck credit, current price and membership; cancelled and expired orders never submit",async()=>{
 for(const mutate of [h=>h.setPrice(99),h=>h.setAccount({id:"123",membership:"m1",creditAuthorized:false}),h=>h.setAccount({id:"124",membership:"m2",creditAuthorized:true}),h=>h.advance(600001),async h=>h.run("buy:cancel","test"),h=>h.setCatalog([])]){
  const h=setup(),confirm=await review(h);await mutate(h);await h.run(confirm,"test");assert.equal(h.calls.length,0);
 }
});
