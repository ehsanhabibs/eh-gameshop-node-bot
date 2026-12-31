'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { mount } = require('../lib/youtube-family-invites');

test('family invites reserve five slots per manager and only complete verified order items', async () => {
  const token = 'test-family-worker-token-for-regression';
  const previous = process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
  process.env.YOUTUBE_FAMILY_WORKER_TOKEN = token;
  const commands = new Map(), routes = new Map(), notified = [];
  const items = Array.from({ length: 6 }, (_, i) => ({ id: String(i), email: `user${i}@example.test`, status: 'Pending Review' }));
  const order = { id: 'YT1000', type: 'family', items };
  const data = { youtubeRequests: [order] };
  try {
    mount({ data, requireAdmin: async ctx => ctx.from.id === 1, save: async () => {},
      updateParent: order => { order.status = 'In Progress'; }, notifyOwner: async order => notified.push(order.id),
      app: { post: (route, handler) => routes.set(route, handler) },
      bot: { command: (name, handler) => commands.set(name, handler), telegram: { sendMessage: async () => {} } } });
  } finally {
    if (previous === undefined) delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
    else process.env.YOUTUBE_FAMILY_WORKER_TOKEN = previous;
  }

  async function command(text, id = 1) {
    let response;
    await commands.get(text.split(' ')[0].slice(1))({ from: { id }, chat: { type: 'private', id }, message: { text },
      reply: async message => { response = message; } });
    return response;
  }
  async function post(route, manager, body = {}, secret = token) {
    let result;
    await routes.get('/api/youtube-family/' + route)({ body: { ...body, manager }, get: () => 'Bearer ' + secret },
      { set() {}, json(value) { result = value; }, sendStatus(code) { result = code; } });
    return result;
  }

  await command('/invitemanager first@example.test 0', 9);
  assert.equal(data.youtubeFamilyManagers, undefined);
  await command('/invitemanager first@example.test 0');
  await command('/invitemanager next@example.test 0');
  await Promise.all(items.map(item => command('/invite ' + item.email)));
  assert.deepEqual(data.youtubeFamilyInvites.map(job => job.manager), [
    ...Array(5).fill('first@example.test'), 'next@example.test'
  ]);
  await command('/invite user0@example.test');
  assert.equal(data.youtubeFamilyInvites.length, 6);

  assert.equal(await post('claim', 'first@example.test', {}, 'wrong'), 403);
  const { job } = await post('claim', 'first@example.test');
  assert.equal(job.email, 'user0@example.test');
  assert.deepEqual(await post('claim', 'first@example.test'), { job: null });
  assert.equal(await post('result', 'next@example.test', { ...job, outcome: 'sent' }), 409);
  assert.deepEqual(await post('result', 'first@example.test', { ...job, outcome: 'sent' }), { state: 'sent' });
  assert.equal(items[0].status, 'Completed');
  assert.deepEqual(notified, [order.id]);

  const next = (await post('claim', 'first@example.test')).job;
  assert.deepEqual(await post('result', 'first@example.test', { ...next, outcome: 'review', reason: 'RESULT_UNKNOWN' }), { state: 'review' });
  assert.equal(items[1].status, 'Pending Review');
  assert.match(await command('/invitestatus'), /first@example.test<\/code>[\s\S]*?5\/5/);
});

