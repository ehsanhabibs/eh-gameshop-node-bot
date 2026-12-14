'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {recoverOnStartup,requiresRestartReview}=require('../lib/youtube-individual-recovery');
const {individualQueue}=require('../lib/youtube-individual-queue');
function fixture(){return {youtubeRequests:[{id:'YT1001',type:'individual',status:'In Progress',createdAt:'2026-12-09T12:00:00Z',items:[{id:'YTI-1',status:'Processing',updatedAt:'2026-12-09T12:01:00Z'}]},{id:'YT1002',type:'family',items:[{status:'Processing'}]},{id:'YT1003',type:'individual',status:'Pending Review',items:[{status:'Pending Review'}]}],ledger:[{type:'SALE_DUE',debit:75,credit:0}]};}
test('restart flags uncertain processing once, preserves ledger and status',async()=>{
 const data=fixture();const before=structuredClone(data.ledger);let saves=0, notices=0;
 const args={data,save:async opts=>{assert.equal(opts.strict,true);saves++;},notifyAdmins:async ids=>{assert.deepEqual(ids,['YT1001']);notices++;}};
 assert.deepEqual(await recoverOnStartup(args),['YT1001']);
 assert.deepEqual(await recoverOnStartup(args),[]);
 assert.equal(saves,1);assert.equal(notices,1);
 const p=data.youtubeRequests[0];assert.equal(p.items[0].status,'Processing');
 assert.equal(requiresRestartReview(p.items[0],p),true);
 assert.equal(individualQueue([p],Date.parse('2026-12-09T12:02:00Z'))[0].needsReview,true);
 assert.deepEqual(data.ledger,before);
});
test('restart persistence failure rolls back marker and does not notify',async()=>{
 const data=fixture(),before=structuredClone(data);
 await assert.rejects(recoverOnStartup({data,save:async()=>{throw Error('offline');},notifyAdmins:async()=>assert.fail('notification before save')}),/offline/);
 assert.deepEqual(data,before);
});
