'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),v=require('../lib/stock-view');
const today='2026-12-04';
const full=()=>Array.from({length:5},(_,i)=>({id:'P'+i,profile:'Name'+i,customerId:'1',customerExpiry:'2026-12-30'}));
const stock=(id,expiry,profiles=[])=>({id,product:'Crunchyroll',originalExpiry:expiry,status:'Available',profiles});
test('free capacity first then earliest expiry, full next, expired last',()=>{
 const rows=[stock('full','2026-12-05',full()),stock('later','2026-12-30'),stock('soon','2026-12-06',[{id:'P',profile:'Free'}]),stock('expired','2026-12-01')];
 assert.deepEqual(v.sortedAccounts(rows,'Crunchyroll',today).map(s=>s.id),['soon','later','full','expired']);
 assert.equal(v.capacity(rows[2],today).ready,1);
 assert.equal(v.capacity(rows[2],today).empty,4);
 assert.equal(rows[0].id,'full');
});
test('expired removal refuses live or reserved profiles and preserves historical sale',()=>{
 const s=stock('S','2026-12-31',full());s.product='Prime';const p=s.profiles[0];p.customerExpiry='2026-12-02';
 const item={id:'I',stockId:'S',stockProfileId:p.id,status:'Completed',customerExpiry:'2026-12-02'};const data={orders:[{price:50,items:[item]}],ledger:[{debit:50}]};
 p.reservedForItemId='job';assert.throws(()=>v.removeExpired(data,s,p,'admin',today),/reservation/);delete p.reservedForItemId;
 item.customerExpiry='2026-12-20';assert.throws(()=>v.removeExpired(data,s,p,'admin',today),/active/);item.customerExpiry='2026-12-02';
 const undo=v.removeExpired(data,s,p,'admin',today);assert.equal(p.active,false);assert.ok(item.profileReleasedAt);assert.equal(data.ledger[0].debit,50);assert.equal(data.orders[0].price,50);undo();assert.equal(item.profileReleasedAt,undefined);assert.equal(p.active,undefined);
 s.product='Crunchyroll';assert.throws(()=>v.removeExpired(data,s,p,'admin',today),/verified Crunchyroll/);
});

test('manual stock-only removal accepts reactivated expired profile, preserves old order and refuses newly assigned profile',()=>{
 const p={id:'P1',profile:'Old',active:true,status:'Available',history:[{type:'EXPIRED_PROFILE_RELEASED',customerExpiry:'2026-12-01'}]};
 const st=stock('STK-X','2026-12-31',[p]),item={stockId:st.id,stockProfileId:p.id,status:'Completed',customerExpiry:'2026-12-01',profileReleasedAt:'2026-12-02T00:00:00Z'},data={orders:[{items:[item]}]};
 assert.equal(v.manualRemovalError(data,st,p,today),'');
 const undo=v.removeManually(data,st,p,'admin',today);
 assert.equal(p.active,false);assert.equal(p.status,'Deleted');assert.equal(v.capacity(st,today).empty,5);assert.equal(data.orders[0].items[0],item);assert.equal(p.deletionMethod,'manual_verified_absent');
 undo();assert.equal(p.active,true);assert.equal(p.status,'Available');
 p.customerId='new';p.customerExpiry='2026-12-30';assert.notEqual(v.manualRemovalError(data,st,p,today),'');
 delete p.customerId;delete p.customerExpiry;p.reservedForItemId='crrep-job';assert.notEqual(v.manualRemovalError(data,st,p,today),'');
 delete p.reservedForItemId;delete item.profileReleasedAt;assert.notEqual(v.manualRemovalError(data,st,p,today),'');
});
test('manual removal preserves history for expired customer and rejects live or pending order',()=>{
 const p={id:'P1',profile:'Old',active:true,customerId:'customer',customerExpiry:'2026-12-01'},st=stock('STK-X','2026-12-31',[p]),item={stockId:st.id,stockProfileId:p.id,status:'Processing',customerExpiry:'2026-12-01'},data={orders:[{items:[item]}]};
 assert.notEqual(v.manualRemovalError(data,st,p,today),'');item.status='Completed';
 assert.equal(v.manualRemovalError(data,st,p,today),'');v.removeManually(data,st,p,'admin',today);assert.equal(p.active,false);assert.ok(item.profileReleasedAt);
});

test('automation hold is not a sale and remains unavailable until verified',()=>{
 const p={id:'P',profile:'Nova',status:'Available',reservedForItemId:'crrep-test'};
 const jobs={'crrep-test':{mode:'pin',status:'review'}};
 assert.deepEqual(v.profileDisplay(p,jobs),{sold:false,held:true,state:'PIN REVIEW',customer:'PIN REVIEW'});
 assert.equal(v.capacity(stock('S','2099-12-31',[p]),today).ready,0);
 jobs['crrep-test'].status='running';assert.equal(v.profileDisplay(p,jobs).state,'PIN UPDATING');
 assert.equal(v.profileDisplay({...p,reservedForItemId:null},jobs).state,'AVAILABLE');
 assert.equal(v.profileDisplay({...p,customerId:'1'},jobs).state,'SOLD');
 assert.equal(v.profileDisplay({...p,reservedForItemId:'order1'},jobs).state,'RESERVED');
});