test('admin can arm exactly one existing sandbox order and status exposes worker and eligibility',async()=>{
 const sandbox=require('../lib/sandbox-reseller');
 const token='test-family-worker-token-for-regression';
 const previous=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
 process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const commands=new Map(),routes=new Map();
 const make=(id,email)=>({id,type:'family',sandbox:true,isTest:true,resellerId:sandbox.UID,customerId:sandbox.UID,source:'reseller_telegram',price:100,status:'Pending Review',createdAt:'2020-01-01T00:00:00Z',items:[{id:id+'-1',email,status:'Pending Review'}]});
 const one=make('YT1010','first@example.test'),two=make('YT1011','second@example.test');
 const data={youtubeRequests:[one,two],resellers:{[sandbox.UID]:{active:true,creditAuthorized:true}},ledger:[one,two].map(o=>({orderId:o.id,resellerId:sandbox.UID,type:'SALE_DUE',debit:100,sandbox:true,isTest:true}))};
 try{mount({data,requireAdmin:async ctx=>ctx.from.id===1,save:async()=>{},updateParent:o=>{o.status='Completed'},notifyOwner:async()=>{},app:{post:(route,handler)=>routes.set(route,handler)},bot:{command:(name,handler)=>commands.set(name,handler),telegram:{sendMessage:async()=>{}}}});}
 finally{if(previous===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=previous;}
 async function cmd(text,id=1){let result;await commands.get(text.split(' ')[0].slice(1))({from:{id},chat:{type:'private',id},message:{text},reply:async x=>{result=x}});return result;}
 async function post(route,body={}){let result;await routes.get('/api/youtube-family/'+route)({body:{manager:'manager@example.test',...body},get:()=> 'Bearer '+token},{set(){},json(x){result=x},sendStatus(x){result=x}});return result;}
 await cmd('/invitemanager manager@example.test 0');
 await cmd('/invitetest on');
 assert.equal((await post('status')).pending,false);
 assert.match(await cmd('/invitetest status'),/ORDER_OR_CREDIT_NOT_ELIGIBLE/);
 await cmd('/invitetest order YT1011',9);
 assert.equal(data.resellers[sandbox.UID].youtubeFamilyLiveTest.targetOrder,undefined);
 assert.match(await cmd('/invitetest order YT1011'),/armed for this order only/);
 assert.equal((await post('status')).pending,true);
 assert.equal(data.youtubeFamilyInvites.length,1);
 assert.equal(data.youtubeFamilyInvites[0].orderId,'YT1011');
 assert.match(await cmd('/invitetest order YT1010'),/outstanding/);
 const {job}=await post('claim');
 assert.equal(job.email,'second@example.test');
 await post('result',{...job,outcome:'sent'});
 assert.equal(two.items[0].status,'Completed');
 assert.equal(one.items[0].status,'Pending Review');
 assert.equal(data.youtubeFamilyInvites.length,1);
});

test('repeat mode isolates test manager, excludes backlog and lets verified cancellation unlock a fresh test',async()=>{
 const sandbox=require('../lib/sandbox-reseller'),token='test-family-worker-token-for-regression';
 const previous=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const commands=new Map(),routes=new Map(),actions=new Map(),notices=[],edits=[],progress=[];let api;
 const data={youtubeRequests:[],resellers:{[sandbox.UID]:{active:true,creditAuthorized:true}},ledger:[]};
 const make=(id,email,createdAt)=>{const o={id,type:'family',sandbox:true,isTest:true,resellerId:sandbox.UID,customerId:sandbox.UID,source:'reseller_telegram',price:100,status:'Pending Review',createdAt,items:[{id:id+'-1',email,status:'Pending Review'}]};data.youtubeRequests.push(o);data.ledger.push({orderId:id,resellerId:sandbox.UID,type:'SALE_DUE',debit:100,sandbox:true,isTest:true});return o;};
 try{api=mount({data,requireAdmin:async ctx=>ctx.from.id===1,save:async()=>{},updateParent:o=>{o.status='Completed'},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),action:(r,h)=>actions.set(r,h),telegram:{sendMessage:async(...v)=>notices.push(v),editMessageText:async(...v)=>edits.push(v),callApi:async(method,payload)=>{progress.push({method,payload});return {message_id:100+progress.length};}}}});}finally{if(previous===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=previous;}
 const cmd=async(text)=>{let r;await commands.get(text.split(' ')[0].slice(1))({from:{id:1},chat:{id:1,type:'private'},message:{text},reply:async x=>{r=x}});return r;};
 const post=async(route,manager,body={})=>{let r;await routes.get('/api/youtube-family/'+route)({body:{manager,...body},get:()=> 'Bearer '+token},{set(){},json(x){r=x},sendStatus(x){r=x}});return r;};
 await cmd('/invitemanager primary@example.test 0');await cmd('/invitemanager test@example.test 0 test');
 assert.match(await cmd('/invitetest repeat test@example.test'),/REPEAT TEST ON/);
 const policy=data.resellers[sandbox.UID].youtubeFamilyLiveTest;
 make('YTOLD','old@example.test','2020-01-01T00:00:00Z');
 const one=make('YT-NEW','one@example.test',new Date(policy.since+1).toISOString());one.deliveryMode=api.classifyOrder(one);one.telegramMessages=[{chatId:1,messageId:7,kind:'youtube_admin_request'}];assert.equal(one.deliveryMode,'Auto');
 await api.startOrderProgress(one);assert.equal(progress.length,1);assert.equal(progress[0].method,'sendRichMessage');assert.ok(JSON.stringify(progress[0].payload).includes('Waiting for family worker'));
 assert.equal((await post('status','primary@example.test')).pending,false);
 const {job}=await post('claim','test@example.test');assert.equal(job.email,'one@example.test');
 assert.equal(await post('progress','primary@example.test',{...job,stage:'prepared'}),409);
 assert.deepEqual(await post('progress','test@example.test',{...job,stage:'prepared'}),{ok:true});
 assert.ok(data.youtubeFamilyInvites[0].preparedAt);
 const options=await post('manager-options','primary@example.test');assert.equal(options.testManager,'test@example.test');
 assert.deepEqual(await post('routing','primary@example.test'),{primaryPending:false,testManager:'test@example.test'});
 assert.equal(await post('routing','test@example.test'),403);
 await post('result','test@example.test',{...job,outcome:'sent'});
 assert.equal(one.items[0].status,'Completed');assert.match(await cmd('/invitecancel one@example.test YT-NEW'),/cancellation queued/);
 const cancel=(await post('claim','test@example.test',{supportsCancel:true})).job;
 assert.equal(cancel.action,'cancel');await post('result','test@example.test',{...cancel,outcome:'cancelled'});
 const two=make('YT-NEW2','two@example.test',new Date(policy.since+1).toISOString());two.deliveryMode=api.classifyOrder(two);
 assert.equal((await post('claim','test@example.test')).job.email,'two@example.test');
 assert.equal(data.youtubeFamilyInvites.length,2);assert.equal(two.items[0].status,'Pending Review');
 const active=data.youtubeFamilyInvites[1];await post('result','test@example.test',{id:active.id,claim:active.claim,outcome:'sent'});
 const more=Array.from({length:5},(_,i)=>make('YT-CAP-'+i,'cap'+i+'@example.test',new Date(policy.since+1).toISOString()));
 for(const o of more)o.deliveryMode=api.classifyOrder(o);
 await post('status','test@example.test');assert.equal(data.youtubeFamilyInvites.filter(j=>j.manager==='test@example.test'&&['sent','queued','sending'].includes(j.state)).length,5);
 assert.equal(data.youtubeFamilyInvites.some(j=>j.orderId===more[4].id),false);
 await api.startOrderProgress(more[4]);assert.ok(progress.some(x=>x.method==='sendRichMessage'&&JSON.stringify(x.payload).includes('Waiting for available slot')));
 for(let i=0;i<4;i++){const {job}=await post('claim','test@example.test');assert.ok(job);await post('result','test@example.test',{...job,outcome:'sent'});}
 assert.equal((await post('claim','test@example.test')).job,null);
 await cmd('/invitecancel two@example.test YT-NEW2');const nextCancel=(await post('claim','test@example.test',{supportsCancel:true})).job;await post('result','test@example.test',{...nextCancel,outcome:'cancelled'});
 const last=(await post('claim','test@example.test')).job;assert.equal(last.email,'cap4@example.test');
 await post('result','test@example.test',{...last,outcome:'sent'});
 const testManager=data.youtubeFamilyManagers.find(m=>m.email==='test@example.test');
 // Simulate a stale registration baseline (one extra slot). All five
 // tracked invites are visible, so the verified count repairs the baseline.
 testManager.initialUsed=1;
 const visible=data.youtubeFamilyInvites.filter(j=>j.manager===testManager.email&&j.state==='sent').map(j=>j.email);
 assert.equal(visible.length,5);
 await post('claim','test@example.test',{capacity:{free:0,emails:visible}});
 assert.equal(testManager.initialUsed,0);
 // A missing tracked recipient is not enough evidence to release it.
 await post('claim','test@example.test',{capacity:{free:1,emails:visible.slice(1)}});
 assert.equal(data.youtubeFamilyInvites.filter(j=>j.manager===testManager.email&&j.state==='sent').length,5);
 await cmd('/invitecancel cap4@example.test '+more[4].id);
 const againCancel=(await post('claim','test@example.test',{supportsCancel:true})).job;
 await post('result','test@example.test',{...againCancel,outcome:'cancelled'});
 const failed=make('YT-FAILED-OLD','cap4@example.test',new Date(policy.since+1).toISOString());
 failed.deliveryMode=api.classifyOrder(failed);
 data.youtubeFamilyInvites.push({id:'failed-old',source:'sandbox_live',manager:testManager.email,orderId:failed.id,itemId:failed.items[0].id,email:failed.items[0].email,state:'failed',reason:'GOOGLE_SEND_NOT_READY',testRun:policy.run});
 const repeat=make('YT-REPEAT','cap4@example.test',new Date(policy.since+2).toISOString());
 repeat.deliveryMode=api.classifyOrder(repeat);
 const again=(await post('claim','test@example.test')).job;
 assert.equal(again.email,'cap4@example.test');
 assert.ok(edits.some(v=>v[3].includes('Mode: AUTO')&&v[3].includes('DELIVERY COMPLETED · 1/1')));
 const live={id:'YTREAL',type:'family',items:[{id:'R',email:'real@example.test',status:'Pending Review'}]};data.youtubeRequests.push(live);
 await cmd('/invite real@example.test');assert.equal(data.youtubeFamilyInvites.at(-1).manager,'primary@example.test');
 assert.equal((await post('routing','primary@example.test')).primaryPending,true);
 assert.deepEqual(await post('claim','test@example.test',{routingPrimary:'primary@example.test'}),{job:null});
 const realJob=(await post('claim','primary@example.test')).job;await post('result','primary@example.test',{...realJob,outcome:'sent'});
 assert.equal((await post('routing','primary@example.test')).primaryPending,false);
 data.resellers['12345']={active:true,creditAuthorized:true};
 const count=()=>progress.filter(x=>x.method==='sendRichMessage'&&x.payload.chat_id===12345&&JSON.stringify(x.payload.rich_message).includes('AUTO INVITE ENABLED')).length;
 assert.match(await cmd('/inviteauto 12345 on'),/notification sent/);assert.equal(count(),1);
 assert.match(await cmd('/inviteauto 12345 on'),/already ON/);assert.equal(count(),1);
 const realAuto={id:'YT-REAL-AUTO',type:'family',resellerId:'12345',customerId:'12345',source:'reseller_telegram',price:100,status:'Pending Review',createdAt:new Date(data.resellers['12345'].youtubeFamilyAuto.since+1).toISOString(),items:[{id:'RA',email:'auto@example.test',status:'Pending Review'}]};data.youtubeRequests.push(realAuto);data.ledger.push({orderId:realAuto.id,resellerId:'12345',type:'SALE_DUE',debit:100});
 assert.equal((await post('routing','primary@example.test')).primaryPending,true);assert.equal(data.youtubeFamilyInvites.at(-1).manager,'primary@example.test');
 assert.match(await cmd('/inviteauto 12345 off'),/OFF/);assert.equal(count(),1);
 assert.ok(notices.some(n=>n[2]?.reply_markup?.inline_keyboard[0][0].callback_data.startsWith('ytfc:')));
});

test('manual invite uses separate rich progress messages for admin and order owner and leaves due ledger intact',async()=>{
 const token='test-family-worker-token-for-regression',previous=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const commands=new Map(),routes=new Map(),calls=[],notices=[];let fallback=0;
 const order={id:'YT1234',type:'family',status:'Pending Review',resellerId:'12345',customerId:'12345',deliveryMode:'Manual',price:80,items:[{id:'I1',email:'customer@example.test',status:'Pending Review'},{id:'I2',email:'second@example.test',status:'Pending Review'}]};
 const data={youtubeRequests:[order],ledger:[{orderId:order.id,resellerId:'12345',type:'SALE_DUE',debit:80}]};
 const before=JSON.stringify(data.ledger);
 try{mount({data,requireAdmin:async ctx=>ctx.from.id===1,save:async()=>{},updateParent:o=>o.status=o.items.every(it=>it.status==='Completed')?'Completed':'In Progress',notifyOwner:async()=>{fallback++},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),telegram:{sendMessage:async(...v)=>notices.push(v),callApi:async(method,payload)=>{calls.push({method,payload});return {message_id:calls.length};}}}});}finally{if(previous===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=previous;}
 const cmd=async text=>commands.get(text.split(' ')[0].slice(1))({from:{id:1},chat:{id:1,type:'private'},message:{text},reply:async()=>{}});
 const post=async(route,body={})=>{let r;await routes.get('/api/youtube-family/'+route)({body:{manager:'main@example.test',...body},get:()=> 'Bearer '+token},{set(){},json(x){r=x},sendStatus(x){r=x}});return r;};
 await cmd('/invitemanager main@example.test 0');await cmd('/invite customer@example.test YT1234');
 const {job}=await post('claim');await post('progress',{...job,stage:'prepared'});await post('result',{...job,outcome:'sent'});
 assert.equal(order.status,'In Progress');
 await cmd('/invite second@example.test YT1234');const second=(await post('claim')).job;await post('progress',{...second,stage:'prepared'});await post('result',{...second,outcome:'sent'});
 for(let n=0;n<100&&calls.filter(c=>c.method==='editMessageText'&&JSON.stringify(c.payload).includes('✓ COMPLETED')).length<2;n++)await new Promise(resolve=>setImmediate(resolve));
 const sends=calls.filter(c=>c.method==='sendRichMessage');
 assert.deepEqual(sends.map(c=>c.payload.chat_id).sort((a,b)=>a-b),[1,12345]);
 for(const id of [1,12345]){
  const updates=calls.filter(c=>c.payload.chat_id===id&&c.method==='editMessageText');
  assert.ok(updates.some(c=>JSON.stringify(c.payload).includes('✓ COMPLETED')));
  assert.ok(updates.every(c=>c.payload.message_id===calls.indexOf(sends.find(s=>s.payload.chat_id===id))+1));
  assert.ok(updates.some(c=>JSON.stringify(c.payload).includes('customer@example.test')&&JSON.stringify(c.payload).includes('second@example.test')));
 }
 await new Promise(resolve=>setImmediate(resolve));assert.equal(fallback,0);
 assert.equal(JSON.stringify(data.ledger),before);assert.equal(order.deliveryMode,'Manual');assert.equal(order.status,'Completed');
});

