'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const pricing=require('../lib/stock-selling-price');
const fs=require('node:fs'),path=require('node:path');
const today='2026-12-14',now='2026-12-14T00:00:00.000Z';
const plan={id:'spotify90',name:'Spotify',durationDays:90,price:120,active:true,fulfillmentType:'account'};
const other={id:'spotify30',name:'Spotify',durationDays:30,price:70,active:true};
const stock={id:'STK-1',product:'Spotify',catalogProductId:'spotify90',durationDays:90,price:130,originalExpiry:'2027-04-01',status:'Available',lifecycleStatus:'Active',profiles:[{id:'P1',profile:'Account',active:true,status:'Available'}]};
test('Telegram selling price updates only the selected account package',()=>{
 const rows=[plan,other],updated=pricing.updatePlan(rows,plan,130,now);
 assert.equal(updated[0].price,130);assert.equal(updated[0].telegramStockPriceAt,now);
 assert.equal(updated[1],other);assert.equal(plan.price,120);
 assert.throws(()=>pricing.updatePlan(rows,plan,0));assert.throws(()=>pricing.updatePlan([{...plan,active:false}],plan,130));
});
test('existing Spotify stock price reconciles only explicitly linked, consistent available stock',()=>{
 const r=pricing.reconcileSpotify([plan,other],[stock],today,now);
 assert.equal(r.count,1);assert.equal(r.rows[0].price,130);assert.equal(r.rows[1].price,70);
 for(const candidates of [[{...stock,catalogProductId:undefined}],[{...stock,durationDays:30}],[{...stock,status:'Sold'}],[{...stock,originalExpiry:'2026-12-13'}],[stock,{...stock,id:'STK-2',price:150}]]){
  assert.equal(pricing.reconcileSpotify([plan],candidates,today,now).count,0);
 }
 assert.equal(pricing.reconcileSpotify(r.rows,[{...stock,price:140}],today,now).count,0);
});
test('Mini App removes product write controls but keeps account management and deletion',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../index.js'),'utf8');
 const portal=fs.readFileSync(path.join(__dirname,'../Public/portal.html'),'utf8');
 assert.doesNotMatch(portal,/function productStudio|tab\('Product Catalogue'/);
 assert.match(portal,/tab\('Stock Lifecycle',stockLifecycle\)/);
 assert.match(portal,/deleteStockAccount/);
 assert.match(source,/app\.post\('\/api\/admin\/products',catalogueWritesDisabled\)/);
 assert.match(source,/app\.patch\('\/api\/admin\/products\/:id',catalogueWritesDisabled\)/);
 assert.match(source,/app\.post\('\/api\/admin\/vpn-packages',catalogueWritesDisabled\)/);
 assert.match(source,/stockSellingPrice\.updatePlan\(data\.products,selectedPlan,price\)/);
});
