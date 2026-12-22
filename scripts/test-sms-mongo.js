'use strict';
// Standalone integration test. No production environment, Telegram or external hosts.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const express = require('express');
const { MongoClient } = require('mongodb');
const recovery = require('../lib/sms-recovery');
const autoVerify = require('../lib/sms-autoverify-admin');
const source = fs.readFileSync(require.resolve('../index'), 'utf8');
const extract = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

async function handlers(db, data, secret) {
  const app = express();
  app.use(express.json());
  const history = db.collection('sms_history');
  await recovery.loadArchive(data,history);
  const state=db.collection('app_state');
  const commands={};
  autoVerify.mount({
    app,bot:{command:(name,run)=>{commands[name]=run;}},adminIds:new Set(['1000']),
    getSessions:()=>db.collection('sms_autoverify_admin_sessions'),
    getSnapshot:async view=> (await state.findOne({_id:'main'},{projection:autoVerify.snapshotProjection(view),readConcern:{level:'majority'}})).payload,
    getArchive:()=>history,getSender:()=>''
  });
  const context = {
    app, data, express, crypto, Buffer, recovery, console,
    require:require('node:module').createRequire(require.resolve('../index')),
    process: {env:{SMS_WEBHOOK_SECRET:secret}},
    mongoCollection:state, mongoWriteChain:Promise.resolve(),
    smsActivity:require('../lib/sms-activity'), duePayment:require('../lib/reseller-due-payment'),
    sendDueClearanceMessages:async()=>{throw Error('Telegram unavailable');}
  };
  vm.runInNewContext(extract('function saveData(', 'function migrateYoutubeRequests(') +
    extract('function webhookTokenMatches(req)', "app.get('/api/admin/sms-activity/events'"),context);
  const server = app.listen(0,'127.0.0.1');
  await require('node:events').once(server,'listening');
  async function post(body, suffix='/receipt', token=secret){
    const response = await fetch('http://127.0.0.1:'+server.address().port+'/webhook/sms-activity'+suffix,{
      method:'POST',headers:{'Content-Type':'application/json', Authorization:'Bearer '+token},
      body:JSON.stringify(body)
    });
    if(response.ok && body.receiptId)assert.equal(response.headers.get('x-receipt-id'),body.receiptId);
    return {...await response.json(),status:response.status};
  }
  async function admin(route='payments',token) {
    if(!token){
      const ctx={from:{id:1000},chat:{id:1000,type:'private'},async reply(message){token=message.split('\n').at(-1);}};
      await commands.smsadmin(ctx);
    }
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/sms-autoverify/admin/'+route,{
      headers:{Authorization:'Bearer '+token}
    });
    return {...await response.json(),status:response.status};
  }
  return {post,admin,close:()=>new Promise(resolve=>server.close(resolve)),
    archive:()=>recovery.archive(data,history,context.saveData)};
}

