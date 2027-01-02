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
test('failed receipt blocks delivery; retry succeeds without marking payment twice',async()=>{
 const o=order();notice.mark(o);let calls=0;
 const sender=notice.create({telegram:{callApi:async()=>{if(++calls===1)throw Error('offline');return {message_id:9};}},save:async()=>{}});
 assert.equal(await sender.deliver(o),false);assert.equal(notice.ready(o),false);
 assert.equal(await sender.deliver(o),true);assert.equal(notice.ready(o),true);assert.equal(o.paymentStatus,'Verified');
});
test('save failure retries persistence, not sending a second receipt in the same process',async()=>{
 const o=order();notice.mark(o);let calls=0,saves=0;
 const sender=notice.create({telegram:{callApi:async()=>{calls++;return {message_id:9};}},save:async()=>{if(++saves===1)throw Error('offline');}});
 assert.equal(await sender.deliver(o),false);assert.equal(notice.ready(o),false);
 assert.equal(await sender.deliver(o),true);assert.equal(calls,1);
});
test('auto account delivery clears payment notice without sending a separate customer message',async()=>{
 const o=order();o.deliveryMode='Auto';notice.mark(o);let calls=0,saves=0;
 const sender=notice.create({telegram:{callApi:async()=>{calls++;return {message_id:10};}},save:async()=>{saves++;}});
 assert.equal(notice.required(o),true);
 assert.equal(await sender.deliver(o),true);
 assert.equal(calls,0);assert.equal(saves,1);assert.equal(notice.ready(o),true);
});
