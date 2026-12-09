'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { individualQueue, ownerRequests, STALE_MS } = require('../lib/youtube-individual-queue');
const now = Date.parse('2026-12-09T12:00:00Z');
const at = n => new Date(now+n).toISOString();
const req = (id, status, time, owner='1', type='individual') => ({id,type,customerId:owner,createdAt:at(time),items:[{id:id+'-1',status,createdAt:at(time)}]});
test('FIFO positions exclude active, held, terminal and family requests', () => {
  const q=individualQueue([req('B','Accepted',-1000),req('A','Pending Review',-2000),req('H','Hold',-3000),req('P','Processing',-4000),req('C','Completed',-5000),req('F','Accepted',-6000,'1','family')],now);
  assert.deepEqual(q.map(r=>[r.requestId,r.queuePosition]),[['P',null],['H',null],['A',1],['B',2]]);
});
test('stale processing is flagged but never changed or refunded automatically',()=>{
  const old=req('OLD','Processing',-STALE_MS);
  const fresh=req('NEW','Processing',-STALE_MS+1);
  assert.deepEqual(individualQueue([fresh,old],now).map(r=>r.needsReview),[true,false]);
  assert.equal(old.items[0].status,'Processing');
});
test('owner requests restrict reseller-owned requests and omit family',()=>{
  const r={...req('R','Pending Review',0,'1'),resellerId:'2'};
  const rows=[r,req('A','Completed',0,'1'),req('F','Accepted',0,'1','family')];
  assert.deepEqual(ownerRequests(rows,'1').map(x=>x.id),['A']);
  assert.deepEqual(ownerRequests(rows,'2').map(x=>x.id),['R']);
  assert.deepEqual(ownerRequests(rows,''),[]);
});
test('queue does not expose email or secrets',()=>{
  const r=req('A','Pending Review',0);
  r.items[0].email='private@example.com';r.items[0].password='secret';
  const [row]=individualQueue([r],now);
  assert.equal(row.email,undefined);assert.equal(row.password,undefined);
});
