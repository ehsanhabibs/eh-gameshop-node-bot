'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {directoryRows,eligibleOrders,groupsFor,quoteAdjustment,applyAdjustment}=require('../lib/reseller-admin-tools');
const sample=()=>({resellers:{'1':{name:'Zed',createdAt:'2026-11-20'},'2':{name:'Alpha',createdAt:'2026-12-03'},'3':{name:'Beta',createdAt:'2026-11-01'}},orders:[{id:'O1',resellerId:'1',price:70,createdAt:'2026-12-02',status:'Completed',paymentStatus:'Due',items:[{id:'I1',product:'Prime',price:70,status:'Completed',paymentStatus:'Due'}]},{id:'O2',resellerId:'3',price:80,createdAt:'2026-12-04',status:'Completed',paymentStatus:'Due',items:[{id:'I2',product:'VPN',price:80}]}],ledger:[{id:'L1',resellerId:'1',orderId:'O1',type:'SALE_DUE',debit:70,credit:0},{id:'L2',resellerId:'3',orderId:'O2',type:'SALE_DUE',debit:80,credit:0}]});
test('Directory defaults to recent purchase or signup, supports newest and purchase only, excludes test and rejected orders',()=>{
 const d=sample();d.orders.push({resellerId:'2',createdAt:'2026-12-20',price:100,isTest:true},{resellerId:'1',createdAt:'2026-12-21',price:100,status:'Rejected'});
 const ids=m=>directoryRows(d,m).map(x=>x[0]);assert.deepEqual(ids(),['3','2','1']);assert.deepEqual(ids('newest'),['2','1','3']);assert.deepEqual(ids('purchase'),['3','1','2']);
});
test('Price reduction changes item and order, adds distinct credit audit, preserves original sale and can roll back',()=>{
 const d=sample(),o=d.orders[0],g=groupsFor(o)[0];assert.equal(eligibleOrders(d,'1').length,1);
 const q=quoteAdjustment(d,'1','O1',g,50);assert.equal(q.reduction,20);assert.equal(q.dueAfter,50);
 const a=applyAdjustment(d,q,'admin');assert.equal(o.price,50);assert.equal(o.items[0].price,50);assert.equal(o.originalPrice,70);assert.equal(d.ledger[0].debit,70);assert.equal(a.entry.type,'PRICE_ADJUSTMENT');assert.equal(a.entry.credit,20);assert.throws(()=>applyAdjustment(d,q,'admin'));a.rollback();assert.equal(o.price,70);assert.equal(o.items[0].price,70);assert.equal(d.ledger.length,2);
});
test('Rejects paid, test, pending-payment, stale and over-credit adjustments',()=>{
 for(const change of [d=>d.orders[0].paymentStatus='Paid',d=>d.orders[0].isTest=true,d=>d.dueClearanceRequests=[{resellerId:'1',status:'Pending'}],d=>d.ledger.push({resellerId:'1',credit:65})]){
 const d=sample(),g=groupsFor(d.orders[0])[0];change(d);assert.throws(()=>quoteAdjustment(d,'1','O1',g,50));}
 const d=sample(),g=groupsFor(d.orders[0])[0];assert.throws(()=>quoteAdjustment(d,'1','O1',g,80));
});
test('YouTube requests are sorted and whole request unit-price adjustments preserve request items',()=>{
 const d=sample();d.youtubeRequests=[{id:'YT-1',type:'family',resellerId:'2',price:140,unitPrice:70,createdAt:'2026-12-05',items:[{id:'Y1',status:'Pending Review'},{id:'Y2',status:'Completed'}]}];d.ledger.push({resellerId:'2',orderId:'YT-1',type:'SALE_DUE',debit:140});
 const o=d.youtubeRequests[0],g=groupsFor(o)[0],q=quoteAdjustment(d,'2',o.id,g,50);assert.equal(q.reduction,40);applyAdjustment(d,q,'admin');assert.equal(o.price,100);assert.equal(o.unitPrice,50);assert.equal(o.items[1].status,'Completed');assert.equal(directoryRows(d)[0][0],'2');
});

const adminDue=require('../lib/admin-due-management'),domain=require('../lib/domain');
test('Revoked reseller can settle existing due without restoring access',()=>{const d=sample();Object.assign(d.resellers['1'],{active:false,creditAuthorized:false,removedAt:'2026-12-20'});const q=adminDue.quote(d,'1','clear',0,'Payment already received','TXABC123');const row=adminDue.apply(d,q,'admin');assert.equal(row.credit,70);assert.equal(domain.dueForReseller(d,'1'),0);assert.equal(d.resellers['1'].active,false);assert.ok(d.resellers['1'].removedAt);assert.throws(()=>adminDue.apply(d,q,'admin'));});
test('Advance correction appends an audit debit, never a payment or due',()=>{const d=sample();d.ledger.push({id:'P1',resellerId:'1',type:'FULL_SETTLEMENT',credit:170});const q=adminDue.quote(d,'1','advance_reduce',40,'Balance correction');const row=adminDue.apply(d,q,'admin');assert.equal(row.type,'ADVANCE_ADJUSTMENT');assert.equal(row.debit,40);assert.equal(domain.resellerBalance(d,'1').advance,60);assert.equal(d.ledger.find(r=>r.id==='P1').credit,170);assert.throws(()=>adminDue.apply(d,q,'admin'));const clear=adminDue.quote(d,'1','advance_clear',0,'Balance correction');adminDue.apply(d,clear,'admin');assert.equal(domain.dueForReseller(d,'1'),0);assert.throws(()=>adminDue.quote(d,'1','advance_clear',0,'Balance correction'));});
test('Advance correction rejects pending receipts, amounts exceeding credit, and unfulfilled charges',()=>{const d=sample();d.ledger.push({resellerId:'1',type:'FULL_SETTLEMENT',credit:170});assert.throws(()=>adminDue.quote(d,'1','advance_reduce',101,'Balance correction'));assert.throws(()=>adminDue.quote(d,'1','advance_clear',0,'Payment already received'));d.dueClearanceRequests=[{resellerId:'1',status:'Pending'}];assert.throws(()=>adminDue.quote(d,'1','advance_clear',0,'Balance correction'));d.dueClearanceRequests=[];d.orders[0].status='Processing';d.orders[0].items[0].status='Processing';assert.throws(()=>adminDue.quote(d,'1','advance_clear',0,'Balance correction'));});
