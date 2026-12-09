'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const root = require('node:path').join(__dirname, '..');
const source = fs.readFileSync(nodePath('index.js'), 'utf8');
const reseller = fs.readFileSync(nodePath('reseller-system.js'), 'utf8');
const portal = fs.readFileSync(nodePath('Public/portal.html'), 'utf8');
function nodePath(name) { return require('node:path').join(root, name); }

test('Account Update Notice passes the intended Telegram recipient into assignment verification', () => {
  assert.match(source, /accountUpdateNoticeHtml\(st,p,recipient\)/);
  assert.match(source, /PROFILE ASSIGNMENT CHECK FAILED/);
  assert.match(source, /accountUpdateNoticeHtml\(stock,\(stock\.profiles\|\|\[\]\)\.find\(p=>String\(p\.id\)===String\(ref\.profileId\)\),ref\.recipientId\)/);
});

test('Compact View Stock preview has independent Email and expand actions with an inline profile table', () => {
  assert.match(source, /function stockCompactPreviewHtml\(product,expandedStockId=null,section='all'\)/);
  assert.match(source, /stock_account:\$\{esc\(st\.id\)\}/);
  assert.match(source, /\$\{head\}<details><summary>\$\{freeLabel\}<\/summary>/);
  assert.match(source, /PROFILE/);
  assert.match(source, /stock_profile_reactivate:/);
  assert.ok(source.includes("const expiry=st.originalExpiry?fmtDateNumeric(st.originalExpiry):'—'"));
  assert.match(source, /<code>\$\{esc\(st\.email\|\|'—'\)\}<\/code>/);
  assert.match(source, /style="success" data="stock_account_status_noop">\$\{stockBadgeText\('ACTIVE'\)\}/);
  assert.doesNotMatch(source, /type="callback_data" style="success" data="stock_account:\$\{esc\(st\.id\)\}">AVAILABLE/);
  assert.match(source, /STOCK CENTER · ACCOUNTS/);
});

