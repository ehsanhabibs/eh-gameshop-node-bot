'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const sms=require('../lib/sms-activity'),ui=require('../lib/transaction-payment-ui');
const now=Date.parse('2026-12-13T08:00:00Z'),tx='NTEST123';
const payload={from:'NAGAD',text:'Money Received.\nAmount: Tk 120.00\nSender: 01700000000\nTxnID: NTEST123\nBalance: Tk 900.00'};
const order={id:'EHG-1234',customerId:'123456',source:'customer_telegram',autoDetectPayment:true,product:'YouTube Premium',packageName:'1 Month',price:120,transactionId:tx,paymentMethod:null,paymentStatus:'Pending Verification'};
const event={id:'SMS-1',...payload,paymentMethod:'Nagad',transactionId:tx,amountMinor:12000,status:'Manual Review',waitingForSubmission:true,receivedAt:new Date(now-1000).toISOString()};
const data=()=>({orders:[{...order}],dueClearanceRequests:[],ledger:[],smsActivityEvents:[]});
test('native customer claim automatically detects method from fresh SMS arriving before or after claim and requires exact package price',()=>{
 const d=data();assert.equal(sms.classifySms(d,payload).action,'auto_verify');assert.equal(sms.receiptMatchesTarget(d.orders[0],event,'customer_order'),true);d.smsActivityEvents.push(event);assert.equal(sms.findDeferredCustomerReceipt(d,d.orders[0],{now}),event);
 assert.throws(()=>sms.assertUnusedPayment(d,d.orders[0],'customer_order'),/matching incoming SMS/);
 assert.doesNotThrow(()=>sms.assertUnusedPayment(d,d.orders[0],'customer_order',event.id));
 d.orders[0].price=121;assert.equal(sms.receiptMatchesTarget(d.orders[0],event,'customer_order'),false);assert.equal(sms.findDeferredCustomerReceipt(d,d.orders[0],{now}),null);
 assert.equal(sms.classifySms(d,payload).action,'manual_review');
});
test('transaction-only matching does not apply to legacy API orders and rejects ambiguous or consumed IDs',()=>{
 const d=data();d.orders[0].source='miniapp';assert.equal(sms.classifySms(d,payload).action,'manual_review');
 d.orders[0]={...order};d.dueClearanceRequests.push({id:'DCR-1',resellerId:'12345',source:'telegram',autoDetectPayment:true,status:'Pending',transactionId:tx});assert.equal(sms.classifySms(d,payload).action,'manual_review');
 d.dueClearanceRequests=[];d.ledger.push({transactionId:tx});assert.equal(sms.classifySms(d,payload).action,'duplicate_transaction');
});
test('pending receipt never claims payment received or shows verified success; confirmed receipt uses actual values',()=>{
 const pending=ui.customerReceipt(order);assert.match(pending,/Awaiting verification/);assert.doesNotMatch(pending,/AUTO VERIFIED|style="success"/);
 const verified=ui.customerReceipt({...order,paymentStatus:'Verified',paymentVerifiedBy:'SMS Activity',paymentMethod:'Nagad',status:'Awaiting Stock'});
 assert.match(verified,/AUTO VERIFIED/);assert.match(verified,/Nagad/);assert.match(verified,/৳120.00/);
 const due={id:'DCR-1',previousDue:300,transactionId:tx,amount:null,paymentMethod:null,status:'Pending'};
 assert.match(ui.dueReceipt(due,300,{verifying:true}),/Detecting/);assert.doesNotMatch(ui.dueReceipt(due,300,{verifying:true}),/AUTO VERIFIED|style="success"/);
 const confirmed=ui.dueReceipt({...due,status:'Confirmed',amount:125.5,paymentMethod:'Rocket',confirmedBy:'SMS Activity',remainingDue:174.5},500);
 assert.match(confirmed,/৳125.50/);assert.match(confirmed,/৳174.50/);assert.match(confirmed,/Rocket/);
 assert.equal(ui.normalizeTransaction('TrxID: abc12345'),'ABC12345');assert.equal(ui.normalizeTransaction('bad'),null);assert.equal(ui.looksLikeTransaction('EHG-1234'),false);
 assert.doesNotMatch(ui.paymentLoadingHtml(tx),/100%|AUTO VERIFIED|DELIVERED/);
});
