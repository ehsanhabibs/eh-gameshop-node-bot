const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { buildPlan, mount } = require('../lib/crunchyroll-stock');

function stock() {
  return {
    id: 'STK-0400', product: 'Crunchyroll', email: 'new@example.test',
    profiles: ['Alicia', 'Bela', 'Chris', 'Drew', 'Elin'].map((profile, i) => ({ id: 'p' + i, profile, pin: '1234' }))
  };
}

test('slots use the displayed stock order and preserve names containing spaces', () => {
  const account = stock();
  assert.deepEqual(buildPlan(account, '2,4 New Name | Another Name').names, ['New Name', 'Another Name']);
  assert.deepEqual(buildPlan(account, '2,4 New Name | Another Name').targets.map(p => p.oldName), ['Bela', 'Drew']);
  assert.equal(buildPlan(account, 'all Raix Kiro Mika Sora Shio').targets.length, 5);
  const mismatch = buildPlan(account, '2 Kuro -> High Card', [], 'rename');
  assert.deepEqual(mismatch.targets[0], { profileId: 'p1', oldName: 'Bela', slot: 2, liveName: 'Kuro' });
  assert.deepEqual(mismatch.names, ['High Card']);
  assert.throws(() => buildPlan(account, '2 Alicia -> High Card', [], 'rename'), /another Stock slot/);
  assert.throws(() => buildPlan(account, '2,3 Kuro -> High Card'), /one mismatched slot/);
  assert.throws(() => buildPlan(account, '2,2 New Another'), /distinct/);
  assert.throws(() => buildPlan(account, '2 Alicia'), /distinct/);
  assert.throws(() => buildPlan(account, '2 New', [{ items: [{ stockId: account.id, stockProfileId: 'p1' }] }]), /order expiry/);
  account.profiles[1].customerLinked = true;
  assert.throws(() => buildPlan(account, '2 New'), /linked customer is active or expiry is unknown/);
  assert.throws(() => buildPlan(account, '2', [], 'remove'), /linked customer is active/);
  assert.throws(() => buildPlan(account, '2,3', [], 'remove'), /linked customer is active/);
  assert.throws(() => buildPlan(account, 'Free slot', [], 'add'), /five active profiles/);
  account.profiles[1].customerLinked = false;
  assert.deepEqual(buildPlan(account, '2 3', [], 'remove').targets.map(p => p.slot), [2, 3]);
  assert.deepEqual(buildPlan(account, '2 New Name\n4 Another Name', [], 'rename').names, ['New Name', 'Another Name']);
  assert.throws(() => buildPlan(account, '2 New Name\nAnother Name', [], 'rename'), /প্রতি লাইনে/);
  const live = buildPlan(account, 'Bela to New Name\nDrew to Another Name', [], 'rename-live', true);
  assert.equal(live.explicitLive, true);
  assert.deepEqual(live.targets.map(target => target.oldName), ['Bela', 'Drew']);
  const slots = { ...account, profiles: account.profiles.slice(0, 3) };
  assert.deepEqual(buildPlan(slots, 'New Name\nAnother Name', [], 'add').targets.map(p => p.slot), [4, 5]);
  assert.throws(() => buildPlan(slots, 'New\nAnother\nExtra', [], 'add'), /২|2টি/);
  account.profiles[1].reservedForItemId = 'crrep-test';
  assert.throws(() => buildPlan(account, '2 New'), /reserved by a profile replacement job/);
  account.profiles[1].reservedForItemId = 'order-item';
  assert.throws(() => buildPlan(account, '2 New'), /reserved for an order/);
});


test('primary profile import requires an active stock, exact new record and explicit PIN choice', () => {
  const account = { ...stock(), originalExpiry: '2099-12-31', profiles: stock().profiles.slice(0, 4) };
  const plan = buildPlan(account, 'Mother Profile | NONE', [], 'adopt');
  assert.equal(plan.mode, 'adopt');
  assert.deepEqual(plan.names, ['Mother Profile']);
  assert.equal(plan.targets[0].oldName, 'Mother Profile');
  assert.equal(plan.adoptPin, '');
  assert.equal(plan.targets[0].slot, 5);
  assert.equal(buildPlan(account, 'Mother Profile | 1234', [], 'adopt').adoptPin, '1234');
  assert.throws(() => buildPlan(account, 'Mother Profile', [], 'adopt'), /PIN/);
  assert.throws(() => buildPlan(account, 'alicia | NONE', [], 'adopt'), /already listed/);
  assert.throws(() => buildPlan({...account, originalExpiry:'2000-01-01'}, 'Mother | NONE', [], 'adopt'), /unexpired/);
  assert.throws(() => buildPlan({...account, profiles:stock().profiles}, 'Mother | NONE', [], 'adopt'), /five profiles/);
  assert.throws(() => buildPlan({...account, profiles:[{...account.profiles[0],primary:true}]}, 'Mother | NONE', [], 'adopt'), /already recorded/);
});

