const {extractField}=require('./lib/smart-input');
'use strict';
const {productText,productStyle,POWERED_BY}=require('./lib/telegram-text-symbols');
const {loadingHtml}=require('./lib/live-operation-feedback');
const resellerStore=require('./lib/reseller-store-ui');
const vpnCatalog = require('./lib/vpn-catalog');
const catalogStock = require('./lib/catalog-stock');
const serviceDelivery = require('./lib/service-delivery');
const membership=require('./lib/reseller-membership');
const {randomBytes}=require('node:crypto');

const TZ = 'Asia/Dhaka';
const reportData = require('./lib/reports');
const {formatDhakaDateTime}=require('./Public/dhaka-time');
const domain = require('./lib/domain');
const dueService=require('./lib/reseller-due-payment');
const paymentReceipt=require('./lib/reseller-payment-receipt');
const resellerAdmin = require('./lib/reseller-admin-tools');
const finance=require('./lib/reseller-finance');
const financeView=require('./lib/reseller-finance-view');
const adminLedger=require('./lib/admin-ledger-view');
const liveStatement=require('./lib/live-account-statement');
const sandbox=require('./lib/sandbox-reseller');
const { syncTrackedMessages } = require('./lib/telegram-message-sync');
const youtubeRequests = require('./lib/youtube-requests');
const supportLinks=require('./lib/support-order-links');
const loginSupport=require('./lib/reseller-login-support');
const gmailMetadata=require('./lib/gmail-metadata');
const { paymentNumbers, paymentInstructions, sendPaymentCard, sendPaymentDiff, sendPaymentWidget, syncDueMessages, isMenuInput } = require('./lib/v1216-corrections');
const {activationHandoffHtml}=require('./lib/activation-handoff');

