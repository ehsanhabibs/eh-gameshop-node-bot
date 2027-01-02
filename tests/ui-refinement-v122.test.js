'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const index = read('index.js');
const reseller = read('reseller-system.js');
const portal = read('Public/portal.html');
const searchPage = read('Public/order-search.html');
const domain = require('../lib/domain');
const { parseCustomerExpiryInput } = require('../lib/customer-expiry-date');

test('expired customer expiry shows a red EXPIRED badge and the exact expiry date', () => {
  assert.match(index, /expiryDays<0\?`<tg-button type="disabled" style="danger">EXPIRED/);
  assert.match(index, /fmtDate\(p\.customerExpiry\)/);
  assert.match(index, /stock_profile_reactivate:/);
  assert.match(portal, /function customerExpiryCellHtml\(/);
  assert.match(portal, /status-badge expired">EXPIRED/);
  assert.match(portal, /displayDhakaDate\(value\)/);
  assert.match(portal, /customerProfileStatusHtml\(p\)/);
});

test('customer date-only input does not roll a past DD.MM date into next year', () => {
  assert.equal(parseCustomerExpiryInput('05.11', '2026-11-10'), '2026-11-05');
  assert.equal(parseCustomerExpiryInput('15.11', '2026-11-10'), '2026-11-15');
  assert.match(index, /parseCustomerExpiryInput\(input,dhakaToday\(\)\)/);
});

test('Mini App profile editor can correct a saved customer expiry date and sync previews', () => {
  assert.match(portal, /name="customerExpiry" type="date"/);
  assert.ok(index.includes('profile-slots/:profileId'));
  assert.match(index, /p\.customerExpiry=expiry\|\|null/);
  assert.match(index, /await syncStockTelegramMessages\(st\)/);
});

test('Link Customer supports stock selection, multiple profiles, linked list, Back and separate Cancel', () => {
  for (const token of ['link_customer_stock:', 'link_customer_addanother', 'link_customer_another_stock', 'link_customer_view_profiles', 'link_customer_back:', 'link_customer_cancel']) assert.ok(index.includes(token), token);
  assert.match(index, /function linkCustomerStockListHtml/);
  assert.match(index, /function linkCustomerLinkedProfilesHtml/);
});

test('Stock Center and Account Update navigation use Rich Messages', () => {
  assert.match(index, /function stockMenuRichHtml/);
  assert.match(index, /function productKeyboardRichHtml/);
  assert.match(index, /function accountUpdateMenuHtml/);
  assert.match(index, /function accountNoticeStockListHtml/);
});

test('Stock account and account notice messages retain live-sync metadata', () => {
  assert.match(index, /kind:'stock_account'/);
  assert.match(index, /kind:'account_update_notice',profileId:p\.id,recipientId:recipient/);
  assert.match(index, /ref\.kind==='stock_account'\?stockAccountRichHtml/);
  const owner = {};
  domain.trackTelegramMessage(owner, { chatId: 1, messageId: 2, kind: 'account_update_notice', profileId: 'P1', recipientId: '12345' });
  assert.equal(owner.telegramMessages[0].profileId, 'P1');
  assert.equal(owner.telegramMessages[0].recipientId, '12345');
});

test('Reseller menu, quantity controls, grouped history and purchase report match requested layout', () => {
  assert.match(reseller, /🛒 ORDER NOW/);
  assert.match(reseller, /PURCHASE REPORT/);
  assert.match(reseller, /&nbsp;&nbsp;−&nbsp;&nbsp;/);
  assert.match(reseller, /&nbsp;&nbsp;＋&nbsp;&nbsp;/);
  // The new shared rich views replace the old uppercase headings, not the features.
  const start=reseller.indexOf('  const resellerReportFooter=');
  const end=reseller.indexOf('  bot.action(/^rs:orderpage:',start);
  assert.ok(start>=0&&end>start);
  const reports=require('../lib/reports');
  const finance=require('../lib/reseller-finance');
  const rid='123456789',today=reports.dateKey(new Date()),yesterday=reports.dateKey(Date.now()-86400000),at=today+'T03:00:00',yesterdayAt=yesterday+'T03:00:00';
  const displayDate=key=>new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'2-digit',month:'short',year:'numeric'}).format(new Date(key+'T12:00:00Z'));
  const data={resellers:{[rid]:{name:'Demo Store',active:true}},orders:Array.from({length:7},(_,i)=>({id:'EHG-'+i,resellerId:rid,product:'Amazon Prime',price:50,status:'Completed',createdAt:i===6?yesterdayAt:at,items:[{product:'Amazon Prime',packageName:'1 Month',price:50}]})),ledger:[]};
  const views=new Function('data','finance','sandbox','domain','safe','money','TZ','dateKey','resellerOrders','productLabel',reseller.slice(start,end)+'return {resellerOrdersHtml,resellerPurchaseReportHtml};')(data,finance,{preview:d=>d,isOwner:()=>false},{dueForReseller:()=>0},v=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;'),v=>'৳'+v,'Asia/Dhaka',reports.dateKey,(d,id)=>d.orders.filter(o=>o.resellerId===id),v=>v);
  const history=views.resellerOrdersHtml(rid),last=views.resellerOrdersHtml(rid,1),report=views.resellerPurchaseReportHtml(rid);
  assert.ok(history.includes('𝗣ᴜʀᴄʜᴀꜱᴇ 𝗛ɪꜱᴛᴏʀʏ'));
  assert.ok(history.includes(displayDate(today))&&history.includes('Amazon Prime')&&history.includes('1 Month'));
  assert.ok(history.includes('rs:order:EHG-0')&&history.includes('01 / 02')&&history.includes('rs:orderpage:1'));
  assert.ok(last.includes(displayDate(yesterday))&&last.includes('rs:order:EHG-6')&&last.includes('02 / 02'));
  assert.equal((report.match(/<blockquote expandable>/g)||[]).length,2);
  assert.ok(report.includes('TODAY')&&report.includes('THIS MONTH')&&report.includes('PRODUCT')&&report.includes('QTY')&&report.includes('TOTAL'));
  assert.ok(report.includes('href="#purchase-today"')&&report.includes('href="#purchase-month"'));
  assert.ok(report.includes('모 ᴘᴏᴡᴇʀᴇᴅ ʙʏ EH360BOT'));
  assert.match(portal, /Purchase Order History/);
  assert.match(portal, /Today's Product Breakdown/);
  assert.doesNotMatch(portal.slice(portal.indexOf('async function salesReport'), portal.indexOf('async function myProfile')), /Lifetime Sales|Lifetime Orders/);
});

test('Delivery previews use Rich Tables, copy_text, green Live Update and a vertical timeline', () => {
  const block = index.slice(index.indexOf('customer_delivery: { format:"rich_html"'), index.indexOf('reminder: {', index.indexOf('customer_delivery: { format:"rich_html"')));
  assert.match(block, /<table bordered compact><caption>ACCOUNT DETAILS/);
  assert.match(block, /type="copy_text" text="\{\{copyText\}\}"/);
  assert.match(block, /style="success" data="\{\{callbackPrefix\}\}_live/);
  assert.match(block, /\{\{timelineHtml\}\}/);
  assert.match(index, /function orderTimelineHtml\(/);
});

test('Premium Black and semantic category button colors are applied in the Mini App', () => {
  assert.match(portal, /APPROVED PREMIUM LIGHT REFINEMENTS/);
  assert.match(portal, /\.category-choice\.category-youtube\{background:#a91f35/);
  assert.match(portal, /\.category-choice\.category-amazon\{background:#1b467f/);
  assert.match(portal, /\.category-choice\.category-crunchyroll\{background:#fff;color:#111/);
  assert.match(portal, /categoryIcon=c=>/);
  assert.match(searchPage, /color-scheme:dark;--ink:#f1f5f9/);
  assert.match(portal, /--bg:#222832;--surface:#2d3541/);
  assert.match(searchPage, /body\{background:#222832/);
  assert.doesNotMatch(searchPage, /#070a10/);
  assert.match(portal, /brand-logos\.js/);
  assert.match(searchPage, /brand-logos\.js/);
});

test('View Stock account details navigate between stock accounts in the same Rich Message and show expired account badge', () => {
  assert.match(index, /data="stock_nav:prev:\$\{esc\(st\.id\)\}"/);
  assert.match(index, /data="stock_nav:next:\$\{esc\(st\.id\)\}"/);
  assert.match(index, /bot\.action\(\/\^stock_nav:\(next\|prev\):\(\.\+\)\$\//);
  assert.match(index, /sendStockAccountRich\(ctx,target,true,messageId\)/);
  assert.match(index, /ACCOUNT EXPIRY STATUS: \$\{expiryBadge\}/);
  assert.match(index, /style="danger">EXPIRED<\/tg-button>/);
  assert.match(index, /ref\.kind==='stock_account'\?stockAccountRichHtml/);
});