test('group inspection is admin-only, read-only, manager-scoped and reports joined/pending separately',async()=>{
 const token='test-family-worker-token-for-regression',old=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
 process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const commands=new Map(),routes=new Map(),actions=new Map();
 const data={youtubeRequests:[],ledger:[]};
 try{mount({data,requireAdmin:async ctx=>ctx.from.id===1,save:async()=>{},updateParent:()=>{},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),action:(n,h)=>actions.set(n,h),telegram:{sendMessage:async()=>{}}}});}
 finally{if(old===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=old;}
 async function cmd(text,id=1){let result;await commands.get(text.split(' ')[0].slice(1))({from:{id},chat:{id,type:'private'},message:{text},reply:async(message,opts)=>{result={message,opts};}});return result;}
 async function post(route,manager,body={}){let result;await routes.get('/api/youtube-family/'+route)({body:{manager,...body},get:()=> 'Bearer '+token},{set(){},json(v){result=v},sendStatus(v){result=v}});return result;}
 await cmd('/invitemanager primary@example.test 0');
 await cmd('/invitemanager test@example.test 0 test');
 assert.equal(await cmd('/invitecheckall member@example.test',2),undefined);
 assert.match((await cmd('/invitecheckall member@example.test')).message,/checking/);
 assert.deepEqual((await post('routing','primary@example.test')).inspectManagers,['primary@example.test','test@example.test']);
 const {job}=await post('claim','primary@example.test',{supportsInspect:true});
 assert.equal(job.action,'inspect');
 assert.equal(await post('result','test@example.test',{...job,outcome:'inspected',snapshot:{members:[],free:5}}),409);
 const snap={free:3,members:[{email:'member@example.test',state:'joined'},{email:'pending@example.test',state:'invited'}]};
 assert.deepEqual(await post('result','primary@example.test',{...job,outcome:'inspected',snapshot:snap}),{state:'inspected'});
 assert.match((await cmd('/invitecheckall member@example.test')).message,/primary@example.test · <b>JOINED/);
 assert.match((await cmd('/invitecheckall pending@example.test')).message,/primary@example.test · <b>INVITED/);
 assert.equal(data.youtubeFamilyInvites.length,0);assert.equal(data.youtubeFamilyManagers[0].initialUsed,0);assert.deepEqual(data.ledger,[]);
});

test('Family group and bulk screens emit native rich tables with supported button types',async()=>{
 const token='test-family-worker-token-for-regression',old=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
 process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const commands=new Map(),routes=new Map(),actions=new Map(),calls=[];
 const order={id:'YT1234',type:'family',status:'Pending Review',items:[{id:'i1',email:'pending@example.test',status:'Pending Review'}]};
 const data={youtubeRequests:[order],ledger:[]};
 try{mount({data,requireAdmin:async ctx=>ctx.from.id===1,save:async()=>{},updateParent:()=>{},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),action:(n,h)=>actions.set(n,h),telegram:{sendMessage:async()=>{},callApi:async(method,payload)=>{calls.push({method,payload});return {message_id:9};}}}});}
 finally{if(old===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=old;}
 let last;
 const base={from:{id:1},chat:{id:1,type:'private'},reply:async(message,opts)=>{last=opts;}};
 async function cmd(text){await commands.get(text.split(' ')[0].slice(1))({...base,message:{text}});}
 async function click(button){const match=button.callback_data.match(/^yfp:([a-f0-9-]{36})$/);assert.ok(match);const action=[...actions.entries()].find(([key])=>key instanceof RegExp&&key.test(button.callback_data))[1];await action({...base,match,callbackQuery:{message:{message_id:9}},answerCbQuery:async()=>{}});}
 async function post(route,body={}){let result;await routes.get('/api/youtube-family/'+route)({body:{manager:'primary@example.test',...body},get:()=> 'Bearer '+token},{set(){},json(v){result=v},sendStatus(v){result=v}});return result;}
 await cmd('/invitemanager primary@example.test 0');
 await cmd('/invitecheckall member@example.test');
 const {job}=await post('claim',{supportsInspect:true});
 await post('result',{...job,outcome:'inspected',snapshot:{free:3,members:[{email:'member@example.test',state:'joined'},{email:'pending@example.test',state:'invited'}]}});
 await cmd('/invite');await click(last.reply_markup.inline_keyboard[0][0]);
 const overview=calls.at(-1).payload.rich_message.blocks;
 assert.equal(overview.find(b=>b.type==='table').cells[0].length,3);
 assert.match(JSON.stringify(overview),/🇧🇩/);
 const managerLink=overview.flatMap(b=>Array.isArray(b.text)?b.text:[]).find(t=>t?.button?.text==='primary@example.test').button;
 assert.equal(managerLink.style,'link');
 await click(managerLink);
 const blocks=calls.at(-1).payload.rich_message.blocks;
 const tables=blocks.filter(b=>b.type==='table');
 assert.equal(tables[0].cells[0].length,3);
 assert.equal(tables[0].cells[0][0].text[2].button.style,'success');
 assert.equal(tables.length,2);
 assert.equal(tables[1].is_bordered,true);
 assert.equal(tables[1].cells.length,2);
 assert.ok(tables[1].cells.every(row=>row.length===1));
 assert.equal(tables[1].cells[1][0].text[2].button.style,'primary');
 assert.deepEqual(tables[1].cells[0][0].text[2].button.disabled,{});
 assert.equal(blocks.filter(b=>b.type==='divider').length,0);
 assert.ok(blocks.some(b=>b.type==='paragraph'&&b.text?.type==='superscript'&&b.text.text.includes('🇧🇩')));
 assert.doesNotMatch(JSON.stringify(blocks),/🟩|🟦|⬜/);
 for(const cell of tables[0].cells[0].slice(0,2)){
   assert.ok(cell.text[2].button.callback_data);
   assert.equal(cell.text[2].button.disabled,undefined);
 }
 assert.equal(tables[0].cells[0][2].text[2].button.callback_data,undefined);
 assert.deepEqual(tables[0].cells[0][2].text[2].button.disabled,{});
 assert.match(JSON.stringify(blocks),/✓ VERIFIED/);
 await click(tables[0].cells[0][1].text[2].button);
 const filtered=calls.at(-1).payload.rich_message.blocks;
 assert.match(JSON.stringify(filtered),/pending@example.test/);
 assert.doesNotMatch(JSON.stringify(filtered),/member@example.test/);

 const detailNav=blocks.flatMap(b=>Array.isArray(b.text)?b.text:[]).filter(t=>t?.button).map(t=>t.button);
 await click(detailNav.find(b=>b.text.includes('Check Google')));
 const loading=calls.at(-1).payload.rich_message.blocks;
 assert.match(JSON.stringify(loading),/Waiting for Google Worker/);
 assert.match(JSON.stringify(loading),/Checking Google/);
 assert.match(JSON.stringify(loading),/STEP 0\/4/);
 assert.doesNotMatch(JSON.stringify(loading),/🟩|🟦|⬜/);
 assert.ok(loading.some(b=>b.type==='paragraph'&&b.text?.type==='superscript'&&b.text.text.includes('STEP 0/4')));
 assert.doesNotMatch(JSON.stringify(loading),/View result/);
 const refresh=(await post('claim',{supportsInspect:true})).job;
 assert.equal(data.youtubeFamilyManagers[0].groupInspection.id,refresh.id);
 assert.deepEqual(await post('progress',{...refresh,stage:'member',current:2,total:4}),{ok:true});
 assert.equal(await post('progress',{...refresh,stage:'member',current:6,total:4}),400);
 await post('result',{...refresh,outcome:'inspected',snapshot:{free:3,members:[{email:'member@example.test',state:'joined'},{email:'pending@example.test',state:'invited'}]}});
 assert.equal(data.youtubeFamilyManagers[0].groupInspection,undefined);
 await cmd('/invite');await click(last.reply_markup.inline_keyboard[1][0]);
 const bulk=calls.at(-1).payload.rich_message.blocks;
 const cell=bulk.find(b=>b.type==='table').cells[0][1].text.button;
 await click(cell);
 const selected=calls.at(-1).payload.rich_message.blocks;
 assert.equal(selected.find(b=>b.type==='table').cells[0][1].text.button.style,'success');
 assert.ok(selected.find(b=>b.type==='buttons').buttons.every(b=>typeof b.callback_data==='string'));
 assert.equal(data.youtubeFamilyInvites.length,0);
 assert.deepEqual(data.ledger,[]);
});

