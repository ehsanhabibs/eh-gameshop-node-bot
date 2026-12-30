'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const sms=require('../lib/sms-activity');
const due=require('../lib/reseller-due-payment');
const recovery=require('../lib/sms-recovery');
const stamp=1700000000000;
const text='Tk2,150.00 received from A/C:***111 Fee:Tk.90, Your A/C Balance: Tk133.87 TxnId:1234567890 Date:17-DEC-26 05:10:00 pm.';
function payload(patch={}) {
  const p={from:'16216',text,receivedStamp:stamp,sentStamp:stamp-500,...patch};
  return {...p,receiptId:recovery.identity(p)};
}

// Execute only the HTTP handlers and financial functions. No bot startup,
// production environment, MongoDB client or external notification transport.
function fixture(saveData=async()=>{}) {
  const data={orders:[],dueClearanceRequests:[],ledger:[],smsActivityEvents:[]};
  const routes={};
  const offline=async()=>{throw Error('telegram offline');};
  const context={
    data,saveData,crypto:require('node:crypto'),smsActivity:sms,duePayment:due,recovery,Buffer,
    process:{env:{SMS_WEBHOOK_SECRET:'isolated-secret'}},
    customerPaymentNotice:{mark(){}},serviceDelivery:{paid:()=>false},recordOrderEvent(){},
    ensureOrderStatusMessage:offline,sendDueClearanceMessages:offline,
    express:{text(){}},app:{post(path,...handlers){routes[path]=handlers.at(-1);}}
  };
  const source=fs.readFileSync(require.resolve('../index'),'utf8');
  vm.runInNewContext(source.slice(source.indexOf('function webhookTokenMatches(req)'),source.indexOf("app.get('/api/admin/sms-activity/events'")),context);
  async function post(body,secret='isolated-secret',suffix=''){
    const res={status(n){this.code=n;return this;},set(k,v){this[k]=v;},json(value){this.body=value;return this;}};
    await routes['/webhook/sms-activity'+suffix]({body,get:()=> 'Bearer '+secret},res);
    return res;
  }
  return {data,post};
}

test('authenticated delayed Rocket settles exactly once despite failed commit, retry and Telegram outage',async()=>{
  let fail=true;
  const {data,post}=fixture(async opts=>{if(fail && opts?.strict)throw Error('storage unavailable');});
  data.dueClearanceRequests.push({status:'Pending',transactionOnly:true,id:'D',resellerId:'R',
    transactionId:'1234567890',createdAt:new Date(stamp+30000).toISOString()});
  const p=payload();
  assert.equal(p.receiptId,'0f183310e5d289ba907d348721932369d9a0140da10ce7348a98d17e32a31874');
  assert.equal((await post(p,'bad')).code,401);
  assert.equal((await post({...p,receivedStamp:1})).code,400);
  assert.equal((await post(payload({text:text+' PIN 1234'}))).code,400);
  assert.equal(data.smsActivityEvents.length,0);
  assert.equal((await post(p)).code,503);
  fail=false;
  const retry=await post(p);
  assert.equal(retry.body.stored,true);
  assert.equal(retry['X-Receipt-Id'],p.receiptId);
  assert.equal((await post({text,from:'16216'})).body.action,'duplicate_payload');
  assert.equal(data.ledger.length,1);
  assert.equal(data.ledger[0].credit,2150);
  assert.equal(data.smsActivityEvents.length,1);
  for(const k of Object.keys(p))assert.equal(data.smsActivityEvents[0][k],p[k]);
});

test('both targets use original receipt age, independent of upload time',async()=>{
  for(const age of [10000,2*sms.DAY,sms.RECEIPT_WINDOW_MS,sms.RECEIPT_WINDOW_MS+1]){
    const {data,post}=fixture();
    data.orders.push({id:'O',paymentMethodAuto:true,paymentStatus:'Pending Verification',price:2150,
      paymentSubmittedAt:new Date(stamp+age).toISOString(),transactionId:'1234567890'});
    const res=await post(payload());
    assert.equal(res.body.stored,true);
    assert.equal(res.body.action,age>sms.RECEIPT_WINDOW_MS?'manual_review':'auto_verified');
  }
  const {data,post}=fixture();
  await post(payload());
  assert.equal(due.knownReceipt(data,'1234567890'),false);
  const order={transactionId:'1234567890',paymentMethodAuto:true,price:2150,paymentStatus:'Pending Verification'};
  data.orders.push(order);
  assert.equal(sms.findDeferredCustomerReceipt(data,order),null);
});

