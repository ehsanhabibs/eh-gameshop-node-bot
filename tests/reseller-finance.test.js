'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {chargedOrders,financialSummary,financialRows,reminderRecipients}=require('../lib/reseller-finance');
const now=new Date('2026-12-03T18:42:00Z');
const sample=()=>({resellers:{'1':{name:'One',active:true},'2':{name:'Two',active:true}},orders:[{id:'EH-1',resellerId:'1',price:70,createdAt:'2026-12-03T18:20:00Z',items:[{product:'Prime',price:70}],status:'Completed'},{id:'test',resellerId:'1',price:999,isTest:true}],youtubeRequests:[{id:'YT-1',resellerId:'1',price:50,unitPrice:50,createdAt:'2026-12-03T18:30:00Z',items:[{}]},{id:'YT-unpaid',resellerId:'1',price:500,items:[{}]}],ledger:[{type:'SALE_DUE',resellerId:'1',orderId:'EH-1',debit:70},{type:'SALE_DUE',resellerId:'1',orderId:'YT-1',debit:50},{type:'PARTIAL_SETTLEMENT',resellerId:'1',credit:20,createdAt:'2026-12-03T18:35:00Z'},{type:'SALE_DUE',resellerId:'1',debit:999,isTest:true}]});
test('Charged YouTube purchases included exactly once; due uses ledger payments; Dhaka midnight daily reset',()=>{
 const d=sample(),r=financialSummary(d,'1',now);
 assert.equal(chargedOrders(d,'1').length,2);assert.equal(r.today,'2026-12-04');assert.equal(r.daily.sales,120);assert.equal(r.monthly.sales,120);assert.equal(r.due,100);assert.equal(r.received,20);assert.equal(r.monthly.received,20);assert.equal(r.daily.received,20);assert.equal(financialSummary(d,'2',now).daily.sales,0);assert.equal(r.daily.products.find(p=>p.product==='YouTube Premium').amount,50);
 assert.equal(financialSummary(d,'1',new Date('2026-12-04T18:01:00Z')).daily.sales,0);
 assert.equal(financialRows(d,now)[0].id,'1');
});
test('Reminder recipients exclude inactive, zero due and pending payment',()=>{
 const d=sample();assert.deepEqual(reminderRecipients(d).map(x=>x.id),['1']);d.dueClearanceRequests=[{resellerId:'1',status:'Pending'}];assert.equal(reminderRecipients(d).length,0);d.dueClearanceRequests=[];d.resellers['1'].active=false;assert.equal(reminderRecipients(d).length,0);
});

test('Monthly purchases survive due settlement and daily reset',()=>{const d=sample();d.ledger.push({type:'FULL_SETTLEMENT',resellerId:'1',credit:100,createdAt:'2026-12-04T07:00:00Z'});const r=financialSummary(d,'1',new Date('2026-12-04T18:01:00Z'));assert.equal(r.daily.sales,0);assert.equal(r.monthly.sales,120);assert.equal(r.due,0);assert.equal(r.monthly.received,120);});

test('daily credit charges and receipts use ledger dates, not inferred per-order allocation',()=>{const d=sample();d.ledger[0].createdAt='2026-12-03T18:20:00Z';d.ledger[1].createdAt='2026-12-03T18:30:00Z';const r=financialSummary(d,'1',now);assert.equal(r.daily.newDue,120);assert.equal(r.daily.movement,100);assert.equal(r.daily.details.length,2);assert.ok(r.daily.details.every(o=>o.charged));assert.equal(r.due,100);});

test('cancelled and undelivered orders excluded from daily new due; partial delivery counted on delivery date',()=>{const d={resellers:{'1':{active:true}},orders:[{id:'A',resellerId:'1',status:'Cancelled',price:100},{id:'B',resellerId:'1',status:'Awaiting Stock',price:200,items:[{status:'Awaiting Stock',price:200}]},{id:'C',resellerId:'1',status:'Partial',price:300,items:[{status:'Completed',price:150,deliveredAt:'2026-12-04T09:00:00+06:00'},{status:'Pending',price:150}]}],ledger:[{type:'SALE_DUE',orderId:'A',resellerId:'1',debit:100,createdAt:'2026-12-04'},{type:'ORDER_CANCELLATION',orderId:'A',resellerId:'1',credit:100,createdAt:'2026-12-04'},{type:'SALE_DUE',orderId:'B',resellerId:'1',debit:200,createdAt:'2026-12-04'},{type:'SALE_DUE',orderId:'C',resellerId:'1',debit:300,createdAt:'2026-12-03'}]};assert.equal(financialSummary(d,'1','2026-12-04').daily.newDue,150);assert.equal(financialSummary(d,'1','2026-12-03').daily.newDue,0);assert.equal(financialSummary(d,'1','2026-12-04').due,500);});