test('two complete test scans release only absent uncertain capacity and keep duplicate protection',async()=>{
 const sandbox=require('../lib/sandbox-reseller'),token='test-family-worker-token-for-regression';
 const previous=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const commands=new Map(),routes=new Map();
 const email='test@example.test',now=Date.now(),run='repeat-test';
 const old={id:'YTOLD',type:'family',sandbox:true,isTest:true,resellerId:sandbox.UID,customerId:sandbox.UID,source:'reseller_telegram',price:100,status:'Pending Review',createdAt:new Date(now-120000).toISOString(),autoFamilyRun:run,items:[{id:'old',email:'absent@example.test',status:'Pending Review'}]};
 const next={...old,id:'YTNEW',createdAt:new Date(now-1000).toISOString(),items:[{id:'new',email:'next@example.test',status:'Pending Review'}]};
 const review={id:'oldjob',orderId:old.id,itemId:'old',email:'absent@example.test',manager:email,source:'sandbox_live',testRun:run,state:'review',reason:'RESULT_UNKNOWN',resultAt:now-90000};
 const sent=['one','two'].map(n=>({id:n,orderId:'YTDELIVERED',itemId:n,email:n+'@example.test',manager:email,source:'sandbox_live',state:'sent'}));
 const data={youtubeFamilyManagers:[{email,initialUsed:2,testOnly:true}],youtubeFamilyInvites:[...sent,review],youtubeRequests:[old,next],resellers:{[sandbox.UID]:{active:true,creditAuthorized:true,youtubeFamilyLiveTest:{enabled:true,repeat:true,manager:email,run,since:now-180000,adminChatId:1}}},ledger:[old,next].map(o=>({orderId:o.id,resellerId:sandbox.UID,type:'SALE_DUE',debit:100,sandbox:true,isTest:true}))};
 try{mount({data,requireAdmin:async()=>true,save:async()=>{},updateParent:()=>{},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),telegram:{sendMessage:async()=>{}}}});}
 finally{if(previous===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=previous;}
 const post=async(route,body={})=>{let out;await routes.get('/api/youtube-family/'+route)({body:{manager:email,...body},get:()=> 'Bearer '+token},{set(){},json(v){out=v},sendStatus(v){out=v}});return out;};
 const cmd=async(text)=>{await commands.get(text.split(' ')[0].slice(1))({from:{id:1},chat:{id:1,type:'private'},message:{text},reply:async()=>{}});};
 const snapshot={free:1,members:[{email:'one@example.test',state:'invited'},{email:'two@example.test',state:'invited'},{email:'member1@example.test',state:'joined'},{email:'member2@example.test',state:'joined'}]};
 const cap={free:1,emails:['one@example.test','two@example.test']};
 const first=(await post('claim',{supportsInspect:true,capacity:cap})).job;
 assert.equal(first.action,'inspect');
 assert.equal((await post('result',{...first,outcome:'inspected',snapshot})).state,'inspected');
 assert.ok(review.reviewAbsentAt);assert.equal(review.reviewCapacityReleasedAt,undefined);
 review.reviewAbsentAt-=16000;
 await cmd('/invitecheckall next@example.test');
 const second=(await post('claim',{supportsInspect:true,capacity:cap})).job;
 assert.equal(second.action,'inspect');
 assert.equal((await post('result',{...second,outcome:'inspected',snapshot})).state,'inspected');
 assert.ok(review.reviewCapacityReleasedAt);assert.equal(review.state,'review');
 assert.equal(old.items[0].status,'Pending Review');
 const claim=(await post('claim',{supportsInspect:true,capacity:cap})).job;
 assert.equal(claim.email,'next@example.test');
 assert.equal(data.youtubeFamilyInvites.filter(j=>j.email===review.email).length,1);
 assert.equal(data.ledger.length,2);
});

test('bound production managers receive overflow in registration order, never test or unbound accounts',async()=>{
 const token='test-family-worker-token-for-regression',previous=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
 process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const routes=new Map(),primary='primary@example.test',second='second@example.test',third='third@example.test',unbound='unbound@example.test',sandbox='test@example.test';
 const data={youtubeRequests:[],ledger:[],resellers:{'12345':{active:true,creditAuthorized:true,youtubeFamilyAuto:{enabled:true,since:Date.now()-60000,adminChatId:1}}},youtubeFamilyManagers:[{email:primary,initialUsed:5},{email:unbound,initialUsed:0},{email:second,initialUsed:4},{email:sandbox,initialUsed:0,testOnly:true},{email:third,initialUsed:0}],youtubeFamilyInvites:[]};
 const make=(id)=>{const o={id,type:'family',resellerId:'12345',customerId:'12345',source:'reseller_telegram',price:100,status:'Pending Review',createdAt:new Date().toISOString(),items:[{id:id+'-1',email:id.toLowerCase()+'@example.test',status:'Pending Review'}]};data.youtubeRequests.push(o);data.ledger.push({orderId:id,resellerId:'12345',type:'SALE_DUE',debit:100});return o;};
 try{mount({data,requireAdmin:async()=>true,save:async()=>{},updateParent:()=>{},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:()=>{},telegram:{sendMessage:async()=>{}}}});}
 finally{if(previous===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=previous;}
 const post=async(route,manager,body={})=>{let out;await routes.get('/api/youtube-family/'+route)({body:{manager,...body},get:()=> 'Bearer '+token},{set(){},json(v){out=v},sendStatus(v){out=v}});return out;};
 const one=make('YTONE'),two=make('YTTWO');
 const options=await post('manager-options',primary);assert.ok(options.managers.some(m=>m.email===second&&!m.testOnly));
 const boundManagers=[primary,second,third,sandbox];
 const routing=await post('routing',primary,{boundManagers});
 assert.equal(routing.primaryPending,false);
 assert.deepEqual(routing.productionManagers,[primary,second,third]);
 assert.deepEqual(routing.workManagers,[second,third]);
 assert.deepEqual(data.youtubeFamilyInvites.map(j=>j.manager),[second,third]);
 // A real full group was discovered after reserving a slot. No Send has
 // been dispatched: transfer only this queued auto job on the next poll.
 const blocked=await post('claim',second,{capacity:{free:0,emails:[]}});
 assert.equal(blocked.job,null);
 assert.equal(data.youtubeFamilyManagers.find(m=>m.email===second).initialUsed,5);
 await post('routing',primary,{boundManagers});
 assert.equal(data.youtubeFamilyInvites.find(j=>j.orderId===one.id).manager,third);
 assert.equal(data.youtubeFamilyInvites.find(j=>j.orderId===two.id).manager,third);
 assert.equal(data.youtubeFamilyInvites.length,2);
 const job=(await post('claim',third,{capacity:{free:5,emails:[]}})).job;
 assert.ok(job);assert.equal(await post('result',second,{...job,outcome:'sent'}),409);
 assert.equal(data.ledger.length,2);
});

test('mixed manual and auto delivery updates previously tracked admin and owner cards',async()=>{
 const token='test-family-worker-token-for-regression',previous=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const commands=new Map(),routes=new Map(),calls=[];
 const order={id:'YT9999',type:'family',status:'In Progress',resellerId:'12345',customerId:'12345',source:'reseller_telegram',price:80,createdAt:new Date().toISOString(),items:[{id:'A',email:'one@example.test',status:'Completed'},{id:'B',email:'two@example.test',status:'Pending Review'}],telegramMessages:[{kind:'youtube_invite_progress',chatId:'1',messageId:11,scope:'order'},{kind:'youtube_invite_progress',chatId:'12345',messageId:12,scope:'order'}]};
 const at=Date.now()-1000;
 const data={youtubeRequests:[order],resellers:{'12345':{active:true,creditAuthorized:true,youtubeFamilyAuto:{enabled:true,since:0,adminChatId:1}}},ledger:[{orderId:order.id,resellerId:'12345',type:'SALE_DUE',debit:80}],youtubeFamilyManagers:[{email:'main@example.test',initialUsed:0}],youtubeFamilyInvites:[{id:'J1',orderId:order.id,itemId:'A',email:'one@example.test',manager:'main@example.test',state:'sent',source:'manual',adminChatId:1,createdAt:at,resultAt:at},{id:'J2',orderId:order.id,itemId:'B',email:'two@example.test',manager:'main@example.test',state:'sending',source:'auto',adminChatId:1,createdAt:at,claimedAt:at,claim:'proof'}]};
 try{mount({data,requireAdmin:async ctx=>ctx.from.id===1,save:async()=>{},updateParent:o=>o.status=o.items.every(i=>i.status==='Completed')?'Completed':'In Progress',notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),telegram:{sendMessage:async()=>{},callApi:async(method,payload)=>{calls.push({method,payload});return {message_id:99};}}}});}finally{if(previous===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=previous;}
 let result;
 await routes.get('/api/youtube-family/result')({body:{manager:'main@example.test',id:'J2',claim:'proof',outcome:'sent'},get:()=> 'Bearer '+token},{set(){},json(x){result=x},sendStatus(x){result=x}});
 assert.deepEqual(result,{state:'sent'});
 for(let n=0;n<100&&calls.length<2;n++)await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls.filter(x=>x.method==='editMessageText').map(x=>x.payload.message_id).sort(),[11,12]);
 assert.ok(calls.every(x=>JSON.stringify(x.payload.rich_message).includes('Invited emails · 2/2')));
 assert.equal(order.status,'Completed');assert.equal(data.ledger.length,1);
 calls.length=0;let response;
 await commands.get('inviteprogress')({from:{id:1},chat:{id:1,type:'private'},message:{text:'/inviteprogress YT9999'},reply:async x=>{response=x}});
 assert.match(response,/Verified progress card refreshed/);assert.equal(calls.filter(x=>x.method==='sendRichMessage').length,0);assert.equal(calls.length,2);
});

