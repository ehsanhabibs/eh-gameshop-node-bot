'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),t=require('../lib/topup-catalog'),{tierPrice}=require('../reseller-system');
test('UID top-up packages require exact delivery amount and support custom categories without credentials',()=>{
 const data={settings:{freeFirePackages:[]}};
 assert.throws(()=>t.prepare(data,{name:'100 Diamonds',category:'Diamonds',price:80}),/quantity/);
 const p=t.prepare(data,{name:'100 Diamonds',category:'Diamonds',quantity:100,price:80,resellerPrice:70});
 data.settings.freeFirePackages.push(p);
 assert.equal(t.delivery(p),'100 Diamonds');assert.equal(t.rates(data)[0].price,70);assert.equal(t.prepare(data,{active:false},p.id).active,false);
 const m=t.prepare(data,{name:'Monthly Pass',category:'Passes',price:500});assert.equal(m.category,'Passes');
 assert.throws(()=>t.prepare(data,{name:p.name,category:p.category,quantity:100,price:80}),/already exists/);
});
test('reseller top-up snapshots price, UID and delivery quantity, creates a due without stock or credentials',()=>{
 const p={id:'ff-1',name:'100 Diamonds',category:'Diamonds',quantity:100,unit:'Diamonds',price:80,resellerPrice:70,active:true},data={settings:{freeFirePackages:[p]},orders:[],ledger:[],resellers:{'12345':{active:true,creditAuthorized:true,name:'Demo',specialPrices:{[t.key(p)]:65}}}};
 const args={id:'12345',packageId:p.id,uid:'123456789',quotedPrice:65,quotedPackage:t.fingerprint(p),tierPrice};
 assert.throws(()=>t.createReseller(data,{...args,quotedPrice:60}),/changed/);
 const o=t.createReseller(data,args);assert.equal(o.status,'Pending Purchase');assert.equal(o.paymentStatus,'Due');assert.equal(o.deliveryQuantity,100);assert.equal(o.uid,'123456789');assert.equal(o.items[0].stockId,undefined);assert.equal(data.ledger[0].debit,65);
 data.resellers['12345'].creditAuthorized=false;assert.throws(()=>t.createReseller(data,args),/disabled/);
});
