'use strict';

const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { isAvailableProfile, slotLimit } = require('./domain');
const { markHistoryReleased } = require('./stock-view');

const actions = { add: 'প্রোফাইল অ্যাড', remove: 'প্রোফাইল রিমুভ', pin: 'PIN সেট', unpin: 'PIN লক বন্ধ' };
const ttl = 15 * 60 * 1000;
const batchTtl = 35 * 60 * 1000;
const maxBatch = 5;
const normalize = value => String(value || '').trim().normalize('NFC').toLowerCase();
const active = stock => (stock.profiles || []).filter(p => p.active !== false && p.status !== 'Deleted');
const validName = value => typeof value === 'string' && value.length > 0 && value.length <= 60 && !/[\p{Cc}\p{Cf}]/u.test(value);
const validPin = value => typeof value === 'string' && /^\d{5}$/.test(value);
const ticketPattern = /^[\w-]{43}$/;
const hash = ticket => createHash('sha256').update(ticket).digest('base64url');
const usage = 'Prime Video Stock commands\n/primelive STK-0040 add Nova\n/primelive STK-0040 remove Nova\n/primelive STK-0040 pin Nova\n/primelive STK-0040 unpin Nova\n\nএকাধিক প্রোফাইলের জন্য একই কমান্ডে এক লাইনে একটি করে নাম দাও। Stock ID-এর জায়গায় ইমেইলও দিতে পারো।';