test('dashboard registration defaults to five free slots and Google corrects manual estimates before claim',async()=>{
 const token='test-family-worker-token-for-regression',previous=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const routes=new Map(),primary='primary@example.test',target='new@example.test',other='other@example.test';
 const data={youtubeRequests:[],youtubeFamilyInvites:[],youtubeFamilyManagers:[{email:primary,initialUsed:5},{email:'test@example.test',initialUsed:0,testOnly:true}]};
 try{mount({data,requireAdmin:async()=>true,save:async()=>{},updateParent:()=>{},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:()=>{},telegram:{sendMessage:async()=>{}}}});}
 finally{if(previous===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=previous;}
 const post=async(route,manager,body={})=>{let out;await routes.get('/api/youtube-family/'+route)({body:{manager,...body},get:()=> 'Bearer '+token},{set(){},json(v){out=v},sendStatus(v){out=v}});return out;};
 assert.equal(await post('manager-register','test@example.test',{target}),403);
 assert.equal(await post('manager-register',primary,{target,usedSlots:6}),400);
 assert.deepEqual(await post('manager-register',primary,{target}),{registered:true,testOnly:false});
 const account=data.youtubeFamilyManagers.find(m=>m.email===target);
 assert.equal(account.initialUsed,0);
 assert.equal(account.autoCapacity,true);
 assert.deepEqual(await post('manager-register',primary,{target,usedSlots:5}),{registered:false,testOnly:false});
 assert.equal(account.initialUsed,0);
 assert.deepEqual(await post('manager-register',primary,{target:other,usedSlots:2}),{registered:true,testOnly:false});
 assert.equal(data.youtubeFamilyManagers.find(m=>m.email===other).initialUsed,2);
 const scan=(await post('claim',target,{supportsInspect:true})).job;
 assert.equal(scan.action,'inspect');
 assert.equal((await post('result',target,{...scan,outcome:'inspected',snapshot:{free:0,members:Array.from({length:5},(_,i)=>({email:'member'+i+'@example.test',state:'joined'}))}})).state,'inspected');
 assert.equal(account.initialUsed,5);
 assert.equal((await post('claim',target,{supportsInspect:true})).job,null);
 // A logged-out full group must not wake automatically or accept a
 // partial capacity hint. A targeted admin verification can reopen it.
 assert.ok(account.verifiedFullAt);
 await post('claim',target,{supportsInspect:true,capacity:{free:3,emails:[]}});
 assert.equal(account.initialUsed,5);
 assert.ok(account.verifiedFullAt);
 await post('manual-verified',target);
 const recheck=(await post('claim',target,{supportsInspect:true})).job;
 assert.equal(recheck.action,'inspect');
 await post('result',target,{...recheck,outcome:'inspected',snapshot:{free:3,members:Array.from({length:2},(_,i)=>({email:'member'+i+'@example.test',state:'joined'}))}});
 assert.equal(account.verifiedFullAt,undefined);
 assert.equal(account.initialUsed,2);
 await post('claim',other,{supportsInspect:true,capacity:{free:5,emails:[]}});
 assert.equal(data.youtubeFamilyManagers.find(m=>m.email===other).initialUsed,0);
});

test('ready manager claims only never-attempted stale shared production jobs with verified capacity',async()=>{
 const token='test-family-worker-token-for-regression',previous=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
 process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const commands=new Map(),routes=new Map(),rich=[];
 const now=Date.now(),old='offline@example.test',live='ready@example.test';
 const make=(id,email)=>({id,type:'family',source:'reseller_telegram',status:'Pending Review',items:[{id:id+'-1',email,status:'Pending Review'}]});
 const first=make('YT1001','first@example.test'),uncertain=make('YT1002','uncertain@example.test'),fresh=make('YT1003','fresh@example.test'),next=make('YT1004','next@example.test');
 const data={youtubeRequests:[first,uncertain,fresh,next],youtubeFamilyManagers:[{email:old,initialUsed:0},{email:live,initialUsed:0}],youtubeFamilyInvites:[{id:'old-queue',manager:old,orderId:first.id,itemId:first.items[0].id,email:first.items[0].email,source:'manual',state:'queued',createdAt:now-120000,adminChatId:1},{id:'unknown',manager:old,orderId:uncertain.id,itemId:uncertain.items[0].id,email:uncertain.items[0].email,source:'manual',state:'review',claimedAt:now-120000,createdAt:now-240000,adminChatId:1},{id:'fresh-queue',manager:old,orderId:fresh.id,itemId:fresh.items[0].id,email:fresh.items[0].email,source:'manual',state:'queued',createdAt:now,adminChatId:1}]};
 try{mount({data,save:async()=>{},requireAdmin:async()=>true,updateParent:()=>{},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),action(){},telegram:{sendMessage:async()=>{},callApi:async(method,payload)=>{rich.push({method,payload});return {message_id:100,chat:{id:1}};}}}});}
 finally{if(previous===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=previous;}
 const post=async(route,manager,body={})=>{let result;await routes.get('/api/youtube-family/'+route)({body:{manager,...body},get:()=> 'Bearer '+token},{set(){},json(x){result=x},sendStatus(x){result=x}});return result;};
 const cmd=async(text)=>commands.get(text.split(' ')[0].slice(1))({from:{id:1},chat:{type:'private',id:1},message:{text},reply:async()=>{}});
 assert.deepEqual(await post('claim',live),{job:null});
 assert.equal(data.youtubeFamilyInvites[0].manager,old);
 const result=await post('claim',live,{capacity:{free:5,emails:[]}});
 assert.equal(result.job.id,'old-queue');
 assert.equal(data.youtubeFamilyInvites[0].manager,live);
 assert.equal(data.youtubeFamilyInvites[1].state,'review');
 assert.equal(data.youtubeFamilyInvites[1].manager,old);
 assert.equal(data.youtubeFamilyInvites[2].manager,old);
 await cmd('/invite '+next.items[0].email);
 assert.equal(data.youtubeFamilyInvites.at(-1).manager,live);
 await cmd('/invitestatus YT1001');
 const card=rich.find(x=>JSON.stringify(x.payload).includes('𝗜ɴᴠɪᴛᴇ ꜱᴛᴀᴛᴜꜱ'));
 assert.equal(card.method,'sendRichMessage');
 assert.match(JSON.stringify(card.payload),/YT1001/);
 const blocks=card.payload.rich_message.blocks;
 assert.ok(JSON.stringify(blocks).includes('· ʟɪᴠᴇ ᴜᴘᴅᴀᴛᴇ'));
 assert.match(JSON.stringify(blocks),/☑\uFE0E ☑\uFE0E ☐ ☐ ☐/);
 const copy=blocks.flatMap(b=>b.cells||[]).flat().flatMap(c=>Array.isArray(c.text)?c.text:[]).find(t=>t?.button?.copy_text);
 assert.equal(copy.button.copy_text.text,'YT1001');
 assert.equal(blocks.at(-1).cells[0][0].align,'center');
 assert.ok(blocks.filter(b=>b.type==='table').every(b=>b.is_compact===true));
 assert.doesNotMatch(JSON.stringify(card.payload),/YT1002/);
});

test('login updates the original rich card and status refresh never sends a second card',async()=>{
 const token='test-family-worker-token-for-regression',previous=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
 process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const commands=new Map(),routes=new Map(),actions=new Map(),calls=[],alerts=[];
 const email='manager@example.test',data={youtubeRequests:[],youtubeFamilyManagers:[{email,initialUsed:0}]};
 let rejectEdit=false;
 try{mount({data,save:async()=>{},requireAdmin:async()=>true,updateParent:()=>{},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),action:(n,h)=>actions.set(n,h),telegram:{sendMessage:async()=>{throw Error('unexpected fallback')},callApi:async(method,payload)=>{calls.push({method,payload});if(rejectEdit&&method==='editMessageText')throw Error("400 message can't be edited");return {message_id:42,chat:{id:1}};}}}});}
 finally{if(previous===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=previous;}
 const base={from:{id:1},chat:{id:1,type:'private'},reply:async()=>{throw Error('unexpected reply')}};
 const cmd=async(text)=>commands.get(text.split(' ')[0].slice(1))({...base,message:{text}});
 const post=async(route,body)=>{let result;await routes.get('/api/youtube-family/'+route)({body:{manager:email,...body},get:()=> 'Bearer '+token},{set(){},json(x){result=x},sendStatus(x){result=x}});return result;};
 await cmd('/ytlink '+email);
 const req=data.youtubeFamilyManagers[0].loginRequest;
 assert.equal(req.messageId,42);
 assert.equal(calls[0].method,'sendRichMessage');
 assert.equal((await post('login-result',{id:req.id,state:'verified'})).ok,true);
 assert.equal(calls[1].method,'editMessageText');
 assert.equal(calls[1].payload.message_id,42);
 assert.match(JSON.stringify(calls[1].payload),/ᴠᴇʀɪꜰɪᴇᴅ/);
 await cmd('/invitestatus');
 const card=calls.at(-1),buttons=card.payload.rich_message.blocks.filter(b=>b.type==='buttons').flatMap(b=>b.buttons);
 const refresh=buttons.find(b=>b.text.includes('ʀᴇꜰʀᴇꜱʜ'));
 const click=async()=>{const match=refresh.callback_data.match(/^yfp:([a-f0-9-]{36})$/);const handler=[...actions.entries()].find(([key])=>key instanceof RegExp&&key.test(refresh.callback_data))[1];await handler({...base,match,callbackQuery:{message:{message_id:42}},answerCbQuery:async(...args)=>alerts.push(args)});};
 await click();
 assert.equal(calls.at(-1).method,'editMessageText');
 assert.equal(calls.at(-1).payload.message_id,42);
 rejectEdit=true;await click();
 assert.equal(calls.filter(c=>c.method==='sendRichMessage').length,2);
 assert.equal(alerts.at(-1)[1].show_alert,true);
});