test('stock button and /rep share the current email and wait for verified worker results', async t => {
  const previousToken = process.env.CRUNCHYROLL_WORKER_TOKEN;
  const previousPinBridge = process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;
  const token = 'example-test-token-not-for-production';
  const bridge = 'example-pin-bridge-test-not-for-production';
  process.env.CRUNCHYROLL_WORKER_TOKEN = token;
  process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE = bridge;
  try {
    const account = { ...stock(), password: 'fixture-password' };
    const secondAccount = { ...stock(), id: 'STK-0401', email: 'second@example.test' };
    const commands = new Map(), actions = new Map(), routes = new Map();
    const data = {}, flow = new Map(), messages = [], timelineEdits = [], photos = [];
    let observeEdit;
    const bot = {
      command: (key, fn) => commands.set(key, fn),
      action: (key, fn) => actions.set(key, fn),
      telegram: { sendPhoto: async (...args) => photos.push(args), sendMessage: async () => {},
        editMessageText: async (_chat, msg, _inline, message) => {
          timelineEdits.push([msg, message]);
          observeEdit?.(message);
        } }
    };
    const handleText = mount({
      bot, app: { post: (route, ...fns) => routes.set(route, fns) }, data,
      save: async () => {}, stocks: [account, secondAccount], requireAdmin: async () => true,
      syncStock: async () => {}, flow
    });
    const ctx = {
      from: { id: 1 }, chat: { id: 1, type: 'private' }, message: {},
      callbackQuery: { message: { message_id: 42 } }, answerCbQuery: async () => {}, reply: async (...args) => messages.push(args)
    };
    async function action(callback) {
      const [regex, handler] = [...actions].find(([pattern]) => pattern.test(callback));
      ctx.match = callback.match(regex);
      return handler(ctx);
    }
    async function call(name, body, authorization = token, pinAccess = '') {
      const [auth, function_] = routes.get('/api/cr-worker/' + name);
      const req = { body, get: (header) => header === 'Authorization' ? 'Bearer ' + authorization : pinAccess };
      const response = {};
      const res = {
        json(body_) { response.body = body_; return res; },
        sendStatus(code) { response.code = code; return res; },
        set() {}
      };
      let next = false;
      await auth(req, res, () => { next = true; });
      if (next) await function_(req, res);
      return response;
    }

    ctx.message.text = '/rep previous@example.test 2 Kiro';
    await commands.get('rep')(ctx);
    assert.match(messages.at(-1)[0], /current email/);

    account.profiles[1].customerLinked = true;
    account.profiles[1].customerId = 'expired-customer';
    account.profiles[1].customerExpiry = '2000-01-01';
    data.orders = [{ items: [{ stockId: account.id, stockProfileId: 'p1', profileName: 'Bela', customerExpiry: '2000-01-01' }] }];
    await action('crrep:stock:STK-0400');
    assert.equal(flow.get(1).stockId, account.id);
    await handleText(ctx, account, '2 Kiro');
    assert.match(messages.at(-1)[0], /new@example.test/);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    const reservation = account.profiles[1].reservedForItemId;
    assert.match(reservation, /^crrep-/);
    assert.equal(account.profiles[1].profile, 'Bela');
    ctx.message.text = '/repstatus new@example.test';
    await commands.get('repstatus')(ctx);
    assert.match(messages.at(-1)[0], /কিউতে/);
    assert.match(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data, /^crrep:cancel:/);
    assert.equal((await call('claim', { email: account.email }, 'wrong-token')).code, 401);
    assert.equal((await call('claim', { email: 'previous@example.test' })).body.job, null);

    ctx.message.text = '/crlink';
    await commands.get('crlink')(ctx);
    const grant = messages.at(-1)[1].reply_markup.inline_keyboard[0][0].url.split('#')[1];
    const openDesktop = { action: 'open', ticket: grant, stockId: account.id };
    assert.equal((await call('desktop-access', openDesktop, '', 'wrong-bridge')).code, 403);
    const opened = (await call('desktop-access', openDesktop, '', bridge)).body;
    const scoped = opened.key;
    assert.equal((await call('desktop-access', openDesktop, '', bridge)).code, 401);
    assert.deepEqual((await call('desktop-access', { action: 'select', ticket: opened.admin, email: account.email }, '', bridge)).body,
      { stockId: account.id, key: scoped });
    assert.equal((await call('desktop-access', { action: 'select', ticket: grant, email: account.email }, '', bridge)).code, 401);
    const inventory = {action:'inventory',ticket:opened.admin,stockIds:[account.id,account.id,'STK-9999']};
    assert.deepEqual((await call('desktop-access',inventory,'',bridge)).body,{accounts:[{stockId:account.id,email:account.email}]});
    assert.equal((await call('desktop-access',inventory,'','wrong-bridge')).code,403);
    assert.equal((await call('desktop-access',{...inventory,ticket:grant},'',bridge)).code,401);
    assert.equal((await call('desktop-access',{...inventory,stockIds:['invalid']},'',bridge)).code,400);
    assert.equal((await call('desktop-access',{...inventory,stockIds:Array(101).fill(account.id)},'',bridge)).code,400);
    assert.equal((await call('session-login', { email: account.email }, scoped)).code, 403);
    assert.equal((await call('session-login', { email: 'other@example.test' }, scoped, bridge)).code, 404);
    account.password = 'updated-fixture-password';
    assert.deepEqual((await call('session-login', { email: account.email }, scoped, bridge)).body,
      { email: account.email, password: 'updated-fixture-password' });
    account.profiles[0].pin = '';
    account.profiles[2].pin = '';
    account.profiles[0].customerLinked = true;
    const profileOptions = await call('profile-options', {}, scoped);
    assert.deepEqual(profileOptions.body, { names: ['Chris', 'Alicia'], avoidProfiles: ['Bela'] });
    assert.equal((await call('profile-options', {}, token)).code, 403);
    assert.equal((await call('profile-options', {}, 'wrong-token')).code, 401);
    const pinOptions = (await call('profile-options', {}, scoped, bridge)).body;
    assert.deepEqual(pinOptions.roster, ['Alicia', 'Bela', 'Chris', 'Drew', 'Elin']);
    assert.deepEqual(pinOptions.pinned, ['Bela', 'Drew', 'Elin']);
    assert.deepEqual(pinOptions.avoidProfiles, ['Bela']);
    assert.equal((await call('profile-pin', { profile: 'Bela' }, scoped)).code, 403);
    assert.equal((await call('profile-pin', { profile: 'Bela' }, token, bridge)).code, 403);
    assert.equal((await call('profile-pin', { profile: 'Unknown' }, scoped, bridge)).code, 404);
    assert.deepEqual((await call('profile-pin', { profile: 'Bela' }, scoped, bridge)).body, { pin: '1234' });
    account.profiles[0].customerLinked = false;
    account.profiles[0].pin = '1234';
    account.profiles[2].pin = '1234';
    assert.equal((await call('claim', { email: 'NEW@example.test' }, scoped)).body.job, null);
    const { job } = (await call('claim', { email: 'NEW@example.test', version: 2 }, scoped)).body;
    assert.equal(job.id, reservation);
    let stopping = false;
    const request = t.mock.method(globalThis, 'fetch', async (url, options) => {
      assert.ok(url.endsWith('/ops/runner'));
      assert.equal(options.headers['X-Cr-Profile-Bridge'], bridge);
      if (options.body.get('action') === 'stop') {
        assert.equal(options.body.get('stockId'), account.id);
        stopping = true;
      }
      return Response.json({ stockId: account.id, paused: stopping, workerOnline: true, canStop: !stopping,
        status: stopping ? 'STOPPING_AFTER_CURRENT_JOB' : 'BROWSER_WORKER_READY' });
    });
    ctx.message.text = '/repstatus';
    await commands.get('repstatus')(ctx);
    assert.match(messages.at(-1)[0], /Chrome runner · চালু আছে/);
    assert.match(messages.at(-1)[0], /STK-0400 · চলছে/);
    const controls = messages.at(-1)[1].reply_markup.inline_keyboard.flat();
    await action(controls.find(button => button.callback_data.startsWith('crrep:inspect:')).callback_data);
    assert.match(messages.at(-1)[0], /Chrome worker কাজ নিয়েছে/);
    await action(controls.find(button => button.callback_data.startsWith('crrep:stop-runner:')).callback_data);
    assert.match(messages.at(-1)[0], /চলতি কাজ গুটিয়ে থামছে/);
    assert.equal(request.mock.callCount(), 3);
    request.mock.restore();
    await action('crrep:status:STK-0400');
    assert.match(messages.at(-1)[0], /Chrome worker কাজ নিয়েছে/);
    assert.equal(messages.at(-1)[1], undefined);
    assert.equal((await call('claim', { email: account.email })).body.job, null);
    const event = { id: job.id, code: 'opened', profileId: 'p1' };
    assert.equal((await call('progress', event, scoped)).body.ok, true);
    await call('progress', event, scoped);
    assert.equal(data.crunchyrollProfileJobs[job.id].timeline.length, 2);
    assert.equal((await call('progress', { ...event, profileId: 'other' }, scoped)).code, 400);
    assert.equal((await call('progress', event, 'bad')).code, 401);
    data.crunchyrollProfileJobs[job.id].timeline[1].text = 'Bela · এডিট পেজ খোলা হয়েছে';
    await new Promise((resolve, reject) => {
      const frames = new Set();
      const timeout = setTimeout(() => reject(Error('Expected two loading frames without worker progress.')), 8000);
      observeEdit = message => {
        const frame = message.match(/<pre><code class="language-json">([◐◓◑◒] working\.{1,3}  0\/1)\n/);
        if (!frame || !message.includes('🔵 <b>edit opened · Bela</b>')) return;
        frames.add(frame[1]);
        if (frames.size < 2) return;
        clearTimeout(timeout);
        observeEdit = undefined;
        resolve();
      };
    });
    await call('result', { id: job.id, outcome: 'success', changes: [
      { profileId: 'p1', name: 'Kiro', primary: false }
    ] }, scoped);
    assert.equal(timelineEdits.at(-1)[0], 42);
    const receipt = timelineEdits.at(-1)[1];
    assert.match(receipt, /edit opened · Bela/);
    const [activity, success] = receipt.split('\n<pre><code class="language-diff">+ ✅ ');
    assert.doesNotMatch(activity, /\p{Script=Bengali}|working\./u);
    assert.match(success, /শেষ · ১টি প্রোফাইল বদলানো হয়েছে · Stock আপডেট হয়েছে<\/code><\/pre>$/);
    const editCount = timelineEdits.length;
    await delay(2200);
    assert.equal(timelineEdits.length, editCount);
    assert.equal(account.profiles[1].profile, 'Kiro');
    assert.notEqual(account.profiles[1].id, 'p1');
    assert.equal(account.profiles[1].customerId, undefined);
    assert.equal(account.profiles[1].pin, '');
    assert.equal(account.profiles[2].id, 'p1');
    assert.equal(account.profiles[2].active, false);
    assert.equal(account.profiles[2].customerId, 'expired-customer');
    assert.equal(data.orders[0].items[0].profileName, 'Bela');
    assert.equal(data.orders[0].items[0].stockProfileId, 'p1');
    assert.equal(data.crunchyrollProfileJobs[job.id].status, 'done');

    const linked = account.profiles.find(p => p.id === 'p2');
    linked.customerId = 'active-customer';
    linked.customerExpiry = '2099-01-01';
    ctx.message.text = '/ren new@example.test 3 Kuro -> Shio';
    await commands.get('ren')(ctx);
    assert.match(messages.at(-1)[0], /Stock Chris · Crunchyroll Kuro → Shio/);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    assert.equal((await call('claim', { email: account.email, version: 2 }, scoped)).body.job, null);
    const rename = (await call('claim', { email: account.email, version: 3 }, scoped)).body.job;
    assert.equal(rename.targets[0].liveName, 'Kuro');
    assert.equal(rename.mode, 'rename');
    await call('result', { id: rename.id, outcome: 'success', changes: [
      { profileId: 'p2', name: 'Shio', primary: false }
    ] }, scoped);
    const renamed = account.profiles.find(p => p.id === 'p2');
    assert.equal(renamed.customerId, 'active-customer');
    assert.equal(renamed.pin, '1234');
    assert.equal(renamed.profile, 'Shio');

    ctx.message.text = '/rep new@example.test 4 New Name';
    await commands.get('rep')(ctx);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    const held = account.profiles.find(p => p.id === 'p3');
    const heldJob = held.reservedForItemId;
    await action('crrep:status:STK-0400');
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    assert.equal(data.crunchyrollProfileJobs[heldJob].status, 'cancelled');
    assert.equal(held.reservedForItemId, null);

    ctx.message.text = '/rep new@example.test 4 Drew -> High Card';
    await commands.get('rep')(ctx);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    const retry = (await call('claim', { email: account.email, version: 3 }, scoped)).body.job;
    await call('result', { id: retry.id, outcome: 'review', reason: 'REMOVAL_NOT_VERIFIED' }, scoped);
    assert.equal(held.reservedForItemId, retry.id);
    await action('crrep:status:STK-0400');
    assert.match(messages.at(-1)[0], /Drew → High Card/);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    const recovered = (await call('claim', { email: account.email, version: 3 }, scoped)).body.job;
    assert.equal(recovered.id, retry.id);
    assert.equal(recovered.mode, 'rename');
    assert.equal(recovered.targets[0].liveName, 'Drew');
    assert.equal(data.crunchyrollProfileJobs[retry.id].attempts[0].reason, 'REMOVAL_NOT_VERIFIED');
    await call('result', { id: retry.id, outcome: 'success', changes: [
      { profileId: 'p3', name: 'High Card', primary: false }
    ] }, scoped);
    assert.equal(account.profiles.find(p => p.id === 'p3').profile, 'High Card');
    assert.equal(account.profiles.find(p => p.id === 'p3').reservedForItemId, null);

    ctx.message.text = '/prrmv new@example.test 2';
    await commands.get('prrmv')(ctx);
    assert.match(messages.at(-1)[0], /স্লট 2 · Kiro/);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    assert.equal((await call('claim', { email: account.email, version: 3 }, scoped)).body.job, null);
    const removal = (await call('claim', { email: account.email, version: 4 }, scoped)).body.job;
    const removedId = removal.targets[0].profileId;
    assert.equal(account.profiles.find(p => p.id === removedId).active, true);
    const verifiedRemoval = { id: removal.id, outcome: 'success', changes: [{ profileId: removedId, removed: true }] };
    assert.equal((await call('result', verifiedRemoval, scoped)).body.status, 'done');
    assert.equal(account.profiles.find(p => p.id === removedId).status, 'Deleted');
    assert.equal(account.profiles.find(p => p.id === removedId).active, false);
    assert.equal(data.orders[0].items[0].stockProfileId, 'p1');

    ctx.message.text = '/pradd new@example.test Shio';
    await commands.get('pradd')(ctx);
    assert.match(messages.at(-1)[0], /name is already in Stock/);
    ctx.message.text = '/pradd new@example.test One More';
    await commands.get('pradd')(ctx);
    assert.match(messages.at(-1)[0], /One More/);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    assert.equal((await call('claim', { email: account.email, version: 3 }, scoped)).body.job, null);
    const addition = (await call('claim', { email: account.email, version: 4 }, scoped)).body.job;
    const newId = addition.targets[0].profileId;
    assert.equal(account.profiles.some(p => p.id === newId), false);
    const verifiedAddition = { id: addition.id, outcome: 'success',
      changes: [{ profileId: newId, name: 'One More', primary: false }] };
    assert.equal((await call('result', verifiedAddition, scoped)).body.status, 'done');
    assert.equal((await call('result', verifiedAddition, scoped)).body.status, 'done');
    assert.equal(account.profiles.at(-1).profile, 'One More');
    assert.equal(account.profiles.filter(p => p.id === newId).length, 1);

    const expired = account.profiles.find(p => p.id === 'p4');
    expired.customerId = 'previous-el-in-customer';
    expired.customerExpiry = '2000-01-01';
    data.orders.push({ items: [{ stockId: account.id, stockProfileId: 'p4', customerExpiry: '2000-01-01' }] });
    ctx.message.text = '/pradd new@example.test 4 -> Last Seat';
    await commands.get('pradd')(ctx);
    assert.match(messages.at(-1)[0], /Elin → Last Seat/);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    assert.equal((await call('claim', { email: account.email, version: 4 }, scoped)).body.job, null);
    const fill = (await call('claim', { email: account.email, version: 5 }, scoped)).body.job;
    assert.equal(fill.targets[0].oldName, 'Elin');
    assert.equal(expired.active !== false, true);
    const verifiedFill = { id: fill.id, outcome: 'success', changes: [{ profileId: 'p4', name: 'Last Seat', primary: false }] };
    assert.equal((await call('result', verifiedFill, scoped)).body.status, 'done');
    assert.equal(account.profiles.filter(p => p.active !== false).length, 5);
    assert.equal(account.profiles.filter(p => p.active !== false)[3].profile, 'Last Seat');
    assert.equal(account.profiles.find(p => p.id === 'p4').active, false);
    assert.equal(data.orders[1].items[0].stockProfileId, 'p4');

    async function checkFailedDelete(slot, outcome, crashedAfterOpen = false) {
      ctx.message.text = `/prrmv new@example.test ${slot}`;
      await commands.get('prrmv')(ctx);
      await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
      const claim = { email: account.email, version: 6 };
      const job = (await call('claim', claim, scoped)).body.job;
      const { profileId } = job.targets[0];
      await call('progress', { id: job.id, code: crashedAfterOpen ? 'opened' : 'deleting', profileId }, scoped);
      await call('result', { id: job.id, outcome: 'review',
        reason: crashedAfterOpen ? 'CHROME_TAB_CRASHED' : 'CONFIRM_DELETE_FAILED' }, scoped);
      assert.throws(() => buildPlan(account, String(slot), data.orders, 'remove'), /reserved/);
      ctx.message.text = '/repstatus STK-0400';
      await commands.get('repstatus')(ctx);
      await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
      assert.equal((await call('claim', { ...claim, version: 5 }, scoped)).body.job, null);
      const check = (await call('claim', claim, scoped)).body.job;
      assert.equal(check.id, job.id);
      assert.equal(check.mode, 'review-check');
      assert.equal((await call('claim', claim, scoped)).body.job, null);
      assert.equal((await call('review-result', { id: job.id, checkId: 'stale', outcome }, scoped)).code, 404);
      const result = { id: job.id, checkId: check.checkId, outcome };
      assert.equal((await call('review-result', result, scoped)).body.status, outcome);
      assert.equal((await call('review-result', result, scoped)).body.status, outcome);
      return { id: job.id, profile: () => account.profiles.find(p => p.id === profileId) };
    }

    const present = await checkFailedDelete(3, 'present', true);
    assert.equal(present.profile().profile, 'High Card');
    assert.equal(present.profile().reservedForItemId, null);
    assert.equal(data.crunchyrollProfileJobs[present.id].status, 'cancelled');
    assert.equal(buildPlan(account, '3', data.orders, 'remove').targets[0].oldName, 'High Card');
    const unclear = await checkFailedDelete(3, 'uncertain');
    assert.equal(unclear.profile().reservedForItemId, unclear.id);
    await action('crrep:status:STK-0400');
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[1][0].callback_data);
    assert.equal(unclear.profile().reservedForItemId, null);
    assert.equal(unclear.profile().profile, 'High Card');
    assert.equal(data.crunchyrollProfileJobs[unclear.id].status, 'cancelled');

    const missing = await checkFailedDelete(3, 'missing');
    assert.equal(missing.profile().active !== false, true);
    assert.equal(missing.profile().reservedForItemId, missing.id);
    await action('crrep:status:STK-0400');
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[1][0].callback_data);
    assert.equal(missing.profile().active, false);
    assert.equal(missing.profile().reservedForItemId, null);
    assert.equal(data.crunchyrollProfileJobs[missing.id].status, 'done');

    async function startTimeoutTest(mutationPossible) {
      ctx.message.text = '/prrmv STK-0400 3';
      await commands.get('prrmv')(ctx);
      await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
      const job = (await call('claim', { email: account.email, version: 8 }, scoped)).body.job;
      const { profileId } = job.targets[0];
      const progress = { id: job.id, claimId: job.claimId, code: 'deleting', profileId };
      assert.equal((await call('progress', { ...progress, claimId: 'old-claim' }, scoped)).code, 409);
      if (mutationPossible) assert.equal((await call('progress', progress, scoped)).body.ok, true);
      data.crunchyrollProfileJobs[job.id].lastProgressAt = Date.now() - 11 * 60 * 1000;
      await action('crrep:status:STK-0400');
      assert.equal((await call('progress', progress, scoped)).code, 404);
      return { job: data.crunchyrollProfileJobs[job.id], profile: () => account.profiles.find(p => p.id === profileId) };
    }

    const noMutation = await startTimeoutTest(false);
    assert.equal(noMutation.job.status, 'stopped');
    assert.equal(noMutation.profile().reservedForItemId, null);
    const mightHaveChanged = await startTimeoutTest(true);
    assert.equal(mightHaveChanged.job.status, 'review');
    assert.equal(mightHaveChanged.profile().reservedForItemId, mightHaveChanged.job.id);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    const timeoutCheck = (await call('claim', { email: account.email, version: 8 }, scoped)).body.job;
    assert.equal((await call('review-result', { id: timeoutCheck.id, checkId: timeoutCheck.checkId, outcome: 'present' }, scoped)).body.status, 'present');
    assert.equal(mightHaveChanged.profile().reservedForItemId, null);

    ctx.message.text = '/ren new@example.test 2 Nova';
    await commands.get('ren')(ctx);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    const earlyClaim = { email: account.email, version: 8 };
    assert.equal((await call('queue', { version: 8, after: Date.now() + 1000 }, scoped)).body.pending, false);
    assert.equal((await call('queue', { version: 8, after: Date.now() - 60000 }, scoped)).body.pending, true);
    const earlyRename = (await call('claim', earlyClaim, scoped)).body.job;
    const earlyTarget = earlyRename.targets[0];
    await call('progress', { id: earlyRename.id, claimId: earlyRename.claimId, code: 'opened', profileId: earlyTarget.profileId }, scoped);
    await call('result', { id: earlyRename.id, claimId: earlyRename.claimId, outcome: 'review', reason: 'CHROME_TAB_CRASHED' }, scoped);
    await action('crrep:status:STK-0400');
    assert.match(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].text, /Chrome-এ যাচাই করো/);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    assert.equal((await call('claim', { ...earlyClaim, version: 7 }, scoped)).body.job, null);
    const earlyCheck = (await call('claim', earlyClaim, scoped)).body.job;
    assert.equal(earlyCheck.reviewMode, 'rename-unconfirmed');
    const earlyResult = { id: earlyRename.id, checkId: earlyCheck.checkId };
    assert.equal((await call('review-result', { ...earlyResult, outcome: 'missing' }, scoped)).code, 400);
    assert.equal((await call('review-result', { ...earlyResult, outcome: 'present' }, scoped)).body.status, 'present');
    assert.equal(account.profiles.find(p => p.id === earlyTarget.profileId).profile, earlyTarget.oldName);

    ctx.message.text = '/ren new@example.test 2 Nova';
    await commands.get('ren')(ctx);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    const renameClaim = { email: account.email, version: 7 };
    const interrupted = (await call('claim', renameClaim, scoped)).body.job;
    const { profileId } = interrupted.targets[0];
    const oldPin = account.profiles.find(p => p.id === profileId).pin;
    await call('progress', { id: interrupted.id, code: 'renamed', name: 'Nova', profileId }, scoped);
    await call('result', { id: interrupted.id, outcome: 'review', reason: 'CHROME_TAB_CRASHED' }, scoped);
    const gated = (await call('profile-options', {}, scoped, bridge)).body;
    const oldName = interrupted.targets[0].oldName;
    assert.deepEqual(gated.renameReview, { from: oldName, previous: oldName, to: 'Nova' });
    assert(gated.roster.includes(oldName));
    assert(!gated.roster.includes('Nova'));
    assert.equal((await call('profile-options', {}, scoped)).body.renameReview, undefined);

    await action('crrep:status:STK-0400');
    assert.match(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].text, /Stock/);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    assert.equal((await call('claim', { ...renameClaim, version: 6 }, scoped)).body.job, null);
    const interruptedCheck = (await call('claim', renameClaim, scoped)).body.job;
    assert.equal(interruptedCheck.reviewMode, 'rename');
    const renameResult = { id: interrupted.id, checkId: interruptedCheck.checkId, outcome: 'renameVerified', primary: false };
    assert.equal((await call('review-result', renameResult, scoped)).body.status, 'done');
    assert.equal(account.profiles.find(p => p.id === profileId).pin, oldPin);
    assert.equal(account.profiles.find(p => p.id === profileId).profile, 'Nova');
    assert.equal((await call('profile-options', {}, scoped, bridge)).body.renameReview, undefined);
    assert.throws(() => buildPlan(account, '2', data.orders, 'remove'), /linked customer is active/);
    account.profiles.find(p => p.id === profileId).customerExpiry = '2000-01-01';
    assert.equal(buildPlan(account, '2', data.orders, 'remove').targets[0].oldName, 'Nova');

    ctx.message.text = '/prrmv STK-0400 2';
    await commands.get('prrmv')(ctx);
    assert.match(messages.at(-1)[0], /স্লট 2 · Nova/);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    assert.equal((await call('queue', { version: 7 }, scoped)).body.pending, true);
    assert.equal((await call('queue', { version: 7 })).code, 403);
    const firstClaim = (await call('claim', renameClaim, scoped)).body.job;
    assert.equal((await call('queue', { version: 7 }, scoped)).body.pending, false);
    const waiting = { id: firstClaim.id, claimId: firstClaim.claimId, outcome: 'waiting', reason: 'CRUNCHYROLL_PROFILE_SELECTION_REQUIRED' };
    assert.equal((await call('result', waiting, scoped)).body.status, 'queued');
    assert.equal((await call('result', waiting, scoped)).body.status, 'queued');
    assert.equal(account.profiles.find(p => p.id === profileId).reservedForItemId, firstClaim.id);
    const rejected = (await call('claim', renameClaim, scoped)).body.job;
    assert.equal(rejected.id, firstClaim.id);
    assert.notEqual(rejected.claimId, firstClaim.claimId);
    assert.equal((await call('result', waiting, scoped)).body.status, 'running');
    await call('progress', { id: rejected.id, code: 'deleting', profileId }, scoped);
    assert.equal((await call('result', { ...waiting, claimId: rejected.claimId }, scoped)).code, 400);
    const credentialsRequest = { id: rejected.id, claimId: rejected.claimId };
    assert.equal((await call('delete-reauth', credentialsRequest, scoped)).code, 403);
    assert.equal((await call('delete-reauth', credentialsRequest, token, bridge)).code, 403);
    assert.equal((await call('delete-reauth', { ...credentialsRequest, claimId: firstClaim.claimId }, scoped, bridge)).code, 409);
    assert.deepEqual((await call('delete-reauth', credentialsRequest, scoped, bridge)).body,
      { email: account.email, password: 'updated-fixture-password' });
    assert.equal((await call('delete-reauth', credentialsRequest, scoped, bridge)).code, 409);
    const deleteScreenshot = Buffer.from([255, 216, 255, 224, 255, 217]).toString('base64');
    const failedDelete = { id: rejected.id, outcome: 'review', reason: 'SITE_DELETE_REJECTED', deleteScreenshot, deleteMessage: 'Unable to delete. Try again.' };
    await call('result', failedDelete, scoped);
    await call('result', failedDelete, scoped);
    assert.equal(photos.length, 1);
    assert.equal(photos[0][0], ctx.chat.id);
    assert.equal(photos[0][1].source.toString('base64'), deleteScreenshot);
    assert.equal(data.crunchyrollProfileJobs[rejected.id].deleteScreenshot, undefined);
    assert.deepEqual(data.crunchyrollProfileJobs[rejected.id].deleteFeedback,
      { message: 'Unable to delete. Try again.', photo: 'sent' });
    await action('crrep:status:STK-0400');
    assert.match(messages.at(-1)[0], /Unable to delete/);
    assert.match(messages.at(-1)[0], /ছবি এই চ্যাটে পাঠানো হয়েছে/);

    await action(`crrep:rv:${rejected.id}`);
    const recoveredWorker = { email: account.email, version: 9 };
    const deleteCheck = (await call('claim', recoveredWorker, scoped)).body.job;
    await call('review-result', { id: deleteCheck.id, checkId: deleteCheck.checkId, outcome: 'present' }, scoped);

    ctx.message.text = '/ren new@example.test 2,3 Riku | Aster';
    await commands.get('ren')(ctx);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    const batch = (await call('claim', recoveredWorker, scoped)).body.job;
    const first = { id: batch.id, claimId: batch.claimId, profileId: batch.targets[0].profileId, name: 'Riku',
      profileRoute: '/profiles/manage/fixture-first', primary: false };
    assert.equal((await call('progress', { ...first, code: 'renaming', name: 'Aster' }, scoped)).code, 400);
    assert.equal((await call('progress', { ...first, code: 'renaming' }, scoped)).body.ok, true);
    assert.equal((await call('progress', { ...first, code: 'renamed', profileRoute: '/profiles/manage/different-profile' }, scoped)).code, 409);
    assert.equal((await call('progress', { ...first, code: 'renamed' }, scoped)).body.ok, true);
    const interruptedBatch = { id: batch.id, claimId: batch.claimId, outcome: 'stopped', reason: 'CHROME_TAB_CRASHED' };
    assert.equal((await call('result', interruptedBatch, scoped)).body.status, 'review');
    assert.equal(account.profiles.find(p => p.id === first.profileId).reservedForItemId, batch.id);
    await action(`crrep:resume-ren:${batch.id}`);
    assert.equal((await call('claim', { ...recoveredWorker, version: 8 }, scoped)).body.job, null);
    const resumed = (await call('claim', recoveredWorker, scoped)).body.job;
    assert.equal(resumed.id, batch.id);
    assert.notEqual(resumed.claimId, batch.claimId);
    assert.deepEqual(resumed.renameCheckpoints, [{ profileId: first.profileId, route: first.profileRoute, primary: false, verified: true }]);
    assert.equal((await call('result', interruptedBatch, scoped)).code, 409);
    const changes = resumed.targets.map((target, index) => ({ profileId: target.profileId, name: resumed.names[index], primary: false }));
    assert.equal((await call('result', { id: resumed.id, claimId: resumed.claimId, outcome: 'success', changes }, scoped)).body.status, 'done');
    assert.deepEqual(changes.map(change => account.profiles.find(p => p.id === change.profileId).profile), ['Riku', 'Aster']);

    const storedProfiles = structuredClone(account.profiles);
    ctx.callbackQuery.message.message_id = 43;
    ctx.message.text = '/crlive new@example.test add\nMira & Yuki\nNova';
    await commands.get('crlive')(ctx);
    await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    assert.equal((await call('claim', recoveredWorker, scoped)).body.job, null);
    const currentWorker = { ...recoveredWorker, version: 10 };
    const add = (await call('claim', currentWorker, scoped)).body.job;
    assert.equal(add.mode, 'add-live');
    const addStart = { id: add.id, claimId: add.claimId, profileId: add.targets[0].profileId, name: 'Mira & Yuki', code: 'adding' };
    assert.equal((await call('progress', { ...addStart, addAttempt: 2 }, scoped)).code, 409);
    assert.equal((await call('progress', { ...addStart, addAttempt: 1 }, scoped)).body.ok, true);
    data.crunchyrollProfileJobs[add.id].lastProgressAt = Date.now() - 11 * 60 * 1000;
    assert.equal((await call('queue', currentWorker, scoped)).body.pending, true);
    const resumedAdd = (await call('claim', currentWorker, scoped)).body.job;
    assert.equal(resumedAdd.id, add.id);
    assert.notEqual(resumedAdd.claimId, add.claimId);
    assert.deepEqual(resumedAdd.addAttempts, [{ profileId: add.targets[0].profileId, attempts: 1 }]);
    const added = resumedAdd.targets.map((target, index) => ({
      profileId: target.profileId, name: resumedAdd.names[index], primary: false
    }));
    for(const change of added)assert.equal((await call('progress',{id:resumedAdd.id,claimId:resumedAdd.claimId,profileId:change.profileId,name:change.name,code:'created'},scoped)).body.ok,true);
    const addResult = { id: resumedAdd.id, claimId: resumedAdd.claimId, outcome: 'success', changes: added };
    assert.equal((await call('result', addResult, scoped)).body.status, 'done');
    assert.deepEqual(account.profiles, storedProfiles);
    assert.equal(timelineEdits.at(-1)[0], 43);
    assert.match(timelineEdits.at(-1)[1], /<pre><code class="language-json">[\s\S]*"Mira &amp; Yuki": "created"[\s\S]*"Nova": "created"[\s\S]*<\/code><\/pre>/);
    assert.match(timelineEdits.at(-1)[1], /<pre><code class="language-diff">\+ ✅ শেষ[\s\S]*<\/code><\/pre>/);

    const second = (await call('desktop-access', {
      action: 'select', ticket: opened.admin, email: secondAccount.email
    }, '', bridge)).body.key;
    for (const [index, email] of [account.email, secondAccount.email].entries()) {
      ctx.callbackQuery.message.message_id = 44 + index;
      ctx.message.text = `/crlive ${email} add\nQueued Profile ${index + 1}`;
      await commands.get('crlive')(ctx);
      await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    }
    const dispatch = body => call('dispatch', { version: 10, ...body }, '', bridge);
    assert.equal((await call('dispatch', { version: 10 }, scoped)).code, 403);
    const pause = Date.now() - 1000;
    for (const job of Object.values(data.crunchyrollProfileJobs).filter(item => item.status === 'queued')) {
      job.queuedAt = pause - 1000;
    }
    assert.deepEqual((await dispatch({ after: pause })).body, { stockId: null });
    await action('crrep:status:STK-0400');
    const wake = messages.at(-1)[1].reply_markup.inline_keyboard.flat().find(button => button.callback_data.startsWith('crrep:wake:'));
    assert.ok(wake);
    await action(wake.callback_data);
    assert.deepEqual((await dispatch({ after: pause })).body, { stockId: account.id, key: scoped });
    assert.deepEqual((await dispatch({ stockId: secondAccount.id })).body, { stockId: account.id, key: scoped });
    const secondWorker = { email: secondAccount.email, version: 10, hosted: true };
    assert.equal((await call('queue', secondWorker, second, bridge)).body.pending, false);
    assert.equal((await call('claim', secondWorker, second, bridge)).body.job, null);
    const firstJob = (await call('claim', { ...currentWorker, hosted: true }, scoped, bridge)).body.job;
    assert.equal(firstJob.email, account.email);
    assert.deepEqual((await dispatch()).body, { stockId: null });
    assert.equal((await call('claim', secondWorker, second, bridge)).body.job, null);
    const resultFor = job => ({ id: job.id, claimId: job.claimId, outcome: 'success',
      changes: [{ profileId: job.targets[0].profileId, name: job.names[0], primary: false }] });
    assert.equal((await call('result', resultFor(firstJob), scoped)).body.status, 'done');
    assert.deepEqual((await dispatch()).body, { stockId: secondAccount.id, key: second });
    const secondJob = (await call('claim', secondWorker, second, bridge)).body.job;
    assert.equal(secondJob.email, secondAccount.email);
    assert.equal((await call('result', resultFor(secondJob), second)).body.status, 'done');
    assert.deepEqual((await dispatch()).body, { stockId: null });

    ctx.message.text = '/crlink new@example.test retry';
    await commands.get('crlink')(ctx);
    const login = (await dispatch()).body;
    assert.equal(login.stockId, account.id);
    assert.equal(login.login.action, 'retry');
    for (const email of [account.email, secondAccount.email]) {
      ctx.message.text = `/crlive ${email} add\nAfter Login`;
      await commands.get('crlive')(ctx);
      await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
    }
    assert.deepEqual((await dispatch({ activeStockId: account.id, waitingForLogin: true,
      handledLogin: login.login.id })).body, { stockId: secondAccount.id, key: second });
    assert.deepEqual((await dispatch({ activeStockId: account.id, waitingForProfile: true })).body,
      { stockId: secondAccount.id, key: second });
    await action('crrep:status:STK-0400');
    assert.match(messages.at(-1)[0], /Chrome-এ এই অ্যাকাউন্টের একটি প্রোফাইল বেছে নিতে হবে/);
    assert.deepEqual((await dispatch({ activeStockId: account.id, workerPresent: true })).body,
      { stockId: secondAccount.id, key: second });
    assert.deepEqual((await dispatch({ activeStockId: account.id, workerPresent: false })).body,
      { stockId: account.id, key: scoped });
    assert.deepEqual((await dispatch({ activeStockId: account.id, workerPresent: false, waitingForLogin: true })).body,
      { stockId: secondAccount.id, key: second });
    assert.deepEqual((await dispatch({ activeStockId: account.id, workerPresent: false })).body,
      { stockId: secondAccount.id, key: second });
    assert.equal((await call('claim', { ...currentWorker, hosted: true }, scoped, bridge)).body.job.email, account.email);
    secondAccount.status = 'Archived';
    const stale = Object.values(data.crunchyrollProfileJobs).findLast(job => job.stockId === secondAccount.id);
    assert.equal(stale.status, 'queued');
    assert.deepEqual((await dispatch()).body, { stockId: null });
    assert.equal(stale.status, 'review');
    assert.equal(stale.reason, 'STOCK_INACTIVE');
  } finally {
    if (previousToken === undefined) delete process.env.CRUNCHYROLL_WORKER_TOKEN;
    else process.env.CRUNCHYROLL_WORKER_TOKEN = previousToken;
    if (previousPinBridge === undefined) delete process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;
    else process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE = previousPinBridge;
  }
});

