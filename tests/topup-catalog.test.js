'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),t=require('../lib/topup-catalog'),domain=require('../lib/domain');
test('customer top-up packages require delivery quantity and support custom categories',()=>{
 const data={settings:{freeFirePackages:[]}};
 assert.throws(()=>t.prepare(data,{name:'100 Diamonds',category:'Diamonds',price:80}),/quantity/);
 const p=t.prepare(data,{name:'100 Diamonds',category:'Diamonds',quantity:100,price:80,resellerPrice:70});
 data.settings.freeFirePackages.push(p);
 assert.equal(t.delivery(p),'100 Diamonds');assert.equal(p.price,80);assert.equal(p.resellerPrice,undefined);assert.equal(t.prepare(data,{active:false},p.id).active,false);
 const m=t.prepare(data,{name:'Monthly Pass',category:'Passes',price:500});assert.equal(m.category,'Passes');
 assert.throws(()=>t.prepare(data,{name:p.name,category:p.category,quantity:100,price:80}),/already exists/);
});
test('customer top-up snapshots UID and delivery; all reseller creation paths reject without a due',()=>{
 const p={id:'ff-1',name:'100 Diamonds',category:'Diamonds',quantity:100,unit:'Diamonds',price:80,active:true},data={settings:{freeFirePackages:[p]},orders:[],ledger:[],resellers:{'12345':{active:true,creditAuthorized:true,name:'Demo'}}};
 const o=t.snapshot(domain.createFreeFireOrder(data,{customerId:'67890',uid:'123456789',packageId:p.id,packageName:p.name,price:p.price}),p);
 assert.equal(o.status,'Pending Purchase');assert.equal(o.paymentStatus,'Pending');assert.equal(o.deliveryQuantity,100);assert.equal(o.uid,'123456789');
 assert.throws(()=>domain.createResellerBuyOrder(data,{resellerId:'12345',product:'Free Fire',quantity:1,priceEach:65}),/only to customers/);
 assert.throws(()=>domain.createResellerCartOrder(data,{resellerId:'12345',lines:[{product:'FreeFire Top-up',quantity:1,priceEach:65}]}),/only to customers/);
 assert.equal(data.orders.length,1);assert.equal(data.ledger.length,0);assert.equal(t.createReseller,undefined);
});