test('explicit login receipts are separate per request, receive only matching capacity, and member view preserves receipts',async()=>{
 const token='test-family-worker-token-for-regression',previous=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
 process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const commands=new Map(),routes=new Map(),actions=new Map(),calls=[];
 const a='first@example.test',b='second@example.test';
 const data={youtubeRequests:[],youtubeFamilyManagers:[{email:a,initialUsed:0},{email:b,initialUsed:0}]};
 let messageId=100;
 try{mount({data,save:async()=>{},requireAdmin:async ctx=>ctx.from.id===1,updateParent:()=>{},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),action:(n,h)=>actions.set(n,h),telegram:{callApi:async(method,payload)=>{calls.push({method,payload});return {message_id:method==='sendRichMessage'?++messageId:payload.message_id,chat:{id:1}};}}}});}
 finally{if(previous===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=previous;}
 const base={from:{id:1},chat:{id:1,type:'private'},reply:async()=>{throw Error('unexpected reply')}};
 const cmd=async text=>commands.get('ytlink')({...base,message:{text}});
 const post=async(route,manager,body={})=>{let result;await routes.get('/api/youtube-family/'+route)({body:{manager,...body},get:()=> 'Bearer '+token},{set(){},json(x){result=x},sendStatus(x){result=x}});return result;};
 async function login(manager){
  await cmd('/ytlink '+manager);
  const q=data.youtubeFamilyManagers.find(m=>m.email===manager).loginRequest;
  assert.equal((await post('login-result',manager,{id:q.id,state:'verified'})).ok,true);
  assert.match(JSON.stringify(calls.at(-1).payload),/Checking Google Family capacity/);
  return q;
 }
 const one=await login(a),two=await login(b);
 assert.notEqual(one.messageId,two.messageId);
 const scan=(await post('claim',a,{supportsInspect:true})).job;
 assert.equal(scan.action,'inspect');
 const snapshot={free:3,members:[{email:'joined@example.test',state:'joined'},{email:'invited@example.test',state:'invited'}]};
 assert.equal(await post('result',b,{id:scan.id,claim:scan.claim,outcome:'inspected',snapshot}),409);
 assert.equal((await post('result',a,{id:scan.id,claim:scan.claim,outcome:'inspected',snapshot})).state,'inspected');
 assert.equal(calls.at(-1).payload.message_id,one.messageId);
 assert.equal(one.capacitySummary.joined,1);assert.equal(one.capacitySummary.invited,1);assert.equal(one.capacitySummary.available,3);
 assert.equal(two.capacityState,'pending');
 const card=calls.at(-1).payload.rich_message.blocks;
 const view=card.filter(x=>x.type==='buttons').flatMap(x=>x.buttons).find(x=>x.callback_data==='ytfl:'+one.id);
 assert.ok(view);
 const third=await login(a);
 assert.notEqual(third.messageId,one.messageId);
 assert.equal(data.youtubeFamilyManagers[0].loginHistory[0].id,one.id);
 const handler=[...actions].find(([k])=>k instanceof RegExp&&k.test(view.callback_data))[1];
 await handler({...base,match:view.callback_data.match(/^ytfl:([a-f0-9-]{36})$/),callbackQuery:{message:{message_id:one.messageId}},answerCbQuery:async()=>{}});
 assert.equal(calls.at(-1).method,'sendRichMessage');
 assert.match(JSON.stringify(calls.at(-1).payload),/joined@example.test/);
 const secondScan=(await post('claim',b,{supportsInspect:true})).job;
 assert.equal((await post('result',b,{id:secondScan.id,claim:secondScan.claim,outcome:'inspected',snapshot:{free:0,members:[{email:'unknown@example.test',state:'unknown'}]}})).state,'inspected');
 assert.equal(calls.at(-1).payload.message_id,two.messageId);
 assert.equal(two.capacitySummary.complete,false);assert.equal(two.capacitySummary.unknown,5);
 assert.match(JSON.stringify(calls.at(-1).payload),/Partial result/);
 assert.equal(calls.filter(x=>x.method==='sendRichMessage').length,4);
});

test('production capacity mismatch requests full inspection and releases only absent sent slot while preserving history',async()=>{
 const token='test-family-worker-token-for-regression',old=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const manager='primary@example.test',routes=new Map(),now=Date.now();
 const historic=Array.from({length:5},(_,i)=>({id:'old-'+i,orderId:'OLD-'+i,itemId:'item-'+i,email:'old'+i+'@example.test',manager,state:'sent',source:'auto',resultAt:now-86400000}));
 const order={id:'YT8524',type:'family',deliveryMode:'Auto',source:'reseller_telegram',resellerId:'12345',customerId:'12345',price:100,status:'Pending Review',createdAt:new Date(now).toISOString(),items:[{id:'fresh-item',email:'fresh@example.test',status:'Pending Review'}]};
 const data={youtubeRequests:[order],youtubeFamilyInvites:historic.slice(),youtubeFamilyManagers:[{email:manager,initialUsed:0,autoCapacity:true}],resellers:{'12345':{active:true,creditAuthorized:true,youtubeFamilyAuto:{enabled:true,since:now-60000,adminChatId:1}}},ledger:[{orderId:order.id,resellerId:'12345',type:'SALE_DUE',debit:100}]};
 try{mount({data,requireAdmin:async()=>true,save:async()=>{},updateParent:o=>{o.status='Completed'},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:()=>{},telegram:{sendMessage:async()=>{}}}});}
 finally{if(old===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=old;}
 const post=async(route,body={})=>{let out;await routes.get('/api/youtube-family/'+route)({body:{manager,...body},get:()=> 'Bearer '+token},{set(){},json(v){out=v},sendStatus(v){out=v}});return out;};
 const capacity={free:1,emails:historic.slice(0,4).map(j=>j.email)};
 const scan=(await post('claim',{capacity,supportsInspect:true})).job;
 assert.equal(scan.action,'inspect');
 assert.equal(data.youtubeFamilyInvites.length,5);assert.ok(historic.every(j=>!j.googleCapacityReleasedAt));
 // A partial scan cannot release capacity.
 await post('result',{...scan,outcome:'inspected',snapshot:{free:1,members:capacity.emails.slice(0,3).map(email=>({email,state:'joined'}))}});
 assert.ok(historic.every(j=>!j.googleCapacityReleasedAt));assert.equal(data.youtubeFamilyInvites.length,5);
 // Simulate process restart to clear the in-memory scan cooldown; no history changes.
 process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 try{mount({data,requireAdmin:async()=>true,save:async()=>{},updateParent:o=>{o.status='Completed'},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:()=>{},telegram:{sendMessage:async()=>{}}}});}
 finally{if(old===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=old;}
 const again=(await post('claim',{capacity,supportsInspect:true})).job;assert.equal(again.action,'inspect');
 await post('result',{...again,outcome:'inspected',snapshot:{free:1,members:capacity.emails.map(email=>({email,state:'joined'}))}});
 assert.equal(historic[4].state,'sent');assert.ok(historic[4].googleCapacityReleasedAt);
 assert.ok(historic.slice(0,4).every(j=>!j.googleCapacityReleasedAt));
 assert.equal(data.youtubeFamilyInvites.length,6);assert.equal(data.youtubeFamilyInvites[5].state,'queued');
 const delivery=(await post('claim',{capacity,supportsInspect:true})).job;
 assert.equal(delivery.email,'fresh@example.test');assert.equal(data.ledger.length,1);
 await post('result',{...delivery,outcome:'sent'});assert.equal(order.items[0].status,'Completed');
 assert.equal(historic[4].state,'sent');assert.equal(data.ledger.length,1);
});

