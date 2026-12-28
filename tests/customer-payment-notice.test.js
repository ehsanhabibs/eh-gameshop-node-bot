'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const notice=require('../lib/customer-payment-notice'),paid=require('../lib/customer-paid-delivery');
const order=()=>({id:'YT1234',customerId:'123456',orderType:'Subscription',product:'YouTube Premium',packageName:'Family',paymentStatus:'Verified',paymentVerifiedAt:'2026-12-14T00:00:00Z',paymentVerifiedBy:'SMS Activity',transactionId:'TEST123456',price:100,status:'Manual Delivery',fulfillmentType:'invite',serviceTarget:'member@example.test',items:[{id:'item',status:'Manual Delivery',fulfillmentType:'invite',serviceTarget:'member@example.test'}]});
test('verification receipt gates family eligibility and concurrent delivery sends only one message',async()=>{
 const o=order(),data={orders:[o]};notice.mark(o);assert.equal(paid.familyEligible(data,o),false);
 let release,calls=0;const wait=new Promise(r=>release=r);
 const sender=notice.create({telegram:{callApi:async(method,args)=>{calls++;assert.equal(method,'sendRichMessage');assert.match(args.rich_message.html,/✓ VERIFIED/);assert.match(args.rich_message.html,/style="success"/);await wait;return {message_id:7};}},save:async()=>{}});
 const a=sender.deliver(o),b=sender.deliver(o);assert.equal(paid.familyEligible(data,o),false);release();
 assert.deepEqual(await Promise.all([a,b]),[true,true]);assert.equal(calls,1);assert.equal(paid.familyEligible(data,o),true);
 await sender.deliver(o);assert.equal(calls,1);
});
const rejected=(code,description,parameters)=>Object.assign(Error(description),{response:{ok:false,error_code:code,description,parameters}});
test('definitive Rich format rejection falls back to one plain receipt',async()=>{
 const o=order();notice.mark(o);const calls=[];
 const sender=notice.create({telegram:{callApi:async(method,args)=>{calls.push(method);if(method==='sendRichMessage')throw rejected(400,'Bad Request: invalid rich_message');assert.equal(args.chat_id,123456);assert.match(args.text,/TEST123456/);return {message_id:9};}},save:async()=>{}});
 assert.equal(await sender.deliver(o),true);assert.deepEqual(calls,['sendRichMessage','sendMessage']);
 assert.equal(notice.ready(o),true);assert.equal(o.paymentStatus,'Verified');
 assert.equal(await sender.deliver(o),true);assert.equal(calls.length,2);
});
test('ambiguous network error never sends another receipt, including after restart',async()=>{
 const o=order();notice.mark(o);let calls=0,durable;
 const save=async()=>{durable=structuredClone(o);};
 const telegram={callApi:async()=>{calls++;throw Error('timeout after send');}};
 const sender=notice.create({telegram,save});
 assert.equal(await sender.deliver(o),false);assert.equal(notice.ready(o),false);
 assert.equal(await sender.deliver(o),false);assert.equal(calls,1);
 const restarted=notice.create({telegram,save:async()=>{}});
 assert.equal(await restarted.deliver(durable),false);assert.equal(calls,1);
 assert.equal(notice.state(durable),'review');
});
test('explicit 429 backs off and makes a bounded safe retry',async()=>{
 const o=order();notice.mark(o);let calls=0,now=100000;
 const sender=notice.create({telegram:{callApi:async()=>{if(++calls===1)throw rejected(429,'Too Many Requests',{retry_after:30});return {message_id:9};}},save:async()=>{},clock:()=>now});
 assert.equal(await sender.deliver(o),false);
 assert.equal(notice.state(o,now),'retry_wait');
 assert.equal(await sender.deliver(o),false);assert.equal(calls,1);
 now+=30000;assert.equal(await sender.deliver(o),true);assert.equal(calls,2);assert.equal(o.paymentStatus,'Verified');
});
test('send confirmation persistence failure retries save only',async()=>{
 const o=order();notice.mark(o);let calls=0,saves=0;
 const sender=notice.create({telegram:{callApi:async()=>{calls++;return {message_id:9};}},save:async()=>{if(++saves===2)throw Error('offline');}});
 assert.equal(await sender.deliver(o),false);assert.equal(notice.ready(o),false);
 assert.equal(notice.state(o),'save_pending');assert.equal(await sender.deliver(o),true);assert.equal(calls,1);
});
test('failed pre-send save sends nothing; legacy pending and interrupted durable send require review',async()=>{
 const o=order();notice.mark(o);let calls=0;
 const telegram={callApi:async()=>{calls++;return {message_id:9};}};
 assert.equal(await notice.create({telegram,save:async()=>{throw Error('offline');}}).deliver(o),false);assert.equal(calls,0);
 const legacy=order();legacy.paymentNoticePending=true;notice.mark(legacy);
 assert.equal(notice.state(legacy),'legacy_review');
 const sender=notice.create({telegram,save:async()=>{}});
 assert.equal(await sender.deliver(legacy),false);assert.equal(calls,0);
 o.paymentNoticeRecovery={state:'sending',format:'rich',attempts:1};assert.equal(await sender.deliver(o),false);assert.equal(calls,0);
});
test('plain fallback preserves owned Free Fire UID action and stops on cancellation',async()=>{
 const o={id:'FF123',customerId:'123456',orderType:'Free Fire Top-up',uidAfterPayment:true,paymentStatus:'Verified',status:'Awaiting UID',items:[{id:'i'}],price:100};
 notice.mark(o);assert.equal(notice.plain(o).reply_markup.inline_keyboard[0][0].callback_data,'cc:ffuid:FF123');
 o.status='Cancelled';let calls=0;
 const sender=notice.create({telegram:{callApi:async()=>{calls++;}},save:async()=>{}});
 assert.equal(await sender.deliver(o),false);assert.equal(calls,0);
});
