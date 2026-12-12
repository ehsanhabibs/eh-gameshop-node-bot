'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {cancelStaleCommands}=require('../lib/cr-deployment-fence');
test('deployment cancels unstarted commands and retains uncertain results and reservations',()=>{
 const jobs={a:{id:'a',stockId:'s',status:'queued',queuedAt:10},b:{id:'b',stockId:'s',status:'running',queuedAt:11},c:{id:'c',stockId:'s',status:'queued',queuedAt:12,timeline:[{code:'renaming:p'}]},d:{id:'d',stockId:'s',status:'done',queuedAt:13},e:{id:'e',stockId:'s',status:'queued',queuedAt:101},f:{id:'f',stockId:'s',status:'review',queuedAt:13,reviewCheck:{state:'queued',at:14}}};
 const stocks=[{id:'s',profiles:['a','b','c','d','e'].map(id=>({reservedForItemId:id}))}];
 const result=cancelStaleCommands({jobs,stocks,cutoff:100,mutationPossible:j=>j.timeline?.length});
 assert.deepEqual(result.changed.map(j=>j.id),['a','b','c','f']);
 assert.equal(jobs.a.status,'cancelled');assert.equal(jobs.b.status,'review');assert.equal(jobs.c.status,'review');assert.equal(jobs.d.status,'done');assert.equal(jobs.e.status,'queued');assert.equal(jobs.f.reviewCheck.state,'cancelled');
 assert.deepEqual(stocks[0].profiles.map(p=>p.reservedForItemId),[null,'b','c','d','e']);
 result.rollback();assert.equal(jobs.a.status,'queued');assert.equal(jobs.b.status,'running');assert.equal(stocks[0].profiles[0].reservedForItemId,'a');assert.equal(jobs.f.reviewCheck.state,'queued');
});