test('archive never discards unresolved events or loses replay guards across restart',async()=>{
  const pending={status:'Manual Review',id:'P'};
  const terminal={status:'Auto Verified',id:'T',transactionId:'1234567890',receiptId:payload().receiptId};
  const data={smsActivityEvents:[pending,terminal,...Array.from({length:500},()=>({}))]};
  const rows=[];
  const collection={find:()=>rows,bulkWrite:async ops=>rows.push(ops[0].updateOne.update.$setOnInsert)};
  await recovery.loadArchive(data,collection);
  await assert.rejects(recovery.archive(data,{bulkWrite:async()=>{throw Error();}},async()=>{}));
  assert.equal(data.smsActivityEvents.length,502);
  await recovery.archive(data,collection,async()=>{});
  assert.equal(data.smsActivityEvents[0],pending);
  assert.equal(data.smsActivityEvents.length,501);
  const fresh=JSON.parse(JSON.stringify(data));
  await recovery.loadArchive(fresh,collection);
  assert.equal(sms.transactionUsed(fresh,'1234567890'),true);
  assert.equal(sms.classifySms(fresh,payload()).action,'duplicate_payload');
});

test('heartbeat alerts retry Telegram errors and suppress repeats until recovery',async()=>{
  assert.equal(recovery.heartbeat({pending:-1,state:'ok'}),null);
  const health=recovery.heartbeat({pending:2,state:'send_failed',text:'private'},0);
  assert.equal(health.text,undefined);
  await assert.rejects(recovery.monitor(health,async()=>{throw Error('offline');},100));
  const sent=[];
  const send=async message=>sent.push(message);
  await recovery.monitor(health,send,200);
  await recovery.monitor(health,send,300);
  assert.equal(sent.length,1);
  Object.assign(health,recovery.heartbeat({pending:0,state:'ok'},400));
  await recovery.monitor(health,send,500);
  assert.equal(health.alert,undefined);
  await recovery.monitor(health,send,46*60000);
  assert.match(sent[1],/heartbeat missing/);
});

test('all three providers survive concurrent replay and reject unsafe pending matches',async()=>{
  for(const receipt of [
    {from:'bKash',text:'You have received Tk 45.00. TrxID TEST001.'},
    {from:'NAGAD',text:'Money Received.\nAmount: Tk 45.00\nSender: 01700000000\nTxnID: TEST002'},
    {from:'16216',text}
  ]) {
    const p=payload({...receipt,receivedStamp:Date.now()-2000});
    const parsed=sms.parsePaymentSms(p);
    const order={id:'O',paymentMethodAuto:true,price:parsed.amountMinor/100,
      transactionId:parsed.transactionId,paymentStatus:'Pending Verification'};
    for(const patch of [{isTest:true},{price:46},{status:'Cancelled'}]) {
      const {data,post}=fixture();
      data.orders.push({...order,...patch});
      assert.equal((await post(p)).body.action,'manual_review');
      assert.equal(data.orders[0].paymentStatus,'Pending Verification');
    }
    const {data,post}=fixture();
    data.orders.push(order);
    const [one,two]=await Promise.all([post(p),post(p)]);
    assert.equal(one.body.action,'auto_verified');
    assert.equal(two.body.action,'duplicate_payload');
    assert.equal(data.smsActivityEvents.length,1);
    assert.equal(order.paymentMethod,parsed.paymentMethod);
  }
});

test('legacy overlap preserves the original SMS, rejects unrelated messages and does not refresh stale claims',async()=>{
  const {data,post}=fixture();
  await post({from:'Nagad',text:'Your account is active.'});
  assert.equal(data.smsActivityEvents.length,0);
  await post({from:'16216',text});
  assert.equal((await post(payload())).body.action,'duplicate_payload');
  assert.equal(data.smsActivityEvents.length,1);
  assert.equal(data.smsActivityEvents[0].receivedStamp,stamp);
  assert.equal(due.knownReceipt(data,'1234567890'),false);
});

test('unrecognized templates alert only by provider without forwarding SMS or blocking healthy uploads', async()=>{
  for (const mask of [-1,8,1.2,'4'])assert.equal(recovery.heartbeat({state:'ok',pending:0,formatMask:mask}),null);
  const health=recovery.heartbeat({state:'ok',pending:0,formatMask:4,text:'secret'},0);
  assert.deepEqual(health,{state:'ok',pending:0,formatMask:4,lastSeen:0});
  const messages=[];
  const send=async text=>messages.push(text);
  await recovery.monitor(health,send,10);
  Object.assign(health,recovery.heartbeat({state:'ok',pending:0,formatMask:4},7200000));
  await recovery.monitor(health,send,7200000);
  assert.equal(messages.length,1);
  assert.match(messages[0],/unrecognized receipt format for Rocket/);
  assert.doesNotMatch(messages[0],/secret|Nagad|bKash/);
  Object.assign(health,recovery.heartbeat({state:'ok',pending:0,formatMask:3},7200010));
  await recovery.monitor(health,send,7200010);
  assert.match(messages[1],/bKash, Nagad/);
  Object.assign(health,recovery.heartbeat({state:'ok',pending:0},7200020));
  await recovery.monitor(health,send,7200020);
  assert.equal(health.alert,undefined);
});