function createPrimeStockOperations({
  bot, app, data, stocks, save, syncStock, adminPrivate, bridgeAccess, hasAdmin,
  issueAccess, desktopUrl, eligibleStock, blockers, stockBecameAvailable = async () => {},
}) {
  const drafts = new Map();
  const jobs = () => (data.primeProfileJobs ||= {});
  const committing = new Set();
  const stockById = id => stocks.find(stock => stock.id === id);
  const findStock = identifier => {
    const matches = stocks.filter(stock => eligibleStock(stock) &&
      (normalize(stock.id) === normalize(identifier) || normalize(stock.email) === normalize(identifier)));
    if (matches.length !== 1) throw Error('Prime Video Stock পাওয়া যায়নি। Stock ID বা ইমেইল মিলিয়ে আবার দাও।');
    return matches[0];
  };
  const protectedProfile = (stock, profile, action, hold) =>
    profile.primary === true || profile.status === 'Running' && action !== 'remove' ||
    blockers(stock, profile, data.orders || [], action, hold).length > 0 ||
    action !== 'remove' && !isAvailableProfile({ ...profile, reservedForItemId: null });
  const blockingJob = stock => Object.values(jobs()).find(job => job.stockId === stock.id && (committing.has(job.id) || ['running', 'review'].includes(job.state)));
  const sameStock = (stock, job) => eligibleStock(stock) && normalize(stock.email) === job.email &&
    Number(stock.cycle || 1) === job.cycle;
  function target(stock, job) {
    const matches = active(stock).filter(profile => normalize(profile.profile) === normalize(job.name));
    if (job.action === 'add') {
      if (matches.length || active(stock).length >= slotLimit(stock.product)) throw Error('PRIME_STOCK_ADD_UNAVAILABLE');
      return null;
    }
    if (matches.length !== 1 || matches[0].id !== job.profileId ||
        protectedProfile(stock, matches[0], job.action, job.id)) throw Error('PRIME_STOCK_TARGET_UNAVAILABLE');
    return matches[0];
  }
  const label = job => 'Prime Video · ' + job.stockId + '\n' + actions[job.action] +
    (job.rows ? '\n' + job.rows.map(row => '• ' + row.name).join('\n') : ' · ' + job.name);
  const rowStates = {done:'সম্পন্ন', failed:'হয়নি', review:'যাচাই বাকি', skipped:'চালানো হয়নি', pending:'অপেক্ষায়'};
  const batchStatus = job => 'Prime Video · ' + job.stockId + '\n' + actions[job.action] +
    '\n' + job.rows.map(row => '• ' + row.name + ' · ' + rowStates[row.state || 'pending'] +
      (row.reason ? ' · ' + row.reason : '')).join('\n');

  async function draft(ctx, raw) {
    const match = raw.match(/^(\S+)[ \t]+(add|remove|pin|unpin)\s+([\s\S]+)$/i);
    if (!match) return ctx.reply(usage);
    const [, identifier, verb, value] = match;
    const action = verb.toLowerCase();
    const stock = findStock(identifier);
    const names = value.split(/\r?\n/).map(name => name.trim().normalize('NFC')).filter(Boolean);
    if (!names.length || names.length > maxBatch || !names.every(validName) ||
        new Set(names.map(normalize)).size !== names.length) {
      return ctx.reply('একসঙ্গে সর্বোচ্চ ৫টি আলাদা প্রোফাইলের নাম দাও। এক লাইনে একটি নাম।');
    }
    if (typeof stock.password !== 'string' || !stock.password.trim()) return ctx.reply('এই Prime Stock-এ পাসওয়ার্ড সেভ করো।');
    if (blockingJob(stock)) return ctx.reply('এই Stock-এর একটি কাজ চলছে বা যাচাই বাকি। /primestatus ' + stock.id);
    if (action === 'add' && active(stock).length + names.length > slotLimit(stock.product)) {
      return ctx.reply('এই Stock-এ তালিকার সব প্রোফাইল যোগ করার মতো খালি স্লট নেই।');
    }
    const rows = [];
    for (const name of names) {
      const matches = active(stock).filter(profile => normalize(profile.profile) === normalize(name));
      if (action === 'add' && matches.length) return ctx.reply(name + ' · এই নামটি Stock-এ আছে।');
      if (action !== 'add' && (matches.length !== 1 || protectedProfile(stock, matches[0], action))) {
        return ctx.reply(name + ' · একটি যোগ্য Stock প্রোফাইল দরকার। প্রধান, বুক করা বা সক্রিয় কাস্টমারের প্রোফাইল সুরক্ষিত।');
      }
      rows.push(action === 'add' ? { name } : { name: matches[0].profile, profileId: matches[0].id });
    }
    const now = Date.now();
    for (const [key, request] of drafts) if (request.expires <= now) drafts.delete(key);
    const ticket = randomBytes(32).toString('base64url');
    const job = {
      id: 'prime-' + randomUUID(), stockId: stock.id, email: normalize(stock.email),
      cycle: Number(stock.cycle || 1), ...(rows.length === 1 ? rows[0] : { rows }), action,
      chatId: String(ctx.chat.id),
      expires: now + ttl,
    };
    drafts.set(hash(ticket), job);
    return ctx.reply(label(job) + '\nকাজটি নিশ্চিত করতে লিংক খোলো। Amazon যাচাই চাইলে Runner অপেক্ষা করবে।', {
      reply_markup: { inline_keyboard: [[{ text: 'PRIME VIDEO · CONFIRM', url: desktopUrl + '/prime-stock#' + issueAccess() + '&' + ticket }]] },
    });
  }

  bot.command('primestatus', async ctx => {
    if (!await adminPrivate(ctx)) return;
    try {
      const stock = findStock(String(ctx.message?.text || '').replace(/^\/[^\s]+\s*/, '').trim());
      const job = blockingJob(stock) || Object.values(jobs()).reverse().find(row => row.stockId === stock.id);
      if (!job) return ctx.reply('এই Stock-এর কোনো Prime কাজ নেই।');
      const canRelease = !committing.has(job.id) && (job.state === 'review' || (job.state === 'running' && job.expires <= Date.now()));
      return ctx.reply((job.rows ? batchStatus(job) : label(job)) + '\n' + job.state + (job.reason ? ' · ' + job.reason : '') +
        (canRelease ? '\nPrime Video ও Stock নিজে মিলিয়ে নিশ্চিত হলে নিচের বাটনে কাজটি বন্ধ করো।' : ''),
        canRelease ? { reply_markup:{ inline_keyboard:[[{ text:'যাচাই করেছি · কাজটি বন্ধ করো', callback_data:'primeclose:'+job.id }]] } } : {});
    } catch (error) { return ctx.reply(error.message); }
  });

  bot.action(/^primeclose:(prime-[a-f0-9-]{36})$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const job = Object.values(jobs()).find(row => row.id === ctx.match[1]);
    if (!job || committing.has(job.id) || !(job.state === 'review' || job.state === 'running' && job.expires <= Date.now())) return;
    const stock = stockById(job.stockId);
    const reserved = stock?.profiles?.filter(p => p.reservedForItemId === job.id) || [];
    const prior = job.state;
    committing.add(job.id);
    job.state = 'closed';
    for (const profile of reserved) profile.reservedForItemId = null;
    try {
      await save();
    } catch {
      job.state = prior;
      for (const profile of reserved) profile.reservedForItemId = job.id;
      return ctx.reply('কাজটি বন্ধ করা যায়নি। আবার চেষ্টা করো।');
    } finally { committing.delete(job.id); }
    if (stock) await Promise.resolve().then(() => syncStock(stock)).catch(() => {});
    if (stock && job.rows?.some(row => row.state === 'done') && job.action === 'add') {
      await Promise.resolve().then(stockBecameAvailable).catch(() => {});
    }
    return ctx.reply(label(job) + '\nকাজটি বন্ধ হয়েছে।');
  });

  const resultReason = reason => typeof reason === 'string' && /^PRIME_[A-Z0-9_]{1,80}$/.test(reason) ? reason : '';
  const validResult = (result, withPin) => result && ['verified', 'review'].includes(result.outcome) &&
    typeof result.mutationPossible === 'boolean' && (result.outcome !== 'verified' ||
      (withPin ? validPin(result.pin) : result.pin === ''));

  function applyResult(stock, job, row, result, now) {
    const plan = { ...job, ...row };
    let profile;
    let state = result.outcome === 'verified' ? 'done' : result.mutationPossible ? 'review' : 'failed';
    let reason = resultReason(result.reason);
    const currentStock = sameStock(stock, job);
    if (state === 'done') {
      try {
        if (!currentStock) throw Error('PRIME_STOCK_CHANGED');
        profile = target(stock, plan);
        if (profile && profile.reservedForItemId !== job.id) throw Error('PRIME_STOCK_RESERVATION_LOST');
      } catch {
        state = 'review';
        reason = 'PRIME_STOCK_CHANGED';
      }
    }
    let addedForReview = false;
    if (state === 'review' && job.action === 'add' && result.profileCreated === true && currentStock) {
      try { target(stock, plan); addedForReview = true; } catch { /* Keep current Stock for review. */ }
    }
    const previous = stock?.profiles || [];
    const reserved = previous.find(p => p.id === row.profileId && p.reservedForItemId === job.id);
    let undoHistory = () => {};
    if (job.action === 'add' && (state === 'done' || addedForReview)) {
      const id = stock.id + '-P-' + randomUUID().replace(/-/g,'').slice(0,12);
      stock.profiles = [...previous, { id, profile: row.name, pin: state === 'done' ? result.pin : '',
        active: true, status: 'Available', ...(addedForReview ? { reservedForItemId:job.id } : {}),
        createdAt: now, updatedAt: now, telegramMessages: [] }];
      if (addedForReview) row.profileId = id;
      stock.updatedAt = now;
    } else if (state === 'done') {
      const changes = job.action === 'remove' ? { active: false, status: 'Deleted', pin: '', deletedAt: now } : { pin: result.pin };
      stock.profiles = previous.map(p => p === profile ? { ...p, ...changes, reservedForItemId: null, updatedAt: now } : p);
      if (job.action === 'remove') undoHistory = markHistoryReleased(data, stock, [profile.id], now, job.chatId);
      stock.updatedAt = now;
    } else if (state === 'failed' && reserved) {
      stock.profiles = previous.map(p => p === reserved ? { ...p, reservedForItemId: null } : p);
    }
    Object.assign(row, { state, reason });
    return { addedForReview, undoHistory };
  }

  async function finishBatch(job, body, res) {
    const { results, reason } = body;
    if (!Array.isArray(results) || results.length > job.rows.length ||
        !results.every((result, i) => result?.index === i && validResult(result, job.rows[i].withPin)) ||
        results.slice(0,-1).some(result => result.outcome !== 'verified' && result.mutationPossible)) return res.sendStatus(422);

    const stock = stockById(job.stockId);
    const previous = stock?.profiles;
    const updated = stock?.updatedAt;
    const nextRows = job.rows.map(row => ({ ...row }));
    const undoHistory = [];
    const now = new Date().toISOString();
    for (const [index, row] of nextRows.entries()) {
      if (index < results.length) {
        undoHistory.push(applyResult(stock, job, row, results[index], now).undoHistory);
      } else {
        row.state = 'skipped';
      }
    }
    const holds = new Set(nextRows.filter(row => row.state === 'review').map(row => row.profileId));
    if (stock?.profiles?.some(p => p.reservedForItemId === job.id && !holds.has(p.id))) {
      stock.profiles = stock.profiles.map(p => p.reservedForItemId === job.id && !holds.has(p.id) ? { ...p, reservedForItemId:null } : p);
    }
    const completed = nextRows.filter(row => row.state === 'done').length;
    const needsReview = nextRows.some(row => row.state === 'review');
    const state = needsReview ? 'review' : completed === nextRows.length ? 'done' : completed ? 'partial' : 'failed';
    const prior = { rows: job.rows, state: job.state, reason: job.reason };
    Object.assign(job, { rows: nextRows, state, reason: resultReason(reason) });
    committing.add(job.id);
    try { await save(); } catch {
      if (stock) { stock.profiles = previous; stock.updatedAt = updated; }
      for (const undo of undoHistory.reverse()) undo();
      Object.assign(job, prior);
      return res.sendStatus(503);
    } finally { committing.delete(job.id); }
    res.json({ state, reason: job.reason, completed, total: nextRows.length });
    if (stock && stock.profiles !== previous) {
      await Promise.resolve().then(() => syncStock(stock)).catch(() => {});
      if (job.action === 'add' && completed) await Promise.resolve().then(stockBecameAvailable).catch(() => {});
    }
    const summary = '\n' + completed + '/' + nextRows.length + ' সম্পন্ন।' +
      (completed ? ' যাচাই করা ফল একসঙ্গে Telegram Stock-এ সেভ হয়েছে।' : '') +
      (job.reason ? '\n' + job.reason : '') + (needsReview ? '\n/primestatus ' + job.stockId : '');
    await Promise.resolve().then(() => bot.telegram.sendMessage(Number(job.chatId), batchStatus(job) + summary)).catch(() => {});
  }

  app.post('/api/cr-worker/prime-stock', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!bridgeAccess(req)) return res.sendStatus(403);
    const { action, ticket, jobTicket, pin = '', pins } = req.body || {};
    if (typeof jobTicket !== 'string' || !ticketPattern.test(jobTicket)) return res.sendStatus(400);
    const key = hash(jobTicket);
    if (action === 'info' || action === 'start') {
      if (typeof ticket !== 'string' || !hasAdmin(ticket)) return res.sendStatus(401);
      const job = drafts.get(key);
      if (!job || job.expires <= Date.now() || jobs()[key]) return res.sendStatus(404);
      const publicInfo = { stockId: job.stockId, ...(job.rows ? { names:job.rows.map(row => row.name) } : { name:job.name }), action:job.action };
      if (action === 'info') return res.json(publicInfo);
      const stock = stockById(job.stockId);
      if (!sameStock(stock, job) || typeof stock.password !== 'string' || !stock.password.trim() || blockingJob(stock)) return res.sendStatus(409);
      const allowedPin = value => job.action === 'pin' ? validPin(value) :
        job.action === 'add' ? value === '' || validPin(value) : value === '';
      const rows = job.rows || [job];
      const values = job.rows ? pins : [pin];
      if (!Array.isArray(values) || values.length !== rows.length || !values.every(allowedPin)) return res.sendStatus(422);
      if (job.action === 'add' && active(stock).length + rows.length > slotLimit(stock.product)) return res.sendStatus(409);
      let profiles;
      try { profiles = rows.map(row => target(stock, { ...job, ...row })); } catch { return res.sendStatus(409); }
      const running = { ...job, state: 'running', expires: Date.now() + ttl, ...(job.rows
        ? { rows:job.rows.map((row,i) => ({ ...row, withPin:Boolean(values[i]) })), expires:Date.now()+batchTtl }
        : { withPin:Boolean(pin) }) };
      for (const profile of profiles) if (profile) profile.reservedForItemId = job.id;
      jobs()[key] = running;
      committing.add(job.id);
      try { await save(); } catch {
        for (const profile of profiles) if (profile?.reservedForItemId === job.id) profile.reservedForItemId = null;
        delete jobs()[key];
        return res.sendStatus(503);
      } finally { committing.delete(job.id); }
      drafts.delete(key);
      const profilePins = profiles.map(profile => validPin(profile?.pin) ? profile.pin : '');
      return res.json({ ...publicInfo, email:job.email, password:stock.password,
        ...(job.rows ? { profilePins } : { profilePin:profilePins[0] }) });
    }

    if (action !== 'finish') return res.sendStatus(400);
    const job = jobs()[key];
    if (!job) return res.sendStatus(404);
    if (committing.has(job.id)) return res.sendStatus(503);
    if (['done', 'failed', 'review', 'partial'].includes(job.state)) return res.json({ state:job.state, reason:job.reason,
      ...(job.rows ? { completed:job.rows.filter(row => row.state === 'done').length, total:job.rows.length } : {}) });
    if (job.state !== 'running') return res.sendStatus(409);
    if (job.rows) return finishBatch(job,req.body,res);
    if (!validResult({ ...req.body, pin }, job.withPin)) return res.sendStatus(422);
    const stock = stockById(job.stockId);
    const previous = stock?.profiles, updated = stock?.updatedAt;
    const priorProfileId = job.profileId;
    const { addedForReview:checkedNewProfile, undoHistory } = applyResult(stock,job,job,{ ...req.body,pin },new Date().toISOString());
    const { state, reason:resultReason } = job;
    committing.add(job.id);
    try { await save(); } catch {
      if (stock) { stock.profiles = previous; stock.updatedAt = updated; }
      undoHistory();
      job.state = 'running';
      job.profileId = priorProfileId;
      delete job.reason;
      return res.sendStatus(503);
    } finally { committing.delete(job.id); }
    res.json({ state, reason: resultReason });
    if (stock && (state === 'done' || checkedNewProfile)) {
      await Promise.resolve().then(() => syncStock(stock)).catch(() => {});
      if (job.action === 'add' && state === 'done') await Promise.resolve().then(stockBecameAvailable).catch(() => {});
    }
    const summary = state === 'done' ? '\n✅ Prime Video-তে কাজ সম্পন্ন। Telegram Stock আপডেট হয়েছে।' :
      state === 'review' ? (checkedNewProfile ? '\n⚠️ প্রোফাইল Stock-এ রাখা হয়েছে। PIN যাচাই বাকি · ' : '\n⚠️ যাচাই বাকি · ') + resultReason + '\n/primestatus ' + job.stockId :
      '\n⏹ কাজ থেমেছে · ' + resultReason;
    await Promise.resolve().then(() => bot.telegram.sendMessage(Number(job.chatId), label(job) + summary)).catch(() => {});
  });

  return { draft, usage };
}

module.exports = { createPrimeStockOperations };