test('primary import supports rename without adding or replacing any existing stock profile',()=>{
 const account={...stock(),originalExpiry:'2099-12-31',profiles:stock().profiles.slice(0,3)};
 const before=JSON.stringify(account);
 const plan=buildPlan(account,'Original Name -> EH Gameshop | NONE',[],'adopt');
 assert.equal(plan.mode,'adopt');assert.equal(plan.targets[0].oldName,'Original Name');assert.equal(plan.targets[0].slot,4);assert.deepEqual(plan.names,['EH Gameshop']);assert.equal(JSON.stringify(account),before);
 assert.throws(()=>buildPlan(account,'Alicia -> EH Gameshop | NONE',[],'adopt'),/already listed/);
 assert.throws(()=>buildPlan(account,'Original -> Bela | NONE',[],'adopt'),/already listed/);
 assert.throws(()=>buildPlan(account,'Original -> Original | NONE',[],'adopt'),/PIN/);
 assert.throws(()=>buildPlan(account,'Original -> New -> Another | NONE',[],'adopt'),/PIN/);
});

test('verified primary rename import produces a sale-ready unassigned stock profile',async()=>{
 const old=process.env.CRUNCHYROLL_WORKER_TOKEN,token='primary-import-fixture-token-12345';
 process.env.CRUNCHYROLL_WORKER_TOKEN=token;
 const account={...stock(),originalExpiry:'2099-12-31',profiles:stock().profiles.slice(0,3)};
 const commands=new Map(),actions=new Map(),routes=new Map(),messages=[],data={};
 const original=JSON.stringify(account.profiles);
 try{mount({bot:{command:(n,h)=>commands.set(n,h),action:(n,h)=>actions.set(n,h),telegram:{sendMessage:async()=>{},editMessageText:async()=>{}}},app:{post:(n,...f)=>routes.set(n,f)},data,save:async()=>{},stocks:[account],requireAdmin:async()=>true,syncStock:async()=>{},flow:new Map()});}
 finally{if(old===undefined)delete process.env.CRUNCHYROLL_WORKER_TOKEN;else process.env.CRUNCHYROLL_WORKER_TOKEN=old;}
 const ctx={from:{id:1},chat:{id:1,type:'private'},message:{text:'/primport STK-0400 Original -> EH Gameshop | NONE'},callbackQuery:{message:{message_id:42}},answerCbQuery:async()=>{},reply:async(...args)=>messages.push(args)};
 const call=async(name,body)=>{const [auth,fn]=routes.get('/api/cr-worker/'+name),req={body,get:h=>h==='Authorization'?'Bearer '+token:''};let result,next=false;const res={json:x=>{result=x;return res;},sendStatus:x=>{result=x;return res;},set(){}};await auth(req,res,()=>{next=true});if(next)await fn(req,res);return result;};
 await commands.get('primport')(ctx);
 const callback=messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data;
 const [pattern,handler]=[...actions].find(([p])=>p.test(callback));
 await handler({...ctx,match:callback.match(pattern)});
 const {job}=await call('claim',{email:account.email,version:10});
 assert.equal(job.names[0],'EH Gameshop');
 assert.equal(JSON.stringify(account.profiles),original);
 const {id,claimId}=job;
 await call('progress',{id,claimId,code:'renaming',profileId:job.targets[0].profileId,name:job.names[0]});
 await call('progress',{id,claimId,code:'adopted',profileId:job.targets[0].profileId,name:job.names[0]});
 assert.equal((await call('result',{id,claimId,outcome:'success',changes:[{profileId:job.targets[0].profileId,name:job.names[0],primary:true,profileRoute:'/profiles/manage/verified-primary-id'}]})).status,'done');
 assert.equal(account.profiles.length,4);
 assert.equal(JSON.stringify(account.profiles.slice(0,3)),original);
 const imported=account.profiles[3];assert.equal(imported.primary,true);assert.equal(imported.status,'Available');assert.equal(imported.profile,'EH Gameshop');
 assert.equal(imported.crProfileRoute,'/profiles/manage/verified-primary-id');assert.equal(imported.crIdentityEmail,account.email.toLowerCase());
 assert.equal(require('../lib/domain').isAvailableProfile(imported),true);
});