test('Current stock expiry extension and new stock cycle are separate actions', () => {
  assert.match(source, /account_action:newcycle/);
  assert.match(source, /domain\.extendOriginalExpiry\(stock,date/);
  assert.match(source, /NEW STOCK CYCLE CREATED/);
  assert.match(source, /Same Stock ID retained/);
});

test('Crunchyroll purchase label, Order ID and cycle history are wired into Stock Details', () => {
  assert.match(source, /cr_purchase_edit_label:/);
  assert.match(source, /cr_purchase_edit_order:/);
  assert.match(source, /cr_purchase_history:/);
  assert.match(source, /stockPurchaseCycleHtml/);
  assert.match(source, /Previous cycles are kept unchanged/);
});

test('Link Customer success message shows immediate Profile Preview with PIN and Add Another action', () => {
  assert.match(source, /PROFILE PREVIEW/);
  assert.match(source, /linked\.pin\|\|'Not set'/);
  assert.match(source, /ADD ANOTHER PROFILE/);
  assert.match(source, /ADD PROFILE & LINK CUSTOMER/);
});

test('Expired and archived stock management is available and prevents adding profiles to unavailable stock', () => {
  assert.match(source, /stock_lifecycle_view/);
  assert.match(source, /\['ACTIVE',stocks\.filter/);
  assert.match(source, /\['ARCHIVED',stocks\.filter/);
  assert.match(source, /Expired or archived Stock cannot accept new profiles/);
});

test('Reseller product colors/icons and checkout button text follow the latest requested corrections', () => {
  assert.match(reseller, /style="primary" data="rs:cat:0">📦 AMAZON PRIME/);
  assert.match(reseller, /data="rs:cat:1">🍿 CRUNCHYROLL/);
  assert.doesNotMatch(reseller, /style="primary" data="rs:cat:1">🍿 CRUNCHYROLL/);
  assert.match(reseller, /style="danger" data="rs:cat:2">▶️ YOUTUBE PREMIUM/);
  assert.match(reseller, /style="success" data="rs:cat:3">🛡️ VPN/);
  assert.match(reseller, /🛒 ORDER NOW/);
  assert.match(reseller, /data="rs:confirm">CONFIRM ORDER/);
  assert.doesNotMatch(reseller, /data="rs:confirm">✅ CONFIRM ORDER/);
});


test('YouTube Family and Individual email submit no longer hit undefined money helper and preserve Back navigation',()=>{
  assert.match(source,/function money\(value\)/);
  const sharedYoutubeSource=fs.readFileSync(nodePath('lib/shared-reseller-youtube-order.js'),'utf8');
  assert.match(source,/sharedYoutube\.createResellerYoutubeRecords\(data,/);
  assert.match(sharedYoutubeSource,/unitPrice:unit/);
  const {createResellerYoutubeRecords}=require('../lib/shared-reseller-youtube-order');
  const records=createResellerYoutubeRecords({resellers:{'123':{active:true,creditAuthorized:true,name:'Test'}}},{resellerId:'123',type:'family',emails:['a@example.com','b@example.com'],unit:70});
  assert.equal(records.order.unitPrice,70);
  assert.equal(records.order.price,140);
  assert.equal(records.entry.debit,140);
  const {resellerOrderNotice}=require('../lib/reseller-order-notice');
  const notice=resellerOrderNotice({id:'YT-test',type:'family',unitPrice:70,price:140,items:[{email:'a@example.com',status:'Pending Review'},{email:'b@example.com',status:'Pending Review'}]});
  assert.match(notice,/৳70 each/);
  assert.match(notice,/Total: ৳140/);
  assert.ok(reseller.includes('youtube:(?:family|individual|back)'));
  assert.match(reseller,/action==='youtube:back'/);
  assert.match(reseller,/data="rs:youtube:back"/);
  assert.match(reseller,/YouTube reseller email submission failed/);
});

test('Account Replace consumes the new password step before treating input as another email',()=>{
  const start=source.indexOf('if(flow.action==="replace" && flow.step==="newPassword")');
  const email=source.indexOf('if(flow.action==="email" || flow.action==="replace")');
  assert.ok(start>=0 && email>start);
});

test('Auto delivery requires a preconfigured named profile and does not create one automatically',()=>{
  const block=fs.readFileSync(nodePath('lib/domain.js'),'utf8');
  assert.match(block,/Never auto-create a profile during delivery/);
  assert.match(block,/String\(p\.profile\|\|''\)\.trim\(\)/);
});

test('Stock compact preview shows email-first account rows, value-only password, right-aligned expiry and native profile disclosure',()=>{
  assert.match(source, /function stockCompactPreviewHtml/);
  assert.match(source, /\$\{head\}<details><summary>\$\{freeLabel\}<\/summary>/);
  assert.match(source, /<code>\$\{esc\(st\.email\|\|'—'\)\}<\/code>/);
  assert.match(source, /<code>\$\{esc\(st\.password\|\|'—'\)\}<\/code>/);
  assert.match(source, /<td align="right"><b>\$\{esc\(expiry\)\}/);
  assert.match(source, /PROFILE/);
  assert.match(source, /<th>PIN<\/th>/);
  assert.match(source, /style="success" data="stock_account_status_noop">\$\{stockBadgeText\('ACTIVE'\)\}/);
  assert.match(source, /type="disabled" style="success">\$\{stockBadgeText\('✓ SOLD'\)\}/);
  assert.doesNotMatch(source, /data="stock_account:\$\{esc\(st\.id\)\}">VIEW/);
});


test('Permanent stock deletion permits explicit linked-profile acknowledgement and records an audit entry',()=>{
 assert.match(source,/acknowledgeLinked!==true/);
 assert.match(source,/stockDeletionAudit/);
 assert.match(source,/STOCK_ACCOUNT_PERMANENTLY_DELETED/);
 assert.match(portal,/id=\"copyStockDeletePhrase\"/);
 assert.match(portal,/COPY CODE/);
});
