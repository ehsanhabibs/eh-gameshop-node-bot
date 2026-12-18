'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const recovery = require('../lib/sms-recovery');
const sms = require('../lib/sms-activity');
const telegram = require('../lib/sms-bridge-telegram');

const samples = [
  ['Cash In Tk 1,250.50 from 01XXXXXX567 was successful. Balance Tk 2,200.50. TrxID EHNEW001 at 5:10 PM 17/12/2026. Download App: https://bka.sh/dlwb',125050,'EHNEW001'],
  ['Cash In successful. Amount: BDT 150. TrxID EHNEW002. Download App https://play.google.com/store/apps/details?id=com.bKash.customerapp',15000,'EHNEW002'],
  ['You have received Tk 400.00 from TallyPay A/C: **1111. Fee: Tk 0.00. TrxID EHNEW003.',40000,'EHNEW003'],
  ['You have received Tk 99.01 from A/C: 01XXXXXX567 via NPSB. Balance Tk 799.01. TrxID EHNEW004.',9901,'EHNEW004'],
  ['NPSB Transfer received: Tk 450.00 from A/C ****4500. TrxID EHNEW005.',45000,'EHNEW005']
];

test('extended bKash templates identify the credited amount and match only a unique eligible claim',()=>{
  for (const [text,amountMinor,transactionId] of samples) {
    const parsed=sms.parsePaymentSms({from:'bKash',text});
    assert.equal(parsed.received,true,text);
    assert.equal(parsed.amountMinor,amountMinor);
    assert.equal(parsed.transactionId,transactionId);
    const payload={from:'bKash',text,receivedStamp:Date.now()-1000,sentStamp:0};
    payload.receiptId=recovery.identity(payload);
    assert.equal(recovery.validReceipt(payload,parsed),true);
    const orders=[{id:'O',paymentMethod:'bKash',transactionId,price:amountMinor/100,paymentStatus:'Pending Verification'}];
    assert.equal(sms.classifySms({orders},payload).action,'auto_verify');
    assert.equal(sms.classifySms({orders,ledger:[{transactionId}]},payload).action,'duplicate_transaction');
    assert.equal(sms.classifySms({orders:[...orders,{...orders[0],id:'P'}]},payload).action,'manual_review');
  }
});

test('extended bKash templates reject sensitive, ambiguous and outgoing SMS',()=>{
  const [cash]=samples[0];
  for (const text of [
    cash+' OTP 123456',cash+' P*I*N 1234',cash+' পিন ১২৩৪',
    cash+' TrxID MIXTEST88',cash+' private message',
    cash.replace('bka.sh/dlwb','bka.sh.example.test/dlwb'),cash+'?private=1',
    cash.replace(' from ',' to '),cash.replace('successful','failed'),
    'NPSB Transfer successful. Amount: Tk 150. TrxID EHNEW006.',
    'You have received Tk 40 from A/C ****001. TrxID EXAMPLE09. Download App https://elsewhere.test/app'
  ]) {
    const parsed=sms.parsePaymentSms({from:'bKash',text});
    assert.ok(!parsed.received||parsed.outgoing||parsed.sensitive,text);
  }
  assert.equal(sms.parsePaymentSms({from:'personal',text:cash}).sourceMatch,false);
});

const device='b020876b-2a6e-42e8-b87f-0d089bef00aa';
const other='f1d2876b-2a6e-42e8-b87f-0d089bef00bb';
function body(patch={}) {
  return {deviceId:device,build:3,state:'ok',pending:1,smsPermission:true,backgroundRestricted:false,
    batteryOptimized:true,lastScan:Date.now()-1000,...patch};
}
function beat(data,save,fields=body()) {
  return recovery.recordHeartbeat(data,save,recovery.heartbeat(fields),fields);
}

test('commands bind to one active installation, survive restart, and require device completion',async()=>{
  const data={};
  let durable={};
  const save=async()=>{durable=JSON.parse(JSON.stringify(data));};
  assert.equal(await recovery.queueSync(data,save),undefined);
  await beat(data,save);
  const a=await recovery.queueSync(data,save);
  const b=await recovery.queueSync(data,save);
  assert.equal(a.command.id,b.command.id);
  assert.equal(b.command.state,'queued');
  assert.equal((await beat(data,save,body({deviceId:other}))).command,undefined);
  const restored=JSON.parse(JSON.stringify(durable));
  const offered=(await beat(restored,async()=>{})).command;
  assert.equal(offered.id,a.command.id);
  assert.equal(offered.type,'sync');
  await beat(restored,async()=>{},body({commandResult:{id:offered.id,state:'scanned',pending:2}}));
  assert.equal(recovery.commandState(restored.smsBridge).state,'scanned');
  assert.equal((await beat(restored,async()=>{})).command,undefined);
  assert.match(telegram.status(restored.smsBridge),/Inbox scan completed. Pending at scan: 2/);
  assert.equal(recovery.commandState(b,b.command.expiresAt).state,'expired');
});

test('database failure does not publish an uncommitted heartbeat, new command or completion',async()=>{
  const data={};
  const broken=async()=>{throw Error('database unavailable');};
  await assert.rejects(beat(data,broken));
  assert.equal(data.smsBridge,undefined);
  await beat(data,async()=>{});
  await assert.rejects(recovery.queueSync(data,broken));
  assert.equal(data.smsBridge.command,null);
  const {command}=await recovery.queueSync(data,async()=>{});
  await assert.rejects(beat(data,broken,body({commandResult:{id:command.id,state:'scanned',pending:0}})));
  assert.equal(data.smsBridge.command.state,'queued');
  assert.ok((await beat(data,async()=>{})).command);
});

test('Telegram permits commands only from admins in private chat and reports a pending command',async()=>{
  const handlers={};
  const data={smsActivityEvents:[{text:'PRIVATE_PLACEHOLDER',transactionId:'PRIVATETRX',status:'Manual Review',amountMinor:200,paymentMethod:'bKash'}]};
  await beat(data,async()=>{});
  telegram.mount({
    command:(_,fn)=>handlers.open=fn,
    action:(_,fn)=>handlers.action=fn
  },{data,isAdmin:ctx=>ctx.from.id===7,save:async()=>{}});
  let reply;
  const invoke=(id,type,action)=>handlers.action({
    chat:{type},from:{id},match:[null,action],
    answerCbQuery:async()=>{},editMessageText:async text=>{reply=text;}
  });
  await invoke(8,'private','sync');
  await invoke(7,'group','sync');
  assert.equal(data.smsBridge.command,null);
  await invoke(7,'private','sync');
  assert.equal(data.smsBridge.command.state,'queued');
  assert.match(reply,/Waiting for phone acknowledgement/);
  await invoke(7,'private','activity');
  assert.match(reply,/Manual Review/);
  assert.doesNotMatch(reply,/PRIVATE/);
});

test('a receipt status refresh reports deferred verification without raw SMS',async()=>{
  const id='a'.repeat(64);
  const data={smsActivityEvents:[{receiptId:id,text:'PRIVATE_PLACEHOLDER',status:'Manual Review'}]};
  let reply=await beat(data,async()=>{},body({receiptIds:[id,'invalid']}));
  assert.deepEqual(reply.outcomes,{[id]:'review'});
  data.smsActivityEvents[0].status='Manually Verified';
  reply=await beat(data,async()=>{},body({receiptIds:[id]}));
  assert.deepEqual(reply.outcomes,{[id]:'verified'});
  assert.doesNotMatch(JSON.stringify(reply),/PRIVATE/);
});