test('Telegram connection draft requires active membership, complete profile snapshot and owner confirmation before save',async()=>{
 const crypto=require('node:crypto'),token='connection-test-token-not-production-123',bridge='connection-test-bridge-not-production-123';
 const previousToken=process.env.CRUNCHYROLL_WORKER_TOKEN,previousBridge=process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;
 process.env.CRUNCHYROLL_WORKER_TOKEN=token;process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE=bridge;
 try{
  const actions=new Map(),routes=new Map(),flow=new Map(),stocks=[],data={nextStockId:1},messages=[];let commits=0;
  const record=async(...args)=>{messages.push(args);return {message_id:messages.length};};
  const handle=mount({bot:{command(){},action:(k,h)=>actions.set(k,h),telegram:{sendMessage:record,editMessageText:record}},app:{post:(k,...f)=>routes.set(k,f)},data,stocks,flow,save:async()=>{},requireAdmin:async()=>true,syncStock:async()=>{},commitConnection:async(draft,primary,pin)=>{commits++;const saved={...draft,profiles:[{profile:primary.name,pin,primary:true}]};stocks.push(saved);return saved;}});
  const ctx={from:{id:1},chat:{id:1,type:'private'},reply:record,answerCbQuery:async()=>{},callbackQuery:{message:{message_id:1}}};
  const action=async(value,actor=ctx)=>{const [pattern,fn]=[...actions].find(([k])=>k instanceof RegExp&&k.test(value));actor.match=value.match(pattern);return fn(actor);};
  const email='draft@example.test',id='STK-0001',identity=Buffer.from(id+':'+email).toString('base64url'),key='cr1.'+identity+'.'+crypto.createHmac('sha256',token).update('cr-worker-v1:'+identity).digest('base64url');
  const call=async(name,body)=>{const [auth,fn]=routes.get('/api/cr-worker/'+name);const req={body,get:h=>h==='Authorization'?'Bearer '+key:bridge};const out={};const res={set(){},json(v){out.body=v;return res;},sendStatus(v){out.code=v;return res;}};let next=false;await auth(req,res,()=>next=true);if(next)await fn(req,res);return out;};
  await handle.startConnection(ctx,{email,password:'fixture-password',originalExpiry:'2099-12-31',price:130});
  assert.equal(stocks.length,0);assert.equal(commits,0);
  assert.equal((await call('session-login',{email:'different@example.test'})).code,404);
  assert.equal((await call('session-login',{email})).body.password,'fixture-password');
  await action('crconnect:import:'+id);assert.equal(flow.has(1),false);
  let check=(await call('membership-claim',{email})).body.check;
  assert.equal(check.kind,'membership');
  await call('membership-result',{...check,status:'Inactive'});
  assert.equal(commits,0);
  await action('crconnect:retry:'+id);
  check=(await call('membership-claim',{email})).body.check;
  await call('membership-result',{...check,status:'Active'});
  let scan=(await call('membership-claim',{email})).body.check;assert.equal(scan.kind,'profile-sync');
  await call('membership-result',{...scan,email,profiles:[{name:'Mother',primary:true,route:'/profiles/manage/primary'}]});
  assert.equal(stocks.length,0);
  await action('crconnect:import:'+id,{...ctx,from:{id:2}});assert.equal(flow.has(2),false);
  await action('crconnect:import:'+id);assert.equal(flow.get(1).mode,'crConnectPin');
  await handle(ctx,null,'wrong');assert.equal(commits,0);
  await handle(ctx,null,'NONE');assert.equal(commits,1);assert.equal(stocks[0].profiles[0].profile,'Mother');
  await action('crconnect:import:'+id);assert.equal(commits,1);
 }finally{if(previousToken===undefined)delete process.env.CRUNCHYROLL_WORKER_TOKEN;else process.env.CRUNCHYROLL_WORKER_TOKEN=previousToken;if(previousBridge===undefined)delete process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;else process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE=previousBridge;}
});

