'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {mount,detail,reduceHistory,diagnostics}=require('../lib/sms-autoverify-admin');

const received=Date.parse('2026-12-18T04:06:00Z');
const ingested='2026-12-18T04:07:00.000Z';
const rocket={
  id:'SMS-1766000000000-abc123',receiptId:'a'.repeat(64),paymentMethod:'Rocket',from:'16216',
  text:'Tk2,150.00 received from A/C:123*** Fee:Tk0.00, Your A/C Balance: Tk2,150.00 TxnId:8675309 Date:18-DEC-2026 10:05:00 AM.',
  sentStamp:received-60000,receivedStamp:received,receivedAt:ingested,transactionId:'8675309',
  status:'Auto Verified',amountMinor:215000,linkedType:'customer_order',linkedId:'TEST-ORDER'
};

test('verified receipt detail projects the linked order and real clocks',()=>{
  const data={customers:{'1000':{name:'Test Customer',phone:'PRIVATE_PHONE'}},orders:[{
    id:rocket.linkedId,customerId:'1000',paymentVerificationEventId:rocket.id,status:'Completed',
    paymentVerifiedAt:'2026-12-18T04:07:03.000Z',paymentSubmittedAt:'2026-12-18T04:04:00.000Z',
    items:[{name:'Test subscription',status:'Delivered',deliveredAt:'2026-12-18T04:08:01.000Z',password:'PRIVATE_PASSWORD'}]
  }]};
  const out=detail(data,rocket,'');
  assert.deepEqual(out.account,{id:'1000',kind:'Customer',name:'Test Customer'});
  assert.deepEqual(out.order.products,[{name:'Test subscription',status:'Delivered',deliveredAt:'2026-12-18T04:08:01.000Z'}]);
  assert.equal(out.paymentDateText,'18-DEC-2026 10:05:00 AM');
  assert.equal(out.receivedAt,'2026-12-18T04:06:00.000Z');
  assert.equal(out.verificationDelayMs,3000);
  assert.deepEqual(out.timeline.map(x=>x.label),['Reference submitted','SMS received','Server received','Server verified','Delivered · Test subscription']);
  assert.doesNotMatch(JSON.stringify(out),/PRIVATE_|A\/C|Balance/);
  assert.equal(detail(data,{...rocket,status:'Manual Review'},'').account,undefined);
  assert.equal(detail(data,{...rocket,id:'SMS-1766000000000-abc124'},'').account,undefined);
});

test('legacy receipt leaves phone clocks and restricted source text unavailable',()=>{
  const out=detail({},{
    ...rocket,receiptId:null,from:'unknown-person',text:'OTP 000123 private PIN SMS'
  },'');
  assert.equal(out.paymentDateText,null);
  assert.equal(out.smsSentAt,null);
  assert.equal(out.receivedAt,null);
  assert.equal(out.sender,null);
  assert.equal(out.verificationDelayMs,null);
  assert.doesNotMatch(JSON.stringify(out),/OTP|000123|PIN/);
});

test('reseller detail reads confirmed request amounts and the current effective ledger due',()=>{
  const event={...rocket,linkedType:'reseller_due',linkedId:'DCR-01'};
  const data={
    resellers:{'1001':{name:'Test Reseller'}},dueClearanceRequests:[{
      id:'DCR-01',status:'Confirmed',resellerId:'1001',transactionId:rocket.transactionId,
      previousDue:2500,amount:2150,remainingDue:350,confirmedAt:ingested
    }],
    ledger:[
      {resellerId:'1001',type:'SALE_DUE',debit:2500,credit:0,createdAt:'2026-12-17T03:00:00Z'},
      {resellerId:'1001',type:'PARTIAL_SETTLEMENT',debit:0,credit:2150,createdAt:ingested},
      {resellerId:'1001',type:'PARTIAL_SETTLEMENT',debit:0,credit:100,createdAt:'2026-12-18T07:30:00Z'},
      {resellerId:'1001',type:'FULL_SETTLEMENT',debit:0,credit:250,createdAt:'2026-12-18T11:00:00Z',isTest:true}
    ]
  };
  assert.equal(detail(data,event,'').account.name,'Test Reseller');
  assert.deepEqual(detail(data,event,'').settlement,{
    id:'DCR-01',previousDue:2500,paid:2150,dueAfterPayment:350,currentDue:250,
    lastPayment:{amount:100,at:'2026-12-18T07:30:00.000Z'}
  });
  assert.equal(detail(data,{...event,transactionId:'OTHERREF'},'').settlement,undefined);
});

