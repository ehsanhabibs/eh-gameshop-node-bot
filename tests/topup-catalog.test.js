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

test('active customer packages appear together in storefront regardless of legacy product rows',()=>{
 const data={products:[{name:'Free Fire Top-up',active:false}],settings:{freeFirePackages:[
 {id:'w',name:'Weekly Membership',price:155,active:true},
 {id:'m',name:'Monthly Membership',price:760,active:true},
 {id:'d',name:'100 Diamonds',category:'Diamonds',quantity:100,unit:'Diamonds',price:80,active:true},
 {id:'x',name:'Disabled',category:'Diamonds',price:10,active:false}]}};
 assert.deepEqual(t.groups(data).map(g=>[g.name,g.items.map(p=>p.id)]),[['Membership',['w','m']],['Diamonds',['d']]]);
 const p=t.storefrontProduct(data);assert.equal(p.packageCount,3);assert.equal(p.price,80);assert.equal(p.fulfillmentType,'uid_topup');
 data.settings.freeFirePackages.forEach(p=>p.active=false);assert.equal(t.storefrontProduct(data),null);
});

test('customer package groups expose exact live names and prices, not reseller or internal fields',()=>{
 const data={settings:{freeFirePackages:[{id:'w',name:'Weekly Membership',price:160,active:true,resellerPrice:120,internalNote:'private'},{id:'m',name:'Monthly Membership',price:770,active:true},{id:'d',name:'480',category:'Diamond',quantity:480,unit:'Diamond',price:320,active:true},{id:'off',name:'Off',price:1,active:false}]}};
 const groups=t.customerGroups(data);assert.equal(groups.flatMap(g=>g.items).length,3);assert.deepEqual(groups.map(g=>g.name),['Membership','Diamond']);assert.equal(groups[0].items[0].price,160);assert.equal(groups[0].items[0].resellerPrice,undefined);assert.equal(groups[0].items[0].internalNote,undefined);
});

test('delivery queue includes paid topups and notification retry only, excludes unpaid/closed/reseller/test',()=>{
 const base={orderType:'Free Fire Top-up',status:'Accepted',paymentStatus:'Verified',items:[{}]};
 const rows=[{...base,id:'ready'},{...base,id:'unpaid',paymentStatus:'Pending Verification'},{...base,id:'closed',status:'Cancelled'},{...base,id:'done',status:'Completed',purchaseStatus:'Completed',items:[{customerNotifiedAt:'now'}]},{...base,id:'retry',status:'Completed',purchaseStatus:'Completed'},{...base,id:'reseller',resellerId:'1'},{...base,id:'test',isTest:true}];
 assert.deepEqual(t.deliveryQueue({orders:rows}).map(o=>o.id),['ready','retry']);
 assert.equal(t.deliveryState(rows[3]),'completed');
});
