'use strict';

const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { isAvailableProfile, slotLimit, todayKey } = require('./domain');
const { markHistoryReleased } = require('./stock-view');
const { validDate } = require('./expiry-maintenance');

const actions = { add: 'প্রোফাইল অ্যাড', remove: 'প্রোফাইল রিমুভ', rename: 'প্রোফাইল রিনেম', pin: 'PIN সেট', motherpin: 'মাদার প্রোফাইল Stock-এ চালু করো', unpin: 'PIN লক বন্ধ', import: 'লাইভ প্রোফাইল Stock-এ আনো', 'remove-live': 'শুধু Prime Video থেকে রিমুভ' };
const ttl = 15 * 60 * 1000;
const batchTtl = 35 * 60 * 1000;
const maxBatch = 5;
const addsStockProfile = action => action === 'add' || action === 'import';
const untrackedProfileAction = action => addsStockProfile(action) || action === 'remove-live';
const importsMotherProfile = job => job.action === 'motherpin' && job.importMother === true;
const acceptsInlinePin = action => action === 'add' || action === 'rename';
const pinRecovery = (profile, action) => profile?.primeImportPinPending === true && ['pin','unpin','motherpin'].includes(action);
const usesAccountPin = action => action === 'add' || action === 'motherpin';
const normalize = value => String(value || '').trim().normalize('NFC').toLowerCase();
const active = stock => (stock.profiles || []).filter(p => p.active !== false && p.status !== 'Deleted');
const validName = value => typeof value === 'string' && value.length > 0 && value.length <= 60 && !/[\p{Cc}\p{Cf}]/u.test(value);
const validPin = value => typeof value === 'string' && /^\d{5}$/.test(value);
const validAccountPin = value => typeof value === 'string' && /^\d{4,5}$/.test(value);
const ticketPattern = /^[\w-]{43}$/;
const hash = ticket => createHash('sha256').update(ticket).digest('base64url');
const usage = 'Prime Video Stock commands\n/primelive STK-0040 add Nova pin 12345\n/primelive STK-0040 remove Nova\n/primelive STK-0040 rename Nova to Mira pin 12345\n/primelive STK-0040 pin Nova 12345\n/primelive STK-0040 motherpin Main\n/primelive STK-0040 unpin Nova\n/primelive STK-0040 import Nova\n/primelive STK-0040 remove-live Nova\n\nAdd বা Rename-এ PIN দিতে লাইনের শেষে pin এবং ৫ অঙ্কের PIN লিখো। একাধিক প্রোফাইল হলে প্রতি লাইনে একটি করে দাও। Stock ID-এর জায়গায় ইমেইলও দিতে পারো।';