test('profile creation accepts per-profile PIN without changing legacy name list input',()=>{
 const account={...stock(),originalExpiry:'2099-12-31',profiles:[]};
 const plan=buildPlan(account,'Nova | 0482\nMira | NONE\nSora | 8264',[],'add');
 assert.deepEqual(plan.names,['Nova','Mira','Sora']);
 assert.deepEqual(plan.profilePins,['0482','','8264']);
 assert.deepEqual(buildPlan(account,'Nova|Mira',[],'add').names,['Nova','Mira']);
 assert.throws(()=>buildPlan(account,'Nova | 123',[],'add'),/4-digit PIN/);
 assert.throws(()=>buildPlan(account,'Nova | 1234\nNova | 5678',[],'add'),/আলাদা নাম/);
 assert.deepEqual(buildPlan(account,'New | 0001',[],'add-live').profilePins,['0001']);
});
test('space-separated optional PINs preserve multi-word names and leading zeros',()=>{
 const account={...stock(),originalExpiry:'2099-12-31',profiles:[]};
 const plan=buildPlan(account,'Nova 0123\nMira Rose 2345\nKiro\nSora 4567',[],'add');
 assert.deepEqual(plan.names,['Nova','Mira Rose','Kiro','Sora']);
 assert.deepEqual(plan.profilePins,['0123','2345','','4567']);
 assert.deepEqual(buildPlan(account,'Nova\nMira Rose',[],'add').names,['Nova','Mira Rose']);
 assert.deepEqual(buildPlan(account,'Nova | 0123\nMira 2345',[],'add').profilePins,['0123','2345']);
 assert.throws(()=>buildPlan(account,'Nova 1234\nNova 2345',[],'add'),/আলাদা নাম/);
});
test('PIN jobs require v14 worker and exact successful PIN verification before stock is available',async()=>{
 const crypto=require('node:crypto'),token='profile-pin-test-token-not-production-123',bridge='profile-pin-test-bridge-not-production-123';
 const previousToken=process.env.CRUNCHYROLL_WORKER_TOKEN,previousBridge=process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;
 process.env.CRUNCHYROLL_WORKER_TOKEN=token;process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE=bridge;
 try{
  const actions=new Map(),commands=new Map(),routes=new Map(),flow=new Map(),account={...stock(),profiles:[],originalExpiry:'2099-12-31'},data={},messages=[];
  const record=async(...args)=>{messages.push(args);return {message_id:messages.length};};
  mount({bot:{command:(k,h)=>commands.set(k,h),action:(k,h)=>actions.set(k,h),telegram:{sendMessage:record,editMessageText:record}},app:{post:(k,...f)=>routes.set(k,f)},data,stocks:[account],flow,save:async()=>{},requireAdmin:async()=>true,syncStock:async()=>{}});
  const ctx={from:{id:1},chat:{id:1,type:'private'},message:{text:'/pradd '+account.email+' Nova | 0482\nMira | 8264'},reply:record,answerCbQuery:async()=>{},callbackQuery:{message:{message_id:1}}};
  const action=async value=>{const [pattern,fn]=[...actions].find(([k])=>k instanceof RegExp&&k.test(value));ctx.match=value.match(pattern);return fn(ctx);};
  const identity=Buffer.from(account.id+':'+account.email).toString('base64url'),key='cr1.'+identity+'.'+crypto.createHmac('sha256',token).update('cr-worker-v1:'+identity).digest('base64url');
  const call=async(name,body)=>{const [auth,fn]=routes.get('/api/cr-worker/'+name);const req={body,get:h=>h==='Authorization'?'Bearer '+key:bridge};const out={};const res={set(){},json(v){out.body=v;return res;},sendStatus(v){out.code=v;return res;}};let next=false;await auth(req,res,()=>next=true);if(next)await fn(req,res);return out;};
  await commands.get('pradd')(ctx);
  assert.doesNotMatch(messages.at(-1)[0],/0482|8264/);
  await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
  assert.equal((await call('claim',{email:account.email,version:10})).body.job,null);
  const job=(await call('claim',{email:account.email,version:14})).body.job;
  assert.deepEqual(job.profilePins,['0482','8264']);
  const changes=job.targets.map((t,i)=>({profileId:t.profileId,name:job.names[i],primary:false,profileRoute:'/profiles/manage/p'+i,pinVerified:i===0}));
  assert.equal((await call('result',{id:job.id,claimId:job.claimId,outcome:'success',changes})).body.status,'review');
  assert.equal(account.profiles.length,0);
 }finally{if(previousToken===undefined)delete process.env.CRUNCHYROLL_WORKER_TOKEN;else process.env.CRUNCHYROLL_WORKER_TOKEN=previousToken;if(previousBridge===undefined)delete process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;else process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE=previousBridge;}
});

