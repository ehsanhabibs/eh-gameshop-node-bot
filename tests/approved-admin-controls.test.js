'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const domain=require('../lib/domain'),controls=require('../lib/admin-order-controls'),credit=require('../lib/customer-payment-credit'),catalog=require('../lib/catalog-stock'),store=require('../lib/reseller-store-ui'),direct=require('../lib/direct-delivery'),delivery=require('../lib/customer-delivery'),stockView=require('../lib/stock-view'),restock=require('../lib/restock-fulfillment');
test('Featured extra packages group once per brand, skip disabled and dedicated products, and retain store navigation',()=>{
 const rows=[{id:'D1',name:'Deezer',price:100,storePlacement:'featured'},{id:'D2',name:'Deezer',price:200,storePlacement:'featured'},{id:'A',name:'Apple TV+',price:150,storePlacement:'featured'},{id:'H',name:'HBO Max',price:120,active:false,storePlacement:'featured'},{id:'S',name:'Spotify',price:120,storePlacement:'featured'}];
 const groups=catalog.featuredGroups(rows);assert.equal(groups.length,2);assert.equal(groups.find(g=>g.name==='Deezer').packages.length,2);
 for(const preset of store.STORE_PRESETS){const entries=groups.map(g=>[g.name,'rs:featured:'+g.ref+':0']),html=store.liveStoreHtml(preset,{featuredEntries:entries});assert.ok(entries.every(([,ref])=>html.includes(ref)));assert.ok(html.indexOf(entries[0][1])<html.indexOf('rs:extra:0'));assert.match(html,/data="rs:cat:0"/);}
});
test('Paused stock never allocates new credentials, while existing assignment and lifecycle remain unchanged',()=>{
 const stock={id:'S',product:'Amazon Prime',originalExpiry:'2099-12-31',status:'Available',deliveryPaused:true,profiles:[{id:'P',profile:'Profile 1'}]},o={id:'O',customerId:'123456',paymentStatus:'Verified',status:'Awaiting Stock'},i={id:'I',product:'Amazon Prime',status:'Awaiting Stock',durationDays:30};
 assert.equal(domain.stockPlanMatches(stock,i,'2026-12-31'),false);assert.match(delivery.stockError(o,i,stock,stock.profiles[0],'2026-12-31'),/paused/);assert.equal(stockView.capacity(stock,'2026-12-31').ready,0);assert.equal(stock.status,'Available');
 assert.equal(direct.eligible({...stock,vpnUnit:true,product:'VPN'},{product:'VPN',durationDays:30},'2026-12-31'),false);
 stock.deliveryPaused=false;assert.equal(domain.stockPlanMatches(stock,i,'2026-12-31'),true);assert.equal(stockView.capacity(stock,'2026-12-31').ready,1);
});
test('Order hold preserves payment and blocks stock delivery; resume restores eligibility',()=>{
 const d={orders:[],stocks:[],ledger:[],resellers:{}},o=domain.createCustomerSubscriptionOrder(d,{customerId:'123456789',product:'Prime',priceEach:50});Object.assign(o,{paymentStatus:'Verified',paymentVerifiedAt:'2026-12-31T00:00:00Z',paymentVerifiedBy:'Admin',transactionId:'TESTABC123'});
 controls.hold(d,o,'admin',true);assert.equal(o.status,'Awaiting Stock');assert.equal(o.paymentStatus,'Verified');assert.match(delivery.error(o,o.items[0]),/on hold/);assert.equal(restock.eligible(d,o,o.items[0]),false);controls.hold(d,o,'admin',false);assert.equal(o.adminHold,undefined);assert.equal(delivery.error(o,o.items[0]),'');
 const p=controls.plan(d,o,'2026-12-31');assert.equal(p.kind,'credit');controls.apply(d,o,p,'admin','2026-12-31');assert.equal(o.status,'Cancelled');assert.equal(credit.available(d,o.customerId),50);assert.throws(()=>controls.apply(d,o,p,'admin','2026-12-31'));
});
test('No cancellation of unverified submitted payment or uncertain delivery; unpaid clean order can cancel',()=>{
 const d={orders:[],stocks:[],ledger:[]},o=domain.createCustomerSubscriptionOrder(d,{customerId:'123456789',product:'Prime',priceEach:50});o.transactionId='TESTABC123';assert.throws(()=>controls.plan(d,o,'2026-12-31'));delete o.transactionId;o.items[0].deliveryAttempt={};assert.throws(()=>controls.hold(d,o,'admin',true));assert.throws(()=>controls.plan(d,o,'2026-12-31'));delete o.items[0].deliveryAttempt;const p=controls.plan(d,o,'2026-12-31');controls.apply(d,o,p,'admin','2026-12-31');assert.equal(o.status,'Cancelled');assert.equal(credit.available(d,o.customerId),0);
});
