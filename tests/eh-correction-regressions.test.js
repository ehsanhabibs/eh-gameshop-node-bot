'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const index=fs.readFileSync(path.join(root,'index.js'),'utf8');
const reseller=fs.readFileSync(path.join(root,'reseller-system.js'),'utf8');
const portal=fs.readFileSync(path.join(root,'Public','portal.html'),'utf8');

test('Expiry Reminder menu has an Admin callback and persisted pause/resume control',()=>{
 assert.match(index,/bot\.action\("reminder_menu"/);
 assert.match(index,/bot\.action\("reminder_toggle_repeat"/);
 assert.match(index,/expiredRepeatReminderEnabled: true/);
 assert.match(index,/expiredRepeatReminderEnabled = data\.settings\.expiredRepeatReminderEnabled === false/);
 assert.match(index,/30 \* 60 \* 1000/);
 assert.match(index,/ACCOUNT EXPIRED · RENEWAL REQUIRED/);
 assert.match(index,/STOP ALERTS/);
});

test('Due Clearance Payment Method callbacks are preserved by the reseller flow middleware',()=>{
 assert.ok(reseller.includes('paymethod:(bkash|nagad|rocket)')); assert.ok(reseller.includes("active?.mode === 'dueRequest'"));
 assert.match(reseller,/bot\.action\(\/\^rs:paymethod:/);
});

test('Main Delivery Template selector supports original, existing new, and reference-based layouts',()=>{
 for(const key of ['customer_delivery_reference','reseller_delivery_reference'])assert.ok(index.includes(key));
 assert.match(index,/main-delivery-template/);
 assert.match(index,/selectedDeliveryTemplate/);
 assert.match(index,/order\.deliveryTemplateKey=order\.deliveryTemplateKey\|\|selectedDeliveryTemplate\('reseller'\)/);
 assert.match(index,/order\.deliveryTemplateKey\|\|\(order\.resellerId\?'reseller_delivery':'customer_delivery'\)/);
 assert.match(portal,/Set as Main Delivery Preview/);
 assert.match(index,/deliveryTemplateValues/);
});

test('Reference-based delivery uses native collapsible details, bordered account table, order row and live update',()=>{
 assert.match(index,/<details><summary>⌄ Tap to view more details<\/summary>/);
 assert.match(index,/<table bordered compact><tr><th>ACCOUNT INFORMATION/);
 assert.match(index,/📦 <b>Order Number: {{orderNumber}}<\/b>/);
 assert.match(index,/<h3>ORDER HISTORY<\/h3>/);
 assert.ok(index.includes('│'));
 assert.match(index,/style="success" data="delivery_live:{{orderId}}:{{itemId}}"/);
 assert.match(index,/function orderHistoryTableHtml/);
});

test('Telegram stock profile expansion uses native details and separates profile, customer, PIN, expiry and status',()=>{
 const block=index.slice(index.indexOf('function stockCompactPreviewHtml'),index.indexOf('async function editStockRichScreen'));
 assert.match(block,/\$\{head\}<details><summary>\$\{freeLabel\}<\/summary>/);
 assert.match(block,/<code>\$\{esc\(st\.password/);
 assert.match(block,/PROFILE/);
 assert.match(block,/PIN/);
 assert.match(block,/EXPIRY/);
 assert.match(block,/STATUS/);
});

test('Mini App has a large circular order loader with five stages and a minimum 5 second display',()=>{
 assert.match(portal,/\.order-loader-ring/);
 assert.match(portal,/async function runOrderLoading/);
 assert.match(portal,/Checking selected plan/);
 assert.match(portal,/Verifying order details/);
 assert.match(portal,/Preparing payment request/);
 assert.match(portal,/Order Request Ready/);
 assert.match(portal,/deliveryStages/);
 assert.match(portal,/mode:'delivery'/);
 assert.match(portal,/4500-\(Date\.now\(\)-started\)/);
 assert.match(portal,/Order Confirmed/);
 assert.match(portal,/Checking Availability/);
 assert.match(portal,/Preparing Your Account/);
});

test('Mini App uses DD/MM/YYYY and 12-hour Dhaka date-time formatting',()=>{
 assert.match(portal,/month:'2-digit',year:'numeric'/);
 assert.match(portal,/EHTime\.formatDhakaDateTime/);
 assert.match(portal,/EHTime\.formatDhakaTime/);
 assert.match(index,/require\("\.\/Public\/dhaka-time"\)/);
 assert.match(index,/month:"short", year:"numeric"/);
});

test('Reseller ordering is view-only in the Mini App',()=>{
 assert.match(portal,/Reseller ordering is not available in the Mini App/);
 assert.match(index,/if\(u\.role==='reseller'\)return res\.status\(403\)/);
});

test('Persistent Telegram keyboards use native semantic button styles and uppercase labels',()=>{
 assert.match(index,/text:'🌐 OPEN EH GAMESHOP',style:'primary'/);
 assert.match(index,/text:'📦 STOCK CENTER',style:'primary'/);
 assert.match(index,/text:'📦 MANUAL DELIVERY',style:'primary'/);
 assert.match(index,/text:'📊 PURCHASE & DUE',style:'success'/);
 const menu=index.split('\n').find(l=>l.includes("? [[{text:'🌐 OPEN EH GAMESHOP'"));
 assert.doesNotMatch(menu,/ACCOUNT & PROFILES|ORDERS \/ REPORTS/);
 assert.match(menu,/text:'🛠 SUPPORT INBOX',style:'primary'/);
 assert.match(index,/bot\.hears\('🛠 SUPPORT INBOX'/);
 assert.match(reseller,/bot\.hears\('📊 PURCHASE & DUE'/);
 assert.match(index,/bot\.hears\('💳 DUE REQUESTS',ctx=>showAdminDueRequests\(ctx\)\)/);
 const keyboard=require('../lib/reseller-store-ui').homeKeyboardRows();
 assert.deepEqual(keyboard[0][0],{text:'🛒 ORDER NOW',style:'success'});
 assert.deepEqual(keyboard[2][0],{text:'🆘 SUPPORT'});
});

test('Mini App Order Search opens a dedicated in-place detail screen and returns to results',()=>{
 assert.match(portal,/sharedOrderWorkspace/);
 const shared=fs.readFileSync(path.join(__dirname,'..','Public','order-search.html'),'utf8');
 assert.match(shared,/data-index/);
 assert.match(shared,/function detail\(i\)/);
 assert.match(shared,/\$\('searchView'\)\.hidden=true;\$\('detailView'\)\.hidden=false/);
 assert.match(shared,/function back\(\)\{\$\('detailView'\)\.hidden=true;\$\('searchView'\)\.hidden=false/);
 assert.match(shared,/\$\('back'\)\.onclick=back/);
 assert.doesNotMatch(portal,/window\.scrollTo\(\{top:document\.body\.scrollHeight/);
});

test('Mini App Stock Account Details supports Previous and Next in-place navigation',()=>{
 assert.match(portal,/id="stockPrev"/);
 assert.match(portal,/id="stockNext"/);
 assert.match(portal,/renderAccount\(previous\.id,\{replace:true,preserveScroll:true\}\)/);
 assert.match(portal,/renderAccount\(next\.id,\{replace:true,preserveScroll:true\}\)/);
 assert.match(portal,/addEventListener\('touchstart'/);assert.match(portal,/addEventListener\('touchend'/);
});

test('Mini App product CTA and order status colors are semantic',()=>{
 for(const cls of ['brand-amazon','brand-youtube','brand-vpn','brand-crunchyroll'])assert.ok(portal.includes(cls));
 assert.match(portal,/status-chip\.pending/);assert.match(portal,/status-chip\.processing/);assert.match(portal,/status-chip\.completed/);assert.match(portal,/status-chip\.rejected/);
});


test('Archived stock cycles are excluded from scheduled, manual and Mini App expiry reminders',()=>{
 assert.match(index,/stock\.lifecycleStatus === 'Archived' \|\| stock\.status === 'Archived'\) continue/);
 assert.ok(index.includes("if(st.lifecycleStatus==='Archived'||st.status==='Archived')continue;"));
 assert.ok(index.includes("st.lifecycleStatus!=='Archived'&&st.status!=='Archived'&&p.active!==false"));
});

test('YouTube request notifications expose direct Admin item actions and owner email replacement',()=>{
 assert.match(index,/ytadm:item:\$\{esc\(parent\.id\)\}:\$\{esc\(it\.id\)\}/);
 assert.match(index,/app\.post\("\/api\/youtube\/requests\/\:id\/items\/\:itemId\/replace"/);
 assert.match(index,/Only the request owner or Admin can change this email/);
 assert.match(portal,/data-owner-yt-replace/);
 assert.match(reseller,/CHANGE EMAIL/);
 assert.match(reseller,/New email supplied by reseller\/customer/);
});

test('Stock delivery demo uses the active delivery renderer and does not create orders; legacy YouTube demo has a separate command',()=>{
 const widget=fs.readFileSync(path.join(root,'lib','widget-demo.js'),'utf8');
 const command=index.split('\n').find(l=>l.startsWith("bot.command('stockdeliverydemo',"));
 assert.ok(command);
 assert.ok(command.includes("['Crunchyroll','Prime']"));
 assert.ok(command.includes("['reseller','customer']"));
 assert.ok(command.includes("selectedDeliveryTemplate(role)"));
 assert.ok(command.includes("renderPreview(template,deliveryTemplateValues(order,item,stock,profile))"));
 assert.ok(command.includes("sendPreviewMessage(ctx.chat.id,rendered)"));
 assert.ok(command.includes("requireAdmin(ctx)"));
 assert.doesNotMatch(command,/saveData|createOrder|data\.orders|deliverFulfillment/);
 assert.doesNotMatch(widget,/bot\.command\('deliverydemo'/);
 assert.match(widget,/bot\.command\('ytinvitedemo'/);
});


test('Customer Mini App can view completed delivery details after the same five-stage loader',()=>{
 assert.match(index,/includeCustomerDelivery&&!item\.profileReleasedAt&&item\.status==='Completed'&&item\.accountEmail&&item\.accountPassword/);
 assert.match(index,/clientSafeOrder\(o,admin,!admin&&!o\.resellerId\)/);
 assert.match(index,/profileName:profile\.profile/);
 assert.match(portal,/data-view-delivery/);
 assert.match(portal,/renderCustomerDeliveryPreview/);
 assert.match(portal,/runOrderLoading\(\{mode:'delivery'/);
 assert.match(portal,/ACCOUNT INFORMATION/);
 assert.match(portal,/Tap to view more details/);
});

 test('Delivery review is isolated, native copy retains text symbols, and details toggle only the sample',()=>{const start=index.indexOf('function deliveryReviewCard('),end=index.indexOf("bot.command('stockdeliverydemo',",start);assert.ok(start>=0&&end>start);const demo=index.slice(start,end);for(const token of ['icons.mail','icons.password','icons.profile','icons.pin','icons.hourglass','type="copy_text"','ᴀᴄᴄᴏᴜɴᴛ ɪɴꜰᴏʀᴍᴀᴛɪᴏɴ','align="center"','delivery_review:','requireAdmin(ctx)','editMessageText'])assert.ok(demo.includes(token),token);assert.doesNotMatch(demo,/saveData|data\.orders|deliverFulfillment|mainDeliveryTemplate/);});

test('Original delivery review preserves upright tagline and two-column fields; gallery uses regular tagline and compact footer',()=>{const start=index.indexOf('function deliveryReviewCard('),end=index.indexOf('// Review gallery only',start),original=index.slice(start,end);assert.ok(start>=0&&end>start);assert.ok(original.includes('<br/>“শতভাগ বিশ্বস্ততার প্রতিশ্রুতি!”</td>'));assert.ok(original.includes("esc(symbol+' '+label)"));assert.ok(original.includes('TAP TO VIEW'));const gallery=index.slice(end,index.indexOf('async function runDeliveryGallery(',end));assert.ok(gallery.includes('𝐄𝐇 𝐆𝐚𝐦𝐞𝐬𝐡𝐨𝐩<br/>“শতভাগ বিশ্বস্ততার প্রতিশ্রুতি!”</td>'));assert.ok(gallery.includes('colspan="2" align="center">⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ'));assert.ok(!gallery.includes('<sup>'));assert.ok(!gallery.includes('<u>'));});

test('Delivery gallery avoids nested tables and copies only styled account data',()=>{const start=index.indexOf('function deliveryGalleryCard('),end=index.indexOf("bot.command('deliverydemo',",start),demo=index.slice(start,end);assert.ok(start>=0&&end>start);assert.match(demo,/const copyText=\[title\+/);assert.doesNotMatch(demo,/const copyText=\['EH Gameshop'/);assert.ok(demo.includes("const body=header+(variant==='border'?rows:outline);"));assert.ok(demo.includes("const outline='<table bordered compact><tr><td>'"));assert.ok(demo.includes('ᴇxᴘɪʀʏ ᴅᴀᴛᴇ'));assert.match(demo,/message_effect_id:/);assert.doesNotMatch(demo,/repeat\(n\+1\)/);});

test('Delivery preview modes use distinct search sequences and native effects attached to the final card',async()=>{const start=index.indexOf('async function runDeliveryGallery('),end=index.indexOf("bot.command('deliverydemo',",start);assert.ok(start>=0&&end>start);const run=new Function('deliveryReviewCard','deliveryGalleryCard','setTimeout','esc','console',index.slice(start,end)+';return runDeliveryGallery;')(()=>'<p>Original card</p>',()=>'<p>New card</p>',resolve=>resolve(),String,{info(){},warn(){}});const effects={original:'5046509860389126442',plain:'5107584321108051014',border:'5159385139981059251',scan:'5046509860389126442',match:'5107584321108051014',pulse:'5104841245755180586'};const sequences=new Set();for(const [variant,effect] of Object.entries(effects)){const calls=[];const ctx={chat:{id:1},telegram:{callApi:async(method,payload)=>{calls.push({method,payload});return {message_id:method==='sendRichMessage'&&calls.length>1?2:1,effect_id:payload.message_effect_id};}}};await run(ctx,'prime',variant);assert.equal(calls[0].method,'sendRichMessage');assert.match(calls[0].payload.rich_message.html,/⌕/);assert.ok(calls.slice(1,3).every(c=>c.method==='editMessageText'&&c.payload.message_id===1));assert.equal(calls.filter(c=>c.method==='sendRichMessage').length,2);assert.equal(calls[3].payload.message_effect_id,effect);assert.match(calls[3].payload.rich_message.html,/card/);assert.equal(calls[4].method,'deleteMessage');assert.equal(calls[4].payload.message_id,1);assert.equal(calls.length,5);sequences.add(calls.slice(0,3).map(c=>c.payload.rich_message.html).join('|'));}assert.equal(sequences.size,6);const calls=[];await run({chat:{id:1},telegram:{callApi:async(method,payload)=>{calls.push({method,payload});if(payload.message_effect_id)throw Object.assign(Error('Invalid effect'),{response:{error_code:400}});return {message_id:1};}}},'prime','border');assert.equal(calls.at(-1).method,'editMessageText');assert.match(calls.at(-1).payload.rich_message.html,/card/);});

test('Outline delivery card uses one bordered cell with inline account fields and a compact two-row footer',()=>{const start=index.indexOf('function deliveryGalleryCard('),end=index.indexOf('async function runDeliveryGallery(',start);assert.ok(start>=0&&end>start);const render=new Function('require','esc',index.slice(start,end)+';return deliveryGalleryCard;')(name=>name.includes('symbols')?{SYMBOLS:{mail:'✉',password:'⌑',profile:'♙',pin:'⌗',hourglass:'⌛'}}:{serifStoreLabel:name=>name},String);const html=render('prime','plain');const tables=[...html.matchAll(/<table bordered compact>(.*?)<\/table>/gs)];assert.equal(tables.length,1);assert.equal((tables[0][1].match(/<td>/g)||[]).length,1);assert.equal((tables[0][1].match(/<tr>/g)||[]).length,1);assert.doesNotMatch(tables[0][1],/type="copy_text"|ᴀᴄᴄᴏᴜɴᴛ ɪɴꜰᴏʀᴍᴀᴛɪᴏɴ/);assert.match(html.slice(0,tables[0].index),/type="copy_text"/);assert.match(html.slice(0,tables[0].index),/ᴀᴄᴄᴏᴜɴᴛ ɪɴꜰᴏʀᴍᴀᴛɪᴏɴ/);assert.match(html,/<small>EH Gameshop<\/small>/);assert.match(tables[0][1],/ᴇxᴘɪʀʏ ᴅᴀᴛᴇ/);assert.ok(!tables[0][1].includes('<table'));assert.match(html,/<td colspan="2" align="center">⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ/);});
