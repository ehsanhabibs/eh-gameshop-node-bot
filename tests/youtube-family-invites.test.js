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
  assert.match(await command('/invitestatus'), /first@example.test · 5\/5/);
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
