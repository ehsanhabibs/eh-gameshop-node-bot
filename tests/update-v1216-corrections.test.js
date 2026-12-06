const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const index = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
const reseller = fs.readFileSync(path.join(root, 'reseller-system.js'), 'utf8');
const portal = fs.readFileSync(path.join(root, 'Public', 'portal.html'), 'utf8');

function extract(name) {
  const start = index.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  let depth = 0, i = index.indexOf('{', start);
  for (let j = i; j < index.length; j++) {
    if (index[j] === '{') depth++;
    else if (index[j] === '}' && --depth === 0) return index.slice(start, j + 1);
  }
  throw new Error('unbalanced ' + name);
}

test('View Stock account row is a fixed 2-row x 2-column table with values only (no field labels)', () => {
  const block = extract('stockCompactPreviewHtml');
  assert.ok(block.includes('stockView.sortedAccounts(stocks,product,dhakaToday())'));
  assert.match(block, /<table compact><tr><td><code>\$\{esc\(st\.email\|\|'—'\)\}<\/code><\/td><td align="right">\$\{status\}<\/td><\/tr><tr><td><code>\$\{esc\(st\.password\|\|'—'\)\}<\/code><\/td><td align="right"><b>\$\{esc\(expiry\)\}<\/b><\/td><\/tr><\/table>/);
  const summary = block.slice(0, block.indexOf('return `${head}'));
  for (const label of ['>EMAIL<', '>PASSWORD<', '>ACCOUNT STATUS<', '>EXPIRY DATE<']) assert.ok(!summary.includes(label), label);
});

test('email and password are tap-to-copy code spans with their full value; no copy buttons and no truncation', () => {
  const stockBlock = index.slice(index.indexOf('function stockCompactPreviewHtml'), index.indexOf('async function editStockRichScreen'));
  assert.ok(stockBlock.includes("<code>${esc(st.email||'—')}</code>"));
  assert.ok(stockBlock.includes("<code>${esc(st.password||'—')}</code>"));
  assert.ok(!stockBlock.includes('copy_text'), 'no separate copy buttons: tapping the code span copies');
  assert.ok(!stockBlock.includes('stockTrunc'), 'truncation would copy a shortened value');
  assert.ok(!stockBlock.includes('<p></p>'), 'no extra gap between accounts');
});

test('free-slot count replaces the PROFILES label: shown only when the account is not expired and has free slots', () => {
  const stockBlock = index.slice(index.indexOf('function stockCompactPreviewHtml'), index.indexOf('async function editStockRichScreen'));
  assert.ok(stockBlock.includes("const cap=stockView.capacity(st,dhakaToday()),free=cap.ready+cap.empty,freeLabel=cap.usable&&free>0?`${free}/${limit}`:'\\u200b'"));
  assert.ok(!stockBlock.includes('PROFILES ·'));
  assert.ok(stockBlock.includes('stock_profile_status_noop">ACTIVE'), 'free profile slot = green action-style button without action');
});

test('account status appearance: ACTIVE clickable no-op, SOLD green disabled, EXPIRED red', () => {
  assert.ok(index.includes(`style="success" data="stock_account_status_noop">\${stockBadgeText('ACTIVE')}`));
  assert.ok(index.includes("bot.action('stock_account_status_noop'"));
  assert.ok(index.includes(`<tg-button type="disabled" style="success">\${stockBadgeText('✓ SOLD')}</tg-button>`));
  assert.ok(index.includes(`<tg-button type="disabled" style="danger">\${stockBadgeText('EXPIRED')}</tg-button>`));
  assert.ok(!index.includes('style="disabled"'));
});

