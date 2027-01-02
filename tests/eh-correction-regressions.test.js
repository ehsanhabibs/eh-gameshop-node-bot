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

test('Automatic account delivery uses only the compact canonical preview and ignores legacy template selection',()=>{
 assert.match(index,/function selectedDeliveryTemplate\(role='customer'\)\{return role==='reseller'\?'reseller_delivery_new':'customer_delivery_new';\}/);
 assert.match(index,/function deliveryCardMessage\(/);
 assert.match(index,/rendered=spotifyStock\.isSpotify\(item\.product\|\|o\.product\)\?spotifyStock\.render\(o,shownItem,source,fmtDate\(expiry\)\):deliveryCardMessage\(/);
 assert.match(index,/order\.deliveryTemplateKey=selectedDeliveryTemplate\('reseller'\)/);
 assert.doesNotMatch(index,/order\.deliveryTemplateKey\|\|\(order\.resellerId\?'reseller_delivery':'customer_delivery'\)/);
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

 test('Delivery review is isolated, native copy retains text symbols, and details toggle only the sample',()=>{const start=index.indexOf('function deliveryReviewCard('),end=index.indexOf("bot.command('stockdeliverydemo',",start);assert.ok(start>=0&&end>start);const demo=index.slice(start,end);for(const token of ['icons.mail','icons.password','icons.profile','icons.pin','icons.hourglass','type="copy_text"','ACCOUNT INFORMATION','align="center"','delivery_review:','requireAdmin(ctx)','editMessageText'])assert.ok(demo.includes(token),token);assert.doesNotMatch(demo,/saveData|data\.orders|deliverFulfillment|mainDeliveryTemplate/);});

test('Original delivery review preserves upright tagline and two-column fields; gallery uses regular tagline and compact footer',()=>{const start=index.indexOf('function deliveryReviewCard('),end=index.indexOf('// Review gallery only',start),original=index.slice(start,end);assert.ok(start>=0&&end>start);assert.ok(original.includes('<br/>“শতভাগ বিশ্বস্ততার প্রতিশ্রুতি!”</td>'));assert.ok(original.includes("esc(symbol+' '+label)"));assert.ok(original.includes('TAP TO VIEW'));const gallery=index.slice(end,index.indexOf('async function runDeliveryGallery(',end));assert.ok(gallery.includes('𝐄𝐇 𝐆𝐚𝐦𝐞𝐬𝐡𝐨𝐩<br/>“শতভাগ বিশ্বস্ততার প্রতিশ্রুতি!”</td>'));assert.ok(gallery.includes('<small>⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ EH Gameshop</small>'));assert.ok(!gallery.includes('<sup>'));assert.ok(!gallery.includes('<u>'));});

test('Delivery gallery uses copyable order ID beside product and centered Copy Info and branding',()=>{
 const start=index.indexOf('function deliveryGalleryCard('),end=index.indexOf('async function runDeliveryGallery(',start);
 assert.ok(start>=0&&end>start);
 const source=index.slice(start,end);
 const render=new Function('require','esc',source+';return deliveryGalleryCard;')(name=>name.includes('symbols')?{SYMBOLS:{mail:'✉',password:'⌑',profile:'♙',pin:'⌗',hourglass:'⌛'}}:{serifStoreLabel:name=>name},String);
 const html=render('prime');
 assert.match(source,/const copyText=\[title\+/);
 assert.doesNotMatch(source,/const copyText=\['EH Gameshop'/);
 const tables=[...html.matchAll(/<table( bordered)? compact>(.*?)<\/table>/gs)];
 assert.equal(tables.length,4);
 assert.deepEqual(tables.map(t=>Boolean(t[1])),[false,false,true,false]);
 assert.ok(tables.every(t=>!t[2].includes('<table')));
 assert.doesNotMatch(tables[0][2],/Order ID|PR-4827/);assert.equal((tables[0][2].match(/<tr>/g)||[]).length,1);
 assert.equal((html.match(/PR-4827/g)||[]).length,2);
 assert.match(tables[1][2],/<td><b>Prime Video<\/b> · 1 Month<\/td><td align="right"><tg-button type="copy_text" style="link" text="PR-4827">PR-4827<\/tg-button>/);
 assert.doesNotMatch(html,/ACCOUNT INFORMATION|ᴀᴄᴄᴏᴜɴᴛ ɪɴꜰᴏʀᴍᴀᴛɪᴏɴ/);
 assert.doesNotMatch(tables[0][2],/Prime Video/);
 const rows=[...tables[2][2].matchAll(/<tr>(.*?)<\/tr>/gs)];
 assert.equal(rows.length,5);
 assert.ok(rows.every(r=>(r[1].match(/<td(?:\s|>)/g)||[]).length===3));
 assert.match(tables[2][2],/ᴇxᴘɪʀʏ ᴅᴀᴛᴇ/);
 assert.doesNotMatch(html,/৳80|৳250/);assert.equal((tables[3][2].match(/<tr>/g)||[]).length,2);assert.match(tables[3][2],/<td align="center"><tg-button type="copy_text" style="primary"[^>]*>Copy Info<\/tg-button>/);
 assert.match(html,/<td align="center"><small>⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ EH Gameshop<\/small><\/td>/);
});

test('Spinner and Search Dots animate one loading message then send the same card with native celebration',async()=>{
 const start=index.indexOf('async function runDeliveryGallery('),end=index.indexOf("bot.command('deliverydemo',",start);
 assert.ok(start>=0&&end>start);
 const card='<p>Same card</p>',rendered=[];
 const run=new Function('deliveryGalleryCard','setTimeout','esc','console',index.slice(start,end)+';return runDeliveryGallery;')(product=>{rendered.push(product);return card;},resolve=>resolve(),String,{info(){},warn(){}});
 const frames={
  spinner:['◜ ⌕ Checking account availability…','◝ ⌕ Checking account availability…','◞ ⌕ Checking account availability…','◟ ⌕ Account found'],
  dots:['⌕ ● ○ ○  Finding free slot…','⌕ ○ ● ○  Finding free slot…','⌕ ○ ○ ●  Free slot found']
 };
 for(const [variant,sequence] of Object.entries(frames)){
  const calls=[];
  const ctx={chat:{id:1},telegram:{callApi:async(method,payload)=>{calls.push({method,payload});return {message_id:method==='sendRichMessage'&&calls.length>1?2:1,effect_id:payload.message_effect_id};}}};
  await run(ctx,'prime',variant);
  const loading=calls.slice(0,sequence.length);
  assert.equal(loading[0].method,'sendRichMessage');
  assert.deepEqual(loading.map(c=>c.payload.rich_message.html),sequence.map(f=>'<p>'+f+'</p>'));
  assert.ok(loading.slice(1).every(c=>c.method==='editMessageText'&&c.payload.message_id===1));
  assert.deepEqual(calls.slice(sequence.length).map(c=>c.method),['sendRichMessage','deleteMessage']);
  assert.equal(calls.at(-2).payload.rich_message.html,card);
  assert.equal(calls.at(-2).payload.message_effect_id,'5046509860389126442');
  assert.equal(calls.at(-1).payload.message_id,1);
 }
 assert.deepEqual(rendered,['prime','prime']);
 const calls=[];
 await run({chat:{id:1},telegram:{callApi:async(method,payload)=>{calls.push({method,payload});if(payload.message_effect_id)throw Object.assign(Error('Invalid effect'),{response:{error_code:400}});return {message_id:1};}}},'prime','dots');
 assert.equal(calls.at(-1).method,'editMessageText');
 assert.equal(calls.at(-1).payload.message_id,1);
 assert.match(calls.at(-1).payload.rich_message.html,/🎉/);
 assert.ok(calls.at(-1).payload.rich_message.html.startsWith(card));
 const failed=[];
 await assert.rejects(run({chat:{id:1},telegram:{callApi:async(method,payload)=>{failed.push({method,payload});if(payload.message_effect_id)throw Error('ambiguous network failure');return {message_id:1};}}},'prime','spinner'),/ambiguous network failure/);
 assert.equal(failed.at(-1).payload.message_effect_id,'5046509860389126442');
 assert.equal(failed.filter(c=>c.method==='sendRichMessage').length,2);
});

test('Delivery demo randomly selects one of three loaders per private admin invocation without a manual menu',async()=>{
 const start=index.indexOf("bot.command('deliverydemo',"),end=index.indexOf('bot.action(/^delivery_review:',start);
 assert.ok(start>=0&&end>start);
 let command;
 const actions=[],calls=[],busy=new Set(),random=[0,2,1,0,0,2];
 const bot={command:(name,fn)=>{assert.equal(name,'deliverydemo');command=fn;},action:(pattern,fn)=>actions.push({pattern,fn})};
 let fail=false;
 const fakeRequire=name=>{assert.equal(name,'node:crypto');return {randomInt(max){assert.equal(max,3);assert.ok(random.length);return random.shift();}};};
 new Function('bot','requireAdmin','deliveryGalleryBusy','runDeliveryGallery','require',index.slice(start,end))(bot,async ctx=>ctx.admin,busy,async(...args)=>{calls.push(args.slice(1));if(fail)throw Error('preview failed');},fakeRequire);
 const ctx={chat:{type:'private'},admin:true,from:{id:1},reply:async()=>assert.fail('Unexpected manual selection menu'),answerCbQuery:async()=>{}};
 await command({...ctx,admin:false});
 await command({...ctx,chat:{type:'group'}});
 busy.add('1');await command(ctx);busy.delete('1');
 assert.equal(calls.length,0);
 for(let i=0;i<5;i++)await command(ctx);
 assert.deepEqual(calls,[['prime','spinner'],['prime','native'],['prime','dots'],['prime','spinner'],['prime','spinner']]);
 assert.equal(busy.size,0);
 fail=true;
 await assert.rejects(command(ctx),/preview failed/);
 assert.equal(busy.size,0);
 assert.equal(random.length,0);
 for(const key of ['plain','spinner','dots','native']){
  const data='delivery_gallery:'+key,stale=actions.find(a=>a.pattern.test(data));
  let alert;await stale.fn({...ctx,match:data.match(stale.pattern),answerCbQuery:async text=>{alert=text;}});
  assert.match(alert,/\/deliverydemo/);
  assert.match(alert,/random loading animation/);
 }
 assert.equal(calls.length,6);
});

test('Native delivery loader uses the payment demo thinking-draft method and a shared draft ID, with the same final celebration',async()=>{
 const start=index.indexOf('async function runDeliveryGallery('),end=index.indexOf("bot.command('deliverydemo',",start);
 assert.ok(start>=0&&end>start);
 const card='<p>Same card</p>',labels=['⌕ Searching available account…','≋ Matching account…','✓ Preparing account delivery…'];
 const setup=()=>{const waits=[];const run=new Function('deliveryGalleryCard','setTimeout','esc','console','require',index.slice(start,end)+';return runDeliveryGallery;')(()=>card,(resolve,ms)=>{waits.push(ms);resolve();},String,{info(){},warn(){}},name=>{assert.equal(name,'node:crypto');return {randomInt(min,max){assert.equal(min,1);assert.equal(max,2147483647);return 456789;}};});return {run,waits};};
 const invoke=async (run,api)=>{const calls=[];await run({chat:{id:1},telegram:{callApi:async(method,payload)=>{calls.push({method,payload});return api(method,payload,calls);}}},'prime','native');return calls;};
 let {run,waits}=setup();
 const accepted=await invoke(run,(method,payload)=>method==='sendRichMessageDraft'?true:{message_id:10,effect_id:payload.message_effect_id});
 assert.deepEqual(accepted.map(c=>c.method),['sendRichMessageDraft','sendRichMessageDraft','sendRichMessageDraft','sendRichMessage']);
 assert.deepEqual(accepted.slice(0,3).map(c=>c.payload),labels.map(text=>({chat_id:1,draft_id:456789,rich_message:{blocks:[{type:'thinking',text}]}})));
 assert.deepEqual(waits,[1000,1000,1000]);
 assert.equal(accepted.at(-1).payload.rich_message.html,card);
 assert.equal(accepted.at(-1).payload.message_effect_id,'5046509860389126442');
 const fallback=await invoke(setup().run,(method,payload,calls)=>method==='sendRichMessageDraft'?calls.length===1:{message_id:payload.message_effect_id?11:10,effect_id:payload.message_effect_id});
 assert.deepEqual(fallback.map(c=>c.method),['sendRichMessageDraft','sendRichMessageDraft','sendRichMessage','editMessageText','editMessageText','sendRichMessage','deleteMessage']);
 assert.deepEqual(fallback.slice(2,5).map(c=>c.payload.rich_message.html),labels.map(text=>'<p>'+text+'</p>'));
 assert.equal(fallback.at(-2).payload.message_effect_id,'5046509860389126442');
 assert.equal(fallback.at(-1).payload.message_id,10);
 const rejected=await invoke(setup().run,(method,payload)=>{if(method==='sendRichMessageDraft')return true;if(payload.message_effect_id)throw Object.assign(Error('Invalid effect'),{response:{error_code:400}});return {message_id:12};});
 assert.deepEqual(rejected.map(c=>c.method),['sendRichMessageDraft','sendRichMessageDraft','sendRichMessageDraft','sendRichMessage','sendRichMessage']);
 assert.equal(rejected.at(-1).payload.message_effect_id,undefined);
 assert.equal(rejected.at(-1).payload.rich_message.html,card+'<p>🎉 <b>Account delivered</b></p>');
 const calls=[];
 await assert.rejects(setup().run({chat:{id:1},telegram:{callApi:async(method,payload)=>{calls.push({method,payload});if(method==='sendRichMessageDraft')return true;throw Error('ambiguous send failure');}}},'prime','native'),/ambiguous send failure/);
 assert.equal(calls.filter(c=>c.method==='sendRichMessage').length,1);
});

// Syntax checks alone cannot catch a top-level temporal dead zone at boot.
test('Express initializes and parses JSON before registering stock availability endpoint',()=>{
 const init=index.indexOf('const app=express();'),json=index.indexOf('app.use(express.json'),route=index.indexOf("app.post('/api/admin/stocks/:id/delivery-availability'");
 assert.ok(init>=0&&json>init&&route>json);
 assert.equal(index.slice(0,init).split('\n').filter(l=>/^app\.(?:use|get|post|put|patch|delete|listen)\(/.test(l)).length,0);
});

test('Product wizard callback choices and save survive both stock-flow navigation middleware layers',()=>{const start=index.indexOf('function preserveStockFlow('),end=index.indexOf('\n',start);assert.ok(start>=0&&end>start);const preserve=new Function(index.slice(start,end)+';return preserveStockFlow;')();const f={mode:'productEditor'},token='012345abcdef';for(const v of ['account','manual','invite','activation','uid','featured','other','on','off'])assert.equal(preserve(f,'pm:choose:'+token+':'+v),true);assert.equal(preserve(f,'pm:save:'+token),true);assert.equal(preserve(f,'stock_menu'),false);assert.equal(preserve({},'pm:save:'+token),false);assert.match(index,/preserveStockFlow\(stockFlows.get\(id\),ctx.callbackQuery.data\)/);assert.match(index,/preserveStockFlow\(stockFlows.get\(id\),action\)/);assert.match(index,/isMenuInput\(ctx.message.text,screenMenuLabels,directMenuLabels\)/);});
test('Reseller auto account orders remove the order-created confirmation and retain the delivery card as the customer-facing message',()=>{
 assert.match(reseller,/flows\.delete\(ctx\.from\.id\);if\(out\.order\.deliveryMode==='Auto'\)\{try\{await ctx\.deleteMessage\(\);\}catch\{\}return;\}/);
});