test('manager verification hold survives restart, blocks claims and routing, and never transfers held reservations',async()=>{
 const token='test-family-worker-token-verification-hold',old=process.env.YOUTUBE_FAMILY_WORKER_TOKEN,now=Date.now(),manager='held@example.test',other='ready@example.test';
 const item={id:'i1',email:'recipient@example.test',status:'Pending Review'},order={id:'YT6012',type:'family',status:'Pending Review',items:[item]},job={id:'j1',manager,email:item.email,orderId:order.id,itemId:item.id,state:'queued',source:'manual',createdAt:now-180000};
 const data={youtubeRequests:[order],youtubeFamilyManagers:[{email:manager,initialUsed:0},{email:other,initialUsed:0}],youtubeFamilyInvites:[job]},routes=new Map(),commands=new Map();
 const setup=()=>{process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;try{mount({data,save:async()=>{},requireAdmin:async()=>true,updateParent:()=>{},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),telegram:{sendMessage:async()=>{}}}});}finally{if(old===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=old;}};
 const post=async(route,who=manager,body={})=>{let out;await routes.get('/api/youtube-family/'+route)({body:{manager:who,...body},get:()=> 'Bearer '+token},{set(){},json(v){out=v},sendStatus(v){out=v}});return out;};
 setup();
 await post('routing-feedback',manager,{target:manager,reason:'LOGIN_PENDING'});
 assert.equal(data.youtubeFamilyManagers[0].deliveryHold,undefined);
 await post('routing-feedback',manager,{target:manager,reason:'VERIFICATION_REQUIRED'});
 assert.equal(data.youtubeFamilyManagers[0].deliveryHold.reason,'GOOGLE_VERIFICATION_REQUIRED');
 setup();
 const route=await post('routing',manager,{boundManagers:[manager,other]});
 assert.equal(route.primaryPending,false);assert.deepEqual(route.heldManagers,[manager]);assert.ok(!route.standbyManagers.includes(manager));
 assert.equal((await post('claim',manager)).job,null);
 assert.equal((await post('claim',other,{capacity:{free:5,emails:[]}})).job,null);
 assert.equal(job.manager,manager);assert.equal(job.state,'queued');assert.equal(item.status,'Pending Review');
 let reply;await commands.get('ytresume')({from:{id:1},chat:{id:1,type:'private'},message:{text:'/ytresume '+manager+' confirmed'},reply:async s=>{reply=s;}});
 assert.match(reply,/First finish Google verification/);assert.ok(data.youtubeFamilyManagers[0].deliveryHold);
});

test('verified full group stays dormant after restart, targeted fresh scan can reopen it; verification auto-recovers but restriction remains',async()=>{
 const token='test-family-worker-token-manager-lifecycle',old=process.env.YOUTUBE_FAMILY_WORKER_TOKEN,manager='full@example.test',other='other@example.test',routes=new Map(),commands=new Map();
 const account={email:manager,initialUsed:0},data={youtubeFamilyManagers:[account,{email:other,initialUsed:0}],youtubeRequests:[],youtubeFamilyInvites:[]};
 const setup=()=>{process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;try{mount({data,save:async()=>{},requireAdmin:async()=>true,updateParent:()=>{},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),telegram:{sendMessage:async()=>{}}}});}finally{if(old===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=old;}};
 const post=async(route,body={})=>{let out;await routes.get('/api/youtube-family/'+route)({body:{manager,...body},get:()=> 'Bearer '+token},{set(){},json(v){out=v},sendStatus(v){out=v}});return out;};
 const members=Array.from({length:5},(_,i)=>({email:'member'+i+'@example.test',state:'joined'}));
 setup();
 assert.equal((await post('claim',{capacity:{free:0,emails:members.map(m=>m.email)}})).job,null);
 assert.ok(account.verifiedFullAt);
 setup();
 let route=await post('routing',{boundManagers:[manager,other]});
 assert.deepEqual(route.verifiedFullManagers,[manager]);assert.ok(!route.standbyManagers.includes(manager));assert.equal(route.primaryPending,false);
 assert.equal((await post('claim',{capacity:{free:1,emails:members.slice(0,4).map(m=>m.email)}})).job,null);
 assert.ok(account.verifiedFullAt);
 await post('manual-verified');let scan=(await post('claim',{supportsInspect:true})).job;
 assert.equal(scan.action,'inspect');
 await post('result',{...scan,outcome:'inspected',snapshot:{free:1,members:members.slice(0,4)}});
 assert.equal(account.verifiedFullAt,undefined);
 await post('routing-feedback',{target:manager,reason:'VERIFICATION_REQUIRED'});assert.ok(account.deliveryHold);
 await post('manual-verified');scan=(await post('claim',{supportsInspect:true})).job;
 await post('result',{...scan,outcome:'inspected',snapshot:{free:1,members:members.slice(0,4)}});
 assert.equal(account.deliveryHold,undefined);
 account.deliveryHold={reason:'GOOGLE_SEND_ELIGIBILITY_OR_CAPACITY',at:Date.now()};
 await post('manual-verified');scan=(await post('claim',{supportsInspect:true})).job;
 await post('result',{...scan,outcome:'inspected',snapshot:{free:1,members:members.slice(0,4)}});
 assert.equal(account.deliveryHold.reason,'GOOGLE_SEND_ELIGIBILITY_OR_CAPACITY');
 assert.equal((await post('claim')).job,null);
});

test('last complete Google member result is durable and failed or partial checks cannot erase it',async()=>{
 const token='test-family-worker-token-snapshot-persist',old=process.env.YOUTUBE_FAMILY_WORKER_TOKEN,manager='manager@example.test',routes=new Map(),commands=new Map();
 const account={email:manager,initialUsed:0},data={youtubeFamilyManagers:[account],youtubeRequests:[],youtubeFamilyInvites:[]};
 let stored;
 const setup=()=>{process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;try{mount({data,save:async()=>{stored=JSON.parse(JSON.stringify(data));},requireAdmin:async()=>true,updateParent:()=>{},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),telegram:{sendMessage:async()=>{}}}});}finally{if(old===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=old;}};
 const post=async(route,body={})=>{let out;await routes.get('/api/youtube-family/'+route)({body:{manager,...body},get:()=> 'Bearer '+token},{set(){},json(v){out=v},sendStatus(v){out=v}});return out;};
 const check=async(snapshot)=>{await commands.get('invitecheckall')({from:{id:1},chat:{id:1,type:'private'},message:{text:'/invitecheckall member@example.test'},reply:async()=>{}});const scan=(await post('claim',{supportsInspect:true})).job;assert.equal(scan.action,'inspect');return post('result',{...scan,outcome:'inspected',snapshot});};
 setup();
 const members=[{email:'member@example.test',state:'invited'}];
 await check({free:4,members});
 const original=JSON.parse(JSON.stringify(account.lastVerifiedGroupSnapshot));
 assert.deepEqual(original.members,members);assert.equal(original.free,4);assert.ok(original.at);
 assert.deepEqual(stored.youtubeFamilyManagers[0].lastVerifiedGroupSnapshot,original);
 setup();
 await check({free:null,members:[]});
 assert.deepEqual(account.lastVerifiedGroupSnapshot,original);
 await check({free:4,members:[{email:'member@example.test',state:'joined'}]});
 assert.equal(account.lastVerifiedGroupSnapshot.members[0].state,'joined');
 assert.equal(stored.youtubeFamilyManagers[0].lastVerifiedGroupSnapshot.members[0].state,'joined');
});

