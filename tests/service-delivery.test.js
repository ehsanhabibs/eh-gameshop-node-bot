'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),s=require('../lib/service-delivery'),c=require('../lib/catalog-stock'),d=require('../lib/customer-delivery'),domain=require('../lib/domain');
test('duration display preserves custom labels and converts generated day labels',()=>{assert.equal(s.days('3 Months'),90);assert.equal(s.label(90),'3 Months');assert.equal(s.display({durationDays:90,package:'90 Days'}),'3 Months');assert.equal(s.display({durationDays:90,package:'Special offer'}),'Special offer');assert.equal(s.label(365),'1 Year');});
test('service product needs no stock but appears in reseller extra catalog',()=>{const p=c.parseNewProduct('Canva Pro | 120 | 90 | invite');assert.equal(p.package,'3 Months');assert.deepEqual(c.stockProducts([p]),[]);assert.deepEqual(c.extraProducts([p]),[p]);assert.equal(c.parseNewProduct('Canva Pro | 130 | 60',p).fulfillmentType,'invite');assert.throws(()=>s.target(p,'bad',1));assert.throws(()=>s.target(p,'a@example.com',2));});
test('paid invitation snapshots recipient and completes without credentials or stock',()=>{const p=c.parseNewProduct('Canva Pro | 120 | 90 | invite'),data={orders:[]};const target=s.target(p,'a@example.com',1);const o=s.attach(domain.createCustomerSubscriptionOrder(data,{customerId:'12345',product:p.name,priceEach:p.price,durationDays:p.durationDays,packageName:p.package}),p,target);assert.equal(o.status,'Pending Purchase');assert.equal(s.state(o),'blocked');assert.throws(()=>s.complete(o,'2026-12-08','1'));o.paymentStatus='Verified';s.paid(o);assert.equal(s.state(o),'ready');assert.match(d.error(o,o.items[0]),/service delivery/);s.complete(o,'2026-12-08','1');assert.equal(o.status,'Completed');assert.equal(o.items[0].customerExpiry,'2027-03-08');assert.equal(s.state(o),'notify');o.items[0].customerNotifiedAt='now';assert.equal(s.state(o),'done');});

test('reseller invite and activation are manual credit orders, not stock orders or verified cash payments',()=>{
 for(const type of ['invite','activation']){
 const p=c.parseNewProduct('Google AI Pro | 200 | 30 | '+type),data={resellers:{'12345':{active:true,creditAuthorized:true}},orders:[],ledger:[]};
 const target=s.target(p,'customer@example.com',1);const order=domain.createResellerCartOrder(data,{resellerId:'12345',lines:[{product:p.name,quantity:1,priceEach:175,packageName:p.package,durationDays:p.durationDays}]});
 s.attachReseller(order,p,target);
 assert.equal(order.deliveryMode,'Manual');assert.equal(order.status,'Manual Delivery');assert.equal(order.paymentStatus,'Due');assert.equal(order.items[0].serviceTarget,target);assert.equal(order.items[0].status,'Manual Delivery');assert.equal(data.ledger[0].debit,175);assert.equal(domain.dueForReseller(data,'12345'),0);
 assert.equal(s.state(order),'ready');assert.equal(s.state({...order,isTest:true}),'blocked');assert.equal(s.state({...order,sandbox:true}),'blocked');assert.equal(s.state({...order,paymentStatus:'Verified'}),'blocked');
 s.complete(order,'2026-12-08','1');assert.equal(order.status,'Completed');assert.equal(order.paymentStatus,'Due');assert.equal(domain.dueForReseller(data,'12345'),175);assert.equal(data.ledger.length,1);assert.throws(()=>s.complete(order,'2026-12-08','1'));
 assert.equal(s.state(order),'notify');
 }
 const uid=c.parseNewProduct('Generic Game | 50 | 30 | uid');assert.equal(s.resellerAllowed(uid),false);assert.deepEqual(c.extraProducts([uid]),[]);
 const archived=c.parseNewProduct('Gemini AI Pro | 200 | 30 | activation');assert.deepEqual(c.extraProducts([{...archived,active:false}]),[]);assert.deepEqual(c.stockProducts([archived]),[]);
});

test('stale one-month display labels follow explicit duration without changing custom names or stored duration',()=>{
 assert.equal(s.display({name:'Spotify',durationDays:90,package:'1 Month'}),'3 Months');
 assert.equal(s.display({name:'Gemini AI Pro',durationDays:90,package:'1 Month'}),'3 Months');
 assert.equal(s.display({name:'Spotify',durationDays:30,package:'1 Month'}),'1 Month');
 assert.equal(s.display({durationDays:90,package:'Premium special'}),'Premium special');
});
