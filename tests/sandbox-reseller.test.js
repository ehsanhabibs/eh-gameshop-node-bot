'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),s=require('../lib/sandbox-reseller'),d=require('../lib/domain');
function fixture(){return {resellers:{[s.UID]:{active:true,creditAuthorized:true},'11111':{active:true,creditAuthorized:true}},orders:[],ledger:[],stocks:[{id:'STK-1',product:'Prime',originalExpiry:'2099-01-01',status:'Available',profiles:[{id:'P1',profile:'1',status:'Available',active:true},{id:'P2',profile:'2',status:'Running',active:true,customerId:'11111',assignedOrderItemId:'OTHER'}]}]};}
test('sandbox due isolated and restore releases only its allocation',()=>{
 const data=fixture(),o=d.createResellerCartOrder(data,{resellerId:s.UID,lines:[{product:'Prime',quantity:1,priceEach:50}]});
 assert.ok(o.isTest&&o.sandbox);assert.equal(d.dueForReseller(data,s.UID),0);assert.equal(s.due(data,s.UID),50);
 const p=data.stocks[0].profiles[0];Object.assign(p,{customerId:s.UID,testOrderId:o.id,assignedOrderItemId:o.items[0].id});Object.assign(o.items[0],{stockId:'STK-1',stockProfileId:'P1',status:'Completed'});
 assert.equal(s.preview(data,s.UID).orders[0].isTest,false);
 const out=s.restore(data,o.id,s.UID,'2026-12-04',d.slotLimit);
 assert.equal(p.customerId,null);assert.equal(data.stocks[0].profiles[1].customerId,'11111');assert.equal(s.due(data,s.UID),0);assert.equal(data.orders.length,0);
 out.rollback();assert.equal(data.orders.length,1);assert.equal(s.due(data,s.UID),50);
});
test('real orders and reassigned profiles cannot be restored',()=>{
 const data=fixture(),o=d.createResellerCartOrder(data,{resellerId:'11111',lines:[{product:'Prime',quantity:1,priceEach:70}]});
 assert.equal(o.isTest,undefined);assert.equal(d.dueForReseller(data,'11111'),70);assert.throws(()=>s.restorable(data,o.id));
 const t=d.createResellerCartOrder(data,{resellerId:s.UID,lines:[{product:'Prime',quantity:1,priceEach:50}]});Object.assign(t.items[0],{stockId:'STK-1',stockProfileId:'P2',status:'Completed'});assert.throws(()=>s.restorable(data,t.id));
});

test('manual sandbox links clear test records without creating stock, rollback preserves unrelated orders',()=>{const data=fixture(),o=d.createResellerCartOrder(data,{resellerId:s.UID,lines:[{product:'Netflix',quantity:1,priceEach:150}]});Object.assign(o.items[0],{status:'Completed',directDelivery:{type:'link',link:'https://example.com/test'}});const count=data.stocks.length,out=s.restore(data,o.id,s.UID,'2026-12-04',d.slotLimit);assert.equal(data.stocks.length,count);assert.equal(s.due(data,s.UID),0);const other=d.createResellerCartOrder(data,{resellerId:'11111',lines:[{product:'Prime',quantity:1,priceEach:70}]});out.rollback();assert.ok(data.orders.some(x=>x.id===other.id));assert.equal(d.dueForReseller(data,'11111'),70);assert.equal(s.due(data,s.UID),150);});