test('existing PIN plan selects exact available unassigned profiles with or without saved PINs',()=>{
 const account={...stock(),originalExpiry:'2099-12-31'};
 account.profiles[0].pin='';account.profiles[1].pin='';account.profiles[1].customerId='active';
 const plan=buildPlan(account,'Alicia 0123',[],'pin');
 assert.deepEqual(plan.targets,[{profileId:'p0',oldName:'Alicia',slot:1}]);
 assert.deepEqual(plan.profilePins,['0123']);
 assert.throws(()=>buildPlan(account,'Bela 1234',[],'pin'),/available unassigned/);
 assert.deepEqual(buildPlan(account,'Chris 4321',[],'pin').profilePins,['4321']);
 assert.deepEqual(buildPlan(account,'Chris',[],'pin-remove').profilePins,['']);
 assert.equal(buildPlan(account,'Chris',[],'pin-remove').pinRemove,true);
 assert.throws(()=>buildPlan(account,'Missing 1234',[],'pin'),/exact, unique/);
 assert.throws(()=>buildPlan(account,'Alicia',[],'pin'),/4-digit PIN/);
});
test('existing PIN job reserves profile, needs v14 and saves verified PIN without replacing identity',async()=>{
 const crypto=require('node:crypto'),token='existing-pin-test-token-not-production-123',bridge='existing-pin-test-bridge-not-production-123';
 const previousToken=process.env.CRUNCHYROLL_WORKER_TOKEN,previousBridge=process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;
 process.env.CRUNCHYROLL_WORKER_TOKEN=token;process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE=bridge;
 try{
  const actions=new Map(),commands=new Map(),routes=new Map(),flow=new Map(),account={...stock(),originalExpiry:'2099-12-31'},data={},messages=[];
  account.profiles[0]={...account.profiles[0],pin:'',primary:true,crProfileRoute:'/profiles/manage/primary',crIdentityEmail:account.email,status:'Available'};
  let failSave=false;
  const savedStates=[];
  const record=async(...args)=>{messages.push(args);return {message_id:messages.length};};
  const handle=mount({bot:{command:(key,handler)=>commands.set(key,handler),action:(k,h)=>actions.set(k,h),telegram:{sendMessage:record,editMessageText:record}},app:{post:(k,...f)=>routes.set(k,f)},data,stocks:[account],flow,save:async()=>{if(failSave)throw Error('fixture save failed');savedStates.push(account.profiles.slice(0,3).map(profile=>profile.pin));},requireAdmin:async()=>true,syncStock:async()=>{}});
  const ctx={from:{id:1},chat:{id:1,type:'private'},reply:record,answerCbQuery:async()=>{},callbackQuery:{message:{message_id:1}}};
  const action=async value=>{const [pattern,fn]=[...actions].find(([k])=>k instanceof RegExp&&k.test(value));ctx.match=value.match(pattern);return fn(ctx);};
  const identity=Buffer.from(account.id+':'+account.email).toString('base64url'),key='cr1.'+identity+'.'+crypto.createHmac('sha256',token).update('cr-worker-v1:'+identity).digest('base64url');
  const call=async(name,body)=>{const [auth,fn]=routes.get('/api/cr-worker/'+name);const req={body,get:h=>h==='Authorization'?'Bearer '+key:bridge};const out={};const res={set(){},json(v){out.body=v;return res;},sendStatus(v){out.code=v;return res;}};let next=false;await auth(req,res,()=>next=true);if(next)await fn(req,res);return out;};
  await action('crrep:pin:'+account.id);await handle(ctx,account,'Alicia 0123\nBela 2345');
  assert.doesNotMatch(messages.at(-1)[0],/0123/);
  await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
  assert.ok(account.profiles[0].reservedForItemId);
  assert.equal((await call('claim',{email:account.email,version:11})).body.job,null);
  const job=(await call('claim',{email:account.email,version:14})).body.job;
  assert.equal(job.mode,'pin');assert.deepEqual(job.profilePins,['0123','2345']);
  await call('progress',{id:job.id,claimId:job.claimId,code:'pinning',profileId:'p0',name:'Alicia'});
  const reviewed=await call('result',{id:job.id,claimId:job.claimId,outcome:'review',reason:'PROFILE_PIN_PASSWORD_DIALOG_UNCONFIRMED'});
  assert.equal(reviewed.body.status,'review');assert.ok(account.profiles[0].reservedForItemId);
  await action('crrep:resume-pin:'+job.id);
  const retry=(await call('claim',{email:account.email,version:14})).body.job;
  assert.equal(retry.id,job.id);assert.notEqual(retry.claimId,job.claimId);
  await call('result',{id:retry.id,claimId:retry.claimId,outcome:'review',reason:'PROFILE_PIN_PASSWORD_CONTINUE_MISSING'});
  await action('crrep:pin:'+account.id);await handle(ctx,account,'Alicia 9876');
  assert.doesNotMatch(messages.at(-1)[0],/9876/);
  await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
  assert.equal(data.crunchyrollProfileJobs[job.id].status,'review');
  assert.deepEqual(data.crunchyrollProfileJobs[job.id].names,['Bela']);
  assert.deepEqual(data.crunchyrollProfileJobs[job.id].profilePins,['2345']);
  assert.equal(account.profiles[1].reservedForItemId,job.id);
  const fresh=(await call('claim',{email:account.email,version:14})).body.job;
  assert.notEqual(fresh.id,job.id);assert.deepEqual(fresh.profilePins,['9876']);assert.equal(account.profiles[0].reservedForItemId,fresh.id);
  const checkpoint={id:fresh.id,claimId:fresh.claimId,profileId:'p0',name:'Alicia',profileRoute:'/profiles/manage/primary',primary:true,pinCheckpoint:true};
  assert.equal((await call('progress',{...checkpoint,code:'pinning',profileRoute:'/profiles/manage/wrong'})).code,409);
  assert.equal((await call('progress',{...checkpoint,code:'pinning'})).body.pinCheckpointReady,true);
  const verifiedPin={...checkpoint,code:'pinned',profileRoute:'/profiles/manage/primary',primary:true};
  assert.equal((await call('progress',{...verifiedPin,claimId:job.claimId})).code,409);
  assert.equal((await call('progress',{...verifiedPin,profileRoute:'/profiles/manage/wrong'})).code,409);
  assert.equal(account.profiles[0].pin,'');
  failSave=true;
  assert.equal((await call('progress',verifiedPin)).code,503);
  failSave=false;
  assert.equal(account.profiles[0].pin,'');
  assert.equal(account.profiles[0].reservedForItemId,fresh.id);
  assert.equal((await call('progress',verifiedPin)).body.pinStored,true);
  assert.equal((await call('progress',verifiedPin)).body.pinStored,true);
  assert.equal(account.profiles[0].pin,'9876');
  assert.equal(account.profiles[0].reservedForItemId,null);
  assert.equal(account.profiles[1].pin,'1234');
  const result=await call('result',{id:fresh.id,claimId:fresh.claimId,outcome:'success',changes:[{profileId:'p0',name:'Alicia',primary:true,profileRoute:'/profiles/manage/primary',pinVerified:true}]});
  assert.equal(result.body.status,'done');
  assert.equal(account.profiles.length,5);assert.equal(account.profiles[0].id,'p0');assert.equal(account.profiles[0].pin,'9876');assert.equal(account.profiles[0].reservedForItemId,null);
  assert.equal(account.profiles[1].pin,'1234');
  await action('crrep:resume-pin:'+job.id);
  const remaining=(await call('claim',{email:account.email,version:14})).body.job;
  assert.equal(remaining.id,job.id);assert.deepEqual(remaining.names,['Bela']);
  const rest=await call('result',{id:remaining.id,claimId:remaining.claimId,outcome:'success',changes:[{profileId:'p1',name:'Bela',primary:false,profileRoute:'/profiles/manage/secondary',pinVerified:true}]});
  assert.equal(rest.body.status,'done');assert.equal(account.profiles[1].pin,'2345');assert.equal(account.profiles[1].reservedForItemId,null);
  assert.match(messages.at(-1).filter(value=>typeof value==='string').join(' '),/PIN সেভ হয়েছে · Bela · Stock আপডেট হয়েছে/);
  assert.ok(!messages.some(args=>args.some(value=>typeof value==='string'&&value.includes('PIN verified ·'))));

  const dispatch=async body=>{
    const [handler]=routes.get('/api/cr-worker/dispatch');
    const req={body,get:()=>bridge};
    let response;
    await handler(req,{set(){},json(value){response=value;},sendStatus(status){response=status;}});
    return response;
  };
  ctx.message={text:'/crlink '+account.email};
  await commands.get('crlink')(ctx);
  const olderLogin=await dispatch({version:14,activeStockId:account.id,workerPresent:true,waitingForProfile:true});
  assert.equal(olderLogin.login.action,'prepare');

  await action('crrep:pin:'+account.id);await handle(ctx,account,'Alicia 1122\nBela 3344');
  await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
  const queueOptions={hosted:true,version:14};
  const next=await dispatch({version:14,activeStockId:account.id,workerPresent:true,waitingForProfile:true});
  assert.equal(next.stockId,account.id);
  assert.equal(next.login,undefined);
  assert.deepEqual((await call('queue',queueOptions)).body,{pending:true});
  const pinQueue=(await call('queue',{...queueOptions,pinEntry:true})).body;
  assert.equal(pinQueue.pending,true);
  assert.match(pinQueue.pinEntryJobId,/^crrep-/);
  const pinClaim={...queueOptions,email:account.email,pinEntryJobId:pinQueue.pinEntryJobId};
  assert.equal((await call('claim',{...pinClaim,email:'wrong@example.test'})).code,403);
  assert.equal((await call('claim',{...pinClaim,pinEntryJobId:'stale'})).body.job,null);
  assert.equal((await call('claim',{...pinClaim,hosted:false})).code,403);
  const batch=(await call('claim',pinClaim)).body.job;
  assert.equal(batch.id,pinQueue.pinEntryJobId);
  const first={...checkpoint,id:batch.id,claimId:batch.claimId};
  const firstChange={profileId:'p0',name:'Alicia',profileRoute:'/profiles/manage/primary',primary:true,pinVerified:true};
  const secondChange={profileId:'p1',name:'Bela',profileRoute:'/profiles/manage/secondary',primary:false,pinVerified:true};
  const second={...first,...secondChange,code:'pinning',pinBatch:[firstChange]};
  assert.equal((await call('progress',{...first,code:'pinning',pinBatch:[]})).body.pinCheckpointReady,true);
  assert.equal((await call('progress',{...second,pinBatch:[{...firstChange,profileRoute:'/profiles/manage/wrong'}]})).code,409);
  assert.equal((await call('progress',second)).body.pinCheckpointReady,true);
  assert.equal(account.profiles[0].pin,'9876');
  assert.equal(account.profiles[0].reservedForItemId,batch.id);
  assert.equal(account.profiles[1].pin,'2345');
  assert.equal(account.profiles[1].reservedForItemId,batch.id);
  const partial=await call('result',{id:batch.id,claimId:batch.claimId,outcome:'review',reason:'PROFILE_PIN_SAVE_RESPONSE_NOT_OBSERVED'});
  assert.equal(partial.body.status,'review');
  assert.equal(data.crunchyrollProfileJobs[batch.id].partialCount,1);
  assert.match(messages.at(-1).filter(value=>typeof value==='string').join(' '),/saved to stock · Alicia/);
  assert.equal(account.profiles[0].pin,'1122');
  assert.equal(account.profiles[0].reservedForItemId,null);
  assert.equal(account.profiles[1].pin,'2345');
  assert.equal(account.profiles[1].reservedForItemId,batch.id);
  await action('crrep:resume-pin:'+batch.id);
  assert.equal(data.crunchyrollProfileJobs[batch.id].status,'review','a lost save response requires live reconciliation');
  assert.equal(account.profiles[1].reservedForItemId,batch.id);

  await action('crrep:pin:'+account.id);await handle(ctx,account,'Alicia 1357\nBela 2468\nChris 3579');
  await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
  const fullBatch=(await call('claim',{...queueOptions,email:account.email})).body.job;
  assert.equal(fullBatch.targets.length,3);
  const allChanges=[firstChange,secondChange,{profileId:'p2',name:'Chris',profileRoute:'/profiles/manage/third',primary:false,pinVerified:true}];
  const baseline=['1122','2345','1234'];
  const savedFrom=savedStates.length;
  for(let index=0;index<allChanges.length;index++){
    const progress={...allChanges[index],id:fullBatch.id,claimId:fullBatch.claimId,code:'pinning',
      pinCheckpoint:true,pinBatch:allChanges.slice(0,index)};
    assert.equal((await call('progress',progress)).body.pinCheckpointReady,true);
    assert.deepEqual(account.profiles.slice(0,3).map(profile=>profile.pin),baseline);
  }
  assert.ok(savedStates.slice(savedFrom).every(pins=>JSON.stringify(pins)===JSON.stringify(baseline)));
  const completed=await call('result',{id:fullBatch.id,claimId:fullBatch.claimId,outcome:'success',changes:allChanges});
  assert.equal(completed.body.status,'done');
  assert.deepEqual(savedStates.at(-1),['1357','2468','3579']);
  assert.deepEqual(account.profiles.slice(0,3).map(profile=>profile.reservedForItemId),[null,null,null]);
  assert.match(messages.at(-1).filter(value=>typeof value==='string').join(' '),/PIN সেভ হয়েছে · Alicia, Bela, Chris · Stock আপডেট হয়েছে/);
 }finally{if(previousToken===undefined)delete process.env.CRUNCHYROLL_WORKER_TOKEN;else process.env.CRUNCHYROLL_WORKER_TOKEN=previousToken;if(previousBridge===undefined)delete process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;else process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE=previousBridge;}
});


test('combined Name & PIN resumes only unfinished PIN profiles and retains completed checkpoint',async()=>{
 const crypto=require('node:crypto');
 const token='fixture-stock-runner-token-no-production';
 const previousToken=process.env.CRUNCHYROLL_WORKER_TOKEN;
 process.env.CRUNCHYROLL_WORKER_TOKEN=token;
 try{
  const account={...stock(),originalExpiry:'2099-12-31'};
  account.profiles=account.profiles.map((p,i)=>({...p,primary:i===0,status:'Available',
    crProfileRoute:'/profiles/manage/fixture'+i,crIdentityEmail:account.email}));
  const actions=new Map(),routes=new Map(),data={},flow=new Map(),messages=[];
  const record=async(...args)=>{messages.push(args);return {message_id:messages.length};};
  const handle=mount({bot:{command(){},action:(k,h)=>actions.set(k,h),telegram:{sendMessage:record,editMessageText:record}},
    app:{post:(k,...f)=>routes.set(k,f)},data,stocks:[account],flow,save:async()=>{},
    requireAdmin:async()=>true,syncStock:async()=>{}});
  const ctx={from:{id:1},chat:{id:1,type:'private'},reply:record,answerCbQuery:async()=>{},callbackQuery:{message:{message_id:1}}};
  const action=async value=>{const [pattern,fn]=[...actions].find(([k])=>k instanceof RegExp&&k.test(value));ctx.match=value.match(pattern);return fn(ctx);};
  const identity=Buffer.from(account.id+':'+account.email).toString('base64url');
  const key='cr1.'+identity+'.'+crypto.createHmac('sha256',token).update('cr-worker-v1:'+identity).digest('base64url');
  const call=async(name,body)=>{
    const [auth,fn]=routes.get('/api/cr-worker/'+name);
    const req={body,get:h=>h==='Authorization'?'Bearer '+key:undefined};
    const out={};
    const res={set(){},json(v){out.body=v;return res;},sendStatus(v){out.code=v;return res;}};
    let next=false;await auth(req,res,()=>next=true);if(next)await fn(req,res);return out;
  };
  const claim=async()=> (await call('claim',{email:account.email,version:15})).body.job;
  await action('crrep:renamepin:'+account.id);
  await handle(ctx,account,'1 Fixture North 0427\n2 Fixture South 5680');
  await action(messages.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data);
  const rename=await claim();
  assert.equal(rename.mode,'rename');
  assert.equal(rename.syncBeforeRename,true);
  const snapshot={email:account.email,profiles:account.profiles.map(p=>({name:p.profile,route:p.crProfileRoute,primary:p.primary}))};
  assert.equal((await call('result',{id:rename.id,claimId:rename.claimId,outcome:'success',changes:[]})).code,409);
  const synced=await call('progress',{id:rename.id,claimId:rename.claimId,code:'profileSync',snapshot});
  assert.deepEqual(synced.body.unresolved,[]);
  const changes=rename.targets.map((target,index)=>({profileId:target.profileId,name:rename.names[index],
    primary:index===0,profileRoute:target.expectedRoute}));
  assert.equal((await call('result',{id:rename.id,claimId:rename.claimId,outcome:'success',changes})).body.status,'done');
  const phaseOne=JSON.stringify(data.crunchyrollProfileJobs[rename.id]);
  const pin=await claim();
  assert.equal(pin.mode,'pin');
  assert.equal(data.crunchyrollProfileJobs[pin.id].setupParentId,rename.id);
  const first={...changes[0],id:pin.id,claimId:pin.claimId,pinCheckpoint:true};
  assert.equal((await call('progress',{...first,code:'pinning',pinBatch:[]})).body.pinCheckpointReady,true);
  assert.equal((await call('progress',{...first,code:'pinned'})).body.pinStored,true);
  assert.equal((await call('result',{id:pin.id,claimId:pin.claimId,outcome:'review',
    reason:'PROFILE_PIN_SIDEBAR_UNCONFIRMED'})).body.status,'review');
  assert.equal(account.profiles[0].reservedForItemId,null);
  assert.equal(account.profiles[1].reservedForItemId,pin.id);
  await action('crrep:resume-pin:'+pin.id);
  const retry=await claim();
  assert.equal(retry.id,pin.id);
  assert.equal(retry.mode,'pin');
  assert.deepEqual(retry.targets.map(t=>[t.profileId,t.expectedRoute]),[['p1','/profiles/manage/fixture1']]);
  assert.deepEqual(retry.names,['Fixture South']);
  assert.equal(account.profiles[0].pin,'0427');
  const save=await call('result',{id:retry.id,claimId:retry.claimId,outcome:'success',changes:[{...changes[1],pinVerified:true}]});
  assert.equal(save.body.status,'done');
  assert.equal(account.profiles[1].pin,'5680');
  assert.equal(account.profiles[1].reservedForItemId,null);
  assert.equal(data.crunchyrollProfileJobs[pin.id].pinCheckpoints[0].profileId,'p0');
  assert.equal(JSON.stringify(data.crunchyrollProfileJobs[rename.id]),phaseOne);
  assert.equal(await claim(),null);
 }finally{
  if(previousToken===undefined)delete process.env.CRUNCHYROLL_WORKER_TOKEN;
  else process.env.CRUNCHYROLL_WORKER_TOKEN=previousToken;
 }
});