test('Mini App stock deletion uses an inline pasteable confirmation instead of browser prompt/confirm', () => {
  assert.ok(portal.includes('id="stockDeleteInput"'));
  assert.ok(portal.includes('id="copyStockDeletePhrase"'));
  const handler = portal.slice(portal.indexOf("$('deleteStockAccount').onclick"), portal.indexOf("$('deleteStockAccount').onclick") + 700);
  assert.ok(!/prompt\(|confirm\(/.test(handler));
  assert.ok(index.includes("app.delete('/api/admin/stocks/:id'"));
  assert.ok(!/is not archived/.test(index));
});

test('reseller directory: navigation is blue, back is link, profile heading has the person icon', () => {
  assert.ok(reseller.includes('style="primary" data="rs:listpage:${page-1}">PREVIOUS'));
  assert.ok(reseller.includes('style="primary" data="rs:listpage:${page+1}">NEXT'));
  assert.ok(reseller.includes('style="link" data="rs:listpage:${page}">← BACK TO DIRECTORY'));
  assert.ok(reseller.includes('<caption>👤 RESELLER INFORMATION</caption>'));
  assert.match(reseller, /styledCallback = \(text, callback_data, style\) => \(\{ text, callback_data, \.\.\.\(style \? \{ style \} : \{\}\) \}\)/);
  assert.match(index, /styledCallback = \(text, callback_data, style\) => \(\{ text, callback_data, \.\.\.\(style \? \{ style \} : \{\}\) \}\)/);
});

test('expiry reminder jobs cannot overlap and each keeps its per-day de-duplication key', () => {
  assert.ok(index.includes('expiryChecksStartedAt && Date.now() - expiryChecksStartedAt < 10 * 60 * 1000'));
  assert.ok(index.includes('withTimeout(sendExpiryReminder(stock, due.daysLeft), 30000'));
  assert.ok(index.includes('reminderAccountChecksStartedAt&&Date.now()-reminderAccountChecksStartedAt<10*60*1000'));
  assert.ok(index.includes('domain.markExpiryReminderSent(stock, due.key)'));
  assert.ok(index.includes('a.reminderSent?.[key]'));
});

test('/emojiid helper exists and the app does not claim custom emoji keyboard icons', () => {
  assert.ok(index.includes("bot.command('emojiid'"));
  assert.ok(!index.includes('icon_custom_emoji_id'));
});

test('Reseller Management menu uses function-based colours: add = green, lists/assign/rates = blue', () => {
  assert.ok(reseller.includes("styledCallback('➕ Add Reseller', 'rs:add', 'success')"));
  assert.ok(reseller.includes("styledCallback('🆔 Add by Telegram UID', 'rs:adduid', 'success')"));
  for (const cb of ['rs:list', 'rs:assign', 'rs:special']) assert.ok(new RegExp(`'${cb}', 'primary'\\)`).test(reseller), cb);
  assert.ok(index.includes('styledCallback("➕ Add Stock", "stock_add", "success")'));
});

test('account table sits OUTSIDE <summary> (Telegram renders a table inside <summary> as an empty row)', () => {
  const block = extract('stockCompactPreviewHtml');
  assert.ok(block.includes('stockView.sortedAccounts(stocks,product,dhakaToday())'));
  assert.match(block, /return `(?:\$\{anchor\})?\$\{head\}<details><summary>\$\{freeLabel\}<\/summary>/);
  assert.ok(!/<summary>\$\{head\}/.test(block));
});

function extractFn(name) {
  const start = index.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  let depth = 0;
  for (let j = index.indexOf('{', start); j < index.length; j++) {
    if (index[j] === '{') depth++;
    else if (index[j] === '}' && --depth === 0) return index.slice(start, j + 1);
  }
  throw new Error('unbalanced ' + name);
}

test('button taps are answered once: a blank answer no longer swallows a later alert text', async () => {
  const mw = new Function(`${extractFn('answerOnceMiddleware')}; return answerOnceMiddleware;`)();
  const run = async handler => {
    const sent = [];
    const ctx = { callbackQuery: { id: 'q' }, answerCbQuery: async (...a) => { sent.push(a); return true; } };
    await mw(ctx, () => handler(ctx));
    return sent;
  };
  assert.deepEqual(await run(async ctx => { await ctx.answerCbQuery(); await ctx.answerCbQuery('Profile expired', { show_alert: true }); }), [['Profile expired', { show_alert: true }]]);
  assert.deepEqual(await run(async ctx => { await ctx.answerCbQuery(); }), [[]], 'a plain tap is still answered when the handler ends');
  assert.deepEqual(await run(async ctx => { await ctx.answerCbQuery('first'); await ctx.answerCbQuery('second'); }), [['first']]);
  assert.deepEqual(await run(async () => {}), [[]]);
  const noQuery = []; await mw({ answerCbQuery: async () => noQuery.push(1) }, async () => {});
  assert.deepEqual(noQuery, []);
});

test('repeated-alert STOP/RESUME toggle: an unset value means ENABLED, so the first press pauses', () => {
  const toggle = settings => { settings.expiredRepeatReminderEnabled = settings.expiredRepeatReminderEnabled === false; return settings.expiredRepeatReminderEnabled !== false; };
  assert.equal(toggle({}), false, 'unset (enabled) -> paused');
  assert.equal(toggle({ expiredRepeatReminderEnabled: true }), false);
  assert.equal(toggle({ expiredRepeatReminderEnabled: false }), true);
  assert.ok(index.includes('expiredRepeatReminderEnabled = data.settings.expiredRepeatReminderEnabled === false'));
});

test('REACTIVATE SLOT uses active-account and expired-profile eligibility; VIEW / RENEW and EDIT / DELETE sit in separate rows; YouTube badges are centred', () => {
  assert.ok(index.includes('release=domain.profileReleaseError(st,p)'));
  assert.ok(index.includes("+(!release?'<tg-button-row>"));
  const domain = require('../lib/domain');
  const now='2026-12-03T12:00:00Z', p={profile:'P1',customerExpiry:'2026-12-01',active:true};
  assert.equal(domain.profileReleaseError({originalExpiry:'2026-12-31',lifecycleStatus:'Active'},p,now),'');
  assert.ok(domain.profileReleaseError({originalExpiry:'2026-12-02',lifecycleStatus:'Expired'},p,now));
  assert.ok(domain.profileReleaseError({originalExpiry:'2026-12-31',lifecycleStatus:'Archived'},p,now));
  assert.ok(index.includes('<td rowspan="2"><b>${esc(x.st.email||x.st.id)}</b><br/>${who}</td>'));
  assert.ok(!/VIEW<\/tg-button><br\/><tg-button[^>]*>RENEW/.test(index));
  assert.ok(index.includes('<td align="center">${youtubeStatusPill(it.status)}</td>'));
  assert.ok(index.includes('<td align="center">${youtubeStatusPill(parent.status'));
});

test('account row date is DD/MM/YYYY and the status badge is padded to the same width as the date', () => {
  const fmtDateNumeric = new Function(`${extractFn('fmtDateNumeric')}; return fmtDateNumeric;`)();
  const stockBadgeText = new Function(`${extractFn('stockBadgeText')}; return stockBadgeText;`)();
  assert.equal(fmtDateNumeric('2026-11-30'), '30/11/2026');
  assert.equal(fmtDateNumeric('2026-12-05'), '05/12/2026');
  assert.equal(fmtDateNumeric('not a date'), '—');
  for (const label of ['ACTIVE', '✓ SOLD', 'EXPIRED']) assert.equal(stockBadgeText(label).length, 10, label);
  assert.ok(stockBadgeText('ACTIVE').includes('\u00a0'));
});

test('/colortest sends each colouring idea separately and reports refusals instead of crashing', () => {
  const block = index.slice(index.indexOf("bot.command('colortest'"), index.indexOf("bot.command('emojiid'"));
  assert.ok(block.includes('requireAdmin'));
  for (const needle of ['language-diff', '<mark>', '🟢', 'Telegram refused it']) assert.ok(block.includes(needle), needle);
  assert.ok(block.includes('try{await bot.telegram.callApi'));
});
