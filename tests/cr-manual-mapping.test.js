'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {mappingCandidates,planManualMapping}=require('../lib/cr-manual-mapping');
const {reconcileProfiles}=require('../lib/crunchyroll-profile-sync');
function fixture(){
 const now=Date.parse('2026-12-26T04:30:00Z'),email='fixture@example.test';
 const stock={id:'STK-0100',email,product:'Crunchyroll',profiles:[
  {id:'p0',profile:'Anchor',status:'Available',pin:'0000'},
  {id:'p1',profile:'Old A',status:'Running',assignedOrderItemId:'order-a',customerExpiry:'2099-01-01',pin:'0427'},
  {id:'p2',profile:'Old B',status:'Running',assignedOrderItemId:'order-b',customerExpiry:'2099-02-01',pin:'1234'}]};
 const live=[{name:'Anchor',route:'/profiles/manage/anchor',primary:true},{name:'New A',route:'/profiles/manage/a',primary:false},{name:'New B',route:'/profiles/manage/b',primary:false}];
 const scan=reconcileProfiles(stock,live,email,new Date(now-60000).toISOString());
 stock.profiles=scan.profiles;stock.crProfileSync={...scan.report,accountEmail:email};
 const draft={...mappingCandidates(stock,now),expires:now+60000,pairs:[{profileId:'p1',route:live[1].route},{profileId:'p2',route:live[2].route}]};
 return {now,email,stock,live,draft,data:{stocks:[stock]}};
}
test('manual mapping reuses approved repair with fresh live proof and preserves assignments and PINs',()=>{
 const x=fixture(),before=structuredClone(x.stock);
 const result=planManualMapping(x.data,x.stock,x.draft,x.live,x.email,x.now);
 assert.deepEqual(x.stock,before);
 assert.deepEqual(result.profiles.map(p=>p.profile),['Anchor','New A','New B']);
 assert.deepEqual(result.profiles.map(p=>p.pin),['0000','0427','1234']);
 assert.equal(result.profiles[1].assignedOrderItemId,'order-a');assert.equal(result.profiles[1].customerExpiry,'2099-01-01');
 assert.equal(result.profiles[1].history[0].source,'explicit-administrator-approval');
 assert.equal(result.report.unmapped.length,0);
});
test('stale scan, changed assignment, duplicate mapping, foreign account and changed live roster stop without writes',()=>{
 for(const mutate of [x=>x.draft.expires=x.now,x=>x.stock.profiles[1].assignedOrderItemId='different',x=>x.draft.pairs[1].route=x.live[1].route,x=>x.email='other@example.test',x=>x.live[1].name='changed',x=>x.data.crunchyrollProfileJobs={job:{stockId:x.stock.id,status:'queued'}}]){
  const x=fixture();mutate(x);const before=structuredClone(x.stock);
  assert.throws(()=>planManualMapping(x.data,x.stock,x.draft,x.live,x.email,x.now));
  assert.deepEqual(x.stock,before);
 }
});