test('first sync is mandatory for fresh stock actions and verified targets avoid repeat scans',()=>{
 const {requiresProfileSync}=require('../lib/crunchyroll-stock');
 const account={...stock(),profiles:stock().profiles.map((p,i)=>({...p,crProfileRoute:'/profiles/manage/fixture'+i,crIdentityEmail:'new@example.test',primary:i===0}))};
 const actions=['rename','pin','replace','remove','add'].map(mode=>({mode,targets:mode==='add'?[{profileId:'new'}]:[{profileId:'p0',oldName:'Alicia'}]}));
 for(const job of actions)assert.equal(requiresProfileSync(job,account),true);
 account.crProfileSync={at:new Date().toISOString(),liveCount:5,accountEmail:account.email};
 for(const job of actions)assert.equal(requiresProfileSync(job,account),false);
 account.profiles[0].crSyncUnconfirmed=true;
 for(const job of actions)assert.equal(requiresProfileSync(job,account),true);
 account.profiles[0].crSyncUnconfirmed=false;
 account.profiles[1].crSyncMissing=true;
 assert.equal(requiresProfileSync(actions[1],account),false);
 assert.equal(requiresProfileSync(actions[4],account),true);
 account.profiles[1].crSyncMissing=false;
 account.email='different@example.test';
 assert.equal(requiresProfileSync(actions[1],account),true);
 assert.equal(requiresProfileSync({...actions[1],setupParentId:'earlier'},account),false);
 assert.equal(requiresProfileSync({mode:'rename-live',targets:[{liveName:'fixture'}]},account),false);
});

test('copied profile inputs accept numbered lines and selected name-PIN rows without numbers',()=>{
 const account={...stock(),originalExpiry:'2099-12-31'};
 account.profiles=account.profiles.map(p=>({...p,status:'Available'}));
 const a=buildPlan(account,'1. Nova 0427\n2) Mira 1234',[],'rename-pin');
 assert.deepEqual(a.names,['Nova','Mira']);assert.deepEqual(a.targets.map(p=>p.slot),[1,2]);
 const b=buildPlan(account,'Nova 0427\nMira 1234',[],'rename-pin',false,['p1','p3']);
 assert.deepEqual(b.targets.map(p=>p.slot),[2,4]);assert.deepEqual(b.setupPins,['0427','1234']);
 assert.throws(()=>buildPlan(account,'Nova 0427',[],'rename-pin'),/নির্বাচিত Profile/);
 const c=buildPlan(account,'MANAGE PROFILE PIN\nAlicia\nInstructions\nEXAMPLE (edit before sending)\n1. Alicia 0427',[],'pin');
 assert.deepEqual(c.names,['Alicia']);assert.deepEqual(c.profilePins,['0427']);
 const d=buildPlan({...account,profiles:account.profiles.slice(0,2)},'1. Nova 4827\n2. Mira 0427',[],'add');
 assert.deepEqual(d.names,['Nova','Mira']);
});

test('Prime Stock worker grants are one-use and commit only verified changes', async () => {
  const oldToken = process.env.CRUNCHYROLL_WORKER_TOKEN;
  const oldBridge = process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;
  const bridge = 'test-only-runner-bridge'.repeat(3);
  process.env.CRUNCHYROLL_WORKER_TOKEN = 'test-only-worker-token'.repeat(3);
  process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE = bridge;
  try {
    const activeStock = stock();
    const sold = {id:'sold',profile:'Sold profile',status:'Running',customerId:'customer',pin:'76543'};
    const prime = { id:'STK-0440', product:'Amazon Prime', email:'prime@example.test', password:'stored-fixture', profiles:[sold] };
    const routes = new Map(), commands = new Map(), messages = [], notified = [], refreshed = [];
    const data = {};
    let failSave = false;
    mount({
      bot: { command: (name, fn) => commands.set(name, fn), action() {},
        telegram: { sendMessage: async (...args) => notified.push(args) } },
      app: { post: (path, ...handlers) => routes.set(path, handlers) },
      data, save: async () => { if (failSave) throw Error('storage fixture'); },
      stocks: [activeStock, prime], requireAdmin: async () => true,
      syncStock: async row => refreshed.push(row.id), flow: new Map(),
    });
    const [access] = routes.get('/api/cr-worker/desktop-access');
    const [perform] = routes.get('/api/cr-worker/prime-stock');
    const call = async (handler, body, secret = bridge) => {
      const out = {};
      const res = { set() {}, json(value) { out.body = value; return res; }, sendStatus(code) { out.code = code; return res; } };
      await handler({ body, get: () => secret }, res);
      return out;
    };
    const command = async text => {
      await commands.get('primelive')({ from:{id:1}, chat:{id:1,type:'private'}, message:{text}, reply:async (...args) => messages.push(args) });
      return messages.at(-1);
    };
    const start = async (verb, pin = '') => {
      const [, options] = await command('/primelive prime@example.test '+verb+' Demo profile');
      const url = new URL(options.reply_markup.inline_keyboard[0][0].url);
      assert.equal(url.pathname, '/prime-stock');
      const [ticket, jobTicket] = url.hash.slice(1).split('&');
      const { body: session } = await call(access, { action:'open', ticket, stockId:activeStock.id });
      const request = { action:'start', ticket:session.admin, jobTicket, pin };
      assert.equal((await call(perform, request, 'wrong')).code, 403);
      assert.equal((await call(perform, {...request,ticket})).code, 401);
      assert.equal((await call(perform, {...request,action:'info'})).body.name,'Demo profile');
      assert.equal((await call(perform, request)).body.password,prime.password);
      assert.equal((await call(perform, request)).code,404);
      return { action:'finish', jobTicket, outcome:'verified', mutationPossible:true, pin };
    };

    const removeSold = await command('/primelive STK-0440 remove Sold profile');
    assert.match(removeSold[0],/সুরক্ষিত/);
    const add = await start('add','02468');
    assert.equal(prime.profiles.length,1);
    failSave = true;
    assert.equal((await call(perform,add)).code,503);
    assert.equal(prime.profiles.length,1);
    failSave = false;
    assert.equal((await call(perform,add)).body.state,'done');
    assert.equal((await call(perform,add)).body.state,'done');
    assert.equal(prime.profiles.length,2);
    const added = prime.profiles[1];
    assert.equal(added.pin,'02468');
    assert.equal((await call(perform,await start('pin','01234'))).body.state,'done');
    assert.equal(prime.profiles[1].pin,'01234');
    assert.equal((await call(perform,await start('unpin'))).body.state,'done');
    assert.equal(prime.profiles[1].pin,'');
    const remove = await start('remove');
    assert.ok(prime.profiles[1].reservedForItemId);
    assert.equal((await call(perform,remove)).body.state,'done');
    assert.equal(prime.profiles[1].status,'Deleted');
    assert.equal(prime.profiles[0],sold);
    assert.deepEqual(refreshed,Array(4).fill(prime.id));
    assert.equal(notified.length,4);
    const incomplete = await start('add','02468');
    const pending = await call(perform,{...incomplete,pin:'',outcome:'review',
      reason:'PRIME_PROFILE_LOCK_SAVE_NOT_VERIFIED',profileCreated:true});
    assert.equal(pending.body.state,'review');
    assert.equal(prime.profiles.at(-1).profile,'Demo profile');
    assert.equal(prime.profiles.at(-1).pin,'');
    assert.ok(prime.profiles.at(-1).reservedForItemId);
    assert.match((await command('/primelive STK-0440 pin Demo profile'))[0],/যাচাই বাকি/);
    assert.doesNotMatch(JSON.stringify({messages,notified,jobs:data.primeProfileJobs}),/stored-fixture|02468|01234/);
  } finally {
    if (oldToken === undefined) delete process.env.CRUNCHYROLL_WORKER_TOKEN;
    else process.env.CRUNCHYROLL_WORKER_TOKEN = oldToken;
    if (oldBridge === undefined) delete process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;
    else process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE = oldBridge;
  }
});

