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

test('funding uses existing quoted reseller rate and exactly one sale-due entry',()=>{
  const {fundingStatus}=require('../lib/youtube-individual-queue');
  const order={...req('R','Pending Review',0),resellerId:'1',source:'reseller_telegram',unitPrice:75,price:75};
  const data={resellers:{'1':{active:true,creditAuthorized:true}},ledger:[{orderId:'R',resellerId:'1',type:'SALE_DUE',debit:75,credit:0}]};
  assert.equal(fundingStatus(data,order),'CREDIT_DUE_RECORDED');
  assert.equal(individualQueue([order],now,data)[0].queuePosition,1);
  assert.equal(fundingStatus(data,{...order,price:180}),'RATE_REVIEW');
  data.ledger.push({...data.ledger[0]});
  assert.equal(fundingStatus(data,order),'LEDGER_REVIEW');
  assert.equal(individualQueue([order],now,data)[0].queuePosition,null);
  assert.equal(fundingStatus(data,{...req('C','Pending Review',0),paymentStatus:'Verified'}),'PAYMENT_LINK_REQUIRED');
  data.resellers['1'].creditAuthorized=false;
  assert.equal(fundingStatus(data,order),'CREDIT_NOT_AUTHORIZED');
});

test('customer checkout enters queue only after canonical payment verification',()=>{
  const {allIndividualRequests}=require('../lib/youtube-individual-queue');
  const order={id:'EHG-TEST',orderType:'Subscription',product:'YouTube Premium Individual',packageName:'1 Month',fulfillmentType:'activation',customerId:'42',serviceTarget:'customer@example.com',price:160,status:'Pending Purchase',paymentStatus:'Pending',createdAt:at(0),items:[{id:'EHG-TEST-01',price:160,customerId:'42',serviceTarget:'customer@example.com'}]};
  const data={orders:[order],youtubeRequests:[],ledger:[]};
  let rows=individualQueue(allIndividualRequests(data),now,data);
  assert.equal(rows[0].funding,'PAYMENT_PENDING');
  assert.equal(rows[0].queuePosition,null);
  order.paymentStatus='Verified';order.status='Manual Delivery';
  rows=individualQueue(allIndividualRequests(data),now,data);
  assert.equal(rows[0].funding,'CUSTOMER_PAYMENT_VERIFIED');
  assert.equal(rows[0].queuePosition,1);
  assert.equal(ownerRequests(allIndividualRequests(data),'other').length,0);
  assert.equal(ownerRequests(allIndividualRequests(data),'42').length,1);
  order.product='YouTube Premium';
  assert.equal(allIndividualRequests(data).length,0);
  order.product='YouTube Premium Individual';order.sandbox=true;
  assert.equal(allIndividualRequests(data).length,0);
});
