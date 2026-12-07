'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),sandbox=require('../lib/sandbox-reseller'),r=require('../lib/sandbox-restock-repair');
function fixture(mixed=false){
 const [oid,iid]=r.targets[0],i={id:iid,product:'Crunchyroll',customerId:sandbox.UID,status:'Completed',price:50,stockId:'s',stockProfileId:'p',telegramMessages:[{kind:'delivery',chatId:sandbox.UID,messageId:1}]};
 const other={id:'keep',product:'Prime',status:'Awaiting Stock',price:70};
 const o={id:oid,isTest:true,sandbox:true,resellerId:sandbox.UID,customerId:sandbox.UID,price:mixed?120:50,items:mixed?[i,other]:[i],history:[{action:'ITEM_DELIVERED',actor:'auto-restock',details:{itemId:iid},at:'2026-12-06T07:57:00.000Z'}]};
 const p={id:'p',profile:'Profile 1',active:true,customerId:sandbox.UID,testOrderId:oid,assignedOrderItemId:iid,status:'Running'};
 const l={orderId:oid,isTest:true,sandbox:true,resellerId:sandbox.UID,type:'SALE_DUE',debit:o.price,credit:0,balanceDelta:o.price};
 const data={orders:[o],stocks:[{id:'s',product:'Crunchyroll',originalExpiry:'2027-01-01',profiles:[p],status:'Partially Allocated'}],ledger:[l],settings:{}};
 return {data,o,i,p,l};
}
test('incident repair restores only verified sandbox Crunchyroll and is idempotent',async()=>{
 const x=fixture(),deleted=[];
 const deps={today:()=> '2026-12-06',save:async()=>{},removeMessage:async r=>deleted.push(r.messageId),syncOrder:async()=>{}};
 const result=await r.run(x.data,deps);
 assert.equal(result[0].status,'restored');assert.equal(x.p.status,'Available');assert.equal(x.data.orders.length,0);assert.equal(x.data.ledger.length,0);assert.deepEqual(deleted,[1]);assert.equal(await r.run(x.data,deps),undefined);
});
test('partial repair preserves other items and removes only corresponding test debit',()=>{
 const x=fixture(true),p=r.plan(x.data,x.o.id,x.i.id,'2026-12-06');
 const out=r.apply(x.data,p,'2026-12-06');
 assert.equal(x.p.status,'Available');assert.equal(x.o.items.length,1);assert.equal(x.o.items[0].product,'Prime');assert.equal(x.l.debit,70);assert.equal(x.o.price,70);
 out.rollback();assert.equal(x.o.items.length,2);assert.equal(x.l.debit,120);
});
test('Prime, real orders, and changed profile ownership cannot be restored',()=>{
 const x=fixture();x.i.product='Prime';assert.equal(r.plan(x.data,x.o.id,x.i.id,'2026-12-06').o,undefined);
 x.i.product='Crunchyroll';x.o.isTest=false;assert.equal(r.plan(x.data,x.o.id,x.i.id,'2026-12-06').o,undefined);
 x.o.isTest=true;x.p.customerId='11111';assert.equal(r.plan(x.data,x.o.id,x.i.id,'2026-12-06').o,undefined);
});

test('legacy incident recovery never touches nonmatching account or non-sandbox owner',()=>{
 const x=fixture();x.o.isTest=false;x.o.sandbox=false;x.l.isTest=false;x.l.sandbox=false;delete x.p.testOrderId;x.p.customerLinked=true;
 assert.equal(r.legacyPlan(x.data,x.o.id,x.i.id,'2026-12-07').reason,'reported profile ownership changed');
 x.o.resellerId='11111';assert.equal(r.legacyPlan(x.data,x.o.id,x.i.id,'2026-12-07').reason,'legacy sandbox ownership mismatch');
 assert.equal(r.legacyPlan(x.data,'unrelated','unrelated','2026-12-07').reason,'outside incident');
});
test('legacy partial rollback preserves other line and reinstates original debit',()=>{
 const x=fixture(true);x.o.isTest=false;x.o.sandbox=false;x.l.isTest=false;x.l.sandbox=false;x.p.customerLinked=true;
 const out=r.applyLegacy(x.data,{o:x.o,i:x.i,st:x.data.stocks[0],p:x.p,l:x.l,amount:50,total:120,whole:false},'2026-12-07');
 assert.equal(x.p.status,'Available');assert.equal(x.p.customerLinked,false);assert.equal(x.o.items.length,1);assert.equal(x.o.items[0].product,'Prime');assert.equal(x.l.debit,70);
 out.rollback();assert.equal(x.o.items.length,2);assert.equal(x.l.debit,120);assert.equal(x.data.stocks[0].profiles[0].customerLinked,true);
});
