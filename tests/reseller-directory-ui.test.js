'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const reseller=fs.readFileSync(require('node:path').join(__dirname,'..','reseller-system.js'),'utf8');

test('Add Reseller directory starts with all registered non-reseller users, including users with no purchases',()=>{
 assert.match(reseller,/function startedCustomerRows\(\)/); assert.match(reseller,/Object\.entries\(data\.customers \|\| \{\}\)/); assert.match(reseller,/orders:0,total:0/);
 assert.match(reseller,/if \(o\.isTest \|\| o\.resellerId \|\| \['Rejected','Cancelled'\]\.includes\(o\.status\)\) continue/);
 assert.match(reseller,/\['Verified','Paid','Completed'\]/);
 assert.match(reseller,/data\.resellers\?\.\[id\]/);
 assert.match(reseller,/ADD RESELLER/);
});

test('Reseller directory uses rich table buttons for live Active and Credit toggles',()=>{
 assert.match(reseller,/function resellerDirectoryHtml\(page=0,mode='recent'\)/);
 assert.match(reseller,/data="rs:toggle:/);
 assert.match(reseller,/data="rs:credit:/);
 assert.match(reseller,/active\?'success':'danger'/);
 assert.match(reseller,/credit\?'success':'danger'/);
 assert.match(reseller,/active\?'ACTIVE':'INACTIVE'/);
 assert.match(reseller,/credit\?'CREDIT ON':'CREDIT OFF'/);
 assert.match(reseller,/callApi\('editMessageText'/);
});

test('Reseller Telegram checkout uses Rich Message quantity stepper and explicit confirmation',()=>{
 assert.doesNotMatch(reseller,/step:'customerId'/);
 assert.doesNotMatch(reseller,/type SELF/);
 assert.match(reseller,/Your reseller Telegram account/);
 assert.match(reseller,/rs:qty:minus/);
 assert.match(reseller,/rs:qty:plus/);
 assert.match(reseller,/rs:confirm/);
 assert.match(reseller,/deliveryMode:manual\?'Manual':'Auto'/);
});

test('Reseller pending text flow is cancelled by new menu/actions and commands',()=>{
 assert.match(reseller,/A new menu\/action must never leave an older text prompt trapping the user/);
 assert.match(reseller,/if \(isMenuInput\(input, menuLabels, bot\.__ehMenuLabels\)\) flows\.delete\(id\)/);
});

test('Regular inline keyboards keep their requested Bot API 9.4 style while Rich Message buttons retain native styles',()=>{
 assert.match(reseller,/styledCallback = \(text, callback_data, style\) => \({ text, callback_data, \.\.\.\(style \? { style } : {}\) }\)/);
 assert.match(reseller,/data="duepay:confirm:/);
 assert.match(reseller,/data="duepay:reject:/);
 assert.match(reseller,/style="success"/);
 assert.match(reseller,/style="danger"/);
});


test('Reseller Rich Message menu includes Support while the persistent keyboard remains available',()=>{
 assert.match(reseller,/function resellerMenuHtml\(r\)/);
 for(const action of ['rs:shop','rs:orders','rs:sales','rs:statement'])assert.ok(reseller.includes(`data="${action}"`),`missing ${action}`);
 assert.match(reseller,/data="rs:support"/);
 assert.match(reseller,/if\(action==='support'\)[\s\S]*?editResellerRich\(ctx,'<h2>🛟 RESELLER SUPPORT/);
 assert.match(reseller,/bot\.hears\('🆘 SUPPORT'/);
 assert.doesNotMatch(reseller,/OPEN MINI APP SHOP/);
 assert.match(reseller,/async function sendResellerGreeting[\s\S]*?await updateResellerCommands\(id, r\)/);
});

test('Reseller order package preview and quantity changes remain in one Rich Message',()=>{
 assert.match(reseller,/function resellerQuantityHtml\(f,r\)/);
 assert.match(reseller,/rs:qty:plus/);
 assert.match(reseller,/rs:qty:minus/);
 assert.match(reseller,/editResellerRich\(ctx,resellerQuantityHtml/);
 assert.match(reseller,/style="success" data="rs:confirm"/);
});

test('Reseller Network title uses a centered pull quote and no Mini App button',()=>{
 assert.match(reseller,/<aside><b>✨ RESELLER NETWORK ✨<\/b><\/aside>/);
 assert.doesNotMatch(reseller,/OPEN MINI APP/);
});

test('Reseller /start opens the Telegram Rich Message order panel and puts Support on persistent reply keyboard',()=>{
 const server=fs.readFileSync(require('node:path').join(__dirname,'..','index.js'),'utf8');
 const resellerSource=fs.readFileSync(require('node:path').join(__dirname,'..','reseller-system.js'),'utf8');
 const start=server.slice(server.indexOf('bot.start('),server.indexOf("bot.hears('📦 Stock Center'"));
 assert.match(start,/sendRichMessage/);
 assert.match(start,/rs:shop/);
 assert.match(start,/rs:orders/);
 assert.match(start,/rs:sales/);
 assert.match(start,/rs:statement/);
 assert.match(start,/Markup\.keyboard\(resellerStore\.homeKeyboardRows\(\)\)\.resize\(\)\.persistent\(\)/);
 assert.deepEqual(require('../lib/reseller-store-ui').homeKeyboardRows()[2],[{text:'🆘 SUPPORT'}]);
 assert.match(resellerSource,/bot\.hears\('🛒 ORDER NOW'/);
 assert.match(resellerSource,/bot\.hears\('📦 MY ORDERS'/);
 assert.match(resellerSource,/bot\.hears\('📊 PURCHASE REPORT'/);
 assert.match(resellerSource,/bot\.hears\('💳 ACCOUNT STATEMENT'/);
 assert.match(resellerSource,/bot\.hears\('🆘 SUPPORT'/);
 assert.match(start,/rs:support/);
});

test('Reseller quantity preview places green +/- controls around a centered quantity and a separate green confirm row',()=>{
 assert.match(reseller,/<table compact><tr><td align="center"><tg-button type="callback_data" style="success" data="rs:qty:minus">&nbsp;&nbsp;−&nbsp;&nbsp;/);
 assert.match(reseller,/<tg-button type="disabled">QTY: \$\{qty\}<\/tg-button>/);
 assert.match(reseller,/<tg-button type="callback_data" style="success" data="rs:qty:plus">&nbsp;&nbsp;＋&nbsp;&nbsp;/);
 assert.match(reseller,/<tg-button-row><tg-button type="callback_data" style="success" data="rs:confirm">/);
});

test('Reseller due clearance displays configured receiving numbers and requires only Transaction ID',()=>{
 const {paymentCard}=require('../lib/v1216-corrections');
 const card=paymentCard({bKash:'01700000000',Nagad:'01700000000',Rocket:''});
 assert.equal(card.keyboard.length,1);
 assert.deepEqual(card.keyboard[0][0].copy_text,{text:'01700000000'});
 assert.match(card.html,/bKash/);assert.match(card.html,/Nagad/);assert.doesNotMatch(card.html,/Rocket/);
 const begin=reseller.slice(reseller.indexOf('async function beginDueClearance'),reseller.indexOf("bot.command('due'"));
 assert.match(begin,/paymentCard\(paymentNumbers\(\)\)/);
 assert.match(begin,/step:'trx'/);assert.match(begin,/transactionOnly:true/);
 assert.doesNotMatch(begin,/step:'amount'|step:'method'|paymentMethod:/);
 assert.doesNotMatch(reseller,/Choose a payment method:|paymentInstructions\(method,number,f\.amount\)/);
});

test('Add Reseller prioritizes recent activity and puts newest users nearest bottom with native navigation',()=>{
 assert.match(reseller,/recency\(b\)-recency\(a\)/);assert.match(reseller,/all.slice\(page\*size,\(page\+1\)\*size\).reverse\(\)/);assert.match(reseller,/href="#candidates-top"/);assert.match(reseller,/data="rs:manage">← Back/);assert.match(reseller,/<summary>More details<\/summary>/);
});
