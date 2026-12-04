'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),r=require('../lib/product-requests');
test('requests dedupe, do not charge, and require actual available matching stock',()=>{
 const data={resellers:{'12345':{active:true}},orders:[],ledger:[],stocks:[]};
 const a=r.create(data,'12345','Express VPN');assert.equal(a.created,true);assert.equal(r.create(data,'12345','ExpressVPN').created,false);
 assert.equal(data.orders.length,0);assert.equal(data.ledger.length,0);
 const catalog=[{name:'VPN · ExpressVPN · 7 Days',brand:'ExpressVPN',price:120,durationDays:7}];
 assert.equal(r.match(data,a.request,catalog,'2026-12-04',()=>true),undefined);
 data.stocks.push({id:'STK-1',product:catalog[0].name,vpnUnit:true,status:'Available',originalExpiry:'2026-12-12'});
 assert.equal(r.match(data,a.request,catalog,'2026-12-04',()=>true),catalog[0]);
 data.stocks[0].status='Sold';assert.equal(r.match(data,a.request,catalog,'2026-12-04',()=>true),undefined);
});
