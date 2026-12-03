const { randomUUID, timingSafeEqual } = require('node:crypto');

const normalized = value => String(value || '').trim().toLowerCase();
const active = stock => (stock.profiles || []).filter(p => p.active !== false && p.status !== 'Deleted');
const isCrunchyrollStock = stock => stock && /crunchyroll/i.test(stock.product) &&
  stock.status !== 'Archived' && stock.lifecycleStatus !== 'Archived';
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const linked = p => p.customerId || p.customerLinked || p.resellerId || p.assignedOrderItemId || p.status === 'Running';
const occupied = p => linked(p) || p.reservedForItemId;
const hasOrderHistory = (orders, stockId, profileId) => orders.some(
  order => (order.items || []).some(item => item.stockId === stockId && item.stockProfileId === profileId)
);

function buildPlan(stock, input, orders = []) {
  if (!isCrunchyrollStock(stock) || !emailPattern.test(String(stock.email || '').trim())) {
    throw Error('Select an active Crunchyroll stock with a current email.');
  }
  const profiles = active(stock);
  const [selection, ...raw] = input.trim().split(/\s+/);
  const all = selection.toLowerCase() === 'all';
  if (!all && !/^[1-5](?:,[1-5])*$/.test(selection)) throw Error('Use slot 2, multiple slots 2,3,4,5, or all.');
  const slots = all ? [1, 2, 3, 4, 5] : selection.split(',').map(Number);
  const names = slots.length === 1 ? [raw.join(' ').trim()] :
    raw.join(' ').split(raw.join(' ').includes('|') ? '|' : /\s+/).map(n => n.trim());
  if (names.length !== slots.length || new Set(slots).size !== slots.length ||
      new Set(names.map(normalized)).size !== names.length ||
      names.some(n => !n || n.length > 60 || /[\p{Cc}]/u.test(n))) {
    throw Error('Send one distinct new name per slot. Use | between names with spaces.');
  }
  const roster = profiles.map(p => String(p.profile || '').trim());
  if (new Set(roster.map(normalized)).size !== roster.length || roster.some(n => !n) ||
      names.some(n => roster.some(old => normalized(old) === normalized(n)))) {
    throw Error('Current and new profile names must be distinct.');
  }
  if (profiles.some(p => !p.id) || new Set(profiles.map(p => p.id)).size !== profiles.length) {
    throw Error('Stock profile IDs are missing or duplicated.');
  }
  const targets = slots.map(slot => {
    const p = profiles[slot - 1];
    if (!p) throw Error(`Slot ${slot} is missing from Stock. Sync the stock profile list first.`);
    if (occupied(p) || hasOrderHistory(orders, stock.id, p.id)) {
      throw Error(`Slot ${slot} is linked, reserved, or has order history.`);
    }
    return { profileId: p.id, oldName: String(p.profile).trim(), slot };
  });
  return { all, names, targets, roster, email: normalized(stock.email), stockId: stock.id };
}

