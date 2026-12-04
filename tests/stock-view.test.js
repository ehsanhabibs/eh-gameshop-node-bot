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
