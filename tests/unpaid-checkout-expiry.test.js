'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const expiry=require('../lib/unpaid-checkout-expiry');
const NOW=Date.parse('2026-12-13T10:00:00Z');
const make=(extra={})=>({id:'ORDER-1',customerId:'123456',source:'customer_telegram',status:'Awaiting Stock',paymentStatus:'Pending',nativePaymentMethod:'bKash',createdAt:new Date(NOW-expiry.PAYMENT_WINDOW_MS).toISOString(),history:[],items:[{id:'ITEM-1',status:'Awaiting Stock',paymentStatus:'Pending'}],...extra});
test('unpaid checkout expires exactly thirty minutes from original creation',()=>{
 const o=make();assert.equal(expiry.PAYMENT_WINDOW_MINUTES,30);assert.equal(expiry.deadline(o),NOW);
 assert.equal(expiry.resumable(o,NOW-1),true);assert.equal(expiry.cancelExpired(o,NOW-1),false);
 assert.equal(expiry.resumable(o,NOW),false);assert.equal(expiry.cancelExpired(o,NOW),true);
 assert.equal(o.status,'Cancelled');assert.equal(o.paymentStatus,'Expired');assert.equal(o.items[0].status,'Cancelled');assert.equal(o.items[0].paymentStatus,'Expired');
 assert.equal(o.cancelReason,'UNPAID_CHECKOUT_TIMEOUT');assert.equal(o.history[0].action,'UNPAID_CHECKOUT_EXPIRED');assert.equal(expiry.cancelExpired(o,NOW+1000),false);
 assert.equal(expiry.lateClaimable(o),true);
});
test('never expire paid, submitted, reseller, test, assigned, delivered or uncertain orders',()=>{
 for(const v of [{paymentStatus:'Verified'},{paymentStatus:'Pending Verification'},{transactionId:'RECEIPT'},{paymentSubmittedAt:'now'},{paymentVerifiedAt:'now'},{resellerId:'123'},{isTest:true},{sandbox:true},{source:'miniapp'},{status:'Completed'},{status:'Cancelled'},{createdAt:'unknown'},{paymentTransfer:{}},{items:[{status:'Processing',paymentStatus:'Pending'}]},{items:[{status:'Awaiting Stock',paymentStatus:'Pending',stockId:'s'}]},{items:[{status:'Awaiting Stock',paymentStatus:'Pending',deliveredAt:'now'}]},{items:[{status:'Awaiting Stock',paymentStatus:'Pending',telegramMessages:[{kind:'delivery'}]}]}])assert.equal(expiry.cancelExpired(make(v),NOW),false,JSON.stringify(v));
});
test('sweep saves before notifying, skips linked stock and finance, does not double cancel',async()=>{
 const a=make(),b=make({id:'ORDER-2',items:[{id:'ITEM-2',status:'Awaiting Stock',paymentStatus:'Pending'}]}),c=make({id:'ORDER-3',items:[{id:'ITEM-3',status:'Awaiting Stock',paymentStatus:'Pending'}]});
 const data={orders:[a,b,c],ledger:[{orderId:b.id}],stocks:[{profiles:[{reservedForItemId:'ITEM-3'}]}]};const log=[];
 const deps={now:()=>NOW,save:async o=>{assert.deepEqual(o,{strict:true});assert.equal(a.status,'Cancelled');assert.equal(expiry.lateClaimable(a),false);log.push('save');},sync:async o=>{assert.equal(o,a);assert.equal(expiry.lateClaimable(a),true);log.push('sync');}};
 assert.equal(await expiry.sweep(data,deps),1);assert.deepEqual(log,['save','sync']);assert.equal(b.status,'Awaiting Stock');assert.equal(c.status,'Awaiting Stock');assert.equal(await expiry.sweep(data,deps),0);
});
test('failed persistence restores original status, history and items without notice',async()=>{
 const o=make(),before=JSON.parse(JSON.stringify(o));let synced=0;
 await assert.rejects(expiry.sweep({orders:[o]},{now:()=>NOW,save:async()=>{throw Error('db offline');},sync:async()=>{synced++;}}),/db offline/);
 assert.deepEqual(o,before);assert.equal(synced,0);
});
test('late payment claim restores only auto-expired checkout for normal verification and preserves audit',()=>{
 const o=make({status:'Pending Purchase',items:[{id:'ITEM-1',status:'Pending Purchase',paymentStatus:'Pending'}]});expiry.cancelExpired(o,NOW);
 assert.equal(expiry.reopenForPaymentClaim({ledger:[{orderId:o.id}]},o,'123456',NOW+1000),false);
 assert.equal(expiry.reopenForPaymentClaim({},o,'123456',NOW+1000),true);
 assert.equal(o.status,'Pending Purchase');assert.equal(o.paymentStatus,'Pending');assert.equal(o.items[0].status,'Pending Purchase');assert.equal(o.items[0].paymentStatus,'Pending');assert.equal(o.cancelReason,undefined);assert.equal(o.history.length,2);assert.equal(o.history[1].action,'EXPIRED_CHECKOUT_PAYMENT_CLAIM');assert.equal(expiry.lateClaimable(o),false);
 const manual=make({status:'Cancelled',paymentStatus:'Expired',cancelReason:'ADMIN_CANCEL'});assert.equal(expiry.reopenForPaymentClaim({},manual,'123456'),false);
});

 test('methodless expired checkout can claim payment using the original transaction ID',()=>{const o=make({paymentMethodAuto:true,nativePaymentMethod:undefined});assert.equal(expiry.cancelExpired(o,NOW),true);assert.equal(expiry.lateClaimable(o),true);assert.equal(expiry.reopenForPaymentClaim({orders:[o]},o,'123456',NOW),true);});