function mount({ bot, app, data, save, stocks, requireAdmin, syncStock, flow }) {
  const token = process.env.CRUNCHYROLL_WORKER_TOKEN || '';
  const jobs = () => (data.crunchyrollProfileJobs ||= {});
  const pending = new Map();
  const committing = new Set();
  const current = id => stocks.find(s => s.id === id);
  const inputHelp = 'Send 2 New name, 2,3 Name one | Name two, or all Raix Kiro Mika Sora Shio.';
  function checkEnabled() {
    if (token.length < 32) throw Error('Crunchyroll browser worker is not configured.');
  }
  function byEmail(email) {
    const matches = stocks.filter(s => isCrunchyrollStock(s) && normalized(s.email) === normalized(email));
    if (matches.length !== 1) throw Error('The current email must match exactly one active Crunchyroll stock.');
    return matches[0];
  }
  function samePlan(job, stock, reserve = false) {
    if (!isCrunchyrollStock(stock) || normalized(stock.email) !== job.email ||
        active(stock).map(p => String(p.profile || '').trim()).join('\n') !== job.roster.join('\n')) return false;
    return job.targets.every(t => !hasOrderHistory(data.orders || [], stock.id, t.profileId) &&
      active(stock).some(p => p.id === t.profileId && (reserve ? p.reservedForItemId === job.id && !linked(p) : !occupied(p))));
  }
  async function preview(ctx, stock, input) {
    checkEnabled();
    const plan = buildPlan(stock, input, data.orders);
    const id = randomUUID();
    pending.set(String(ctx.from.id), { id, plan, expires: Date.now() + 300000 });
    const lines = plan.all
      ? [`Primary → ${plan.names[0]}`, `Other four → ${plan.names.slice(1).join(', ')}`]
      : plan.targets.map((t, i) => `Slot ${t.slot}: ${t.oldName} → ${plan.names[i]}`);
    return ctx.reply([`Crunchyroll stock ${stock.id}`, plan.email, ...lines,
      'Deleted profiles lose their watch history and saved lists.'].join('\n'), {
      reply_markup: { inline_keyboard: [[
        { text: 'Confirm replace', callback_data: `crrep:yes:${id}` },
        { text: 'Cancel', callback_data: `crrep:no:${id}` }
      ]] }
    });
  }
  const reject = (ctx, e) => ctx.reply(e.message);
  async function adminPrivate(ctx) {
    if (!await requireAdmin(ctx)) return false;
    if (ctx.chat.type === 'private') return true;
    await ctx.reply('Use this action in the private admin chat.');
    return false;
  }
  bot.command('rep', async ctx => {
    if (!await adminPrivate(ctx)) return;
    const match = ctx.message.text.match(/^\/rep(?:@\w+)?\s+(\S+)\s+(.+)$/s);
    if (!match) return ctx.reply('Usage: /rep account@example.com 2 New name');
    try { return await preview(ctx, byEmail(match[1]), match[2]); }
    catch (e) { return reject(ctx, e); }
  });
  bot.action(/^crrep:stock:(STK-[\w-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    try {
      checkEnabled();
      const stock = current(ctx.match[1]);
      if (!isCrunchyrollStock(stock)) throw Error('Active Crunchyroll stock not found.');
      flow.set(ctx.from.id, { mode: 'crunchyrollReplace', stockId: stock.id });
      return ctx.reply([`Replace Crunchyroll profiles for ${stock.email}`, inputHelp].join('\n'));
    } catch (e) { return reject(ctx, e); }
  });
  bot.action(/^crrep:(yes|no):([a-f0-9-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const key = String(ctx.from.id);
    const entry = pending.get(key);
    if (!entry || entry.id !== ctx.match[2] || entry.expires < Date.now()) return ctx.reply('Preview expired. Open Replace Profiles again.');
    pending.delete(key);
    if (ctx.match[1] === 'no') return ctx.reply('Replacement cancelled.');
    try {
      const { plan, id } = entry;
      const stock = byEmail(plan.email);
      if (stock?.id !== plan.stockId || !samePlan(plan, stock)) throw Error('Stock changed. Open Replace Profiles again.');
      if (Object.values(jobs()).some(j => j.stockId === stock.id && (['queued','running','review'].includes(j.status) || committing.has(j.id)))) {
        throw Error('This stock already has a pending replacement or one that needs review.');
      }
      const job = { ...plan, id: 'crrep-' + id, status: 'queued', chatId: ctx.chat.id, createdAt: new Date().toISOString() };
      for (const p of active(stock)) if (job.targets.some(t => t.profileId === p.id)) p.reservedForItemId = job.id;
      jobs()[job.id] = job;
      try { await save(); } catch (e) {
        delete jobs()[job.id];
        for (const p of active(stock)) if (p.reservedForItemId === job.id) p.reservedForItemId = null;
        throw e;
      }
      return ctx.reply(`Queued ${stock.id}. Keep the Chrome worker open for ${plan.email}.`, {
        reply_markup: { inline_keyboard: [[
          { text: 'Cancel queued job', callback_data: `crrep:cancel:${job.id}` }
        ]] }
      });
    } catch (e) { return reject(ctx, e); }
  });


  bot.action(/^crrep:cancel:(crrep-[a-f0-9-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const job = jobs()[ctx.match[1]];
    if (!job || String(job.chatId) !== String(ctx.chat.id) || job.status !== 'queued') {
      return ctx.reply('The job is no longer queued.');
    }
    const slots = active(current(job.stockId) || {}).filter(p => p.reservedForItemId === job.id);
    job.status = 'cancelled';
    for (const p of slots) p.reservedForItemId = null;
    try { await save(); }
    catch (error) {
      job.status = 'queued';
      for (const p of slots) p.reservedForItemId = job.id;
      return reject(ctx, error);
    }
    return ctx.reply('Queued replacement cancelled.');
  });

  function authorized(req, res, next) {
    const actual = Buffer.from(req.get('Authorization') || '');
    const expected = Buffer.from('Bearer ' + token);
    if (token.length < 32 || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return res.sendStatus(401);
    }
    res.set('Cache-Control', 'no-store');
    next();
  }
  app.post('/api/cr-worker/claim', authorized, async (req, res) => {
    const email = normalized(req.body?.email);
    const job = Object.values(jobs()).find(j => j.email === email && j.status === 'queued');
    if (!job) return res.json({ job: null });
    const stock = current(job.stockId);
    const valid = samePlan(job, stock, true);
    job.status = valid ? 'running' : 'review';
    try {
      await save();
      if (!valid) {
        await bot.telegram.sendMessage(job.chatId, `Stock ${job.stockId} changed before Chrome started. Review the pending job.`).catch(() => {});
        return res.json({ job: null });
      }
      res.json({ job: { id: job.id, email, all: job.all, names: job.names, targets: job.targets, roster: job.roster } });
    } catch {
      job.status = 'queued';
      res.sendStatus(503);
    }
  });
  app.post('/api/cr-worker/result', authorized, async (req, res) => {
    const job = jobs()[req.body?.id];
    if (!job || !['running', 'done', 'review', 'stopped'].includes(job.status)) return res.sendStatus(404);
    if (committing.has(job.id)) return res.sendStatus(409);
    if (job.status !== 'running') return res.json({ status: job.status });
    const stock = current(job.stockId);
    const outcome = req.body?.outcome;
    const changes = req.body?.changes;
    const validOutcome = ['success', 'stopped', 'review'].includes(outcome);
    if (!validOutcome) return res.sendStatus(400);
    const validChanges = Array.isArray(changes) && changes.length === job.targets.length &&
      new Set(changes.map(c => c?.profileId)).size === changes.length &&
      new Set(changes.map(c => c?.name)).size === changes.length &&
      changes.every(c => job.targets.some(t => t.profileId === c.profileId) && job.names.includes(c.name) &&
        typeof c.primary === 'boolean') &&
      (job.all ? changes.filter(c => c.primary && c.name === job.names[0]).length === 1 :
        job.targets.every((t, i) => changes.some(c => c.profileId === t.profileId && c.name === job.names[i])));
    const canCommit = samePlan(job, stock, true);
    const final = canCommit && outcome === 'stopped' ? 'stopped' :
      canCommit && outcome === 'success' && validChanges ? 'done' : 'review';
    const snapshot = [];
    if (final !== 'review') {
      for (const profile of active(stock).filter(p => p.reservedForItemId === job.id)) {
        snapshot.push([profile, { profile: profile.profile, pin: profile.pin, reservedForItemId: profile.reservedForItemId }]);
        if (final === 'done') {
          const change = changes.find(c => c.profileId === profile.id);
          profile.profile = change.name;
          if (!change.primary) profile.pin = '';
        }
        profile.reservedForItemId = null;
      }
    }
    job.status = final;
    committing.add(job.id);
    try { await save(); }
    catch {
      snapshot.forEach(([profile, previous]) => Object.assign(profile, previous));
      job.status = 'running';
      return res.sendStatus(503);
    } finally {
      committing.delete(job.id);
    }
    const reason = String(req.body?.reason || '').match(/^[A-Z][A-Z0-9_]{0,55}$/)?.[0];
    await bot.telegram.sendMessage(job.chatId,
      `Crunchyroll ${job.stockId}: ${final}${reason ? ' · ' + reason : ''}`).catch(() => {});
    if (final !== 'review') await syncStock(stock).catch(() => {});
    res.json({ status: final });
  });
  return async function handleText(ctx, stock, input) {
    if (!await adminPrivate(ctx)) return;
    try { await preview(ctx, stock, input); flow.delete(ctx.from.id); }
    catch (e) { return reject(ctx, e); }
  };
}

module.exports = { buildPlan, mount, isCrunchyrollStock };
