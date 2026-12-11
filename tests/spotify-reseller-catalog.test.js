'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {catalogue}=require('../lib/spotify-reseller-catalog');
const p={id:'spotify',name:'Spotify',price:0,active:true,fulfillmentType:'account',package:'1 Month',durationDays:30};
const today='2026-12-09';
const stocks=[{product:'Spotify',price:90,durationDays:30,status:'Available',originalExpiry:'2027-01-09'},{product:'Spotify',price:90,durationDays:30,status:'Fully Allocated',originalExpiry:'2027-01-09'}];
test('Spotify keeps explicit catalogue price, otherwise reuses configured default or consistent stock price',()=>{
 assert.equal(catalogue([{...p,price:120}],[p],{Spotify:100},stocks,today)[0].price,120);
 assert.equal(catalogue([p],[p],{Spotify:100},stocks,today)[0].price,100);
 assert.equal(catalogue([p],[p],{},stocks,today)[0].price,90);
 assert.equal(catalogue([p],[p],{},[...stocks,{...stocks[0],price:110}],today)[0].price,0);
 assert.equal(catalogue([p],[p],{},[],today)[0].price,0);
});
test('legacy Spotify stock is visible only without an explicit catalogue entry',()=>{
 assert.equal(catalogue([],[],{},stocks,today)[0].price,90);
 assert.deepEqual(catalogue([],[{...p,active:false}],{},stocks,today),[]);
 assert.deepEqual(catalogue([],[{...p,fulfillmentType:'invite'}],{},stocks,today),[]);
 assert.deepEqual(catalogue([],[],{},[{...stocks[0],originalExpiry:'2026-12-08'}],today),[]);
});
test('other products and configured manual services are not repriced',()=>{
 const rows=[{name:'Amazon Prime',price:0},{...p,fulfillmentType:'invite'}];
 assert.deepEqual(catalogue(rows,rows,{Spotify:100,'Amazon Prime':100},stocks,today),rows);
});

test('stock-derived Spotify plans use recorded durations and never guess missing metadata',()=>{
 const rows=catalogue([],[],{},[stocks[0],{...stocks[0],durationDays:90,price:210,originalExpiry:'2027-04-01'}],today);
 assert.deepEqual(rows.map(p=>[p.package,p.durationDays,p.price]),[['1 Month',30,90],['3 Months',90,210]]);
 assert.deepEqual(catalogue([],[],{},[{...stocks[0],durationDays:undefined}],today),[]);
});
