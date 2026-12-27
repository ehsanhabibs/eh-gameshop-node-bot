'use strict';

const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { isAvailableProfile, slotLimit } = require('./domain');
const { markHistoryReleased } = require('./stock-view');

const actions = { add: 'প্রোফাইল অ্যাড', remove: 'প্রোফাইল রিমুভ', pin: 'PIN সেট', unpin: 'PIN লক বন্ধ' };
const ttl = 15 * 60 * 1000;
const normalize = value => String(value || '').trim().normalize('NFC').toLowerCase();
const active = stock => (stock.profiles || []).filter(p => p.active !== false && p.status !== 'Deleted');
const validName = value => typeof value === 'string' && value.length > 0 && value.length <= 60 && !/[\p{Cc}\p{Cf}]/u.test(value);
const validPin = value => typeof value === 'string' && /^\d{5}$/.test(value);
const ticketPattern = /^[\w-]{43}$/;
const hash = ticket => createHash('sha256').update(ticket).digest('base64url');
const usage = 'Prime Video Stock commands\n/primelive STK-0040 add Nova\n/primelive STK-0040 remove Nova\n/primelive STK-0040 pin Nova\n/primelive STK-0040 unpin Nova\n\nStock ID-এর জায়গায় ইমেইলও দিতে পারো।';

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
  const blockingJob = stock => Object.values(jobs()).find(job => job.stockId === stock.id && ['running', 'review'].includes(job.state));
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
  const label = job => 'Prime Video · ' + job.stockId + '\n' + actions[job.action] + ' · ' + job.name;

  async function draft(ctx, raw) {
    const match = raw.match(/^(\S+)\s+(add|remove|pin|unpin)\s+(.+)$/i);
    if (!match) return ctx.reply(usage);
    const [, identifier, verb, value] = match;
    const action = verb.toLowerCase();
    const stock = findStock(identifier);
    const name = value.trim().normalize('NFC');
    if (!validName(name)) return ctx.reply('প্রোফাইলের নাম ঠিক করে দাও।');
    if (typeof stock.password !== 'string' || !stock.password.trim()) return ctx.reply('এই Prime Stock-এ পাসওয়ার্ড সেভ করো।');
    if (blockingJob(stock)) return ctx.reply('এই Stock-এর একটি কাজ চলছে বা যাচাই বাকি। /primestatus ' + stock.id);
    const matches = active(stock).filter(profile => normalize(profile.profile) === normalize(name));
    if (action === 'add' && (matches.length || active(stock).length >= slotLimit(stock.product))) {
      return ctx.reply('Stock-এ একই নাম আছে, অথবা সব প্রোফাইল স্লট পূর্ণ।');
    }
    if (action !== 'add' && (matches.length !== 1 || protectedProfile(stock, matches[0], action))) {
      return ctx.reply('Stock-এ এই নামে একটি যোগ্য প্রোফাইল দরকার। প্রধান, বুক করা বা সক্রিয় কাস্টমারের প্রোফাইল সুরক্ষিত।');
    }
    const now = Date.now();
    for (const [key, request] of drafts) if (request.expires <= now) drafts.delete(key);
    const ticket = randomBytes(32).toString('base64url');
    const job = {
      id: 'prime-' + randomUUID(), stockId: stock.id, email: normalize(stock.email),
      cycle: Number(stock.cycle || 1), name: action === 'add' ? name : matches[0].profile, action,
      profileId: action === 'add' ? undefined : matches[0].id, chatId: String(ctx.chat.id),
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
      return ctx.reply(label(job) + '\n' + job.state + (job.reason ? ' · ' + job.reason : '') +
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
    const profile = stock?.profiles?.find(p => p.id === job.profileId && p.reservedForItemId === job.id);
    const prior = job.state;
    committing.add(job.id);
    job.state = 'closed';
    if (profile) profile.reservedForItemId = null;
    try {
      await save();
    } catch {
      job.state = prior;
      if (profile) profile.reservedForItemId = job.id;
      return ctx.reply('কাজটি বন্ধ করা যায়নি। আবার চেষ্টা করো।');
    } finally { committing.delete(job.id); }
    if (stock) await Promise.resolve().then(() => syncStock(stock)).catch(() => {});
    return ctx.reply(label(job) + '\nকাজটি বন্ধ হয়েছে।');
  });

  app.post('/api/cr-worker/prime-stock', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!bridgeAccess(req)) return res.sendStatus(403);
    const { action, ticket, jobTicket, pin = '' } = req.body || {};
    if (typeof jobTicket !== 'string' || !ticketPattern.test(jobTicket)) return res.sendStatus(400);
    const key = hash(jobTicket);
    if (action === 'info' || action === 'start') {
      if (typeof ticket !== 'string' || !hasAdmin(ticket)) return res.sendStatus(401);
      const job = drafts.get(key);
      if (!job || job.expires <= Date.now() || jobs()[key]) return res.sendStatus(404);
      if (action === 'info') return res.json({ stockId: job.stockId, name: job.name, action: job.action });
      const stock = stockById(job.stockId);
      if (!sameStock(stock, job) || typeof stock.password !== 'string' || !stock.password.trim() || blockingJob(stock)) return res.sendStatus(409);
      if (job.action === 'pin' ? !validPin(pin) : job.action === 'add' ? pin !== '' && !validPin(pin) : pin !== '') return res.sendStatus(422);
      let profile;
      try { profile = target(stock, job); } catch { return res.sendStatus(409); }
      const running = { ...job, state: 'running', expires: Date.now() + ttl, withPin: Boolean(pin) };
      if (profile) profile.reservedForItemId = job.id;
      jobs()[key] = running;
      committing.add(job.id);
      try { await save(); } catch {
        if (profile?.reservedForItemId === job.id) profile.reservedForItemId = null;
        delete jobs()[key];
        return res.sendStatus(503);
      } finally { committing.delete(job.id); }
      drafts.delete(key);
      return res.json({ stockId: stock.id, name: job.name, action: job.action, email: job.email,
        password: stock.password, profilePin: validPin(profile?.pin) ? profile.pin : '' });
    }

    if (action !== 'finish') return res.sendStatus(400);
    const job = jobs()[key];
    if (!job) return res.sendStatus(404);
    if (committing.has(job.id)) return res.sendStatus(503);
    if (['done', 'failed', 'review'].includes(job.state)) return res.json({ state: job.state, reason: job.reason });
    if (job.state !== 'running') return res.sendStatus(409);
    const { outcome, reason, mutationPossible, profileCreated } = req.body;
    if (!['verified', 'review'].includes(outcome) || typeof mutationPossible !== 'boolean' ||
        (outcome === 'verified' && (job.withPin ? !validPin(pin) : pin !== ''))) return res.sendStatus(422);
    const stock = stockById(job.stockId);
    let profile, state = outcome === 'verified' ? 'done' : mutationPossible ? 'review' : 'failed';
    let resultReason = typeof reason === 'string' && /^PRIME_[A-Z0-9_]{1,80}$/.test(reason) ? reason : '';
    if (state === 'done') {
      try {
        if (!sameStock(stock, job)) throw Error('PRIME_STOCK_CHANGED');
        profile = target(stock, job);
        if (profile && profile.reservedForItemId !== job.id) throw Error('PRIME_STOCK_RESERVATION_LOST');
      } catch {
        state = 'review';
        resultReason = 'PRIME_STOCK_CHANGED';
      }
    }
    let checkedNewProfile = false;
    if (state === 'review' && job.action === 'add' && profileCreated === true && sameStock(stock, job)) {
      try { target(stock, job); checkedNewProfile = true; } catch { /* Preserve the current Stock for review. */ }
    }
    const now = new Date().toISOString();
    const previous = stock?.profiles, updated = stock?.updatedAt;
    const reserved = previous?.find(p => p.id === job.profileId && p.reservedForItemId === job.id);
    let undoHistory = () => {};
    const priorProfileId = job.profileId;
    if (job.action === 'add' && (state === 'done' || checkedNewProfile)) {
      const id = stock.id + '-P-' + randomUUID().replace(/-/g,'').slice(0,12);
      stock.profiles = [...(previous || []), { id, profile: job.name, pin: state === 'done' ? pin : '',
        active: true, status: 'Available', ...(checkedNewProfile ? { reservedForItemId:job.id } : {}),
        createdAt: now, updatedAt: now, telegramMessages: [] }];
      if (checkedNewProfile) job.profileId = id;
      stock.updatedAt = now;
    } else if (state === 'done') {
      const changes = job.action === 'remove' ? { active: false, status: 'Deleted', pin: '', deletedAt: now } : { pin };
      stock.profiles = previous.map(p => p === profile ? { ...p, ...changes, reservedForItemId: null, updatedAt: now } : p);
      if (job.action === 'remove') undoHistory = markHistoryReleased(data, stock, [profile.id], now, job.chatId);
      stock.updatedAt = now;
    } else if (state === 'failed' && reserved) {
      stock.profiles = previous.map(p => p === reserved ? { ...p, reservedForItemId: null } : p);
    }
    Object.assign(job, { state, reason: resultReason });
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