test('protected diagnostics reports stale heartbeats and only allowlisted health fields',()=>{
  const now=Date.parse(ingested);
  const report=diagnostics({
    lastSeen:now-46*60000,lastScan:now-48*60000,pending:2,pendingSince:now-50*60000,state:'send_failed',
    smsPermission:true,backgroundRestricted:true,batteryOptimized:false,formatMask:4,build:6,
    deviceId:'PRIVATE_IDENTIFIER',command:{id:'PRIVATE_COMMAND'},alert:{data:'PRIVATE_ALERT'}
  },now);
  assert.equal(report.connectivity,'stale');
  assert.equal(report.lastScanAt,new Date(now-48*60000).toISOString());
  assert.equal(report.pendingSinceAt,new Date(now-50*60000).toISOString());
  assert.equal(report.smsPermission,true);
  assert.equal(report.formatMask,4);
  assert.equal(report.batteryOptimized,false);
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE/);
  const legacy=diagnostics({lastSeen:now-45000,state:'ok',pending:0},now);
  assert.equal(legacy.connectivity,'recent');
  assert.equal(legacy.backgroundRestricted,null);
  assert.equal(legacy.pendingSinceAt,null);
  assert.equal(diagnostics(null,now).connectivity,'unreported');
});

test('archive history removes duplicate event IDs and excludes duplicate settlements from totals',()=>{
  const verdict=reduceHistory([
    rocket,{...rocket},{...rocket,id:'SMS-1766000000010-abc123',status:'Duplicate'},
    {...rocket,id:'SMS-1766000000011-abc123',paymentMethod:'Nagad',status:'Manual Review',amountMinor:500},
    {...rocket,id:'SMS-1766000000012-abc123',isTest:true}
  ],{now:Date.parse(ingested)+15000,days:1,provider:'Rocket',status:'verified'});
  assert.equal(verdict.items.length,1);
  assert.deepEqual(verdict.totals.slice(1),[
    {provider:'Nagad',receivedCount:1,receivedMinor:500,verifiedCount:0,verifiedMinor:0},
    {provider:'Rocket',receivedCount:1,receivedMinor:215000,verifiedCount:1,verifiedMinor:215000}
  ]);
});

test('read-only admin routes reject shared webhook credentials, expired and revoked sessions',async t=>{
  const app=express(),commands={},admins=new Set(['1000']);
  let session=null,reads=0,reply='',outage=false;
  const store={
    async replaceOne(query,record){session=record;},
    async findOne(query){
      if(outage)throw Error('private diagnostic');
      return session?.tokenHash===query.tokenHash&&session.expiresAt>query.expiresAt.$gt?session:null;
    },
    async deleteOne(){session=null;}
  };
  mount({
    app,bot:{command:(name,action)=>{commands[name]=action;}},adminIds:admins,getSessions:()=>store,
    getSnapshot:async()=>{reads++;return {smsActivityEvents:[rocket],smsBridge:{state:'ok',pending:0,lastSeen:ingested}};},
    getArchive:()=>({findOne:async()=>rocket,find:(filter,options)=>{
      assert.equal(typeof filter.receivedAt.$gte,'string');
      assert.equal(options.projection.text,undefined);
      return {sort:()=>({limit:()=>({toArray:async()=>[]})})};
    }}),getSender:()=>''
  });
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port+'/api/sms-autoverify/admin';
  const request=(route,token,method='GET')=>fetch(base+route,{method,headers:token?{authorization:'Bearer '+token}:{}});
  const ctx={from:{id:1000},chat:{id:1000,type:'private'},async reply(message){reply=message;}};
  assert.equal((await request('/payments')).status,401);
  assert.equal((await request('/session','fixture-webhook-secret')).status,401);
  assert.equal(reads,0);
  await commands.smsadmin({...ctx,chat:{id:1000,type:'group'}});
  await commands.smsadmin({...ctx,from:{id:1001}});
  assert.equal(session,null);
  await commands.smsadmin(ctx);
  const token=reply.split('\n').at(-1);
  assert.match(token,/^av_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(session.tokenHash,token);
  assert.doesNotMatch(JSON.stringify(session),/av_/);
  const ok=await request('/session',token);
  assert.equal(ok.status,200);
  assert.equal(ok.headers.get('cache-control'),'no-store, private');
  assert.equal((await request('/payments?status[]=verified',token)).status,400);
  const list=await request('/payments?provider=Rocket&days=30',token);
  assert.equal(list.status,200);
  assert.deepEqual((await list.json()).totals.map(t=>t.provider),['bKash','Nagad','Rocket']);
  assert.equal((await request('/payments/'+rocket.id,token,'POST')).status,404);
  const row=await (await request('/payments/'+rocket.id,token)).json();
  assert.equal(row.id,rocket.id);
  assert.equal(row.text,undefined);
  assert.equal((await request('/diagnostics',token)).status,200);
  admins.delete('1000');
  assert.equal((await request('/session',token)).status,401);
  admins.add('1000');
  outage=true;
  const down=await request('/session',token);
  assert.equal(down.status,503);
  assert.deepEqual(await down.json(),{error:'ADMIN_READ_UNAVAILABLE'});
  outage=false;
  session.expiresAt=new Date(0);
  assert.equal((await request('/session',token)).status,401);
  await commands.smsadmin(ctx);
  const replacement=reply.split('\n').at(-1);
  assert.equal((await request('/session',token)).status,401);
  assert.equal((await request('/session',replacement)).status,200);
  await commands.smsadmin_revoke(ctx);
  assert.equal((await request('/session',replacement)).status,401);
});