test('independent admin invite and cancellation create no sale, order or ledger changes',async()=>{
 const token='test-family-worker-token-for-regression',previous=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
 process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const commands=new Map(),routes=new Map(),notices=[];
 const data={orders:[{id:'EH1000',status:'Completed',price:150}],youtubeRequests:[],ledger:[{id:'L1',amount:150}]};
 const before=JSON.stringify([data.orders,data.youtubeRequests,data.ledger]);
 try{mount({data,requireAdmin:async ctx=>ctx.from.id===1,save:async()=>{},updateParent:()=>assert.fail('No order update'),notifyOwner:async()=>assert.fail('No owner notice'),app:{post:(route,handler)=>routes.set(route,handler)},bot:{command:(name,handler)=>commands.set(name,handler),telegram:{sendMessage:async(_id,msg)=>notices.push(msg)}}});}
 finally{if(previous===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=previous;}
 async function cmd(text,id=1){let result;await commands.get(text.split(' ')[0].slice(1))({from:{id},chat:{id,type:'private'},message:{text},reply:async x=>{result=x}});return result;}
 async function post(route,body={}){let result;await routes.get('/api/youtube-family/'+route)({body:{manager:'manager@example.test',...body},get:()=> 'Bearer '+token},{set(){},json(x){result=x},sendStatus(x){result=x}});return result;}
 await cmd('/invitemanager manager@example.test 0');
 await cmd('/inv member@example.test',9);assert.equal((data.youtubeFamilyInvites||[]).length,0);
 const queued=await cmd('/inv member@example.test');assert.match(queued,/No order or charge created/);assert.doesNotMatch(queued,/INV-/);
 assert.match(await cmd('/inv member@example.test'),/Existing invitation/);
 assert.equal(data.youtubeFamilyInvites.length,1);
 assert.equal(data.youtubeFamilyInvites[0].source,'admin_external');
 const {job}=await post('claim');assert.equal(job.email,'member@example.test');
 assert.deepEqual(await post('result',{...job,outcome:'sent'}),{state:'sent'});
 assert.equal(JSON.stringify([data.orders,data.youtubeRequests,data.ledger]),before);
 const cancellation=await cmd('/can member@example.test');assert.match(cancellation,/cancellation queued/);assert.doesNotMatch(cancellation,/INV-/);
 const cancel=(await post('claim',{supportsCancel:true})).job;assert.equal(cancel.action,'cancel');
 assert.deepEqual(await post('result',{...cancel,outcome:'cancelled'}),{state:'cancelled'});
 assert.equal(JSON.stringify([data.orders,data.youtubeRequests,data.ledger]),before);
 assert.equal(data.youtubeFamilyInvites[0].state,'cancelled');assert.equal(data.youtubeFamilyInvites[0].adminOnlyCancellation,true);assert.ok(notices.every(x=>!x.includes(data.youtubeFamilyInvites[0].orderId)));
});

test('short invite refreshes saved full capacity on demand after manual cancellations without accounting changes',async()=>{
 const token='test-family-worker-token-for-regression',old=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const manager='manager@example.test',routes=new Map(),commands=new Map(),now=Date.now(),account={email:manager,initialUsed:2,verifiedFullAt:now-60000};
 const historic=Array.from({length:3},(_,i)=>({id:'old-'+i,orderId:'OLD-'+i,email:'old'+i+'@example.test',manager,state:'sent',source:'manual'}));
 const data={youtubeFamilyManagers:[account],youtubeFamilyInvites:historic.slice(),youtubeRequests:[],orders:[],ledger:[]};
 try{mount({data,requireAdmin:async()=>true,save:async()=>{},updateParent:()=>assert.fail('no order'),notifyOwner:async()=>assert.fail('no customer notice'),app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),telegram:{sendMessage:async()=>{}}}});}
 finally{if(old===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=old;}
 const post=async(route,body={})=>{let out;await routes.get('/api/youtube-family/'+route)({body:{manager,...body},get:()=> 'Bearer '+token},{set(){},json(v){out=v},sendStatus(v){out=v}});return out;};
 const cmd=async(text)=>{let out;await commands.get(text.split(' ')[0].slice(1))({from:{id:1},chat:{id:1,type:'private'},message:{text},reply:async v=>{out=v}});return out;};
 assert.equal((await post('routing',{boundManagers:[manager]})).inspectManagers,undefined);
 assert.match(await cmd('/inv new@example.test'),/INVITE QUEUED/);
 assert.deepEqual((await post('routing',{boundManagers:[manager]})).inspectManagers,[manager]);
 const scan=(await post('claim',{supportsInspect:true})).job;assert.equal(scan.action,'inspect');
 await post('result',{...scan,outcome:'inspected',snapshot:{free:4,members:[{email:historic[0].email,state:'invited'}]}});
 assert.equal(account.verifiedFullAt,undefined);assert.equal(account.initialUsed,0);
 assert.ok(historic[1].googleCapacityReleasedAt&&historic[2].googleCapacityReleasedAt);
 assert.equal(historic[1].state,'sent');
 const {job}=await post('claim',{supportsInspect:true,capacity:{free:4,emails:[historic[0].email]}});
 assert.equal(job.email,'new@example.test');
 await post('result',{...job,outcome:'sent'});
 assert.deepEqual(data.orders,[]);assert.deepEqual(data.ledger,[]);
 account.verifiedFullAt=Date.now();
 assert.match(await cmd('/can new@example.test'),/cancellation queued/);
 const route=await post('routing',{boundManagers:[manager]});assert.equal(route.primaryPending,true);assert.ok(!route.verifiedFullManagers?.includes(manager));
 const cancellation=(await post('claim',{supportsCancel:true})).job;assert.equal(cancellation.action,'cancel');
 await post('result',{...cancellation,outcome:'cancelled'});
 assert.deepEqual(data.ledger,[]);assert.equal(data.youtubeFamilyInvites.at(-1).state,'cancelled');
});

// A busy invitation must not cause an order or financial cancellation.
test('admin cancellation reports active invitation and preserves order and ledger', async()=>{
 const order={id:'YT6866',type:'family',status:'In Progress',items:[{id:'i1',email:'a@example.test',status:'Pending Review'}]};
 const job={id:'j1',orderId:order.id,itemId:'i1',email:'a@example.test',manager:'m@example.test',state:'sending'};
 const data={youtubeRequests:[order],youtubeFamilyInvites:[job],ledger:[]};
 const before=structuredClone({order,job,ledger:data.ledger});
 const service=mount({data,requireAdmin:async()=>true,save:async()=>{throw Error('must not save');},updateParent:()=>{},notifyOwner:async()=>{},app:{post:()=>{}},bot:{command:()=>{},telegram:{sendMessage:async()=>{}}}});
 const q=await service.prepareAdminCancellation(order.id);
 assert.equal(q.needsReview,true);assert.match(q.message,/being sent/);
 assert.deepEqual({order,job,ledger:data.ledger},before);
 await assert.rejects(service.executeOrderCancellation(order.id,'1'),/Active send/);
});

test('admin can verify and queue cancellation of a pending Google invitation without changing due',async()=>{
 const token='test-family-worker-token-for-regression',old=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
 process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 const commands=new Map(),routes=new Map();
 const order={id:'YT6867',type:'family',status:'In Progress',items:[{id:'i1',email:'pending@example.test',status:'Pending Review'}]};
 const invite={id:'j1',orderId:order.id,itemId:'i1',email:order.items[0].email,manager:'primary@example.test',state:'sent',resultAt:Date.now()-5000,source:'manual'};
 const data={youtubeRequests:[order],youtubeFamilyInvites:[invite],ledger:[]};
 let service;
 try{service=mount({data,requireAdmin:async()=>true,save:async()=>{},updateParent:()=>{},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),telegram:{sendMessage:async()=>{}}}});}
 finally{if(old===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=old;}
 await commands.get('invitemanager')({from:{id:1},chat:{id:1,type:'private'},message:{text:'/invitemanager primary@example.test 0'},reply:async()=>{}});
 const post=async(route,body)=>{let result;await routes.get('/api/youtube-family/'+route)({body:{manager:invite.manager,...body},get:()=> 'Bearer '+token},{set(){},json(v){result=v},sendStatus(v){result=v}});return result;};
 const first=await service.prepareAdminCancellation(order.id);
 assert.equal(first.needsReview,true);assert.equal(invite.state,'sent');assert.equal(order.adminHold,undefined);
 const scan=(await post('claim',{supportsInspect:true})).job;assert.equal(scan.action,'inspect');
 await post('result',{...scan,outcome:'inspected',snapshot:{free:4,members:[{email:invite.email,state:'invited'}]}});
 const preview=await service.prepareAdminCancellation(order.id);
 assert.equal(preview.resolution,true);assert.equal(invite.state,'sent');
 await assert.rejects(service.resolveAdminCancellation(order.id,'1','invalid'),/state changed/);
 const result=await service.resolveAdminCancellation(order.id,'1',preview.signature);
 assert.equal(result.resolutionPending,true);assert.equal(invite.state,'cancel_queued');assert.equal(order.adminHold.by,'1');
 assert.equal(order.status,'In Progress');assert.deepEqual(data.ledger,[]);
 assert.equal((await service.prepareAdminCancellation(order.id)).needsReview,true);
 await assert.rejects(service.executeOrderCancellation(order.id,'1'),/Active send/);
});

test('manual cancellation requires confirmation and preserves recognized advance on an undelivered Family order',async()=>{
 const order={id:'YT6868',type:'family',status:'In Progress',resellerId:'123',price:100,items:[{id:'i1',email:'a@example.test',status:'Pending Review'}]};
 const job={id:'j1',orderId:order.id,itemId:'i1',email:'a@example.test',manager:'m@example.test',state:'review',resultAt:Date.now()-600000};
 const data={youtubeRequests:[order],youtubeFamilyInvites:[job],ledger:[{type:'SALE_DUE',resellerId:'123',orderId:order.id,debit:100,credit:0},{type:'DUE_PAYMENT',resellerId:'123',debit:0,credit:150}]};
 const service=mount({data,requireAdmin:async()=>true,save:async()=>{},updateParent:()=>{},notifyOwner:async()=>{},app:{post:()=>{}},bot:{command:()=>{},telegram:{sendMessage:async()=>{}}}});
 const balance=require('../lib/delivery-due').balance;
 const before=balance(data,'123');assert.equal(before,-150);
 await assert.rejects(service.executeOrderCancellation(order.id,'1',undefined,{manual:true}),/changed/);
 const q=await service.prepareManualCancellation(order.id);assert.equal(q.amount,100);assert.equal(order.status,'In Progress');
 await service.executeOrderCancellation(order.id,'1',q.signature,{manual:true});
 assert.equal(order.status,'Cancelled');assert.equal(job.state,'cancelled');assert.equal(order.familyCancellation.manualGoogleVerified,true);assert.equal(balance(data,'123'),before);
 await assert.rejects(service.executeOrderCancellation(order.id,'1',q.signature,{manual:true}),/undelivered/);
});