test('Prime batches reserve every named profile, save only the final results and refresh Telegram once', async () => {
  const oldToken = process.env.CRUNCHYROLL_WORKER_TOKEN;
  const oldBridge = process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;
  const bridge = 'test-only-runner-bridge'.repeat(3);
  process.env.CRUNCHYROLL_WORKER_TOKEN = 'test-only-worker-token'.repeat(3);
  process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE = bridge;
  try {
    const primary = {id:'prime-main',profile:'Main',primary:true,active:true,pin:'13579'};
    const names = ['Aster','Kai','Mira Sun','Rai','Wren'];
    const freshNames = ['Pine','Rook','Sora','River','Sana'];
    const pins = ['02341','02342','02343','02344','02345'];
    const prime = {id:'STK-0440',product:'Amazon Prime',email:'prime@example.test',password:'stock-secret',
      profiles:[primary,...names.map((profile,i) => ({id:'prime-'+i,profile,status:'Available',active:true,pin:''}))]};
    const current = stock();
    const routes = new Map(), commands = new Map(), refreshed = [], notified = [];
    const data = {};
    let saves = 0;
    let failSave = false;
    mount({
      bot:{command:(name,fn)=>commands.set(name,fn),action(){},telegram:{sendMessage:async (...args)=>notified.push(args)}},
      app:{post:(path,...handlers)=>routes.set(path,handlers)}, stockBecameAvailable:async()=>{},
      data,save:async()=>{saves++; if(failSave) throw Error('fixture write failure');},stocks:[current,prime],
      requireAdmin:async()=>true,syncStock:async row=>refreshed.push(row.id),flow:new Map(),
    });
    const [access]=routes.get('/api/cr-worker/desktop-access');
    const [worker]=routes.get('/api/cr-worker/prime-stock');
    const call=async (handler,body,secret=bridge)=>{
      const out={};
      const res={set(){},json(value){out.body=value;return res;},sendStatus(code){out.code=code;return res;}};
      await handler({body,get:()=>secret},res);
      return out;
    };
    const command=async (action,rows)=>{
      let reply;
      await commands.get('primelive')({from:{id:1},chat:{id:1,type:'private'},message:{text:'/primelive STK-0440 '+action+'\n'+rows.join('\n')},
        reply:async (...args)=>{reply=args;}});
      return reply;
    };
    const start=async (action,rows,values)=>{
      const [, options]=await command(action,rows);
      const url=new URL(options.reply_markup.inline_keyboard[0][0].url);
      const [ticket,jobTicket]=url.hash.slice(1).split('&');
      const {body:session}=await call(access,{action:'open',ticket,stockId:current.id});
      const request={action:'info',jobTicket,ticket:session.admin};
      assert.deepEqual((await call(worker,request)).body,{stockId:prime.id,names:rows,action});
      request.action='start';
      assert.equal((await call(worker,{...request,pins:[]})).code,422);
      const result=(await call(worker,{...request,pins:values})).body;
      assert.deepEqual(result.names,rows);
      if (action === 'add') {
        assert.equal(result.accountPinResetSupported,true);
        assert.equal(result.storedAccountPin,primary.pin);
      } else {
        assert.equal(result.storedAccountPin,undefined);
      }
      return {action:'finish',jobTicket,results:values.map((pin,index)=>({index,outcome:'verified',mutationPossible:true,pin}))};
    };

    assert.match((await command('remove',['Main','Kai']))[0],/সুরক্ষিত/);
    assert.match((await command('pin',['Aster','aster']))[0],/আলাদা/);
    const set=await start('pin',names,pins);
    assert.equal((await call(worker,{action:'account-pin-reset',jobTicket:set.jobTicket,accountPin:'98765'})).code,422);
    assert.equal(saves,1);
    assert.equal(prime.profiles.slice(1).filter(p=>p.reservedForItemId).length,5);
    assert.ok(prime.profiles.slice(1).every(p=>!p.pin));
    assert.deepEqual(refreshed,[]);
    assert.deepEqual((await call(worker,set)).body,{state:'done',reason:'',completed:5,total:5});
    assert.deepEqual(prime.profiles.slice(1).map(p=>p.pin),pins);
    assert.equal(saves,2);
    assert.equal(refreshed.length,1);

    const unpin=await start('unpin',names,names.map(()=>''));
    await call(worker,unpin);
    assert.ok(prime.profiles.slice(1).every(p=>!p.pin));
    assert.equal(refreshed.length,2);

    const remove=await start('remove',names,names.map(()=>''));
    await call(worker,remove);
    assert.deepEqual(prime.profiles.filter(p=>p.active!==false),[primary]);
    assert.equal(refreshed.length,3);

    const add=await start('add',freshNames,pins);
    const reset={action:'account-pin-reset',jobTicket:add.jobTicket,accountPin:'98765'};
    assert.equal((await call(worker,reset,'invalid')).code,403);
    failSave=true;
    assert.equal((await call(worker,reset)).code,503);
    assert.equal(data.primeVerifiedAccountPins[prime.id],undefined);
    assert.equal((await call(worker,add)).code,503);
    assert.deepEqual(prime.profiles.filter(p=>p.active!==false),[primary]);
    failSave=false;
    assert.deepEqual((await call(worker,reset)).body,{ok:true});
    const checkpointSaves=saves;
    assert.deepEqual((await call(worker,reset)).body,{ok:true});
    assert.equal(saves,checkpointSaves);
    assert.equal(data.primeVerifiedAccountPins[prime.id].pin,'98765');
    assert.equal(primary.pin,'13579');
    assert.equal(refreshed.length,3);
    await call(worker,add);
    await call(worker,add);
    assert.deepEqual(prime.profiles.filter(p=>p.active!==false).slice(1).map(p=>[p.profile,p.pin]),freshNames.map((n,i)=>[n,pins[i]]));
    assert.equal(refreshed.length,4);
    assert.equal(notified.length,4);

    const partial=await start('remove',freshNames,freshNames.map(()=>''));
    partial.results=[partial.results[0],{index:1,outcome:'review',mutationPossible:true,reason:'PRIME_PROFILE_REMOVAL_NOT_VERIFIED',pin:''}];
    assert.deepEqual((await call(worker,partial)).body,{state:'review',reason:'',completed:1,total:5});
    assert.deepEqual(prime.profiles.filter(p=>p.active!==false).map(p=>p.profile),['Main',...freshNames.slice(1)]);
    assert.deepEqual(prime.profiles.filter(p=>p.reservedForItemId).map(p=>p.profile),['Rook']);
    assert.match(notified.at(-1)[1],/5 সম্পন্ন|1\/5 সম্পন্ন/);
    assert.doesNotMatch(JSON.stringify(data.primeProfileJobs),/stock-secret|02341|02342|98765/);
  } finally {
    if (oldToken === undefined) delete process.env.CRUNCHYROLL_WORKER_TOKEN;
    else process.env.CRUNCHYROLL_WORKER_TOKEN=oldToken;
    if (oldBridge === undefined) delete process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;
    else process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE=oldBridge;
  }
});

test('Prime live-only removal leaves empty Stock untouched and import protects profiles with unknown PINs', async () => {
  const oldToken=process.env.CRUNCHYROLL_WORKER_TOKEN,oldBridge=process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;
  const bridge='prime-live-fixture-bridge'.repeat(3);
  process.env.CRUNCHYROLL_WORKER_TOKEN='prime-live-fixture-token'.repeat(3);
  process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE=bridge;
  try {
    const current=stock();
    const prime={id:'STK-0440',email:'prime@example.test',product:'Amazon Prime',password:'fixture-secret',profiles:[]};
    const data={orders:[{items:[{stockId:prime.id,profileName:'Sold live',status:'Processing'}]}]};
    const routes=new Map(),commands=new Map(),messages=[],refreshed=[];
    let available=0;
    mount({bot:{command:(name,fn)=>commands.set(name,fn),action(){},telegram:{sendMessage:async (...args)=>messages.push(args)}},
      app:{post:(path,...handlers)=>routes.set(path,handlers)},data,stocks:[current,prime],
      save:async()=>{},requireAdmin:async()=>true,syncStock:async row=>refreshed.push(row.id),
      stockBecameAvailable:async()=>{available++;},flow:new Map()});
    const [worker]=routes.get('/api/cr-worker/prime-stock');
    const [access]=routes.get('/api/cr-worker/desktop-access');
    const call=async (handler,body)=>{
      const out={};
      const res={set(){},json(value){out.body=value;return res;},sendStatus(code){out.code=code;return res;}};
      await handler({body,get:()=>bridge},res);
      return out;
    };
    const command=async (action,names)=>{
      let out;
      await commands.get('primelive')({from:{id:1},chat:{id:1,type:'private'},
        message:{text:'/primelive STK-0440 '+action+'\n'+names.join('\n')},reply:async (...args)=>{out=args;}});
      return out;
    };
    const start=async(action,names,pins)=>{
      const [,options]=await command(action,names);
      const [ticket,jobTicket]=new URL(options.reply_markup.inline_keyboard[0][0].url).hash.slice(1).split('&');
      const {body:session}=await call(access,{action:'open',ticket,stockId:current.id});
      const opened=await call(worker,{action:'start',ticket:session.admin,jobTicket,pin:pins[0],pins});
      assert.equal(opened.body.action,action);
      return {action:'finish',jobTicket};
    };

    assert.match((await command('remove',['Test One']))[0],/import অথবা remove-live/);
    assert.match((await command('remove-live',['Sold live']))[0],/অর্ডারের সঙ্গে যুক্ত/);
    const remove=await start('remove-live',['Test One','Test Two'],['02468','']);
    assert.deepEqual((await call(worker,{...remove,results:[0,1].map(index=>({index,outcome:'verified',mutationPossible:true,pin:''}))})).body,
      {state:'done',reason:'',completed:2,total:2});
    assert.deepEqual(prime.profiles,[]);
    assert.deepEqual(refreshed,[]);
    assert.match(messages[0][1],/শুধু Prime Video থেকে সরানো হয়েছে/);

    const importReply=await command('import',['Mother','Locked']);
    assert.match(importReply[0],/কিউতে আছে/);
    assert.equal(importReply.length,1);
    const {body:{jobTicket}}=await call(worker,{action:'next'});
    const {body:imported}=await call(worker,{action:'claim',jobTicket});
    assert.equal(imported.action,'import');
    assert.deepEqual(imported.requestedPins,['','']);
    const importedRows=imported.names.map((_,index)=>({index,outcome:'verified',mutationPossible:false,access:'pending-pin',pin:''}));
    assert.equal((await call(worker,{action:'finish',jobTicket,results:importedRows})).body.state,'done');
    assert.equal(refreshed.length,1);
    assert.equal(available,0);
    assert.deepEqual(prime.profiles.map(p=>[p.profile,p.status,p.pin]),[
      ['Mother','Inactive',''],['Locked','Inactive',''],
    ]);
    const locked=prime.profiles[1];
    assert.equal(locked.primeImportPinPending,true);
    assert.equal(require('../lib/domain').isAvailableProfile({...locked,status:'Available'}),false);
    assert.equal(require('../lib/domain').findAvailableProfile({profiles:[{...locked,status:'Available',reservedForItemId:'order-item'}]},
      {id:'order-item',stockProfileId:locked.id}),null);
    assert.match(messages[1][1],/Mother · সম্পন্ন · তালিকা থেকে যাচাই হয়েছে/);
    assert.match((await command('remove-live',['Mother']))[0],/remove ব্যবহার করো/);
    const recover=await start('pin',['Locked'],['03157']);
    assert.equal((await call(worker,{...recover,outcome:'verified',mutationPossible:true,pin:'03157'})).body.state,'done');
    assert.equal(prime.profiles[1].pin,'03157');
    assert.equal(prime.profiles[1].primeImportPinPending,false);
    assert.equal(require('../lib/domain').isAvailableProfile(prime.profiles[1]),true);
    assert.equal(available,1);

    assert.match((await command('motherpin',['Mother','Locked']))[0],/একটি মাদার প্রোফাইল/);
    const mother = prime.profiles[0];
    mother.pin = '0412';
    const motherReply = await command('motherpin',['Mother']);
    assert.match(motherReply[0],/ডেলিভারিতে Account PIN যাবে/);
    assert.equal(motherReply.length,1);
    const {body:{jobTicket:motherTicket}} = await call(worker,{action:'next'});
    const {body:motherJob} = await call(worker,{action:'claim',jobTicket:motherTicket});
    assert.equal(motherJob.accountPinResetSupported,true);
    assert.equal(motherJob.storedAccountPin,'0412');
    assert.deepEqual(motherJob.requestedPins,['']);
    assert.equal(require('../lib/domain').isAvailableProfile(mother),false);
    assert.deepEqual((await call(worker,{action:'account-pin-reset',jobTicket:motherTicket,accountPin:'0736'})).body,{ok:true});
    assert.equal(mother.pin,'0412');
    assert.equal((await call(worker,{action:'finish',jobTicket:motherTicket,outcome:'verified',mutationPossible:true,pin:'0736'})).body.state,'done');
    const availableMother = prime.profiles.find(row => row.id === mother.id);
    assert.equal(availableMother.primary,true);
    assert.equal(availableMother.pin,'0736');
    assert.equal(require('../lib/domain').isAvailableProfile(availableMother),true);
    assert.equal(available,2);
    assert.match((await command('remove',['Mother']))[0],/সুরক্ষিত/);
    assert.doesNotMatch(JSON.stringify(messages),/0412|0736/);
    assert.doesNotMatch(JSON.stringify(data.primeProfileJobs),/fixture-secret|02468|03157/);
  } finally {
    if (oldToken===undefined) delete process.env.CRUNCHYROLL_WORKER_TOKEN;
    else process.env.CRUNCHYROLL_WORKER_TOKEN=oldToken;
    if (oldBridge===undefined) delete process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE;
    else process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE=oldBridge;
  }
});