function createPrimeStockOperations({
  bot, app, data, stocks, save, syncStock, adminPrivate, bridgeAccess, hasAdmin,
  issueAccess, desktopUrl, eligibleStock, blockers, stockBecameAvailable = async () => {},
}) {
  const drafts = new Map();
  const queued = new Map();
  const jobs = () => (data.primeProfileJobs ||= {});
  const committing = new Set();
  const stockById = id => stocks.find(stock => stock.id === id);
  const findStock = identifier => {
    const matches = stocks.filter(stock => eligibleStock(stock) &&
      (normalize(stock.id) === normalize(identifier) || normalize(stock.email) === normalize(identifier)));
    if (matches.length !== 1) throw Error('Prime Video Stock পাওয়া যায়নি। Stock ID বা ইমেইল মিলিয়ে আবার দাও।');
    return matches[0];
  };
  const protectedProfile = (stock, profile, action, hold, withPin=false) =>
    (action === 'motherpin' ? !pinRecovery(profile,action) || hasActiveOrderByName(stock,profile.profile) ||
      active(stock).some(other => other.id !== profile.id && other.primary === true) : profile.primary === true) ||
    profile.status === 'Running' && action !== 'remove' ||
    action === 'rename' && withPin && hasActiveOrderByName(stock,profile.profile) ||
    blockers(stock, profile, data.orders || [], action === 'rename' && withPin ? 'pin' : action, hold).length > 0 ||
    action !== 'remove' && !isAvailableProfile({ ...profile, reservedForItemId:null,
      ...(pinRecovery(profile,action) ? {status:'Available',primeImportPinPending:false} : {}) });
  const blockingJob = stock => Object.values(jobs()).find(job => job.stockId === stock.id && (committing.has(job.id) || ['running', 'review'].includes(job.state)));
  function expireQueuedJobs() {
    const now = Date.now();
    for (const [key, {job}] of queued) if (job.expires <= now) {
      queued.delete(key);
      void Promise.resolve().then(() => bot.telegram.sendMessage(Number(job.chatId),
        label(job) + '\nRunner সময়ের মধ্যে কাজ নিতে পারেনি। আবার কমান্ড দাও।')).catch(() => {});
    }
  }
  function queuedJob(stock) {
    expireQueuedJobs();
    return [...queued.values()].find(request => request.job.stockId === stock.id)?.job;
  }
  const sameStock = (stock, job) => eligibleStock(stock) && normalize(stock.email) === job.email &&
    Number(stock.cycle || 1) === job.cycle;
  function storedAccountPin(stock, job) {
    const primary = active(stock).filter(profile => profile.primary === true);
    if (primary.length === 1 && validAccountPin(primary[0].pin)) return primary[0].pin;
    const saved = data.primeVerifiedAccountPins?.[stock.id];
    return saved?.email === job.email && saved.cycle === job.cycle && validAccountPin(saved.pin) ? saved.pin : '';
  }

  function hasActiveOrderByName(stock, name) {
    return (data.orders || []).some(order => (order.items || []).some(item => {
      if (item.profileReleasedAt || normalize(item.profileName) !== normalize(name) ||
        (item.stockId !== stock.id && normalize(item.accountEmail) !== normalize(stock.email))) return false;
      if (/^(pending|accepted|processing|awaiting stock|manual delivery)$/i.test(item.status || '')) return true;
      return !/^(rejected|cancelled|canceled|expired|refunded|replaced)$/i.test(item.status || '') &&
        (!validDate(item.customerExpiry) || item.customerExpiry >= todayKey());
    }));
  }
  function target(stock, job) {
    const profiles = active(stock);
    const matches = profiles.filter(profile => normalize(profile.profile) === normalize(job.name));
    const importMother = importsMotherProfile(job);
    if (untrackedProfileAction(job.action) || importMother) {
      if (matches.length) throw Error('PRIME_PROFILE_ALREADY_IN_STOCK');
      if (importMother && profiles.some(profile => profile.primary === true)) throw Error('PRIME_PRIMARY_ALREADY_IN_STOCK');
      if ((addsStockProfile(job.action) || importMother) && profiles.length >= slotLimit(stock.product)) {
        throw Error('PRIME_STOCK_ADD_UNAVAILABLE');
      }
      if (job.action !== 'add' && hasActiveOrderByName(stock,job.name)) throw Error('PRIME_PROFILE_LINKED_ORDER');
      return null;
    }
    if (matches.length !== 1 || matches[0].id !== job.profileId ||
        protectedProfile(stock, matches[0], job.action, job.id, job.withPin)) throw Error('PRIME_STOCK_TARGET_UNAVAILABLE');
    if (job.action === 'rename' && (active(stock).some(profile => profile.id !== job.profileId &&
        normalize(profile.profile) === normalize(job.newName)) || hasActiveOrderByName(stock,job.newName))) {
      throw Error('PRIME_PROFILE_RENAME_NAME_UNAVAILABLE');
    }
    return matches[0];
  }
  const namesForRow = row => row.newName ? row.name + ' → ' + row.newName : row.name;
  const label = job => 'Prime Video · ' + job.stockId + '\n' + actions[job.action] +
    (job.rows ? '\n' + job.rows.map(row => '• ' + namesForRow(row)).join('\n') : ' · ' + namesForRow(job));
  const rowStates = {done:'সম্পন্ন', failed:'হয়নি', review:'যাচাই বাকি', skipped:'চালানো হয়নি', pending:'অপেক্ষায়'};
  const statusMessages = {
    PRIME_IMPORT_PIN_PENDING:'তালিকা থেকে যাচাই হয়েছে · ডেলিভারি বন্ধ',
    PRIME_PRIMARY_ALREADY_IN_STOCK:'এই Stock-এ মাদার প্রোফাইল আগে থেকেই আছে।',
    PRIME_STOCK_ADD_UNAVAILABLE:'এই Stock-এ নতুন প্রোফাইল রাখার জায়গা নেই।',
    PRIME_PROFILE_LINKED_ORDER:'এই নামটি একটি সক্রিয় বা যাচাই বাকি অর্ডারের সঙ্গে যুক্ত।',
    PRIME_RENAME_PIN_PENDING:'নতুন নাম Stock-এ সেভ হয়েছে। PIN যাচাই বাকি, তাই ডেলিভারি বন্ধ।',
  };
  const statusReason = reason => Object.hasOwn(statusMessages,reason) ? statusMessages[reason] : reason;
  const batchStatus = job => 'Prime Video · ' + job.stockId + '\n' + actions[job.action] +
    '\n' + job.rows.map(row => '• ' + namesForRow(row) + ' · ' + rowStates[row.state || 'pending'] +
      (row.reason ? ' · ' + statusReason(row.reason) : '')).join('\n');

  async function draft(ctx, raw) {
    const match = raw.match(/^(\S+)[ \t]+(add|remove-live|remove|rename|pin|motherpin|unpin|import)\s+([\s\S]+)$/i);
    if (!match) return ctx.reply(usage);
    const [, identifier, verb, value] = match;
    const action = verb.toLowerCase();
    const stock = findStock(identifier);
    const rawLines = value.split(/\r?\n/).map(line => line.trim().normalize('NFC')).filter(Boolean);
    const inlineRows = acceptsInlinePin(action) ? rawLines.map(line => line.match(/^(.+?)\s+pin\s+(\S+)$/i)) : [];
    if (inlineRows.some(row => row && !validPin(row[2]))) {
      return ctx.reply('লাইনের শেষে pin লিখে ৫ অঙ্কের PIN দাও।');
    }
    const lines = rawLines.map((line,index) => inlineRows[index]?.[1] ?? line);
    const renames = action === 'rename' ? lines.map(line => /->|→/.test(line)
      ? line.split(/\s*(?:->|→)\s*/) : line.split(/\s+to\s+/i)) : [];
    if (renames.some(pair => pair.length !== 2 || !pair.every(validName) || pair[0] === pair[1]) ||
        new Set(renames.map(([,name]) => normalize(name))).size !== renames.length) {
      return ctx.reply('রিনেমের জন্য প্রতি লাইনে পুরোনো নাম -> নতুন নাম দাও।');
    }
    const pinRows = action === 'pin' ? lines.map(line => line.match(/^(.+?)\s+(\d{5})$/)) : [];
    const directPin = pinRows.length > 0 && pinRows.every(Boolean);
    if (pinRows.some(Boolean) && !directPin) return ctx.reply('PIN সেট করতে প্রতি লাইনে প্রোফাইলের নাম ও ৫ অঙ্কের PIN দাও।');
    const names = action === 'rename' ? renames.map(([name]) => name) : directPin ? pinRows.map(([,name]) => name) : lines;
    if (action === 'motherpin' && names.length !== 1) return ctx.reply('motherpin কমান্ডে শুধু একটি মাদার প্রোফাইলের নাম দাও।');
    if (!names.length || names.length > maxBatch || !names.every(validName) ||
        new Set(names.map(normalize)).size !== names.length) {
      return ctx.reply('একসঙ্গে সর্বোচ্চ ৫টি আলাদা প্রোফাইলের নাম দাও। এক লাইনে একটি নাম।');
    }
    if (typeof stock.password !== 'string' || !stock.password.trim()) return ctx.reply('এই Prime Stock-এ পাসওয়ার্ড সেভ করো।');
    if (blockingJob(stock) || queuedJob(stock)) return ctx.reply('এই Stock-এর একটি কাজ কিউতে, চলছে বা যাচাই বাকি। /primestatus ' + stock.id);
    if (addsStockProfile(action) && active(stock).length + names.length > slotLimit(stock.product)) {
      return ctx.reply('এই Stock-এ তালিকার সব প্রোফাইল যোগ করার মতো খালি স্লট নেই।');
    }
    const rows = [];
    for (const [index,name] of names.entries()) {
      const matches = active(stock).filter(profile => normalize(profile.profile) === normalize(name));
      if (action === 'motherpin' && matches.length === 0) {
        const row = {name,importMother:true};
        try { target(stock,{action,...row}); }
        catch (error) { return ctx.reply(statusReason(error.message)); }
        rows.push(row);
        continue;
      }
      if (action === 'motherpin' && matches.length === 1 && matches[0].primary === true &&
          validAccountPin(matches[0].pin) && isAvailableProfile(matches[0])) {
        return ctx.reply(matches[0].profile + ' · Stock-এ ডেলিভারির জন্য আগেই খালি আছে।');
      }
      if (untrackedProfileAction(action) && matches.length) return ctx.reply(name + ' · এই নামটি Stock-এ আছে।' +
        (action === 'remove-live' ? ' সরাতে remove ব্যবহার করো।' : ''));
      if (['import','remove-live'].includes(action) && hasActiveOrderByName(stock,name)) {
        return ctx.reply(name + ' · একটি সক্রিয় বা যাচাই বাকি অর্ডারের সঙ্গে যুক্ত।');
      }
      if (!untrackedProfileAction(action) && (matches.length !== 1 ||
          protectedProfile(stock, matches[0], action, undefined, Boolean(inlineRows[index])))) {
        return ctx.reply(name + (matches.length === 0 ? ' · Stock-এ নেই। Prime Video-তে থাকলে import অথবা remove-live ব্যবহার করো।' :
          ' · একটি যোগ্য Stock প্রোফাইল দরকার। প্রধান, বুক করা বা সক্রিয় কাস্টমারের প্রোফাইল সুরক্ষিত।'));
      }
      const row = untrackedProfileAction(action) ? { name } : { name: matches[0].profile, profileId: matches[0].id };
      if (action === 'rename') {
        row.newName = renames[index][1];
        const duplicate = active(stock).some(profile => profile.id !== row.profileId &&
          normalize(profile.profile) === normalize(row.newName));
        if (duplicate || hasActiveOrderByName(stock,row.newName)) return ctx.reply(row.newName + ' · এই নাম Stock বা সক্রিয় অর্ডারে ব্যবহার হচ্ছে।');
        if (row.name === row.newName) return ctx.reply(row.name + ' · নামটি Stock-এ আগেই এইভাবে আছে।');
      }
      rows.push(row);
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
    const requestedPins = names.map((_,index) => directPin ? pinRows[index][2] : inlineRows[index]?.[2] ?? '');
    const hasRequestedPins = requestedPins.some(Boolean);
    if (['rename','import','motherpin'].includes(action) || hasRequestedPins) {
      queued.set(hash(ticket), { ticket,job,values:requestedPins });
      if (hasRequestedPins && typeof ctx.deleteMessage === 'function') await ctx.deleteMessage().catch(() => {});
      const notice = action === 'motherpin' ? '\nPIN ও লক যাচাই হলে Stock আপডেট হবে। মাদার প্রোফাইলের ডেলিভারিতে Account PIN যাবে।' : '';
      return ctx.reply(label(job) + '\nকিউতে আছে। Runner নিজে শুরু করবে।' + notice + '\n/primestatus ' + stock.id);
    }
    drafts.set(hash(ticket), job);
    const instruction = action === 'pin'
      ? '\nTelegram থেকে চালাতে প্রতি লাইনে নামের পরে ৫ অঙ্কের PIN লিখে কমান্ড পাঠাও। চাইলে নিচের ফর্মও ব্যবহার করতে পারো।'
      : '\nকাজটি নিশ্চিত করতে লিংক খোলো। Amazon যাচাই চাইলে Runner অপেক্ষা করবে।';
    return ctx.reply(label(job) + instruction, {
      reply_markup: { inline_keyboard: [[{ text: 'PRIME VIDEO · CONFIRM', url: desktopUrl + '/prime-stock#' + issueAccess() + '&' + ticket }]] },
    });
  }

  bot.command('primestatus', async ctx => {
    if (!await adminPrivate(ctx)) return;
    try {
      const stock = findStock(String(ctx.message?.text || '').replace(/^\/[^\s]+\s*/, '').trim());
      const pending = queuedJob(stock);
      const job = blockingJob(stock) || pending || Object.values(jobs()).reverse().find(row => row.stockId === stock.id);
      if (!job) return ctx.reply('এই Stock-এর কোনো Prime কাজ নেই।');
      if (job === pending) return ctx.reply(label(job) + '\nকিউতে আছে।', {
        reply_markup:{inline_keyboard:[[{text:'কিউ থেকে বাতিল করো',callback_data:'primecancel:'+job.id}]]},
      });
      const canRelease = !committing.has(job.id) && (job.state === 'review' || (job.state === 'running' && job.expires <= Date.now()));
      return ctx.reply((job.rows ? batchStatus(job) : label(job)) + '\n' + job.state + (job.reason ? ' · ' + statusReason(job.reason) : '') +
        (canRelease ? '\nPrime Video ও Stock নিজে মিলিয়ে নিশ্চিত হলে নিচের বাটনে কাজটি বন্ধ করো।' : ''),
        canRelease ? { reply_markup:{ inline_keyboard:[[{ text:'যাচাই করেছি · কাজটি বন্ধ করো', callback_data:'primeclose:'+job.id }]] } } : {});
    } catch (error) { return ctx.reply(error.message); }
  });

  bot.action(/^primecancel:(prime-[a-f0-9-]{36})$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const entry = [...queued].find(([,request]) => request.job.id === ctx.match[1] && request.job.chatId === String(ctx.chat.id));
    if (!entry || jobs()[entry[0]]) return;
    queued.delete(entry[0]);
    return ctx.reply(label(entry[1].job) + '\nকিউ থেকে বাতিল হয়েছে।');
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
  function validResult(result, action, withPin) {
    if (!result || !['verified','review'].includes(result.outcome) || typeof result.mutationPossible !== 'boolean') return false;
    if (result.renameVerified === true) {
      return action === 'rename' && withPin && result.outcome === 'review' && result.mutationPossible && result.pin === '';
    }
    if (result.outcome !== 'verified') return true;
    if (action === 'import') {
      if (result.mutationPossible) return false;
      if (result.access === 'verified-pin') return withPin && validPin(result.pin);
      return ['open','pending-pin'].includes(result.access) && result.pin === '';
    }
    if (action === 'remove-live') return result.mutationPossible && result.pin === '';
    if (action === 'rename' && !result.mutationPossible) return false;
    if (action === 'motherpin') return validAccountPin(result.pin);
    return withPin ? validPin(result.pin) : result.pin === '';
  }

  function applyResult(stock, job, row, result, now) {
    const plan = { ...job, ...row };
    let profile;
    let state = result.outcome === 'verified' ? 'done' : result.mutationPossible ? 'review' : 'failed';
    let reason = resultReason(result.reason);
    const currentStock = sameStock(stock, job);
    const renameNeedsPin = state === 'review' && job.action === 'rename' && row.withPin && result.renameVerified === true;
    if (state === 'done' || renameNeedsPin) {
      try {
        if (!currentStock) throw Error('PRIME_STOCK_CHANGED');
        profile = target(stock, plan);
        if (profile && profile.reservedForItemId !== job.id) throw Error('PRIME_STOCK_RESERVATION_LOST');
      } catch {
        profile = undefined;
        state = job.action === 'import' ? 'failed' : 'review';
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
    const pendingImportPin = job.action === 'import' && state === 'done' && result.access === 'pending-pin';
    const pendingPin = pendingImportPin || addedForReview && row.withPin;
    const importMother = importsMotherProfile(plan);
    const createsStockProfile = addsStockProfile(job.action) || importMother;
    const activatesProfile = state === 'done' && (createsStockProfile && !pendingPin || pinRecovery(profile,job.action));
    if (createsStockProfile && (state === 'done' || addedForReview)) {
      const id = stock.id + '-P-' + randomUUID().replace(/-/g,'').slice(0,12);
      stock.profiles = [...previous, { id, profile: row.name, pin: state === 'done' ? result.pin : '',
        active: true, status: pendingPin ? 'Inactive' : 'Available',
        ...(importMother ? { primary:true } : {}),
        ...(pendingPin ? { primeImportPinPending:true } : {}),
        ...(addedForReview ? { reservedForItemId:job.id } : {}),
        createdAt: now, updatedAt: now, telegramMessages: [] }];
      if (addedForReview) row.profileId = id;
      if (pendingImportPin) reason = 'PRIME_IMPORT_PIN_PENDING';
      stock.updatedAt = now;
    } else if (state === 'done' && profile) {
      const changes = job.action === 'remove' ? { active: false, status: 'Deleted', pin: '', deletedAt: now } :
        job.action === 'rename' ? { profile:row.newName,...(row.withPin ? {pin:result.pin} : {}) } : { pin: result.pin };
      if (pinRecovery(profile,job.action)) Object.assign(changes,{status:'Available',primeImportPinPending:false});
      if (job.action === 'motherpin') changes.primary = true;
      stock.profiles = previous.map(p => p === profile ? { ...p, ...changes, reservedForItemId: null, updatedAt: now } : p);
      if (job.action === 'remove') undoHistory = markHistoryReleased(data, stock, [profile.id], now, job.chatId);
      stock.updatedAt = now;
    } else if (renameNeedsPin && profile) {
      stock.profiles = previous.map(p => p === profile ? {
        ...p,profile:row.newName,status:'Inactive',primeImportPinPending:true,updatedAt:now,
      } : p);
      stock.updatedAt = now;
      reason = 'PRIME_RENAME_PIN_PENDING';
    } else if (state === 'failed' && reserved) {
      stock.profiles = previous.map(p => p === reserved ? { ...p, reservedForItemId: null } : p);
    }
    Object.assign(row, { state, reason });
    return { addedForReview, undoHistory, activatesProfile };
  }

  async function finishBatch(job, body, res) {
    const { results, reason } = body;
    if (!Array.isArray(results) || results.length > job.rows.length ||
        !results.every((result, i) => result?.index === i && validResult(result, job.action, job.rows[i].withPin)) ||
        results.slice(0,-1).some(result => result.outcome !== 'verified' && result.mutationPossible)) return res.sendStatus(422);

    const stock = stockById(job.stockId);
    const previous = stock?.profiles;
    const updated = stock?.updatedAt;
    const nextRows = job.rows.map(row => ({ ...row }));
    const undoHistory = [];
    let newAvailability = false;
    const now = new Date().toISOString();
    for (const [index, row] of nextRows.entries()) {
      if (index < results.length) {
        const applied = applyResult(stock, job, row, results[index], now);
        undoHistory.push(applied.undoHistory);
        newAvailability ||= applied.activatesProfile;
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
      if (newAvailability) await Promise.resolve().then(stockBecameAvailable).catch(() => {});
    }
    const pending = nextRows.some(row => row.reason === 'PRIME_IMPORT_PIN_PENDING');
    const summary = '\n' + completed + '/' + nextRows.length + ' সম্পন্ন।' +
      (completed ? job.action === 'remove-live' ? ' শুধু Prime Video থেকে সরানো হয়েছে।' : ' যাচাই করা ফল একসঙ্গে Telegram Stock-এ সেভ হয়েছে।' : '') +
      (pending ? '\nতালিকা থেকে আনা প্রোফাইলগুলো ডেলিভারির জন্য খোলা হয়নি।' : '') +
      (job.reason ? '\n' + statusReason(job.reason) : '') + (needsReview ? '\n/primestatus ' + job.stockId : '');
    await Promise.resolve().then(() => bot.telegram.sendMessage(Number(job.chatId), batchStatus(job) + summary)).catch(() => {});
  }

  app.post('/api/cr-worker/prime-stock', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!bridgeAccess(req)) return res.sendStatus(403);
    const { action, ticket, jobTicket, pin = '', pins } = req.body || {};
    if (action === 'next') {
      expireQueuedJobs();
      for (const [key, request] of queued) {
        if (!jobs()[key]) return res.json({ jobTicket:request.ticket });
      }
      return res.json({});
    }
    if (typeof jobTicket !== 'string' || !ticketPattern.test(jobTicket)) return res.sendStatus(400);
    const key = hash(jobTicket);
    if (action === 'info' || action === 'start' || action === 'claim') {
      const direct = action === 'claim' ? queued.get(key) : null;
      if (action !== 'claim' && (typeof ticket !== 'string' || !hasAdmin(ticket))) return res.sendStatus(401);
      const job = action === 'claim' ? direct?.job : drafts.get(key);
      if (!job || job.expires <= Date.now() || jobs()[key]) return res.sendStatus(404);
      const publicInfo = { stockId: job.stockId, ...(job.rows ? { names:job.rows.map(row => row.name) } : { name:job.name }),
        ...(job.action === 'rename' ? job.rows ? { newNames:job.rows.map(row => row.newName) } : { newName:job.newName } : {}),
        action:job.action };
      if (action === 'info') return res.json(publicInfo);
      const stock = stockById(job.stockId);
      const rejectJobs = async () => {
        if (direct) {
          queued.delete(key);
          await Promise.resolve().then(() => bot.telegram.sendMessage(Number(job.chatId),
            label(job) + '\nStock বদলেছে বা প্রোফাইল এখন সুরক্ষিত। মিলিয়ে আবার কমান্ড দাও।')).catch(() => {});
        }
        return res.sendStatus(409);
      };
      if (!sameStock(stock, job) || typeof stock.password !== 'string' || !stock.password.trim() ||
          blockingJob(stock) || !direct && queuedJob(stock)) return rejectJobs();
      const allowedPin = value => job.action === 'pin' ? validPin(value) :
        ['add','rename','import','remove-live'].includes(job.action) ? value === '' || validPin(value) : value === '';
      const rows = job.rows || [job];
      const values = direct ? direct.values : job.rows ? pins : [pin];
      if (!Array.isArray(values) || values.length !== rows.length || !values.every(allowedPin)) return res.sendStatus(422);
      if (addsStockProfile(job.action) && active(stock).length + rows.length > slotLimit(stock.product)) return res.sendStatus(409);
      let profiles;
      try { profiles = rows.map((row,i) => target(stock, { ...job, ...row, withPin:Boolean(values[i]) })); }
      catch { return rejectJobs(); }
      const running = { ...job, ...(direct ? { direct:true } : {}), state: 'running', expires: Date.now() + ttl, ...(job.rows
        ? { rows:job.rows.map((row,i) => ({ ...row, withPin:Boolean(values[i]) })), expires:Date.now()+batchTtl }
        : { withPin:Boolean(values[0]) }) };
      for (const profile of profiles) if (profile) profile.reservedForItemId = job.id;
      jobs()[key] = running;
      committing.add(job.id);
      try { await save(); } catch {
        for (const profile of profiles) if (profile?.reservedForItemId === job.id) profile.reservedForItemId = null;
        delete jobs()[key];
        return res.sendStatus(503);
      } finally { committing.delete(job.id); }
      drafts.delete(key);
      queued.delete(key);
      const profilePins = profiles.map(profile => validPin(profile?.pin) ? profile.pin : '');
      const accountPin = usesAccountPin(job.action) ? storedAccountPin(stock,job) ||
        (job.action === 'motherpin' && validAccountPin(profiles[0]?.pin) ? profiles[0].pin : '') : '';
      return res.json({ ...publicInfo, email:job.email, password:stock.password,
        ...(usesAccountPin(job.action) ? {accountPinResetSupported:true} : {}),
        ...(accountPin ? {storedAccountPin:accountPin} : {}),
        ...(direct ? { requestedPins:values } : {}),
        ...(job.rows ? { profilePins } : { profilePin:profilePins[0] }) });
    }

    if (!['finish','account-pin-reset','manual-needed'].includes(action)) return res.sendStatus(400);
    const job = jobs()[key];
    if (!job) return res.sendStatus(404);
    if (committing.has(job.id)) return res.sendStatus(503);
    if (action === 'manual-needed') {
      const messages = {
        awaiting_approval:'Amazon যাচাই চাইছে।',
        awaiting_continue:'Amazon-এর Continue ধাপে তোমার সাহায্য লাগবে।',
        awaiting_puzzle:'Amazon পাজল যাচাই চাইছে।',
        awaiting_pin_form:'Prime-এ PIN ফর্ম খুলতে তোমার সাহায্য লাগবে।',
      };
      if (!job.direct || job.state !== 'running' || !Object.hasOwn(messages,req.body.state)) return res.sendStatus(422);
      const notice = messages[req.body.state];
      const url = desktopUrl + '/access#' + issueAccess();
      await bot.telegram.sendMessage(Number(job.chatId),label(job) + '\n' + notice +
        ' Runner খুলে ওই ধাপটা শেষ করো। কাজ নিজে চালু থাকবে।', {
        reply_markup:{inline_keyboard:[[{text:'Runner খোলো',url}]]},
      }).catch(() => {});
      return res.json({ok:true});
    }
    if (action === 'account-pin-reset') {
      const newPin = req.body?.accountPin;
      if (!usesAccountPin(job.action) || job.state !== 'running' || !validAccountPin(newPin)) return res.sendStatus(422);
      const stock = stockById(job.stockId);
      if (!sameStock(stock,job)) return res.sendStatus(409);
      if (job.action === 'motherpin') {
        try {
          const profile = target(stock,job);
          if (profile && profile.reservedForItemId !== job.id) return res.sendStatus(409);
        } catch { return res.sendStatus(409); }
      }
      const accountPins = data.primeVerifiedAccountPins ||= {};
      const previous = accountPins[stock.id];
      if (previous?.email === job.email && previous.cycle === job.cycle && previous.pin === newPin) return res.json({ok:true});
      accountPins[stock.id] = {email:job.email,cycle:job.cycle,pin:newPin};
      committing.add(job.id);
      try { await save(); } catch {
        if (previous) accountPins[stock.id] = previous;
        else delete accountPins[stock.id];
        return res.sendStatus(503);
      } finally { committing.delete(job.id); }
      return res.json({ok:true});
    }
    if (['done', 'failed', 'review', 'partial'].includes(job.state)) return res.json({ state:job.state, reason:job.reason,
      ...(job.rows ? { completed:job.rows.filter(row => row.state === 'done').length, total:job.rows.length } : {}) });
    if (job.state !== 'running') return res.sendStatus(409);
    if (job.rows) return finishBatch(job,req.body,res);
    if (!validResult({ ...req.body, pin }, job.action, job.withPin)) return res.sendStatus(422);
    const stock = stockById(job.stockId);
    const previous = stock?.profiles, updated = stock?.updatedAt;
    const priorProfileId = job.profileId;
    const { addedForReview:checkedNewProfile, undoHistory, activatesProfile } = applyResult(stock,job,job,{ ...req.body,pin },new Date().toISOString());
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
    if (stock && (stock.profiles !== previous || checkedNewProfile)) {
      await Promise.resolve().then(() => syncStock(stock)).catch(() => {});
      if (activatesProfile) await Promise.resolve().then(stockBecameAvailable).catch(() => {});
    }
    const summary = state === 'done' ? job.action === 'remove-live' ? '\n✅ শুধু Prime Video থেকে সরানো হয়েছে।' :
      resultReason === 'PRIME_IMPORT_PIN_PENDING' ? '\n✅ Prime Video-এর তালিকায় পাওয়া গেছে এবং Stock-এ আনা হয়েছে। ডেলিভারি বন্ধ আছে।' :
      job.action === 'motherpin' ? '\n✅ মাদার প্রোফাইল Stock-এ আছে। PIN ও লক যাচাই হয়েছে। স্লটটি ডেলিভারির জন্য খালি।' :
      '\n✅ Prime Video-তে কাজ সম্পন্ন। Telegram Stock আপডেট হয়েছে।' :
      state === 'review' ? (checkedNewProfile ? '\n⚠️ প্রোফাইল Stock-এ রাখা হয়েছে। PIN যাচাই বাকি · ' : '\n⚠️ যাচাই বাকি · ') + statusReason(resultReason) + '\n/primestatus ' + job.stockId :
      '\n⏹ কাজ থেমেছে · ' + resultReason;
    await Promise.resolve().then(() => bot.telegram.sendMessage(Number(job.chatId), label(job) + summary)).catch(() => {});
  });

  return { draft, usage };
}

module.exports = { createPrimeStockOperations };