function dateKey(value = new Date()) {
  return reportData.dateKey(value);
}
function formatDhaka(value = new Date()) {
  return formatDhakaDateTime(value);
}
function formatDhakaReportStamp(value = new Date()) {
  return formatDhakaDateTime(value,{month:'long',seconds:true});
}
function money(value) { return `৳${Math.round((Number(value) || 0) * 100) / 100}`; }
function safe(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function shortLabel(value, max=28) { const text=String(value??''); return text.length>max?`${text.slice(0,max-1)}…`:text; }

function productSales(orders) {
  const map = new Map();
  for (const o of orders) {
    if (o.isTest || ['Rejected', 'Cancelled'].includes(o.status)) continue;
    const items = Array.isArray(o.items) && o.items.length ? o.items : [null];
    const total = Number(o.price || 0);
    const fallbackEach = items.length ? total / items.length : total;
    for (const item of items) {
      const name = item?.product || item?.productName || o.productName || o.product || 'Unknown';
      const row = map.get(name) || { product: name, quantity: 0, amount: 0 };
      row.quantity += Math.max(1, Number(item?.quantity || 1));
      row.amount += Number(item?.price ?? fallbackEach);
      map.set(name, row);
    }
  }
  return [...map.values()].sort((a, b) => a.product.localeCompare(b.product));
}
function totals(orders) {
  const valid = orders.filter(o => !o.isTest && !['Rejected', 'Cancelled'].includes(o.status));
  const sales = valid.reduce((n, o) => n + Number(o.price || 0), 0);
  const received = valid.filter(o => ['Verified', 'Paid', 'Completed'].includes(o.paymentStatus)).reduce((n, o) => n + Number(o.price || 0), 0);
  return { sales, received, due: Math.max(0, sales - received) };
}
function monthlyReport(orders, year, month) {
  const rows = orders.filter(o => {
    const key = dateKey(o.createdAt || o.date || 0);
    const [y, m] = key.split('-').map(Number);
    return y === Number(year) && m === Number(month);
  });
  return { rows: productSales(rows), ...totals(rows) };
}
function resellerOrders(data, userId) {
  return (data.orders || []).filter(o => (!o.isTest||sandbox.isOrder(o)) && String(o.resellerId || o.sellerId || '') === String(userId));
}
function tierPrice(reseller, product, basePrice) {
  const special = reseller?.specialPrices?.[product];
  if (special !== undefined && special !== null && Number.isFinite(Number(special))) return Number(special);
  const tier = reseller?.tier || 'Rate 1';
  const tierValue = reseller?.tierPrices?.[tier]?.[product];
  return Number.isFinite(Number(tierValue)) && tierValue !== undefined ? Number(tierValue) : Number(basePrice || 0);
}

function registerResellerSystem(bot, { data, saveData, isAdmin, renderPreview, sendPreviewMessage, getCatalog = () => [], adminTopicTelegram = () => bot.telegram, placeOrder = null, submitYoutubeRequest = null, submitProductRequest = null, submitDuePayment = null, whatsappLinkPilot = null }) {
  const { Markup } = require('telegraf');
  const { setChatCommandMenu } = require('./lib/telegram-command-menu');
  const access=require('./lib/reseller-access');
  const customerMenu=require('./lib/customer-menu');
  const topup=require('./lib/topup-catalog');
  const styledCallback = (text, callback_data, style) => ({ text, callback_data, ...(style ? { style } : {}) });
  const flows = new Map();
  const mailCooldown=gmailMetadata.createLimiter();
  const directoryModes=new Map(),adjustmentLocks=new Set(),orderSubmitLocks=new Set();
  const directoryMode=ctx=>directoryModes.get(String(ctx.from.id))||'recent';
  const homeMessageRefs = bot.__ehResellerHomeMessageRefs ||= new Map();
  const persist = () => saveData();
  async function updateResellerCommands(id, reseller) {
    const role = access.role(data,id,isAdmin({from:{id:Number(id)}}));
    await setChatCommandMenu(bot.telegram, id, role).catch(error => console.error('Reseller command menu update failed:', error.message));
  }
  async function refreshResellerAccess(id,r){
    if(r?.channel==='whatsapp_only')return;
    if(isAdmin({from:{id:Number(id)}}))return;
    flows.delete(Number(id));flows.delete(String(id));
    const key=String(id),ref=homeMessageRefs.get(key);
    homeMessageRefs.delete(key);
    const enabled=access.panel(r);
    try{
      if(enabled)await bot.telegram.sendMessage(Number(id),r.creditAuthorized?'✅ Reseller access enabled.':'Reseller panel remains available. New credit orders are disabled.',resellerHomeKeyboard());
      else await customerMenu.sendHome((text,extra)=>bot.telegram.sendMessage(Number(id),text,extra),{formerReseller:true,baseUrl:process.env.WEB_APP_URL});
      console.info('ROLE_KEYBOARD_SENT',JSON.stringify({source:'access-change',role:enabled?'reseller':'customer',active:r?.active===true,credit:r?.creditAuthorized===true}));
    }catch(e){console.warn('ROLE_KEYBOARD_SEND_FAILED',e.message);}
    await updateResellerCommands(id,r);
    if(!enabled&&ref?.messageId)try{
      await bot.telegram.callApi('editMessageText',{chat_id:Number(id),message_id:ref.messageId,rich_message:{html:'<h2>EH GAMESHOP</h2><p>Reseller access is disabled. You can continue as a Customer.</p>'}});
    }catch(e){console.warn('Old reseller menu could not be edited:',e.message);}
  }
  bot.__ehRefreshResellerAccess=refreshResellerAccess;
  bot.__ehNotifyResellerMembership=(id,kind,r)=>r?.channel==='whatsapp_only'?Promise.resolve(false):membership.send(bot.telegram,id,kind,r,domain.dueForReseller(data,id));
  bot.action('eh:customer-home',async ctx=>{await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||isAdmin(ctx)||access.panel(data.resellers?.[String(ctx.from.id)]))return;await customerMenu.sendHome((text,extra)=>ctx.reply(text,extra),{formerReseller:true,baseUrl:process.env.WEB_APP_URL});return bot.__ehCustomerRichHome?.(ctx);});
  async function editResellerRich(ctx,html,fallback='This Rich Message could not be updated.') {
    const messageId=ctx.callbackQuery?.message?.message_id;
    if(messageId){try{const sent=await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:messageId,rich_message:{html}});homeMessageRefs.set(String(ctx.from.id),{chatId:ctx.chat.id,messageId:sent?.message_id||messageId});return sent;}catch(e){if(/message is not modified/i.test(e.message||'')){homeMessageRefs.set(String(ctx.from.id),{chatId:ctx.chat.id,messageId});return;}console.error('Reseller Rich Message edit failed:',e.message);}}
    return sendResellerRich(ctx,html,fallback);
  }
  async function sendResellerRich(ctx,html,fallback='This Rich Message could not be sent.') {
    const key=String(ctx.from.id),ref=homeMessageRefs.get(key);
    const fresh=Boolean(ctx.message?.text && isMenuInput(ctx.message.text, new Set(), bot.__ehMenuLabels));
    if(!fresh && ref?.chatId&&ref?.messageId && String(ref.chatId)===String(ctx.chat?.id)){try{const sent=await ctx.telegram.callApi('editMessageText',{chat_id:ref.chatId,message_id:ref.messageId,rich_message:{html}});homeMessageRefs.set(key,{chatId:ref.chatId,messageId:sent?.message_id||ref.messageId});return sent;}catch(e){if(/message is not modified/i.test(e.message||''))return;homeMessageRefs.delete(key);}}
    try{const sent=await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});homeMessageRefs.set(key,{chatId:sent.chat?.id||ctx.chat.id,messageId:sent.message_id});return sent;}catch(e){console.error('Reseller Rich Message send failed:',e.message);return ctx.reply(fallback);}
  }
  function youtubeFamilyEntryHtml(f){
    return `<h2>⎚ YouTube · FAMILY INVITE</h2><p>Select quantity if you need more than one invitation.</p><tg-button-row><tg-button type="callback_data" style="primary" data="rs:ytqty:minus">−</tg-button><tg-button type="disabled">QTY ${f.quantity}</tg-button><tg-button type="callback_data" style="primary" data="rs:ytqty:plus">＋</tg-button></tg-button-row><p><b>✉️ SUBMIT EMAILS</b></p><blockquote>${f.quantity===1?'Enter 1 email in the chat box below.':'Enter '+f.quantity+' emails, one per line, in the chat box below.'}<br/>↓ Press Telegram’s Send button to place your order.</blockquote><p><tg-button type="callback_data" style="link" data="rs:youtube:back">← BACK</tg-button></p>`;
  }
  const resellerHomeKeyboard=()=>Markup.keyboard(resellerStore.homeKeyboardRows()).resize().persistent();
  function productLabel(name){const n=String(name||'').toLowerCase();if(n.includes('prime')||n==='prime')return 'Amazon Prime';if(n.includes('youtube'))return 'YouTube Premium';return String(name||'Product');}
  function resellerMenuHtml(r){return `<h2>𝗥ᴇꜱᴇʟʟᴇʀ 𝗣ᴀɴᴇʟ</h2><p>Welcome, <b>${safe(r.name||'Reseller')}</b> · ${safe(r.tier||'Rate 1')}</p><table bordered compact><tr><th>ACCOUNT</th><td>${r.active?'🟢 ACTIVE':'🔴 INACTIVE'}</td></tr><tr><th>CREDIT</th><td>${r.creditAuthorized?'🟢 ON':'🔴 OFF'}</td></tr><tr><th>${!sandbox.isOwner(r.id)&&domain.dueForReseller(data,r.id)<0?'ADVANCE BALANCE':'OUTSTANDING DUE'}</th><td>${money(Math.abs(sandbox.isOwner(r.id)?sandbox.due(data,r.id):domain.dueForReseller(data,r.id)))}</td></tr></table><p>Choose an action below. All reseller work is handled here in Telegram.</p><tg-button-row><tg-button type="callback_data" style="success" data="rs:shop">🛒 ORDER NOW</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="rs:orders">📦 MY ORDERS</tg-button><tg-button type="callback_data" data="rs:sales">📊 PURCHASE REPORT</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="rs:ytrequests">⎚ YOUTUBE REQUESTS</tg-button><tg-button type="callback_data" data="rs:statement">💳 ACCOUNT STATEMENT</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" data="rs:support">🆘 SUPPORT</tg-button><tg-button type="callback_data" data="rs:loginhelp">LOGIN SUPPORT</tg-button></tg-button-row>${process.env.GMAIL_METADATA_ENABLED==='1'?'<tg-button-row><tg-button type="callback_data" data="rs:mailstatus">EMAIL STATUS</tg-button></tg-button-row>':''}<tg-button-row><tg-button type="callback_data" data="rq:open">➕ REQUEST A PRODUCT</tg-button></tg-button-row>${sandbox.isOwner(r.id)?'<tg-button-row><tg-button type="callback_data" style="primary" data="sb:list">SANDBOX · RESTORE ORDER</tg-button></tg-button-row>':''}`;}
  function resellerOrderCategoriesHtml(ctx){const r=data.resellers?.[String(ctx.from.id)],featuredEntries=catalogStock.featuredGroups(getCatalog()).filter(g=>g.packages.some(p=>Number(tierPrice(r,p.name,Number(p.price||0)))>0)).map(g=>[g.name,'rs:featured:'+g.ref+':0']);return resellerStore.liveStoreHtml(resellerStore.activeStorePreset(data),{botUsername:ctx.botInfo?.username||'',featuredEntries});}

  function resellerQuantityHtml(f,r){const unit=tierPrice(r,f.product.name,Number(f.product.price||0)),total=unit*Number(f.quantity||1),qty=Number(f.quantity||1);return `<h2>🧾 ORDER PREVIEW</h2><table bordered compact><tr><th>PRODUCT</th><td>${safe(productText(productLabel(f.product.name)))}</td></tr><tr><th>PACKAGE</th><td>${safe(f.product.package||f.product.duration||'Standard')}</td></tr><tr><th>UNIT PRICE</th><td>${money(unit)}</td></tr><tr><th>TOTAL DUE</th><td><b>${money(total)}</b></td></tr><tr><th>⛟ DELIVERY TO</th><td>Your reseller Telegram account</td></tr></table><table compact><tr><td align="center"><tg-button type="callback_data" style="success" data="rs:qty:minus">&nbsp;&nbsp;−&nbsp;&nbsp;</tg-button></td><td align="center"><tg-button type="disabled">QTY: ${qty}</tg-button></td><td align="center"><tg-button type="callback_data" style="success" data="rs:qty:plus">&nbsp;&nbsp;＋&nbsp;&nbsp;</tg-button></td></tr></table><tg-button-row><tg-button type="callback_data" style="success" data="rs:confirm">CONFIRM ORDER</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="danger" data="rs:cancel">CANCEL</tg-button></tg-button-row>`;}
  const adminOnly = async ctx => {
    if (isAdmin(ctx)) return true;
    await ctx.reply('এই অপশনটি শুধু Admin-এর জন্য।');
    return false;
  };

  // Reject stale reseller callbacks and prompts at the server, regardless of old Telegram UI.
  bot.use(async(ctx,next)=>{
    const id=ctx.from?.id,r=data.resellers?.[String(id)];
    if(!id||isAdmin(ctx)||access.panel(r))return next();
    const callback=String(ctx.callbackQuery?.data||''),input=String(ctx.message?.text||'').trim();
    if(/^(?:rs|rf|rq|sb):/.test(callback)){
      flows.delete(id);await ctx.answerCbQuery('Reseller access disabled. Open /start for the Customer menu.',{show_alert:true});return;
    }
    if(/^\/(?:reseller|order|due|requestproduct|sandbox)(?:@\w+)?(?:\s|$)/i.test(input)||['🛒 ORDER NOW','📊 PURCHASE REPORT','💳 ACCOUNT STATEMENT','🤝 Reseller Panel'].includes(input)){
      flows.delete(id);return ctx.reply('Reseller access is disabled. Continue as a Customer.',Markup.keyboard(access.customerRows()).resize().persistent());
    }
    const f=flows.get(id);if(f&&f.mode!=='ticket')flows.delete(id);
    return next();
  });
  // A new menu/action must never leave an older text prompt trapping the user.
  // Keep only callbacks that are genuine steps inside the active reseller shop flow.
  bot.use(async (ctx, next) => {
    const id = ctx.from?.id;
    if (id && ctx.callbackQuery?.data) {
      const action = String(ctx.callbackQuery.data);
      const active = flows.get(id);
      const isShopStep = (active?.mode==='resellerServicePreview' && action==='rs:svcconfirm:'+active.token) || (active?.mode === 'dueRequest' && active.step === 'method' && /^rs:paymethod:(bkash|nagad|rocket)$/.test(action)) || (['resellerShop','youtubeFamilyQty','youtubeFamilyEmails','youtubeIndividualEmail'].includes(active?.mode) && /^rs:(?:cat:\d+|product:\d+|qty:(?:plus|minus)|confirm|cancel|delivery:(?:auto|manual)|youtube:(?:family|individual|back)|ytqty:(?:plus|minus)|yt:emails|vpnb:[^:]+)$/.test(action));
      if (!isShopStep && !(active?.mode==='specialRate' && /^rs:ratepick:/.test(action)) && !(active?.mode==='dueManagement' && /^dm:(?:reason|confirm):/.test(action)) && !(active?.mode==='priceAdjustment' && /^ra:(?:pick|group|confirm|page):/.test(action))) flows.delete(id);
    }
    if (id && ctx.message?.text) {
      const input = String(ctx.message.text).trim();
      const menuLabels = new Set([
        '🌐 Open EH Gameshop','📦 Stock Center','👤 Account & Profiles','📋 Orders / Reports',
        '🤝 Reseller Management','💳 Due Requests','🛠 Support Inbox','🤝 Reseller Panel',
        '📦 My Orders','🔎 Order Search','⌕ Order Search','🆘 Support','Back','⬅️ Back','Cancel','❌ Cancel','Main Menu'
      ]);
      if (isMenuInput(input, menuLabels, bot.__ehMenuLabels)) flows.delete(id);
    }
    return next();
  });

  bot.use(async (ctx, next) => {
    if (ctx.from && !ctx.from.is_bot) {
      const id = String(ctx.from.id);
      const existed = Boolean(data.customers[id]);
      if (!existed) {
        data.customers[id] = { id, name: [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || ctx.from.username || 'Customer', username: ctx.from.username || '', joinedAt: new Date().toISOString(), active: true, lifetimePurchases: {} };
        persist();
        if (isAdmin(ctx)) { /* avoid notifying the same admin about their own test chat */ }
        else for (const adminId of (process.env.ADMIN_IDS || '').split(/[ ,]+/).filter(Boolean)) {
          try { await bot.telegram.sendMessage(Number(adminId), `👤 <b>NEW CUSTOMER JOINED</b>\nName: ${safe(data.customers[id].name)}\nTelegram ID: <code>${id}</code>\nJoined: ${formatDhaka(data.customers[id].joinedAt)}`, { parse_mode: 'HTML' }); } catch { /* admin may not have started the bot */ }
        }
      } else {
        data.customers[id].name = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || data.customers[id].name;
        data.customers[id].username = ctx.from.username || data.customers[id].username;
      }
      const seenNow=new Date().toISOString();const previous=data.customers[id].lastSeen;data.customers[id].lastSeen=seenNow;if(!previous||Date.now()-new Date(previous).getTime()>60000)persist();
    }
    return next();
  });

  // Customer menu buttons are handled before reseller-only text handlers.
  // Handle Customer /start here, after registration but before any reseller
  // text flow. Never wait for command-menu API updates before replacing the keyboard.
  bot.command('start',async(ctx,next)=>{
    if(ctx.chat?.type!=='private'||!ctx.from)return next();
    const statementPayload=String(ctx.message?.text||'').trim().match(/^\/start(?:@\w+)?\s+stl_(\d{5,20}|WA-[a-f0-9]{12})_([apm])_(\d{1,6})_([a-f0-9]{16})$/);
    if(statementPayload){const [,rid,filter,page,key]=statementPayload;return showLiveStatementDetail(ctx,rid,filter,Number(page),key);}

    const id=String(ctx.from.id),r=data.resellers?.[id],role=access.role(data,id,isAdmin(ctx));
    console.info('START_ROLE_RESOLVED',JSON.stringify({role,registeredReseller:!!r,active:r?.active===true,credit:r?.creditAuthorized===true}));
    flows.delete(ctx.from.id);
    if(role!=='customer')return next();
    const c=data.customers?.[id];
    if(c){c.startedAt=c.startedAt||new Date().toISOString();c.lastSeen=new Date().toISOString();void persist();}
    try{
      await customerMenu.sendHome((text,extra)=>ctx.reply(text,extra),{formerReseller:!!r,baseUrl:process.env.WEB_APP_URL});
      await bot.__ehCustomerRichHome?.(ctx);
      console.info('ROLE_KEYBOARD_SENT',JSON.stringify({source:'start',role,registeredReseller:!!r}));
    }catch(e){console.error('ROLE_KEYBOARD_SEND_FAILED',e.message);await ctx.reply('Customer menu could not be refreshed. Please reopen /start.');}
    await updateResellerCommands(id,r);
  });
  bot.use(customerMenu.middleware({data,isAdmin,baseUrl:()=>process.env.WEB_APP_URL,clearFlow:id=>flows.delete(id)}));
  for(const row of access.customerRows())for(const button of row)bot.__ehMenuLabels?.add(button.text);

  function resellerGreetingHtml(id,r) {
    if(!access.panel(r))return '<h2>EH GAMESHOP · ACCOUNT STATUS</h2><p>Reseller access is currently disabled. Continue using the Customer menu. Previous order and due records remain saved.</p>';
    const c=data.customers?.[id]||{};const joined=r.createdAt||new Date().toISOString();const last=c.lastSeen||r.lastSeen||c.joinedAt||null;
    const date=v=>v?formatDhaka(v):'Not available';
    const username=r.username||c.username;
    const status=r.active?{label:'ACTIVE',style:'success'}:{label:'INACTIVE',style:'danger'};
    const credit=r.creditAuthorized?{label:'CREDIT ON',style:'success'}:{label:'CREDIT OFF',style:'danger'};
    return `<table compact><tr><td align="center"><b>WELCOME</b></td></tr><tr><td align="center"><b>TO</b></td></tr></table><aside><b>✨ RESELLER NETWORK ✨</b></aside>
<table bordered compact><caption>👤 RESELLER INFORMATION</caption>
<tr><th>CUSTOMER NAME</th><td><b>${safe(r.name||c.name||id)}</b></td></tr>
<tr><th>TELEGRAM USERNAME</th><td>${safe(username?'@'+username:'Not set')}</td></tr>
<tr><th>RESELLER ID</th><td><code>R-${safe(id)}</code></td></tr>
<tr><th>ACCOUNT STATUS</th><td><tg-button type="disabled" style="${status.style}">${status.label}</tg-button></td></tr>
<tr><th>CREDIT STATUS</th><td><tg-button type="disabled" style="${credit.style}">${credit.label}</tg-button></td></tr>
${whatsappLinkPilot?`<tr><th>WHATSAPP</th><td>${safe(whatsappLinkPilot.status(id))}</td></tr>`:""}<tr><th>TIER</th><td>${safe(r.tier||'Rate 1')}</td></tr>
<tr><th>JOINING DATE</th><td>${safe(date(joined))}</td></tr>
<tr><th>LAST SEEN</th><td>${safe(date(last))}</td></tr>
</table>
<h3>RESELLER PRIORITY PRIVILEGES</h3>
<blockquote><b>⚡ Priority Order Processing</b></blockquote><blockquote><b>⏱ 30-Minute Delivery Guarantee</b></blockquote><blockquote><b>🏷 Special Reseller Pricing</b></blockquote><blockquote><b>💳 Credit Purchase Facility</b></blockquote><blockquote><b>📊 Personal Order History &amp; Reports</b></blockquote>
<p><b>YOUR RESELLER ACCOUNT IS NOW ${r.active?'ACTIVE':'INACTIVE'}!</b></p><p>Thank you for joining EH Gameshop. Welcome aboard!</p>
<tg-button-row align="center"><tg-button type="callback_data" style="primary" data="rs:menu">OPEN RESELLER MENU</tg-button></tg-button-row>`;
  }
  async function sendResellerGreeting(ctx,id,r,kind='JOINED') {
    try{
      await updateResellerCommands(id, r);
      const sent=await bot.telegram.callApi('sendRichMessage',{chat_id:Number(id),rich_message:{html:resellerGreetingHtml(id,r)}});
      domain.trackTelegramMessage(r,{chatId:sent.chat.id,messageId:sent.message_id,kind:'reseller_profile'});await persist();return true;
    }catch(e){console.error('Reseller rich welcome message failed:',e.message);return false;}
  }
  async function updateResellerGreeting(id,r){
    if(r?.channel==='whatsapp_only')return;
    if(!(r.telegramMessages||[]).some(x=>x.kind==='reseller_profile'))return sendResellerGreeting(null,id,r,'UPDATED');
    return syncDueMessages({request:r,telegram:bot.telegram,save:persist,renderReseller:dueResellerStatusHtml,
      render:async()=>({rich:true,rich_message:{html:resellerGreetingHtml(id,r)}}),
      sendFallback:async(ref,rendered)=>bot.telegram.callApi('sendRichMessage',{chat_id:Number(ref.chatId),rich_message:rendered.rich_message})
    });
  }
  function dueReviewHtml(r){
    const actions=require('./lib/reseller-due-payment').awaitingAuto(r)?'':r.status==='Pending'?`<tg-button-row>${r.transactionOnly?'':'<tg-button type="callback_data" style="success" data="duepay:confirm:'+safe(r.id)+'">CONFIRM PAYMENT</tg-button>'}<tg-button type="callback_data" style="danger" data="duepay:reject:${safe(r.id)}">REJECT</tg-button></tg-button-row>`:`<tg-button-row><tg-button type="disabled" style="${r.status==='Confirmed'?'success':'danger'}">${safe(r.status)}</tg-button></tg-button-row>`;
    return `<h2>💳 RESELLER DUE CLEARANCE REQUEST</h2><table bordered compact><tr><th>RESELLER</th><td>${safe(r.resellerName)} · <code>R-${safe(r.resellerId)}</code></td></tr><tr><th>AMOUNT</th><td><b>${r.amount==null?'Awaiting SMS':money(r.amount)}</b></td></tr><tr><th>METHOD</th><td>${safe(r.paymentMethod||'Auto detect')}</td></tr><tr><th>TRANSACTION ID</th><td><code>${safe(r.transactionId)}</code></td></tr><tr><th>REQUEST</th><td><code>${safe(r.id)}</code></td></tr><tr><th>STATUS</th><td><b>${safe(r.status==='Confirmed'&&r.confirmedBy==='SMS Activity'?'AUTO VERIFIED':r.status)}</b></td></tr></table>${actions}`;
  }
  function dueResellerStatusHtml(r){return paymentReceipt.receipt(data,r);}
  async function sendDueRequestMessages(r){
    r.telegramMessages||=[];
    for(const adminId of (process.env.ADMIN_IDS||'').split(/[ ,]+/).filter(Boolean))try{const sent=await adminTopicTelegram('due').callApi('sendRichMessage',{chat_id:Number(adminId),rich_message:{html:dueReviewHtml(r)}});domain.trackTelegramMessage(r,{chatId:sent.chat.id,messageId:sent.message_id,kind:'admin_due_review'});}catch{}
    try{const sent=await bot.telegram.callApi('sendRichMessage',{chat_id:Number(r.resellerId),rich_message:{html:dueResellerStatusHtml(r)}});domain.trackTelegramMessage(r,{chatId:sent.chat.id,messageId:sent.message_id,kind:'reseller_due_status'});}catch{}
    await persist();
  }
  async function updateDueRequestMessages(r){
    return syncDueMessages({request:r,telegram:bot.telegram,save:persist,renderReseller:dueResellerStatusHtml,
      render:async(_owner,ref)=>({rich:true,rich_message:{html:ref.kind==='reseller_due_status'?dueResellerStatusHtml(r):dueReviewHtml(r)}}),
      sendFallback:async(ref,rendered)=>bot.telegram.callApi('sendRichMessage',{chat_id:Number(ref.chatId),rich_message:rendered.rich_message})
    });
  }
  async function addReseller(ctx,id,name,username='') {
    const c=data.customers?.[id];if(!c)return ctx.reply('User must start the bot before being registered.');
    if(membership.registered(data.resellers[id])){flows.delete(ctx.from.id);return ctx.reply('This user is already registered as a reseller.');}
    const old=data.resellers[id];const r=data.resellers[id]={id,name:name||c.name||id,username:username||c.username||'',tier:'Rate 1',active:true,creditAuthorized:false,createdAt:new Date().toISOString(),createdBy:String(ctx.from.id),specialPrices:{},lastSeen:c.lastSeen||c.joinedAt||null};
    if(old?.removedAt)r.previousMemberships=[...(old.previousMemberships||[]),{createdAt:old.createdAt,removedAt:old.removedAt,removedBy:old.removedBy}];try{await saveData({strict:true});}catch(e){if(old)data.resellers[id]=old;else delete data.resellers[id];return ctx.reply('Registration could not be saved.');}flows.delete(ctx.from.id);const sent=await sendResellerGreeting(ctx,id,r,'JOINED');return ctx.reply('✅ <b>RESELLER REGISTERED</b>\nName: <b>'+safe(r.name)+'</b>\nReseller ID: <code>R-'+safe(id)+'</code>\nCredit: OFF · set special rates before enabling credit.\nNotification: '+(sent?'Sent successfully':'Could not deliver. User must open the bot and press /start first.'),{parse_mode:'HTML',reply_markup:{inline_keyboard:[[styledCallback('💰 SET SPECIAL RATES','rs:rate:'+id+':0','primary')],[styledCallback('Reseller List / Status','rs:list','primary')]]}});
  }

  function startedCustomerRows() {
    const byId = new Map(Object.entries(data.customers || {}).filter(([id])=>/^\d{5,20}$/.test(id)&&!membership.registered(data.resellers?.[id])).map(([id,c])=>[id,{id,name:c.name||id,username:c.username||'',orders:0,total:0,lastPurchase:null,joinedAt:c.startedAt||c.joinedAt||c.createdAt||null,lastSeen:c.lastSeen||null}]));
    for (const o of data.orders || []) {
      if (o.isTest || o.resellerId || ['Rejected','Cancelled'].includes(o.status)) continue;
      if (!['Verified','Paid','Completed'].includes(String(o.paymentStatus||'')) && o.status !== 'Completed') continue;
      const id = String(o.customerId || o.userId || '');
      if (!/^\d{5,20}$/.test(id) || membership.registered(data.resellers?.[id])) continue;
      if (!byId.has(id)) continue;
      const customer = data.customers?.[id] || {};
      const row = byId.get(id) || { id, name: o.customerName || customer.name || id, username: customer.username || '', orders: 0, lastPurchase: null, total: 0 };
      row.orders += 1;
      row.total += Number(o.price || 0);
      const at = o.createdAt || o.date || null;
      if (at && (!row.lastPurchase || new Date(at) > new Date(row.lastPurchase))) row.lastPurchase = at;
      if (!customer.name && o.customerName) row.name = o.customerName;
      byId.set(id, row);
    }
    const recency=c=>Math.max(...[c.lastSeen,c.joinedAt,c.lastPurchase].map(x=>Date.parse(x)||0));
    return [...byId.values()].sort((a,b)=>recency(b)-recency(a)||String(a.id).localeCompare(String(b.id)));
  }
  function managementHtml(){
    return '<h2>🤝 RESELLER MANAGEMENT</h2><tg-button-row><tg-button type="callback_data" style="success" data="rs:add">ADD RESELLER</tg-button><tg-button type="callback_data" style="primary" data="rs:list">DIRECTORY</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="rs:assign">RATE TIER</tg-button><tg-button type="callback_data" style="primary" data="rs:special">SPECIAL RATE</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="rf:list:0">PURCHASE &amp; DUE</tg-button></tg-button-row><p><tg-button type="callback_data" style="link" data="rs:adduid">Add by UID ›</tg-button></p><tg-button-row><tg-button type="callback_data" style="success" data="rs:waadd">ADD WHATSAPP USER</tg-button></tg-button-row>';
  }
  function addCandidatesHtml(page=0){
    const all=startedCustomerRows(),size=5,pages=Math.max(1,Math.ceil(all.length/size));
    page=Math.max(0,Math.min(page,pages-1));
    const rows=all.slice(page*size,(page+1)*size).reverse();
    let html='<a name="candidates-top"></a><h2>ADD RESELLER</h2><p><small>'+all.length+' eligible · Page '+(page+1)+' / '+pages+' · Recent activity ↓</small></p>';
    if(rows.length>=4)html+='<p><a href="#candidates-bottom">↓ Latest on this page</a></p>';
    for(const c of rows){
      const name=safe(shortLabel(c.name,40)),user=c.username?safe('@'+c.username):'No username';
      html+='<table compact><tr><td><b>'+name+'</b><br/>'+user+' · <code>'+safe(c.id)+'</code></td><td align="right"><tg-button type="callback_data" style="success" data="rs:adduser:'+safe(c.id)+'">+ ADD</tg-button></td></tr><tr><td colspan="2"><small>Orders '+c.orders+' · '+money(c.total)+'<br/>Last seen: '+safe(c.lastSeen?formatDhaka(c.lastSeen):'Not recorded')+'</small></td></tr></table><details><summary>More details</summary><p>Joined: '+safe(c.joinedAt?formatDhaka(c.joinedAt):'Not recorded')+'<br/>Last purchase: '+safe(c.lastPurchase?formatDhaka(c.lastPurchase):'No purchases')+'</p></details>';
    }
    if(!rows.length)html+='<p>No eligible users found.</p>';
    const nav=[];
    if(page>0)nav.push('<td><tg-button type="callback_data" style="link" data="rs:userpage:'+(page-1)+'">← Newer</tg-button></td>');
    if(page+1<pages)nav.push('<td align="right"><tg-button type="callback_data" style="link" data="rs:userpage:'+(page+1)+'">Older →</tg-button></td>');
    if(nav.length)html+='<table compact><tr>'+nav.join('')+'</tr></table>';
    return html+'<a name="candidates-bottom"></a><table compact><tr><td><tg-button type="callback_data" style="link" data="rs:manage">← Back</tg-button></td><td align="center"><tg-button type="callback_data" style="link" data="rs:userpage:0">↻ Refresh</tg-button></td>'+(rows.length>=4?'<td align="right"><a href="#candidates-top">↑ Top</a></td>':'')+'</tr></table>';
  }
  function resellerRows(mode='recent') {return resellerAdmin.directoryRows(data,mode);}
  function resellerDirectoryHtml(page=0,mode='recent') {
    const all=resellerRows(mode),size=5,times=resellerAdmin.purchaseTimes(data);page=Math.max(0,Math.min(page,Math.max(0,Math.ceil(all.length/size)-1)));const slice=all.slice(page*size,(page+1)*size);
    let html=`<h2>EH GAMESHOP · RESELLER DIRECTORY</h2><p><b>${all.length}</b> resellers · Page ${page+1} / ${Math.max(1,Math.ceil(all.length/size))}</p><tg-button-row>${[['recent','RECENT'],['newest','NEWEST'],['purchase','LAST PURCHASE']].map(([key,label])=>`<tg-button type="callback_data" style="${mode===key?'success':'link'}" data="rs:sort:${key}">${label}</tg-button>`).join('')}</tg-button-row><table bordered compact><tr><th>SL</th><th>RESELLER NAME</th><th>ACTIONS</th></tr>`;
    for(const [rowIndex,[id,r]] of slice.entries()){
      const c=data.customers?.[id]||{},active=Boolean(r.active),credit=Boolean(r.creditAuthorized),serial=page*size+rowIndex+1;
      const name=safe(shortLabel(r.name||c.name||id,26))+(r.channel==="whatsapp_only"?" · WA":"");
      html+=`<tr><td>${serial}</td><td><tg-button type="callback_data" style="link" data="rs:detail:${safe(id)}">${name}</tg-button><br/>${times.get(id)?`ʟᴀꜱᴛ ʙᴜʏ: ${safe(formatDhakaDateTime(times.get(id),{year:false}))}`:`ɴᴏ ᴘᴜʀᴄʜᴀꜱᴇꜱ${r.createdAt?` · ${safe(formatDhakaDateTime(r.createdAt,{year:false}))}`:``}`}</td><td><tg-button type="callback_data" style="${active?'success':'danger'}" data="rs:toggle:${safe(id)}">${active?'ACTIVE':'INACTIVE'}</tg-button>&nbsp;&nbsp;<tg-button type="callback_data" style="${credit?'success':'danger'}" data="rs:credit:${safe(id)}">${credit?'CREDIT ON':'CREDIT OFF'}</tg-button></td></tr>`;
    }
    if(!slice.length)html+=`<tr><td colspan="3">No resellers registered yet.</td></tr>`;
    html+='</table>';
    const nav=[];if(page>0)nav.push(`<tg-button type="callback_data" style="primary" data="rs:listpage:${page-1}">PREVIOUS</tg-button>`);if((page+1)*size<all.length)nav.push(`<tg-button type="callback_data" style="primary" data="rs:listpage:${page+1}">NEXT</tg-button>`);
    if(nav.length)html+=`<tg-button-row>${nav.join('')}</tg-button-row>`;
    return html+`<table compact><tr><td><tg-button type="callback_data" style="link" data="rs:manage">← Back</tg-button></td><td align="right"><tg-button type="callback_data" style="link" data="rs:listpage:${page}">↻ Refresh</tg-button></td></tr></table>`;
  }
  function telegramResellerLink(id,r,label){return /^\d{5,20}$/.test(String(id))&&r?.channel!=='whatsapp_only'?'<a href="tg://user?id='+safe(id)+'">'+safe(label)+'</a>':safe(label);}
  // Keep a stable sequence per admin/date while refreshing balances from live data.
  const financeContexts=new Map();
  function financeContext(ctx,rid){const c=financeContexts.get(String(ctx.from.id));return c&&c.rid===String(rid)?c:null;}
  function financeBack(ctx,rid){const c=financeContext(ctx,rid);return c?'rf:list:'+c.page+':'+c.day:'rs:detail:'+rid;}
  function financeReturnButtons(ctx,rid){const c=financeContext(ctx,rid);return c?[[styledCallback('‹ Purchase & Due','rf:list:'+c.page+':'+c.day,'primary'),styledCallback('Next reseller ›','rf:next:'+rid,'primary')]]:[];}
  function resellerDetailHtml(id,page=0,back=null){
    const r=data.resellers?.[String(id)];if(!r)return '<h2>RESELLER NOT FOUND</h2>';if(r.removedAt)return '<h2>FORMER RESELLER</h2><p>'+telegramResellerLink(id,r,r.name||id)+'</p><p>Access: REVOKED · Credit: OFF</p><p>'+ (domain.dueForReseller(data,id)<0?'Advance balance: ':'Outstanding due: ')+money(Math.abs(domain.dueForReseller(data,id)))+'</p><tg-button-row><tg-button type="callback_data" style="primary" data="dm:open:'+safe(id)+'">BALANCE MANAGEMENT</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="al:view:'+safe(id)+':all:0">ACCOUNT STATEMENT</tg-button></tg-button-row><p><tg-button type="callback_data" style="link" data="'+safe(back||'rf:list:0')+'">‹ Purchase &amp; Due</tg-button></p>';
    const c=data.customers?.[String(id)]||{},active=Boolean(r.active),credit=Boolean(r.creditAuthorized),due=domain.dueForReseller(data,id);
    const date=v=>v?formatDhaka(v):'Not available';
    const summary=finance.financialSummary(data,id);
    return `<table compact><tr><td align="center"><b>WELCOME</b></td></tr><tr><td align="center"><b>TO</b></td></tr></table><aside><b>✨ RESELLER NETWORK ✨</b></aside><table bordered compact><caption>RESELLER INFORMATION</caption><tr><th>NAME</th><td><b>${telegramResellerLink(id,r,r.name||c.name||id)}</b></td></tr><tr><th>CHANNEL</th><td>${r.channel==="whatsapp_only"?"WHATSAPP ONLY":"TELEGRAM"}</td></tr><tr><th>USERNAME</th><td>${r.username||c.username?telegramResellerLink(id,r,'@'+(r.username||c.username)):'Not set'}</td></tr><tr><th>RESELLER ID</th><td><code>R-${safe(id)}</code></td></tr><tr><th>ACCOUNT STATUS</th><td><tg-button type="disabled" style="${active?'success':'danger'}">${active?'ACTIVE':'INACTIVE'}</tg-button></td></tr><tr><th>CREDIT STATUS</th><td><tg-button type="disabled" style="${credit?'success':'danger'}">${credit?'CREDIT ON':'CREDIT OFF'}</tg-button></td></tr><tr><th>TIER</th><td>${safe(r.tier||'Rate 1')}</td></tr><tr><th>${due<0?'ADVANCE BALANCE':'OUTSTANDING DUE'}</th><td><b>${money(Math.abs(due))}</b></td></tr><tr><th>TODAY'S PURCHASE</th><td>${money(summary.daily.sales)}</td></tr><tr><th>MONTHLY PURCHASE</th><td>${money(summary.monthly.sales)}</td></tr><tr><th>JOINED</th><td>${safe(date(r.createdAt))}</td></tr><tr><th>LAST SEEN</th><td>${safe(date(c.lastSeen||r.lastSeen||c.joinedAt))}</td></tr></table><h3>RESELLER PRIORITY PRIVILEGES</h3><blockquote><b>⚡ Priority Order Processing</b></blockquote><blockquote><b>⏱ 30-Minute Delivery Guarantee</b></blockquote><blockquote><b>🏷 Special Reseller Pricing</b></blockquote><blockquote><b>💳 Credit Purchase Facility</b></blockquote><blockquote><b>📊 Personal Order History &amp; Reports</b></blockquote>${whatsappLinkPilot&&r.channel!=="whatsapp_only"?`<tg-button-row><tg-button type="callback_data" style="primary" data="walink:open:${safe(id)}">🔗 WHATSAPP ACCOUNT</tg-button></tg-button-row>`:""}<tg-button-row><tg-button type="callback_data" style="primary" data="rs:rate:${safe(id)}:0">💰 SPECIAL PRODUCT RATE</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="al:view:${safe(id)}:all:0">💳 ACCOUNT STATEMENT</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="ra:open:${safe(id)}">💵 PRICE ADJUSTMENT</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="dm:open:${safe(id)}">DUE MANAGEMENT</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="rf:remind:${safe(id)}">SEND DUE REMINDER</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="danger" data="rm:open:${safe(id)}">REMOVE RESELLER</tg-button></tg-button-row>${back?`<p><tg-button type="callback_data" style="link" data="${safe(back)}">‹ Purchase &amp; Due</tg-button></p>`:`<p><tg-button type="callback_data" style="link" data="rs:listpage:${page}">← BACK TO DIRECTORY</tg-button></p>`}`;
  }
  async function sendRichDirectory(ctx,html,fallbackText) {
    try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});}
    catch(error){console.error('Reseller Rich Message send failed:',error.message);return ctx.reply(fallbackText||'Rich directory is not available in this Telegram client.');}
  }
  async function editRichDirectory(ctx,html,fallbackText) {
    try{return await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html}});}
    catch(error){console.error('Reseller Rich Message edit failed:',error.message);return ctx.reply(fallbackText||'Could not update the reseller directory message.');}
  }

  // Use the exact product-name keys shared by checkout and the existing Mini App pricing.
  function rateProducts(){
    const grouped=new Map();
    for(const p of (getCatalog()||[]).filter(p=>!topup.isTopup(p.name))){if(p.active===false||!String(p.name||'').trim())continue;
      const key=String(p.name);const entry=grouped.get(key)||{name:key,label:p.displayName||key,price:Number(p.price||0),packages:[]};
      const label=String(p.package||p.duration||'Standard');if(!entry.packages.includes(label))entry.packages.push(label);grouped.set(key,entry);
    }
    return [...grouped.values()];
  }
  async function rateResellerList(ctx,page=0){
    const rows=resellerRows(),size=6;page=Math.max(0,Math.min(page,Math.max(0,Math.ceil(rows.length/size)-1)));
    const keyboard=rows.slice(page*size,(page+1)*size).map(([id,r])=>[styledCallback(shortLabel(r.name||id,38)+' · '+(r.creditAuthorized?'Credit ON':'Credit OFF'),'rs:rate:'+id+':0','primary')]);
    const nav=[];if(page>0)nav.push(styledCallback('‹ Previous','rs:rateusers:'+String(page-1),'primary'));if((page+1)*size<rows.length)nav.push(styledCallback('Next ›','rs:rateusers:'+String(page+1),'primary'));if(nav.length)keyboard.push(nav);
    keyboard.push([styledCallback('← Management','rs:manage','primary')]);
    return ctx.reply('💰 <b>SPECIAL PRODUCT RATE</b>\nSelect a reseller · '+(page+1)+'/'+Math.max(1,Math.ceil(rows.length/size)),{parse_mode:'HTML',reply_markup:{inline_keyboard:keyboard}});
  }
  async function rateScreen(ctx,id,page=0){
    const r=data.resellers?.[id];if(!membership.registered(r))return ctx.reply('Reseller not found.');
    const products=rateProducts(),size=6;page=Math.max(0,Math.min(page,Math.max(0,Math.ceil(products.length/size)-1)));
    // Session token ties index-based product buttons to the exact catalogue snapshot.
    const token=require('node:crypto').randomBytes(5).toString('hex');
    const f={mode:'specialRate',step:'select',id,page,products,token};flows.set(ctx.from.id,f);
    const keyboard=products.slice(page*size,(page+1)*size).map((p,i)=>[styledCallback(shortLabel((p.label||p.name)+' · '+p.packages.join('/'),44)+' · '+money(tierPrice(r,p.name,p.price))+(Object.hasOwn(r.specialPrices||{},p.name)?' ★':''),'rs:ratepick:'+token+':'+(page*size+i),'primary')]);
    const nav=[];if(page>0)nav.push(styledCallback('‹ Previous','rs:rate:'+id+':'+(page-1),'primary'));if((page+1)*size<products.length)nav.push(styledCallback('Next ›','rs:rate:'+id+':'+(page+1),'primary'));if(nav.length)keyboard.push(nav);
    keyboard.push([styledCallback('← Reseller list','rs:rateusers:0','primary')]);
    const msg='💰 <b>SPECIAL PRODUCT RATE</b>\n\n👤 <b>'+safe(r.name||id)+'</b>\n<code>R-'+safe(id)+'</code> · '+safe(r.tier||'Rate 1')+'\nCredit: '+(r.creditAuthorized?'ON':'OFF · set rates before enabling')+'\n\nChoose product / package. ★ = special rate.\nSame-name packages share the existing product rate.\nPage '+(page+1)+'/'+Math.max(1,Math.ceil(products.length/size));
    return ctx.reply(msg,{parse_mode:'HTML',reply_markup:{inline_keyboard:keyboard}});
  }
  bot.action(/^rs:rateusers:(\d+)$/,async ctx=>{await ctx.answerCbQuery();if(!await adminOnly(ctx)||ctx.chat?.type!=='private')return;return rateResellerList(ctx,Number(ctx.match[1]));});
  bot.action(/^rs:rate:(\d+|WA-[a-f0-9]{12}):(\d+)$/,async ctx=>{await ctx.answerCbQuery();if(!await adminOnly(ctx)||ctx.chat?.type!=='private')return;return rateScreen(ctx,ctx.match[1],Number(ctx.match[2]));});
  bot.action(/^rs:ratepick:([a-f0-9]{10}):(\d+)$/,async ctx=>{
    await ctx.answerCbQuery();if(!await adminOnly(ctx)||ctx.chat?.type!=='private')return;
    const f=flows.get(ctx.from.id),p=f?.products?.[Number(ctx.match[2])],r=data.resellers?.[f?.id];
    if(f?.mode!=='specialRate'||f.token!==ctx.match[1]||!p||!membership.registered(r))return ctx.reply('Rate selection expired. Reopen Special Product Rate.');
    f.step='price';f.product=p.name;
    return ctx.reply('💰 <b>SET SPECIAL RATE</b>\n'+safe(r.name||f.id)+' · <b>'+safe(p.label||p.name)+'</b>\nPackage: '+safe(p.packages.join(' / '))+'\nCurrent: <b>'+money(tierPrice(r,p.name,p.price))+'</b>\n\nSend the new price (e.g. 50), or send RESET to remove the override.',{parse_mode:'HTML',reply_markup:{inline_keyboard:[[styledCallback('← Back to products','rs:rate:'+f.id+':'+f.page,'primary')]]}});
  });


  // Admin-only order price reduction. Every confirmation is tied to a one-time session.
  const adjustmentKeyboard=rows=>({parse_mode:'HTML',reply_markup:{inline_keyboard:rows}});
  const adjToken=()=>require('node:crypto').randomBytes(6).toString('hex');
  async function adjustmentList(ctx,rid,page=0){
    const r=data.resellers?.[rid];if(!r)return ctx.reply('Reseller not found.');
    const orders=resellerAdmin.eligibleOrders(data,rid),size=6,token=adjToken();
    page=Math.max(0,Math.min(page,Math.max(0,Math.ceil(orders.length/size)-1)));
    const f={mode:'priceAdjustment',step:'order',rid,token,orders:orders.slice(page*size,(page+1)*size).map(o=>String(o.id))};flows.set(ctx.from.id,f);
    const kb=orders.slice(page*size,(page+1)*size).map((o,n)=>[styledCallback(shortLabel((o.product||'Order')+' · '+money(o.price),34)+' · '+shortLabel(o.id,22),'ra:pick:'+token+':'+n,'primary')]);
    const nav=[];if(page>0)nav.push(styledCallback('‹ Previous','ra:page:'+token+':'+(page-1),'primary'));if((page+1)*size<orders.length)nav.push(styledCallback('Next ›','ra:page:'+token+':'+(page+1),'primary'));if(nav.length)kb.push(nav);
    kb.push([styledCallback('← Reseller details','rs:detail:'+rid,'primary')]);
    return ctx.reply('💵 <b>PRICE ADJUSTMENT</b>\n\n<b>'+safe(r.name||rid)+'</b>\nSelect a recent credit order to reduce its price.\nPaid / closed orders require manual review.\n'+(orders.length?'Page '+(page+1)+' / '+Math.max(1,Math.ceil(orders.length/size)):'No eligible orders.'),adjustmentKeyboard(kb));
  }
  const adjustmentAdmin=async ctx=>ctx.chat?.type==='private'&&await adminOnly(ctx);
  const dueAdmin=require('./lib/admin-due-management');
  const dueMenu=(ctx,rid)=>{
    const r=data.resellers?.[rid],balance=domain.dueForReseller(data,rid),advance=balance<0;
    let detail='',modes;
    if(advance){
      const b=dueAdmin.advanceBreakdown(data,rid);
      detail='\nPending order charges: '+money(b.pending/100)+'\nProtected advance: '+money(b.protected/100)+'\nCorrectable advance: '+money(b.correctable/100)+'\nCorrect only a confirmed incorrect balance. This is not a refund.';
      modes=b.correctable?[[styledCallback('REDUCE ADVANCE','dm:mode:advance_reduce:'+rid,'primary'),styledCallback('CLEAR CORRECTABLE ADVANCE','dm:mode:advance_clear:'+rid,'danger')]]:[];
      if(b.protected)detail+='\nPending orders-এর জন্য রাখা টাকা পরিবর্তন করা যাবে না। Order Search থেকে Deliver বা Cancel করুন।';
    }else modes=[['set','minus'].map((m,i)=>styledCallback(['SET CUSTOM DUE','REDUCE DUE'][i],'dm:mode:'+m+':'+rid,'primary')),['plus','clear'].map((m,i)=>styledCallback(['ADD DUE','CLEAR FULL DUE'][i],'dm:mode:'+m+':'+rid,'primary'))];
    return ctx.reply('𝗕ᴀʟᴀɴᴄᴇ 𝗠ᴀɴᴀɢᴇᴍᴇɴᴛ\n\n'+safe(r?.name||rid)+(r?.removedAt?'\nFormer reseller · access remains revoked':'')+'\n'+(advance?'Advance balance: ':'Current outstanding: ')+money(Math.abs(balance))+detail,adjustmentKeyboard([...modes,[styledCallback('‹ Reseller details','rs:detail:'+rid,'primary')],...financeReturnButtons(ctx,rid)]));
  };
  bot.action(/^dm:open:(\d+|WA-[a-f0-9]{12})$/,async ctx=>{await ctx.answerCbQuery();if(!await adjustmentAdmin(ctx)||!data.resellers?.[ctx.match[1]])return;flows.delete(ctx.from.id);return dueMenu(ctx,ctx.match[1]);});
  const dueReasons=(ctx,f)=>{f.step='reason';return ctx.reply('Select adjustment reason',adjustmentKeyboard(dueAdmin.reasons.map((r,i)=>[styledCallback(r,'dm:reason:'+f.token+':'+i,'primary')]).concat([[styledCallback('Cancel','dm:open:'+f.rid,'danger')]])));};
  const duePreview=(ctx,f)=>{try{f.quote=dueAdmin.quote(data,f.rid,f.operation,f.amount,f.reason,f.tx);f.step='confirm';const q=f.quote;if(q.mode.startsWith('advance_'))return ctx.reply('CONFIRM ADVANCE CORRECTION\nPrevious advance: '+money(-q.before)+'\nReduce by: '+money(q.delta)+'\nNew advance: '+money(-q.after)+'\nProtected for pending orders: '+money(q.protectedAdvance||0)+'\nReason: Balance correction (not a refund)',adjustmentKeyboard([[styledCallback('CONFIRM CORRECTION','dm:confirm:'+f.token,'success')],[styledCallback('Cancel','dm:open:'+f.rid,'danger')]]));return ctx.reply('𝗖ᴏɴꜰɪʀᴍ ᴀᴅᴊᴜꜱᴛᴍᴇɴᴛ\n\nPrevious due: '+money(q.before)+'\nAdjustment: '+(q.delta<0?'−':'+')+money(Math.abs(q.delta))+'\nNew outstanding: '+money(q.after)+'\nReason: '+q.reason+(q.tx?'\nTransaction: '+q.tx:''),adjustmentKeyboard([[styledCallback('CONFIRM ADJUSTMENT','dm:confirm:'+f.token,'success')],[styledCallback('Cancel','dm:open:'+f.rid,'danger')]]));}catch(e){return ctx.reply(e.message);}};
  bot.action(/^dm:mode:(set|minus|plus|clear|advance_reduce|advance_clear):(\d+|WA-[a-f0-9]{12})$/,async ctx=>{await ctx.answerCbQuery();if(!await adjustmentAdmin(ctx)||!data.resellers?.[ctx.match[2]])return;const f={mode:'dueManagement',operation:ctx.match[1],rid:ctx.match[2],token:adjToken(),step:'amount',amount:0};flows.set(ctx.from.id,f);if(f.operation==='clear')return dueReasons(ctx,f);if(f.operation==='advance_clear'){f.reason='Balance correction';return duePreview(ctx,f);}return ctx.reply('Enter amount (৳).');});
  bot.action(/^dm:reason:([a-f0-9]{12}):(\d+)$/,async ctx=>{await ctx.answerCbQuery();if(!await adjustmentAdmin(ctx))return;const f=flows.get(ctx.from.id);if(f?.mode!=='dueManagement'||f.token!==ctx.match[1]||f.step!=='reason'||!dueAdmin.reasons[Number(ctx.match[2])])return ctx.reply('Selection expired.');f.reason=dueAdmin.reasons[Number(ctx.match[2])];if(f.reason===dueAdmin.reasons[0]){f.step='tx';return ctx.reply('Enter the payment Transaction ID, or type SKIP if unknown. Unknown IDs cannot be automatically protected against later duplicate submission.');}return duePreview(ctx,f);});
  bot.action(/^dm:confirm:([a-f0-9]{12})$/,async ctx=>{await ctx.answerCbQuery();if(!await adjustmentAdmin(ctx))return;const f=flows.get(ctx.from.id);if(f?.mode!=='dueManagement'||f.token!==ctx.match[1]||f.step!=='confirm')return ctx.reply('Confirmation expired.');if(adjustmentLocks.has(f.rid))return ctx.reply('Adjustment in progress.');flows.delete(ctx.from.id);adjustmentLocks.add(f.rid);let entry;try{entry=dueAdmin.apply(data,f.quote,ctx.from.id);await saveData({strict:true});}catch(e){return ctx.reply('Adjustment not confirmed: '+e.message+(entry?' — persistence uncertain; check statement before retrying.':''));}finally{adjustmentLocks.delete(f.rid);}if(f.quote.mode.startsWith('advance_')){let sent=false;try{if(/^\d+$/.test(f.rid)){await bot.telegram.sendMessage(f.rid,'ADVANCE BALANCE CORRECTED\nPrevious advance: '+money(-f.quote.before)+'\nNew advance: '+money(-f.quote.after)+'\nReason: Balance correction (not a refund)');sent=true;}}catch{}return ctx.reply('✅ ADVANCE CORRECTED\nNew advance: '+money(-f.quote.after)+'\nReference: '+entry.id+'\nNotification: '+(sent?'Sent':'Not sent'),adjustmentKeyboard([...financeReturnButtons(ctx,f.rid),[styledCallback('‹ Reseller details','rs:detail:'+f.rid,'primary')]]));}let sent=false;try{if(/^\d+$/.test(f.rid)){await bot.telegram.sendMessage(f.rid,'DUE ADJUSTED\nReason: '+f.quote.reason+'\nPrevious due: '+money(f.quote.before)+'\nNew due: '+money(f.quote.after));sent=true;}}catch{}return ctx.reply('✅ DUE ADJUSTED\nNew due: '+money(f.quote.after)+'\nReference: '+entry.id+'\nReseller notification: '+(sent?'Sent':'Not sent'),adjustmentKeyboard([...financeReturnButtons(ctx,f.rid),[styledCallback('‹ Reseller details','rs:detail:'+f.rid,'primary')]]));});

  bot.action(/^ra:open:(\d+|WA-[a-f0-9]{12})$/,async ctx=>{await ctx.answerCbQuery();if(!await adjustmentAdmin(ctx))return;return adjustmentList(ctx,ctx.match[1]);});
  bot.action(/^ra:(pick|group|page):([a-f0-9]{12}):(\d+)$/,async ctx=>{
    await ctx.answerCbQuery();if(!await adjustmentAdmin(ctx))return;
    const f=flows.get(ctx.from.id),[,kind,token,n]=ctx.match;if(f?.mode!=='priceAdjustment'||f.token!==token)return ctx.reply('Selection expired. Reopen Price Adjustment.');
    if(kind==='page')return adjustmentList(ctx,f.rid,Number(n));
    if(kind==='pick'&&f.step==='order'){
      const order=resellerAdmin.eligibleOrders(data,f.rid).find(o=>String(o.id)===f.orders[Number(n)]);
      if(!order)return ctx.reply('Order no longer eligible. Reopen Price Adjustment.');
      f.order=String(order.id);f.groups=resellerAdmin.groupsFor(order);f.step='group';
      return ctx.reply('🧾 <b>SELECT PRODUCT</b>\nOrder: <code>'+safe(f.order)+'</code>\nTotal: '+money(order.price),adjustmentKeyboard(f.groups.map((g,i)=>[styledCallback(shortLabel(g.product+' · '+g.packageName,34)+' ×'+g.ids.length+' · '+money(g.unit),'ra:group:'+token+':'+i,'primary')]).concat([[styledCallback('← Back to orders','ra:open:'+f.rid,'primary')]])));
    }
    if(kind==='group'&&f.step==='group'&&f.groups[Number(n)]){
      f.group=f.groups[Number(n)];f.step='price';
      return ctx.reply('💵 <b>NEW UNIT PRICE</b>\n'+safe(f.group.product)+' · '+safe(f.group.packageName)+'\nQuantity: '+f.group.ids.length+'\nCurrent: <b>'+money(f.group.unit)+'</b>\n\nSend the lower unit price, e.g. 50.',adjustmentKeyboard([[styledCallback('Cancel','ra:open:'+f.rid,'danger')]]));
    }
    return ctx.reply('Selection expired. Reopen Price Adjustment.');
  });
  bot.action(/^ra:confirm:([a-f0-9]{12})$/,async ctx=>{
    await ctx.answerCbQuery();if(!await adjustmentAdmin(ctx))return;
    const f=flows.get(ctx.from.id);if(f?.mode!=='priceAdjustment'||f.step!=='confirm'||f.token!==ctx.match[1]||!f.quote)return ctx.reply('Confirmation expired. Reopen Price Adjustment.');
    if(adjustmentLocks.has(f.rid))return ctx.reply('An adjustment is being saved. Try again.');
    flows.delete(ctx.from.id);adjustmentLocks.add(f.rid);let result;
    try{result=resellerAdmin.applyAdjustment(data,f.quote,ctx.from.id);await saveData({strict:true});}
    catch(e){result?.rollback();return ctx.reply('❌ '+safe(e.message),{parse_mode:'HTML'});}
    finally{adjustmentLocks.delete(f.rid);}
    const q=f.quote;
    let sent=true;try{await bot.telegram.sendMessage(Number(q.rid),'💵 <b>ORDER PRICE ADJUSTED</b>\nOrder: <code>'+safe(q.id)+'</code>\n'+safe(q.group.product)+' ×'+q.group.ids.length+'\n'+money(q.oldTotal)+' → <b>'+money(q.newTotal)+'</b>\nDue reduced by '+money(q.reduction)+'\nOutstanding due: <b>'+money(domain.dueForReseller(data,q.rid))+'</b>',{parse_mode:'HTML'});}catch{sent=false;}
    return ctx.reply('✅ <b>PRICE ADJUSTED</b>\nOrder: <code>'+safe(q.id)+'</code>\n'+money(q.oldTotal)+' → <b>'+money(q.newTotal)+'</b>\nDue reduced by '+money(q.reduction)+'\nOutstanding due: '+money(domain.dueForReseller(data,q.rid))+'\nAudit: <code>'+safe(result.entry.id)+'</code>\nReseller notice: '+(sent?'Sent':'Could not send')+'\nFuture rates unchanged.',adjustmentKeyboard([[styledCallback('Set future special rate','rs:rate:'+q.rid+':0','primary')],[styledCallback('← Reseller details','rs:detail:'+q.rid,'primary')]]));
  });


  const reminderConfirmations=new Map();
  const financeAdmin=async ctx=>ctx.chat?.type==='private'&&await adminOnly(ctx);
  async function financeScreen(ctx,html,kb){
    const options={parse_mode:'HTML',reply_markup:{inline_keyboard:kb}};
    if(ctx.callbackQuery?.message?.message_id){
      try{return await ctx.editMessageText(html,options);}catch(e){if(/message is not modified/i.test(e.message||''))return;}
    }
    return ctx.reply(html,options);
  }
  async function richFinanceScreen(ctx,html,kb,fallbackHtml){
    const message=ctx.callbackQuery?.message;
    const payload={chat_id:ctx.chat.id,rich_message:{html}};
    if(message?.message_id){
      try{return await ctx.telegram.callApi('editMessageText',{...payload,message_id:message.message_id,reply_markup:{inline_keyboard:[]}});}
      catch(e){if(/message is not modified/i.test(e.message||''))return;}
    }
    try{
      const thread=message?.message_thread_id||ctx.message?.message_thread_id;
      return await ctx.telegram.callApi('sendRichMessage',{...payload,...(thread?{message_thread_id:thread}:{})});
    }catch(e){
      console.warn('PURCHASE_DUE_RICH_FALLBACK',e?.response?.error_code||'TRANSPORT');
      return financeScreen(ctx,fallbackHtml,kb);
    }
  }
  function shiftFinanceDay(day,delta){const d=new Date(day+'T12:00:00+06:00');d.setUTCDate(d.getUTCDate()+delta);return dateKey(d);}
  async function showResellerFinance(ctx,page=0,selected=dateKey()){
    const today=dateKey(),day=dateKey(selected);if(!day||day!==selected||day>today)return ctx.reply('Invalid report date.');
    const historical=day!==today,suffix=':'+day,listRoute=p=>'rf:list:'+p+suffix;
    const key=String(ctx.from.id),fresh=finance.financialRows(data,day),old=financeContexts.get(key);
    const ids=old?.day===day?old.ids.filter(id=>fresh.some(r=>String(r.id)===id)):[];
    for(const r of fresh)if(!ids.includes(String(r.id)))ids.push(String(r.id));
    const rows=ids.map(id=>fresh.find(r=>String(r.id)===id)),date=formatDhakaDateTime(day),view=financeView.pageOf(rows,page),kb=[],actionsById=new Map(),profileLinks=new Map();
    financeContexts.set(key,{day,page:view.page,ids,rid:null});
    for(const r of view.list){
      const buttons=[];
      const ref='rf:detail:'+r.id+':'+view.page+suffix;
      profileLinks.set(String(r.id),telegramResellerLink(r.id,data.resellers?.[r.id],shortLabel(r.name,64)));
      buttons.push(styledCallback('Details · '+shortLabel(r.name,18),ref,'primary'));
      buttons.push(styledCallback('Ledger · '+shortLabel(r.name,18),'al:view:'+r.id+':all:0','primary'));
      if(r.daily.orders)buttons.push(styledCallback('Orders · '+shortLabel(r.name,18),'rf:orders:'+r.id+':0:'+view.page+suffix,'primary'));
      if(r.daily.products.length>5)buttons.push(styledCallback('Products · '+shortLabel(r.name,18),'rf:products:'+r.id+':0:'+view.page+suffix,'primary'));
      if(!historical&&finance.reminderRecipients(data,r.id).length)buttons.push(styledCallback('Remind · '+shortLabel(r.name,20),'rf:remind:'+r.id,'primary'));
      if(buttons.length)kb.push(buttons);
      const names=['ᴅᴇᴛᴀɪʟꜱ','⌕ ʟᴇᴅɢᴇʀ','ᴏʀᴅᴇʀꜱ','ᴘʀᴏᴅᴜᴄᴛꜱ','ʀᴇᴍɪɴᴅ'];
      const prefixes=['rf:detail:','al:view:','rf:orders:','rf:products:','rf:remind:'];
      actionsById.set(String(r.id),buttons.map(btn=>({label:names[prefixes.findIndex(prefix=>btn.callback_data.startsWith(prefix))]||btn.text,data:btn.callback_data,style:'link'})));
    }
    const nav=[];if(view.page>0)nav.push(styledCallback('‹ Previous',listRoute(view.page-1),'primary'));
    nav.push(styledCallback('Refresh',listRoute(view.page),'primary'));
    if(view.page+1<view.pages)nav.push(styledCallback('Next ›',listRoute(view.page+1),'primary'));kb.push(nav);
    const dayNav=[styledCallback('‹ Previous Day','rf:list:0:'+shiftFinanceDay(day,-1),'primary')];if(historical)dayNav.push(styledCallback('Today','rf:list:0:'+today,'primary'),styledCallback('Next Day ›','rf:list:0:'+shiftFinanceDay(day,1),'primary'));kb.push(dayNav);
    kb.push([styledCallback('← Management','rs:manage','primary'),...(!historical?[styledCallback('REMIND ALL WITH DUE','rf:remind:all','danger')]:[])]);
    const footer=[
      nav.map(btn=>({label:btn.text==='Refresh'?'↻ ʀᴇꜰʀᴇꜱʜ':btn.text==='‹ Previous'?'‹ ᴘʀᴇᴠ':'ɴᴇxᴛ ›',data:btn.callback_data,style:'link'})),
      dayNav.map(btn=>({label:btn.text,data:btn.callback_data,style:'link'})),
      [{label:'‹ ᴍᴀɴᴀɢᴇᴍᴇɴᴛ',data:'rs:manage',style:'link'},...(!historical?[{label:'ʀᴇᴍɪɴᴅ ᴀʟʟ',data:'rf:remind:all',style:'danger'}]:[])]
    ];
    const rich=financeView.renderRichPage(rows,date,view.page,{actionsById,footer,historical,profileLinks});
    return richFinanceScreen(ctx,rich.html,kb,financeView.renderPage(rows,date,view.page,{historical}).html);
  }
  function ledgerDate(value){try{return value?safe(formatDhaka(value)):'Date unavailable';}catch{return 'Date unavailable';}}
  function ledgerRow(row){
    return '<blockquote><b>'+safe(shortLabel(row.type.replaceAll('_',' '),48))+'</b>\n'+(row.orderId?'Order: <code>'+safe(shortLabel(row.orderId,64))+'</code>\n':'')+ledgerDate(row.at)+'\nDebit: '+money(row.debit)+' · Credit: '+money(row.credit)+'\n<b>Balance: '+money(row.balance)+'</b></blockquote>';
  }
  function statementButtons(rid,filter,page,pages){
    const cb=(f,p)=>'al:view:'+rid+':'+f+':'+p;
    const filters=['all','debit','credit'].map(f=>styledCallback((f===filter?'✓ ':'')+({all:'ALL',debit:'DEBITS',credit:'CREDITS'}[f]),cb(f,0),f===filter?'success':'primary'));
    const nav=[];if(page>0)nav.push(styledCallback('‹ Previous',cb(filter,page-1),'primary'));nav.push(styledCallback('Refresh',cb(filter,page),'primary'));if(page+1<pages)nav.push(styledCallback('Next ›',cb(filter,page+1),'primary'));
    return [filters,nav,[styledCallback('← Reseller details','rs:detail:'+rid,'primary'),styledCallback('Purchase & Due','rf:list:0','primary')]];
  }
  const statementQueries=new Map();
  const statementKey=(ctx,rid)=>String(ctx.from.id)+':'+rid;
  function statementAllowed(ctx,rid){
    return ctx.chat?.type==='private'&&String(ctx.chat.id)===String(ctx.from?.id)&&(isAdmin(ctx)||String(ctx.from.id)===String(rid)&&data.resellers?.[rid]?.active===true);
  }
  async function showLiveStatement(ctx,rid,filter='a',page=0){
    if(!statementAllowed(ctx,rid))return ctx.reply('Account Statement access denied.');
    if(!data.resellers?.[rid]&&!adminLedger.resellerLedger(data,rid).rows.length)return ctx.reply('Reseller not found.');
    const query=statementQueries.get(statementKey(ctx,rid))||'';
    const view=liveStatement.view(data,rid,filter,page,query);
    const admin=isAdmin(ctx),back=admin&&financeContext(ctx,rid)?financeBack(ctx,rid):null,html=liveStatement.render(view,ctx.botInfo?.username||'',{admin}).replace(/data="rs:detail:[^"]+"/g,match=>back?'data="'+back+'"':match);
    const fallback='<b>ACCOUNT STATEMENT</b>\n'+safe(view.name)+'\n'+(view.due<0?'Advance: ':'Current due: ')+money(Math.abs(view.due))+'\n\n'+(view.visible.map(ledgerRow).join('\n\n')||'No matching transactions.')+'\nPage '+(view.page+1)+' / '+view.pages;
    const nav=[...(view.page>0?[styledCallback('‹ Prev','st:v:'+rid+':'+filter+':'+(view.page-1))]:[]),styledCallback('Refresh','st:v:'+rid+':'+filter+':'+view.page),...(view.page+1<view.pages?[styledCallback('Next ›','st:v:'+rid+':'+filter+':'+(view.page+1))]:[])];
    const kb=[['a','p','m'].map((x,i)=>styledCallback(['All','Purchases','Payments'][i],'st:v:'+rid+':'+x+':0')),nav,[styledCallback('Back',admin?financeBack(ctx,rid):'rs:menu')]];
    return richFinanceScreen(ctx,html,kb,fallback);
  }
  async function showLiveStatementDetail(ctx,rid,filter,page,key){
    if(!statementAllowed(ctx,rid))return ctx.reply('Account Statement access denied.');
    const v=liveStatement.view(data,rid,filter,page,statementQueries.get(statementKey(ctx,rid))||'');
    const html=liveStatement.detail(v,key,data);
    if(!html)return ctx.reply('Transaction not found. Refresh the Account Statement.');
    // Credentials are shown only in an authorized private chat and never in a plain-text fallback.
    try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,protect_content:true,rich_message:{html}});}
    catch(e){console.warn('STATEMENT_DETAIL_SEND_FAILED',e?.response?.error_code||'TRANSPORT');return ctx.reply('Transaction details could not be opened. Try again from the statement.');}
  }
  bot.action(/^st:(v|d|noop|search|more|clear):(\d{5,20}|WA-[a-f0-9]{12}):([apm]):(\d{1,6})(?::([a-f0-9]{16}))?$/,async ctx=>{
    const [,action,rid,filter,p,key]=ctx.match;
    if(!statementAllowed(ctx,rid))return ctx.answerCbQuery('Access denied.',{show_alert:true});
    if(action==='noop')return ctx.answerCbQuery('No more pages.');
    await ctx.answerCbQuery();
    if(action==='d')return showLiveStatementDetail(ctx,rid,filter,Number(p),key);
    if(action==='search')return ctx.reply('Search by Order ID, transaction ID or product name:\n/statementsearch R-'+rid+' your search\n\nClear with /statementsearch R-'+rid);
    if(action==='clear'){statementQueries.delete(statementKey(ctx,rid));return showLiveStatement(ctx,rid,filter,0);}
    if(action==='more'){
      const admin=isAdmin(ctx),html='<p><b>ꜱᴛᴀᴛᴇᴍᴇɴᴛ · ᴍᴏʀᴇ</b></p><p><tg-button type="callback_data" style="link" data="st:clear:'+safe(rid)+':'+filter+':0">Clear search</tg-button></p><p><tg-button type="callback_data" style="link" data="'+(admin?(financeContext(ctx,rid)?financeBack(ctx,rid):'rf:list:0'):'rs:sales')+'">'+(admin?'Purchase &amp; Due':'Purchase report')+'</tg-button></p>'+(admin?'':'<p><tg-button type="callback_data" style="success" data="rs:request">Pay / Add advance</tg-button></p>')+'<p><tg-button type="callback_data" style="link" data="st:v:'+safe(rid)+':'+filter+':'+p+'">‹ Statement</tg-button></p>';
      return richFinanceScreen(ctx,html,[[styledCallback('Statement','st:v:'+rid+':'+filter+':'+p)]],'Statement options');
    }
    return showLiveStatement(ctx,rid,filter,Number(p));
  });
  bot.command('statementsearch',async ctx=>{
    const match=String(ctx.message?.text||'').trim().match(/^\/statementsearch(?:@\w+)?\s+R-(\d{5,20}|WA-[a-f0-9]{12})(?:\s+([\s\S]{1,100}))?$/);
    if(!match)return ctx.reply('Usage: /statementsearch R-RESELLER_ID search text');
    const [,rid,q]=match;if(!statementAllowed(ctx,rid))return ctx.reply('Access denied.');
    if(q)statementQueries.set(statementKey(ctx,rid),q.trim());else statementQueries.delete(statementKey(ctx,rid));
    return showLiveStatement(ctx,rid,'a',0);
  });
  async function showAdminLedger(ctx,rid,filter='all',page=0){
    statementQueries.delete(statementKey(ctx,rid));
    return showLiveStatement(ctx,rid,filter==='debit'?'p':filter==='credit'?'m':'a',page);
  }
  bot.action(/^al:view:(\d+|WA-[a-f0-9]{12}):(all|debit|credit):(\d+)$/,async ctx=>{
    await ctx.answerCbQuery();if(!await financeAdmin(ctx))return;
    const rid=ctx.match[1],c=financeContexts.get(String(ctx.from.id));if(c&&c.ids.slice(c.page*3,c.page*3+3).includes(rid))c.rid=rid;return showAdminLedger(ctx,rid,ctx.match[2],Number(ctx.match[3]));
  });
  bot.command('ledger',async ctx=>{
    if(!await financeAdmin(ctx))return;
    const [key,extra]=String(ctx.message?.text||'').trim().split(/\s+/).slice(1);
    if(!key||extra)return ctx.reply('Usage: /ledger ORDER_ID or /ledger R-RESELLER_ID');
    if(/^R-\d+$/i.test(key))return showAdminLedger(ctx,key.slice(2));
    const v=adminLedger.orderLedger(data,key);
    if(!v)return ctx.reply('No unique real reseller order or linked ledger found. Verify the Order ID.');
    const rows=v.rows.slice(-8);
    const reversal=v.cancellationCredit>0?'Recorded cancellation/refund credit: '+money(v.cancellationCredit):'No ORDER_CANCELLATION or SALE_REFUND credit recorded.';
    const html='<b>🔎 ORDER LEDGER</b>\n<code>'+safe(v.id)+'</code> · '+safe(shortLabel(v.product,48))+'\nReseller: <code>R-'+safe(v.rid)+'</code>\nOrder status: '+safe(v.status)+(v.invitationStatuses.length?'\nInvitation history: '+safe(v.invitationStatuses.map(s=>s.replaceAll('_',' ')).join(' · ')):'')+'\n\n<blockquote>Original debit total: <b>'+money(v.debit)+'</b>\nLinked credit total: <b>'+money(v.credit)+'</b>\nNet order charge: <b>'+money(v.net)+'</b>\n'+reversal+'\nCurrent reseller due: <b>'+money(v.due)+'</b></blockquote>\n'+(rows.map(ledgerRow).join('\n\n')||'No linked ledger entries found.')+(v.rows.length>rows.length?'\nShowing latest '+rows.length+' of '+v.rows.length+' entries. Totals include all.':'')+'\n\nRead-only · Account-wide payments may not link to this order.';
    const kb=/^\d+$/.test(v.rid)?[[styledCallback('ACCOUNT STATEMENT','al:view:'+v.rid+':all:0','primary')]]:[];
    return financeScreen(ctx,html,kb);
  });
  bot.action(/^rf:orders:(\d+|WA-[a-f0-9]{12}):(\d+):(\d+)(?::(\d{4}-\d{2}-\d{2}))?$/,async ctx=>{
    await ctx.answerCbQuery();if(!await financeAdmin(ctx))return;
    const [,id,p,back,selected]=ctx.match,day=selected||dateKey(),r=finance.financialSummary(data,id,day);
    if(!data.resellers?.[id])return ctx.reply('Reseller not found.');
    const details=r.daily.details,size=6,pages=Math.max(1,Math.ceil(details.length/size)),page=Math.min(Number(p),pages-1);
    const lines=details.slice(page*size,(page+1)*size).map(o=>'<blockquote><code>'+safe(o.id)+'</code> · <b>'+money(o.amount)+'</b>\n'+safe(o.product)+' ×'+o.quantity+'\n'+(o.charged?'Credit purchase':'No linked due entry')+' · '+safe(o.status)+'</blockquote>');
    const html='<b>'+safe(r.name)+' · DAILY ORDERS</b>\n'+safe(r.today)+'\n\n'+(lines.join('\n\n')||'No orders on this date.')+'\n\nNew due: <b>'+money(r.daily.newDue)+'</b>\nReceived: '+money(r.daily.received)+'\nTotal outstanding: <b>'+money(r.due)+'</b>\n<small>Payments apply to the reseller balance; not necessarily to an individual order.</small>\nPage '+(page+1)+' / '+pages;
    const nav=[];if(page)nav.push(styledCallback('‹ Previous','rf:orders:'+id+':'+(page-1)+':'+back+':'+day,'primary'));if(page+1<pages)nav.push(styledCallback('Next ›','rf:orders:'+id+':'+(page+1)+':'+back+':'+day,'primary'));
    return financeScreen(ctx,html.replace(/<\/?small>/g,''),[...(nav.length?[nav]:[]),[styledCallback('← Purchase & Due','rf:list:'+back+':'+day,'primary')]]);
  });
  bot.action(/^rf:products:(\d+|WA-[a-f0-9]{12}):(\d+):(\d+)(?::(\d{4}-\d{2}-\d{2}))?$/,async ctx=>{
    await ctx.answerCbQuery();if(!await financeAdmin(ctx))return;
    const [,id,p,back,selected]=ctx.match,day=selected||dateKey(),r=finance.financialRows(data,day).find(r=>r.id===id);
    if(!r)return ctx.reply('Reseller not found.');
    const size=12,pages=Math.max(1,Math.ceil(r.daily.products.length/size)),page=Math.min(Number(p),pages-1);
    const html='<b>'+safe(shortLabel(r.name,64))+'</b>\n'+safe(formatDhakaDateTime(r.today))+'\n\n<blockquote>'+financeView.productLines(r.daily.products,page*size,size).join('\n')+'\n\n<b>Purchase: '+money(r.daily.sales)+'</b></blockquote>\nPage '+(page+1)+' / '+pages;
    const nav=[];if(page>0)nav.push(styledCallback('‹ Previous','rf:products:'+id+':'+(page-1)+':'+back+':'+day,'primary'));if(page+1<pages)nav.push(styledCallback('Next ›','rf:products:'+id+':'+(page+1)+':'+back+':'+day,'primary'));
    return financeScreen(ctx,html,[...(nav.length?[nav]:[]),[styledCallback('← Purchase & Due','rf:list:'+back+':'+day,'primary')]]);
  });
  bot.action(/^rf:detail:(\d+|WA-[a-f0-9]{12}):(\d+):(\d{4}-\d{2}-\d{2})$/,async ctx=>{
    await ctx.answerCbQuery();if(!await financeAdmin(ctx))return;
    const [,rid,p,day]=ctx.match;if(!data.resellers?.[rid]||day>dateKey()||dateKey(day)!==day)return ctx.reply('Reseller or report unavailable.');
    const old=financeContexts.get(String(ctx.from.id)),ids=old?.day===day?old.ids:finance.financialRows(data,day).map(r=>String(r.id));
    financeContexts.set(String(ctx.from.id),{rid,day,page:Number(p),ids});
    return editRichDirectory(ctx,resellerDetailHtml(rid,0,'rf:list:'+p+':'+day),'Reseller details unavailable.');
  });
  bot.action(/^rf:next:(\d+|WA-[a-f0-9]{12})$/,async ctx=>{
    await ctx.answerCbQuery();if(!await financeAdmin(ctx))return;
    const c=financeContext(ctx,ctx.match[1]);if(!c)return ctx.reply('Reopen Purchase & Due to continue.');
    const i=c.ids.indexOf(c.rid),next=c.ids.slice(i+1).find(id=>Boolean(data.resellers?.[id]));
    if(!next)return showResellerFinance(ctx,c.page,c.day);
    c.rid=next;c.page=Math.floor(c.ids.indexOf(next)/3);
    return editRichDirectory(ctx,resellerDetailHtml(next,0,'rf:list:'+c.page+':'+c.day),'Reseller details unavailable.');
  });
  bot.hears('📊 PURCHASE & DUE',async ctx=>{if(!await financeAdmin(ctx))return;financeContexts.delete(String(ctx.from.id));return showResellerFinance(ctx,0);});
  bot.action(/^rf:list:(\d+)(?::(\d{4}-\d{2}-\d{2}))?$/,async ctx=>{await ctx.answerCbQuery();if(!await financeAdmin(ctx))return;return showResellerFinance(ctx,Number(ctx.match[1]),ctx.match[2]||dateKey());});
  bot.action(/^rf:remind:(all|\d+|WA-[a-f0-9]{12})$/,async ctx=>{
    await ctx.answerCbQuery();if(!await financeAdmin(ctx))return;
    const target=ctx.match[1],rows=finance.reminderRecipients(data,target==='all'?null:target);
    if(!rows.length)return ctx.reply('No eligible active resellers with outstanding due. Pending payment requests are skipped.');
    const token=require('node:crypto').randomBytes(6).toString('hex');
    reminderConfirmations.set(String(ctx.from.id),{token,target,ids:rows.map(r=>r.id),expires:Date.now()+5*60*1000});
    return ctx.reply('💳 <b>CONFIRM DUE REMINDER</b>\nRecipients: '+rows.length+'\n'+(target==='all'?'All eligible active resellers':safe(rows[0].name))+'\nOnly the recipient’s own current due will be sent. Pending payment requests are skipped.',{parse_mode:'HTML',reply_markup:{inline_keyboard:[[styledCallback('SEND REMINDER','rf:send:'+token,'success')],[styledCallback('CANCEL','rf:cancel:'+token,'danger')]]}});
  });
  bot.action(/^rf:(send|cancel):([a-f0-9]{12})$/,async ctx=>{
    await ctx.answerCbQuery();if(!await financeAdmin(ctx))return;
    const key=String(ctx.from.id),f=reminderConfirmations.get(key);
    if(!f||f.token!==ctx.match[2]||Date.now()>f.expires)return ctx.reply('Confirmation expired. Open a new reminder.');
    reminderConfirmations.delete(key);if(ctx.match[1]==='cancel')return ctx.reply('Cancelled. No reminder sent.');
    const rows=finance.reminderRecipients(data,f.target==='all'?null:f.target).filter(r=>f.ids.includes(r.id));let sent=0,failed=0;
    for(const r of rows){try{
      await bot.telegram.sendMessage(Number(r.id),'💳 <b>PAYMENT REMINDER</b>\n\nHi '+safe(shortLabel(r.name,80))+',\nOutstanding due: <b>'+money(r.due)+'</b>\n\nPlease use Send Money to a configured payment number, then submit your payment details for verification.',{parse_mode:'HTML',reply_markup:{inline_keyboard:[[styledCallback('REQUEST DUE CLEARANCE','rs:request','success')],[styledCallback('PAYMENT NUMBERS','rf:payment','primary')]]}});sent++;
    }catch{failed++;}}
    return ctx.reply('Reminder result: '+sent+' sent · '+failed+' failed · '+(f.ids.length-rows.length)+' skipped.');
  });
  bot.action('rf:payment',async ctx=>{await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!data.resellers?.[String(ctx.from.id)]?.active)return;return sendPaymentCard(ctx);});

  const removalSessions=new Map();
  bot.action(/^rm:open:(\d+|WA-[a-f0-9]{12})$/,async ctx=>{
    await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await adminOnly(ctx))return;
    const id=ctx.match[1],r=data.resellers?.[id];if(!membership.registered(r)||sandbox.isOwner(id)||isAdmin({from:{id:Number(id)}}))return ctx.reply('Reseller cannot be removed.');
    const token=randomBytes(8).toString('hex');removalSessions.set(String(ctx.from.id),{id,r,token,until:Date.now()+300000});
    return ctx.reply('REMOVE RESELLER\n'+(r.name||id)+' · R-'+id+'\nOutstanding due: '+money(domain.dueForReseller(data,id))+'\nRemoves reseller access and directory entry. Existing due, payments and orders remain saved.',{reply_markup:{inline_keyboard:[[{text:'CONFIRM REMOVE',style:'danger',callback_data:'rm:yes:'+token}],[{text:'CANCEL',callback_data:'rm:no:'+token}]]}});
  });
  bot.action(/^rm:(yes|no):([a-f0-9]{16})$/,async ctx=>{
    await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await adminOnly(ctx))return;
    const k=String(ctx.from.id),f=removalSessions.get(k);if(!f||f.token!==ctx.match[2]||Date.now()>f.until)return ctx.reply('Confirmation expired.');
    removalSessions.delete(k);if(ctx.match[1]==='no')return ctx.editMessageText('Removal cancelled.');
    const r=data.resellers?.[f.id];if(r!==f.r||!membership.registered(r))return ctx.reply('Membership changed. Reopen directory.');
    const old={...r};membership.remove(r,k);try{await saveData({strict:true});}catch(e){for(const x of Object.keys(r))delete r[x];Object.assign(r,old);return ctx.reply('Removal could not be saved.');}
    await refreshResellerAccess(f.id,r);await updateResellerGreeting(f.id,r).catch(()=>{});const sent=await bot.__ehNotifyResellerMembership(f.id,'removed',r);
    await ctx.editMessageText('✅ RESELLER REMOVED\nOutstanding due preserved: '+money(domain.dueForReseller(data,f.id))+'\nNotification: '+(sent?'Sent':'Failed'));
    return sendRichDirectory(ctx,resellerDirectoryHtml(0,directoryMode(ctx)),'Reseller directory updated.');
  });
  function resellerPageFor(id,mode='recent') { const index=resellerRows(mode).findIndex(([key])=>String(key)===String(id));return index<0?0:Math.floor(index/5); }

  bot.action('rs:waadd',async ctx=>{
    await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await adminOnly(ctx))return;
    const pending=Object.entries(data.resellers||{}).filter(([,r])=>r.channel==='whatsapp_only'&&!r.removedAt&&!r.active);
    return ctx.reply('WHATSAPP REGISTRATION\nShare this link with the new reseller. They send MENU and tap Register account. Then open their profile, set rates, activate account and enable credit.\nhttps://wa.me/8801745605080?text=MENU\n\nPending: '+pending.length,{reply_markup:{inline_keyboard:[...pending.slice(0,10).map(([id,r])=>[{text:String(r.name||id).slice(0,45),callback_data:'rs:detail:'+id}]),[{text:'RESELLER DIRECTORY',callback_data:'rs:list'}]]}});
  });
  bot.action(/^rs:sort:(recent|newest|purchase)$/,async ctx=>{await ctx.answerCbQuery();if(!await adminOnly(ctx))return;directoryModes.set(String(ctx.from.id),ctx.match[1]);return editRichDirectory(ctx,resellerDirectoryHtml(0,ctx.match[1]),'Reopen reseller directory.');});
  bot.action(/^rs:preview:profile:(\d+)$/,async ctx=>{await ctx.answerCbQuery();if(!await adminOnly(ctx))return;const page=Number(ctx.match[1])||0;const html=resellerDetailHtml(Object.keys(data.resellers||{})[0]||'0',page);return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html}});});
  bot.action(/^walink:(open|issue|cancel|unlink):(\d+)$/,async ctx=>{
    await ctx.answerCbQuery();if(!await adminOnly(ctx)||!whatsappLinkPilot)return;
    const [,action,id]=ctx.match,r=data.resellers?.[id];if(!membership.registered(r))return ctx.reply('Reseller not found.');
    if(action==='open'){
      const linked=whatsappLinkPilot.status(id)==='LINKED';
      return editRichDirectory(ctx,'<h2>🔗 WHATSAPP ACCOUNT</h2><p>Status: <b>'+whatsappLinkPilot.status(id)+'</b></p><blockquote>The reseller must send their private one-time code from their own WhatsApp number. Existing account and credit permissions apply.</blockquote>'+(linked?'<tg-button-row><tg-button type="callback_data" style="danger" data="walink:unlink:'+id+'">UNLINK WHATSAPP</tg-button></tg-button-row>':'<tg-button-row><tg-button type="callback_data" style="primary" data="walink:issue:'+id+'">SEND LINK CODE</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="danger" data="walink:cancel:'+id+'">CANCEL PENDING LINK</tg-button></tg-button-row>')+'<p><tg-button type="callback_data" style="link" data="rs:detail:'+id+'">← BACK</tg-button></p>','Use reseller directory to reopen.');
    }
    if(action==='cancel'){whatsappLinkPilot.cancel(id);return ctx.reply('Pending link cancelled.');}
    if(action==='unlink'){try{await whatsappLinkPilot.unlink(id);return editRichDirectory(ctx,resellerDetailHtml(id,resellerPageFor(id,directoryMode(ctx))),'WhatsApp unlinked. Reopen directory.');}catch{return ctx.reply('Unlink could not be saved.');}}
    let issued;try{issued=whatsappLinkPilot.issue(id);}catch(e){return ctx.reply(e.message);}
    try{const command='LINK '+issued.code;await bot.telegram.sendMessage(Number(id),'🔗 <b>WHATSAPP ACCOUNT LINKING</b>\n\nTap the button below to open WhatsApp with your verification code already filled in. Then press Send from your own WhatsApp number.\n\n<code>'+safe(command)+'</code>\n\nExpires in 10 minutes. Keep this code private. No order will be placed.',{parse_mode:'HTML',protect_content:false,reply_markup:{inline_keyboard:[[{text:'OPEN WHATSAPP',url:'https://wa.me/8801745605080?text='+encodeURIComponent(command)}]]}});return ctx.reply('One-time link code sent to reseller’s private Telegram chat.');}
    catch{whatsappLinkPilot.cancel(id);return ctx.reply('Code delivery failed. No link created.');}
  });
  bot.action(/^rs:detail:(\d+|WA-[a-f0-9]{12})$/,async ctx=>{await ctx.answerCbQuery();if(!await adminOnly(ctx))return;const id=ctx.match[1],page=resellerPageFor(id,directoryMode(ctx));if(!data.resellers?.[id])return ctx.answerCbQuery('Reseller not found',{show_alert:true});return editRichDirectory(ctx,resellerDetailHtml(id,page,financeContext(ctx,id)?financeBack(ctx,id):null),'Reseller details are unavailable.');});

  // Persistent Reply Keyboard: each bottom-menu item opens its corresponding Telegram Rich Message screen.
  // Stale inline keyboards from older messages cannot initiate purchases.
  bot.action(/^rs:ff(?:$|(?:cat|pick|confirm):.*$)/,async ctx=>{
    flows.delete(ctx.from.id);
    return ctx.answerCbQuery('Free Fire top-up is available only in the Customer Shop.',{show_alert:true});
  });
  async function openResellerOrder(ctx) {
    const r=data.resellers?.[String(ctx.from.id)];if(!r?.active)return ctx.reply('Active reseller access required.');
    if(!r.creditAuthorized)return sendResellerRich(ctx,'<h2>▦ RESELLER SHOP</h2><p>Credit purchasing is not enabled. Please contact EH Gameshop Admin.</p>');
    const all=(getCatalog()||[]).filter(p=>p.active!==false&&Number(tierPrice(r,p.name,Number(p.price||0)))>0);
    const key=catalogStock.shopKey;
    const catalog=all.filter(p=>key(p)>=0),categories=['Amazon Prime','Crunchyroll','YouTube Premium','VPN','Netflix'];
    flows.set(ctx.from.id,{mode:'resellerShop',step:'category',categories,catalog,quantity:1});
    return sendResellerRich(ctx,resellerOrderCategoriesHtml(ctx),'Order categories are unavailable in this Telegram client.');
  }
  bot.hears('🛒 ORDER NOW', openResellerOrder);
  bot.command('order', ctx => ctx.chat?.type === 'private' ? openResellerOrder(ctx) :
    ctx.reply('Open a private chat with EH Gameshop and send /order.'));
  // Shared layouts for both reply keyboard and rich-menu actions.
  const resellerReportFooter=()=>'<table compact><tr><td align="center" valign="middle"><sup>모 ᴘᴏᴡᴇʀᴇᴅ ʙʏ EH360BOT</sup></td></tr></table>';
  const resellerReportSmall=v=>'<sup>'+safe(v)+'</sup>';
  const reportDate=day=>/^\d{4}-\d{2}-\d{2}$/.test(day)?new Intl.DateTimeFormat('en-GB',{timeZone:TZ,day:'2-digit',month:'short',year:'numeric'}).format(new Date(day+'T12:00:00+06:00')):'Date unavailable';
  const reportTime=at=>Number.isFinite(new Date(at||'').getTime())?'<sup><tg-time unix="'+Math.floor(new Date(at).getTime()/1000)+'" format="t">'+safe(new Intl.DateTimeFormat('en-US',{timeZone:TZ,hour:'2-digit',minute:'2-digit',hour12:true}).format(new Date(at)))+'</tg-time></sup>':'';
  const reportLink=(label,cb)=>'<tg-button type="callback_data" style="link" data="'+safe(cb)+'">'+safe(label)+'</tg-button>';
  function resellerOrdersHtml(id,page=0){
    const list=resellerOrders(data,id).slice().sort((a,b)=>new Date(b.createdAt||b.date||0)-new Date(a.createdAt||a.date||0));
    const seen=new Set(list.map(o=>String(o.id)));
    for(const o of finance.chargedOrders(data,id))if(!seen.has(String(o.id))){list.push(o);seen.add(String(o.id));}
    list.sort((a,b)=>new Date(b.createdAt||b.date||0)-new Date(a.createdAt||a.date||0));
    const size=6,pages=Math.max(1,Math.ceil(list.length/size)),p=Math.min(pages-1,Math.max(0,Number.isSafeInteger(page)?page:0)),groups=new Map();
    for(const o of list.slice(p*size,(p+1)*size)){const day=dateKey(o.createdAt||o.date)||'';if(!groups.has(day))groups.set(day,[]);groups.get(day).push(o);}
    const rows=[...groups.entries()].map(([day,orders])=>'<tr><th align="left"><sup><b>'+safe(reportDate(day))+'</b></sup></th><th align="center">'+resellerReportSmall(list.filter(o=>dateKey(o.createdAt||o.date)===day).length+' ORDERS')+'</th></tr>'+orders.map(o=>{
      const st=String(o.status||'Pending'),style=st==='Completed'?'success':(['Cancelled','Rejected'].includes(st)?'danger':'primary');
      const item=o.items?.[0]||{},product=productLabel(o.product||o.productName||item.product||'Order'),packageName=item.packageName||o.packageName||'';
      const label=String(o.id||o.orderCode||'');
      const link=reportLink(label,'rs:order:'+label);
      return '<tr><td valign="middle">'+link+' '+reportTime(o.createdAt||o.date)+'<br><b>'+safe(product)+'</b>'+(packageName?'<br>'+resellerReportSmall(packageName):'')+(o.items?.length>1?'<br>'+resellerReportSmall(o.items.length+' items'):'')+'</td><td align="center" valign="middle"><tg-button type="disabled" style="'+style+'">'+safe(st)+'</tg-button><br><b><sub>'+money(o.price)+'</sub></b></td></tr>';
    }).join('')).join('');
    const nav='<table compact><tr><td align="left" valign="middle">'+reportLink('‹ ᴘʀᴇᴠ','rs:orderpage:'+Math.max(0,p-1))+'</td><td align="center" valign="middle">'+resellerReportSmall(String(p+1).padStart(2,'0')+' / '+String(pages).padStart(2,'0'))+'</td><td align="right" valign="middle">'+reportLink('ɴᴇxᴛ ›','rs:orderpage:'+Math.min(pages-1,p+1))+'</td></tr></table>';
    return '<a name="orders-top"></a><p><b>𝗣ᴜʀᴄʜᴀꜱᴇ 𝗛ɪꜱᴛᴏʀʏ</b><br>'+resellerReportSmall(list.length+' orders')+'</p><hr><table compact striped><tr><td>ORDER / PRODUCT</td><td align="center">STATUS / TOTAL</td></tr>'+rows+'</table>'+(rows?'':'<p>No orders yet.</p>')+nav+'<hr><p>'+reportLink('‹ ᴍᴇɴᴜ','rs:menu')+' · '+reportLink('↻ ʀᴇꜰʀᴇꜱʜ','rs:orderpage:'+p)+' · <a href="#orders-top">↑ Top</a></p>'+resellerReportFooter();
  }
  function resellerPurchaseReportHtml(id){
    const summary=finance.financialSummary(sandbox.preview(data,id),id);
    const current=sandbox.isOwner(id)?sandbox.due(data,id):domain.dueForReseller(data,id);
    const cell=(a,b)=>'<tr><td valign="middle">'+a+'</td><td align="right" valign="middle">'+b+'</td></tr>';
    const block=(heading,stamp,r)=>'<blockquote expandable><table compact><tr><td><b>'+heading+'</b><br>'+resellerReportSmall(stamp)+'</td><td align="right">'+resellerReportSmall('PURCHASE TOTAL')+'<br><b>'+money(r.sales)+'</b></td></tr>'+cell(resellerReportSmall('Orders'),String(r.orders))+cell(resellerReportSmall('Payments received'),money(r.received))+'</table>'+(r.products.length?'<table bordered compact><tr><th align="left">PRODUCT</th><th align="center">QTY</th><th align="right">TOTAL</th></tr>'+r.products.map(x=>'<tr><td>'+resellerReportSmall(x.product)+'</td><td align="center">'+resellerReportSmall(x.quantity)+'</td><td align="right">'+resellerReportSmall(money(x.amount))+'</td></tr>').join('')+'</table>':'<p>'+resellerReportSmall('No purchases')+'</p>')+'</blockquote>';
    const month=new Intl.DateTimeFormat('en-GB',{timeZone:TZ,month:'long',year:'numeric'}).format(new Date(summary.today+'T12:00:00+06:00'));
    return '<a name="purchase-top"></a><p><b>𝗣ᴜʀᴄʜᴀꜱᴇ 𝗥ᴇᴘᴏʀᴛ</b><br>'+resellerReportSmall(summary.name)+'</p><table compact>'+cell(resellerReportSmall(current<0?'Advance Balance':'Current Due'),'<b>'+money(Math.abs(current))+'</b>')+'</table><p><a href="#purchase-today">Today ↓</a> · <a href="#purchase-month">This month ↓</a></p><a name="purchase-today"></a>'+block('TODAY',reportDate(summary.today),summary.daily)+'<hr><a name="purchase-month"></a>'+block('THIS MONTH',month,summary.monthly)+'<hr><p>'+reportLink('ᴘᴜʀᴄʜᴀꜱᴇ ʜɪꜱᴛᴏʀʏ','rs:orders')+' · <tg-button type="callback_data" style="link" data="rs:sales">↻ Refresh</tg-button></p><p>'+reportLink('‹ ᴍᴇɴᴜ','rs:menu')+' · <a href="#purchase-top">↑ Top</a></p>'+resellerReportFooter();
  }
  bot.action(/^rs:orderpage:(\d+)$/,async ctx=>{
    await ctx.answerCbQuery();const id=String(ctx.from.id);
    if(ctx.chat?.type!=='private'||!access.panel(data.resellers?.[id]))return;
    return editResellerRich(ctx,resellerOrdersHtml(id,Number(ctx.match[1])));
  });
  bot.hears('📦 MY ORDERS',async (ctx,next)=>{
    const id=String(ctx.from.id);if(!access.panel(data.resellers?.[id]))return next();
    return sendResellerRich(ctx,resellerOrdersHtml(id));
  });
  bot.hears('📊 PURCHASE REPORT',async ctx=>{
    const id=String(ctx.from.id);if(!data.resellers?.[id]?.active)return ctx.reply('Active reseller access required.');
    return sendResellerRich(ctx,resellerPurchaseReportHtml(id));
  });
  bot.hears('💳 ACCOUNT STATEMENT',async ctx=>{
    const rid=String(ctx.from.id);statementQueries.delete(statementKey(ctx,rid));return showLiveStatement(ctx,rid);
  });
  bot.hears('🆘 SUPPORT',async ctx=>{
    const r=data.resellers?.[String(ctx.from.id)];if(!r?.active)return ctx.reply('For support, contact EH Gameshop Admin.');
    flows.set(ctx.from.id,{mode:'ticket',step:'order'});
    await sendResellerRich(ctx,'<h2>🛟 SUPPORT TICKET</h2><p>Send the Order ID in your next Telegram message. Rich Message buttons cannot collect free text directly.</p>');
    return ctx.reply('যে Order ID নিয়ে সমস্যা, সেটি পাঠাও:');
  });

  bot.command('activation', async ctx=>{if(ctx.chat?.type!=='private')return;const id=String(ctx.from.id),requestId=String(ctx.message?.text||'').trim().split(/\s+/)[1];const request=(data.youtubeRequests||[]).find(x=>x.id===requestId&&x.type==='individual'&&(String(x.resellerId||'')===id||String(x.customerId||'')===id));if(!request)return ctx.reply('Use /activation followed by your Individual request ID.');const html=activationHandoffHtml(request);try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});}catch(_){return ctx.reply('Request: '+request.id+'\nStatus: '+request.status+'\nContact EH Gameshop Admin with your request ID. Do not send passwords or codes to this bot.');}});
  bot.command('payment', async ctx => {if(ctx.chat?.type!=='private')return ctx.reply('Open a private chat with EH Gameshop and send /payment.');if(isAdmin(ctx)&&String(ctx.message?.text||'').trim().split(/\s+/)[1]?.toLowerCase()==='diff')return sendPaymentDiff(ctx);return sendPaymentCard(ctx);});
  // Design-only commands: do not write order/session data or reuse live store callbacks.
  const storeDesignNames={compact:'Compact Final',large:'Large Final',neutral:'Original Neutral'};
  let changingStoreDesign=false;
  function showStoreDesigns(ctx){
    const active=resellerStore.activeStorePreset(data);
    return ctx.reply('PRODUCT STORE DESIGNS\nActive: '+storeDesignNames[active]+'\nBoth customer and reseller stores use the active design. Preview or switch below.',{reply_markup:{inline_keyboard:resellerStore.STORE_PRESETS.map(p=>[{text:storeDesignNames[p]+' · PREVIEW',callback_data:'storedesign:preview:'+p},{text:p===active?'✓ ACTIVE':'USE DESIGN',callback_data:'storedesign:use:'+p}])}});
  }
  bot.action(/^storedesign:(preview|use):(compact|large|neutral)$/,async ctx=>{
    if(ctx.chat?.type!=='private'||!isAdmin(ctx))return ctx.answerCbQuery('Admin only');
    await ctx.answerCbQuery();
    const [,action,preset]=ctx.match;
    if(action==='preview'){
      const html=preset==='neutral'?resellerStore.stableStorePreviewHtml():resellerStore.selectedSerifStorePreviewHtml(preset,{botUsername:ctx.botInfo?.username||''});
      try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});}catch{return ctx.reply('Preview unavailable on this client.');}
    }
    if(changingStoreDesign)return ctx.reply('Design change in progress.');
    if(resellerStore.activeStorePreset(data)===preset)return showStoreDesigns(ctx);
    changingStoreDesign=true;const previous=data.productStorePreset;
    try{data.productStorePreset=preset;await saveData({strict:true});}
    catch(e){if(previous===undefined)delete data.productStorePreset;else data.productStorePreset=previous;return ctx.reply('Design change could not be saved. Check the current design before retrying.');}
    finally{changingStoreDesign=false;}
    await ctx.reply('LIVE PRODUCT STORE · '+storeDesignNames[preset]);
    return showStoreDesigns(ctx);
  });
  bot.command('storepreview',async ctx=>{
    if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;
    const [,mode='links',header='0',extra]=String(ctx.message?.text||'').trim().split(/\s+/);
    if(mode==='designs'&&header==='0'&&!extra)return showStoreDesigns(ctx);
    if(!extra&&mode==='final-blue'&&['0','large'].includes(header)){
      const html=resellerStore.selectedSerifStorePreviewHtml('large',{prompt:'choose',botUsername:ctx.botInfo?.username||'',canvaLink:true});
      try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});}
      catch{return ctx.reply('Blue-link comparison unavailable. Use /storepreview final large.');}
    }
    if(!extra&&mode==='final-icon'&&['0','compact'].includes(header)){
      const html=resellerStore.selectedSerifStorePreviewHtml('compact',{prompt:'none',botUsername:ctx.botInfo?.username||'',smallIcon:true});
      try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});}
      catch{return ctx.reply('Icon comparison unavailable. Use /storepreview final.');}
    }
    if(!extra&&['final','serif-title','serif-clean','serif-original'].includes(mode)&&['0','large','compact'].includes(header)){
      const size=header==='compact'||mode==='final'&&header==='0'?'compact':'large';
      const prompt=mode==='final'&&size==='compact'||mode==='serif-clean'?'none':mode==='serif-original'?'original':'choose';
      const html=resellerStore.selectedSerifStorePreviewHtml(size,{prompt,botUsername:ctx.botInfo?.username||''});
      try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});}
      catch{return ctx.reply('Selected preview unavailable. Previous version: /storepreview serif-clean-v4 compact. Existing store unchanged.');}
    }
    if(!extra&&['serif-title-v4','serif-clean-v4','serif-original-v4'].includes(mode)&&['0','large','compact'].includes(header)){
      const html=resellerStore.finalSerifStorePreviewHtml(header==='compact'?'compact':'large',{prompt:mode==='serif-clean-v4'?'none':mode==='serif-original-v4'?'original':'choose',botUsername:ctx.botInfo?.username||''});
      try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});}
      catch{return ctx.reply('Preview unavailable. Compare /storepreview serif-title-v3 compact. Existing store unchanged.');}
    }
    if(!extra&&mode==='serif-title-v3'&&['0','large','compact'].includes(header)){
      const html=resellerStore.polishedSerifStorePreviewHtml(header==='compact'?'compact':'large');
      try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});}
      catch{return ctx.reply('Polished preview unavailable. Compare /storepreview serif-title-v2 compact. Existing store unchanged.');}
    }
    if(!extra&&['serif','serif-title-v2','serif-old','serif-title-old'].includes(mode)&&['0','large','compact'].includes(header)){
      const html=resellerStore.serifStorePreviewHtml(mode.startsWith('serif-title')?'title':'upper',header==='compact'?'compact':'large',{legacy:mode.endsWith('-old')});
      try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});}
      catch{return ctx.reply('Serif preview could not render. Try the compact variant. Existing store unchanged.');}
    }
    if(!extra&&header==='0'&&['open','box','rows','heading','stable'].includes(mode)){
      const html=mode==='stable'?resellerStore.stableStorePreviewHtml():resellerStore.refinedStoreHtml(mode);
      try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});}
      catch{return ctx.reply('Store preview could not render on Telegram. Try /storepreview rows. Existing store unchanged.');}
    }
    if(extra||!['links','colors'].includes(mode)||!/^[0-8]$/.test(header))return ctx.reply('Use /storepreview final | final-blue | final-icon | serif | serif-title [large|compact] (serif-clean: no prompt; serif-original: original prompt; -v4/-v3/-v2/-old: saved versions), rows | open | box | heading | stable, or [links|colors] [0-8]');
    try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:resellerStore.previewStoreHtml(mode,Number(header))}});}
    catch{return ctx.reply('Store preview could not render on Telegram. Existing store unchanged.');}
  });
  bot.command('storeheaders',async ctx=>{
    if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;
    try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:resellerStore.headerGalleryHtml()}});}
    catch{return ctx.reply('Header gallery could not render. Try /storepreview links 1 through 8.');}
  });
  bot.action(/^storetest:header:([1-8])$/,async ctx=>{
    if(ctx.chat?.type!=='private'||!isAdmin(ctx))return ctx.answerCbQuery('Design preview only.');
    await ctx.answerCbQuery();
    try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:resellerStore.previewStoreHtml('links',Number(ctx.match[1]))}});}
    catch{return ctx.reply('Header preview unavailable.');}
  });
  bot.action(/^storetest:tap:(\d{1,2})$/,async ctx=>{
    if(ctx.chat?.type!=='private'||!isAdmin(ctx))return ctx.answerCbQuery('Design preview only.');
    const label=Number(ctx.match[1])===13?'EH360BOT':resellerStore.PREVIEW_ACTIONS[Number(ctx.match[1])];
    return ctx.answerCbQuery(label?'Preview · '+label:'Preview only');
  });
  bot.command('paymentcolors',async ctx=>{if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;return sendPaymentDiff(ctx);});
  bot.command('paymentdemo',async ctx=>{if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;return sendPaymentWidget(ctx);});

  async function startProductRequest(ctx){
    if(ctx.chat?.type!=='private'||!data.resellers?.[String(ctx.from.id)]?.active)return;
    flows.set(ctx.from.id,{mode:'productRequest'});
    return ctx.reply('➕ REQUEST A PRODUCT\nSend the product or VPN brand you need (e.g. ExpressVPN). This is a request, not a paid order.');
  }
  bot.action('rq:open',async ctx=>{await ctx.answerCbQuery();return startProductRequest(ctx);});
  bot.command('requestproduct',startProductRequest);

  async function beginDueClearance(ctx) {
    const reseller=data.resellers?.[String(ctx.from.id)];
    if(sandbox.isOwner(ctx.from.id))return ctx.reply('Sandbox only. No real payment required.');
    if(!reseller?.active||!reseller.creditAuthorized)return ctx.reply('Active reseller credit access required.');
    const balance=domain.resellerBalance(data,ctx.from.id);
    flows.set(ctx.from.id,{mode:'dueRequest',step:'trx'});
    const card=require('./lib/v1216-corrections').paymentCard(paymentNumbers());
    const heading='<h2>💳 DUE CLEARANCE</h2><blockquote>Outstanding Due · <b>'+money(balance.due)+'</b>'+ (balance.advance>0?'<br/>Advance · <b>'+money(balance.advance)+'</b>':'')+'</blockquote>';
    try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:heading+card.html.replace(/<h2>EH Gameshop<\/h2><h3>[^<]*<\/h3>/,'')+'<p>Send money, then paste the Transaction ID only. Extra payment becomes advance.</p>'}});}
    catch{return ctx.reply('Due: '+money(balance.due)+' · Advance: '+money(balance.advance)+'\n'+card.fallback+'\nReply with Transaction ID only.',{parse_mode:'HTML',reply_markup:{inline_keyboard:card.keyboard}});}
  }
  const dueTrxInFlight=new Set();
  async function submitTrx(ctx,input){
    if(!submitDuePayment)return ctx.reply('Payment service unavailable.');
    input=extractField('transaction',input);
    if(!input||!/^[A-Z0-9]{4,100}$/i.test(input))return ctx.reply('Send one valid Transaction ID.');
    const owner=String(ctx.from.id);
    if(/^EHTEST0[1234]$/i.test(input))return ctx.reply('This ID is reserved for the admin payment preview.');
    if(dueTrxInFlight.has(owner))return;
    dueTrxInFlight.add(owner);
    let progress=null;
    try{
      // UI only: the actual payment service remains authoritative.
      try{progress=await ctx.reply('⌕ Searching payment receipt…');}catch(e){console.warn('DUE_PROGRESS_SEND_FAILED',e.message);}
      const result=await submitDuePayment({resellerId:owner,transactionOnly:true,transactionId:input,source:'telegram'});
      flows.delete(ctx.from.id);
      if(result.item.status==='Confirmed'&&(result.item.telegramMessages||[]).some(ref=>ref.kind==='reseller_due_confirmed'||ref.kind==='reseller_due_status'))return;
      if(result.item.status==='Confirmed'){
        try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:paymentReceipt.receipt(data,result.item)}});}
        catch(e){console.warn('DUE_RECEIPT_SEND_FAILED',e.message);return await ctx.reply('✅ PAYMENT VERIFIED\nTransaction ID: '+result.item.transactionId+'\nCheck Account Statement for your updated balance.');}
      }
      return await ctx.reply('◷ VERIFYING PAYMENT\nTransaction ID: '+result.item.transactionId+'\nChecking SMS receipt. No need to submit again.');
    }catch(e){if(e.persistenceUncertain)flows.delete(ctx.from.id);return await ctx.reply('❌ '+e.message);}
    finally{
      dueTrxInFlight.delete(owner);
      if(Number.isInteger(progress?.message_id)){
        try{await ctx.telegram.callApi('deleteMessage',{chat_id:ctx.chat.id,message_id:progress.message_id});}
        catch{try{await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:progress.message_id,rich_message:{html:'<p>See the latest payment status.</p>'}});}catch{}}
      }
    }
  }
  bot.command('due', ctx => ctx.chat?.type === 'private' ? beginDueClearance(ctx) :
    ctx.reply('Open a private chat with EH Gameshop and send /due.'));
  bot.command('reseller', async ctx => {
    flows.delete(ctx.from.id);
    const r = data.resellers[String(ctx.from.id)];
    if (!r || !r.active) return ctx.reply('Your Reseller access is not active. Please contact EH Gameshop Admin.');
    if (ctx.chat?.type === 'private') await updateResellerCommands(ctx.from.id, r);
    await ctx.reply('🤝 EH Gameshop Reseller Home Menu',resellerHomeKeyboard());
    return sendResellerRich(ctx,resellerMenuHtml(r),'EH GAMESHOP RESELLER PANEL · Rich Message is unavailable.');
  });

  bot.command('resellermanagement', async ctx => {
    flows.delete(ctx.from.id);
    if (!await adminOnly(ctx)) return;
    try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:managementHtml()}});}catch(error){console.warn('RESELLER_MANAGEMENT_RICH_UNAVAILABLE');}
    return ctx.reply('🤝 <b>RESELLER MANAGEMENT</b>\nChoose a management action:', { parse_mode: 'HTML', ...Markup.inlineKeyboard([
      [styledCallback('➕ Add Reseller', 'rs:add', 'success')],
      [styledCallback('🆔 Add by Telegram UID', 'rs:adduid', 'success')],
      [styledCallback('ADD WHATSAPP USER','rs:waadd','success')],
      [styledCallback('📋 Reseller List / Status', 'rs:list', 'primary')],
      [styledCallback('🏷️ Assign Rate Tier', 'rs:assign', 'primary')],
      [styledCallback('💰 Special Product Rate', 'rs:special', 'primary')],
      [styledCallback('📊 Reseller Purchase & Due', 'rf:list:0', 'primary')]
    ]) });
  });

  async function showSupport(ctx,order,mode='order',ticket=null,messageId){
    return supportLinks.sendView(ctx.telegram,ctx.chat.id,supportLinks.preview(order,mode,ticket),{messageId});
  }
  async function submitSupport(ctx,order,input,kind='issue',messageId){
    const uid=String(ctx.from.id),issueKey=kind==='otp'?'otp-request':input.toLowerCase();
    let ticket=(data.tickets||[]).find(t=>String(t.orderId)===String(order.id)&&String(t.customerId)===uid&&t.issueKey===issueKey&&t.status!=='Resolved');
    if(ticket&&kind==='otp')return showSupport(ctx,order,'sent',ticket,messageId);
    if(!ticket){ticket={id:'EH-'+data.nextTicketId++,orderId:order.id,customerId:uid,customerName:[ctx.from.first_name,ctx.from.last_name].filter(Boolean).join(' '),kind,subject:kind==='otp'?'OTP REQUEST':'',issue:input,issueKey,status:'Open',messages:[],createdAt:new Date().toISOString()};data.tickets.push(ticket);}
    ticket.messages.push({from:uid,text:input,at:new Date().toISOString()});
    await persist();flows.delete(ctx.from.id);
    for(const adminId of (process.env.ADMIN_IDS||'').split(/[ ,]+/).filter(Boolean)){
      try{await supportLinks.sendTicketNotice(adminTopicTelegram('support'),adminId,data,ticket,{message:input});}catch{console.warn('SUPPORT_NOTICE_SEND_FAILED',ticket.id);}
    }
    return showSupport(ctx,order,'sent',ticket,messageId);
  }
  bot.action(/^rs:loginorder:([A-Za-z0-9_-]{1,45})$/,async ctx=>{
    const id=String(ctx.from.id);
    if(ctx.chat?.type!=='private'||isAdmin(ctx)||!access.panel(data.resellers?.[id]))return ctx.answerCbQuery('Active reseller access required.',{show_alert:true});
    const order=supportLinks.ownedOrder(data,ctx.match[1],id);
    if(!order||String(order.resellerId)!==id||!(order.items||[]).some(i=>loginSupport.findOrders(data,id,i.accountEmail).includes(order)))return ctx.answerCbQuery('Order unavailable.',{show_alert:true});
    await ctx.answerCbQuery();return showSupport(ctx,order);
  });
  function mailAllowed(ctx){return ctx.chat?.type==='private'&&String(ctx.chat.id)===String(ctx.from?.id)&&!isAdmin(ctx)&&!sandbox.isOwner(ctx.from.id)&&access.panel(data.resellers?.[String(ctx.from.id)]);}
  async function mailPrompt(ctx){
    if(!mailAllowed(ctx))return ctx.reply('Active reseller access required.');
    if(process.env.GMAIL_METADATA_ENABLED!=='1')return ctx.reply('Email Status is not enabled.');
    flows.set(ctx.from.id,{mode:'gmailMetadataEmail'});
    return ctx.reply('EMAIL STATUS\nSend your assigned account email. Only approved sender, subject and received time are shown; never message content or verification codes.',Markup.inlineKeyboard([[styledCallback('BACK TO MENU','rs:menu','primary')]]));
  }
  bot.action('rs:mailstatus',async ctx=>{await ctx.answerCbQuery();return mailPrompt(ctx);});
  bot.command('emailstatus',mailPrompt);
  bot.action('rs:loginhelp',async ctx=>{
    const id=String(ctx.from.id);
    if(ctx.chat?.type!=='private'||isAdmin(ctx)||!access.panel(data.resellers?.[id]))return ctx.answerCbQuery('Active reseller access required.',{show_alert:true});
    await ctx.answerCbQuery();
    flows.set(ctx.from.id,{mode:'loginSupportEmail'});
    return ctx.reply('LOGIN SUPPORT\nSend the account email to find your active order. Do not send passwords or verification codes.',Markup.inlineKeyboard([[styledCallback('BACK TO MENU','rs:menu','primary')]]));
  });
  bot.action(/^rs:(ticket|otp|supportback):([A-Za-z0-9_-]{1,45})$/,async ctx=>{
    if(ctx.chat?.type!=='private'||isAdmin(ctx)||!data.resellers?.[String(ctx.from.id)]?.active)return ctx.answerCbQuery('Active reseller access required.',{show_alert:true});
    const order=supportLinks.ownedOrder(data,ctx.match[2],ctx.from.id);
    if(!order)return ctx.answerCbQuery('Order unavailable.',{show_alert:true});
    const messageId=ctx.callbackQuery?.message?.message_id;
    if(!messageId)return ctx.answerCbQuery('Open the order preview first.',{show_alert:true});
    await ctx.answerCbQuery();
    try{
      if(ctx.match[1]==='otp')return await submitSupport(ctx,order,'Login verification assistance requested.','otp',messageId);
      if(ctx.match[1]==='supportback'){flows.delete(ctx.from.id);return await showSupport(ctx,order,'order',null,messageId);}
      await showSupport(ctx,order,'issue',null,messageId);
      flows.set(ctx.from.id,{mode:'ticket',step:'issue',orderId:order.id,messageId});
    }catch(e){console.warn('SUPPORT_ACTION_FAILED');}
  });
  bot.command('support', async ctx => {
    flows.delete(ctx.from.id);
    flows.set(ctx.from.id, { mode: 'ticket', step: 'order' });
    return ctx.reply('🛟 <b>SUPPORT INBOX</b>\nOrder ID পাঠাও। একই Order ID ও একই সমস্যার Ticket আগে থাকলে সেটিই আবার খোলা হবে।', { parse_mode: 'HTML' });
  });
  bot.hears('🆘 SUPPORT', async ctx => {
    const r=data.resellers?.[String(ctx.from.id)];
    if(!r?.active)return ctx.reply('For support, contact EH Gameshop Admin.');
    flows.delete(ctx.from.id);flows.set(ctx.from.id,{mode:'ticket',step:'order'});
    return ctx.reply('🛟 <b>RESELLER SUPPORT</b>\nযে Order ID নিয়ে সমস্যা, সেটি পাঠাও।', {parse_mode:'HTML'});
  });
  bot.command('tickets', async ctx => {
    if (!await adminOnly(ctx)) return;
    const rows=(data.tickets||[]).slice().sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,30);
    if(!rows.length)return ctx.reply('এখনো কোনো Support Ticket নেই।');
    return ctx.reply('🛟 <b>SUPPORT TICKETS</b>\n\n'+rows.map(t=>`<b>${safe(t.id)}</b> · ${safe(t.status)}\nOrder: ${safe(t.orderId||'N/A')} · Customer: <code>${safe(t.customerId)}</code>\n${safe(t.subject||t.issue)}`).join('\n\n'),{parse_mode:'HTML'});
  });

  bot.command('customers', async ctx => {
    if (!await adminOnly(ctx)) return;
    const rows = Object.values(data.customers || {}).sort((a, b) => String(b.joinedAt).localeCompare(String(a.joinedAt))).slice(0, 30);
    if (!rows.length) return ctx.reply('এখনো কোনো Customer নেই।');
    return ctx.reply('👥 <b>CUSTOMER LIST</b>\n\n' + rows.map(c => `• <b>${safe(c.name)}</b> · ${c.active === false ? 'Inactive' : 'Active'}\nID: <code>${c.id}</code> · ${formatDhaka(c.joinedAt)}`).join('\n\n'), { parse_mode: 'HTML' });
  });
  bot.command('report', async ctx => {
    if (!await adminOnly(ctx)) return;
    return ctx.reply('📊 <b>EH GAMESHOP REPORTS</b>\nকোন Report দেখতে চান?', { parse_mode: 'HTML', ...Markup.inlineKeyboard([
      [styledCallback('📅 Daily Report', 'adminreport:daily', 'primary'), styledCallback('🗓 Monthly Report', 'adminreport:monthly', 'primary')],
      [styledCallback('👥 Customer Lifetime Purchases', 'adminreport:lifetime', 'primary')]
    ]) });
  });
  bot.action(/^adminreport:(daily|monthly|lifetime)$/, async ctx => {
    await ctx.answerCbQuery(); if (!await adminOnly(ctx)) return;
    const mode = ctx.match[1]; const orders = data.orders || [];
    if (mode === 'lifetime') {
      const rows = reportData.lifetimePurchases(orders, data.customers || []).slice(0, 30);
      const totals = rows.reduce((a, x) => ({ sales:a.sales+x.purchase, received:a.received+x.received, due:a.due+x.due, orders:a.orders+x.orders }), { sales:0, received:0, due:0, orders:0 });
      const list = rows.map(x => `• ${safe(x.name)} · Orders ${x.orders} · Items ${x.quantity} · ${money(x.purchase)}`).join('\n') || 'No Customer Purchase History';
      if(renderPreview&&sendPreviewMessage){const out=renderPreview('report',{date:`Lifetime · ${dateKey()}`,orders:totals.orders,sales:money(totals.sales),received:money(totals.received),due:money(totals.due),products:list,lastUpdated:formatDhakaReportStamp()});return sendPreviewMessage(ctx.chat.id,out);}
      return ctx.reply(`👥 <b>CUSTOMER LIFETIME PURCHASES</b>\nCustomers: ${rows.length} · Orders: ${totals.orders}\nSales: ${money(totals.sales)} · Received: ${money(totals.received)} · Due: ${money(totals.due)}\n\n${list}`, { parse_mode:'HTML' });
    }
    const today = dateKey();
    const report = mode === 'daily' ? reportData.dailyReport(orders, today) : reportData.monthlyReport(orders, Number(today.slice(0,4)), Number(today.slice(5,7)));
    const productList = report.products.map(x => `${safe(x.product)} — ${x.quantity} / ${money(x.amount)}`).join('\n') || 'No Sales';
    const dailyList = mode === 'monthly' ? '\n\nDaily Sales\n' + report.daily.map(x => `${safe(x.day)} · ${money(x.amount)}`).join('\n') : '';
    if(renderPreview&&sendPreviewMessage){const out=renderPreview('report',{date:mode==='daily'?today:today.slice(0,7),orders:report.orders,sales:money(report.sales),received:money(report.received),due:money(report.due),products:productList+dailyList,lastUpdated:formatDhakaReportStamp()});return sendPreviewMessage(ctx.chat.id,out);}
    return ctx.reply(`📊 <b>${mode === 'daily' ? 'DAILY' : 'MONTHLY'} SALES REPORT</b>\n${mode === 'daily' ? today : today.slice(0,7)}\n\nOrders: ${report.orders}\nSales: ${money(report.sales)}\nReceived: ${money(report.received)}\nDue: ${money(report.due)}\n\n<b>Products</b>\n${productList}${dailyList}`, { parse_mode:'HTML' });
  });

  bot.action(/^rs:paymethod:(bkash|nagad|rocket)$/,async ctx=>{await ctx.answerCbQuery();return beginDueClearance(ctx);});

  bot.action(/^rs:order:(.+)$/,async ctx=>{await ctx.answerCbQuery();const id=String(ctx.from.id);if(ctx.chat?.type!=='private'||!access.panel(data.resellers?.[id]))return;const order=[...resellerOrders(data,id),...finance.chargedOrders(data,id)].find(o=>String(o.id)===String(ctx.match[1]));if(!order)return ctx.answerCbQuery('Order not found.',{show_alert:true});const items=(order.items||[]).map(i=>`<tr><td>${safe(i.product||order.product)}</td><td>${safe(i.packageName||'Standard')}</td><td>${safe(i.status||order.status||'Pending')}</td><td>${money(i.price||0)}</td></tr>`).join('');const status=String(order.status||'Pending'),style=status==='Completed'?'success':(['Cancelled','Rejected'].includes(status)?'danger':(['Processing','Accepted'].includes(status)?'primary':'primary'));return editResellerRich(ctx,`<h2>🧾 ORDER DETAILS</h2><table bordered compact><tr><th>ORDER ID</th><td><code>${safe(order.id)}</code></td></tr><tr><th>STATUS</th><td><tg-button type="disabled" style="${style}">${safe(status.toUpperCase())}</tg-button></td></tr><tr><th>DATE</th><td>${safe(formatDhaka(order.createdAt||order.date))}</td></tr><tr><th>TOTAL</th><td><b>${money(order.price)}</b></td></tr></table><h3>ITEMS</h3><table bordered compact><tr><th>PRODUCT</th><th>PACKAGE</th><th>STATUS</th><th>PRICE</th></tr>${items||'<tr><td colspan="4">No item details.</td></tr>'}</table><p><tg-button type="callback_data" data="rs:orders" style="link">← ORDER HISTORY</tg-button></p>`);});

  bot.action(/^rs:(today|report|due|search|manage|add|list|assign|special|shop|addusers|adduid|support|request|orders|sales|statement|menu|confirm|cancel|qty:(?:plus|minus)|youtube:(?:family|individual|back)|ytqty:(?:plus|minus)|yt:emails|ytrequests|ytrequest:[A-Za-z0-9-]+|ytemail:[A-Za-z0-9-]+:[A-Za-z0-9-]+|userpage:\d+|adduser:\d+|listpage:\d+|profile:(?:\d+|WA-[a-f0-9]{12})|detail:(?:\d+|WA-[a-f0-9]{12})|toggle:(?:\d+|WA-[a-f0-9]{12})|credit:(?:\d+|WA-[a-f0-9]{12})|product:\d+|delivery:(auto|manual))$/, async ctx => {
    await ctx.answerCbQuery();
    const action = ctx.match[1];
    if(action==='youtube:back'){
      const f=flows.get(ctx.from.id),r=data.resellers?.[String(ctx.from.id)];if(!f||!r?.active||!r.creditAuthorized)return ctx.answerCbQuery('Order session expired or credit access is disabled.',{show_alert:true});
      if(f.submitting)return ctx.reply('Your request is being submitted.');
      f.mode='resellerShop';f.step='category';flows.set(ctx.from.id,f);const product=f.youtubeProduct||f.catalog?.find(x=>String(x.name||'').toLowerCase().includes('youtube'));return editResellerRich(ctx,`<h2>⎚ YouTube</h2><p>One-month service · Choose the service type.</p><p>Unit price · <b>${money(tierPrice(r,product?.name||'YouTube Premium',Number(product?.price||0)))}</b></p><tg-button-row><tg-button type="callback_data" style="primary" data="rs:youtube:individual">👤 INDIVIDUAL</tg-button><tg-button type="callback_data" style="primary" data="rs:youtube:family">👨‍👩‍👧 FAMILY INVITE</tg-button></tg-button-row><p><tg-button type="callback_data" data="rs:shop" style="link">← BACK TO PRODUCTS</tg-button></p>`);
    }
    if(action==='youtube:family'||action==='youtube:individual'){
      const f=flows.get(ctx.from.id),r=data.resellers?.[String(ctx.from.id)];if(!f||f.mode!=='resellerShop'||!r?.active||!r.creditAuthorized)return ctx.answerCbQuery('Order session expired or credit access is disabled.',{show_alert:true});
      if(action==='youtube:family'){f.mode='youtubeFamilyEmails';f.step='emails';f.youtubeType='family';f.quantity=1;flows.set(ctx.from.id,f);return editResellerRich(ctx,youtubeFamilyEntryHtml(f));}
      f.mode='youtubeIndividualEmail';f.youtubeType='individual';f.step='email';flows.set(ctx.from.id,f);return editResellerRich(ctx,`<h2>⎚ YouTube · INDIVIDUAL</h2><p>Send the customer's email address in your next Telegram message.</p><p><i>For account safety, do not send Google passwords or backup codes in Telegram chat.</i></p><p><tg-button type="callback_data" data="rs:youtube:back" style="link">← BACK</tg-button></p>`);
    }
    if(action==='ytqty:plus'||action==='ytqty:minus'){
      const f=flows.get(ctx.from.id),r=data.resellers?.[String(ctx.from.id)];if(!f||!['youtubeFamilyQty','youtubeFamilyEmails'].includes(f.mode)||!r?.active||!r.creditAuthorized||f.submitting)return ctx.answerCbQuery('YouTube request session unavailable.',{show_alert:true});f.quantity=Math.max(1,Math.min(10,Number(f.quantity||1)+(action==='ytqty:plus'?1:-1)));f.mode='youtubeFamilyEmails';f.step='emails';flows.set(ctx.from.id,f);return editResellerRich(ctx,youtubeFamilyEntryHtml(f));
    }
    if(action==='yt:emails'){
      // Old messages may still have the former Continue button. Open the
      // same direct-entry screen without submitting an unread chat draft.
      const f=flows.get(ctx.from.id),r=data.resellers?.[String(ctx.from.id)];
      if(!f||!['youtubeFamilyQty','youtubeFamilyEmails'].includes(f.mode)||!r?.active||!r.creditAuthorized||f.submitting)return ctx.reply('Please reopen the YouTube order.');
      f.mode='youtubeFamilyEmails';f.step='emails';flows.set(ctx.from.id,f);return editResellerRich(ctx,youtubeFamilyEntryHtml(f));
    }
    if (['manage', 'add', 'list', 'assign', 'special', 'addusers', 'adduid'].includes(action) || action.startsWith('userpage:') || action.startsWith('adduser:') || action.startsWith('listpage:') || action.startsWith('profile:') || action.startsWith('detail:') || action.startsWith('toggle:') || action.startsWith('credit:')) { if (!await adminOnly(ctx)) return; }
    if(action==='support'){const r=data.resellers[String(ctx.from.id)];if(!r?.active)return ctx.reply('Active reseller access required.');flows.delete(ctx.from.id);flows.set(ctx.from.id,{mode:'ticket',step:'order'});await editResellerRich(ctx,'<h2>🛟 RESELLER SUPPORT</h2><p>Send the Order ID you need help with in your next Telegram message.</p><p><i>Telegram Rich Messages cannot collect free text directly, so the Order ID is entered in the next chat message.</i></p><p><tg-button type="callback_data" data="rs:menu" style="link">← BACK TO RESELLER MENU</tg-button></p>');return ctx.reply('যে Order ID নিয়ে সমস্যা, সেটি পাঠাও:');}
    if(action==='request')return beginDueClearance(ctx);
    if(action==='manage'){flows.delete(ctx.from.id);return editRichDirectory(ctx,managementHtml(),'Use /resellermanagement to reopen.');}
    if (action === 'add' || action === 'addusers' || action.startsWith('userpage:')) {
      const page = action.startsWith('userpage:') ? Math.max(0, Number(action.split(':')[1]) || 0) : 0;
      const html=addCandidatesHtml(page);
      return editRichDirectory(ctx,html,`ADD RESELLER\n${startedCustomerRows().length} eligible users. Use /resellermanagement to reopen.`);
    }
    if(action==='adduid'){flows.set(ctx.from.id,{mode:'reseller',step:'id'});return ctx.reply('Send the Telegram UID of the user. They must have started the bot at least once so EH Gameshop can notify them:');}
    if(action.startsWith('adduser:')){
      const id=action.split(':')[1];
      if(membership.registered(data.resellers?.[id]))return ctx.reply('This customer is already a reseller.');
      const candidate=startedCustomerRows().find(x=>x.id===id);
      if(!candidate)return ctx.reply('This user is not available in the registered user list.');
      let c=data.customers?.[id];
      if(!c){c=data.customers[id]={id,name:candidate.name||id,username:candidate.username||'',joinedAt:candidate.lastPurchase||new Date().toISOString(),active:true,lifetimePurchases:{}};await persist();}
      await addReseller(ctx,id,c.name||candidate.name||id,c.username||'');
      return editRichDirectory(ctx,addCandidatesHtml(0),'Customer was added. Refresh Add Reseller to see remaining eligible customers.');
    }
    if(action.startsWith('detail:')){const id=action.split(':')[1];return editRichDirectory(ctx,resellerDetailHtml(id,resellerPageFor(id,directoryMode(ctx))),'Reseller details are unavailable.');}
    if(action.startsWith('profile:')){
      const id=action.split(':')[1];
      if(!data.resellers?.[id])return ctx.reply('Reseller not found.');
      return sendRichDirectory(ctx,resellerDirectoryHtml(resellerPageFor(id,directoryMode(ctx)),directoryMode(ctx)),'Reseller directory is unavailable.');
    }
    if(action.startsWith('credit:')){
      const id=action.split(':')[1],r=data.resellers?.[id];if(!r)return ctx.reply('Reseller not found.');
      if(!membership.registered(r))return ctx.reply('Reseller removed. Register again first.');if(r.channel==="whatsapp_only"&&!r.active&&!r.creditAuthorized)return ctx.reply("Activate the account before enabling credit.");const previous={...r};const creditOff=membership.credit(r,!r.creditAuthorized,ctx.from.id);try{await saveData({strict:true});}catch(e){for(const k of Object.keys(r))delete r[k];Object.assign(r,previous);return ctx.reply('Credit change could not be saved.');}await refreshResellerAccess(id,r);await updateResellerGreeting(id,r);if(creditOff){const sent=await bot.__ehNotifyResellerMembership(id,'credit',r);if(!sent)await ctx.reply('Credit updated, but notification could not be sent.');}
      return editRichDirectory(ctx,resellerDirectoryHtml(resellerPageFor(id,directoryMode(ctx)),directoryMode(ctx)),'Credit status updated. Reopen Reseller List to refresh.');
    }
    if(action.startsWith('toggle:')){
      const id=action.split(':')[1],r=data.resellers?.[id];if(!r)return ctx.reply('Reseller not found.');
      if(!membership.registered(r))return ctx.reply('Reseller removed. Register again first.');const previous={...r};r.active=!r.active;r.statusUpdatedAt=new Date().toISOString();r.statusUpdatedBy=String(ctx.from.id);try{await saveData({strict:true});}catch(e){for(const k of Object.keys(r))delete r[k];Object.assign(r,previous);return ctx.reply('Account status could not be saved.');}await refreshResellerAccess(id,r);await updateResellerGreeting(id,r);
      return editRichDirectory(ctx,resellerDirectoryHtml(resellerPageFor(id,directoryMode(ctx)),directoryMode(ctx)),'Account status updated. Reopen Reseller List to refresh.');
    }
    if(action==='menu'){const r=data.resellers?.[String(ctx.from.id)];if(!r?.active)return ctx.answerCbQuery('Active reseller access required.',{show_alert:true});return editResellerRich(ctx,resellerMenuHtml(r));}
    if(action==='shop'){
      const r=data.resellers?.[String(ctx.from.id)];if(!r?.active)return ctx.answerCbQuery('Active reseller access required.',{show_alert:true});if(!r.creditAuthorized)return editResellerRich(ctx,`<h2>▦ RESELLER SHOP</h2><p>Credit purchasing is not enabled. Please contact EH Gameshop Admin.</p><p><tg-button type="callback_data" data="rs:menu" style="link">← BACK TO MENU</tg-button></p>`);
      const all=(getCatalog()||[]).filter(p=>p.active!==false&&Number(tierPrice(r,p.name,Number(p.price||0)))>0);
      const key=catalogStock.shopKey;
      const catalog=all.filter(p=>key(p)>=0);const categories=['Amazon Prime','Crunchyroll','YouTube Premium','VPN','Netflix'];flows.set(ctx.from.id,{mode:'resellerShop',step:'category',categories,catalog,quantity:1});return editResellerRich(ctx,resellerOrderCategoriesHtml(ctx));
    }
    if(action.startsWith('product:')){const f=flows.get(ctx.from.id);if(!f||f.mode!=='resellerShop')return ctx.answerCbQuery('Order session expired. Open /reseller again.',{show_alert:true});const p=f.items?.[Number(action.split(':')[1])];if(!p)return ctx.answerCbQuery('Package not found.',{show_alert:true});f.product=p;f.quantity=1;f.step='preview';flows.set(ctx.from.id,f);return editResellerRich(ctx,resellerQuantityHtml(f,data.resellers[String(ctx.from.id)]));}
    if(action==='qty:plus'||action==='qty:minus'){const f=flows.get(ctx.from.id);if(!f||f.mode!=='resellerShop'||!f.product)return ctx.answerCbQuery('Order session expired.',{show_alert:true});f.quantity=Math.max(1,Math.min(20,Number(f.quantity||1)+(action==='qty:plus'?1:-1)));flows.set(ctx.from.id,f);return editResellerRich(ctx,resellerQuantityHtml(f,data.resellers[String(ctx.from.id)]));}
    if(action==='cancel'){const r=data.resellers?.[String(ctx.from.id)];flows.delete(ctx.from.id);return editResellerRich(ctx,resellerMenuHtml(r||{name:'Reseller',active:false,creditAuthorized:false,id:String(ctx.from.id)}));}
    if(action==='confirm'){const f=flows.get(ctx.from.id),r=data.resellers?.[String(ctx.from.id)];if(!f||f.mode!=='resellerShop'||!f.product||!r?.active||!r.creditAuthorized)return ctx.answerCbQuery('Order session expired or credit access is disabled.',{show_alert:true});if(!placeOrder)return editResellerRich(ctx,'<h2>⚠️ ORDER UNAVAILABLE</h2><p>Telegram ordering is temporarily unavailable. Please contact Admin.</p>');const lockId=String(ctx.from.id);if(orderSubmitLocks.has(lockId))return ctx.reply('⧖ Order is processing.');orderSubmitLocks.add(lockId);try{if(f.extraProduct){const current=catalogStock.resolve(catalogStock.extraProducts(getCatalog()),catalogStock.token(f.product));if(!current||current.name!==f.product.name||String(current.package)!==String(f.product.package)||Number(current.durationDays)!==Number(f.product.durationDays)||Number(tierPrice(r,current.name,Number(current.price||0)))!==f.quotedUnit)throw Error('Catalog changed. Reopen /order to confirm the current product and price.');f.product=current;}const manual=String(f.product.name).toLowerCase()==='netflix';await editResellerRich(ctx,loadingHtml('PROCESSING ORDER'));const out=await placeOrder({resellerId:String(ctx.from.id),product:f.product,quantity:f.quantity,deliveryMode:manual?'Manual':'Auto',...(f.extraProduct?{catalogRef:catalogStock.token(f.product),quotedUnit:f.quotedUnit}:{})});flows.delete(ctx.from.id);if(out.order.deliveryMode==='Auto'){try{await ctx.deleteMessage();}catch{}return;}const delivery=out.delivery||[];const deliveredAll=delivery.length>0&&delivery.every(x=>x.delivered);const html=`<h2>✅ RESELLER ORDER CREATED</h2><table bordered compact><tr><th>ORDER ID</th><td><code>${safe(out.order.id)}</code></td></tr><tr><th>PRODUCT</th><td>${safe(productText(productLabel(f.product.name)))}</td></tr><tr><th>PACKAGE</th><td>${safe(f.product.package||f.product.duration||'Standard')}</td></tr><tr><th>QUANTITY</th><td>${Number(f.quantity)}</td></tr><tr><th>TOTAL DUE</th><td><b>${money(out.order.price)}</b></td></tr><tr><th>DELIVERY</th><td>${safe(out.order.deliveryMode||'Auto')} · ${delivery.filter(x=>x.delivered).length}/${out.order.items.length} delivered</td></tr><tr><th>CURRENT DUE</th><td><b>${money(out.due)}</b></td></tr></table><tg-button-row><tg-button type="callback_data" style="primary" data="rs:orders">MY ORDERS</tg-button><tg-button type="callback_data" data="rs:menu" style="link">MENU</tg-button></tg-button-row>`;const sent=await editResellerRich(ctx,html);if(sent?.chat?.id&&sent?.message_id){domain.trackTelegramMessage(out.order,{chatId:sent.chat.id,messageId:sent.message_id,kind:'order_status'});await persist();}return sent;}catch(e){return editResellerRich(ctx,`<h2>❌ ORDER NOT CREATED</h2><p>${safe(e.message)}</p><p><tg-button type="callback_data" data="rs:menu" style="link">BACK TO MENU</tg-button></p>`);}finally{orderSubmitLocks.delete(lockId);}}
    if(action==='ytrequests'){const r=data.resellers?.[String(ctx.from.id)];if(!r?.active)return ctx.answerCbQuery('Active reseller access required.',{show_alert:true});const list=(data.youtubeRequests||[]).filter(x=>String(x.resellerId||x.customerId)===String(ctx.from.id)).slice().reverse().slice(0,20);const rows=list.map(x=>`<tr><td><tg-button type="callback_data" style="link" data="rs:ytrequest:${safe(x.id)}">${safe(x.id)}</tg-button></td><td>${x.type==='family'?'FAMILY':'INDIVIDUAL'}</td><td>${(x.items||[]).length}</td><td>${safe(x.status||'Pending Review')}</td></tr>`).join('');return editResellerRich(ctx,`<h2>⎚ MY YOUTUBE REQUESTS</h2><table bordered compact><tr><th>REQUEST</th><th>TYPE</th><th>QTY</th><th>STATUS</th></tr>${rows||'<tr><td colspan="4">No YouTube requests yet.</td></tr>'}</table><p><tg-button type="callback_data" data="rs:menu" style="link">← Back</tg-button>&nbsp;&nbsp;·&nbsp;&nbsp;<tg-button type="callback_data" data="rs:ytrequests" style="link">↻ Refresh</tg-button></p>`);}
    if(action.startsWith('ytemail:')){const [,id,itemId]=action.split(':');const request=(data.youtubeRequests||[]).find(x=>x.id===id&&String(x.resellerId||x.customerId)===String(ctx.from.id));const item=request?.items?.find(x=>x.id===itemId);if(!request||!item)return ctx.answerCbQuery('YouTube email item not found.',{show_alert:true});if(Number(item.replacementCount||0)>=1)return ctx.answerCbQuery('Email change allowance already used.',{show_alert:true});flows.set(ctx.from.id,{mode:'youtubeEmailChange',requestId:id,itemId,step:'email'});return editResellerRich(ctx,`<h2>✉️ CHANGE YOUTUBE EMAIL</h2><p>Send the new email address supplied by your customer.</p><p>EH Gameshop does not provide a replacement account. Only the email address on this request will be updated.</p><p><tg-button type="callback_data" style="link" data="rs:ytrequest:${safe(id)}">← BACK</tg-button></p>`);}
    if(action.startsWith('ytrequest:')){const id=action.slice('ytrequest:'.length),request=(data.youtubeRequests||[]).find(x=>x.id===id&&String(x.resellerId||x.customerId)===String(ctx.from.id));if(!request)return ctx.answerCbQuery('YouTube request not found.',{show_alert:true});const rows=(request.items||[]).map((it,i)=>{const history=(it.history||[]).map(h=>`${safe(h.status||h.action)} · ${safe(formatDhaka(h.at))}`).join('<br/>')||'Submitted';const change=Number(it.replacementCount||0)<1?`<tg-button type="callback_data" style="primary" data="rs:ytemail:${safe(request.id)}:${safe(it.id)}">CHANGE EMAIL</tg-button>`:'<tg-button type="disabled">EMAIL CHANGE USED</tg-button>';return `<tr><td>${String(i+1).padStart(2,'0')} · <code>${safe(it.email)}</code><br/>${change}</td><td><b>${safe(it.status||'Pending Review')}</b><br/><i>${history}</i></td></tr>`;}).join('');return editResellerRich(ctx,`<h2>▶️ YOUTUBE REQUEST DETAILS</h2><table bordered compact><tr><th>REQUEST</th><td><code>${safe(request.id)}</code></td></tr><tr><th>TYPE</th><td>${request.type==='family'?'FAMILY INVITE':'INDIVIDUAL'}</td></tr><tr><th>OVERALL STATUS</th><td><b>${safe(request.status||'Pending Review')}</b></td></tr></table><table bordered compact><tr><th>EMAIL ITEM</th><th>STATUS TIMELINE</th></tr>${rows}</table><p>Use CHANGE EMAIL to submit a new email address supplied by you or your customer. EH Gameshop does not provide a replacement account.</p><p><tg-button type="callback_data" data="rs:ytrequests" style="link">← Back</tg-button>&nbsp;&nbsp;·&nbsp;&nbsp;<tg-button type="callback_data" data="rs:ytrequest:${safe(request.id)}" style="link">↻ Refresh</tg-button>&nbsp;&nbsp;·&nbsp;&nbsp;<tg-button type="callback_data" data="rs:menu" style="link">Menu</tg-button></p>`);}
    if(action==='orders'){const id=String(ctx.from.id);if(!access.panel(data.resellers?.[id]))return;return editResellerRich(ctx,resellerOrdersHtml(id));}
    if(action==='sales'){const id=String(ctx.from.id);if(!data.resellers?.[id]?.active)return;return editResellerRich(ctx,resellerPurchaseReportHtml(id));}
    if(action==='statement'){const rid=String(ctx.from.id);statementQueries.delete(statementKey(ctx,rid));return showLiveStatement(ctx,rid);}
    if(action==='support'){const r=data.resellers[String(ctx.from.id)];if(!r?.active)return ctx.reply('Active reseller access required.');flows.set(ctx.from.id,{mode:'ticket',step:'order'});return ctx.reply('🛟 SUPPORT TICKET\nযে Order ID নিয়ে সমস্যা, সেটি পাঠাও। Rich Message-এ সরাসরি free-text input নেওয়া যায় না, তাই এই উত্তরটি আলাদা Telegram message হিসেবে পাঠাতে হবে।');}
    if (action === 'list') {
      directoryModes.set(String(ctx.from.id),'recent');return editRichDirectory(ctx,resellerDirectoryHtml(0,'recent'),`RESELLER DIRECTORY\n${resellerRows().length} registered resellers. Rich Message view is unavailable.`);
    }
    if (action.startsWith('listpage:')) {
      const page=Math.max(0,Number(action.split(':')[1])||0);
      return editRichDirectory(ctx,resellerDirectoryHtml(page,directoryMode(ctx)),`RESELLER DIRECTORY\n${resellerRows().length} registered resellers. Rich Message view is unavailable.`);
    }
    if (action === 'assign') { flows.set(ctx.from.id, { mode: 'tier', step: 'id' }); return ctx.reply('Reseller Telegram ID পাঠাও:'); }
    if (action === 'special') { if(ctx.chat?.type!=='private')return; return rateResellerList(ctx); }
    if (action === 'search') { flows.set(ctx.from.id, { mode: 'search', step: 'query' }); return ctx.reply('Order ID, Ticket ID, Customer ID বা Account Email লিখে Search করো:'); }
    const r = data.resellers[String(ctx.from.id)];
    if (!r) return ctx.reply('Reseller profile পাওয়া যায়নি।');
    const reportScope=sandbox.preview(data,ctx.from.id),orders=finance.chargedOrders(reportScope,ctx.from.id),t=finance.financialSummary(reportScope,ctx.from.id);
    if (action === 'due') return ctx.reply(`💳 <b>TOTAL DUE</b>\nMonthly Purchase: ${money(t.monthly.sales)}\nMonthly Payments Received: ${money(t.monthly.received)}\n<b>Total Due: ${money(t.due)}</b>`, { parse_mode: 'HTML' });
    if (action === 'today') {
      const todayTotals=reportData.dailyReport(orders,t.today);const items=t.daily.products.map(x=>`${safe(x.product)} — ${x.quantity} / ${money(x.amount)}`).join('\n')||'No sales';
      if(renderPreview&&sendPreviewMessage){const out=renderPreview('report',{date:`Today · ${t.today}`,orders:t.daily.orders,sales:money(t.daily.sales),received:money(todayTotals.received),due:money(todayTotals.due),products:items,lastUpdated:formatDhakaReportStamp()});return sendPreviewMessage(ctx.chat.id,out);}
      return ctx.reply(`📊 <b>TODAY’S SALES</b> · ${t.today}\nOrders: ${t.daily.orders}\nTotal Amount: ${money(t.daily.sales)}\n\n${items}`, { parse_mode: 'HTML' });
    }
    const todayKey=t.today,[year,month]=todayKey.split('-').map(Number),monthly=reportData.monthlyReport(orders,year,month);
    const items=monthly.products.map(x=>`${safe(x.product)} — ${x.quantity} / ${money(x.amount)}`).join('\n')||'No purchases this month';
    if(renderPreview&&sendPreviewMessage){const out=renderPreview('report',{date:`This Month · ${todayKey.slice(0,7)}`,orders:monthly.orders,sales:money(monthly.sales),received:money(monthly.received),due:money(monthly.due),products:items,lastUpdated:formatDhakaReportStamp()});return sendPreviewMessage(ctx.chat.id,out);}
    return ctx.reply(`📊 <b>MONTHLY PURCHASE REPORT</b> · ${todayKey.slice(0,7)}\nOrders: ${monthly.orders}\nSales: ${money(monthly.sales)}\nReceived: ${money(monthly.received)}\nDue: ${money(monthly.due)}\n\n<b>PRODUCT BREAKDOWN</b>\n${items}\n\n<i>🕒 Last Updated: ${formatDhakaReportStamp()}</i>`, { parse_mode: 'HTML' });
  });

  bot.action('rs:spotify',async ctx=>{
    await ctx.answerCbQuery();const r=data.resellers?.[String(ctx.from.id)];if(ctx.chat?.type!=='private'||!r?.active||!r.creditAuthorized)return ctx.reply('Active reseller credit access required.');
    const list=catalogStock.extraProducts(getCatalog()).filter(p=>require('./lib/spotify-account-stock').isSpotify(p.name)&&!serviceDelivery.manual(p)&&Number(tierPrice(r,p.name,Number(p.price||0)))>0);
    const rows=list.map(p=>'<tg-button-row><tg-button type="callback_data" style="success" data="rs:extrapick:'+catalogStock.token(p)+'">'+safe(p.package||'Standard')+' · '+money(tierPrice(r,p.name,Number(p.price||0)))+'</tg-button></tg-button-row>').join('');
    return editResellerRich(ctx,'<h2>ᯤ Spotify</h2><p>Select a package.</p>'+(rows||'<p>No active Spotify package with a reseller price is configured. Contact Admin.</p>')+'<p><tg-button type="callback_data" style="link" data="rs:shop">← BACK TO PRODUCTS</tg-button></p>');
  });
  bot.action(/^rs:brand:(disney|gemini|canva|duolingo):(\d+)$/,async ctx=>{
    await ctx.answerCbQuery();const r=data.resellers?.[String(ctx.from.id)];if(ctx.chat?.type!=='private'||!r?.active||!r.creditAuthorized)return ctx.reply('Active reseller credit access required.');
    const brand=ctx.match[1],names={disney:'Disney+',gemini:'Gemini AI',canva:'Canva Pro',duolingo:'Duolingo'},style=productStyle(names[brand]);
    const list=catalogStock.extraProducts(getCatalog()).filter(p=>String(p.name||'').toLowerCase().includes(brand)&&Number(tierPrice(r,p.name,Number(p.price||0)))>0);
    const pg=catalogStock.page(list,Number(ctx.match[2]));
    const rows=pg.rows.map(p=>'<tg-button-row><tg-button type="callback_data" '+(style?'style="'+style+'" ':'')+'data="rs:extrapick:'+catalogStock.token(p)+'">'+safe(p.name)+' · '+safe(p.package||'Standard')+' · '+money(tierPrice(r,p.name,Number(p.price||0)))+'</tg-button></tg-button-row>').join('');
    const nav=(pg.current>0?'<tg-button type="callback_data" data="rs:brand:'+brand+':'+(pg.current-1)+'">← PREVIOUS</tg-button>':'')+(pg.current+1<pg.pages?'<tg-button type="callback_data" data="rs:brand:'+brand+':'+(pg.current+1)+'">NEXT →</tg-button>':'');
    return editResellerRich(ctx,'<h2>'+safe(productText(names[brand]))+'</h2><p>Choose a package.</p>'+(rows||'<p>No active package with a reseller price is configured. Contact Admin.</p>')+(nav?'<tg-button-row>'+nav+'</tg-button-row>':'')+'<p><tg-button type="callback_data" style="link" data="rs:shop">← BACK TO PRODUCTS</tg-button></p>');
  });
  bot.action(/^rs:featured:([a-f0-9]{24}):(\d+)$/,async ctx=>{
    await ctx.answerCbQuery();const r=data.resellers?.[String(ctx.from.id)];if(ctx.chat?.type!=='private'||!r?.active||!r.creditAuthorized)return ctx.reply('Active reseller credit access required.');
    const g=catalogStock.featuredGroups(getCatalog()).find(x=>x.ref===ctx.match[1]);if(!g)return ctx.reply('Product unavailable. Reopen /order.');
    const list=g.packages.filter(p=>Number(tierPrice(r,p.name,Number(p.price||0)))>0),pg=catalogStock.page(list,Number(ctx.match[2]));
    const rows=pg.rows.map(p=>'<tg-button-row><tg-button type="callback_data" style="primary" data="rs:extrapick:'+catalogStock.token(p)+'">'+safe(p.package||'Standard')+' · '+money(tierPrice(r,p.name,Number(p.price||0)))+'</tg-button></tg-button-row>').join('');
    const route='rs:featured:'+g.ref+':',nav=(pg.current>0?'<tg-button type="callback_data" data="'+route+(pg.current-1)+'">‹ PREV</tg-button>':'')+(pg.current+1<pg.pages?'<tg-button type="callback_data" data="'+route+(pg.current+1)+'">NEXT ›</tg-button>':'');
    return editResellerRich(ctx,'<h2>'+safe(g.name)+'</h2><p>Choose your package.</p>'+(rows||'<p>No active package.</p>')+(nav?'<tg-button-row>'+nav+'</tg-button-row>':'')+'<p><tg-button type="callback_data" style="link" data="rs:shop">← BACK TO PRODUCTS</tg-button></p>');
  });
  bot.action(/^rs:extra:(\d+)$/,async ctx=>{
    await ctx.answerCbQuery();const r=data.resellers?.[String(ctx.from.id)];if(!r?.active||!r.creditAuthorized)return ctx.reply('Active reseller credit access required.');
    const catalog=getCatalog(),featured=new Set(catalogStock.featuredGroups(catalog).flatMap(g=>g.packages.map(catalogStock.token)));const list=catalogStock.extraProducts(catalog).filter(p=>!featured.has(catalogStock.token(p))&&Number(tierPrice(r,p.name,Number(p.price||0)))>0);
    const pg=catalogStock.page(list,Number(ctx.match[1]));
    const rows=pg.rows.map(p=>'<tg-button-row><tg-button type="callback_data" '+(productStyle(p.name)?'style="'+productStyle(p.name)+'" ':'')+'data="rs:extrapick:'+catalogStock.token(p)+'">'+safe(productText(p.name))+' · '+safe(p.package||'Standard')+' · '+money(tierPrice(r,p.name,Number(p.price||0)))+'</tg-button></tg-button-row>').join('');
    const nav=(pg.current>0?'<tg-button type="callback_data" data="rs:extra:'+(pg.current-1)+'">← PREVIOUS</tg-button>':'')+(pg.current+1<pg.pages?'<tg-button type="callback_data" data="rs:extra:'+(pg.current+1)+'">NEXT →</tg-button>':'');
    return editResellerRich(ctx,'<h2>📦 OTHER PRODUCTS</h2><p>Choose a product and package · Page '+(pg.current+1)+' / '+pg.pages+'</p>'+(rows||'<p>No additional products with an active price.</p>')+(nav?'<tg-button-row>'+nav+'</tg-button-row>':'')+'<p><tg-button type="callback_data" style="link" data="rs:shop">← BACK TO PRODUCTS</tg-button></p>');
  });
  bot.action(/^rs:extrapick:([a-f0-9]{24})$/,async ctx=>{
    await ctx.answerCbQuery();const r=data.resellers?.[String(ctx.from.id)];if(!r?.active||!r.creditAuthorized)return ctx.reply('Active reseller credit access required.');
    const p=catalogStock.resolve(catalogStock.extraProducts(getCatalog()),ctx.match[1]);if(!p||!(Number(tierPrice(r,p.name,Number(p.price||0)))>0))return ctx.reply('Product unavailable. Reopen /order.');
    const f={mode:'resellerShop',step:'preview',product:{...p},quantity:1,extraProduct:true,quotedUnit:Number(tierPrice(r,p.name,Number(p.price||0)))};if(serviceDelivery.resellerManual(p)){if(sandbox.isOwner(ctx.from.id))return ctx.reply('Live service ordering is disabled for Sandbox.');f.mode='resellerServiceTarget';f.token=randomBytes(8).toString('hex');flows.set(ctx.from.id,f);return editResellerRich(ctx,`<h2>✉️ ${safe(p.name.toUpperCase())}</h2><table bordered compact><tr><th>PACKAGE</th><td>${safe(p.package||'Standard')}</td></tr><tr><th>PRICE</th><td>${money(f.quotedUnit)}</td></tr></table><blockquote>Send ${p.fulfillmentType==='invite'?'your customer’s invitation email':'your customer’s account email / username'} in the chat below. Never send passwords or OTPs.</blockquote><p><tg-button type="callback_data" style="danger" data="rs:cancel">CANCEL</tg-button></p>`);}flows.set(ctx.from.id,f);return editResellerRich(ctx,resellerQuantityHtml(f,r));
  });
  bot.action(/^rs:svcconfirm:([a-f0-9]{16})$/,async ctx=>{
    await ctx.answerCbQuery();const f=flows.get(ctx.from.id),r=data.resellers?.[String(ctx.from.id)];if(ctx.chat?.type!=='private'||!r?.active||!r.creditAuthorized||f?.mode!=='resellerServicePreview'||f.token!==ctx.match[1]||f.submitting||!placeOrder)return ctx.reply('Order session expired or already submitted. Check My Orders.');
    f.submitting=true;
    try{const out=await placeOrder({resellerId:String(ctx.from.id),product:f.product,quantity:1,deliveryMode:'Manual',catalogRef:catalogStock.token(f.product),quotedUnit:f.quotedUnit,serviceTarget:f.serviceTarget});flows.delete(ctx.from.id);const sent=await editResellerRich(ctx,`<h2>✅ SERVICE ORDER SUBMITTED</h2><table bordered compact><tr><th>ORDER ID</th><td><code>${safe(out.order.id)}</code></td></tr><tr><th>PRODUCT</th><td>${safe(f.product.name)}</td></tr><tr><th>ACCOUNT / EMAIL</th><td><code>${safe(f.serviceTarget)}</code></td></tr><tr><th>PAYMENT</th><td>${money(out.order.price)} · Due</td></tr><tr><th>STATUS</th><td>MANUAL DELIVERY</td></tr><tr><th>CURRENT DUE</th><td><b>${money(out.due)}</b></td></tr></table><p>Admin will complete the service and notify you. No stock account is needed.</p><tg-button-row><tg-button type="callback_data" style="primary" data="rs:orders">MY ORDERS</tg-button></tg-button-row>`);if(sent?.chat?.id&&sent?.message_id){domain.trackTelegramMessage(out.order,{chatId:sent.chat.id,messageId:sent.message_id,kind:'order_status'});await persist();}return sent;}catch(e){flows.delete(ctx.from.id);return ctx.reply('Order status: '+e.message+' Check My Orders before retrying.');}
  });
  bot.action(/^rs:cat:(\d+)$/,async ctx=>{await ctx.answerCbQuery();const f=flows.get(ctx.from.id),r=data.resellers?.[String(ctx.from.id)];if(!f||f.mode!=='resellerShop'||!r?.active)return ctx.answerCbQuery('Please reopen /reseller.',{show_alert:true});const category=f.categories[Number(ctx.match[1])];if(!category)return ctx.answerCbQuery('Category not found.',{show_alert:true});if(category==='YouTube Premium'){const youtubeProduct=f.catalog.find(p=>String(p.name||'').toLowerCase().includes('youtube'));if(!youtubeProduct)return editResellerRich(ctx,`<h2>⎚ YouTube</h2><p>No active YouTube reseller price is configured. Please contact Admin.</p><p><tg-button type="callback_data" data="rs:shop" style="link">← BACK TO PRODUCTS</tg-button></p>`);f.youtubeProduct=youtubeProduct;flows.set(ctx.from.id,f);return editResellerRich(ctx,`<h2>⎚ YouTube</h2><p>One-month service · Choose the service type.</p><p>Unit price · <b>${money(tierPrice(r,youtubeProduct.name,Number(youtubeProduct.price||0)))}</b></p><tg-button-row><tg-button type="callback_data" style="primary" data="rs:youtube:individual">👤 INDIVIDUAL</tg-button><tg-button type="callback_data" style="primary" data="rs:youtube:family">👨‍👩‍👧 FAMILY INVITE</tg-button></tg-button-row><p><tg-button type="callback_data" data="rs:shop" style="link">← BACK TO PRODUCTS</tg-button></p>`);}if(category==='VPN'&&vpnCatalog.hasBrandCatalog(data)){const brands=vpnCatalog.listBrands(data).filter(x=>x.packages.length),legacy=vpnCatalog.legacyPackages(data);f.category='VPN';f.step='vpnBrand';flows.set(ctx.from.id,f);const brandRows=brands.map(x=>`<tg-button-row><tg-button type="callback_data" ${x.style?`style="${x.style}" `:''}data="rs:vpnb:${safe(x.brand.id)}">🛡️ ${safe(x.brand.name)}</tg-button></tg-button-row>`).join('')+(legacy.length?`<tg-button-row><tg-button type="callback_data" data="rs:vpnb:_other">🛡️ OTHER VPN</tg-button></tg-button-row>`:'');return editResellerRich(ctx,`<h2>⚿ VPN</h2><p>Choose a VPN.</p>${brandRows}<p><tg-button type="callback_data" data="rs:shop" style="link">← BACK TO PRODUCTS</tg-button></p>`);}
const key=category==='Amazon Prime'?'prime':category==='Crunchyroll'?'crunchy':category==='Netflix'?'netflix':'vpn';const items=f.catalog.filter(p=>{const n=String(p.name||'').toLowerCase();return key==='prime'?(n.includes('prime')||n.includes('amazon')):key==='crunchy'?n.includes('crunchy'):key==='netflix'?n==='netflix':catalogStock.shopKey(p)===3;});if(!items.length)return editResellerRich(ctx,`<h2>${safe(category)}</h2><p>No active packages found for this product. Contact Admin to add a package and reseller price.</p><p><tg-button type="callback_data" data="rs:shop" style="link">← BACK</tg-button></p>`);f.items=items;f.category=category;f.step='packages';flows.set(ctx.from.id,f);const packageStyle=category==='Crunchyroll'?'':category==='VPN'?'success':category==='YouTube Premium'?'danger':'primary';const rows=items.map((p,i)=>`<tg-button-row><tg-button type="callback_data" ${packageStyle?`style="${packageStyle}"`:''} data="rs:product:${i}">${safe(p.package||p.duration||'Standard')} · ${money(tierPrice(r,p.name,Number(p.price||0)))}</tg-button></tg-button-row>`).join('');return editResellerRich(ctx,`<h2>📦 ${safe(category)}</h2><p>Select a package / plan.</p>${rows}<p><tg-button type="callback_data" data="rs:shop" style="link">← BACK TO PRODUCTS</tg-button></p>`);});

  bot.action(/^rs:vpnb:(.+)$/,async ctx=>{await ctx.answerCbQuery();const f=flows.get(ctx.from.id),r=data.resellers?.[String(ctx.from.id)];if(!f||f.mode!=='resellerShop'||!r?.active)return ctx.answerCbQuery('Please reopen /reseller.',{show_alert:true});const ref=ctx.match[1];let title='OTHER VPN',style='',items;if(ref==='_other')items=vpnCatalog.legacyPackages(data);else{const entry=vpnCatalog.listBrands(data).find(x=>x.brand.id===ref);if(!entry)return ctx.answerCbQuery('This VPN is no longer available.',{show_alert:true});title=entry.brand.name;style=entry.style;items=entry.packages;}const back=Math.max(0,(f.categories||[]).indexOf('VPN'));if(!items.length)return editResellerRich(ctx,`<h2>🛡️ ${safe(title)}</h2><p>No active package for this VPN right now. Contact Admin.</p><p><tg-button type=\"callback_data\" data=\"rs:cat:${back}\" style=\"link\">← BACK TO VPN LIST</tg-button></p>`);f.items=items;f.category='VPN';f.step='packages';flows.set(ctx.from.id,f);const rows=items.map((p,i)=>`<tg-button-row><tg-button type=\"callback_data\" ${style?`style=\"${style}\" `:''}data=\"rs:product:${i}\">${safe(p.package||'Standard')} · ${money(tierPrice(r,p.name,Number(p.price||0)))}</tg-button></tg-button-row>`).join('');return editResellerRich(ctx,`<h2>🛡️ ${safe(title)}</h2><p>Choose a package. Price shown is your reseller price.</p>${rows}<p><tg-button type=\"callback_data\" data=\"rs:cat:${back}\" style=\"link\">← BACK TO VPN LIST</tg-button></p>`);});

  bot.on('text', async (ctx, next) => {
    const f = flows.get(ctx.from.id);
    const input = String(ctx.message.text || '').trim();
    if (!f) {
      if(ctx.chat?.type==='private'&&!isAdmin(ctx)&&!sandbox.isOwner(ctx.from.id)&&data.resellers?.[String(ctx.from.id)]?.active&&data.resellers?.[String(ctx.from.id)]?.creditAuthorized&&dueService.knownReceipt(data,input))return submitTrx(ctx,input);
      if(ctx.chat?.type!=='private'||isAdmin(ctx)||!data.resellers?.[String(ctx.from.id)]?.active||!/^(?:EHG-|EH-|YT(?:P)?-?|ORDER-)[A-Za-z0-9-]+$/i.test(input))return next();
      const order=supportLinks.ownedOrder(data,input,ctx.from.id);
      if(!order||!/^[A-Za-z0-9_-]{1,45}$/.test(String(order.id)))return supportLinks.sendView(ctx.telegram,ctx.chat.id,supportLinks.unavailable());
      return showSupport(ctx,order);
    }
    if (input.startsWith('/')) return next();
    if(f.mode==='gmailMetadataEmail'){
      flows.delete(ctx.from.id);
      if(!mailAllowed(ctx))return;
      const uid=String(ctx.from.id),email=input.trim().toLowerCase();
      const nav=Markup.inlineKeyboard([[styledCallback('CHECK EMAIL','rs:mailstatus','primary')],[styledCallback('BACK TO MENU','rs:menu','primary')]]);
      if(!gmailMetadata.permitted(data,uid,email))return ctx.reply('Email Status unavailable for this account.',nav);
      const config=gmailMetadata.configuration(process.env,email);
      if(!config)return ctx.reply('Email Status is not configured for this account.',nav);
      const release=mailCooldown(uid,email);
      if(!release)return ctx.reply('Please try again in 30 seconds.',nav);
      try{
        const result=await gmailMetadata.latestMetadata(config);
        if(!mailAllowed(ctx)||!gmailMetadata.permitted(data,uid,email))return ctx.reply('Email Status unavailable for this account.',nav);
        if(!result)return ctx.reply('EMAIL STATUS\nNo approved matching notification in the last 24 hours.',nav);
        return ctx.reply('EMAIL STATUS\nSender: '+result.sender+'\nSubject: '+result.subject+'\nReceived: '+formatDhakaReportStamp(result.receivedAt),{...nav,protect_content:true});
      }catch{return ctx.reply('Email Status temporarily unavailable. Contact Admin if this continues.',nav);}
      finally{release();}
    }
    if(f.mode==='loginSupportEmail'){
      const id=String(ctx.from.id);
      if(ctx.chat?.type!=='private'||isAdmin(ctx)||!access.panel(data.resellers?.[id])){flows.delete(ctx.from.id);return next();}
      const matches=loginSupport.findOrders(data,id,input);
      if(!matches.length)return ctx.reply('No active delivered order matches this email. Check the email or use Support.');
      flows.delete(ctx.from.id);
      if(matches.length===1)return showSupport(ctx,matches[0]);
      return ctx.reply('Select an order for login assistance:',Markup.inlineKeyboard(matches.slice(0,20).map(o=>[styledCallback(String(o.id),'rs:loginorder:'+o.id,'primary')])));
    }
    if(f.mode==='dueManagement'){if(!await adjustmentAdmin(ctx))return;if(f.step==='amount'){if(!/^\d+(?:\.\d{1,2})?$/.test(input))return ctx.reply('Enter a valid amount.');f.amount=Number(input);if(f.operation==='advance_reduce'){f.reason='Balance correction';return duePreview(ctx,f);}return dueReasons(ctx,f);}if(f.step==='tx'){f.tx=input.toUpperCase()==='SKIP'?'':input;return duePreview(ctx,f);}return ctx.reply('Use the adjustment buttons.');}
    if(f.mode==='resellerServiceTarget'){
      const r=data.resellers?.[String(ctx.from.id)];if(ctx.chat?.type!=='private'||!r?.active||!r.creditAuthorized){flows.delete(ctx.from.id);return ctx.reply('Active reseller credit access required.');}
      try{f.serviceTarget=serviceDelivery.target(f.product,input,1);}catch(e){return ctx.reply(e.message);}
      f.mode='resellerServicePreview';return editResellerRich(ctx,`<h2>🧾 ORDER PREVIEW</h2><table bordered compact><tr><th>PRODUCT</th><td>${safe(f.product.name)}</td></tr><tr><th>PACKAGE</th><td>${safe(f.product.package||'Standard')}</td></tr><tr><th>ACCOUNT / EMAIL</th><td><code>${safe(f.serviceTarget)}</code></td></tr><tr><th>TOTAL DUE</th><td><b>${money(f.quotedUnit)}</b></td></tr><tr><th>DELIVERY</th><td>Manual</td></tr></table><tg-button-row><tg-button type="callback_data" style="success" data="rs:svcconfirm:${f.token}">CONFIRM ORDER</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="danger" data="rs:cancel">CANCEL</tg-button></tg-button-row>`);
    }
    if(f.mode==='resellerServicePreview')return ctx.reply('Use CONFIRM ORDER or CANCEL on the preview.');
    if(f.mode==='productRequest'){if(ctx.chat?.type!=='private'||!data.resellers?.[String(ctx.from.id)]?.active){flows.delete(ctx.from.id);return;}if(!submitProductRequest)return ctx.reply('Product request service unavailable.');try{const result=await submitProductRequest(String(ctx.from.id),input);flows.delete(ctx.from.id);return ctx.reply((result.created?'✅ Request submitted: ':'Already requested: ')+result.request.name+' · '+result.request.id+'\nYou will be notified when matching stock is available. No amount charged.');}catch(e){return ctx.reply(e.message);}}
    if(f.mode==='youtubeFamilyEmails'||f.mode==='youtubeIndividualEmail'){
      if(ctx.chat?.type!=='private')return next();
      if(f.submitting)return ctx.reply('Your request is being submitted.');
      const r=data.resellers?.[String(ctx.from.id)];if(!r?.active||!r.creditAuthorized){flows.delete(ctx.from.id);return ctx.reply('Active reseller credit access is required.');}
      if(!submitYoutubeRequest)return ctx.reply('YouTube request service is unavailable. Please contact Admin.');
      try{
        const emails=f.mode==='youtubeFamilyEmails'?input.split(/[\n,;]+/).map(x=>x.trim()).filter(Boolean):null;
        if(f.mode==='youtubeFamilyEmails'&&emails.length!==Number(f.quantity||1))return ctx.reply(`তুমি ${emails.length}টি Email দিয়েছ। Quantity ${f.quantity}; ঠিক ${f.quantity}টি Email আলাদা লাইনে পাঠাও:`);
        f.submitting=true;
        const parent=await submitYoutubeRequest({resellerId:String(ctx.from.id),type:f.mode==='youtubeFamilyEmails'?'family':'individual',emails,email:f.mode==='youtubeIndividualEmail'?input:undefined,product:f.youtubeProduct});
        flows.delete(ctx.from.id);const itemRows=(parent.items||[]).map((it,i)=>`<tr><td>${String(i+1).padStart(2,'0')}</td><td>${safe(it.email)}</td><td>${safe(String(it.status||'Pending Review').toUpperCase())}</td></tr>`).join('');
        return editResellerRich(ctx,`<h2>✅ YOUTUBE REQUEST SUBMITTED</h2><table bordered compact><tr><th>REQUEST ID</th><td><code>${safe(parent.id)}</code></td></tr><tr><th>TYPE</th><td>${parent.type==='family'?'FAMILY INVITE':'INDIVIDUAL'}</td></tr><tr><th>QUANTITY</th><td>${parent.items.length}</td></tr><tr><th>STATUS</th><td><b>${safe(String(parent.status||'Pending Review').toUpperCase())}</b></td></tr><tr><th>MODE</th><td>${parent.deliveryMode==='Auto'?'<b>AUTO</b>':'MANUAL'}</td></tr><tr><th>TOTAL DUE</th><td><b>${money(parent.price||0)}</b></td></tr></table><h3>EMAIL ITEMS</h3><table bordered compact><tr><th>SL</th><th>EMAIL</th><th>STATUS</th></tr>${itemRows}</table>${parent.type==='individual'?activationHandoffHtml(parent,{heading:false}):(parent.deliveryMode==='Auto'?'<p>Automatic Family Invite enabled. Delivery starts when the Worker and a Family slot are available. Exceptions go to Admin review.</p>':'<p>Admin will review and process each email item manually.</p>')}<tg-button-row><tg-button type="callback_data" data="rs:menu" style="primary">RESELLER MENU</tg-button></tg-button-row>`);
      }catch(e){f.submitting=false;console.error('YouTube reseller email submission failed:',e.stack||e.message);if(f.mode==='youtubeFamilyEmails'&&flows.get(ctx.from.id)===f)return ctx.reply('Email not accepted: '+String(e.message||'Email validation failed.')+'\nCheck the quantity and send the corrected emails.');return editResellerRich(ctx,`<h2>⚠️ EMAIL NOT ACCEPTED</h2><p>${safe(e.message||'Email validation failed.')}</p><p>তথ্য ঠিক করে আবার Email পাঠাও।</p><p><tg-button type="callback_data" style="link" data="rs:youtube:back">← BACK</tg-button></p>`);}
    }
    if (f.mode === 'ticket') {
      if(ctx.chat?.type!=='private')return next();
      if(f.step==='order'){
        const order=supportLinks.ownedOrder(data,input,ctx.from.id);
        if(!order)return supportLinks.sendView(ctx.telegram,ctx.chat.id,supportLinks.unavailable());
        flows.delete(ctx.from.id);
        return showSupport(ctx,order);
      }
      if(f.step==='issue'){
        const order=supportLinks.ownedOrder(data,f.orderId,ctx.from.id);
        if(!order){flows.delete(ctx.from.id);return supportLinks.sendView(ctx.telegram,ctx.chat.id,supportLinks.unavailable());}
        if(!input||input.length>2000)return ctx.reply('⚠️ <b>ISSUE DESCRIPTION</b>\n<blockquote>সমস্যাটি ১–২০০০ অক্ষরের মধ্যে লিখো।</blockquote>',{parse_mode:'HTML'});
        return submitSupport(ctx,order,input,'issue',f.messageId);
      }
    }
    if(f.mode==='youtubeEmailChange'&&f.step==='email'){const email=input.trim().toLowerCase();const parent=(data.youtubeRequests||[]).find(x=>x.id===f.requestId&&String(x.resellerId||x.customerId)===String(ctx.from.id));const item=parent?.items?.find(x=>x.id===f.itemId);if(!parent||!item){flows.delete(ctx.from.id);return ctx.reply('YouTube request is no longer available.');}try{youtubeRequests.replaceYoutubeItem(item,email,'New email supplied by reseller/customer',String(ctx.from.id));parent.status='In Progress';parent.updatedAt=item.replacedAt;await persist();const adminHtml=`<h2>✉️ YOUTUBE EMAIL CHANGED</h2><table bordered compact><tr><th>REQUEST</th><td><code>${safe(parent.id)}</code></td></tr><tr><th>RESELLER</th><td>${safe(parent.customerName||parent.resellerId)}</td></tr><tr><th>TYPE</th><td>${parent.type==='family'?'FAMILY INVITE':'INDIVIDUAL'}</td></tr><tr><th>NEW EMAIL</th><td><code>${safe(item.email)}</code></td></tr><tr><th>STATUS</th><td>PENDING REVIEW</td></tr></table><tg-button-row><tg-button type="callback_data" style="primary" data="ytadm:item:${safe(parent.id)}:${safe(item.id)}">UPDATE REQUEST</tg-button></tg-button-row>`;for(const adminId of (process.env.ADMIN_IDS||'').split(/[ ,]+/).filter(Boolean)){try{await bot.telegram.callApi('sendRichMessage',{chat_id:Number(adminId),rich_message:{html:adminHtml}});}catch(e){console.error('YouTube replacement Admin notification failed:',parent.id,e.message);}}flows.delete(ctx.from.id);return ctx.reply(`✅ New email submitted for Admin review.\nRequest: ${safe(parent.id)}\nNew email: ${safe(item.email)}\nEmail change allowance: 1/1`);}catch(e){return ctx.reply(`❌ ${safe(e.message)}\nPlease send a valid new email address or /cancel.`);}}
    if(f.mode==='dueRequest'){
      if(ctx.chat?.type!=='private'||sandbox.isOwner(ctx.from.id))return next();
      if(f.submitting)return ctx.reply('Payment verification already in progress.');
      f.submitting=true;try{return await submitTrx(ctx,input);}finally{f.submitting=false;}
    }
    if (f.mode === 'reseller') {
      if (f.step === 'id') { if (!/^\d{5,20}$/.test(input)) return ctx.reply('Send a valid numeric Telegram UID:'); const c=data.customers?.[input];if(!c)return ctx.reply('This user has not started EH Gameshop yet. Ask them to press /start, then add them from Started Users or send their UID again.');return addReseller(ctx,input,c.name||input,c.username||''); }
    }
    if (f.mode === 'tier') {
      if (f.step === 'id') { if (!data.resellers[input]) return ctx.reply('Reseller পাওয়া যায়নি। আগে Add Reseller করো:'); f.id = input; f.step = 'tier'; return ctx.reply('Tier লিখো: Rate 1, Rate 2 অথবা Rate 3'); }
      if (f.step === 'tier') { if(!membership.registered(data.resellers[f.id]))return ctx.reply('Reseller removed.'); if (!['Rate 1', 'Rate 2', 'Rate 3'].includes(input)) return ctx.reply('শুধু Rate 1, Rate 2 অথবা Rate 3 লিখো:'); data.resellers[f.id].tier = input; persist(); flows.delete(ctx.from.id); return ctx.reply(`✅ ${f.id}-এর Tier ${input} করা হয়েছে।`); }
    }
    if(f.mode==='priceAdjustment'){
      if(!await adjustmentAdmin(ctx)){flows.delete(ctx.from.id);return;}
      if(f.step!=='price')return ctx.reply('Use the selection or confirmation button.');
      if(!/^\d+(?:\.\d{1,2})?$/.test(input))return ctx.reply('Enter a valid lower price, e.g. 50.');
      try{f.quote=resellerAdmin.quoteAdjustment(data,f.rid,f.order,f.group,Number(input));}catch(e){return ctx.reply(safe(e.message),{parse_mode:'HTML'});}
      f.step='confirm';const q=f.quote;
      return ctx.reply('💵 <b>CONFIRM PRICE ADJUSTMENT</b>\n\nOrder: <code>'+safe(q.id)+'</code>\n'+safe(q.group.product)+' ×'+q.group.ids.length+'\nUnit price: '+money(q.group.unit)+' → <b>'+money(q.newPrice)+'</b>\nOrder total: '+money(q.oldTotal)+' → '+money(q.newTotal)+'\nDue reduction: <b>'+money(q.reduction)+'</b>\nNew outstanding due: '+money(q.dueAfter)+'\n\nNo cash refund. Future rates stay unchanged.',adjustmentKeyboard([[styledCallback('Confirm adjustment','ra:confirm:'+f.token,'success')],[styledCallback('Cancel','ra:open:'+f.rid,'danger')]]));
    }
    if(f.mode==='specialRate'){
      if(!await adminOnly(ctx)||ctx.chat?.type!=='private'){flows.delete(ctx.from.id);return;}
      if(f.step!=='price')return ctx.reply('Select a product button first.');
      if(f.saving)return ctx.reply('Rate is being saved.');
      const r=data.resellers?.[f.id],p=rateProducts().find(x=>x.name===f.product);
      if(!r||!p){flows.delete(ctx.from.id);return ctx.reply('Reseller or product is no longer available. Reopen Special Product Rate.');}
      const reset=input.toUpperCase()==='RESET',n=Number(input);
      if(!reset&&(!/^\d+(?:\.\d{1,2})?$/.test(input)||!Number.isFinite(n)||n<=0||n>1000000))return ctx.reply('Enter a positive price (maximum 2 decimal places), or RESET.');
      const before=r.specialPrices||{},updated={...before};
      if(reset)delete updated[p.name];else Object.defineProperty(updated,p.name,{value:n,writable:true,enumerable:true,configurable:true});
      f.saving=true;r.specialPrices=updated;
      try{await saveData({strict:true});}catch(e){if(r.specialPrices===updated)r.specialPrices=before;f.saving=false;return ctx.reply('Rate could not be saved. Please retry.');}
      flows.delete(ctx.from.id);
      await ctx.reply('✅ <b>RATE SAVED</b>\n'+safe(r.name||f.id)+' · '+safe(p.name)+'\nNew rate: <b>'+money(tierPrice(r,p.name,p.price))+'</b>\nFuture orders only. Existing orders and due unchanged.',{parse_mode:'HTML'});
      return rateScreen(ctx,f.id,f.page);
    }
    if (f.mode === 'search') {
      const q = input.toLowerCase(); const visibleOrders = isAdmin(ctx) ? (data.orders || []) : resellerOrders(data,ctx.from.id); const unified=require('./lib/unified-order-search'); const orders=unified.search(visibleOrders,unified.youtubeOrders(data,ctx.from.id,isAdmin(ctx)),q);
      const visibleTickets = isAdmin(ctx) ? (data.tickets || []) : (data.tickets || []).filter(t => String(t.customerId)===String(ctx.from.id)); const tickets = visibleTickets.filter(t => [t.id, t.orderId, t.customerName, t.customerId, t.issue].some(v => String(v || '').toLowerCase().includes(q)));
      flows.delete(ctx.from.id);
      return ctx.reply(`🔎 <b>SEARCH RESULTS</b>\n\n<b>Orders</b>\n${orders.map(o => `${safe(o.orderCode || o.id)} · ${safe(o.productName || o.product)} · ${safe(o.status||'Pending')} · ${money(o.price)}`).join('\n') || 'No orders'}\n\n<b>Tickets</b>\n${tickets.map(t => `${safe(t.id)} · Order ${safe(t.orderId)} · ${safe(t.status)}\n${safe(t.issue)}`).join('\n') || 'No tickets'}`, { parse_mode: 'HTML' });
    }
    return next();
  });

  bot.action(/^duepay:(confirm|reject):(DCR-\d+)$/,async ctx=>{await ctx.answerCbQuery();if(!await adminOnly(ctx))return;const [,action,id]=ctx.match;const r=(data.dueClearanceRequests||[]).find(x=>x.id===id);if(!r)return ctx.reply('Payment request not found.');if(ctx.callbackQuery?.message?.chat?.id&&ctx.callbackQuery?.message?.message_id)domain.trackTelegramMessage(r,{chatId:ctx.callbackQuery.message.chat.id,messageId:ctx.callbackQuery.message.message_id,kind:'admin_due_review'});if(r.status!=='Pending'){await updateDueRequestMessages(r);return;}if(require('./lib/reseller-due-payment').awaitingAuto(r))return ctx.reply('Automatic verification is in progress.');if(action==='confirm'){if(r.transactionOnly)return ctx.reply('Verify the actual incoming SMS in SMS Activity before confirming.');try{require('./lib/sms-activity').assertUnusedPayment(data,r,'reseller_due');r.previousDue=domain.dueForReseller(data,r.resellerId);const row=domain.settleResellerDue(data,r.resellerId,r.amount,{transactionId:r.transactionId,paymentMethod:r.paymentMethod,confirmedBy:String(ctx.from.id),requestId:r.id});r.status='Confirmed';r.confirmedAt=new Date().toISOString();r.confirmedBy=String(ctx.from.id);r.ledgerId=row.id;r.remainingDue=domain.dueForReseller(data,r.resellerId);await persist();await updateDueRequestMessages(r);return;}catch(e){return ctx.reply(`❌ Cannot confirm: ${safe(e.message)}`,{parse_mode:'HTML'});}}r.status='Rejected';r.rejectedAt=new Date().toISOString();r.rejectedBy=String(ctx.from.id);r.adminNote='Payment could not be verified';await persist();await updateDueRequestMessages(r);return;});

  supportLinks.registerAdmin(bot,{data,isAdmin});
  bot.action(/^ticket:(reply|hold|resolve|reopen):(EH-\d+)$/, async ctx => {
    await ctx.answerCbQuery(); if (!await adminOnly(ctx)) return;
    const [, action, id] = ctx.match; const ticket = (data.tickets || []).find(t => t.id === id); if (!ticket) return ctx.reply('Ticket পাওয়া যায়নি।');
    if (action === 'reply') { flows.set(ctx.from.id, { mode: 'ticketReply', ticketId: id }); return ctx.reply(`Ticket ${id}-এর Reply লিখো:`); }
    ticket.status = action === 'hold' ? 'Hold' : action === 'resolve' ? 'Resolved' : 'Reopened'; ticket.updatedAt = new Date().toISOString(); if(action==='hold'){ticket.reviewAt=new Date(Date.now()+2*60*60*1000).toISOString();ticket.holdReminderSent=false;} else {ticket.reviewAt=null;ticket.holdReminderSent=false;} persist();
    try { await bot.telegram.sendMessage(Number(ticket.customerId), `🛟 Support Ticket ${id}\nআপনার Ticket Status: ${ticket.status}${action === 'hold' ? '\nAdmin আপনার বিষয়টি পর্যালোচনা করবেন।' : ''}`); } catch { /* customer may have blocked bot */ }
    return ctx.reply(`Ticket ${id}: ${ticket.status}`);
  });


  bot.on('text', async (ctx, next) => {
    const f = flows.get(ctx.from.id); if (!f || f.mode !== 'ticketReply') return next();
    const ticket = (data.tickets || []).find(t => t.id === f.ticketId); flows.delete(ctx.from.id); if (!ticket) return ctx.reply('Ticket পাওয়া যায়নি।');
    const text = String(ctx.message.text || ''); ticket.messages.push({ from: String(ctx.from.id), text, at: new Date().toISOString() }); persist();
    try { await bot.telegram.sendMessage(Number(ticket.customerId), `💬 Admin Reply · ${ticket.id}\n${text}`); } catch { return ctx.reply('Reply সংরক্ষণ হয়েছে, তবে Customer-কে পাঠানো যায়নি।'); }
    return ctx.reply('✅ Reply Customer-কে পাঠানো হয়েছে।');
  });
}

module.exports = { registerResellerSystem, productSales, totals, monthlyReport, tierPrice, formatDhaka, dateKey };
