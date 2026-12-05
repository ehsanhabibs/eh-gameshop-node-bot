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
