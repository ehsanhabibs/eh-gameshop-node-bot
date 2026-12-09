"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const webhook=require("../lib/whatsapp-webhook");
const panel=require("../lib/whatsapp-reseller-panel");
const reply=require("../lib/whatsapp-test-reply");

test("webhook forwards the shared payment handler to the WhatsApp panel", t=>{
 const payment={isInput(){},handle(){},clear(){}};
 const linkPilot={},youtube={};
 let supplied;
 t.mock.method(reply,"createTestReply",()=>async()=>{});
 t.mock.method(panel,"createPanel",options=>{supplied=options;return async()=>true;});
 const app={get(){},post(){}},express={raw(){return ()=>{};}};
 webhook.mount(app,express,{linkPilot,youtube,payment});
 assert.equal(supplied.payment,payment);
 assert.equal(supplied.linkPilot,linkPilot);
 assert.equal(supplied.youtube,youtube);
});
