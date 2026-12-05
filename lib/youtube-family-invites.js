'use strict';

const { randomUUID, timingSafeEqual } = require('node:crypto');
const { VALID_EMAIL, updateYoutubeItemStatus } = require('./youtube-requests');

const limit = 5;
const emailOf = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const isEmail = value => value.length <= 254 && VALID_EMAIL.test(value);
const terminal = item => ['Completed', 'Cancelled', 'Rejected'].includes(item.status);
const reserved = job => ['queued', 'sending', 'review', 'sent', 'cancel_queued', 'cancelling', 'cancel_review'].includes(job.state);

function mount({ app, bot, data, save, requireAdmin, updateParent, notifyOwner }) {
  const token = Buffer.from(process.env.YOUTUBE_FAMILY_WORKER_TOKEN || '');
  const managers = () => data.youtubeFamilyManagers ||= [];
  const jobs = () => data.youtubeFamilyInvites ||= [];
  const privateAdmin = ctx => ctx.chat?.type === 'private' && requireAdmin(ctx);
  const pendingOrders = () => (data.youtubeRequests || []).filter(order => order.type === 'family' && !order.sandbox);
  const occupied = manager => manager.initialUsed + jobs().filter(job => job.manager === manager.email && reserved(job)).length;
  const lastSeen = new Map();
  const ready = manager => Date.now() - (lastSeen.get(manager.email) || 0) < 45000;
  let writes = Promise.resolve();

  function autoPolicy(order) {
    const reseller = data.resellers?.[String(order.resellerId)];
    const policy = reseller?.youtubeFamilyAuto;
    if (order.source !== 'reseller_telegram' || !reseller?.active || !reseller.creditAuthorized || !policy?.enabled ||
        !['Pending Review', 'In Progress'].includes(order.status) ||
        !(Date.parse(order.createdAt) >= policy.since) || String(order.customerId) !== String(order.resellerId)) return null;
    const ledger = (data.ledger || []).find(entry => entry.orderId === order.id &&
      String(entry.resellerId) === String(order.resellerId) && entry.type === 'SALE_DUE' &&
      Number(entry.debit) === Number(order.price) && Number(entry.debit) > 0);
    return ledger ? policy : null;
  }

  async function queueAutomatic(managerEmail) {
    const manager = managers().find(account => account.email === managerEmail);
    if (!manager || occupied(manager) >= limit || token.length < 32) return;
    const added = [];
    for (const order of pendingOrders()) {
      const policy = autoPolicy(order);
      if (!policy || !['Pending Review', 'In Progress'].includes(order.status)) continue;
      for (const item of order.items || []) {
        if (occupied(manager) >= limit) break;
        const email = emailOf(item.email);
        if (item.status !== 'Pending Review' || Number(item.replacementCount || 0) || !isEmail(email) ||
            jobs().some(job => (job.orderId === order.id && job.itemId === item.id) || (job.email === email && reserved(job)))) continue;
        // Do not pick an address appearing on more than one open order item.
        if (pendingOrders().flatMap(o => o.items || []).filter(i => !terminal(i) && emailOf(i.email) === email).length !== 1) continue;
        const job = { id: randomUUID(), email, manager: manager.email, orderId: order.id, itemId: item.id,
          state: 'queued', source: 'auto', adminChatId: policy.adminChatId, createdAt: Date.now() };
        jobs().push(job);
        added.push({ job, order, item });
      }
    }
    if (!added.length) return;
    try { await save(); }
    catch (error) { jobs().splice(jobs().length - added.length, added.length); throw error; }
    for (const { job, order, item } of added) audit(job, 'auto_queued', order, item);
  }

  function audit(job, event, order, item) {
    console.log('YOUTUBE_FAMILY_AUDIT ' + JSON.stringify({
      event, orderId: job.orderId, itemId: job.itemId, jobId: job.id,
      state: job.state, source: job.source, reason: job.reason, cancelReason: job.cancelReason, orderStatus: order?.status, itemStatus: item?.status
    }));
  }

  function write(operation) {
    const task = writes.then(operation);
    writes = task.catch(() => {});
    return task;
  }

  async function initialize() {
    const config = process.env.YOUTUBE_FAMILY_BOOTSTRAP_MANAGER;
    if (!config) return;
    const [raw, used, extra] = config.trim().split(/\s+/);
    const email = emailOf(raw);
    if (!isEmail(email) || !/^[0-5]$/.test(used) || extra) {
      console.warn('YOUTUBE_FAMILY_BOOTSTRAP_MANAGER_INVALID');
      return;
    }
    await write(async () => {
      if (managers().some(manager => manager.email === email)) return;
      managers().push({ email, initialUsed: Number(used) });
      try { await save(); }
      catch (error) { managers().pop(); throw error; }
    });
  }

  function adminCommand(name, command) {
    bot.command(name, async ctx => {
      if (!await privateAdmin(ctx)) return;
      const args = ctx.message.text.trim().split(/\s+/).slice(1);
      try { return await command(ctx, args); }
      catch {
        console.error('YOUTUBE_FAMILY_COMMAND_NOT_SAVED', name);
        return ctx.reply('Family Invite-এর কাজ সেভ হয়নি। /invitestatus দিয়ে মিলিয়ে দেখো।');
      }
    });
  }

  adminCommand('invitemanager', async (ctx, args) => {
    const email = emailOf(args[0]);
    if (!isEmail(email) || args.length > 2 || (args[1] !== undefined && !/^[0-5]$/.test(args[1]))) {
      return ctx.reply('/invitemanager manager@example.com 0\nশেষ সংখ্যাটি আগে থেকে Google-এ থাকা সদস্য ও pending invite-এর মোট সংখ্যা।');
    }
    return write(async () => {
      if (managers().some(manager => manager.email === email)) return ctx.reply('এই Family Manager আগেই যোগ করা হয়েছে।');
      const manager = { email, initialUsed: Number(args[1] || 0) };
      managers().push(manager);
      try { await save(); }
      catch (error) { managers().pop(); throw error; }
      return ctx.reply(`Family Manager যোগ হয়েছে। স্লট ${manager.initialUsed}/${limit}।`);
    });
  });

  adminCommand('inviteauto', async (ctx, [id, mode, extra]) => {
    if (!/^\d+$/.test(id || '') || !['on', 'off', 'status'].includes(mode) || extra) return ctx.reply('/inviteauto RESELLER_ID on|off|status');
    return write(async () => {
      const reseller = data.resellers?.[id];
      if (!reseller) return ctx.reply('Reseller not found.');
      if (mode === 'status') return ctx.reply(`Auto Invite ${reseller.youtubeFamilyAuto?.enabled ? 'ON' : 'OFF'} · ${id}`);
      if (mode === 'on' && (!reseller.active || !reseller.creditAuthorized)) return ctx.reply('Active reseller credit authorization required.');
      if (mode === 'on' && reseller.youtubeFamilyAuto?.enabled) return ctx.reply('Auto Invite already ON.');
      const previous = reseller.youtubeFamilyAuto;
      reseller.youtubeFamilyAuto = { enabled: mode === 'on', since: Date.now(), adminChatId: ctx.chat.id };
      try { await save(); }
      catch (error) { reseller.youtubeFamilyAuto = previous; throw error; }
      return ctx.reply(`Auto Invite ${mode.toUpperCase()} · ${id}\nOnly new authorized Family orders. Already sending jobs may finish.`);
    });
  });

  adminCommand('invite', async (ctx, args) => {
    const [raw, orderId] = args;
    const email = emailOf(raw);
    if (!isEmail(email) || args.length > 2) return ctx.reply('/invite customer@example.com');
    if (token.length < 32) return ctx.reply('Family Invite worker সংযুক্ত নেই।');
    return write(async () => {
      const matches = pendingOrders().filter(order => !orderId || order.id.toLowerCase() === orderId.toLowerCase())
        .flatMap(order => (order.items || []).filter(item => !terminal(item) && emailOf(item.email) === email)
          .map(item => ({ order, item })));
      if (matches.length > 1) return ctx.reply(`একই ইমেইলে একাধিক অর্ডার আছে। /invite ${email} ORDER_ID ব্যবহার করো।\n${matches.map(match => match.order.id).join(', ')}`);
      if (!matches.length) return ctx.reply('এই ইমেইলের খোলা YouTube Family Invite অর্ডার পাওয়া যায়নি।');
      const { order, item } = matches[0];
      const previous = jobs().find(job => job.email === email && reserved(job));
      if (previous) return ctx.reply(`এই ইমেইলের আমন্ত্রণের অবস্থা ${previous.state} (${previous.orderId})।`);
      const manager = managers().find(account => occupied(account) < limit);
      if (!manager) return ctx.reply('খালি স্লটসহ Family Manager পাওয়া যায়নি। /invitestatus দেখো।');
      const job = { id: randomUUID(), email, manager: manager.email, orderId: order.id, itemId: item.id,
        state: 'queued', adminChatId: ctx.chat.id, createdAt: Date.now() };
      jobs().push(job);
      try { await save(); }
      catch (error) { jobs().pop(); throw error; }
      audit(job, 'queued', order, item);
      return ctx.reply(`${order.id} · আমন্ত্রণ কিউতে আছে\n${email}\nFamily Manager ${manager.email}\nবরাদ্দ ${occupied(manager)}/${limit}\n${ready(manager) ? 'Worker ready' : 'এই manager-এর worker সংযোগের অপেক্ষায়'}`);
    });
  });

  adminCommand('invitecancel', async (ctx, [raw, orderId, extra]) => {
    const email = emailOf(raw);
    if (!isEmail(email) || extra) return ctx.reply('/invitecancel customer@example.com [ORDER_ID]');
    if (token.length < 32) return ctx.reply('Family Invite worker সংযুক্ত নেই।');
    return write(async () => {
      const matches = jobs().filter(job => job.email === email && ['sent', 'cancel_queued', 'cancelling', 'cancel_review'].includes(job.state) &&
        (!orderId || String(job.orderId).toLowerCase() === orderId.toLowerCase()));
      if (matches.length !== 1) return ctx.reply(matches.length ? 'একাধিক আমন্ত্রণ আছে। ORDER_ID দাও।' : 'এই ইমেইলের পাঠানো ও রেকর্ড করা আমন্ত্রণ পাওয়া যায়নি।');
      const job = matches[0];
      if (job.state !== 'sent') return ctx.reply(`Cancellation status: ${job.state} · ${job.orderId}`);
      const before = { ...job };
      job.state = 'cancel_queued';
      job.cancelAdminChatId = ctx.chat.id;
      delete job.cancelReason;
      try { await save(); }
      catch (error) { delete job.cancelAdminChatId; Object.assign(job, before); throw error; }
      audit(job, 'cancel_queued');
      return ctx.reply(`${job.orderId} · Pending invitation cancellation queued.\n${email}\nGoogle-এ যাচাই না হওয়া পর্যন্ত স্লট ছাড়বে না।`);
    });
  });

  async function reportCancel(job) {
    try { await bot.telegram.sendMessage(job.cancelAdminChatId || job.adminChatId, [
      `${job.orderId} · ${job.email}`,
      job.state === 'cancelled' ? 'Google pending invitation বাতিল নিশ্চিত হয়েছে। স্লট খালি হয়েছে। Order ও হিসাব অপরিবর্তিত।' :
        `Cancellation ${job.state === 'sent' ? 'not confirmed / not performed' : job.state} · ${job.cancelReason || 'CHECK_GOOGLE_FAMILY'}`
    ].join('\n')); }
    catch { console.warn('YOUTUBE_FAMILY_CANCEL_NOTICE_FAILED', job.id); }
  }

  async function recordCancel(job, outcome, reason) {
    const before = { ...job };
    job.state = outcome === 'cancelled' ? 'cancelled' : outcome === 'review' ? 'cancel_review' : 'sent';
    if (outcome === 'cancelled') { job.cancelledAt = Date.now(); delete job.cancelReason; }
    else job.cancelReason = typeof reason === 'string' && /^[A-Z_]{3,48}$/.test(reason) ? reason : 'CHECK_GOOGLE_FAMILY';
    try { await save(); }
    catch (error) { delete job.cancelledAt; delete job.cancelReason; Object.assign(job, before); throw error; }
    audit(job, 'cancel_result_saved');
    void reportCancel(job);
  }

  adminCommand('invitecancelreview', async (ctx, [raw, result, extra]) => {
    const email = emailOf(raw);
    if (!isEmail(email) || !['cancelled', 'keep'].includes(result) || extra) return ctx.reply('/invitecancelreview customer@example.com cancelled|keep (আগে Google-এ যাচাই করো)');
    return write(async () => {
      const matches = jobs().filter(job => job.email === email && job.state === 'cancel_review');
      if (matches.length !== 1) return ctx.reply('একটি নির্দিষ্ট cancellation review পাওয়া যায়নি।');
      await recordCancel(matches[0], result === 'cancelled' ? 'cancelled' : 'failed', 'ADMIN_CONFIRMED_KEEP_SLOT');
      return ctx.reply(result === 'cancelled' ? 'বাতিলের ফলাফল সেভ ও স্লট মুক্ত হয়েছে।' : 'স্লট বরাদ্দ আগের মতো রাখা হয়েছে।');
    });
  });

  adminCommand('invitestatus', async ctx => {
    const capacity = managers().slice(0, 25).map(manager => `${manager.email} · ${occupied(manager)}/${limit} · ${ready(manager) ? 'Worker ready' : 'Worker offline'}`);
    const recent = jobs().slice(-12).reverse().map(job => `${job.orderId} · ${job.email} · ${job.state}${job.cancelReason || job.reason ? ' · ' + (job.cancelReason || job.reason) : ''}`);
    return ctx.reply(['YouTube Family Invite', ...(capacity.length ? capacity : ['Family Manager যোগ করা হয়নি।']), ...recent].join('\n').slice(0, 3900));
  });

  async function report(job, order) {
    try {
      await bot.telegram.sendMessage(job.adminChatId, [
        `${job.orderId} · ${job.email}`,
        job.state === 'sent' ? 'Google আমন্ত্রণ পাঠানো যাচাই হয়েছে। প্রাপকের গ্রহণ বাকি।' :
          `আমন্ত্রণের অবস্থা ${job.state} · ${job.reason}`
      ].join('\n'));
    } catch { console.warn('YOUTUBE_FAMILY_ADMIN_NOTICE_FAILED', job.id); }
    if (job.state === 'sent' && order) await notifyOwner(order).catch(() => console.warn('YOUTUBE_FAMILY_OWNER_NOTICE_FAILED', job.id));
  }

  function workerRoute(route, handler) {
    app.post('/api/youtube-family/' + route, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const presented = Buffer.from(req.get('authorization')?.match(/^Bearer (\S+)$/)?.[1] || '');
      if (token.length < 32 || token.length !== presented.length || !timingSafeEqual(token, presented)) return res.sendStatus(403);
      const manager = emailOf(req.body?.manager);
      if (!isEmail(manager) || !managers().some(account => account.email === manager)) return res.sendStatus(403);
      try { return await write(() => handler(req, res, manager)); }
      catch { if (!res.headersSent) return res.sendStatus(503); }
    });
  }

  workerRoute('claim', async (req, res, manager) => {
    lastSeen.set(manager, Date.now());
    const active = jobs().find(job => job.manager === manager && ['sending', 'cancelling'].includes(job.state));
    if (active) {
      if (Date.now() - active.claimedAt < 5 * 60_000) return res.json({ job: null });
      if (active.state === 'cancelling') {
        await recordCancel(active, 'review', 'CANCEL_RESULT_UNKNOWN');
        return res.json({ job: null });
      }
      active.state = 'review';
      active.reason = 'RESULT_UNKNOWN';
      try { await save(); }
      catch (error) { active.state = 'sending'; delete active.reason; throw error; }
      audit(active, 'claim_expired');
      void report(active);
    }
    const cancel = req.body?.supportsCancel === true && jobs().find(job => job.manager === manager && job.state === 'cancel_queued');
    if (cancel) {
      const before = { ...cancel };
      Object.assign(cancel, { state: 'cancelling', claimedAt: Date.now(), claim: randomUUID() });
      try { await save(); }
      catch (error) { Object.assign(cancel, before); throw error; }
      audit(cancel, 'cancel_claimed');
      return res.json({ job: { id: cancel.id, claim: cancel.claim, email: cancel.email, action: 'cancel' } });
    }
    await queueAutomatic(manager);
    const job = jobs().find(job => job.manager === manager && job.state === 'queued');
    if (!job) return res.json({ job: null });
    const order = pendingOrders().find(candidate => candidate.id === job.orderId);
    const item = order?.items.find(candidate => candidate.id === job.itemId);
    if (!item || terminal(item) || emailOf(item.email) !== job.email ||
        (job.source === 'auto' && (!autoPolicy(order) || item.status !== 'Pending Review' || Number(item.replacementCount || 0)))) {
      Object.assign(job, { state: 'failed', reason: 'ORDER_CHANGED' });
      try { await save(); }
      catch (error) { job.state = 'queued'; delete job.reason; throw error; }
      audit(job, 'order_changed', order, item);
      void report(job);
      return res.json({ job: null });
    }
    Object.assign(job, { state: 'sending', claimedAt: Date.now(), claim: randomUUID() });
    try { await save(); }
    catch (error) { job.state = 'queued'; delete job.claim; delete job.claimedAt; throw error; }
    audit(job, 'claimed', order, item);
    return res.json({ job: { id: job.id, claim: job.claim, email: job.email } });
  });

  workerRoute('status', async (_req, res, email) => {
    const manager = managers().find(account => account.email === email);
    await queueAutomatic(email);
    return res.json({ used: occupied(manager), limit, ready: ready(manager),
      pending: jobs().some(job => job.manager === email && (['queued', 'cancel_queued'].includes(job.state) ||
        (['sending', 'cancelling'].includes(job.state) && Date.now() - job.claimedAt >= 5 * 60_000))) });
  });

  async function recordResult(job, outcome, reason) {
    const order = pendingOrders().find(candidate => candidate.id === job.orderId);
    const item = order?.items.find(candidate => candidate.id === job.itemId);
    const before = { job: { ...job }, item: item && structuredClone(item), status: order?.status, updatedAt: order?.updatedAt };
    const confirmed = outcome === 'sent' && item && !terminal(item) && emailOf(item.email) === job.email;
    job.state = outcome === 'sent' && !confirmed ? 'review' : outcome;
    if (job.state === 'sent') delete job.reason;
    else job.reason = outcome === 'sent' ? 'ORDER_CHANGED_AFTER_INVITE' :
      (/^[A-Z_]{3,48}$/.test(reason) ? reason : 'CHECK_GOOGLE_FAMILY');
    if (confirmed) {
      updateYoutubeItemStatus(item, 'Completed', 'youtube-family-runner');
      updateParent(order);
    }
    try { await save(); }
    catch (error) {
      delete job.reason;
      Object.assign(job, before.job);
      if (item) Object.assign(item, before.item);
      if (order) Object.assign(order, { status: before.status, updatedAt: before.updatedAt });
      throw error;
    }
    audit(job, 'result_saved', order, item);
    void report(job, confirmed ? order : null);
  }

  adminCommand('invitereview', async (ctx, [raw, result, extra]) => {
    const email = emailOf(raw);
    if (!isEmail(email) || !['sent', 'unsent'].includes(result) || extra) {
      return ctx.reply('Google Family-তে মিলিয়ে /invitereview customer@example.com sent অথবা unsent পাঠাও।');
    }
    return write(async () => {
      const job = jobs().find(candidate => candidate.email === email && candidate.state === 'review');
      if (!job) return ctx.reply('এই ইমেইলের জন্য যাচাই বাকি এমন কাজ পাওয়া যায়নি।');
      await recordResult(job, result === 'sent' ? 'sent' : 'failed', 'CONFIRMED_UNSENT');
      if (job.state === 'review') return ctx.reply('আমন্ত্রণের খবর মিলেছে, তবে অর্ডারের ইমেইল বদলে গেছে। অর্ডারটি আলাদা করে যাচাই করো।');
      return ctx.reply(job.state === 'sent' ? 'পাঠানো আমন্ত্রণ সেভ হয়েছে।' : 'এই আমন্ত্রণের বরাদ্দ স্লট ছেড়ে দেওয়া হয়েছে।');
    });
  });

  workerRoute('result', async (req, res, manager) => {
    const { id, claim, outcome, reason } = req.body || {};
    const job = jobs().find(candidate => candidate.id === id && candidate.manager === manager && candidate.claim === claim && claim);
    if (!job) return res.sendStatus(409);
    if (job.state === 'cancelling') {
      if (!['cancelled', 'failed', 'review'].includes(outcome)) return res.sendStatus(400);
      await recordCancel(job, outcome, reason);
      return res.json({ state: job.state });
    }
    if (job.state !== 'sending') return res.json({ state: job.state });
    if (!['sent', 'failed', 'review'].includes(outcome)) return res.sendStatus(400);
    await recordResult(job, outcome, reason);
    return res.json({ state: job.state });
  });

  return { initialize };
}

module.exports = { mount };
