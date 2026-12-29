'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createPrimeStockOperations} = require('../lib/prime-stock-operations');
const {isAvailableProfile} = require('../lib/domain');

test('Prime multi-profile rename and PIN run from Telegram and commit verified results together', async () => {
  const stock = {id:'STK-0040',email:'prime@example.test',password:'fixture-password',product:'Amazon Prime',
    profiles:[
      {id:'p1',profile:'Nova',status:'Available',pin:'13579'},
      {id:'p2',profile:'Kai Ren',status:'Available',pin:'24680'},
      {id:'p3',profile:'Main',status:'Available',primary:true},
    ]};
  const data = {}, messages = [], commands = new Map(), actions = new Map(), refreshed = [];
  let worker, saves = 0, deleted = 0;
  const {draft} = createPrimeStockOperations({
    data,stocks:[stock],save:async () => { saves++; },syncStock:async () => refreshed.push(stock.id),
    adminPrivate:async () => true,bridgeAccess:req => req.allowed,hasAdmin:() => false,
    issueAccess:() => 'private-link',desktopUrl:'https://runner.example.test',
    eligibleStock:row => row === stock,blockers:() => [],
    app:{post(_path,handler) { worker=handler; }},
    bot:{action(pattern,fn) { actions.set(pattern,fn); },command(name,fn){ commands.set(name,fn); },
      telegram:{sendMessage:async(...args) => messages.push(args)}},
  });
  const ctx = {chat:{id:1},reply:async (...args) => messages.push(args),deleteMessage:async () => { deleted++; }};
  const bridge = async (body,allowed=true) => {
    const result = {};
    await worker({body,allowed},{
      set(){},json(value){result.body=value;},sendStatus(code){result.code=code;},
    });
    return result;
  };
  const claim = async () => {
    const {body:{jobTicket}} = await bridge({action:'next'});
    assert.match(jobTicket,/^[\w-]{43}$/);
    const result = await bridge({action:'claim',jobTicket});
    return {jobTicket,result:result.body};
  };
  const finish = (jobTicket,pins) => bridge({jobTicket,action:'finish',results:pins.map((pin,index) =>
    ({index,outcome:'verified',mutationPossible:true,pin}))});

  await draft(ctx,'STK-0040 rename Nova to Kai Ren');
  assert.match(messages.at(-1)[0],/ব্যবহার হচ্ছে/);
  await draft(ctx,'STK-0040 rename Main to New Main');
  assert.match(messages.at(-1)[0],/সুরক্ষিত/);
  data.orders = [{items:[{stockId:stock.id,profileName:'Nova',status:'Processing'}]}];
  await draft(ctx,'STK-0040 rename Nova to Mira pin 02468');
  assert.match(messages.at(-1)[0],/সুরক্ষিত/);
  data.orders = [];
  await draft(ctx,'STK-0040 rename Nova to Mira pin 02468\nKai Ren -> Rai');
  assert.match(messages.at(-1)[0],/Nova → Mira/);
  assert.equal(messages.at(-1).length,1);
  assert.equal((await bridge({action:'next'},false)).code,403);
  const rename = await claim();
  assert.deepEqual(rename.result.names,['Nova','Kai Ren']);
  assert.deepEqual(rename.result.newNames,['Mira','Rai']);
  assert.deepEqual(rename.result.requestedPins,['02468','']);
  assert.deepEqual(stock.profiles.slice(0,2).map(p=>p.profile),['Nova','Kai Ren']);
  assert.deepEqual((await bridge({action:'next'})).body,{});
  assert.deepEqual((await finish(rename.jobTicket,['02468',''])).body,{state:'done',reason:'',completed:2,total:2});
  assert.deepEqual(stock.profiles.slice(0,2).map(p=>[p.id,p.profile,p.pin]),[
    ['p1','Mira','02468'],['p2','Rai','24680'],
  ]);
  assert.equal(saves,2);
  assert.equal(refreshed.length,1);

  await draft(ctx,'prime@example.test pin\nMira 01357\nRai 09753');
  assert.equal(deleted,2);
  assert.equal(messages.at(-1).length,1);
  const pin = await claim();
  assert.deepEqual(pin.result.requestedPins,['01357','09753']);
  assert.doesNotMatch(JSON.stringify(data.primeProfileJobs),/01357|09753/);
  assert.doesNotMatch(JSON.stringify(messages),/01357|09753/);
  await bridge({action:'manual-needed',jobTicket:pin.jobTicket,state:'awaiting_puzzle'});
  assert.match(messages.at(-1)[2].reply_markup.inline_keyboard[0][0].url,/\/access#/);
  assert.deepEqual((await finish(pin.jobTicket,['01357','09753'])).body,{state:'done',reason:'',completed:2,total:2});
  assert.deepEqual(stock.profiles.slice(0,2).map(p=>p.pin),['01357','09753']);
  assert.equal(saves,4);
  assert.equal(refreshed.length,2);

  await draft(ctx,'STK-0040 add New Profile pin 2468');
  assert.match(messages.at(-1)[0],/৫ অঙ্কের PIN/);
  assert.deepEqual((await bridge({action:'next'})).body,{});
  await draft(ctx,'STK-0040 add\nWren pin 13570\nLeo pin 35790');
  assert.equal(messages.at(-1).length,1);
  const add = await claim();
  assert.deepEqual(add.result.names,['Wren','Leo']);
  assert.deepEqual(add.result.requestedPins,['13570','35790']);
  assert.deepEqual((await finish(add.jobTicket,['13570','35790'])).body,{state:'done',reason:'',completed:2,total:2});
  assert.deepEqual(stock.profiles.slice(-2).map(p=>[p.profile,p.pin]),[['Wren','13570'],['Leo','35790']]);
  assert.doesNotMatch(JSON.stringify(data.primeProfileJobs),/02468|13570|35790/);

  await draft(ctx,'STK-0040 rename Rai to Kai');
  await commands.get('primestatus')({...ctx,message:{text:'/primestatus STK-0040'}});
  const callback = messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data;
  const [pattern,cancel] = [...actions].find(([candidate]) => candidate.test(callback));
  await cancel({...ctx,answerCbQuery:async()=>{},match:callback.match(pattern)});
  assert.deepEqual((await bridge({action:'next'})).body,{});

  await draft(ctx,'STK-0040 rename Rai to Kai pin 05862');
  const unconfirmed = await claim();
  assert.equal((await bridge({action:'finish',jobTicket:unconfirmed.jobTicket,
    outcome:'verified',mutationPossible:false,pin:''})).code,422);
  assert.deepEqual((await bridge({action:'finish',jobTicket:unconfirmed.jobTicket,
    outcome:'review',mutationPossible:true,reason:'PRIME_PROFILE_LOCK_SAVE_NOT_VERIFIED',renameVerified:true,pin:''})).body,
  {state:'review',reason:'PRIME_RENAME_PIN_PENDING'});
  const partial=stock.profiles.find(row=>row.id==='p2');
  assert.equal(partial.profile,'Kai');
  assert.equal(partial.pin,'09753');
  assert.ok(partial.reservedForItemId);
  assert.equal(isAvailableProfile({...partial,reservedForItemId:null}),false);
});

test('Prime motherpin imports and activates the verified primary profile in one job', async () => {
  const stock = {id:'STK-0040',email:'prime@example.test',password:'fixture-password',product:'Amazon Prime',profiles:[]};
  const data = {}, replies = [];
  let worker, refreshed = 0, deliveryReady = 0, failSave = false;
  const {draft} = createPrimeStockOperations({
    data,stocks:[stock],eligibleStock:row => row === stock,blockers:() => [],
    save:async () => { if (failSave) throw Error('fixture write failure'); },
    syncStock:async () => { refreshed++; },stockBecameAvailable:async () => { deliveryReady++; },
    adminPrivate:async () => true,bridgeAccess:() => true,
    app:{post(_path,handler) { worker=handler; }},
    bot:{action(){},command(){},telegram:{sendMessage:async (_chat,message) => replies.push(message)}},
  });
  const ctx = {chat:{id:1},reply:async (...args) => replies.push(args)};
  async function call(body) {
    const result = {};
    await worker({body},{set(){},json(value){result.body=value;},sendStatus(code){result.code=code;}});
    return result;
  }
  async function claim(name) {
    await draft(ctx,'STK-0040 motherpin '+name);
    assert.match(replies.at(-1)[0],/কিউতে আছে/);
    assert.equal(replies.at(-1).length,1);
    const {body:{jobTicket}} = await call({action:'next'});
    const {body:job} = await call({action:'claim',jobTicket});
    assert.equal(job.action,'motherpin');
    assert.equal(job.name,name);
    assert.deepEqual(job.requestedPins,['']);
    assert.equal(job.accountPinResetSupported,true);
    return jobTicket;
  }

  data.orders = [{items:[{stockId:stock.id,profileName:'Assigned',status:'Processing'}]}];
  await draft(ctx,'STK-0040 motherpin Assigned');
  assert.match(replies.at(-1)[0],/অর্ডারের সঙ্গে যুক্ত/);
  assert.deepEqual((await call({action:'next'})).body,{});

  const wrong = await claim('Secondary');
  assert.equal((await call({action:'finish',jobTicket:wrong,outcome:'review',mutationPossible:false,
    reason:'PRIME_PRIMARY_PROFILE_NOT_VERIFIED',pin:''})).body.state,'failed');
  assert.deepEqual(stock.profiles,[]);

  const jobTicket = await claim('Mother Profile');
  assert.deepEqual((await call({action:'account-pin-reset',jobTicket,accountPin:'0736'})).body,{ok:true});
  assert.deepEqual(stock.profiles,[]);
  assert.equal(deliveryReady,0);
  const verified = {action:'finish',jobTicket,outcome:'verified',mutationPossible:true,pin:'0736'};
  failSave = true;
  assert.equal((await call(verified)).code,503);
  assert.deepEqual(stock.profiles,[]);
  assert.equal(deliveryReady,0);
  failSave = false;
  assert.equal((await call(verified)).body.state,'done');
  assert.equal((await call(verified)).body.state,'done');
  assert.equal(stock.profiles.length,1);
  const [primary] = stock.profiles;
  assert.equal(primary.profile,'Mother Profile');
  assert.equal(primary.pin,'0736');
  assert.equal(primary.primary,true);
  assert.equal(isAvailableProfile(primary),true);
  assert.equal(refreshed,1);
  assert.equal(deliveryReady,1);
  await draft(ctx,'STK-0040 motherpin Mother Profile');
  assert.match(replies.at(-1)[0],/আগেই খালি আছে/);
  await draft(ctx,'STK-0040 motherpin Another Name');
  assert.match(replies.at(-1)[0],/মাদার প্রোফাইল আগে থেকেই আছে/);
  assert.deepEqual((await call({action:'next'})).body,{});
  assert.doesNotMatch(JSON.stringify(replies),/0736/);
});