test('HTTP to local MongoDB, parallel requests, storage acknowledgement, archive and restart',async t=>{
  const port=Number(process.argv[2]);
  assert.ok(Number.isInteger(port) && port>=1024 && port<=65535,'Supply isolated local mongod port');
  const client = new MongoClient('mongodb://127.0.0.1:'+port+'/?directConnection=true',{serverSelectionTimeoutMS:3000});
  await client.connect();
  const db=client.db('isolated_sms_'+crypto.randomBytes(12).toString('hex'));
  const secret=crypto.randomBytes(32).toString('hex');
  let api;
  t.after(async()=>{
    if(api)await api.close();
    await db.dropDatabase();
    await client.close();
  });
  const stamp=Date.now()-172800000;
  const receipts=[
    ['bKash','You have received Tk 45.00. TrxID TEST001.','TEST001'],
    ['NAGAD','Money Received.\nAmount: Tk 310.00\nSender: 01700000000\nTxnID: TEST002','TEST002'],
    ['16216','Tk2,150.00 received from A/C:***111 Fee:Tk.90, Your A/C Balance: Tk133.87 TxnId:1234567890 Date:17-DEC-26 05:10:00 pm. App https://example.test/download','1234567890'],
    ['bKash','Cash In Tk 125.50 from 01XXXXXX567 successful. Balance Tk 240.50. TrxID EHTESTC002. Download App: https://bka.sh/dlwb','EHTESTC002'],
    ['bKash','You have received Tk 45.10 from TallyPay A/C: **1111 via NPSB. TrxID EHTESTC003.','EHTESTC003']
  ];
  const pending=receipts.map(([, ,transactionId],i)=>({
    id:'D'+i,status:'Pending',transactionOnly:true,resellerId:'R'+i,transactionId,
    createdAt:new Date(stamp+12000).toISOString()
  }));
  const data={orders:[],smsActivityEvents:[],dueClearanceRequests:pending,ledger:[]};
  api=await handlers(db,data,secret);
  const messages=receipts.map(([from,text])=>{
    const p={from,text,receivedStamp:stamp,sentStamp:stamp-1000};
    return {...p,receiptId:recovery.identity(p)};
  });
  // A phone's connection check must not enroll monitoring or consume a pending claim,
  // even for an identical transaction and amount.
  for(const [i,p] of messages.entries()){
    const testBody={testMode:true,from:p.from,text:'[SANDBOX] '+p.text,
      expectedTransactionId:pending[i].transactionId,expectedAmount:[45,310,2150,125.50,45.10][i]};
    assert.equal((await api.post(testBody,'/test','wrong')).status,401);
    const answer=await api.post(testBody,'/test');
    assert.equal(answer.simulation,true);
    assert.equal(answer.livePaymentChanged,false);
    assert.equal(answer.action,'test_auto_verified');
    assert.equal(answer.bridgeProtocol,'eh-inbox-v1');
    assert.equal((await api.post(testBody,'/receipt')).status,400);
  }
  assert.equal(await db.collection('app_state').countDocuments(),0);
  assert.equal(data.smsBridge,undefined);
  assert.equal(data.ledger.length,0);
  assert.equal(data.smsActivityEvents.length,0);
  assert.ok(pending.every(r=>r.status==='Pending'));
  assert.equal((await api.post(messages[0],'','wrong')).status,401);
  assert.equal((await api.post({from:'16216',text:messages[2].text})).status,400);
  const beat=await api.post({state:'ok',pending:0},'/heartbeat');
  assert.equal(beat.stored,true);
  assert.equal(beat.protocol,'eh-inbox-v1');
  const replies=await Promise.all([...messages,...messages].map(p=>api.post(p)));
  assert.ok(replies.every(r=>r.stored && r.status===200));
  assert.equal(replies.filter(r=>r.action==='auto_verified').length,5);
  const read=async()=> (await db.collection('app_state').findOne({_id:'main'})).payload;
  const stored=await read();
  assert.equal(stored.smsBridge.state,'ok');
  const rocket=stored.smsActivityEvents.find(event=>event.paymentMethod==='Rocket');
  assert.equal(rocket.text,messages[2].text);
  assert.equal(rocket.receiptId,messages[2].receiptId);
  assert.equal(rocket.amountMinor,215000);
  assert.deepEqual(stored.ledger.map(row=>row.credit).sort((a,b)=>a-b),[45,45.10,125.50,310,2150]);
  data.smsActivityEvents.push(...Array.from({length:501},(_,i)=>({id:'M'+i,status:'Manual Review'})));
  await api.archive();
  assert.equal(await db.collection('sms_history').countDocuments(),5);
  const snapshot=await read();
  assert.equal(snapshot.smsActivityEvents.length,501);
  await api.close();
  api=await handlers(db,snapshot,secret);
  for(const p of messages)assert.equal((await api.post(p)).action,'duplicate_payload');
  assert.equal((await read()).ledger.length,5);
  assert.equal((await api.admin('payments',secret)).status,401);
  const archived=await api.admin('payments?provider=Rocket&status=verified');
  assert.equal(archived.status,200);
  assert.equal(archived.items[0].receiptId,rocket.receiptId);
  const viewed=await api.admin('payments/'+rocket.id);
  assert.equal(viewed.status,200);
  assert.equal(viewed.settlement.paid,2150);
  assert.equal(viewed.account.id,'R2');
  assert.equal(viewed.text,undefined);
  assert.equal((await read()).ledger.length,5);

  // The read-only balance view must include delivery state from legacy YouTube orders.
  const state=db.collection('app_state');
  await state.updateOne({_id:'main'},{ $push:{'payload.ledger':{
    resellerId:'R2',orderId:'YT-TEST',type:'SALE_DUE',debit:3000,credit:0
  }},$set:{'payload.youtubeRequests':[{
    id:'YT-TEST',sellerId:'R2',status:'Pending',items:[{price:3000,status:'Pending',password:'NEVER_EXPOSED'}]
  }]}});
  const pendingDelivery=await api.admin('payments/'+rocket.id);
  assert.equal(pendingDelivery.settlement.currentDue,0);
  assert.doesNotMatch(JSON.stringify(pendingDelivery),/NEVER_EXPOSED/);
  await state.updateOne({_id:'main'},{$set:{
    'payload.youtubeRequests.0.status':'Delivered','payload.youtubeRequests.0.items.0.status':'Delivered'
  }});
  assert.equal((await api.admin('payments/'+rocket.id)).settlement.currentDue,850);
});
