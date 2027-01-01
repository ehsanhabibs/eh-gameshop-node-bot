const {productText,productStyle,padProductGrid,deliveryDisplay}=require('./lib/telegram-text-symbols');
const { Telegraf, Input, Markup } = require("telegraf");
const sharp = require("sharp");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const express = require("express");
const { MongoClient } = require("mongodb");
const { registerResellerSystem, tierPrice } = require("./reseller-system");
const resellerAccess=require('./lib/reseller-access');
const resellerStore=require('./lib/reseller-store-ui');
const resellerMembership=require('./lib/reseller-membership');
const topup=require("./lib/topup-catalog");
const domain = require("./lib/domain");
const {extractField}=require('./lib/smart-input');
const { syncTrackedMessages } = require("./lib/telegram-message-sync");
const { editRichMessageOrSend } = require("./lib/rich-message-navigation");
const recovery = require('./lib/sms-recovery');
let smsHistory;
const smsActivity = require("./lib/sms-activity");
const reports = require("./lib/reports");
const resellerFinance=require("./lib/reseller-finance");
const sandbox=require("./lib/sandbox-reseller");
const direct=require("./lib/direct-delivery");
const customerDelivery=require("./lib/customer-delivery");
const spotifyStock=require("./lib/spotify-account-stock");
const restockFulfillment=require("./lib/restock-fulfillment");
const customerPaid=require("./lib/customer-paid-delivery");
const customerPaymentNotice=require("./lib/customer-payment-notice");
const customerPaymentTransfer=require("./lib/customer-payment-transfer");
const customerCredit=require("./lib/customer-payment-credit");
const productRequests=require("./lib/product-requests");
const catalogStock=require("./lib/catalog-stock");
const serviceDelivery=require('./lib/service-delivery');
const duePayment=require('./lib/reseller-due-payment');
const {formatDhakaDateTime,formatDhakaTime}=require("./Public/dhaka-time");
const subscriptions = require("./lib/subscriptions");
const expiryMaintenance = require("./lib/expiry-maintenance");
const { parseCustomerExpiryInput } = require("./lib/customer-expiry-date");
const youtubeRequests = require("./lib/youtube-requests");
const youtubeAdminSelection = require("./lib/youtube-admin-selection");
const orderSupport = require("./lib/order-support");
const supportLinks = require("./lib/support-order-links");
const stockPurchaseCycles = require("./lib/stock-purchase-cycles");
const crunchyrollStock = require("./lib/crunchyroll-stock");
const stockView=require("./lib/stock-view");
const { setChatCommandMenu, syncCommandMenus } = require('./lib/telegram-command-menu');
const orderNotices=require("./lib/reseller-order-notice");

const TOKEN = process.env.BOT_TOKEN;

if (!TOKEN) {
  console.error("Replit Secrets-এ Main Bot-এর BOT_TOKEN সেট করো।");
  process.exit(1);
}

const bot = new Telegraf(TOKEN);
const APP_VERSION = require("./package.json").version;
console.log(`EH Gameshop build v${APP_VERSION} · canonical repository-root source`);
// Same-Screen Preview Cleanup: reopening the same persistent-menu screen removes only its previous preview.
const screenCleanupLib = require("./lib/screen-cleanup");
const vpnCatalog = require("./lib/vpn-catalog");
const screenMenuLabels = new Set();
bot.__ehMenuLabels = screenMenuLabels;
const {paymentNumbers,isMenuInput,syncDueMessages}=require("./lib/v1216-corrections");
require("./lib/input-cleanup").installInputCleanup(bot,screenMenuLabels);
const {newYoutubeRequestId}=require("./lib/short-ids");
// Bot API 9.4 native inline-keyboard styles; raw button objects keep compatibility with older Telegraf typings.
const styledCallback = (text, callback_data, style) => ({ text, callback_data, ...(style ? { style } : {}) });
const LOGO_PATH = path.join(__dirname, "eh-logo.png");
const ASSET_DIR = path.join(__dirname, "assets");
const ADMIN_IDS = new Set(String(process.env.ADMIN_IDS || "").split(/[ ,]+/).map(x => x.trim()).filter(Boolean));

// All business data is stored in one MongoDB document for this initial migration.
// Writes are serialized so rapid bot actions cannot overwrite a newer snapshot.
let mongoClient = null;
let mongoCollection = null;
let mongoWriteChain = Promise.resolve();
let saved = {};
function saveState() { /* reserved for future persistent conversation-state support */ }

const freshMainData = () => ({
  schemaVersion: 3, nextStockId: 1, nextTicketId: 1001, nextOrderId: 1, nextReminderAccountId: 1,
  reminderAccounts: [], dueClearanceRequests: [], smsActivityEvents: [], stocks: [], orders: [], products: [], customers: {}, resellers: {}, tickets: [], ledger: [], youtubeAdminSelections: {},
  settings: { expiredRepeatReminderEnabled: true, prices: { Prime: 80, YouTube: 120, VPN: 100, "Free Fire": 150 }, freeFirePackages: [{id:"ff-weekly",name:"Weekly Membership",price:160,active:true},{id:"ff-monthly",name:"Monthly Membership",price:780,active:true}], resellerTiers: ["Rate 1", "Rate 2", "Rate 3"] }
});
let data = freshMainData();
function saveData({ strict = false } = {}) {
  if (!mongoCollection) {
    console.error("MongoDB is not connected; refusing to save business data locally.");
    return Promise.reject(new Error("MongoDB is not connected"));
  }
  const cancellationAudit = require("./lib/order-cancellation-reconcile").reconcile(data);
  if(cancellationAudit.review.length) console.warn("Cancelled order ledger review required:",cancellationAudit.review.length);
  const snapshot = JSON.parse(JSON.stringify(data));
  const write = mongoWriteChain.then(() => mongoCollection.updateOne(
    { _id: "main" },
    { $set: { payload: snapshot, updatedAt: new Date() } },
    { upsert: true, ...(strict ? {writeConcern:{w:'majority'}} : {}) }
  )).then(result => {
    if (strict && !result.acknowledged) throw Error('MongoDB did not acknowledge write');
    return result;
  });
  mongoWriteChain = write.catch(error => { console.error("MongoDB save failed:", error.message); });
  return strict ? write : mongoWriteChain;
}

function migrateYoutubeRequests() { data.youtubeRequests = youtubeRequests.migrateYoutubeRequests(data.youtubeRequests); }

async function connectMongoAndLoad() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("Missing MONGODB_URI. Add your MongoDB Atlas connection string in Replit Secrets.");
  mongoClient = new MongoClient(uri, {
    serverSelectionTimeoutMS: 15000,
    connectTimeoutMS: 15000,
    retryWrites: true
  });
  await mongoClient.connect();
  const db = mongoClient.db(process.env.MONGODB_DB || "eh_gameshop_fresh");
  mongoCollection = db.collection("app_state");
  smsHistory = db.collection('sms_history');
  await recovery.loadArchive(data, smsHistory);
  const stored = await mongoCollection.findOne({ _id: "main" });
  if (stored?.payload && typeof stored.payload === "object" && !Array.isArray(stored.payload)) {
    // Preserve the stocks array reference used by the inventory and reseller modules.
    const stocksRef = data.stocks;
    Object.assign(data, freshMainData(), stored.payload);
    stocksRef.splice(0, stocksRef.length, ...(Array.isArray(data.stocks) ? data.stocks : []));
    data.stocks = stocksRef;
    if (typeof stockPrices !== "undefined") Object.assign(stockPrices, DEFAULT_PRICES, data.settings?.prices || {});
    migratePreviewTemplateDefaults();
    migrateYoutubeRequests();
    data.youtubeAdminSelections = data.youtubeAdminSelections && typeof data.youtubeAdminSelections === "object" ? data.youtubeAdminSelections : {};
    if (data.settings.expiredRepeatReminderEnabled === undefined) data.settings.expiredRepeatReminderEnabled = true;
    if (!Array.isArray(data.settings?.freeFirePackages)) data.settings.freeFirePackages=[{id:"ff-weekly",name:"Weekly Membership",price:160,active:true},{id:"ff-monthly",name:"Monthly Membership",price:780,active:true}];
    const membershipOfferChanged=topup.seedMembershipOffer(data);
    await saveData({strict:membershipOfferChanged}); // Persist membership offer and legacy cleanup.
    console.log("MongoDB connected; existing EH Gameshop data loaded.");
    console.info('TOPUP_CATALOG_READY',JSON.stringify({total:topup.list(data,true).length,active:topup.list(data).length,groups:topup.groups(data).map(g=>({name:g.name,packages:g.items.map(p=>({name:p.name,price:Number(p.price)}))}))}));
  } else {
    topup.seedMembershipOffer(data);
    await mongoCollection.updateOne(
      { _id: "main" },
      { $set: { payload: data, updatedAt: new Date() } },
      { upsert: true }
    );
    console.log("MongoDB connected; fresh EH Gameshop database initialized.");
  }
}
function isAdmin(ctx) { return ADMIN_IDS.has(String(ctx.from?.id || "")); }
async function requireAdmin(ctx) {
  if (isAdmin(ctx)) return true;
  await ctx.reply("এই Admin Menu শুধু অনুমোদিত Admin ব্যবহার করতে পারবেন।");
  return false;
}
function forgetTrackedTelegramMessage(chatId,messageId){const same=ref=>String(ref?.chatId)===String(chatId)&&Number(ref?.messageId)===Number(messageId);const scan=owner=>{if(owner&&Array.isArray(owner.telegramMessages))owner.telegramMessages=owner.telegramMessages.filter(ref=>!same(ref));};for(const value of Object.values(data||{})){if(Array.isArray(value))value.forEach(scan);else if(value&&typeof value==='object')Object.values(value).forEach(scan);}stocks.forEach(scan);}
function isProtectedPreview(chatId, messageId) {
  if (crunchyrollStock.isJobTimeline(data, chatId, messageId)) return true;
  const seen = new WeakSet();
  const match = owner => {
    if (!owner || typeof owner !== 'object' || seen.has(owner)) return false;
    seen.add(owner);
    if (Array.isArray(owner.telegramMessages) && owner.telegramMessages.some(ref =>
      String(ref?.chatId) === String(chatId) && Number(ref?.messageId) === Number(messageId))) return true;
    return Object.values(owner).some(match);
  };
  return match(data);
}
const screenCleanup = screenCleanupLib.createScreenCleanup({ isProtected: isProtectedPreview, store: () => (data.screenPreviews ||= {}), saveData: () => saveData(), labels: screenMenuLabels, onDeleted: (chatId, messageId) => { screenCleanupLib.forgetMessage(data.screenPreviews || {}, chatId, messageId); forgetTrackedTelegramMessage(chatId, messageId); } });
screenCleanup.patch(require("telegraf").Telegram);
require("./lib/advanced-feature-lab").registerAdvancedLab(bot,{isAdmin});
bot.use(require('telegraf').Composer.command('sms_test',async ctx=>{
 if(ctx.chat?.type!=='private')return;
 if(!isAdmin(ctx)&&!sandbox.isOwner(ctx.from?.id))return ctx.reply('This simulation is available only to the admin or designated sandbox account.');
 const args=String(ctx.message?.text||'').trim().split(/\s+/).slice(1);
 if(args.length!==2)return ctx.reply('Usage: /sms_test TEST1234 45\nSimulation only; no real payment or order changes.');
 try{
  const result=smsActivity.runPaymentSimulation(args[0],args[1],{sender:process.env.BKASH_SMS_SENDER||'bKash'});
  const checks=Object.entries(result.checks);
  return ctx.reply(['SMS PAYMENT · SIMULATION ONLY','TrxID: '+result.transactionId,'Amount: BDT '+(result.amountMinor/100).toFixed(2),...checks.map(([name,ok])=>(ok?'PASS':'FAIL')+' · '+name),'Result: '+checks.filter(([,ok])=>ok).length+'/'+checks.length,'No order, stock, ledger or actual payment was changed.'].join('\n'));
 }catch(e){return ctx.reply(e.message);}
}));

bot.use(require('telegraf').Composer.command('sms_test_status',async ctx=>{
 if(ctx.chat?.type!=='private')return;
 if(!isAdmin(ctx)&&!sandbox.isOwner(ctx.from?.id))return ctx.reply('Admin or designated sandbox account only.');
 const r=latestSandboxSmsReport;
 if(!r)return ctx.reply('No sandbox webhook test received since startup.');
 return ctx.reply(['SANDBOX WEBHOOK · TEST ONLY',r.at,'Result: '+r.action,'Sender: '+(r.senderMatched?'PASS':'FAIL'),'Receipt: '+(r.receiptMatched?'PASS':'FAIL'),'TrxID detected: '+(r.transactionDetected?'YES':'NO'),'Amount detected: '+(r.amountDetected?'YES':'NO'),'No live payment or order changed.'].join('\n'));
}));

require("./lib/loading-gallery").registerLoadingGallery(bot,{isAdmin,data,saveData,detached:true});
bot.use(screenCleanup.middleware);
// Telegram accepts ONE answer per button tap. Many handlers answer blank first and then try to show an alert, which was silently lost.
// A blank answer is now held back (max 1.5 s); a later answer with text replaces it, otherwise the blank one is sent when the handler ends.
function answerOnceMiddleware(ctx, next) {
  if (!ctx.callbackQuery || typeof ctx.answerCbQuery !== 'function') return next();
  const original = ctx.answerCbQuery.bind(ctx);
  let answered = false, timer = null;
  const send = (...args) => { if (answered) return Promise.resolve(false); answered = true; clearTimeout(timer); return original(...args).catch(() => false); };
  ctx.answerCbQuery = (...args) => {
    if (!args.length || (!args[0] && !args[1])) { if (!answered && !timer) timer = setTimeout(() => send(), 1500); return Promise.resolve(true); }
    return send(...args);
  };
  return Promise.resolve(next()).finally(() => send());
}
bot.use(answerOnceMiddleware);
// Cancel stock input even when an earlier registered reseller handler consumes the tap.
bot.use((ctx,next)=>{const id=ctx.from?.id;if(id&&ctx.message?.text&&isMenuInput(ctx.message.text,screenMenuLabels,new Set(["Back","⬅️ Back","Cancel","❌ Cancel","Main Menu"])))stockFlows.delete(id);if(id&&ctx.callbackQuery?.data&&!preserveStockFlow(stockFlows.get(id),ctx.callbackQuery.data))stockFlows.delete(id);if(id&&((ctx.callbackQuery?.data&&!/^dd:type:(?:login|code)$/.test(ctx.callbackQuery.data))||(ctx.message?.text&&isMenuInput(ctx.message.text,screenMenuLabels,directMenuLabels))))directFlows.delete(String(id));return next();});
require("./lib/widget-demo").registerWidgetDemo(bot,{isAdmin});
const adminTopics=require("./lib/production-navigation").registerProductionNavigation(bot,{isAdmin,data,saveData,adminIds:ADMIN_IDS,getCatalog:()=>((data.products||[]).length?portalCatalog().filter(p=>(data.products||[]).some(x=>x.active!==false&&String(x.id||x.name)===p.id)):portalCatalog()),baseUrl:()=>process.env.WEB_APP_URL});
const whatsappLinkPilot=require("./lib/whatsapp-reseller-link").createLinkPilot({data,saveData});
async function notifyResellerAdmins(order,r,delivery=[],keyboard,kind='reseller_admin_order'){
 for(const adminId of ADMIN_IDS){
  try{
   if((order.telegramMessages||[]).some(ref=>ref.kind===kind&&String(ref.chatId)===String(adminId)))continue;
   const sent=await orderNotices.sendResellerOrderNotice(adminTopics.telegram('orders',bot.telegram),adminId,order,r,delivery,keyboard);
   domain.trackTelegramMessage(order,{chatId:sent.chat.id,messageId:sent.message_id,kind,noticeFormat:sent.noticeFormat||'regular',noticeKeyboard:keyboard||[]});
  }catch(e){console.warn('RESELLER_ADMIN_NOTICE_SEND_FAILED',order.id);}
 }
 await saveData();
 // A delivery might finish while the notification was being sent.
 if(kind==='reseller_admin_order')await refreshResellerAdminNotice(order);
}
async function refreshResellerAdminNotice(order){
 if(!order?.resellerId)return;
 return orderNotices.refreshNotice(bot.telegram,order,data.resellers?.[String(order.resellerId)]||{});
}
async function notifyYoutubeResellerAdmins(parent,r){
 return notifyResellerAdmins(parent,r,[],orderNotices.requestKeyboard(parent),'youtube_admin_request');
}

const unpaidCheckout=require("./lib/unpaid-checkout-expiry");
require('./lib/order-recovery').register({bot,isAdmin,getData:()=>mongoCollection?data:null,orderUrl:customerDeliveryUrl});
bot.use(require('./lib/eh-admin-assistant').createAssistant({getStocks:()=>data.stocks,getData:()=>mongoCollection?data:null,isAdmin,hasFlow:ctx=>stockFlows.has(ctx.from.id)||directFlows.has(String(ctx.from.id))}));
const customerRichCheckout=require("./lib/customer-rich-checkout");
bot.__ehCustomerRichHome=customerRichCheckout.register(bot,{data,isAdmin,getCatalog:()=>portalCatalog(),createOrder:(u,body)=>createCustomerCheckout(u,body,{native:true}),createFreeFireOrder:createNativeFreeFireCheckout,submitFreeFireUid:submitNativeFreeFireUid,submitPayment:submitCustomerCheckoutPayment}).sendHome;
registerResellerSystem(bot, { data: data, saveData: saveData, isAdmin, whatsappLinkPilot, adminTopicTelegram:(key)=>adminTopics.telegram(key,bot.telegram), renderPreview: (...args) => renderPreview(...args), sendPreviewMessage: (...args) => sendPreviewMessage(...args), getCatalog: () => resellerProductCatalog(), submitProductRequest: async (uid,name)=>submitNewProductRequest(uid,name), submitDuePayment: submitSharedDuePayment, placeOrder: async ({resellerId,product,quantity,deliveryMode,catalogRef,quotedUnit,serviceTarget}) => { if(sandbox.isOwner(resellerId))throw Error('Sandbox ordering is retired. Contact Admin before live purchasing.'); const r=data.resellers?.[String(resellerId)]; if(!r?.active||!r.creditAuthorized) throw Error('Active reseller credit access is required'); if(topup.isTopup(product.name))throw Error('Free Fire top-up is available only to customers.'); if(catalogRef){const current=catalogStock.resolve(catalogStock.extraProducts(resellerProductCatalog()),catalogRef);if(!current||current.name!==product.name||String(current.package)!==String(product.package)||Number(current.durationDays)!==Number(product.durationDays)||(current.fulfillmentType||'account')!==(product.fulfillmentType||'account')||Number(tierPrice(r,current.name,Number(current.price||0)))!==quotedUnit)throw Error('Catalog changed. Reopen /order.');product=current;}const base=Number(product.price||stockPrices[product.name]||0), unit=tierPrice(r,product.name,base); if(!(unit>0)) throw Error('Product price is not configured'); const manualService=serviceDelivery.resellerManual(product);if(!serviceDelivery.resellerAllowed(product))throw Error('This service is not available to resellers.');if(manualService&&(!catalogRef||sandbox.isOwner(resellerId)))throw Error('This service requires a live reseller catalog order.');const target=manualService?serviceDelivery.target(product,serviceTarget,quantity):'';const order=domain.createResellerCartOrder(data,{resellerId:String(resellerId),lines:[{product:product.name,quantity:Number(quantity),priceEach:unit,packageName:product.package||product.duration||'Standard',durationDays:Number(product.durationDays||30)}]}); if(manualService){serviceDelivery.attachReseller(order,product,target);await saveData({strict:true});for(const adminId of ADMIN_IDS)try{const sent=await adminTopics.telegram('orders',bot.telegram).callApi('sendRichMessage',{chat_id:Number(adminId),rich_message:{html:serviceOrderHtml(order)}});domain.trackTelegramMessage(order,{chatId:sent.chat.id,messageId:sent.message_id,kind:'admin_service_delivery'});}catch(e){console.error('Reseller service order notice failed',order.id,e.message);}await saveData();return {order,due:domain.dueForReseller(data,resellerId),delivery:[]};} order.deliveryMode=(product.manualOnly===true||deliveryMode==='Manual'||direct.netflix(product.name))?'Manual':'Auto'; if(order.deliveryMode==='Manual'){order.status='Manual Delivery';for(const item of order.items)item.status='Manual Delivery';await saveData();}else{await saveData();} const delivery=order.deliveryMode==='Auto'?await deliverResellerAutoOrder(order):[];await notifyResellerAdmins(order,r,delivery,direct.kind(product.name,data)?[[{text:'OPEN DELIVERY',callback_data:'dd:open:'+order.id,style:'primary'}]]:undefined);return {order,due:sandbox.isOwner(resellerId)?sandbox.due(data,resellerId):domain.dueForReseller(data,resellerId),delivery};}, submitYoutubeRequest: async ({resellerId,type,emails,email,product}) => { if(sandbox.isOwner(resellerId))throw Error('Sandbox ordering is retired. Contact Admin before live purchasing.'); const r=data.resellers?.[String(resellerId)]; if(!r?.active||!r.creditAuthorized) throw Error('Active reseller credit access is required'); const p=product||resellerProductCatalog().find(x=>String(x.name||'').toLowerCase().includes('youtube')); if(!p) throw Error('YouTube Premium product is not configured'); const unit=tierPrice(r,p.name,Number(p.price||stockPrices[p.name]||0)); if(!(unit>0)) throw Error('YouTube reseller price is not configured'); const sharedYoutube=require("./lib/shared-reseller-youtube-order"); const records=sharedYoutube.createResellerYoutubeRecords(data,{resellerId,type,emails,email,unit}); const parent=records.order; sharedYoutube.appendResellerYoutubeRecords(data,records); parent.deliveryMode=youtubeFamilyInvites.classifyOrder(parent); await saveData(); void youtubeFamilyInvites.startOrderProgress(parent); await notifyYoutubeResellerAdmins(parent,r);await youtubeFamilyInvites.refreshNotice(parent);return parent;} });

const STATUS = {
  Pending: { label: "⏳ Pending", color: "#D7B96D" },
  Accepted: { label: "✅ Order Accepted", color: "#78B99A" },
  Processing: { label: "🔄 Processing", color: "#80B7E4" },
  Completed: { label: "🎉 Order Completed", color: "#78B99A" },
  Rejected: { label: "❌ Rejected", color: "#D98181" }
};

// Preview layouts are data-driven. Admins can replace these JSON templates without changing bot code.
const DEFAULT_PREVIEW_TEMPLATES = {
  customer_delivery: { format:"rich_html", html:`<h2>EH GAMESHOP</h2><p>শতভাগ বিশ্বস্ততার প্রতিশ্রুতি</p><h3>{{product}} — {{package}}</h3><p>ORDER ID: <code>{{orderId}}</code></p><table bordered compact><caption>ACCOUNT DETAILS</caption><tr><th>EMAIL / ID</th><td><code>{{email}}</code></td></tr><tr><th>PASSWORD</th><td><code>{{password}}</code></td></tr><tr><th>PROFILE</th><td><b>{{profile}}</b></td></tr><tr><th>PIN</th><td><code>{{pin}}</code></td></tr><tr><th>CUSTOMER EXPIRY</th><td><b>{{customerExpiry}}</b></td></tr><tr><th>ORDER STATUS</th><td>{{orderStatus}}</td></tr><tr><th>PAYMENT STATUS</th><td>{{paymentStatus}}</td></tr></table><h3>ORDER TIMELINE</h3>{{timelineHtml}}<tg-button-row><tg-button type="copy_text" text="{{copyText}}">📋 COPY INFO</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="{{callbackPrefix}}_more:{{orderId}}:{{itemId}}">TAP TO VIEW</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="success" data="{{callbackPrefix}}_live:{{orderId}}:{{itemId}}">🟢 LIVE UPDATE</tg-button></tg-button-row>` },
  reseller_delivery: { format:"rich_html", html:`<h2>EH GAMESHOP</h2><p>শতভাগ বিশ্বস্ততার প্রতিশ্রুতি</p><h3>{{product}} — {{package}}</h3><p>ORDER ID: <code>{{orderId}}</code></p><table bordered compact><caption>ACCOUNT DETAILS</caption><tr><th>EMAIL / ID</th><td><code>{{email}}</code></td></tr><tr><th>PASSWORD</th><td><code>{{password}}</code></td></tr><tr><th>PROFILE</th><td><b>{{profile}}</b></td></tr><tr><th>PIN</th><td><code>{{pin}}</code></td></tr><tr><th>CUSTOMER EXPIRY</th><td><b>{{customerExpiry}}</b></td></tr><tr><th>ORDER STATUS</th><td>{{orderStatus}}</td></tr><tr><th>PAYMENT STATUS</th><td>{{paymentStatus}}</td></tr></table><h3>ORDER TIMELINE</h3>{{timelineHtml}}<tg-button-row><tg-button type="copy_text" text="{{copyText}}">📋 COPY INFO</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="{{callbackPrefix}}_more:{{orderId}}:{{itemId}}">TAP TO VIEW</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="success" data="{{callbackPrefix}}_live:{{orderId}}:{{itemId}}">🟢 LIVE UPDATE</tg-button></tg-button-row>` },
  customer_delivery_new: { format:"rich_html", html:`<blockquote><b>EH Gameshop — শতভাগ বিশ্বস্ততার প্রতিশ্রুতি</b></blockquote><h3><u>{{product}} — {{package}}</u></h3><table compact><tr><td><b>ACCOUNT INFORMATION</b></td><td align="right"><tg-button type="copy_text" text="{{copyText}}">📋 COPY INFO</tg-button></td></tr></table><table bordered compact><tr><th>EMAIL / ID</th><td><code>{{email}}</code></td></tr><tr><th>PASSWORD</th><td><code>{{password}}</code></td></tr><tr><th>PROFILE</th><td><b>{{profile}}</b></td></tr><tr><th>PIN</th><td><code>{{pin}}</code></td></tr><tr><th>EXPIRY DATE</th><td><b>{{customerExpiry}}</b></td></tr></table>{{detailsHtml}}<tg-button-row><tg-button type="callback_data" style="primary" data="{{toggleAction}}:{{orderId}}:{{itemId}}">{{toggleLabel}}</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="success" data="preview_delivery_new_live:{{orderId}}:{{itemId}}">🔄 LIVE UPDATE</tg-button></tg-button-row>` },
  reseller_delivery_new: { format:"rich_html", html:`<blockquote><b>EH Gameshop — শতভাগ বিশ্বস্ততার প্রতিশ্রুতি</b></blockquote><h3><u>{{product}} — {{package}}</u></h3><table compact><tr><td><b>ACCOUNT INFORMATION</b></td><td align="right"><tg-button type="copy_text" text="{{copyText}}">📋 COPY INFO</tg-button></td></tr></table><table bordered compact><tr><th>EMAIL / ID</th><td><code>{{email}}</code></td></tr><tr><th>PASSWORD</th><td><code>{{password}}</code></td></tr><tr><th>PROFILE</th><td><b>{{profile}}</b></td></tr><tr><th>PIN</th><td><code>{{pin}}</code></td></tr><tr><th>EXPIRY DATE</th><td><b>{{customerExpiry}}</b></td></tr></table>{{detailsHtml}}<tg-button-row><tg-button type="callback_data" style="primary" data="{{toggleAction}}:{{orderId}}:{{itemId}}">{{toggleLabel}}</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="success" data="preview_delivery_new_live:{{orderId}}:{{itemId}}">🔄 LIVE UPDATE</tg-button></tg-button-row>` },
  customer_delivery_reference: { format:"rich_html", html:`<h2>EH Gameshop</h2><p>“মানেই শতভাগ বিশ্বস্ততার প্রতিশ্রুতি”</p><h3><b>{{product}} — {{package}}</b></h3><table bordered compact><tr><th>ACCOUNT INFORMATION</th><td align="right"><tg-button type="copy_text" text="{{copyText}}">▢ Copy</tg-button></td></tr></table><table bordered compact><tr><td>📧 <b>Email</b></td><td><code>{{email}}</code></td></tr><tr><td>🔑 <b>Password</b></td><td><code>{{password}}</code></td></tr><tr><td>👤 <b>Profile</b></td><td><b>{{profile}}</b></td></tr><tr><td>📌 <b>PIN</b></td><td><code>{{pin}}</code></td></tr><tr><td>📅 <b>Expiry Date</b></td><td><b>{{customerExpiry}}</b></td></tr></table><p>📦 <b>Order Number: {{orderNumber}}</b> &nbsp;&nbsp; 💰 <b>{{amount}}</b></p><details><summary>⌄ Tap to view more details</summary><h3>ORDER HISTORY</h3>{{timelineHtml}}<tg-button-row><tg-button type="callback_data" style="success" data="delivery_live:{{orderId}}:{{itemId}}">🟢 LIVE UPDATE</tg-button></tg-button-row></details>{{previewFooter}}` },
  reseller_delivery_reference: { format:"rich_html", html:`<h2>EH Gameshop</h2><p>“মানেই শতভাগ বিশ্বস্ততার প্রতিশ্রুতি”</p><h3><b>{{product}} — {{package}}</b></h3><table bordered compact><tr><th>ACCOUNT INFORMATION</th><td align="right"><tg-button type="copy_text" text="{{copyText}}">▢ Copy</tg-button></td></tr></table><table bordered compact><tr><td>📧 <b>Email</b></td><td><code>{{email}}</code></td></tr><tr><td>🔑 <b>Password</b></td><td><code>{{password}}</code></td></tr><tr><td>👤 <b>Profile</b></td><td><b>{{profile}}</b></td></tr><tr><td>📌 <b>PIN</b></td><td><code>{{pin}}</code></td></tr><tr><td>📅 <b>Expiry Date</b></td><td><b>{{customerExpiry}}</b></td></tr></table><p>📦 <b>Order Number: {{orderNumber}}</b> &nbsp;&nbsp; 💰 <b>{{amount}}</b></p><details><summary>⌄ Tap to view more details</summary><h3>ORDER HISTORY</h3>{{timelineHtml}}<tg-button-row><tg-button type="callback_data" style="success" data="delivery_live:{{orderId}}:{{itemId}}">🟢 LIVE UPDATE</tg-button></tg-button-row></details>{{previewFooter}}` },
  reminder: { format: "rich_html", html: `<h2>🔔 ACCOUNT EXPIRY REMINDER</h2><p><tg-button type="disabled" style="danger">{{kind}}</tg-button></p><table bordered compact><tr><th>PRODUCT</th><td><b>{{product}}</b></td></tr><tr><th>STOCK ID</th><td><code>{{stockId}}</code></td></tr><tr><th>EMAIL / ID</th><td><code>{{email}}</code></td></tr><tr><th>PASSWORD</th><td><code>{{password}}</code></td></tr><tr><th>ORIGINAL EXPIRY</th><td><b>{{originalExpiry}}</b></td></tr></table><h3>PROFILE DETAILS</h3><table bordered compact><tr><th>PROFILE</th><th>CUSTOMER</th><th>CUSTOMER EXPIRY</th><th>EXTRA DAYS</th></tr>{{profileRows}}</table><p><i>Admin reminder · EH Gameshop · Asia/Dhaka</i></p>` },
  stock: { format: "rich_html", html: '<h2>📦 STOCK PREVIEW</h2><p><b>{{product}}</b></p><table bordered compact><tr><th>Stock ID</th><td><code>{{stockId}}</code></td></tr><tr><th>Email / ID</th><td><code>{{email}}</code></td></tr><tr><th>Password</th><td><code>{{password}}</code></td></tr><tr><th>Original Expiry</th><td>{{originalExpiry}}</td></tr><tr><th>Profiles Added</th><td>{{profilesAdded}}</td></tr><tr><th>Available Profiles</th><td>{{availableProfiles}}</td></tr><tr><th>Status</th><td>{{status}}</td></tr><tr><th>Price</th><td>৳{{price}}</td></tr></table>', buttons: [] },
  stock_list_original: { format: "rich_html", html: `<h2>📦 STOCK MANAGEMENT · ORIGINAL</h2><p><b>{{product}}</b> · {{stockId}}</p><table bordered compact><tr><th>Profile Name</th><th>Customer Name</th><th>Expiry Date</th><th>Extra Days</th><th>Actions</th></tr><tr><td>{{profile1}}</td><td>{{customer1}}</td><td>{{expiry1}}</td><td>{{extra1}}</td><td><tg-button type="callback_data" data="stock_preview_action:edit:profile1">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile1">DELETE</tg-button></td></tr><tr><td>{{profile2}}</td><td>{{customer2}}</td><td>{{expiry2}}</td><td>{{extra2}}</td><td><tg-button type="callback_data" data="stock_preview_action:edit:profile2">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile2">DELETE</tg-button></td></tr><tr><td>{{profile3}}</td><td>{{customer3}}</td><td>{{expiry3}}</td><td>{{extra3}}</td><td><tg-button type="callback_data" data="stock_preview_action:edit:profile3">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile3">DELETE</tg-button></td></tr></table><p><i>Admin-only stock calculation preview.</i></p>`, buttons: [] },
  stock_list_compact: { format: "rich_html", html: `<h2>📦 STOCK MANAGEMENT · COMPACT</h2><p><b>{{product}}</b> · {{stockId}}</p><table bordered compact><tr><th>PROFILE / CUSTOMER</th><th>EXPIRY / EXTRA</th><th>ACTIONS</th></tr><tr><td><b>{{profile1}}</b><br/>{{customer1}}</td><td>{{expiry1}}<br/><i>{{extra1}}</i></td><td><tg-button type="callback_data" data="stock_preview_action:edit:profile1">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile1">DELETE</tg-button></td></tr><tr><td><b>{{profile2}}</b><br/>{{customer2}}</td><td>{{expiry2}}<br/><i>{{extra2}}</i></td><td><tg-button type="callback_data" data="stock_preview_action:edit:profile2">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile2">DELETE</tg-button></td></tr><tr><td><b>{{profile3}}</b><br/>{{customer3}}</td><td>{{expiry3}}<br/><i>{{extra3}}</i></td><td><tg-button type="callback_data" data="stock_preview_action:edit:profile3">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile3">DELETE</tg-button></td></tr></table><p><i>Admin-only stock calculation preview.</i></p>`, buttons: [] },
  stock_list_expanded: { format: "rich_html", html: `<h2>📦 STOCK MANAGEMENT · EXPANDED ROWS</h2><p><b>{{product}}</b> · {{stockId}}</p><table bordered compact><tr><th>PROFILE</th><th>CUSTOMER</th><th>EXPIRY</th></tr><tr><td>{{profile1}}</td><td>{{customer1}}</td><td>{{expiry1}}</td></tr><tr><td colspan="3">Extra Days: <b>{{extra1}}</b> · Status: {{status1}} · Actions: <tg-button type="callback_data" data="stock_preview_action:edit:profile1">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile1">DELETE</tg-button></td></tr><tr><td>{{profile2}}</td><td>{{customer2}}</td><td>{{expiry2}}</td></tr><tr><td colspan="3">Extra Days: <b>{{extra2}}</b> · Status: {{status2}} · Actions: <tg-button type="callback_data" data="stock_preview_action:edit:profile2">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile2">DELETE</tg-button></td></tr><tr><td>{{profile3}}</td><td>{{customer3}}</td><td>{{expiry3}}</td></tr><tr><td colspan="3">Extra Days: <b>{{extra3}}</b> · Status: {{status3}} · Actions: <tg-button type="callback_data" data="stock_preview_action:edit:profile3">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile3">DELETE</tg-button></td></tr></table>`, buttons: [] },
  stock_list_hybrid: { format: "rich_html", html: `<h2>📦 STOCK MANAGEMENT · HYBRID</h2><p><b>{{product}}</b></p><table bordered compact><tr><th>STOCK ID</th><td><code>{{stockId}}</code></td></tr><tr><th>EMAIL / ID</th><td><code>{{email}}</code></td></tr><tr><th>PASSWORD</th><td><code>{{password}}</code></td></tr><tr><th>ACCOUNT EXPIRY</th><td><b>{{originalExpiry}}</b></td></tr><tr><th>STATUS</th><td>{{stockStatus}}</td></tr><tr><th>PRICE</th><td>৳{{price}}</td></tr></table><h3>PROFILE MANAGEMENT · {{profilesAdded}}</h3><table bordered compact><tr><th>SL / PROFILE</th><th>EXPIRY</th><th>ACTIONS</th></tr><tr><td><b>01. {{profile1}}</b><br/><i>{{customer1}}</i></td><td>{{expiry1}}<br/><i>{{extra1}}</i></td><td><tg-button type="callback_data" data="stock_preview_action:edit:profile1">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile1">DELETE</tg-button></td></tr><tr><td><b>02. {{profile2}}</b><br/><i>{{customer2}}</i></td><td>{{expiry2}}<br/><i>{{extra2}}</i></td><td><tg-button type="callback_data" data="stock_preview_action:edit:profile2">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile2">DELETE</tg-button></td></tr><tr><td><b>03. {{profile3}}</b><br/><i>{{customer3}}</i></td><td>{{expiry3}}<br/><i>{{extra3}}</i></td><td><tg-button type="callback_data" data="stock_preview_action:edit:profile3">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile3">DELETE</tg-button></td></tr></table><p><i>One unified Stock Rich Message · Account details above, profile management below.</i></p>`, buttons: [] },
  reseller_directory: { format: "rich_html", html: `<h2>🤝 EH GAMESHOP · RESELLER DIRECTORY</h2><table bordered compact><tr><th>SL</th><th>RESELLER NAME</th><th>ACTIONS</th></tr><tr><td>01</td><td><tg-button type="callback_data" style="link" data="preview_reseller_action:open">{{resellerName}}</tg-button></td><td><tg-button type="callback_data" style="success" data="preview_reseller_action:active">ACTIVE</tg-button> <tg-button type="callback_data" style="danger" data="preview_reseller_action:credit">CREDIT OFF</tg-button></td></tr><tr><td>02</td><td><tg-button type="callback_data" style="link" data="preview_reseller_action:open">{{resellerName2}}</tg-button></td><td><tg-button type="callback_data" style="danger" data="preview_reseller_action:active">INACTIVE</tg-button> <tg-button type="callback_data" style="success" data="preview_reseller_action:credit">CREDIT ON</tg-button></td></tr></table><p>Sample only · No real reseller record is created.</p>`, buttons: [] },
  reseller_profile: { format: "rich_html", html: `<table compact><tr><td align="center"><b>WELCOME</b></td></tr><tr><td align="center"><b>TO</b></td></tr></table><aside><b>✨ RESELLER NETWORK ✨</b></aside><table bordered compact><caption>RESELLER INFORMATION</caption><tr><th>NAME</th><td><b>{{resellerName}}</b></td></tr><tr><th>USERNAME</th><td>@{{username}}</td></tr><tr><th>RESELLER ID</th><td><code>{{resellerId}}</code></td></tr><tr><th>ACCOUNT STATUS</th><td><tg-button type="disabled" style="success">{{status}}</tg-button></td></tr><tr><th>CREDIT STATUS</th><td><tg-button type="disabled" style="success">{{creditStatus}}</tg-button></td></tr><tr><th>TIER</th><td>{{tier}}</td></tr><tr><th>JOINED</th><td>{{joinedAt}}</td></tr><tr><th>LAST SEEN</th><td>{{lastSeen}}</td></tr></table><h3>RESELLER PRIORITY PRIVILEGES</h3><blockquote><b>⚡ Priority Order Processing</b></blockquote><blockquote><b>⏱ 30-Minute Delivery Guarantee</b></blockquote><blockquote><b>🏷 Special Reseller Pricing</b></blockquote><blockquote><b>💳 Credit Purchase Facility</b></blockquote><blockquote><b>📊 Personal Order History &amp; Reports</b></blockquote>`, buttons: [] },
  reseller_dashboard: { format: "rich_html", html: `<h2>🤝 RESELLER DASHBOARD</h2><p>Welcome, <b>{{resellerName}}</b> · <code>{{resellerId}}</code></p><table bordered compact><tr><th>ORDERS</th><td>{{orders}}</td></tr><tr><th>DELIVERED</th><td>{{delivered}}</td></tr><tr><th>OUTSTANDING DUE</th><td>৳{{due}}</td></tr><tr><th>ACCOUNT</th><td>{{status}}</td></tr><tr><th>CREDIT</th><td>{{creditStatus}}</td></tr></table><p>Priority handling · 30-minute delivery target</p><tg-button-row><tg-button type="callback_data" data="preview_reseller_action:order">MY ORDERS</tg-button><tg-button type="callback_data" data="preview_reseller_action:due">DUE / LEDGER</tg-button></tg-button-row>`, buttons: [] },
  reseller_order: { format: "rich_html", html: `<h2>📦 RESELLER ORDER</h2><table bordered compact><tr><th>ORDER ID</th><td><code>{{orderId}}</code></td></tr><tr><th>PRODUCT</th><td>{{product}} · {{package}}</td></tr><tr><th>QUANTITY</th><td>{{quantity}}</td></tr><tr><th>TOTAL DUE</th><td>৳{{sales}}</td></tr><tr><th>STATUS</th><td>{{status}}</td></tr><tr><th>DELIVERY TARGET</th><td>30 Minutes</td></tr></table><tg-button-row><tg-button type="callback_data" data="preview_reseller_action:live">LIVE UPDATE</tg-button></tg-button-row>`, buttons: [] },
  reseller_ledger: { format: "rich_html", html: `<h2>💳 RESELLER DUE / LEDGER</h2><table bordered compact><tr><th>DATE</th><th>DETAIL</th><th>AMOUNT</th></tr><tr><td>{{date}}</td><td>Order {{orderId}}</td><td>৳{{sales}}</td></tr><tr><td>{{date2}}</td><td>Payment received</td><td>−৳{{received}}</td></tr></table><p><b>Outstanding Due: ৳{{due}}</b></p>`, buttons: [] },
  reseller_due: { format: "rich_html", html: `<h2>🧾 DUE CLEARANCE REQUEST</h2><table bordered compact><tr><th>RESELLER ID</th><td>{{resellerId}}</td></tr><tr><th>AMOUNT</th><td>৳{{sales}}</td></tr><tr><th>METHOD</th><td>{{paymentMethod}}</td></tr><tr><th>TRANSACTION ID</th><td><code>{{transactionId}}</code></td></tr><tr><th>STATUS</th><td>{{status}}</td></tr></table><p>We will automatically verify your payment first. Manual review is available if needed.</p><tg-button-row><tg-button type="callback_data" data="preview_reseller_action:due">SUBMIT REQUEST</tg-button></tg-button-row>`, buttons: [] },
  reseller_shop: { format: "rich_html", html: `<h2>🛍️ RESELLER SHOP</h2><p>Reseller: <b>{{resellerName}}</b> · <code>{{resellerId}}</code></p><table bordered compact><tr><th>PRODUCT</th><th>PACKAGE</th><th>PRICE</th></tr><tr><td>{{product}}</td><td>{{package}}</td><td>৳{{price}}</td></tr><tr><td>{{product2}}</td><td>{{package2}}</td><td>৳{{price2}}</td></tr></table><p>Credit: {{creditStatus}} · Tier: {{tier}}</p><tg-button-row><tg-button type="callback_data" data="preview_reseller_action:buy">BUY</tg-button></tg-button-row>`, buttons: [] },
  reseller_support: { format: "rich_html", html: `<h2>🛟 RESELLER SUPPORT TICKET</h2><table bordered compact><tr><th>TICKET</th><td>{{ticketId}}</td></tr><tr><th>SUBJECT</th><td>{{subject}}</td></tr><tr><th>ORDER</th><td>{{orderId}}</td></tr><tr><th>STATUS</th><td>{{status}}</td></tr></table><p>{{message}}</p><tg-button-row><tg-button type="callback_data" data="preview_reseller_action:support">REPLY</tg-button></tg-button-row>`, buttons: [] },
  reseller_profiles: { format: "rich_html", html: `<h2>🪪 RESELLER · MY PROFILES</h2><table bordered compact><tr><th>PRODUCT</th><th>PROFILE</th><th>EXPIRY</th><th>STATUS</th></tr><tr><td>{{product}}</td><td>{{profile1}}</td><td>{{expiry1}}</td><td>{{status1}}</td></tr><tr><td>{{product2}}</td><td>{{profile2}}</td><td>{{expiry2}}</td><td>{{status2}}</td></tr></table><p>Customer expiry and profile status only.</p>`, buttons: [] },
  reseller_order_search: { format: "rich_html", html: `<h2>⌕ RESELLER · ORDER SEARCH</h2><table bordered compact><tr><th>ORDER ID</th><th>PRODUCT</th><th>STATUS</th><th>AMOUNT</th></tr><tr><td><code>{{orderId}}</code></td><td>{{product}}</td><td>{{status}}</td><td>৳{{sales}}</td></tr><tr><td><code>{{orderId2}}</code></td><td>{{product2}}</td><td>{{status2}}</td><td>৳{{price2}}</td></tr></table><p>Search uses only this reseller's own orders.</p>`, buttons: [] },
  reseller_youtube_request: { format: "rich_html", html: `<h2>▶️ RESELLER · YOUTUBE REQUEST</h2><table bordered compact><tr><th>REQUEST</th><td>{{ticketId}}</td></tr><tr><th>TYPE</th><td>{{subject}}</td></tr><tr><th>EMAIL</th><td>{{email}}</td></tr><tr><th>STATUS</th><td>{{status}}</td></tr><tr><th>UPDATED</th><td>{{date}}</td></tr></table>`, buttons: [] },
  admin_reseller_pricing: { format: "rich_html", html: `<h2>⚙️ ADMIN · RESELLER PRICING</h2><table bordered compact><tr><th>RESELLER</th><td>{{resellerName}} · {{resellerId}}</td></tr><tr><th>TIER</th><td>{{tier}}</td></tr><tr><th>PRODUCT</th><td>{{product}}</td></tr><tr><th>BASE PRICE</th><td>৳{{price}}</td></tr><tr><th>RESELLER PRICE</th><td>৳{{resellerPrice}}</td></tr><tr><th>CREDIT</th><td>{{creditStatus}}</td></tr></table><p><i>Admin-only view.</i></p>`, buttons: [] },
  admin_due_request: { format: "rich_html", html: `<h2>💳 ADMIN · DUE CLEARANCE REVIEW</h2><table bordered compact><tr><th>RESELLER</th><td>{{resellerName}} · <code>{{resellerId}}</code></td></tr><tr><th>REQUEST</th><td>{{ticketId}}</td></tr><tr><th>AMOUNT</th><td>৳{{sales}}</td></tr><tr><th>METHOD</th><td>{{paymentMethod}}</td></tr><tr><th>TRANSACTION</th><td><code>{{transactionId}}</code></td></tr><tr><th>STATUS</th><td>{{status}}</td></tr></table><tg-button-row><tg-button type="callback_data" style="success" data="preview_due_action:confirm">CONFIRM</tg-button><tg-button type="callback_data" style="danger" data="preview_due_action:reject">REJECT</tg-button></tg-button-row><p><i>Admin-only sample · No payment or ledger is changed.</i></p>`, buttons: [] },
  admin_order: { format: "rich_html", html: `<h2>📦 ADMIN · ORDER REVIEW</h2><table bordered compact><tr><th>ORDER</th><td><code>{{orderId}}</code></td></tr><tr><th>CUSTOMER</th><td>{{customerName}}</td></tr><tr><th>PRODUCT</th><td>{{product}} · {{package}}</td></tr><tr><th>PAYMENT</th><td>{{paymentStatus}}</td></tr><tr><th>ORDER STATUS</th><td>{{status}}</td></tr><tr><th>AMOUNT</th><td>৳{{sales}}</td></tr></table><p><i>Admin-only preview · Sample data.</i></p>`, buttons: [] },
  report: { format: "rich_html", html: '<h2>📊 EH GAMESHOP REPORT</h2><h3>REPORT DATE · {{date}}</h3><blockquote><b>ORDERS</b> · {{orders}}</blockquote><blockquote><b>SALES</b> · ৳{{sales}}</blockquote><blockquote><b>RECEIVED</b> · ৳{{received}}</blockquote><blockquote><b>OUTSTANDING DUE</b> · ৳{{due}}</blockquote><h3>PRODUCT PERFORMANCE</h3><blockquote>{{products}}</blockquote><p align="right"><i>🕒 Last Updated: {{lastUpdated}}</i></p>', buttons: [] }
};
const LEGACY_PREVIEW_TEMPLATE_DEFAULTS = {
  customer_delivery: { parse_mode:"HTML", text:"<b>EH Gameshop</b>\nশতভাগ বিশ্বস্ততার প্রতিশ্রুতি\n\n<b>{{product}} — {{package}}</b>\n<code>{{orderId}}</code>\n\n<b>ACCOUNT DETAILS</b>\nEmail / ID: <code>{{email}}</code>\nPassword: <code>{{password}}</code>\nProfile: <b>{{profile}}</b>\nPIN: <code>{{pin}}</code>\nCustomer Expiry: <b>{{customerExpiry}}</b>\n\n<b>🟢 LIVE UPDATE</b>", buttons:[[ {text:"📋 COPY INFO",copy_text:"{{copyText}}"} ],[ {text:"➕ TAP TO VIEW",callback_data:"{{callbackPrefix}}_more:{{orderId}}:{{itemId}}"} ],[ {text:"🟢 LIVE UPDATE",callback_data:"{{callbackPrefix}}_live:{{orderId}}:{{itemId}}"} ]] },
  reseller_delivery: { parse_mode:"HTML", text:"<b>EH Gameshop</b>\nশতভাগ বিশ্বস্ততার প্রতিশ্রুতি\n\n<b>{{product}} — {{package}}</b>\n<code>{{orderId}}</code>\n\n<b>ACCOUNT DETAILS</b>\nEmail / ID: <code>{{email}}</code>\nPassword: <code>{{password}}</code>\nProfile: <b>{{profile}}</b>\nPIN: <code>{{pin}}</code>\nCustomer Expiry: <b>{{customerExpiry}}</b>\n\n<b>🟢 LIVE UPDATE</b>", buttons:[[ {text:"📋 COPY INFO",copy_text:"{{copyText}}"} ],[ {text:"➕ TAP TO VIEW",callback_data:"{{callbackPrefix}}_more:{{orderId}}:{{itemId}}"} ],[ {text:"🟢 LIVE UPDATE",callback_data:"{{callbackPrefix}}_live:{{orderId}}:{{itemId}}"} ]] },
  report: { format:"rich_html", html:'<h2>📊 EH GAMESHOP REPORT</h2><p>Date: <b>{{date}}</b></p><table border="1"><tr><th>Metric</th><th>Amount</th></tr><tr><td>Orders</td><td>{{orders}}</td></tr><tr><td>Sales</td><td>৳{{sales}}</td></tr><tr><td>Received</td><td>৳{{received}}</td></tr><tr><td>Due</td><td>৳{{due}}</td></tr></table><h3>Products</h3><p>{{products}}</p>', buttons:[] },
  stock: { format:"rich_html", html:'<h2>📦 STOCK PREVIEW</h2><p><b>{{product}}</b></p><table bordered compact><tr><th>Stock ID</th><td>{{stockId}}</td></tr><tr><th>Email / ID</th><td>{{email}}</td></tr><tr><th>Password</th><td>{{password}}</td></tr><tr><th>Original Expiry</th><td>{{originalExpiry}}</td></tr><tr><th>Profiles Added</th><td>{{profilesAdded}}</td></tr><tr><th>Available Profiles</th><td>{{availableProfiles}}</td></tr><tr><th>Status</th><td>{{status}}</td></tr><tr><th>Price</th><td>৳{{price}}</td></tr></table>', buttons:[] },
  stock_list_hybrid: { format:"rich_html", html:'<h2>📦 STOCK MANAGEMENT · HYBRID</h2><p><b>{{product}}</b> · {{stockId}}</p><table bordered compact><tr><th>PROFILE / CUSTOMER</th><th>EXPIRY</th><th>ACTIONS</th></tr><tr><td><b>{{profile1}}</b><br/>{{customer1}}</td><td>{{expiry1}}</td><td><tg-button type="callback_data" data="stock_preview_action:edit:profile1">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile1">DELETE</tg-button></td></tr><tr><td><b>{{profile2}}</b><br/>{{customer2}}</td><td>{{expiry2}}</td><td><tg-button type="callback_data" data="stock_preview_action:edit:profile2">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile2">DELETE</tg-button></td></tr><tr><td><b>{{profile3}}</b><br/>{{customer3}}</td><td>{{expiry3}}</td><td><tg-button type="callback_data" data="stock_preview_action:edit:profile3">EDIT</tg-button> <tg-button type="callback_data" data="stock_preview_action:delete:profile3">DELETE</tg-button></td></tr></table><h3>PROFILE DETAILS</h3><table bordered compact><tr><th>Profile</th><th>Extra Days</th><th>Status</th></tr><tr><td>{{profile1}}</td><td>{{extra1}}</td><td>{{status1}}</td></tr><tr><td>{{profile2}}</td><td>{{extra2}}</td><td>{{status2}}</td></tr><tr><td>{{profile3}}</td><td>{{extra3}}</td><td>{{status3}}</td></tr></table>', buttons:[] },
  reseller_directory: { format:"rich_html", html:'<h2>🤝 EH GAMESHOP · RESELLER DIRECTORY</h2><table bordered compact><tr><th>RESELLER</th><th>ACCOUNT</th><th>CREDIT</th></tr><tr><td><b>{{resellerName}}</b><br/>@{{username}}<br/><code>{{resellerId}}</code></td><td>{{status}}</td><td>{{creditStatus}}</td></tr><tr><td><b>{{resellerName2}}</b><br/>@{{username2}}<br/><code>{{resellerId2}}</code></td><td>{{status2}}</td><td>{{creditStatus2}}</td></tr></table><tg-button-row><tg-button type="callback_data" data="preview_reseller_action:active">ACTIVE</tg-button><tg-button type="callback_data" data="preview_reseller_action:credit">CREDIT ON</tg-button></tg-button-row><p>Sample only · No real reseller record is created.</p>', buttons:[] },
  reseller_profile: { format:"rich_html", html:'<p align="center"><b>WELCOME</b></p><p align="center"><b>TO</b></p><p align="center"><b>✨ RESELLER NETWORK ✨</b></p><table bordered compact><tr><th>NAME</th><td><b>{{resellerName}}</b></td></tr><tr><th>USERNAME</th><td>@{{username}}</td></tr><tr><th>RESELLER ID</th><td><code>{{resellerId}}</code></td></tr><tr><th>ACCOUNT STATUS</th><td><tg-button type="disabled" style="success">{{status}}</tg-button></td></tr><tr><th>CREDIT STATUS</th><td><tg-button type="disabled" style="success">{{creditStatus}}</tg-button></td></tr><tr><th>TIER</th><td>{{tier}}</td></tr><tr><th>JOINED</th><td>{{joinedAt}}</td></tr><tr><th>LAST SEEN</th><td>{{lastSeen}}</td></tr></table><h3>RESELLER PRIORITY PRIVILEGES</h3><blockquote><b>⚡ Priority Order Processing</b></blockquote><blockquote><b>⏱ 30-Minute Delivery Guarantee</b></blockquote><blockquote><b>🏷 Special Reseller Pricing</b></blockquote><blockquote><b>💳 Credit Purchase Facility</b></blockquote><blockquote><b>📊 Personal Order History &amp; Reports</b></blockquote>', buttons:[] }
};
function migratePreviewTemplateDefaults(){
  const saved=data.settings?.previewTemplates;
  if(!saved||typeof saved!=="object"||Array.isArray(saved))return false;
  let changed=false;
  for(const key of Object.keys(LEGACY_PREVIEW_TEMPLATE_DEFAULTS)){
    const current=saved[key],legacy=LEGACY_PREVIEW_TEMPLATE_DEFAULTS[key];
    if(!current||(current.format===legacy.format&&current.html===legacy.html&&current.text===legacy.text&&current.parse_mode===legacy.parse_mode&&JSON.stringify(current.buttons||[])===JSON.stringify(legacy.buttons||[]))){
      saved[key]=JSON.parse(JSON.stringify(DEFAULT_PREVIEW_TEMPLATES[key]));changed=true;
    }
  }
  if(changed)data.settings.previewTemplates=saved;
  return changed;
}
function underlinePlainText(value){return Array.from(String(value||'')).map(ch=>ch===' '?' ':ch+'\u0332').join('');}
function deliveryCopyText(product,packageName,email,password,profile,pin,expiry){
 const heading=underlinePlainText(`${product||'Product'} — ${packageName||'Standard'}`);
 return `${heading}\n\nACCOUNT DETAILS\n📧 Email: ${email||'N/A'}\n🔑 Password: ${password||'N/A'}\n👤 Profile: ${profile||'N/A'}\n🔐 PIN: ${pin||'N/A'}\n📅 Expiry: ${expiry||'N/A'}`;
}
function activePreviewTemplates(){ const saved=data.settings?.previewTemplates||{}; return { ...DEFAULT_PREVIEW_TEMPLATES, ...saved, customer_delivery_new:DEFAULT_PREVIEW_TEMPLATES.customer_delivery_new, reseller_delivery_new:DEFAULT_PREVIEW_TEMPLATES.reseller_delivery_new }; }
// Auto account delivery uses one canonical compact card, matching /deliverydemo.
function selectedDeliveryTemplate(role='customer'){return role==='reseller'?'reseller_delivery_new':'customer_delivery_new';}
function orderHistoryTableHtml(order,item){const events=[['🛒','Order Created',order.createdAt],['⏳','Pending',order.createdAt],['🔵','Order Accepted',item?.acceptedAt||order.acceptedAt],['🔄','Processing',item?.processingAt||order.processingAt],['🎉','Order Completed',item?.deliveredAt||order.completedAt]];const lastIndex=item?.status==='Completed'?4:item?.status==='Processing'?3:item?.status==='Accepted'?2:1;return `<table compact>${events.map(([icon,label,at],i)=>`<tr><td align="center"><b>${i===0?'🛒':i<=lastIndex?'●':'○'}</b>${i<events.length-1?'<br/>│':''}</td><td><b>${label}</b><br/>${at?`${fmtDate(at)} · ${formatDhakaTime(at)}`:'Pending'}</td></tr>`).join('')}</table>`;}
function deliveryCardMessage(order,item,stock,profile,expiry){
 const html=deliveryGalleryCard(item.product||order.product,{orderId:order.id,packageName:item.packageName||'Standard',email:stock.email,password:stock.password,profile:profile?.profile||item.profileName||'N/A',pin:profile?.pin||item.pin||'N/A',expiry:fmtDate(expiry||item.customerExpiry||profile?.customerExpiry)});
 return {rich:true,rich_message:{html}};
}
function deliveryTemplateValues(order,item,stock,profile){const expiry=item.customerExpiry||profile?.customerExpiry||'N/A';const copyText=`${stock.product} — ${item.packageName||'Standard'}\n\nEmail: ${stock.email}\nPassword: ${stock.password}\nProfile: ${profile?.profile||item.profileName||'N/A'}\nPIN: ${profile?.pin||item.pin||'N/A'}\nExpiry: ${fmtDate(expiry)}`;return {orderId:order.id,itemId:item.id,orderNumber:order.id,amount:`৳${Number(item.price||order.price||0)}`,product:stock.product,package:item.packageName||'Standard',profile:profile?.profile||item.profileName||'N/A',email:stock.email,password:stock.password,pin:profile?.pin||item.pin||'N/A',customerExpiry:fmtDate(expiry),callbackPrefix:'delivery',copyText,orderStatus:item.status||order.status,paymentStatus:order.paymentStatus||'Pending',timelineHtml:orderHistoryTableHtml(order,item),detailsHtml:'',previewFooter:'',toggleAction:'delivery_more',toggleLabel:'TAP TO VIEW'};}
const PREVIEW_TEMPLATE_KEYS=Object.keys(DEFAULT_PREVIEW_TEMPLATES);
function previewSampleData(name){
 const base={product:"Amazon Prime",package:"1 Month",orderId:"EHG-7K4P9Q2M",orderId2:"EHG-6N8R2D1P",itemId:"EHG-7K4P9Q2M-01",stockId:"STK-0001",email:"demo@example.com",password:"DemoPass123",stockStatus:"ACTIVE",profilesAdded:"3/6",profile:"Profile 1",pin:"1234",customerExpiry:"2026-12-04",extraDaysLine:"",copyText:"Amazon Prime\nEmail: demo@example.com\nPassword: DemoPass123\nProfile: Profile 1\nPIN: 1234\nExpiry: 04 Dec 2026",timelineHtml:"<pre>● ORDER PLACED · 07 Nov, 09:00 AM\n│\n● PAYMENT VERIFIED · 07 Nov, 09:05 AM\n│\n● DELIVERY COMPLETED · 07 Nov, 09:12 AM</pre>",kind:"1 DAY LEFT",originalExpiry:"2026-11-30",profiles:"Profile 1 — Demo Customer",availableProfiles:"3",date:"07 Nov 2026",date2:"06 Nov 2026",orders:"12",sales:"1,200",received:"900",due:"300",lastUpdated:"10 November 2026 at 01:11:49 AM",price:"80",resellerPrice:"70",quantity:"2",status:"ACTIVE",paymentStatus:"Verified",customerName:"Demo Customer",resellerName:"Demo Reseller",resellerName2:"Sample Reseller",username:"demo_reseller",username2:"sample_reseller",resellerId:"R-123456789",resellerId2:"R-123456780",creditStatus:"CREDIT ON",creditStatus2:"CREDIT OFF",tier:"Rate 1",joinedAt:"01 Nov 2026",lastSeen:"07 Nov 2026 · 09:30 AM",delivered:"8",paymentMethod:"bKash",transactionId:"DEMO123456",ticketId:"TKT-0001",subject:"Order delivery enquiry",message:"Please check my order status.",product2:"YouTube Premium",package2:"1 Month",price2:"120",profile1:"Profile 1",customer1:"Demo Customer",expiry1:"04 Dec 2026",extra1:"+4 Days",status1:"Assigned",profile2:"Profile 2",customer2:"Available",expiry2:"—",extra2:"—",status2:"Available",profile3:"Profile 3",customer3:"Sample Customer",expiry3:"10 Dec 2026",extra3:"+10 Days",status3:"Assigned"};
 if(name==='reseller_delivery'||name==='customer_delivery'){base.pin='1234';base.extraDaysLine='';base.callbackPrefix='preview_delivery';}
 if(name==='reseller_delivery_reference'||name==='customer_delivery_reference'){base.orderNumber=base.orderId;base.amount='৳250';base.customerExpiry=fmtDate(base.customerExpiry);base.timelineHtml='<table compact><tr><td>🛒</td><td><b>Order Created</b><br/>03 Dec 2026 · 09:30 PM</td></tr><tr><td>│</td><td><b>Pending</b><br/>03 Dec 2026 · 09:31 PM</td></tr><tr><td>●</td><td><b>Order Accepted</b><br/>03 Dec 2026 · 09:33 PM</td></tr><tr><td>●</td><td><b>Processing</b><br/>03 Dec 2026 · 09:34 PM</td></tr><tr><td>●</td><td><b>Order Completed</b><br/>03 Dec 2026 · 09:35 PM</td></tr></table>';base.copyText=`${base.product} — ${base.package}\n\nEmail: ${base.email}\nPassword: ${base.password}\nProfile: ${base.profile}\nPIN: ${base.pin}\nExpiry: ${base.customerExpiry}`;base.previewFooter='<p><i>DEMO PREVIEW — sample credentials only.</i></p>';}
 if(name==='reseller_delivery_new'||name==='customer_delivery_new'){base.pin='1234';base.extraDaysLine='';base.callbackPrefix='preview_delivery_new';base.toggleAction='preview_delivery_new_more';base.toggleLabel='TAP TO VIEW';base.detailsHtml='';const sampleEmailLine=`📧 Email: ${base.email}`;base.copyText=deliveryCopyText(base.product,base.package,base.email,base.password,base.profile,base.pin,fmtDate(base.customerExpiry)).replace(`📧 Email: ${base.email}`,sampleEmailLine); // Includes the customer email in the copy payload.
 }
 return base;
}
function escapePreviewValue(value,mode){const v=String(value??"");if(mode==="HTML")return esc(v);if(mode==="MarkdownV2")return v.replace(/([_\*[\]()~`>#+\-=|{}.!\\])/g,"\\$1");if(mode==="Markdown")return v.replace(/([_*`\[])/g,"\\$1");return v;}
function fillPreviewString(template, values, mode, escapeValues=true){return String(template??"").replace(/{{\s*([a-zA-Z0-9_]+)\s*}}/g,(_,key)=>(['timelineHtml','detailsHtml','previewFooter'].includes(key))?String(values[key]??''):escapeValues?escapePreviewValue(values[key],mode):String(values[key]??""));}
function renderPreview(name, values={}, {adminPreview=false}={}){
  if(/^(?:customer|reseller)_delivery(?:_new|_reference)?$/.test(name))values={...values,product:deliveryDisplay(values.product,adminPreview?'admin':name.startsWith('reseller')?'reseller':'customer')};
  if(name==='admin_order')values={...values,product:deliveryDisplay(values.product,'admin')};
  const cfg=activePreviewTemplates()[name] || DEFAULT_PREVIEW_TEMPLATES[name];
  if(!cfg) throw new Error(`Preview template '${name}' is missing or invalid`);
  const mode=cfg.format==="rich_markdown"?"Markdown":(cfg.parse_mode||"HTML");
  const keyboardRows=(Array.isArray(cfg.buttons)?cfg.buttons:[]).map(row=>(Array.isArray(row)?row:[]).map(b=>{
    const out={text:fillPreviewString(b.text||"Button",values,null,false)};
    if(b.url)out.url=fillPreviewString(b.url,values,null,false);
    if(b.callback_data)out.callback_data=fillPreviewString(b.callback_data,values,null,false);
    if(b.copy_text)out.copy_text={text:fillPreviewString(b.copy_text,values,null,false)};
    return out;
  }).filter(b=>b.url||b.callback_data||b.copy_text));
  const options={};if(keyboardRows.some(r=>r.length))options.reply_markup={inline_keyboard:keyboardRows.filter(r=>r.length)};
  if(cfg.format==="rich_html"||cfg.format==="rich_markdown"||cfg.rich_message){
    const key=cfg.format==="rich_markdown"?"markdown":"html";
    let source=cfg[key]??cfg.text;
    if(key==='html'&&/^(?:customer|reseller)_delivery(?:_new|_reference)?$/.test(name)&&typeof source==='string')source=source.replaceAll('<th>PASSWORD</th>','<th>⚿ PASSWORD</th>').replaceAll('<th>PROFILE</th>','<th>모 PROFILE</th>').replaceAll('<th>PIN</th>','<th>⚲ PIN</th>').replaceAll('🔑 <b>Password</b>','⚿ <b>Password</b>').replaceAll('👤 <b>Profile</b>','모 <b>Profile</b>').replaceAll('📌 <b>PIN</b>','⚲ <b>PIN</b>');
    if(typeof source!=="string")throw new Error(`Rich ${key} template content is required`);
    return {rich:true,rich_message:{[key]:fillPreviewString(source,values,mode,true)},options};
  }
  if(typeof cfg.text!=="string")throw new Error(`Preview template '${name}' requires text`);
  const text=fillPreviewString(cfg.text,values,mode,true);if(cfg.parse_mode)options.parse_mode=cfg.parse_mode;
  return {rich:false,text,options};
}
async function sendPreviewMessage(chatId,rendered){
  if(rendered.rich)return bot.telegram.callApi("sendRichMessage",{chat_id:Number(chatId),rich_message:rendered.rich_message,...rendered.options});
  return bot.telegram.sendMessage(Number(chatId),rendered.text,rendered.options);
}
function orderStatusHtml(order){
 const items=(order.items||[]).map(i=>`<tr><td>${esc(i.product||order.product||'Item')}</td><td>${esc(i.packageName||'—')}</td><td><b>${esc(i.status||order.status||'Pending')}</b></td></tr>`).join('');
 return `<h2>🧾 EH GAMESHOP · ORDER UPDATE</h2><table bordered compact><tr><th>ORDER ID</th><td><code>${esc(order.id)}</code></td></tr><tr><th>PRODUCT</th><td>${esc(order.product||order.packageName||'Order')}</td></tr><tr><th>ORDER STATUS</th><td><b>${esc(order.adminHold?'ON HOLD':order.status||'Pending')}</b></td></tr><tr><th>PAYMENT STATUS</th><td><b>${esc(order.paymentStatus||'Pending')}</b></td></tr><tr><th>AMOUNT</th><td>৳${Number(order.price||0).toLocaleString('en-BD')}</td></tr></table>${order.customerCredit?'<p>Previous credit: ৳'+(order.customerCredit.appliedMinor/100).toFixed(2)+' · New payment: ৳'+customerCredit.payable(order).toFixed(2)+'</p>':''}${order.customerCreditIssued?'<p>Verified payment credited: ৳'+(order.customerCreditIssued.minor/100).toFixed(2)+'</p>':''}${items?`<h3>ORDER ITEMS</h3><table bordered compact><tr><th>PRODUCT</th><th>PACKAGE</th><th>STATUS</th></tr>${items}</table>`:''}<p>EH Gameshop · Your order status is kept up to date in this message.</p>${unpaidCheckout.lateClaimable(order)?'<p>Payment time expired. Do not pay again. If you already paid, submit your original Transaction ID for verification.</p><tg-button-row><tg-button type="callback_data" data="cc:late:'+esc(order.id)+'">ALREADY PAID?</tg-button></tg-button-row>':''}${topup.awaitingUid(order)?'<p>Payment verified. Submit your Player UID.</p><tg-button-row><tg-button type="callback_data" style="primary" data="cc:ffuid:'+esc(order.id)+'">SUBMIT PLAYER UID</tg-button></tg-button-row>':''}`;
}
function dueReviewHtml(request){
 const actions=duePayment.awaitingAuto(request)?'':request.status==='Pending'?`<tg-button-row>${request.transactionOnly?'':'<tg-button type="callback_data" style="success" data="duepay:confirm:'+esc(request.id)+'">CONFIRM PAYMENT</tg-button>'}<tg-button type="callback_data" style="danger" data="duepay:reject:${esc(request.id)}">REJECT</tg-button></tg-button-row>`:`<tg-button-row><tg-button type="disabled" style="${request.status==='Confirmed'?'success':'danger'}">${esc(request.status)}</tg-button></tg-button-row>`;
 return `<h2>💳 RESELLER DUE CLEARANCE REQUEST</h2><table bordered compact><tr><th>RESELLER</th><td>${esc(request.resellerName)} · <code>R-${esc(request.resellerId)}</code></td></tr><tr><th>AMOUNT</th><td><b>${request.amount==null?'Awaiting SMS':'৳'+Number(request.amount).toFixed(2)}</b></td></tr><tr><th>METHOD</th><td>${esc(request.paymentMethod||'Auto detect')}</td></tr><tr><th>TRANSACTION ID</th><td><code>${esc(request.transactionId)}</code></td></tr><tr><th>REQUEST</th><td><code>${esc(request.id)}</code></td></tr><tr><th>STATUS</th><td><b>${esc(request.status==='Confirmed'&&request.confirmedBy==='SMS Activity'?'AUTO VERIFIED':duePayment.verificationState(request))}</b></td></tr></table>${actions}`;
}
function dueResellerStatusHtml(request){return require('./lib/reseller-payment-receipt').receipt(data,request);}
const dueNoticeInFlight=new Map();
async function sendDueClearanceMessages(request){
 if(duePayment.awaitingAuto(request))return;
 if(dueNoticeInFlight.has(request.id))return dueNoticeInFlight.get(request.id);
 const task=deliverDueClearanceMessages(request);dueNoticeInFlight.set(request.id,task);try{return await task;}finally{dueNoticeInFlight.delete(request.id);}
}
async function deliverDueClearanceMessages(request){
 request.telegramMessages||=[];
 for(const adminId of ADMIN_IDS)try{if(request.telegramMessages.some(ref=>ref.kind==='admin_due_review'&&String(ref.chatId)===String(adminId)))continue;const sent=await adminTopics.telegram('due',bot.telegram).callApi('sendRichMessage',{chat_id:Number(adminId),rich_message:{html:dueReviewHtml(request)}});domain.trackTelegramMessage(request,{chatId:sent.chat.id,messageId:sent.message_id,kind:'admin_due_review'});}catch(e){console.error('Admin due review message failed:',request.id,e.message);}
 try{if(data.resellers?.[String(request.resellerId)]?.channel!=='whatsapp_only'&&!request.telegramMessages.some(ref=>['reseller_due_confirmed','reseller_due_status'].includes(ref.kind))){const confirmed=request.status==='Confirmed';const sent=await bot.telegram.callApi('sendRichMessage',{chat_id:Number(request.resellerId),rich_message:{html:dueResellerStatusHtml(request)}});domain.trackTelegramMessage(request,{chatId:sent.chat.id,messageId:sent.message_id,kind:confirmed?'reseller_due_confirmed':'reseller_due_status'});}}catch(e){console.error('Reseller due status message failed:',request.id,e.message);}
 if([...ADMIN_IDS].every(id=>request.telegramMessages.some(ref=>ref.kind==='admin_due_review'&&String(ref.chatId)===String(id)))&&(data.resellers?.[String(request.resellerId)]?.channel==='whatsapp_only'||request.telegramMessages.some(ref=>['reseller_due_confirmed','reseller_due_status'].includes(ref.kind))))request.reviewNoticeSentAt=new Date().toISOString();else request.reviewNoticeRetryAt=new Date(Date.now()+60000).toISOString();await saveData();
}
async function checkDueReviewWindows(){
 for(const request of data.dueClearanceRequests||[]){if(request.status==='Pending'&&request.autoVerifyUntil&&!duePayment.awaitingAuto(request)&&!request.reviewNoticeSentAt&&!(Date.parse(request.reviewNoticeRetryAt)>Date.now())&&!dueNoticeInFlight.has(request.id)){try{await sendDueClearanceMessages(request);if(request.status!=='Pending')await syncDueClearanceMessages(request);}catch(e){console.warn('Due review fallback notice failed',request.id,e.message);}}}
}
async function syncDueClearanceMessages(request){
 return syncDueMessages({request,telegram:bot.telegram,save:saveData,renderReseller:dueResellerStatusHtml,
  render:async(_owner,ref)=>({rich:true,rich_message:{html:ref.kind==='reseller_due_status'?dueResellerStatusHtml(request):dueReviewHtml(request)}}),
  sendFallback:async(ref,rendered)=>bot.telegram.callApi('sendRichMessage',{chat_id:Number(ref.chatId),rich_message:rendered.rich_message})
 });
}
function topupDeliveryHtml(order){
 const state=topup.deliveryState(order);
 const delivery=topup.delivery({name:order.packageName,quantity:order.deliveryQuantity,unit:order.deliveryUnit,category:order.packageCategory});
 const label=state==='ready'?'READY FOR TOP-UP':state==='notify'?'COMPLETED · NOTIFICATION PENDING':state==='completed'?'DELIVERED':state==='closed'?'CLOSED':state==='awaiting_uid'?'PAYMENT VERIFIED · WAITING FOR PLAYER UID':'WAITING FOR VERIFIED PAYMENT';
 const action=state==='ready'?'<tg-button-row><tg-button type="callback_data" style="success" data="ffdone:ask:'+esc(order.id)+'">CONFIRM DELIVERY</tg-button></tg-button-row>':state==='notify'?'<tg-button-row><tg-button type="callback_data" data="ffdone:yes:'+esc(order.id)+'">RETRY CUSTOMER NOTIFICATION</tg-button></tg-button-row>':'';
 return '<h2>🎮 FREE FIRE · DELIVERY MANAGEMENT</h2><table bordered compact><tr><th>ORDER</th><td><code>'+esc(order.id)+'</code></td></tr><tr><th>CUSTOMER</th><td>'+esc(order.customerName||'Customer')+'</td></tr><tr><th>PLAYER UID</th><td><code>'+esc(order.uid)+'</code></td></tr><tr><th>CATEGORY</th><td>'+esc(order.packageCategory||'—')+'</td></tr><tr><th>PACKAGE</th><td>'+esc(order.packageName)+'</td></tr><tr><th>DELIVERY</th><td>'+esc(delivery)+'</td></tr><tr><th>AMOUNT</th><td>৳'+esc(order.price)+'</td></tr><tr><th>PAYMENT</th><td>'+esc(order.paymentStatus)+'</td></tr><tr><th>STATUS</th><td><b>'+label+'</b></td></tr></table>'+(state==='ready'?'<p>Purchase this exact package for the Player UID above. Confirm delivery only after the top-up succeeds.</p>':'')+action;
}
function topupDeliveryNoticeHtml(order){
 return '<h2>🎮 FREE FIRE · TOP-UP COMPLETED</h2><table bordered compact><tr><th>ORDER</th><td><code>'+esc(order.id)+'</code></td></tr><tr><th>PLAYER UID</th><td><code>'+esc(order.uid)+'</code></td></tr><tr><th>PACKAGE</th><td>'+esc(order.packageName)+'</td></tr><tr><th>DELIVERED</th><td>'+esc(topup.delivery({name:order.packageName,quantity:order.deliveryQuantity,unit:order.deliveryUnit,category:order.packageCategory}))+'</td></tr><tr><th>STATUS</th><td>COMPLETED</td></tr></table>';
}
function adminPaymentReviewHtml(order){
 if(order.orderType==='Free Fire Top-up'&&order.paymentStatus==='Verified')return topupDeliveryHtml(order);
 if(serviceDelivery.manual(order)&&order.paymentStatus==='Verified')return serviceOrderHtml(order);
 const actions=order.paymentStatus==='Pending Verification'?`<tg-button-row><tg-button type="callback_data" style="success" data="payverify:${esc(order.id)}">VERIFY PAYMENT</tg-button><tg-button type="callback_data" style="danger" data="payreject:${esc(order.id)}">REJECT PAYMENT</tg-button></tg-button-row>`:`<tg-button-row><tg-button type="disabled" style="${order.paymentStatus==='Verified'?'success':'danger'}">${esc(order.paymentStatus||'UPDATED')}</tg-button></tg-button-row>`;
 return `<h2>💳 ADMIN · PAYMENT REVIEW</h2><table bordered compact><tr><th>ORDER</th><td><code>${esc(order.id)}</code></td></tr><tr><th>CUSTOMER</th><td>${esc(order.customerName||'Customer')}</td></tr><tr><th>AMOUNT</th><td>৳${Number(order.price||0).toLocaleString('en-BD')}</td></tr>${order.customerCredit?'<tr><th>PREVIOUS CREDIT</th><td>৳'+(order.customerCredit.appliedMinor/100).toFixed(2)+'</td></tr><tr><th>NEW PAYMENT</th><td>৳'+customerCredit.payable(order).toFixed(2)+'</td></tr>':''}<tr><th>METHOD</th><td>${esc(order.paymentMethod||'—')}</td></tr><tr><th>TRANSACTION ID</th><td><code>${esc(order.transactionId||'—')}</code></td></tr><tr><th>PAYMENT</th><td><b>${esc(order.paymentStatus||'Pending')}</b></td></tr><tr><th>ORDER STATUS</th><td>${esc(order.status||'Pending')}</td></tr></table>${actions}${!order.resellerId&&order.paymentStatus==='Verified'&&(order.items||[]).some(i=>!customerDelivery.error(order,i))?'<tg-button-row><tg-button type="callback_data" style="primary" data="custdel:open:'+esc(order.id)+'">DELIVERY MANAGEMENT</tg-button></tg-button-row>':''}${canIssueCustomerCredit(order)?'<tg-button-row><tg-button type="callback_data" data="ccredit:open:'+esc(order.id)+'">CANCEL &amp; CREDIT PAYMENT</tg-button></tg-button-row>':''}<tg-button-row><tg-button type="callback_data" style="primary" data="oc:open:'+esc(order.id)+'">ORDER MANAGEMENT</tg-button></tg-button-row>`;
}
function timelineTime(value){return formatDhakaDateTime(value,{year:false,missing:'Time not recorded'});}
function orderTimelineHtml(order,item,deliveryAt=null){const created=timelineTime(order.createdAt);const payment=order.resellerId?`● RESELLER CREDIT ORDER · ◷ ${created}`:order.paymentStatus==='Verified'?`● PAYMENT VERIFIED · ◷ ${timelineTime(order.paymentVerifiedAt)}`:`○ PAYMENT ${String(order.paymentStatus||'PENDING').toUpperCase()} · ◷ ${created}`;const deliveredAt=deliveryAt||item?.deliveredAt;const delivery=(item?.status==='Completed'||deliveryAt)?`● DELIVERY COMPLETED · ◷ ${timelineTime(deliveredAt)}`:`○ DELIVERY PENDING · ◷ ${timelineTime(order.updatedAt||order.createdAt)}`;return `<pre>● ORDER PLACED · ${created}\n│\n${payment}\n│\n${delivery}</pre>`;}
function appendOrderState(rendered,order,item){
 const status=`<p><b>ORDER STATUS:</b> ${esc(item?.status||order.status||'Pending')}</p><p><b>PAYMENT:</b> ${esc(order.paymentStatus||'Pending')}</p>`;
 if(rendered?.rich){const rich=rendered.rich_message||{};if(rich.html&&!/ORDER STATUS/i.test(rich.html))rich.html+=status;else if(rich.markdown&&!/ORDER STATUS/i.test(rich.markdown))rich.markdown+=`\n\n**ORDER STATUS:** ${item?.status||order.status||'Pending'}\n**PAYMENT:** ${order.paymentStatus||'Pending'}`;}
 else if(rendered&&!/ORDER STATUS/i.test(rendered.text||''))rendered.text+=`\n\nOrder Status: ${item?.status||order.status||'Pending'}\nPayment: ${order.paymentStatus||'Pending'}`;
 return rendered;
}
async function sendOrderStatusMessage(chatId,order){
 const id=String(chatId||'');if(!/^\d{5,20}$/.test(id))return null;
 const sent=await bot.telegram.callApi('sendRichMessage',{chat_id:Number(id),rich_message:{html:orderStatusHtml(order)}});
 domain.trackTelegramMessage(order,{chatId:sent.chat.id,messageId:sent.message_id,kind:'order_status'});await saveData();return sent;
}
async function ensureOrderStatusMessage(order,chatId){
 if(order?.deliveryMode==='Auto'&&order.orderType!=='Free Fire Top-up'&&!serviceDelivery.manual(order))return null;
 const exists=(order.telegramMessages||[]).some(r=>String(r.chatId)===String(chatId)&&r.kind==='order_status');
 if(exists)return null;
 try{return await sendOrderStatusMessage(chatId,order);}catch(e){console.error('Order status message could not be sent:',order.id,e.message);return null;}
}
async function notifyAdminPaymentReview(order){
 for(const id of ADMIN_IDS){
  if((order.telegramMessages||[]).some(r=>String(r.chatId)===String(id)&&r.kind==='admin_payment_review'))continue;
  try{const sent=await adminTopics.telegram('payments',bot.telegram).callApi('sendRichMessage',{chat_id:Number(id),rich_message:{html:adminPaymentReviewHtml(order)}});domain.trackTelegramMessage(order,{chatId:sent.chat.id,messageId:sent.message_id,kind:'admin_payment_review'});}catch(e){console.error('Admin payment review message failed:',order.id,e.message);}
 }
 await saveData();
}
async function syncOrderTelegramMessages(order,{renameDeliveryRefs=new Set()}={}){
 if(!order)return {total:0,edited:0,replaced:0,failed:0,skipped:0};
 const relatedProfiles=(order.items||[]).filter(item=>!item.profileReleasedAt).map(item=>{const st=stocks.find(x=>String(x.id)===String(item.stockId));return st?.profiles?.find(p=>String(p.id)===String(item.stockProfileId));}).filter(Boolean);
 const targets=[order,...(order.items||[]),...relatedProfiles];
 await refreshResellerAdminNotice(order);
 return syncTrackedMessages({targets,filterRef:ref=>!renameDeliveryRefs.has(String(ref.chatId)+':'+String(ref.messageId))&&!(order.deliveryMode==='Auto'&&order.orderType!=='Free Fire Top-up'&&ref.kind==='order_status')&&!['reseller_admin_order','youtube_invite_progress','youtube_test_progress'].includes(ref.kind),telegram:bot.telegram,save:saveData,
  render:async(owner,ref)=>{
   if(owner===order&&ref.kind==='admin_payment_review')return {rich:true,rich_message:{html:adminPaymentReviewHtml(order)}};
   if(owner===order&&ref.kind==='admin_service_delivery')return {rich:true,rich_message:{html:serviceOrderHtml(order)}};
   if(owner===order&&ref.kind==='admin_topup_delivery')return {rich:true,rich_message:{html:topupDeliveryHtml(order)}};
   if(owner!==order&&order.orderType==='Free Fire Top-up'&&ref.kind==='topup_delivery')return {rich:true,rich_message:{html:topupDeliveryNoticeHtml(order)}};
   if(owner===order&&ref.kind==='order_status')return {rich:true,rich_message:{html:orderStatusHtml(order)}};
   const item=owner===order?null:(order.items||[]).find(i=>i===owner||String(i.stockProfileId||'')===String(owner.id||''));
   if(item?.profileReleasedAt)return {rich:true,rich_message:{html:orderStatusHtml(order)+'<p>Profile subscription ended. Contact support for renewal.</p>'}};
   if(item&&spotifyStock.isSpotify(item.product||order.product)&&ref.kind==='delivery'&&String(ref.chatId)===customerDelivery.recipient(order,item)){
    const st=stocks.find(s=>String(s.id)===String(item.stockId));const snap=item.deliverySnapshot||item;
    if(st||snap.accountEmail&&snap.accountPassword)return spotifyStock.render(order,item,st||{email:snap.accountEmail,password:snap.accountPassword},fmtDate(item.customerExpiry));
   }
   if(item?.manualDelivery&&ref.kind==='delivery'&&String(ref.chatId)===customerDelivery.recipient(order,item)){
    if(item.directDelivery)return direct.render(order,item);
    const snap=item.deliverySnapshot||item;
    return renderPreview(order.deliveryTemplateKey||selectedDeliveryTemplate('customer'),deliveryTemplateValues(order,item,{product:item.product||order.product,email:snap.accountEmail,password:snap.accountPassword},{profile:snap.profileName,pin:snap.pin,customerExpiry:item.customerExpiry}));
   }
   if(item?.directDelivery&&ref.kind==='delivery'&&String(ref.chatId)===customerDelivery.recipient(order,item))return direct.render(order,item);
   if(item){const stock=stocks.find(s=>String(s.id)===String(item.stockId)),profile=stock?.profiles?.find(p=>String(p.id)===String(item.stockProfileId));
    if(stock){const type=order.deliveryTemplateKey||(order.resellerId?'reseller_delivery':'customer_delivery');
     const rendered=renderPreview(type,deliveryTemplateValues(order,item,stock,profile));return type.endsWith('_reference')?rendered:appendOrderState(rendered,order,item);
    }
   }
   return {rich:true,rich_message:{html:orderStatusHtml(order)}};
  },
  sendFallback:async(ref,rendered)=>sendPreviewMessage(Number(ref.chatId),rendered)
 });
}
const adminPreviewMessageRefs=new Map();
async function sendOrEditAdminPreview(chatId,rendered){
 const id=String(chatId),previous=adminPreviewMessageRefs.get(id);
 if(previous){
  try{
   const args={chat_id:Number(chatId),message_id:Number(previous),...(rendered.rich?{rich_message:rendered.rich_message}:{text:rendered.text}),...rendered.options};
   await bot.telegram.callApi('editMessageText',args);
   return {message_id:Number(previous),updatedExisting:true};
  }catch(error){if(/message is not modified/i.test(error.message||''))return {message_id:Number(previous),updatedExisting:true};try{await bot.telegram.deleteMessage(Number(chatId),Number(previous));}catch{}}
 }
 const sent=await sendPreviewMessage(chatId,rendered);adminPreviewMessageRefs.set(id,String(sent.message_id));
 return {message_id:sent.message_id,updatedExisting:false};
}

function money(value) { return `৳${Math.round((Number(value) || 0) * 100) / 100}`; }
function esc(value) {
  return String(value ?? "N/A").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;"
  })[c]);
}

function shorten(value, max = 32) {
  const s = String(value || "N/A");
  return esc(s.length > max ? s.slice(0, Math.max(1, max - 1)) + "…" : s);
}

function dhakaTime(value) {
  return formatDhakaDateTime(value,{missing:'N/A'});
}

function getTheme(order) {
  const value = `${order.product || ""} ${order.category || ""}`.toLowerCase();

  if (/free fire|diamond|gaming|game/.test(value)) {
    return { title: "GAMING", color: "#69B8D8", symbol: "◆" };
  }
  if (/youtube|netflix|spotify|ott|streaming/.test(value)) {
    return { title: "STREAMING", color: "#E58A8A", symbol: "▶" };
  }
  if (/vpn/.test(value)) {
    return { title: "PRIVACY & SECURITY", color: "#78BCA2", symbol: "◇" };
  }
  return { title: "DIGITAL PRODUCT", color: "#B4A0D9", symbol: "◆" };
}

async function getCustomerPhoto(userId) {
  try {
    const result = await bot.telegram.getUserProfilePhotos(Number(userId), 0, 1);
    if (!result || !result.total_count || !result.photos?.[0]?.length) return null;

    const photos = result.photos[0];
    const best = photos[photos.length - 1];
    const fileUrl = await bot.telegram.getFileLink(best.file_id);
    const response = await fetch(fileUrl.href);
    if (!response.ok) return null;

    return await sharp(Buffer.from(await response.arrayBuffer()))
      .rotate()
      .resize(120, 120, { fit: "cover", position: "centre" })
      .png()
      .toBuffer();
  } catch (error) {
    console.log("Customer photo unavailable:", error.message);
    return null;
  }
}

function dataUri(buffer, mime = "image/png") {
  return `data:${mime};base64,${buffer.toString("base64")}`;
}

function loadOptionalImage(fileName) {
  const filePath = path.join(ASSET_DIR, fileName);
  if (!fs.existsSync(filePath)) return null;
  try {
    return fs.readFileSync(filePath);
  } catch {
    return null;
  }
}

// -------------------- STOCK + EXPIRY SYSTEM --------------------
const DEFAULT_PRICES = { Prime: 80, YouTube: 120, VPN: 100, "Free Fire": 150 };
const stockSellingPrice=require("./lib/stock-selling-price");
const stockDefaultPrice = product => Number(stockPrices[product] || (data.products || []).find(p => p.name === product)?.price || 0);
function selectedStockPlan(flow){
 if(flow.vpnPlanId){const p=(data.products||[]).find(x=>String(x.id)===flow.vpnPlanId&&x.active!==false&&x.brandId);return p&&vpnCatalog.listBrands(data).some(b=>b.brand.id===p.brandId)?p:null;}
 return flow.catalogRef?catalogStock.resolve(catalogStock.stockProducts(data.products),flow.catalogRef):null;
}
function stockFlowPrice(flow){
 const p=selectedStockPlan(flow);if(p)return Number(p.price||0);
 if(flow.spotifyDays)return 0;
 const matches=(data.products||[]).filter(p=>p.active!==false&&!serviceDelivery.manual(p)&&domain.normalizeProductKey(p.name)===domain.normalizeProductKey(flow.product));
 return matches.length===1?Number(matches[0].price||0):stockDefaultPrice(flow.product);
}
function seedStockCatalog(){return (data.products||[]).length?data.products:portalCatalog().filter(p=>!topup.isTopup(p.name)&&!String(p.id).startsWith('stock-spotify-'));}

const stockPrices = { ...DEFAULT_PRICES, ...(data.settings?.prices || {}) };
const stocks = data.stocks;
const stockFlows = new Map();
function preserveStockFlow(flow,action){return /^(?:stockprice:(?:default|custom)|vs:type:(?:login|code))$/.test(action)||/^link_customer_/.test(action)||Boolean(flow?.mode==='productEditor'&&/^pm:(?:choose:[a-f0-9]{12}:(?:account|manual|invite|activation|uid|featured|other|on|off)|save:[a-f0-9]{12})$/.test(action));}
// Cancel an old stock text prompt when a user chooses another action or menu.
bot.use(async (ctx, next) => {
  const id = ctx.from?.id;
  if (id && ctx.callbackQuery?.data) {
    const action = String(ctx.callbackQuery.data);
    if (!preserveStockFlow(stockFlows.get(id),action)) stockFlows.delete(id);
  }
  if (id && ctx.message?.text) {
    const input = String(ctx.message.text).trim();
    const activeFlow = stockFlows.get(id);
    if (activeFlow?.mode === "linkCustomer" && !isMenuInput(input,screenMenuLabels)) return next();
    const menuLabels = new Set([
      '🌐 Open EH Gameshop','📦 Stock Center','👤 Account & Profiles','📋 Orders / Reports',
      '🤝 Reseller Management','💳 Due Requests','🛠 Support Inbox','🤝 Reseller Panel',
      '📦 My Orders','🔎 Order Search','⌕ Order Search','🆘 Support','Back','⬅️ Back','Cancel','❌ Cancel','Main Menu'
    ]);
    if (isMenuInput(input,menuLabels,screenMenuLabels)) stockFlows.delete(id);
  }
  return next();
});
const STOCK_PRODUCTS = ["Prime", "YouTube", "VPN", "Crunchyroll"];
bot.command("cancel", async ctx => { stockFlows.delete(ctx.from.id); return ctx.reply("✅ Current input step cancelled. You can choose another menu or start again.", stockMenu()); });
bot.action('stock_cancel_flow',async ctx=>{await ctx.answerCbQuery('Cancelled');if(!await requireAdmin(ctx))return;stockFlows.delete(ctx.from.id);return showStockRichScreen(ctx,'<h2>❌ STOCK INPUT CANCELLED</h2><p>No Stock information was saved.</p><tg-button-row><tg-button type="callback_data" style="primary" data="stock_menu">BACK TO STOCK CENTER</tg-button></tg-button-row>');});


function parseDateInput(value) {
  const v = String(value || "").trim();
  let m = v.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) { const y=+m[1],mo=+m[2],day=+m[3],d=new Date(Date.UTC(y,mo-1,day)); return d.getUTCFullYear()===y&&d.getUTCMonth()===mo-1&&d.getUTCDate()===day?`${y}-${String(mo).padStart(2,'0')}-${String(day).padStart(2,'0')}`:null; }
  m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/);
  if (m) { let y=+m[3];if(y<100)y+=2000;const mo=+m[2],day=+m[1],d=new Date(Date.UTC(y,mo-1,day));return d.getUTCFullYear()===y&&d.getUTCMonth()===mo-1&&d.getUTCDate()===day?`${y}-${String(mo).padStart(2,'0')}-${String(day).padStart(2,'0')}`:null; }
  // Short user format: day + month only. Select the current year's date if today
  // or future; otherwise select the next occurrence in the following year.
  m = v.match(/^(\d{1,2})\s*[-/. ]\s*(\d{1,2})$/);
  if (m) {
    const day=+m[1],mo=+m[2];if(mo<1||mo>12||day<1||day>31)return null;
    const today=dhakaToday();let year=Number(today.slice(0,4));
    const make=(y)=>{const d=new Date(Date.UTC(y,mo-1,day));return d.getUTCFullYear()===y&&d.getUTCMonth()===mo-1&&d.getUTCDate()===day?`${y}-${String(mo).padStart(2,'0')}-${String(day).padStart(2,'0')}`:null;};
    let result=make(year);if(!result)return null;if(result<today)result=make(year+1);return result;
  }
  return null;
}
function dhakaToday() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year:"numeric", month:"2-digit", day:"2-digit" }).format(new Date()); }
function refreshStockLifecycle(stock,today=dhakaToday()){
  if(!stock||stock.lifecycleStatus==="Archived")return stock;
  if(stock.vpnUnit){if(stock.originalExpiry&&stock.originalExpiry<today){stock.status="Expired";stock.lifecycleStatus="Archived";}return stock;}
  const accountExpired=String(stock.originalExpiry||"")<today;
  const running=(stock.profiles||[]).filter(p=>p.active!==false&&p.status!=="Replaced"&&(p.customerId||p.customerLinked)&&p.customerExpiry&&String(p.customerExpiry)>=today);
  if(accountExpired){stock.status="Expired";stock.lifecycleStatus=running.length?"Expired":"Archived";if(!running.length)stock.archivedAt=stock.archivedAt||new Date().toISOString();}
  else if(stock.lifecycleStatus!=="Archived"){stock.lifecycleStatus="Active";if(!stock.profiles?.length)stock.status="Available";}
  stock.updatedAt=new Date().toISOString();return stock;
}
function refreshAllStockLifecycle(){let changed=false;for(const st of stocks){const before=`${st.lifecycleStatus||""}|${st.status||""}`;refreshStockLifecycle(st);const after=`${st.lifecycleStatus||""}|${st.status||""}`;if(before!==after)changed=true;}if(changed&&mongoCollection)saveData();return changed;}

function dateOnly(value) { const parsed = parseDateInput(value); return parsed ? new Date(`${parsed}T12:00:00+06:00`) : null; }
function addDays(date, days) { const d = new Date(date); d.setDate(d.getDate()+days); return d; }
function isoPlusDays(iso, days) { const d = new Date(`${iso}T12:00:00+06:00`); d.setDate(d.getDate()+days); return new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Dhaka",year:"numeric",month:"2-digit",day:"2-digit"}).format(d); }
function fmtDate(value) { const d = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00+06:00`) : new Date(value); if(Number.isNaN(d.getTime())) return "—"; return new Intl.DateTimeFormat("en-GB", { timeZone:"Asia/Dhaka", day:"2-digit", month:"short", year:"numeric" }).format(d); }
function fmtDateShort(value) { return fmtDate(value); }
// View Stock rows use DD/MM/YYYY so the date is as wide as the status badge next to it.
function fmtDateNumeric(value) { const d = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00+06:00`) : new Date(value); if(Number.isNaN(d.getTime())) return "—"; return new Intl.DateTimeFormat("en-GB", { timeZone:"Asia/Dhaka", day:"2-digit", month:"2-digit", year:"numeric" }).format(d); }
// Pads a badge label with no-break spaces to the width of a DD/MM/YYYY date (10 characters).
function stockBadgeText(label) { const n = Math.max(0, 10 - String(label).length), left = Math.floor(n / 2); return '\u00a0'.repeat(left) + label + '\u00a0'.repeat(n - left); }
function stockMenu() { return Markup.inlineKeyboard([
  [styledCallback("➕ Add Stock", "stock_add", "success"), styledCallback("📋 View Stock", "stock_view", "primary")],
  [styledCallback("💰 Default Price", "stock_set_price", "primary"), styledCallback("🔔 Expiry Reminders", "reminder_menu", "primary")],
  [styledCallback("🔗 Link Customer", "link_customer_menu", "primary"), styledCallback("🛠️ Account Update", "account_update_menu", "primary")],
  [styledCallback("📨 Account Update Notice", "account_notice_menu", "primary")]
]); }
function stockMenuRichHtml(){return `<h2>▦ 𝗦ᴛᴏᴄᴋ 𝗖ᴇɴᴛᴇʀ</h2><p>Manage stock accounts, profiles, expiry and account information.</p><tg-button-row><tg-button type="callback_data" style="success" data="pm:list:0">PRODUCT MANAGEMENT</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="success" data="stock_add">＋ ADD STOCK</tg-button><tg-button type="callback_data" style="primary" data="stock_view">📋 VIEW STOCK</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="stock_set_price">💰 DEFAULT PRICE</tg-button><tg-button type="callback_data" style="primary" data="reminder_menu">🔔 EXPIRY REMINDERS</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="stock_lifecycle_view">🗂 EXPIRED / ARCHIVED</tg-button><tg-button type="callback_data" style="link" data="stock_view">ACCOUNTS</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="link_customer_menu">🔗 LINK CUSTOMER</tg-button><tg-button type="callback_data" style="primary" data="account_update_menu">🛠️ ACCOUNT UPDATE</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="account_notice_menu">📨 ACCOUNT UPDATE NOTICE</tg-button></tg-button-row>`;}
function productKeyboardRichHtml(prefix){return padProductGrid(`<h2>🎮 SELECT PRODUCT</h2><p>Choose the product for this Stock Account.</p><table bordered compact><tr><td align="center" valign="middle"><tg-button type="callback_data" style="primary" data="${prefix}:Prime">▸ Prime Video</tg-button></td><td align="center" valign="middle"><tg-button type="callback_data" data="${prefix}:Crunchyroll">֎ Crunchyroll</tg-button></td></tr><tr><td align="center" valign="middle"><tg-button type="callback_data" style="danger" data="${prefix}:YouTube">[▷] YouTube</tg-button></td><td align="center" valign="middle"><tg-button type="callback_data" style="success" data="${prefix}:VPN">⚿ VPN</tg-button></td></tr></table>${prefix==='stockprod'?'<tg-button-row><tg-button type="callback_data" style="success" data="stockprod:Spotify">ᯤ SPOTIFY</tg-button></tg-button-row>':''}${prefix==='stockprod'?'<tg-button-row><tg-button type="callback_data" style="primary" data="stockcatalog:0">＋ OTHER PRODUCTS / CATALOG</tg-button></tg-button-row>':''}<tg-button-row><tg-button type="callback_data" style="link" data="stock_menu">← BACK TO STOCK CENTER</tg-button></tg-button-row>`);}
function stockInputProgressHtml(flow,title,extra=''){const rows=[['PRODUCT',flow.product],...(flow.spotifyDays||selectedStockPlan(flow)?[['PACKAGE',flow.spotifyDays?serviceDelivery.label(flow.spotifyDays):serviceDelivery.display(selectedStockPlan(flow))]]:[]),['EMAIL / ID',flow.email||'Not entered'],['PASSWORD',flow.password?'Entered':'Not entered'],['ORIGINAL EXPIRY',flow.originalExpiry?fmtDate(flow.originalExpiry):'Not entered'],['PRICE',flow.price??'Not selected']].map(([k,v])=>`<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join('');return `<h2>📦 ADD STOCK · ${esc(title)}</h2><table bordered compact>${rows}</table>${extra}<tg-button-row><tg-button type="callback_data" style="danger" data="stock_cancel_flow">CANCEL</tg-button></tg-button-row>`;}
async function showStockRichScreen(ctx,html,messageId=ctx.callbackQuery?.message?.message_id,chatId=ctx.callbackQuery?.message?.chat?.id||ctx.chat?.id){return editRichMessageOrSend({telegram:ctx.telegram,chatId,messageId,html});}

async function updateStockFlowRich(ctx,flow,html){if(flow?.messageId){try{return await ctx.telegram.callApi('editMessageText',{chat_id:flow.chatId||ctx.chat.id,message_id:flow.messageId,rich_message:{html}});}catch(e){if(/message is not modified/i.test(e.message||''))return;console.error('Stock input Rich Message edit failed:',e.message);}}const sent=await ctx.telegram.callApi('sendRichMessage',{chat_id:flow?.chatId||ctx.chat.id,rich_message:{html}});if(flow){flow.messageId=sent.message_id;flow.chatId=sent.chat.id;stockFlows.set(ctx.from.id,flow);}return sent;}
function productKeyboard(prefix) { return Markup.inlineKeyboard([
  [styledCallback("▸ Prime Video", `${prefix}:Prime`, "primary"),styledCallback("֎ Crunchyroll", `${prefix}:Crunchyroll`)],
  [styledCallback("[▷] YouTube", `${prefix}:YouTube`, "danger"),styledCallback("⚿ VPN", `${prefix}:VPN`, "success")],
  ...(prefix==="stockprod"?[[styledCallback("ᯤ SPOTIFY","stockprod:Spotify","success")],[styledCallback("＋ OTHER PRODUCTS / CATALOG","stockcatalog:0","primary")]]:[]),
  [styledCallback("⬅️ BACK", "stock_menu", "primary")]
]); }
async function saveStock(ctx, flow, price) {
  if(flow.crConnect){
    if(flow.connecting)return;
    if(!stockSellingPrice.positive(price)||String(flow.originalExpiry||"")<dhakaToday())return ctx.reply("Enter a valid future expiry and positive selling price.");
    flow.connecting=true;
    try{await handleCrunchyrollText.startConnection(ctx,{email:flow.email,password:flow.password,originalExpiry:flow.originalExpiry,price,customPrice:flow.step==="customPrice"});stockFlows.delete(ctx.from.id);}
    catch(e){flow.connecting=false;return ctx.reply("Connection could not start: "+e.message);}
    return;
  }
  if(topup.isTopup(flow.product)){stockFlows.delete(ctx.from.id);return ctx.reply("UID top-up cannot be saved as account stock. Use /topup.");}
  let selectedPlan=selectedStockPlan(flow);
  if((flow.catalogRef||flow.vpnPlanId)&&(!selectedPlan||selectedPlan.name!==flow.product))return ctx.reply("Package changed or archived. Reopen Add Stock.");
  if(!stockSellingPrice.positive(price))return ctx.reply("Enter a positive selling price.");
  if((direct.vpn(flow.product,data)||spotifyStock.isSpotify(flow.product))&&String(flow.originalExpiry||"")<dhakaToday())return ctx.reply("Account expiry must be today or later.");
  const previousProducts=data.products,previousDefault=stockPrices[flow.product],previousSettings=data.settings.prices;
  if(flow.spotifyDays&&!selectedPlan){
    const existing=(data.products||[]).filter(p=>spotifyStock.isSpotify(p.name)&&Number(p.durationDays)===flow.spotifyDays&&!serviceDelivery.manual(p));
    if(existing.length)return ctx.reply("This package already exists or is archived. Reopen Spotify and select its active package.");
    const now=new Date().toISOString();
    selectedPlan={id:crypto.randomUUID(),name:flow.product,category:"Music",package:serviceDelivery.label(flow.spotifyDays),durationDays:flow.spotifyDays,price:Number(price),fulfillmentType:"account",logo:"/assets/spotify.svg",active:true,createdAt:now,updatedAt:now};
    const seed=seedStockCatalog().filter(p=>!(spotifyStock.isSpotify(p.name)&&Number(p.durationDays)===flow.spotifyDays));
    data.products=[...seed,selectedPlan];
  }
  // The price entered in Add Stock is the base selling price for this package.
  // Explicit reseller discounts remain separate. Never change unrelated plans.
  if(selectedPlan){try{data.products=stockSellingPrice.updatePlan(data.products,selectedPlan,price);}catch(e){data.products=previousProducts;return ctx.reply(e.message);}}
  else if(flow.step==="customPrice"){
    const matching=(data.products||[]).filter(p=>p.active!==false&&!serviceDelivery.manual(p)&&domain.normalizeProductKey(p.name)===domain.normalizeProductKey(flow.product));
    if(matching.length>1)return ctx.reply("Multiple packages found. Choose the exact package before changing its selling price.");
    if(matching.length===1){selectedPlan=matching[0];data.products=stockSellingPrice.updatePlan(data.products,selectedPlan,price);}
  }
  const stock = { id:`STK-${String(data.nextStockId++).padStart(4,"0")}`, product:flow.product, email:flow.email, password:flow.password,
    originalExpiry:flow.originalExpiry, price:Number(price), status:"Available", lifecycleStatus:"Active", cycle:1, profiles:[], purchaseCycles:[], reminderSent:{}, addedAt:new Date().toISOString(), updatedAt:new Date().toISOString() };
  if(selectedPlan&&Number.isSafeInteger(Number(selectedPlan.durationDays))&&Number(selectedPlan.durationDays)>0){stock.catalogProductId=String(selectedPlan.id||selectedPlan.name);stock.packageName=serviceDelivery.display(selectedPlan);stock.durationDays=Number(selectedPlan.durationDays);}
  // VPN is a whole-account or activation-code stock unit, not a shared profile.
  if(direct.vpn(flow.product,data)){stock.vpnUnit=true;stock.credentialType=flow.credentialType||"login";if(flow.activationCode)stock.activationCode=flow.activationCode;}
  if(spotifyStock.isSpotify(stock.product)&&!spotifyStock.ensureSlot(stock,data,dhakaToday())){data.products=previousProducts;return ctx.reply("Spotify account already exists, is expired, or cannot be added safely. Check Stock Center.");}
  if(!selectedPlan&&flow.step==="customPrice")stockPrices[flow.product]=Number(price);
  stocks.push(stock); data.settings.prices = { ...stockPrices }; try{await saveData({strict:true});}catch(e){stocks.splice(stocks.indexOf(stock),1);data.products=previousProducts;if(previousDefault===undefined)delete stockPrices[flow.product];else stockPrices[flow.product]=previousDefault;data.settings.prices=previousSettings;return ctx.reply("Stock was not saved. Please retry.");} stockFlows.delete(ctx.from.id);await stockBecameAvailable();
  const html=`<h2>✅ STOCK ADDED SUCCESSFULLY</h2><table bordered compact><tr><th>STOCK ID</th><td><code>${esc(stock.id)}</code></td></tr><tr><th>PRODUCT</th><td>${esc(stock.product)}</td></tr>${stock.packageName?`<tr><th>PACKAGE</th><td>${esc(stock.packageName)}</td></tr>`:""}${spotifyStock.isSpotify(stock.product)?'<tr><th>DELIVERY</th><td>Account only</td></tr>':""}<tr><th>EMAIL / ID</th><td><code>${esc(stock.email)}</code></td></tr><tr><th>PASSWORD</th><td><code>${esc(stock.password)}</code></td></tr><tr><th>ACCOUNT EXPIRY</th><td>${fmtDate(stock.originalExpiry)}</td></tr><tr><th>BASE SELLING PRICE</th><td>৳${stock.price}</td></tr></table><p>Reseller special rates remain unchanged.</p><tg-button-row><tg-button type="callback_data" style="primary" data="stock_account:${esc(stock.id)}">VIEW STOCK ACCOUNT</tg-button><tg-button type="callback_data" style="primary" data="stock_menu">STOCK CENTER</tg-button></tg-button-row>`;
  if(flow.chatId&&flow.messageId){try{return await bot.telegram.callApi('editMessageText',{chat_id:flow.chatId,message_id:flow.messageId,rich_message:{html}});}catch(e){console.error('Stock added Rich Message update failed:',e.message);}}
  return bot.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}}).catch(()=>ctx.reply(`✅ Stock ${stock.id} added successfully.`,stockMenu()));
}
async function sendExpiryReminder(stock, daysLeft) {
  const activeProfiles=(stock.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted");
  const profileRows=activeProfiles.map((p,i)=>`<tr><td>${String(i+1).padStart(2,"0")} · ${esc(p.profile||`Profile ${i+1}`)}</td><td>${esc(p.customerName||p.customerId||"Available")}</td><td>${p.customerExpiry?esc(fmtDateShort(p.customerExpiry)):"—"}</td><td>${domain.extraDays(p.customerExpiry,stock.originalExpiry)>0?`+${domain.extraDays(p.customerExpiry,stock.originalExpiry)} Days`:"—"}</td></tr>`).join("")||'<tr><td colspan="4">No profiles linked.</td></tr>';
  const kind=daysLeft===7?"7 DAYS LEFT":daysLeft===3?"3 DAYS LEFT":daysLeft===1?"1 DAY LEFT":daysLeft===0?"EXPIRES TODAY":`${daysLeft} DAYS LEFT`;
  const alertTitle=daysLeft<0?"🚨 জরুরি সতর্কতা — অ্যাকাউন্টের মেয়াদ শেষ!":daysLeft===0?"🚨 আজই অ্যাকাউন্টের মেয়াদ শেষ হচ্ছে!":daysLeft===1?"⚠️ উচ্চ সতর্কতা — আর মাত্র ১ দিন বাকি!":`⚠️ সতর্কতা — আর ${daysLeft} দিন বাকি!`;const html=`<h2>🚨 ${esc(alertTitle)}</h2><p><b>দয়া করে দ্রুত ব্যবস্থা নিন। এই অ্যাকাউন্টের মেয়াদ শেষ হলে সংশ্লিষ্ট Profile/Service বন্ধ হয়ে যেতে পারে।</b></p><p><tg-button type="disabled" style="${daysLeft<=1?'danger':'primary'}">${kind}</tg-button></p><table bordered compact><tr><th>PRODUCT</th><td><b>${esc(stock.product)}</b></td></tr><tr><th>STOCK ID</th><td><code>${esc(stock.id)}</code></td></tr><tr><th>EMAIL / ID</th><td><code>${esc(stock.email)}</code></td></tr><tr><th>PASSWORD</th><td><code>${esc(stock.password)}</code></td></tr><tr><th>ORIGINAL EXPIRY</th><td><b>${esc(fmtDateShort(stock.originalExpiry))}</b></td></tr></table><h3>PROFILE DETAILS</h3><table bordered compact><tr><th>PROFILE</th><th>CUSTOMER</th><th>CUSTOMER EXPIRY</th><th>EXTRA DAYS</th></tr>${profileRows}</table><p><i>Admin reminder · EH Gameshop · Asia/Dhaka</i></p>`;
  const outcomes=await Promise.all([...ADMIN_IDS].map(async adminId=>{try{await adminTopics.telegram("expiry",bot.telegram).callApi("sendRichMessage",{chat_id:Number(adminId),rich_message:{html}});return true;}catch(e){console.error("Expiry reminder delivery failed for Admin",adminId,e.message);return false;}}));
  if(!outcomes.some(Boolean))throw Error('Reminder could not be delivered to any configured Admin');
}
// Overlap guard: a slow Telegram send must never let the next scheduled run send the same reminder twice.
let expiryChecksStartedAt = 0;
const withTimeout = (promise, ms, label = 'operation') => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms))]);
async function runExpiryChecks() { if (expiryChecksStartedAt && Date.now() - expiryChecksStartedAt < 10 * 60 * 1000) return; expiryChecksStartedAt = Date.now(); try { await runExpiryChecksOnce(); } finally { expiryChecksStartedAt = 0; } }
async function runExpiryChecksOnce() {
  refreshAllStockLifecycle();
  const today = dhakaToday();
  let reminderStateChanged = false;
  for (const stock of stocks) {
    if (!ADMIN_IDS.size||direct.vpn(stock.product,data)) continue;
    if (stock.lifecycleStatus === 'Archived' || stock.status === 'Archived') continue;
    const due = domain.expiryReminderDue(stock, today);
    if (due) {
      try { await withTimeout(sendExpiryReminder(stock, due.daysLeft), 30000, 'expiry reminder'); domain.markExpiryReminderSent(stock, due.key); reminderStateChanged = true; }
      catch (e) { console.error("Admin stock expiry reminder failed:", stock.id, e.message); }
    }
    if (data.settings?.expiredRepeatReminderEnabled !== false && stock.originalExpiry && String(stock.originalExpiry).slice(0,10) < today) {
      const last = Number(stock.expiredRepeatReminderSentAt || 0);
      if (!last || Date.now() - last >= 30 * 60 * 1000) {
        try {
          const html = `<h2>🚨 ACCOUNT EXPIRED · RENEWAL REQUIRED</h2><p><tg-button type="disabled" style="danger">EXPIRED</tg-button></p><table bordered compact><tr><th>PRODUCT</th><td><b>${esc(stock.product)}</b></td></tr><tr><th>STOCK ID</th><td><code>${esc(stock.id)}</code></td></tr><tr><th>ACCOUNT</th><td><code>${esc(stock.email || '—')}</code></td></tr><tr><th>EXPIRY DATE</th><td><b>${fmtDate(stock.originalExpiry)}</b></td></tr></table><p>This account has expired. Please renew or update its expiry date.</p><tg-button-row><tg-button type="callback_data" style="primary" data="reminder_stock:${esc(stock.id)}">VIEW ACCOUNT</tg-button><tg-button type="callback_data" style="danger" data="reminder_toggle_repeat">STOP ALERTS</tg-button></tg-button-row>`;
          const results = await Promise.all([...ADMIN_IDS].map(async adminId => { try { await withTimeout(adminTopics.telegram('expiry',bot.telegram).callApi('sendRichMessage',{chat_id:Number(adminId),rich_message:{html}}), 20000, 'repeated alert'); return true; } catch(e) { console.error('Repeated expired-account alert failed:',stock.id,e.message); return false; } }));
          if (results.some(Boolean)) { stock.expiredRepeatReminderSentAt = Date.now(); reminderStateChanged = true; }
        } catch(e) { console.error('Repeated expired-account alert failed:',stock.id,e.message); }
      }
    }
  }
  if (reminderStateChanged) await saveData();
}

bot.command("stock", async ctx => { if (!await requireAdmin(ctx)) return; return ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:stockMenuRichHtml()}}).catch(()=>ctx.reply("📦 STOCK CENTER",stockMenu())); });
bot.command("addstock", async ctx => { if (!await requireAdmin(ctx)) return; return ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:productKeyboardRichHtml('stockprod')}}).catch(()=>ctx.reply("📦 ADD STOCK · Select Product",productKeyboard("stockprod"))); });
bot.action("stock_menu", async ctx => { await ctx.answerCbQuery(); if (!await requireAdmin(ctx)) return; return showStockRichScreen(ctx,stockMenuRichHtml()); });
bot.action("stock_add", async ctx => { await ctx.answerCbQuery(); if (!await requireAdmin(ctx)) return; return showStockRichScreen(ctx,productKeyboardRichHtml('stockprod')); });
bot.action("stock_set_price", async ctx => { await ctx.answerCbQuery(); if (!await requireAdmin(ctx)) return; return showStockRichScreen(ctx,productKeyboardRichHtml('priceprod')); });
bot.action("reminder_menu", async ctx => { await ctx.answerCbQuery(); if (!await requireAdmin(ctx)) return; refreshAllStockLifecycle(); return showStockRichScreen(ctx, expiryReminderMenuHtml()); });
bot.action("reminder_toggle_repeat", async ctx => { await ctx.answerCbQuery(); if (!await requireAdmin(ctx)) return; data.settings ||= {}; data.settings.expiredRepeatReminderEnabled = data.settings.expiredRepeatReminderEnabled === false; await saveData(); return showStockRichScreen(ctx, expiryReminderMenuHtml()); });
function startStockAddFlow(ctx,product,catalogRef,options={}){if(topup.isTopup(product))return ctx.reply("Free Fire is a UID Top-up service. Use /topup for package management.");const flow={mode:"add",step:"email",product,catalogRef,...options,chatId:ctx.chat.id,messageId:ctx.callbackQuery?.message?.message_id};stockFlows.set(ctx.from.id,flow);if(direct.vpn(product,data)){flow.step="vpnType";return ctx.reply("Choose VPN credential type. Stocked units require an actual expiry date.",{reply_markup:{inline_keyboard:[[{text:"LOGIN / PASSWORD",callback_data:"vs:type:login"},{text:"ACTIVATION CODE",callback_data:"vs:type:code"}]]}});}return updateStockFlowRich(ctx,flow,stockInputProgressHtml(flow,'EMAIL / ACCOUNT ID')).then(()=>ctx.reply(`📧 ${esc(product)} · Email / Account ID পাঠাও:`));}
bot.action(/^vs:type:(login|code)$/,async ctx=>{await ctx.answerCbQuery();if(ctx.chat?.type!=="private"||!await requireAdmin(ctx))return;const f=stockFlows.get(ctx.from.id);if(!f||f.mode!=="add"||f.step!=="vpnType"||String(f.chatId)!==String(ctx.chat.id))return ctx.reply("Stock session expired. Reopen Add Stock and select the VPN package again.");f.credentialType=ctx.match[1];f.step=f.credentialType==="code"?"vpnCode":"email";return ctx.reply(f.step==="vpnCode"?"Send activation code.":"Send account ID / email.");});
bot.action(/^stockprod:(.+)$/, async ctx => { await ctx.answerCbQuery(); if (!await requireAdmin(ctx)) return; const product=ctx.match[1]; if(product==="VPN") return showStockRichScreen(ctx,vpnStockBrandHtml()); if(/crunchyroll/i.test(product))return showStockRichScreen(ctx,'<h2>֎ ADD CRUNCHYROLL STOCK</h2><p>Telegram থেকে Account Setup করো।</p><tg-button-row><tg-button type="callback_data" style="success" data="stockcr:connect">CONNECT &amp; VERIFY</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" data="stockcr:manual">MANUAL ADD</tg-button></tg-button-row><p><tg-button type="callback_data" style="link" data="stock_add">← BACK</tg-button></p>'); if(spotifyStock.isSpotify(product))return showStockRichScreen(ctx,spotifyStockPackageHtml()); return startStockAddFlow(ctx,product); });
bot.action(/^stockcr:(connect|manual)$/,async ctx=>{await ctx.answerCbQuery();if(ctx.chat?.type!=="private"||!await requireAdmin(ctx))return;return startStockAddFlow(ctx,"Crunchyroll",null,{crConnect:ctx.match[1]==="connect"});});
function spotifyStockPackageHtml(){
 const plans=catalogStock.stockProducts(data.products).filter(p=>spotifyStock.isSpotify(p.name));
 const rows=plans.map(p=>'<tg-button-row><tg-button type="callback_data" style="success" data="stockcatalogpick:'+catalogStock.token(p)+'">'+esc(serviceDelivery.display(p))+' · '+(Number(p.price)>0?'৳'+Number(p.price):'SET PRICE')+'</tg-button></tg-button-row>').join('');
 const create=[30,60,90].filter(days=>!(data.products||[]).some(p=>spotifyStock.isSpotify(p.name)&&Number(p.durationDays)===days&&!serviceDelivery.manual(p))).map(days=>'<tg-button-row><tg-button type="callback_data" data="stockspotify:new:'+days+'">＋ '+serviceDelivery.label(days).toUpperCase()+'</tg-button></tg-button-row>').join('');
 return '<h2>ᯤ SPOTIFY · ADD ACCOUNT</h2><blockquote>Account delivery only · No profile or PIN</blockquote><p>মেয়াদ অনুযায়ী প্যাকেজ বেছে নাও। নতুন প্যাকেজের দাম Stock Save করার সময় সেট হবে।</p>'+rows+create+'<tg-button-row><tg-button type="callback_data" style="link" data="stock_add">← BACK</tg-button></tg-button-row>';
}
bot.action(/^stockspotify:new:(30|60|90)$/,async ctx=>{await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;const days=Number(ctx.match[1]);if((data.products||[]).some(p=>spotifyStock.isSpotify(p.name)&&Number(p.durationDays)===days&&!serviceDelivery.manual(p)))return showStockRichScreen(ctx,spotifyStockPackageHtml());return startStockAddFlow(ctx,spotifyStock.packageStockName(days),null,{spotifyDays:days});});
function catalogStockPageHtml(number){
 const pg=catalogStock.page(catalogStock.stockProducts(data.products),number);
 const rows=pg.rows.map(p=>'<tg-button-row><tg-button type="callback_data" '+(productStyle(p.name)?'style="'+productStyle(p.name)+'" ':'')+'data="stockcatalogpick:'+catalogStock.token(p)+'">'+esc(productText(p.name))+' · '+esc(serviceDelivery.display(p))+'</tg-button></tg-button-row>').join('');
 const nav=(pg.current>0?'<tg-button type="callback_data" data="stockcatalog:'+(pg.current-1)+'">← PREVIOUS</tg-button>':'')+(pg.current+1<pg.pages?'<tg-button type="callback_data" data="stockcatalog:'+(pg.current+1)+'">NEXT →</tg-button>':'');
 return '<h2>📦 OTHER PRODUCTS · ADD STOCK</h2><p>Select an active catalog product. Page '+(pg.current+1)+' / '+pg.pages+'</p>'+(rows||'<p>No additional active catalog products yet.</p>')+(nav?'<tg-button-row>'+nav+'</tg-button-row>':'')+'<tg-button-row><tg-button type="callback_data" style="success" data="stockcatalognew">＋ ADD NEW PRODUCT</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="link" data="stock_add">← BACK</tg-button></tg-button-row>';
}
bot.action(/^stockcatalog:(\d+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;return showStockRichScreen(ctx,catalogStockPageHtml(Number(ctx.match[1])));});
bot.action(/^stockcatalogpick:([a-f0-9]{24})$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const p=catalogStock.resolve(catalogStock.stockProducts(data.products),ctx.match[1]);if(!p)return ctx.reply('Product unavailable. Reopen /addstock.');return startStockAddFlow(ctx,p.name,ctx.match[1]);});
// Button-driven catalogue editor. Drafts live only in the admin's private session.
const productEditorRows=()=> (data.products||[]).filter(p=>!p.deletedAt&&catalogStock.shopKey(p)<0&&!topup.isTopup(p.name));
function productEditorButton(label,action,style='primary'){return {text:label,callback_data:action,style};}
function productEditorMenu(ctx,page=0){
 const pg=catalogStock.page(productEditorRows(),page,7);
 const rows=[[productEditorButton('＋ ADD NEW PRODUCT','pm:new','success')],...pg.rows.map(p=>[productEditorButton((p.active===false?'○ OFF · ':'● ON · ')+p.name+' · '+serviceDelivery.display(p),'pm:open:'+catalogStock.token(p),p.active===false?'danger':'primary')])];
 if(pg.current>0||pg.current+1<pg.pages)rows.push([...(pg.current>0?[productEditorButton('‹ PREV','pm:list:'+(pg.current-1))]:[]),...(pg.current+1<pg.pages?[productEditorButton('NEXT ›','pm:list:'+(pg.current+1))]:[])]);
 rows.push([productEditorButton('BACK TO STOCK CENTER','stock_menu')]);
 return ctx.reply('PRODUCT MANAGEMENT\nAdd a product or choose an existing package.\nPage '+(pg.current+1)+' / '+pg.pages,{reply_markup:{inline_keyboard:rows}});
}
function productEditorDetail(ctx,p){
 const ref=catalogStock.token(p),mode=p.fulfillmentType||'account';
 return ctx.reply(p.name+' · '+serviceDelivery.display(p)+'\nPrice: ৳'+p.price+'\nDelivery: '+serviceDelivery.TYPES[mode]+(p.manualOnly?' · Manual account delivery':'')+'\nStore: '+(p.storePlacement==='featured'?'FEATURED':'OTHER PRODUCTS')+'\nAvailability: '+(p.active===false?'OFF':'ON'),{reply_markup:{inline_keyboard:[
 [productEditorButton(p.active===false?'○ OFF · ENABLE':'● ON · DISABLE','pm:active:'+(p.active===false?'on':'off')+':'+ref,p.active===false?'danger':'success')],
 [productEditorButton(p.storePlacement==='featured'?'★ FEATURED · MOVE TO OTHER':'OTHER PRODUCTS · FEATURE','pm:placement:'+(p.storePlacement==='featured'?'other':'featured')+':'+ref)],
 [productEditorButton('EDIT PACKAGE & DELIVERY','pm:edit:'+ref)],
 [productEditorButton('＋ ADD PACKAGE','pm:package:'+ref,'success')],
 [productEditorButton('EDIT PRODUCT NAME','pm:rename:'+ref)],
 [productEditorButton('DELETE PRODUCT / PACKAGE','pm:delete:'+ref,'danger')],
 [productEditorButton('BACK TO PRODUCTS','pm:list:0')]
 ]}});
}
function productEditorStart(ctx,old=null,addPackage=false){
 const f={mode:'productEditor',step:old?'days':'name',chatId:ctx.chat.id,token:crypto.randomBytes(6).toString('hex'),oldRef:old&&!addPackage?catalogStock.token(old):null,oldStamp:old&&!addPackage?JSON.stringify(old):null,name:old?.name,expires:Date.now()+900000};
 stockFlows.set(ctx.from.id,f);return ctx.reply(old?'Enter the package duration (e.g. 30 or 3 Months).':'Enter Product Name (e.g. Deezer, Apple TV+, HBO Max).',{reply_markup:{inline_keyboard:[[productEditorButton('CANCEL','pm:abort','danger')]]}});
}
function productEditorDraft(ctx,f){
 f.step='confirm';return ctx.reply('REVIEW PRODUCT\n'+f.name+' · '+serviceDelivery.label(f.days)+'\nPrice: ৳'+f.price+'\nDelivery: '+(f.manualOnly?'Manual account delivery':serviceDelivery.TYPES[f.type])+'\nStore: '+(f.placement==='featured'?'FEATURED':'OTHER PRODUCTS')+'\nAvailability: '+(f.active?'ON':'OFF'),{reply_markup:{inline_keyboard:[[productEditorButton('CONFIRM & SAVE','pm:save:'+f.token,'success')],[productEditorButton('CANCEL','pm:abort','danger')]]}});
}
const productEditorBusy=new Set();
function productRenameBlocked(p){const name=domain.normalizeProductKey(p.name);const refs=x=>String(x.productId||'')===String(p.id||'__missing')||domain.normalizeProductKey(x.product||'')===name;return (data.stocks||[]).some(refs)||[...(data.orders||[]),...(data.youtubeRequests||[])].some(o=>refs(o)||(o.items||[]).some(refs))||Object.values(data.resellers||{}).some(r=>Object.keys(r.specialPrices||{}).some(k=>String(k).includes(String(p.id||'__missing'))||domain.normalizeProductKey(k).includes(name)));}

function productEditorAllowed(ctx){return ctx.chat?.type==='private'&&isAdmin(ctx);}
bot.command('products',async ctx=>{if(productEditorAllowed(ctx))return productEditorMenu(ctx);});
bot.action('stockcatalognew',async ctx=>{await ctx.answerCbQuery();if(productEditorAllowed(ctx))return productEditorStart(ctx);});
bot.action(/^pm:(new|abort|list:\d+)$/,async ctx=>{await ctx.answerCbQuery();if(!productEditorAllowed(ctx))return;const action=ctx.match[1];if(productEditorBusy.has(String(ctx.from.id)))return ctx.reply('Saving product.');if(action==='new')return productEditorStart(ctx);if(stockFlows.get(ctx.from.id)?.mode==='productEditor')stockFlows.delete(ctx.from.id);return productEditorMenu(ctx,action.startsWith('list:')?Number(action.slice(5)):0);});
bot.action(/^pm:(open|edit|package):([a-f0-9]{24})$/,async ctx=>{await ctx.answerCbQuery();if(!productEditorAllowed(ctx))return;const p=catalogStock.resolve(productEditorRows(),ctx.match[2]);if(!p)return ctx.reply('Package not found. Reopen /products.');return ctx.match[1]==='open'?productEditorDetail(ctx,p):productEditorStart(ctx,p,ctx.match[1]==='package');});
bot.action(/^pm:(rename|delete):([a-f0-9]{24})$/,async ctx=>{
 await ctx.answerCbQuery();if(!productEditorAllowed(ctx))return;const p=catalogStock.resolve(productEditorRows(),ctx.match[2]);if(!p)return ctx.reply('Package not found. Reopen /products.');if(productEditorBusy.has(String(ctx.from.id)))return ctx.reply('Saving product.');
 const action=ctx.match[1];if(action==='rename'&&productRenameBlocked(p))return ctx.reply('This product has linked stock, orders or pricing. Rename requires a linked-record migration. You may disable it instead.');
 const f={mode:'productEditor',step:action==='rename'?'renameName':'deleteConfirm',chatId:ctx.chat.id,token:crypto.randomBytes(6).toString('hex'),oldRef:catalogStock.token(p),oldStamp:JSON.stringify(p),expires:Date.now()+900000};stockFlows.set(ctx.from.id,f);
 return ctx.reply(action==='rename'?'Current name: '+p.name+'\nEnter the corrected product name:':'DELETE PRODUCT / PACKAGE\n'+p.name+' · '+serviceDelivery.display(p)+'\nThis removes the selected package from the store and Product Management. Previous orders, stock and financial history are retained.',{reply_markup:{inline_keyboard:[...(action==='delete'?[[productEditorButton('CONFIRM DELETE','pm:remove:'+f.token,'danger')]]:[]),[productEditorButton('CANCEL','pm:abort','danger')]]}});
});
bot.action(/^pm:(renameSave|remove):([a-f0-9]{12})$/,async ctx=>{
 await ctx.answerCbQuery();if(!productEditorAllowed(ctx))return;const key=String(ctx.from.id),f=stockFlows.get(ctx.from.id),rename=ctx.match[1]==='renameSave';if(f?.mode!=='productEditor'||String(f.chatId)!==String(ctx.chat.id)||f.token!==ctx.match[2]||f.expires<Date.now()||f.step!==(rename?'renameConfirm':'deleteConfirm')||productEditorBusy.has(key))return ctx.reply('Confirmation expired. Reopen /products.');
 const previous=data.products,p=catalogStock.resolve(productEditorRows(),f.oldRef);if(!p||JSON.stringify(p)!==f.oldStamp)return ctx.reply('Product changed. Reopen /products.');if(rename&&productRenameBlocked(p))return ctx.reply('Linked records found. Rename needs manual migration.');
 if(rename&&previous.some(x=>x!==p&&!x.deletedAt&&domain.normalizeProductKey(x.name)===domain.normalizeProductKey(f.name)&&Number(x.durationDays)===Number(p.durationDays)&&(x.fulfillmentType||'account')===(p.fulfillmentType||'account')))return ctx.reply('This package already exists.');
 const now=new Date().toISOString(),item=rename?{...p,name:f.name,updatedAt:now}:{...p,active:false,deletedAt:now,deletedBy:key,updatedAt:now};productEditorBusy.add(key);stockFlows.delete(ctx.from.id);data.products=previous.map(x=>x===p?item:x);
 try{await saveData({strict:true});}catch(e){return ctx.reply('Save not confirmed. Reopen /products before retrying.');}finally{productEditorBusy.delete(key);}
 return rename?productEditorDetail(ctx,item):productEditorMenu(ctx);
});
bot.action(/^pm:(active:(?:on|off)|placement:(?:featured|other)):([a-f0-9]{24})$/,async ctx=>{
 await ctx.answerCbQuery();if(!productEditorAllowed(ctx))return;const p=catalogStock.resolve(productEditorRows(),ctx.match[2]);if(!p)return ctx.reply('Package not found.');
 const key=String(ctx.from.id);if(productEditorBusy.has(key))return ctx.reply('Saving product.');productEditorBusy.add(key);
 const previous=data.products,action=ctx.match[1],item={...p,updatedAt:new Date().toISOString(),...(action.startsWith('active:')?{active:action==='active:on'}:{storePlacement:action.split(':')[1]})};
 try{data.products=previous.map(x=>x===p?item:x);await saveData({strict:true});return await productEditorDetail(ctx,item);}catch(e){return ctx.reply('Save not confirmed. Reopen /products before retrying.');}finally{productEditorBusy.delete(key);}
});
bot.action(/^pm:choose:([a-f0-9]{12}):(account|manual|invite|activation|uid|featured|other|on|off)$/,async ctx=>{
 await ctx.answerCbQuery();if(!productEditorAllowed(ctx))return;const f=stockFlows.get(ctx.from.id),v=ctx.match[2];if(f?.mode!=='productEditor'||String(f.chatId)!==String(ctx.chat.id)||f.token!==ctx.match[1]||f.expires<Date.now())return ctx.reply('Product session expired. Reopen /products.');
 const choice=(label,value,style)=>productEditorButton(label,'pm:choose:'+f.token+':'+value,style);
 if(f.step==='type'&&['account','manual','invite','activation','uid'].includes(v)){f.type=v==='manual'?'account':v;f.manualOnly=v==='manual';f.step='placement';return ctx.reply('STORE PLACEMENT',{reply_markup:{inline_keyboard:[[choice('★ FEATURED · MAIN STORE','featured','success')],[choice('OTHER PRODUCTS','other')]]}});}
 if(f.step==='placement'&&['featured','other'].includes(v)){f.placement=v;f.step='active';return ctx.reply('PRODUCT AVAILABILITY',{reply_markup:{inline_keyboard:[[choice('● ON · ACCEPT ORDERS','on','success')],[choice('○ OFF · KEEP DRAFT','off','danger')]]}});}
 if(f.step==='active'&&['on','off'].includes(v)){f.active=v==='on';return productEditorDraft(ctx,f);}
 return ctx.reply('This step has changed. Reopen /products.');
});
bot.action(/^pm:save:([a-f0-9]{12})$/,async ctx=>{
 await ctx.answerCbQuery();if(!productEditorAllowed(ctx))return;const key=String(ctx.from.id),f=stockFlows.get(ctx.from.id);if(f?.mode!=='productEditor'||String(f.chatId)!==String(ctx.chat.id)||f.step!=='confirm'||f.token!==ctx.match[1]||f.expires<Date.now()||productEditorBusy.has(key))return ctx.reply('Confirmation expired or saving. Reopen /products.');
 const previous=data.products,old=f.oldRef?catalogStock.resolve(productEditorRows(),f.oldRef):null;
 try{
  if(f.oldRef&&(!old||JSON.stringify(old)!==f.oldStamp))throw Error('Package changed. Reopen it.');
  const parsed=catalogStock.parseNewProduct([f.name,f.price,f.days,f.type].join(' | '),old),existing=Array.isArray(previous)&&previous.length?previous:[...resellerProductCatalog(),...portalCatalog().filter(p=>!resellerProductCatalog().some(x=>domain.normalizeProductKey(x.name)===domain.normalizeProductKey(p.name)))];
  if(existing.some(x=>x!==old&&!x.deletedAt&&domain.normalizeProductKey(x.name)===domain.normalizeProductKey(parsed.name)&&Number(x.durationDays)===Number(parsed.durationDays)&&(x.fulfillmentType||'account')===parsed.fulfillmentType))throw Error('This package already exists. Edit it instead.');
  const now=new Date().toISOString(),item={...(old||{id:crypto.randomUUID(),createdAt:now}),...parsed,manualOnly:f.manualOnly,storePlacement:f.placement,active:f.active,updatedAt:now};
  productEditorBusy.add(key);stockFlows.delete(ctx.from.id);data.products=old?existing.map(p=>p===old?item:p):[...existing,item];
  await saveData({strict:true});return await productEditorDetail(ctx,item);
 }catch(e){return ctx.reply('Product not confirmed: '+e.message+' — check /products before retrying.');}finally{productEditorBusy.delete(key);}
});
bot.command('addproduct',async ctx=>{
 if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 try{
  const p=catalogStock.parseNewProduct(commandArgs(ctx)),previous=data.products;
  const existing=Array.isArray(previous)&&previous.length?previous:[...resellerProductCatalog(),...portalCatalog().filter(p=>!resellerProductCatalog().some(x=>domain.normalizeProductKey(x.name)===domain.normalizeProductKey(p.name)))];
  if(existing.some(x=>domain.normalizeProductKey(x.name)===domain.normalizeProductKey(p.name)&&Number(x.durationDays)===Number(p.durationDays)&&(x.fulfillmentType||'account')===p.fulfillmentType))throw Error('This product package already exists. Use /addstock → OTHER PRODUCTS / CATALOG or reactivate it in Catalog.');
  const now=new Date().toISOString(),item={...p,id:crypto.randomUUID(),createdAt:now,updatedAt:now};
  data.products=[...existing,item];
  try{await saveData({strict:true});}catch(e){data.products=previous;throw e;}
  return ctx.reply('✅ Catalog product added: '+item.name+' · ৳'+item.price+' · '+item.package+' ('+item.durationDays+' days)\nDelivery: '+serviceDelivery.TYPES[item.fulfillmentType]+(serviceDelivery.manual(item)?'\nNo account stock needed. Verified orders appear in /serviceorders.':'\nUse /addstock → OTHER PRODUCTS / CATALOG.'));
 }catch(e){return ctx.reply('Product not added: '+e.message);}
});
bot.command('editproduct',async ctx=>{
 if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const raw=commandArgs(ctx);
 if(!raw){const rows=(data.products||[]).filter(p=>catalogStock.shopKey(p)<0&&!topup.isTopup(p.name));return ctx.reply('Edit existing product:\n/editproduct Name @ currentDays | price | newDays | type (optional) | label (optional)\nFor one unique package, Name alone also works.\n'+rows.slice(0,30).map(p=>p.name+' @ '+Number(p.durationDays||0)+' · ৳'+p.price+' · '+serviceDelivery.display(p)+' · '+serviceDelivery.TYPES[p.fulfillmentType||'account']).join('\n'));}
 try{
  const selector=raw.split('|')[0].trim(),parts=/^(.*?)\s*@\s*(\d+)$/.exec(selector),name=parts?parts[1].trim():selector,matches=(data.products||[]).filter(p=>String(p.name).toLowerCase()===name.toLowerCase()&&(!parts||Number(p.durationDays)===Number(parts[2])));
  if(matches.length!==1)throw Error('Use the exact Name @ currentDays shown in /editproduct.');
  const old=matches[0],parsed=catalogStock.parseNewProduct(old.name+raw.slice(raw.indexOf('|')),old);
  if(data.products.some(p=>p!==old&&domain.normalizeProductKey(p.name)===domain.normalizeProductKey(old.name)&&Number(p.durationDays)===Number(parsed.durationDays)&&(p.fulfillmentType||'account')===parsed.fulfillmentType))throw Error('This package already exists.');
  const item={...old,...parsed,name:old.name,updatedAt:new Date().toISOString()},previous=data.products;data.products=previous.map(p=>p===old?item:p);
  try{await saveData({strict:true});}catch(e){data.products=previous;throw e;}
  return ctx.reply('✅ Product updated: '+item.name+' · ৳'+item.price+' · '+item.package+' ('+item.durationDays+' days) · '+serviceDelivery.TYPES[item.fulfillmentType]+'\nExisting orders and Stock accounts unchanged.');
 }catch(e){return ctx.reply('Product not updated: '+e.message);}
});
// ---------------- VPN brands (admin) ----------------
function vpnOverviewHtml(){const entries=vpnCatalog.listBrands(data,{activeOnly:false}),legacy=vpnCatalog.legacyPackages(data);const rows=entries.map(x=>`<tg-button-row><tg-button type="callback_data" ${x.style?`style="${x.style}" `:''}data="vpn:b:${esc(x.brand.id)}">🛡️ ${esc(x.brand.name)} · ${x.packages.length}</tg-button></tg-button-row>`).join('');return `<h2>⚿ VPN BRANDS</h2><p>${entries.length?'Tap a brand to see its packages, switch them on or off, or change its button colour.':'No VPN brand yet.'}${legacy.length?`<br/>${legacy.length} older VPN product(s) without a brand are shown to resellers as OTHER VPN.`:''}</p>${rows}<p><b>Add a brand:</b> <code>/vpnbrand NordVPN | blue</code><br/>Colour: green, blue, red or none. Leave it out for an automatic match to the logo colour.<br/><b>Add a package:</b> <code>/vpnpackage NordVPN | 7 Days | 7 | 120</code><br/>Brand | label | days | base price. Rate 1/2/3 and special prices are set in the Mini App reseller pricing, like every product.</p>`;}
function vpnBrandHtml(id){const entry=vpnCatalog.listBrands(data,{activeOnly:false}).find(x=>x.brand.id===id);if(!entry)return null;const rows=entry.packages.map(p=>`<tr><td><b>${esc(p.package)}</b><br/>${Number(p.durationDays||0)} days</td><td>৳${Number(p.price||0)}</td><td><tg-button type="callback_data" style="${p.active===false?'danger':'success'}" data="vpn:t:${esc(p.id)}">${p.active===false?'OFF':'ON'}</tg-button></td></tr>`).join('')||'<tr><td colspan="3">No package yet.</td></tr>';const resolved=vpnCatalog.resolveColor(entry.brand.color,entry.brand.name);const colorBtn=(c,label,style)=>`<tg-button type="callback_data" ${style?`style="${style}" `:''}data="vpn:c:${esc(entry.brand.id)}:${c}">${label}</tg-button>`;return `<h2>🛡️ ${esc(entry.brand.name)}</h2><table bordered compact>${rows}</table><p>Button colour: <b>${esc(entry.brand.color==='auto'?`auto (${resolved})`:resolved)}</b></p><tg-button-row>${colorBtn('green','GREEN','success')}${colorBtn('blue','BLUE','primary')}${colorBtn('red','RED','danger')}</tg-button-row><tg-button-row>${colorBtn('none','NONE','')}${colorBtn('auto','AUTO','')}</tg-button-row><tg-button-row><tg-button type="callback_data" style="link" data="vpn:menu">← ALL VPN BRANDS</tg-button></tg-button-row>`;}
async function vpnEdit(ctx,html){try{return await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html}});}catch(e){if(/message is not modified/i.test(String(e?.message||e)))return;throw e;}}
const commandArgs=ctx=>String(ctx.message?.text||'').replace(/^\/\w+(?:@\w+)?\s*/,'');
bot.command('vpn',async ctx=>{if(!await requireAdmin(ctx))return;return bot.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:vpnOverviewHtml()}});});
bot.command('vpnbrand',async ctx=>{if(!await requireAdmin(ctx))return;try{const brand=vpnCatalog.addBrand(data,vpnCatalog.parseBrandCommand(commandArgs(ctx)));await saveData();const c=vpnCatalog.resolveColor(brand.color,brand.name);return ctx.reply(`✅ VPN brand added: ${brand.name}\nButton colour: ${c}${brand.color==='auto'?' (automatic)':''}\nNext: /vpnpackage ${brand.name} | 7 Days | 7 | 120`);}catch(e){return ctx.reply(`❌ ${e.message}`);}});
bot.command('vpnpackage',async ctx=>{if(!await requireAdmin(ctx))return;try{const p=vpnCatalog.addPackage(data,vpnCatalog.parsePackageCommand(commandArgs(ctx)));await saveData();await notifyProductRequests();return ctx.reply(`✅ Package added\n${p.brand} · ${p.package} · ${p.durationDays} days · ৳${p.price} (base price)\nSet Rate 1/2/3 or special prices in the Mini App reseller pricing. Add stock with Stock Center → Add Stock → VPN.`);}catch(e){return ctx.reply(`❌ ${e.message}`);}});
bot.action('vpn:menu',async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;return vpnEdit(ctx,vpnOverviewHtml());});
bot.action(/^vpn:b:([a-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const html=vpnBrandHtml(ctx.match[1]);if(!html)return vpnEdit(ctx,vpnOverviewHtml());return vpnEdit(ctx,html);});
bot.action(/^vpn:t:([A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const p=(data.products||[]).find(x=>String(x.id)===ctx.match[1]&&x.brandId);if(!p)return vpnEdit(ctx,vpnOverviewHtml());p.active=p.active===false;p.updatedAt=new Date().toISOString();await saveData();return vpnEdit(ctx,vpnBrandHtml(p.brandId)||vpnOverviewHtml());});
bot.action(/^vpn:c:([a-z0-9-]+):(auto|green|blue|red|none)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;try{vpnCatalog.updateBrand(data,ctx.match[1],{color:ctx.match[2]});await saveData();}catch(e){return vpnEdit(ctx,vpnOverviewHtml());}return vpnEdit(ctx,vpnBrandHtml(ctx.match[1])||vpnOverviewHtml());});
// Add Stock for VPN: brand -> package, then the normal ID / password flow with the package as the product.
function vpnStockBrandHtml(){const entries=vpnCatalog.listBrands(data),legacy=vpnCatalog.legacyPackages(data);const rows=entries.map(x=>`<tg-button-row><tg-button type="callback_data" ${x.style?`style="${x.style}" `:''}data="stockvpn:b:${esc(x.brand.id)}">🛡️ ${esc(x.brand.name)}</tg-button></tg-button-row>`).join('')+(legacy.length?'<tg-button-row><tg-button type="callback_data" data="stockvpn:other">🛡️ OTHER VPN (no brand)</tg-button></tg-button-row>':'');return `<h2>🛡️ ADD VPN STOCK</h2><p>Choose the VPN brand, or create one here.</p>${rows}<tg-button-row><tg-button type="callback_data" style="success" data="stockvpn:newbrand">＋ ADD BRAND</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="link" data="stock_add">← BACK</tg-button></tg-button-row>`;}
bot.action(/^stockvpn:b:([a-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const entry=vpnCatalog.listBrands(data).find(x=>x.brand.id===ctx.match[1]);if(!entry)return showStockRichScreen(ctx,vpnStockBrandHtml());const rows=entry.packages.map(p=>`<tg-button-row><tg-button type="callback_data" ${entry.style?`style="${entry.style}" `:''}data="stockvpn:p:${esc(p.id)}">${esc(p.package)} · ৳${Number(p.price||0)}</tg-button></tg-button-row>`).join('');return showStockRichScreen(ctx,`<h2>🛡️ ${esc(entry.brand.name)}</h2><p>Choose the package this ID and password belong to.</p>${rows}<tg-button-row><tg-button type="callback_data" style="success" data="stockvpn:newpackage:${esc(entry.brand.id)}">＋ ADD PACKAGE</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="link" data="stockvpn:menu">← VPN BRANDS</tg-button></tg-button-row>`);});
bot.action('stockvpn:menu',async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;return showStockRichScreen(ctx,vpnStockBrandHtml());});
bot.action('stockvpn:other',async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;return startStockAddFlow(ctx,'VPN');});
bot.action(/^stockvpn:p:([A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const p=(data.products||[]).find(x=>String(x.id)===ctx.match[1]&&x.brandId);if(!p||p.active===false||!vpnCatalog.listBrands(data).some(b=>b.brand.id===p.brandId))return showStockRichScreen(ctx,vpnStockBrandHtml());return startStockAddFlow(ctx,p.name,null,{vpnPlanId:String(p.id)});});

bot.action('stockvpn:newbrand',async ctx=>{await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;const f={mode:'vpnCatalogAdd',step:'brand',chatId:ctx.chat.id,messageId:ctx.callbackQuery?.message?.message_id};stockFlows.set(ctx.from.id,f);return ctx.reply('VPN Brand-এর নাম লিখো। যেমন: NordVPN বা Surfshark। /cancel দিয়ে বাতিল করতে পারো।');});
bot.action(/^stockvpn:newpackage:([a-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;if(!vpnCatalog.findBrand(data,ctx.match[1]))return showStockRichScreen(ctx,vpnStockBrandHtml());stockFlows.set(ctx.from.id,{mode:'vpnCatalogAdd',step:'days',brandId:ctx.match[1],chatId:ctx.chat.id,messageId:ctx.callbackQuery?.message?.message_id});return ctx.reply('Package-এর মেয়াদ লিখো। যেমন: 30 বা 90 (days)।');});
bot.action(/^priceprod:(.+)$/, async ctx => { await ctx.answerCbQuery(); if (!await requireAdmin(ctx)) return; const product=ctx.match[1],flow={mode:"setprice",product,chatId:ctx.chat.id,messageId:ctx.callbackQuery.message?.message_id}; stockFlows.set(ctx.from.id,flow); await updateStockFlowRich(ctx,flow,`<h2>💰 UPDATE DEFAULT PRICE</h2><table bordered compact><tr><th>PRODUCT</th><td>${esc(product)}</td></tr><tr><th>CURRENT PRICE</th><td>৳${Number(stockPrices[product]||0)}</td></tr></table><p>Send the new default price in the chat.</p><tg-button-row><tg-button type="callback_data" style="danger" data="stock_cancel_flow">CANCEL</tg-button></tg-button-row>`); return ctx.reply(`💰 ${esc(product)}-এর বর্তমান দাম ৳${stockPrices[product] || 0}। নতুন দাম পাঠাও:`); });
bot.action(/^stockprice:(default|custom)$/, async ctx => { await ctx.answerCbQuery(); if (!await requireAdmin(ctx)) return; const flow=stockFlows.get(ctx.from.id); if(!flow||flow.mode!=="add"||flow.step!=="priceChoice") return ctx.reply("এই ধাপটি শেষ হয়েছে। আবার /addstock দাও।"); if(ctx.match[1]==="default") return saveStock(ctx,flow,stockFlowPrice(flow)); flow.step="customPrice"; stockFlows.set(ctx.from.id,flow); await updateStockFlowRich(ctx,flow,stockInputProgressHtml(flow,'SELLING PRICE','<p>এই Package-এর নতুন সাধারণ বিক্রয়মূল্য লিখো। Reseller Special Rate অপরিবর্তিত থাকবে।</p>')); return ctx.reply("এই Stock-এর Custom Price পাঠাও:"); });
function stockPurchaseCycleRecord(stock,create=true){return stockPurchaseCycles.currentCycleRecord(stock,{create});}
function stockPurchaseCycleChain(stock){return stockPurchaseCycles.cycleChain(stocks,stock);}
function stockPurchaseCycleHtml(stock){
 const chain=stockPurchaseCycleChain(stock);
 const rows=chain.map(s=>{const r=(s.purchaseCycles||[]).find(x=>Number(x.cycle)===Number(s.cycle||1));return `<tr><td>${Number(s.cycle||1)}</td><td><code>${esc(r?.emailLabel||'—')}</code></td><td><code>${esc(r?.orderId||'—')}</code></td><td>${s.id===stock.id?'<b>CURRENT</b>':'ARCHIVED'}</td></tr>`;}).join('');
 return `<h2>֎ Crunchyroll · PURCHASE CYCLE HISTORY</h2><table bordered compact><tr><th>CYCLE</th><th>EMAIL LABEL</th><th>ORDER ID</th><th>RECORD</th></tr>${rows}</table><tg-button-row><tg-button type="callback_data" style="primary" data="stock_account:${esc(stock.id)}">← BACK TO STOCK</tg-button></tg-button-row>`;
}
function expiredProfileDeleteButton(st,p){if(stockView.expiredRemovalError(data,st,p,dhakaToday()))return '';const action=/crunchyroll/i.test(st.product)?'crrep:remove:':'stock_expired_remove:';return `<tg-button type="callback_data" style="danger" data="${action}${esc(st.id)}:${esc(p.id)}">DELETE EXPIRED</tg-button>`;}
function spotifyAccountHtml(st){
 const slots=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted");
 const p=slots.length===1?slots[0]:null;
 const available=stockView.capacity(st,dhakaToday()).ready===1;
 const status=available?"AVAILABLE":p?.customerId||p?.customerLinked?"ALLOCATED":p?.reservedForItemId||p?.assignedOrderItemId?"RESERVED":String(st.status||"Unavailable").toUpperCase();
 const release=p&&!domain.profileReleaseError(st,p)?'<tg-button-row><tg-button type="callback_data" style="success" data="stock_profile_reactivate:'+esc(st.id)+':'+esc(p.id)+'">REACTIVATE ACCOUNT</tg-button></tg-button-row>':'';
 return '<h2>🎵 SPOTIFY · ACCOUNT STOCK</h2><table bordered compact><tr><th>STOCK ID</th><td><code>'+esc(st.id)+'</code></td></tr><tr><th>EMAIL / ID</th><td><code>'+esc(st.email)+'</code></td></tr><tr><th>PASSWORD</th><td><code>'+esc(st.password)+'</code></td></tr><tr><th>EXPIRY DATE</th><td>'+esc(fmtDate(st.originalExpiry))+'</td></tr><tr><th>PRICE</th><td>৳'+esc(st.price)+'</td></tr><tr><th>STATUS</th><td><b>'+esc(status)+'</b></td></tr>'+(p?.customerName?'<tr><th>CUSTOMER</th><td>'+esc(p.customerName)+'</td></tr>':'')+(p?.customerExpiry?'<tr><th>CUSTOMER EXPIRY</th><td>'+esc(fmtDate(p.customerExpiry))+'</td></tr>':'')+'</table>'+release+'<tg-button-row><tg-button type="callback_data" style="primary" data="stock_cat:'+esc(stockCategoryRef(st.product))+'">← ACCOUNTS</tg-button><tg-button type="callback_data" style="primary" data="account_update_for:'+esc(st.id)+'">ACCOUNT UPDATE</tg-button></tg-button-row>';
}
const stockDeliverySaving=new Set();
function stockDeliveryToggleHtml(st){const paused=st.deliveryPaused===true;return '<tg-button-row><tg-button type="callback_data" style="'+(paused?'danger':'success')+'" data="stock_delivery_toggle:'+(paused?'on':'off')+':'+esc(st.id)+'">'+(paused?'○ DELIVERY OFF · TAP TO ENABLE':'● DELIVERY ON · TAP TO PAUSE')+'</tg-button></tg-button-row>';}
async function setStockDelivery(st,paused,actor){
 if(typeof paused!=='boolean')throw Error('Choose ON or OFF.');
 if(stockDeliverySaving.has(st.id))throw Error('Stock update in progress.');
 if((st.deliveryPaused===true)===paused)return false;
 if(!paused&&(['Archived','Expired'].includes(st.status)||['Archived','Expired'].includes(st.lifecycleStatus)||String(st.originalExpiry||'')<dhakaToday()))throw Error('Renew or restore this stock before enabling delivery.');
 stockDeliverySaving.add(st.id);
 Object.defineProperty(st,'deliveryPauseSaving',{value:true,configurable:true,enumerable:false});
 st.deliveryPaused=paused;st.deliveryPausedAt=new Date().toISOString();st.deliveryPausedBy=String(actor);
 try{await saveData({strict:true});}catch(e){st.deliveryPaused=true;throw Error('Stock update not confirmed. Delivery remains paused in this process; review before retrying.');}finally{stockDeliverySaving.delete(st.id);delete st.deliveryPauseSaving;}
 if(!paused)await stockBecameAvailable();return true;
}
bot.action(/^stock_delivery_toggle:(on|off):(STK-[A-Za-z0-9-]+)$/,async ctx=>{
 await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const st=stocks.find(x=>x.id===ctx.match[2]);if(!st)return ctx.reply('Stock not found.');
 try{await setStockDelivery(st,ctx.match[1]==='off',ctx.from.id);try{return await sendStockAccountRich(ctx,st,true,ctx.callbackQuery?.message?.message_id);}catch{return sendStockAccountRich(ctx,st);}}catch(e){return ctx.reply(e.message);}
});

function stockAccountRichHtml(st) {
  if(direct.vpn(st.product,data))return vpnUnitHtml(st)+stockDeliveryToggleHtml(st);
  if(spotifyStock.isSpotify(st.product))return spotifyAccountHtml(st)+stockDeliveryToggleHtml(st);
  const profiles=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted");
  const limit=domain.slotLimit(st.product);
  const available=(st.deliveryPaused===true||st.lifecycleStatus==='Archived'||st.lifecycleStatus==='Expired'||st.status==='Archived'||st.status==='Expired'||String(st.originalExpiry||'')<dhakaToday())?0:profiles.filter(domain.isAvailableProfile).length;
  const accountExpired=Boolean(st.originalExpiry&&String(st.originalExpiry).slice(0,10)<dhakaToday());
  const rendered=renderPreview("stock",{
    product:st.product, stockId:st.id, originalExpiry:fmtDate(st.originalExpiry),
    profilesAdded:`${profiles.length}/${limit}`, availableProfiles:`${available}/${limit}`,
    email:st.email, password:st.password, status:st.status||st.lifecycleStatus||"Active", price:st.price
  });
  let html=rendered?.rich_message?.html;
  if(!html) html=`<h2>📦 STOCK PREVIEW</h2><p><b>${esc(st.product)}</b></p><table bordered compact><tr><th>Stock ID</th><td><code>${esc(st.id)}</code></td></tr><tr><th>Email / ID</th><td><code>${esc(st.email)}</code></td></tr><tr><th>Password</th><td><code>${esc(st.password)}</code></td></tr><tr><th>Original Expiry</th><td>${esc(fmtDate(st.originalExpiry))}</td></tr><tr><th>Profiles Added</th><td>${profiles.length}/${limit}</td></tr><tr><th>Available Profiles</th><td>${available}/${limit}</td></tr><tr><th>Status</th><td>${esc(st.status||st.lifecycleStatus||"Active")}</td></tr><tr><th>Price</th><td>৳${esc(st.price)}</td></tr></table>`;
  if(accountExpired){
    const expiryBadge='<tg-button type="disabled" style="danger">EXPIRED</tg-button>';
    const tableEnd=html.indexOf('</table>');
    if(tableEnd>=0) html=html.slice(0,tableEnd+8)+`<p>ACCOUNT EXPIRY STATUS: ${expiryBadge}</p>`+html.slice(tableEnd+8);
    else html+=`<p>ACCOUNT EXPIRY STATUS: ${expiryBadge}</p>`;
  }
  const profileRows=profiles.length?profiles.map((p,i)=>{
    const display=stockView.profileDisplay(p,data.crunchyrollProfileJobs||{});
    const assigned=display.sold||display.held;
    const hasHistory=(data.orders||[]).some(o=>(o.items||[]).some(it=>it.stockId===st.id&&it.stockProfileId===p.id));
    const deletable=!assigned&&!hasHistory;
    const customer=display.customer;
    const expiryDays=p.customerExpiry?expiryMaintenance.daysUntilExpiry(p.customerExpiry,dhakaToday()):null;
    const expiryCell=expiryDays===null?'—':expiryDays<0?`<tg-button type="disabled" style="danger">EXPIRED</tg-button><br/><b>${esc(fmtDate(p.customerExpiry))}</b>`:`${esc(fmtDate(p.customerExpiry))}<br/>${expiryDays===0?'0 Days Left':`${expiryDays} Days Left`}`;
    const edit=`<tg-button type="callback_data" style="primary" data="stock_profile_edit:${esc(st.id)}:${esc(p.id)}">EDIT</tg-button>`;
    const remove=expiryDays!==null&&expiryDays<0?'':(deletable?`<tg-button type="callback_data" style="danger" data="stock_profile_delete:${esc(st.id)}:${esc(p.id)}">DELETE</tg-button>`:`<tg-button type="disabled" style="danger">DELETE</tg-button>`);
    // Separate action rows prevent Rich Message buttons from overlapping in narrow table cells.
    return `<tr><td rowspan="2"><b>${String(i+1).padStart(2,"0")}. ${esc(p.profile)}</b><br/>${esc(customer)}</td><td rowspan="2">${expiryCell}</td><td>${edit}</td></tr><tr><td>${remove||'—'}</td></tr>`;
  }).join(""):`<tr><td colspan="3">No profiles added yet.</td></tr>`;
  const expiredActions=profiles.filter(p=>(p.customerExpiry&&expiryMaintenance.daysUntilExpiry(p.customerExpiry,dhakaToday())<0)||!stockView.manualRemovalError(data,st,p,dhakaToday())).map(p=>{
    const reason=stockView.expiredRemovalError(data,st,p,dhakaToday()),remove=expiredProfileDeleteButton(st,p),release=domain.profileReleaseError(st,p);
    const manual=!stockView.manualRemovalError(data,st,p,dhakaToday())?'<tg-button-row><tg-button type="callback_data" style="danger" data="stock_manual_remove:'+esc(st.id)+':'+esc(p.id)+'">REMOVE FROM STOCK ONLY</tg-button></tg-button-row>':'';
    return '<p><b>'+esc(p.profile)+'</b> · '+esc(p.customerExpiry?fmtDate(p.customerExpiry):'Previously reactivated')+'</p>'+(remove?'<tg-button-row>'+remove+'</tg-button-row>':'<p>'+esc(reason)+'</p>')+(!release?'<tg-button-row><tg-button type="callback_data" style="success" data="stock_profile_reactivate:'+esc(st.id)+':'+esc(p.id)+'">REACTIVATE SLOT</tg-button></tg-button-row>':'')+manual;
  }).join('');
  const categoryStocks=stockView.sortedAccounts(stocks,st.product,dhakaToday());
  const currentIndex=categoryStocks.findIndex(x=>String(x.id)===String(st.id));
  const previousStock=currentIndex>0?categoryStocks[currentIndex-1]:null;
  const nextStock=currentIndex>=0&&currentIndex<categoryStocks.length-1?categoryStocks[currentIndex+1]:null;
  const navigation=`<tg-button-row><tg-button type="callback_data" style="link" data="stock_cat:${esc(stockCategoryRef(st.product))}">← Accounts</tg-button>${previousStock?`<tg-button type="callback_data" style="link" data="stock_nav:prev:${esc(st.id)}">‹ Prev</tg-button>`:`<tg-button type="disabled" style="primary">← PREVIOUS</tg-button>`}${nextStock?`<tg-button type="callback_data" style="link" data="stock_nav:next:${esc(st.id)}">Next ›</tg-button>`:`<tg-button type="disabled" style="primary">NEXT →</tg-button>`}</tg-button-row>`;
  if(/crunchyroll/i.test(st.product)){
    const purchase=stockPurchaseCycleRecord(st,false);
    html+=`<hr/><h3>🍿 PURCHASE EMAIL TRACKING · CYCLE ${Number(st.cycle||1)}</h3><table bordered compact><tr><th>EMAIL LABEL</th><td><code>${esc(purchase.emailLabel||'Not set')}</code></td></tr><tr><th>CRUNCHYROLL ORDER ID</th><td><code>${esc(purchase.orderId||'Not set')}</code></td></tr></table><tg-button-row><tg-button type="callback_data" style="primary" data="cr_purchase_edit_label:${esc(st.id)}">EDIT EMAIL LABEL</tg-button><tg-button type="callback_data" style="primary" data="cr_purchase_edit_order:${esc(st.id)}">EDIT ORDER ID</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="link" data="cr_purchase_history:${esc(st.id)}">VIEW CYCLE HISTORY</tg-button></tg-button-row>`;
  }
  if (crunchyrollStock.isCrunchyrollStock(st) && String(process.env.CRUNCHYROLL_WORKER_TOKEN || '').length >= 32) {
    html += `<tg-button-row><tg-button type="callback_data" style="primary" data="crrep:stock:${esc(st.id)}">REPLACE PROFILES</tg-button><tg-button type="callback_data" style="primary" data="crrep:rename:${esc(st.id)}">RENAME PROFILES</tg-button><tg-button type="callback_data" style="link" data="crrep:status:${esc(st.id)}">JOB STATUS</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="crrep:pin:${esc(st.id)}">MANAGE PROFILE PIN</tg-button><tg-button type="callback_data" style="danger" data="crrep:pinremove:${esc(st.id)}">REMOVE PROFILE PIN</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="crrep:renamepin:${esc(st.id)}">SET PROFILE NAME &amp; PIN</tg-button></tg-button-row>`;
  }
  const canAddProfile=!accountExpired&&st.lifecycleStatus!=="Archived"&&st.status!=="Archived";
  html+=`<hr/><h3>PROFILE MANAGEMENT · ${profiles.length}/${limit}</h3><table bordered compact><tr><th>SL / PROFILE</th><th>EXPIRY</th><th>ACTIONS</th></tr>${profileRows}</table>${expiredActions?'<hr/><h3>EXPIRED PROFILE ACTIONS</h3>'+expiredActions:''}<tg-button-row align="left">${canAddProfile?`<tg-button type="callback_data" style="success" data="stock_profile_add:${esc(st.id)}">＋ ADD PROFILE</tg-button>`:'<tg-button type="disabled" style="danger">PROFILE ADD DISABLED · EXPIRED / ARCHIVED</tg-button>'}</tg-button-row>${navigation}<tg-button-row><tg-button type="callback_data" style="primary" data="account_update_for:${esc(st.id)}">ACCOUNT UPDATE</tg-button><tg-button type="callback_data" style="link" data="account_notice_stock:${esc(st.id)}">SEND NOTICE</tg-button></tg-button-row>`;
  return html+stockDeliveryToggleHtml(st);
}
async function sendStockAccountRich(ctx,st,edit=false,messageId=null){
  const rich_message={html:stockAccountRichHtml(st)};
  const sent=edit&&messageId?await bot.telegram.callApi("editMessageText",{chat_id:ctx.chat.id,message_id:messageId,rich_message}):await bot.telegram.callApi("sendRichMessage",{chat_id:ctx.chat.id,rich_message});
  const trackedChatId=String(sent.chat?.id||ctx.chat.id),trackedMessageId=Number(sent.message_id);
  // A navigated message must be tracked only against the stock currently shown.
  for(const owner of stocks)if(Array.isArray(owner.telegramMessages))owner.telegramMessages=owner.telegramMessages.filter(ref=>!(String(ref.chatId)===trackedChatId&&Number(ref.messageId)===trackedMessageId&&ref.kind==='stock_account'));
  domain.trackTelegramMessage(st,{chatId:trackedChatId,messageId:trackedMessageId,kind:'stock_account'});await saveData();return sent;
}
function accountUpdateNoticeHtml(st,p,recipientId=null){const currentRecipient=String(p?.resellerId||p?.customerId||'');if(!p||p.active===false||p.status==='Deleted'||!recipientId||currentRecipient!==String(recipientId))return `<h2>🔒 PROFILE ACCESS UPDATED</h2><p>This Profile is no longer assigned to this Telegram account. Please contact EH Gameshop Support if you need assistance.</p>`;return `<h2>🔐 EH GAMESHOP · ACCOUNT INFORMATION UPDATE</h2><table bordered compact><tr><th>PRODUCT</th><td>${esc(st.product)}</td></tr>${spotifyStock.isSpotify(st.product)?'':`<tr><th>PROFILE</th><td>${esc(p.profile||'Profile')}</td></tr>`}<tr><th>EMAIL / ID</th><td><code>${esc(st.email)}</code></td></tr><tr><th>PASSWORD</th><td><code>${esc(st.password)}</code></td></tr><tr><th>ACCOUNT EXPIRY</th><td>${esc(fmtDate(st.originalExpiry))}</td></tr><tr><th>CUSTOMER EXPIRY</th><td>${esc(p.customerExpiry?fmtDate(p.customerExpiry):'—')}</td></tr></table><p>Your account information has been updated. Please use these latest details.</p>`;}
function accountNoticeStockListHtml(){const rows=stocks.filter(st=>(st.profiles||[]).some(p=>p.active!==false&&(p.customerId||p.resellerId))).map(st=>`<tr><td><b>${esc(st.product)}</b><br/><code>${esc(st.id)}</code></td><td>${(st.profiles||[]).filter(p=>p.active!==false&&(p.customerId||p.resellerId)).length}</td><td><tg-button type="callback_data" style="primary" data="account_notice_stock:${esc(st.id)}">SELECT</tg-button></td></tr>`).join('');return `<h2>📨 ACCOUNT INFORMATION UPDATE NOTICE</h2><p>Select a Stock Account, then choose the linked Customer or Reseller who should receive the latest account details.</p><table bordered compact><tr><th>STOCK</th><th>LINKED</th><th>ACTION</th></tr>${rows||'<tr><td colspan="3">No linked Customer / Reseller profiles found.</td></tr>'}</table><tg-button-row><tg-button type="callback_data" style="link" data="stock_menu">← STOCK MENU</tg-button></tg-button-row>`;}
function accountNoticeProfilesHtml(st){const rows=(st.profiles||[]).filter(p=>p.active!==false&&(p.customerId||p.resellerId)).map(p=>{const reseller=Boolean(p.resellerId),recipient=String(p.resellerId||p.customerId);return `<tr><td><b>${reseller?'RESELLER':'CUSTOMER'}</b><br/>${esc(p.customerName||recipient)}<br/><i>${esc(p.profile)}</i></td><td><tg-button type="callback_data" style="success" data="account_notice_send:${esc(st.id)}:${esc(p.id)}">SEND UPDATE</tg-button></td></tr>`;}).join('');return `<h2>📨 ${esc(st.product)} · ${esc(st.id)}</h2><p>Choose the linked profile that should receive the updated account information.</p><table bordered compact><tr><th>RECIPIENT</th><th>ACTION</th></tr>${rows||'<tr><td colspan="2">No linked profiles.</td></tr>'}</table><tg-button-row><tg-button type="callback_data" style="primary" data="account_notice_menu">← BACK TO STOCKS</tg-button></tg-button-row>`;}
async function showAccountNoticeRich(ctx,html){const messageId=ctx.callbackQuery?.message?.message_id;if(messageId){try{return await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:messageId,rich_message:{html}});}catch(e){if(/message is not modified/i.test(e.message||''))return;console.error('Account Notice Rich Message edit failed:',e.message);}}return ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});}
bot.action("account_notice_menu",async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;return showAccountNoticeRich(ctx,accountNoticeStockListHtml());});
bot.action(/^account_notice_stock:(STK-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const st=stocks.find(x=>x.id===ctx.match[1]);if(!st)return ctx.answerCbQuery('Stock not found.',{show_alert:true});return showAccountNoticeRich(ctx,accountNoticeProfilesHtml(st));});
bot.action(/^account_notice_send:(STK-[A-Za-z0-9-]+):(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const st=stocks.find(x=>x.id===ctx.match[1]),p=st?.profiles?.find(x=>x.id===ctx.match[2]&&x.active!==false);if(!st||!p)return ctx.answerCbQuery('Stock profile not found.',{show_alert:true});const recipient=String(p.resellerId||p.customerId||'');if(!/^[0-9]{5,20}$/.test(recipient))return ctx.answerCbQuery('Recipient Telegram ID পাওয়া যায়নি।',{show_alert:true});const who=p.resellerId?'Reseller':'Customer';const html=accountUpdateNoticeHtml(st,p,recipient);if(html.includes("PROFILE ACCESS UPDATED"))return showAccountNoticeRich(ctx,`<h2>⚠️ PROFILE ASSIGNMENT CHECK FAILED</h2><p>The selected profile is not currently assigned to the intended Telegram recipient. No notification was sent.</p><tg-button-row><tg-button type="callback_data" style="primary" data="account_notice_stock:${esc(st.id)}">BACK TO PROFILES</tg-button></tg-button-row>`);try{const sent=await bot.telegram.callApi('sendRichMessage',{chat_id:Number(recipient),rich_message:{html}});domain.trackTelegramMessage(st,{chatId:sent.chat.id,messageId:sent.message_id,kind:'account_update_notice',profileId:p.id,recipientId:recipient});await saveData();return showAccountNoticeRich(ctx,`<h2>✅ ACCOUNT UPDATE NOTICE SENT</h2><table bordered compact><tr><th>RECIPIENT</th><td>${who} · ${esc(p.customerName||recipient)}</td></tr><tr><th>STOCK</th><td><code>${esc(st.id)}</code></td></tr><tr><th>PROFILE</th><td>${esc(p.profile)}</td></tr></table><tg-button-row><tg-button type="callback_data" style="primary" data="account_notice_stock:${esc(st.id)}">SEND TO ANOTHER PROFILE</tg-button><tg-button type="callback_data" style="primary" data="account_notice_menu">BACK TO STOCKS</tg-button></tg-button-row>`);}catch(e){console.error('Account update notice delivery failed:',e.message);return ctx.reply(`Notification পাঠানো যায়নি: ${esc(e.description||e.message)}`);}});

function stockCategoryRef(product){return Buffer.byteLength("stock_cat:"+product,"utf8")<=64&&!String(product).startsWith("~")?product:"~"+catalogStock.token({name:product});}
function stockCategoryStyle(product){const key=String(product||'').toLowerCase();if(/youtube|netflix/.test(key))return 'danger';if(/duolingo|free fire/.test(key))return 'success';return productStyle(product);}
function stockCategoryLabel(product){const key=String(product||'').toLowerCase();if(/prime|amazon/.test(key))return productText('Amazon Prime','Prime Video');if(/crunchyroll/.test(key))return productText('Crunchyroll');if(/youtube/.test(key))return productText('YouTube Premium','YouTube');if(/vpn/.test(key))return productText('VPN');return productText(product);}
function vpnUnitHtml(st){const creds=st.credentialType==="code"?`<p>Activation code: <code>${esc(st.activationCode)}</code></p>`:`<p>Account ID: <code>${esc(st.email)}</code><br/>Password: <code>${esc(st.password)}</code></p>`;return `<h2>🛡️ ${esc(st.product)}</h2><p>Stock: <code>${esc(st.id)}</code> · ${esc(st.status)}</p>${creds}<p>Stock expiry: ${esc(fmtDate(st.originalExpiry))}</p><tg-button-row><tg-button type="callback_data" style="link" data="stock_cat:${esc(stockCategoryRef(st.product))}">← ACCOUNTS</tg-button></tg-button-row>`;}
function vpnStockListHtml(product){const rows=stocks.filter(s=>s.lifecycleStatus!=="Archived"&&s.status!=="Archived"&&direct.vpn(s.product,data)&&(!product||s.product===product));if(!product){const names=[...new Set(rows.map(s=>s.product))].sort();return `<h2>⚿ VPN STOCK</h2>${names.map(n=>`<tg-button-row><tg-button type="callback_data" style="primary" data="stock_cat:${esc(stockCategoryRef(n))}">${esc(n)} · ${rows.filter(s=>s.product===n).length}</tg-button></tg-button-row>`).join("")||"<p>No VPN stock.</p>"}<tg-button-row><tg-button type="callback_data" style="link" data="stock_view">← CATEGORIES</tg-button></tg-button-row>`;}return `<h2>🛡️ ${esc(product)}</h2>${rows.map(st=>`<p><tg-button type="callback_data" style="link" data="stock_account:${esc(st.id)}">${esc(st.id)}</tg-button> · ${esc(st.status)} · ${esc(fmtDate(st.originalExpiry))}</p>`).join("")||"<p>No stock.</p>"}<tg-button-row><tg-button type="callback_data" style="link" data="stock_vpn_view">← VPN</tg-button></tg-button-row>`;}
bot.action("stock_vpn_view",async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;return showStockRichScreen(ctx,vpnStockListHtml());});
function stockCategoriesRichHtml(){
 const products=[...new Set(stocks.filter(s=>s.lifecycleStatus!=="Archived"&&s.status!=="Archived").map(s=>s.product))].sort();
 const rows=products.filter(p=>!direct.vpn(p,data)&&!topup.isTopup(p)).map(product=>{const count=stocks.filter(s=>s.product===product&&s.lifecycleStatus!=="Archived"&&s.status!=="Archived").length;return `<tr><td><tg-button type="callback_data" style="${stockCategoryStyle(product)}" data="stock_cat:${esc(stockCategoryRef(product))}">${esc(stockCategoryLabel(product))}</tg-button></td><td align="right">${count}</td></tr>`;}).join('');
 const activeStocks=stocks.filter(s=>!topup.isTopup(s.product)&&s.lifecycleStatus!=="Archived"&&s.status!=="Archived");const inventory=activeStocks.reduce((a,st)=>{const active=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted");const limit=domain.slotLimit(st.product);const occupied=st.vpnUnit?Number(Boolean(st.assignedOrderItemId||st.reservedForItemId)):active.filter(p=>Boolean(p.customerId||p.customerLinked||p.assignedOrderItemId||p.reservedForItemId)).length;a.totalStocks++;a.totalSlots+=limit;a.occupied+=Math.min(limit,occupied);a.available+=Math.max(0,limit-occupied);if(occupied>=limit)a.fullStocks++;return a;},{totalStocks:0,totalSlots:0,occupied:0,available:0,fullStocks:0});
 return `<h2>📦 STOCK CATEGORIES</h2><table bordered compact><tr><th>TOTAL STOCK</th><td>${inventory.totalStocks}</td><th>FULL</th><td>${inventory.fullStocks}</td></tr><tr><th>OCCUPIED SLOTS</th><td>${inventory.occupied}/${inventory.totalSlots}</td><th>AVAILABLE</th><td>${inventory.available}</td></tr></table><p>Choose a product category to view its stock accounts.</p><table bordered compact><tr><th>CATEGORY</th><th>ACCOUNTS</th></tr>${rows}<tr><td><tg-button type="callback_data" style="success" data="stock_vpn_view">⚿ VPN</tg-button></td><td align="right">${stocks.filter(s=>s.lifecycleStatus!=="Archived"&&s.status!=="Archived"&&direct.vpn(s.product,data)).length}</td></tr></table><tg-button-row><tg-button type="callback_data" style="primary" data="stock_menu">← STOCK MENU</tg-button></tg-button-row>`;
}
function stockCategoryAccountsRichHtml(product){
  if(topup.isTopup(product))return "<h2>🎮 FREE FIRE · UID TOP-UP</h2><p>Use /topup to manage packages. No account stock is required.</p>";
  if(direct.vpn(product,data))return vpnStockListHtml(product);
  // The compact account table is the primary category view: Email opens details,
  // and each row's arrow expands only that account's profiles in-place.
  return stockCompactPreviewHtml(product);
}
function stockCompactPreviewHtml(product,expandedStockId=null,section='all'){
 const all=stockView.sortedAccounts(stocks,product,dhakaToday());
 const groupOf=st=>{const c=stockView.capacity(st,dhakaToday());return !c.usable?'expired':c.ready+c.empty>0?'available':'full';};
 const ref=esc(stockCategoryRef(product));
 const jump=(target,label)=>'<tg-button type="callback_data" style="link" data="stock_jump:'+target+':'+ref+'">'+label+'</tg-button>';
 const rows=section==='available'||section==='expired'?all.filter(st=>groupOf(st)===section):section==='bottom'?all.slice(-8):section==='top'?all.slice(0,8):all;
 const jumps=[all.some(st=>groupOf(st)==='available')&&section!=='available'?jump('available','Available ↓'):'',all.some(st=>groupOf(st)==='expired')&&section!=='expired'?jump('expired','Expired ↓'):'',all.length>8&&section!=='bottom'?jump('bottom','↓ Bottom'):'',section!=='all'?jump('all','All accounts'):''].filter(Boolean);
 const nav=jumps.length?'<tg-button-row>'+jumps.join('')+'</tg-button-row>':'';
 const sectionNote=section==='all'?'':section==='bottom'||section==='top'?'<p><small>'+(section==='bottom'?'Last ':'First ')+rows.length+' of '+all.length+' accounts</small></p>':'<p><small>'+ (section==='available'?'AVAILABLE':'EXPIRED')+' · '+rows.length+' accounts</small></p>';
 const blocks=rows.map(st=>{
  const profiles=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted");
  const limit=domain.slotLimit(st.product);
  const expired=Boolean(st.originalExpiry&&String(st.originalExpiry).slice(0,10)<dhakaToday());
  const expiry=st.originalExpiry?fmtDateNumeric(st.originalExpiry):'—';
  const profileRows=profiles.map((p,i)=>{const display=stockView.profileDisplay(p,data.crunchyrollProfileJobs||{});const assigned=display.sold;const pexpired=Boolean(p.customerExpiry&&String(p.customerExpiry)<dhakaToday());const pstatus=pexpired?'<tg-button type="disabled" style="danger">EXPIRED</tg-button>':assigned?'<tg-button type="disabled" style="success">✓ SOLD</tg-button>':display.state==='AVAILABLE'?'<tg-button type="callback_data" style="success" data="stock_profile_status_noop">ACTIVE</tg-button>':'<tg-button type="disabled" style="primary">'+esc(display.state)+'</tg-button>';const pin=p.pin?`<code>${esc(p.pin)}</code>`:'—';const pdate=p.customerExpiry?esc(fmtDateNumeric(p.customerExpiry)):'—';return `<tr><td><b>${String(i+1).padStart(2,'0')}. ${esc(p.profile||`Profile ${i+1}`)}</b><br/><small>${esc(display.customer)}</small></td><td>${pin}</td><td>${pdate}</td><td>${pstatus}</td></tr>`;}).join('')||'<tr><td colspan="4">No profiles added.</td></tr>';
  const assignedCount=profiles.filter(p=>stockView.profileDisplay(p,data.crunchyrollProfileJobs||{}).sold).length;
  const status=expired?`<tg-button type="disabled" style="danger">${stockBadgeText('EXPIRED')}</tg-button>`:assignedCount>=limit?`<tg-button type="disabled" style="success">${stockBadgeText('✓ SOLD')}</tg-button>`:`<tg-button type="callback_data" style="success" data="stock_account_status_noop">${stockBadgeText('ACTIVE')}</tg-button>`;
  const cap=stockView.capacity(st,dhakaToday()),free=cap.ready+cap.empty,freeLabel=cap.usable&&free>0?`${free}/${limit}`:'\u200b';
  const head=`<table compact><tr><td><code>${esc(st.email||'—')}</code></td><td align="right">${status}</td></tr><tr><td><code>${esc(st.password||'—')}</code></td><td align="right"><b>${esc(expiry)}</b></td></tr></table>`;
  return `${head}<details><summary>${freeLabel}</summary><table bordered compact><tr><th>PROFILE</th><th>PIN</th><th>EXPIRY</th><th>STATUS</th></tr>${profileRows}</table><tg-button-row><tg-button type="callback_data" style="primary" data="stock_account:${esc(st.id)}">OPEN ACCOUNT</tg-button></tg-button-row></details>`;
 }).join('');
 return `<h2>📦 STOCK CENTER · ACCOUNTS</h2>${nav}${sectionNote}${blocks||'<p>No stock accounts in this section.</p>'}<tg-button-row><tg-button type="callback_data" style="link" data="stock_view">← Categories</tg-button>${jump(section,'↻ Refresh')}${section!=='top'&&(all.length>8||section!=='all')?jump('top','↑ Top'):''}</tg-button-row>`;
}

async function editStockRichScreen(ctx,html,fallbackText=null,fallbackMarkup=null){return editRichMessageOrSend({telegram:ctx.telegram,chatId:ctx.callbackQuery?.message?.chat?.id||ctx.chat?.id,messageId:ctx.callbackQuery?.message?.message_id,html,fallbackText,fallbackMarkup,reply:(text,markup)=>ctx.reply(text,markup)});}
bot.action("stock_view",async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const html=stockCategoriesRichHtml();try{return await showStockRichScreen(ctx,html);}catch(e){console.error('Stock categories Rich Message failed:',e.message);const products=[...new Set(stocks.filter(s=>s.lifecycleStatus!=="Archived"&&s.status!=="Archived").map(s=>s.product))].sort();if(!products.length)return ctx.reply('No active stock accounts.',stockMenu());return ctx.reply('📦 <b>STOCK CATEGORIES</b>\nRich Message is unavailable here; using the standard button list.',{parse_mode:'HTML',...Markup.inlineKeyboard([...products.map(product=>[Markup.button.callback(`${product} · ${stocks.filter(s=>s.product===product&&s.lifecycleStatus!=="Archived"&&s.status!=="Archived").length} accounts`,`stock_cat:${stockCategoryRef(product)}`)]),[Markup.button.callback('⬅️ Stock Menu','stock_menu')]])});}});
bot.action('stock_lifecycle_view',async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;refreshAllStockLifecycle();const groups=[['ACTIVE',stocks.filter(s=>s.lifecycleStatus!=='Archived'&&s.status!=='Archived'&&String(s.originalExpiry||'')>=dhakaToday())],['EXPIRED',stocks.filter(s=>s.lifecycleStatus==='Expired'||(s.status==='Expired'&&s.lifecycleStatus!=='Archived'))],['ARCHIVED',stocks.filter(s=>s.lifecycleStatus==='Archived'||s.status==='Archived')]];const html=`<h2>🗂 STOCK LIFECYCLE MANAGEMENT</h2>${groups.map(([name,list])=>`<h3>${name} · ${list.length}</h3>${name==='ARCHIVED'?list.slice().reverse().map(st=>`<details><summary><table compact><tr><td><b>${esc(st.email||st.id)}</b><br/><code>${esc(st.password||'—')}</code></td><td align="right">${st.originalExpiry?fmtDate(st.originalExpiry):'—'}</td></tr></table></summary><table bordered compact><tr><th>STOCK ID</th><td><code>${esc(st.id)}</code></td></tr><tr><th>PRODUCT</th><td>${esc(st.product)}</td></tr>${(st.profiles||[]).filter(p=>p.active!==false).map((p,i)=>{const sold=Boolean(p.customerId||p.customerLinked||p.assignedOrderItemId||p.reservedForItemId);return `<tr><td colspan="2"><b>${String(i+1).padStart(2,'0')} · ${esc(p.profile||'Profile')}</b><br/>👤 ${esc(p.customerName||'Available')} · 🔐 ${p.pin?`<code>${esc(p.pin)}</code>`:'—'}<br/>📅 ${p.customerExpiry?fmtDate(p.customerExpiry):'—'} · ${sold?'<tg-button type="disabled" style="success">✓ SOLD</tg-button>':'<tg-button type="callback_data" style="success" data="stock_profile_status_noop">ACTIVE</tg-button>'}</td></tr>`;}).join('')}</table><tg-button-row><tg-button type="callback_data" style="primary" data="stock_account:${esc(st.id)}">OPEN HISTORY</tg-button></tg-button-row></details>`).join('')||'<p>No records.</p>':`<table bordered compact><tr><th>STOCK</th><th>PRODUCT</th><th>EXPIRY</th><th>ACTION</th></tr>${list.slice().reverse().map(st=>`<tr><td><code>${esc(st.id)}</code></td><td>${esc(st.product)}</td><td>${st.originalExpiry?fmtDate(st.originalExpiry):'—'}</td><td><tg-button type="callback_data" style="primary" data="stock_account:${esc(st.id)}">OPEN</tg-button></td></tr>`).join('')||'<tr><td colspan="4">No records.</td></tr>'}</table>`}`).join('')}<tg-button-row><tg-button type="callback_data" style="primary" data="stock_menu">← STOCK MENU</tg-button></tg-button-row>`;return showStockRichScreen(ctx,html);});
bot.action('stock_account_status_noop',async ctx=>ctx.answerCbQuery('Account status only · no action required.'));
bot.action(/^stock_profile_status_noop$/,async ctx=>ctx.answerCbQuery('Profile status only · no action required.'));
bot.action('stock_button_style_preview',async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const html=`<h2>🎨 TELEGRAM BUTTON STYLE PREVIEW</h2><p>Native Telegram Rich Message styles only. These are sample buttons, not actions.</p><tg-button-row><tg-button type="disabled">DEFAULT · CLIENT DEFAULT</tg-button><tg-button type="disabled" style="primary">PRIMARY · BLUE</tg-button></tg-button-row><tg-button-row><tg-button type="disabled" style="success">SUCCESS · GREEN</tg-button></tg-button-row><tg-button-row><tg-button type="disabled" style="danger">DANGER · RED</tg-button><tg-button type="disabled" style="link">LINK · BORDERLESS</tg-button></tg-button-row><p>Custom HEX, gradients, hover colors and arbitrary pill shapes are not supported by Telegram Rich Message buttons.</p><tg-button-row><tg-button type="callback_data" style="primary" data="stock_menu">← STOCK MENU</tg-button></tg-button-row>`;return showStockRichScreen(ctx,html);});

bot.action(/^stock_cat:(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const ref=ctx.match[1],product=ref.startsWith("~")?[...new Set(stocks.map(s=>s.product))].find(p=>stockCategoryRef(p)===ref):ref;if(!product)return ctx.reply("Category unavailable.");const rows=stockView.sortedAccounts(stocks,product,dhakaToday());if(!rows.length)return ctx.reply('No active accounts in this category.');return editStockRichScreen(ctx,stockCategoryAccountsRichHtml(product),`📋 <b>${esc(product)} · ACCOUNTS</b>\nRich Message is unavailable; use the standard stock list.`,Markup.inlineKeyboard([...rows.map(st=>[Markup.button.callback(`${st.id} · ${st.email}`,`stock_account:${st.id}`)]),[Markup.button.callback('⬅️ Categories','stock_view')]]));});
bot.action(/^stock_jump:(all|top|bottom|available|expired):(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const section=ctx.match[1],ref=ctx.match[2],product=[...new Set(stocks.map(s=>s.product))].find(p=>stockCategoryRef(p)===ref);if(!product)return ctx.reply('Category unavailable.');return editStockRichScreen(ctx,stockCompactPreviewHtml(product,null,section),`📦 ${esc(product)} · ACCOUNTS`,stockCompactFallbackMarkup(product));});
function stockCompactFallbackMarkup(product){const rows=stockView.sortedAccounts(stocks,product,dhakaToday());return Markup.inlineKeyboard([...rows.map(st=>[Markup.button.callback(`${st.id} · ${st.email||'No email'}`,`stock_account:${st.id}`)]),[Markup.button.callback('⬅️ Categories','stock_view')],[Markup.button.callback('⬅️ Stock Menu','stock_menu')]]);}
bot.action(/^stock_compact_preview:(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const product=ctx.match[1];return editStockRichScreen(ctx,stockCompactPreviewHtml(product),`📦 ${esc(product)} · COMPACT STOCK PREVIEW\nRich Message is unavailable here; use the basic stock list below.`,stockCompactFallbackMarkup(product));});
bot.action(/^stock_compact_expand:(STK-[A-Za-z0-9-]+):(0|1)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const st=stocks.find(x=>x.id===ctx.match[1]);if(!st)return ctx.answerCbQuery('Stock account not found.',{show_alert:true});return editStockRichScreen(ctx,stockCompactPreviewHtml(st.product,ctx.match[2]==='1'?st.id:null),`📦 ${esc(st.product)} · COMPACT STOCK PREVIEW\nRich Message is unavailable here; use the basic stock list below.`,stockCompactFallbackMarkup(st.product));});
bot.action(/^stock_account:(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const st=stocks.find(x=>x.id===ctx.match[1]);if(!st)return ctx.reply('Stock account not found.');const messageId=ctx.callbackQuery?.message?.message_id;try{return await sendStockAccountRich(ctx,st,true,messageId);}catch(e){try{return await sendStockAccountRich(ctx,st);}catch(err){return ctx.reply(`Stock account ${esc(st.id)} · ${esc(st.email)}`,stockMenu());}}}); bot.action(/^stock_nav:(next|prev):(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const current=stocks.find(x=>String(x.id)===String(ctx.match[2]));if(!current)return ctx.reply('Stock account not found.');const list=stockView.sortedAccounts(stocks,current.product,dhakaToday());const index=list.findIndex(x=>String(x.id)===String(current.id));const target=ctx.match[1]==='next'?list[index+1]:list[index-1];if(!target)return;const messageId=ctx.callbackQuery?.message?.message_id;try{return await sendStockAccountRich(ctx,target,true,messageId);}catch(e){console.error('Stock account in-place navigation failed:',e.message);return ctx.answerCbQuery('Could not open the next stock account. Please try again.',{show_alert:true});}});
bot.action(/^preview_delivery_(more|live):([A-Za-z0-9-]+):([A-Za-z0-9-]+)$/,async ctx=>ctx.answerCbQuery('Sample preview only · no real order was changed.',{show_alert:true}));
function newDeliveryPreviewHtml(expanded=false){
  const v=previewSampleData('customer_delivery_new');
  v.toggleAction=expanded?'preview_delivery_new_hide':'preview_delivery_new_more';
  v.toggleLabel=expanded?'HIDE DETAILS':'TAP TO VIEW';
  v.detailsHtml=expanded?`<h3>◷ ORDER HISTORY</h3><pre>● ORDER CREATED · 09:00 AM ◷
│
● ORDER ACCEPTED · 09:02 AM ◷
│
● PROCESSING · 09:05 AM ◷
│
● COMPLETED · 09:12 AM ◷</pre>`:'';
  return renderPreview('customer_delivery_new',v,{adminPreview:true}).rich_message.html;
}
bot.action(/^preview_delivery_new_more:[A-Za-z0-9-]+:[A-Za-z0-9-]+$/,async ctx=>{if(!await requireAdmin(ctx))return;await ctx.answerCbQuery();return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html:newDeliveryPreviewHtml(true)}});});
bot.action(/^preview_delivery_new_hide:[A-Za-z0-9-]+:[A-Za-z0-9-]+$/,async ctx=>{if(!await requireAdmin(ctx))return;await ctx.answerCbQuery();return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html:newDeliveryPreviewHtml(false)}});});
bot.action(/^preview_delivery_new_live:[A-Za-z0-9-]+:[A-Za-z0-9-]+$/,async ctx=>{if(!await requireAdmin(ctx))return;return ctx.answerCbQuery('LIVE UPDATE · Sample status: Completed',{show_alert:true});});
// Isolated admin review card; no production template or order is changed.
function deliveryReviewCard(expanded=false,product='prime'){
 const {SYMBOLS:icons}=require('./lib/telegram-text-symbols');
 const fields=[[icons.mail,'Email','sample@example.com'],[icons.password,'Password','SamplePass123'],[icons.profile,'Profile','Profile 1'],[icons.pin,'PIN','1234'],[icons.hourglass,'Expiry Date','29 Jan 2027']];
 const copyText=['Amazon Prime — 1 Month','',...fields.map(([symbol,label,value])=>symbol+' '+label+': '+value)].join('\n');
 return '<table compact><tr><td align="center"><b>EH Gameshop</b><br/>“শতভাগ বিশ্বস্ততার প্রতিশ্রুতি!”</td></tr></table><h3>▸ Amazon Prime — 1 Month</h3><table bordered compact><tr><td><small><b>ACCOUNT INFORMATION</b></small></td><td align="right"><tg-button type="copy_text" style="primary" text="'+esc(copyText)+'">Copy ▢</tg-button></td></tr></table><table bordered compact>'+fields.map(([symbol,label,value])=>'<tr><td><b>'+esc(symbol+' '+label)+'</b></td><td>'+esc(value)+'</td></tr>').join('')+'</table><tg-button-row align="left"><tg-button type="callback_data" data="delivery_review:'+ (expanded?'hide':'view')+'">'+(expanded?'HIDE DETAILS':'TAP TO VIEW')+'</tg-button></tg-button-row>'+(expanded?'<table bordered compact><tr><td>Order Number</td><td>EHG-DEMO-0010</td></tr><tr><td>Amount</td><td>৳80</td></tr><tr><td>Status</td><td>Completed</td></tr></table>':'')+'<p><i>Sample only · no order created</i></p>';
}
// Review gallery only: no business data is written and no credentials are read.
const deliveryGalleryBusy=new Set();
function deliveryGalleryCard(product,values={}){
 const {SYMBOLS:icons}=require('./lib/telegram-text-symbols'),store=require('./lib/reseller-store-ui');
 const name=product==='crunchy'?'Crunchyroll':String(product||'Prime Video'),title=store.serifStoreLabel(name,'upper');
 const packageName=String(values.packageName||'1 Month');
 const fields=[[icons.mail,'ᴇᴍᴀɪʟ',values.email||'sample@example.com'],[icons.password,'ᴘᴀꜱꜱᴡᴏʀᴅ',values.password||'SamplePass123'],[icons.profile,'ᴘʀᴏꜰɪʟᴇ',values.profile||'Profile 1'],[icons.pin,'ᴘɪɴ',values.pin||'1234'],[icons.hourglass,'ᴇxᴘɪʀʏ ᴅᴀᴛᴇ',values.expiry||'29 Jan 2027']];
 const copyText=[title+' — '+packageName,'',...fields.map(([symbol,label,value])=>symbol+'  '+label+': '+value)].join('\n');
 const order=String(values.orderId||(product==='crunchy'?'CR-4826':'PR-4827'));
 const brand='<table compact><tr><td align="center">𝐄𝐇 𝐆𝐚𝐦𝐞𝐬𝐡𝐨𝐩<br/>“শতভাগ বিশ্বস্ততার প্রতিশ্রুতি!”</td></tr></table>';
 const copyButton='<tg-button type="copy_text" style="primary" text="'+esc(copyText)+'">Copy Info</tg-button>';
 const orderLink='<tg-button type="copy_text" style="link" text="'+esc(order)+'">'+esc(order)+'</tg-button>';
 const header='<table compact><tr><td><b>'+esc(title)+'</b> · '+esc(packageName)+'</td><td align="right">'+orderLink+'</td></tr></table>';
 const rows='<table bordered compact>'+fields.map(([symbol,label,value])=>'<tr><td align="center" valign="middle">'+esc(symbol)+'</td><td align="left"><b>'+esc(label)+'</b></td><td>'+esc(value)+'</td></tr>').join('')+'</table>';
 return brand+header+rows+'<table compact><tr><td align="center">'+copyButton+'</td></tr><tr><td align="center"><small>⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ EH Gameshop</small></td></tr></table>';
}
async function runDeliveryGallery(ctx,product,variant,values={}){
 const api=(method,payload)=>ctx.telegram.callApi(method,{chat_id:ctx.chat.id,...payload});
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 // Sample-only: send the same native celebration effect on the final card.
 const modes={
  spinner:['◜ ⌕ Checking account availability…','◝ ⌕ Checking account availability…','◞ ⌕ Checking account availability…','◟ ⌕ Account found'],
  dots:['⌕ ● ○ ○  Finding free slot…','⌕ ○ ● ○  Finding free slot…','⌕ ○ ○ ●  Free slot found'],
  native:['⌕ Searching available account…','≋ Matching account…','✓ Preparing account delivery…']
 };
 const frames=modes[variant];if(!Array.isArray(frames))throw Error('Unknown delivery preview');
 const final=deliveryGalleryCard(product,values);
 const effect='5046509860389126442'; // Telegram native celebration 🎉
 const frame=line=>'<p>'+esc(line)+'</p>';
 const started=Date.now();
 // Reuse the native Telegram "thinking" draft pattern from /paymentdemo (EHTEST02–04).
 // Drafts are transient and do not return a message_id. Fall back to an edited message if unsupported.
 let first=null,nativeReady=false;
 if(variant==='native'){
  const draft_id=require('node:crypto').randomInt(1,2147483647);
  try{
   for(const text of frames){
    const result=await api('sendRichMessageDraft',{draft_id,rich_message:{blocks:[{type:'thinking',text}]}});
    if(result!==true)throw Error('Native draft unavailable');
    await wait(1000);
   }
   nativeReady=true;
  }catch(e){console.warn('DELIVERY_DEMO_DRAFT_FALLBACK',e?.response?.error_code||'unavailable');}
 }
 const edit=html=>api('editMessageText',{message_id:first.message_id,rich_message:{html}});
 if(!nativeReady){
  first=await api('sendRichMessage',{rich_message:{html:frame(frames[0])}});
  if(!Number.isInteger(first?.message_id))throw Error('Loading message was not confirmed');
  for(const line of frames.slice(1)){await wait(850);try{await edit(frame(line));}catch{}}
  await wait(650);
 }
 // Send the native effect with the final card, then remove the loading message.
 let sent;
 try{sent=await api('sendRichMessage',{rich_message:{html:final},message_effect_id:effect});}
 catch(e){
  console.warn('DELIVERY_DEMO_EFFECT_FALLBACK',variant,e?.response?.error_code||'unknown');
  // Fall back only for a definitive API rejection; ambiguous network
  // failures must not produce duplicate final cards.
  if(!Number.isInteger(e?.response?.error_code)||e.response.error_code!==400)throw e;
  const fallback=final+'<p>🎉 <b>Account delivered</b></p>';
  if(first){await edit(fallback);return first;}
  // Native drafts have no persistent message to edit. The 400 response confirms the effect send failed.
  sent=await api('sendRichMessage',{rich_message:{html:fallback}});
 }
 if(!Number.isInteger(sent?.message_id)||sent.message_id===first?.message_id)throw Error('Final delivery preview was not confirmed');
 console.info('DELIVERY_DEMO_TIMING',JSON.stringify({variant,loadingMs:Date.now()-started,effectAccepted:String(sent.effect_id||'')===effect}));
 if(first){try{await api('deleteMessage',{message_id:first.message_id});}catch{}}
 return sent;
}
bot.command('deliverydemo',async ctx=>{
 if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const id=String(ctx.from.id);if(deliveryGalleryBusy.has(id))return;
 deliveryGalleryBusy.add(id);
 try{
  const variants=['spinner','dots','native'];
  const variant=variants[require('node:crypto').randomInt(variants.length)];
  await runDeliveryGallery(ctx,'prime',variant);
 }finally{deliveryGalleryBusy.delete(id);}
});
bot.action(/^delivery_gallery:(original|plain|border|scan|match|pulse|spinner|dots|native)$/,async ctx=>{if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;return ctx.answerCbQuery('Preview updated. Send /deliverydemo to run a random loading animation.',{show_alert:true});});
bot.action(/^delivery_review:(?:(prime|crunchy):)?(view|hide)$/,async ctx=>{if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;await ctx.answerCbQuery();return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html:deliveryReviewCard(ctx.match[2]==='view',ctx.match[1]||'prime')}});});
bot.command('stockdeliverydemo',async ctx=>{if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;const at=new Date().toISOString(),expiry=isoPlusDays(dhakaToday(),30);for(const product of ['Crunchyroll','Prime'])for(const role of ['reseller','customer']){const template=selectedDeliveryTemplate(role),order={id:'DEMO-STOCK',product,price:250,status:'Completed',paymentStatus:role==='reseller'?'Due':'Verified',createdAt:at,acceptedAt:at,processingAt:at,completedAt:at},item={id:'DEMO-STOCK-01',product,packageName:'1 Month',price:250,status:'Completed',customerExpiry:expiry,deliveredAt:at},stock={product,email:'demo@example.com',password:'DemoPass123'},profile={profile:'Sample Profile',pin:'1234',customerExpiry:expiry};const rendered=renderPreview(template,deliveryTemplateValues(order,item,stock,profile));await ctx.reply('SAMPLE ONLY · '+role.toUpperCase()+' · '+product+' · '+template+' · no order created');await sendPreviewMessage(ctx.chat.id,rendered);}});
bot.action(/^preview_due_action:(confirm|reject)$/,async ctx=>ctx.answerCbQuery('Admin preview only · no due or payment record was changed.',{show_alert:true}));
bot.action(/^stock_preview_action:(edit|delete):profile[1-3]$/,async ctx=>ctx.answerCbQuery('Sample preview only · no stock profile was changed.',{show_alert:true}));
bot.action(/^preview_reseller_action:(active|credit|buy|order|due|support|open|menu|live)$/,async ctx=>ctx.answerCbQuery('Sample preview only · no reseller setting was changed.',{show_alert:true}));
bot.action(/^stock_preview_menu:(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const stockId=ctx.match[1];const html=`<h2>📦 STOCK TABLE PREVIEW</h2><p>Choose one layout. This changes only this preview message.</p><table bordered compact><tr><th>LAYOUT</th><td>DESCRIPTION</td></tr><tr><td>ORIGINAL</td><td>Full columns</td></tr><tr><td>COMPACT</td><td>Combined fields · less width</td></tr><tr><td>EXPANDED</td><td>Extra details in separate rows</td></tr><tr><td>HYBRID</td><td>Compact list + detail table</td></tr></table><tg-button-row><tg-button type="callback_data" data="stock_preview_layout:${esc(stockId)}:stock_list_original">ORIGINAL</tg-button><tg-button type="callback_data" data="stock_preview_layout:${esc(stockId)}:stock_list_compact">COMPACT</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" data="stock_preview_layout:${esc(stockId)}:stock_list_expanded">EXPANDED</tg-button><tg-button type="callback_data" data="stock_preview_layout:${esc(stockId)}:stock_list_hybrid">HYBRID</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" data="stock_account:${esc(stockId)}">← BACK TO STOCK</tg-button></tg-button-row>`;return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html}});});
bot.action(/^stock_preview_layout:([^:]+):(stock_list_(?:original|compact|expanded|hybrid))$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const stockId=ctx.match[1],layout=ctx.match[2];try{const rendered=renderPreview(layout,previewSampleData(layout));if(rendered.rich){rendered.rich_message.html+=`<tg-button-row><tg-button type="callback_data" data="stock_preview_menu:${esc(stockId)}">← CHANGE LAYOUT</tg-button><tg-button type="callback_data" data="stock_account:${esc(stockId)}">BACK TO STOCK</tg-button></tg-button-row>`;return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:rendered.rich_message,...rendered.options});}return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,text:rendered.text,...rendered.options});}catch(e){console.error('Stock layout preview failed:',e.message);return ctx.reply(`Preview failed: ${esc(e.message)}`);}});

bot.action(/^cr_purchase_edit_(label|order):(STK-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const field=ctx.match[1],st=stocks.find(x=>x.id===ctx.match[2]);if(!st||!/crunchyroll/i.test(st.product))return ctx.answerCbQuery('Crunchyroll Stock not found.',{show_alert:true});const row=stockPurchaseCycleRecord(st);const flow={mode:'crunchyPurchase',field,stockId:st.id,cycle:Number(st.cycle||1),chatId:ctx.chat.id,messageId:ctx.callbackQuery.message?.message_id};stockFlows.set(ctx.from.id,flow);await updateAccountFlowMessage(ctx,flow,`<h2>֎ Crunchyroll PURCHASE TRACKING</h2><table bordered compact><tr><th>STOCK</th><td><code>${esc(st.id)}</code></td></tr><tr><th>CYCLE</th><td>${flow.cycle}</td></tr><tr><th>FIELD</th><td>${field==='label'?'PURCHASE EMAIL LABEL':'CRUNCHYROLL ORDER ID'}</td></tr><tr><th>CURRENT VALUE</th><td><code>${esc(field==='label'?row.emailLabel||'Not set':row.orderId||'Not set')}</code></td></tr></table><p>Send the new value in the chat. Previous cycles are kept unchanged.</p><tg-button-row><tg-button type="callback_data" style="danger" data="account_update_cancel">CANCEL</tg-button></tg-button-row>`);return ctx.reply(field==='label'?'Purchase Email Label পাঠাও (যেমন GMAIL-01, সর্বোচ্চ 32 characters):':'Crunchyroll Order ID পাঠাও (সর্বোচ্চ 120 characters):');});
bot.action(/^cr_purchase_history:(STK-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const st=stocks.find(x=>x.id===ctx.match[1]);if(!st)return ctx.answerCbQuery('Stock not found.',{show_alert:true});return showAccountNoticeRich(ctx,stockPurchaseCycleHtml(st));});
bot.action(/^stock_profile_reactivate:(STK-[A-Za-z0-9-]+):(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const st=stocks.find(x=>x.id===ctx.match[1]);if(!st)return ctx.answerCbQuery('Stock account not found.',{show_alert:true});try{domain.reactivateExpiredProfile(st,ctx.match[2],{by:String(ctx.from.id),data});await saveData({strict:true});await stockBecameAvailable();await syncStockTelegramMessages(st);return sendStockAccountRich(ctx,st,true,ctx.callbackQuery.message?.message_id);}catch(e){return ctx.answerCbQuery(e.message,{show_alert:true});}});
bot.action(/^stock_profile_add:(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const st=stocks.find(x=>x.id===ctx.match[1]);if(!st)return ctx.reply("Stock account not found.");if(spotifyStock.isSpotify(st.product))return ctx.reply("Spotify is account-only. No profile or PIN is required.");if(st.lifecycleStatus==='Archived'||st.status==='Archived'||String(st.originalExpiry||'')<dhakaToday())return ctx.answerCbQuery('Expired or archived Stock cannot accept new profiles.',{show_alert:true});const active=(st.profiles||[]).filter(p=>p.active!==false);if(active.length>=domain.slotLimit(st.product))return ctx.reply(`Profile limit reached (${domain.slotLimit(st.product)}).`);stockFlows.set(ctx.from.id,{mode:"stockProfile",action:"add",stockId:st.id,step:"name",chatId:ctx.chat.id,messageId:ctx.callbackQuery.message?.message_id});return ctx.reply(`➕ ${esc(st.product)} · ${esc(st.id)}\nSend Profile Name:`);});
bot.action(/^stock_profile_edit:([^:]+):(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const st=stocks.find(x=>x.id===ctx.match[1]),pr=st?.profiles?.find(x=>x.id===ctx.match[2]);if(!st||!pr)return ctx.reply("Profile not found.");if(spotifyStock.isSpotify(st.product))return ctx.reply("Spotify is account-only. Update the account credentials instead.");stockFlows.set(ctx.from.id,{mode:"stockProfile",action:"edit",stockId:st.id,profileId:pr.id,step:"name",chatId:ctx.chat.id,messageId:ctx.callbackQuery.message?.message_id});return ctx.reply(`Editing ${pr.profile}. Send the new Profile Name (or /cancel):`);});

bot.action(/^stock_manual_remove:([^:]+):(.+)$/,async ctx=>{
 await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const st=stocks.find(x=>x.id===ctx.match[1]),p=st?.profiles?.find(x=>x.id===ctx.match[2]);
 if(!st||!p)return ctx.reply('Profile not found.');
 const error=stockView.manualRemovalError(data,st,p,dhakaToday());if(error)return ctx.reply(error);
 return ctx.reply('Stock-only removal: '+st.id+' / '+p.profile+'\nConfirm ONLY if the actual profile is already absent from the service. This does not delete anything on Crunchyroll. Previous orders stay intact.',{reply_markup:{inline_keyboard:[[{text:'CONFIRM PROFILE ABSENT',callback_data:'stock_manual_yes:'+st.id+':'+p.id,style:'danger'}],[{text:'CANCEL',callback_data:'stock_account:'+st.id}]]}});
});
bot.action(/^stock_manual_yes:([^:]+):(.+)$/,async ctx=>{
 await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const st=stocks.find(x=>x.id===ctx.match[1]),p=st?.profiles?.find(x=>x.id===ctx.match[2]);if(!st||!p)return ctx.reply('Profile not found.');
 let undo;try{undo=stockView.removeManually(data,st,p,ctx.from.id,dhakaToday());await saveData({strict:true});}catch(e){undo?.();return ctx.reply(e.message);}
 try{await syncStockTelegramMessages(st);}catch{}
 return sendStockAccountRich(ctx,st);
});
bot.action(/^stock_expired_remove:([^:]+):(.+)$/,async ctx=>{
 await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const st=stocks.find(x=>x.id===ctx.match[1]),p=st?.profiles?.find(x=>x.id===ctx.match[2]);
 if(!st||!p)return ctx.reply('Profile not found.');if(/crunchyroll/i.test(st.product))return ctx.reply('Use verified Crunchyroll removal.');
 const error=stockView.expiredRemovalError(data,st,p,dhakaToday());if(error)return ctx.reply(error);
 return ctx.reply('Remove expired profile '+p.profile+' from EH Gameshop Stock? Confirm only after removing it from the actual service. Old order history stays intact.',{reply_markup:{inline_keyboard:[[{text:'CONFIRM REMOVE',callback_data:'stock_expired_yes:'+st.id+':'+p.id,style:'danger'}],[{text:'CANCEL',callback_data:'stock_account:'+st.id}]]}});
});
bot.action(/^stock_expired_yes:([^:]+):(.+)$/,async ctx=>{
 await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const st=stocks.find(x=>x.id===ctx.match[1]),p=st?.profiles?.find(x=>x.id===ctx.match[2]);if(!st||!p)return ctx.reply('Profile not found.');
 let undo;try{undo=stockView.removeExpired(data,st,p,ctx.from.id,dhakaToday());await saveData({strict:true});}catch(e){undo?.();return ctx.reply(e.message);}
 try{await syncStockTelegramMessages(st);}catch{}
 return sendStockAccountRich(ctx,st);
});

bot.action(/^stock_profile_delete:([^:]+):(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const st=stocks.find(x=>x.id===ctx.match[1]),pr=st?.profiles?.find(x=>x.id===ctx.match[2]);if(!st||!pr)return ctx.reply("Profile not found.");if(pr.customerId||pr.customerLinked||pr.assignedOrderItemId||pr.reservedForItemId)return ctx.reply("❌ Assigned profiles cannot be deleted. Unlink/release it first.");if((data.orders||[]).some(o=>(o.items||[]).some(i=>i.stockId===st.id&&i.stockProfileId===pr.id)))return ctx.reply("❌ This profile has order history. Keep it for audit and use Release instead.");const html=`<h3>CONFIRM PROFILE DELETION</h3><p>Delete <b>${esc(pr.profile)}</b> from <b>${esc(st.email)}</b>?</p><tg-button-row><tg-button type="callback_data" style="danger" data="stock_profile_delete_confirm:${esc(st.id)}:${esc(pr.id)}">CONFIRM DELETE</tg-button><tg-button type="callback_data" style="link" data="stock_profile_delete_cancel:${esc(st.id)}">CANCEL</tg-button></tg-button-row>`;return bot.telegram.callApi("editMessageText",{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html}});});
bot.action(/^stock_profile_delete_cancel:(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const st=stocks.find(x=>x.id===ctx.match[1]);if(!st)return ctx.reply("Stock account not found.");return sendStockAccountRich(ctx,st,true,ctx.callbackQuery.message.message_id);});
bot.action(/^stock_profile_delete_confirm:([^:]+):(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const st=stocks.find(x=>x.id===ctx.match[1]),pr=st?.profiles?.find(x=>x.id===ctx.match[2]);if(!st||!pr)return ctx.reply("Profile not found.");if(pr.customerId||pr.customerLinked||pr.assignedOrderItemId||pr.reservedForItemId||(data.orders||[]).some(o=>(o.items||[]).some(i=>i.stockId===st.id&&i.stockProfileId===pr.id)))return ctx.reply("❌ Profile is assigned or has order history; it cannot be deleted.");pr.active=false;pr.deletedAt=new Date().toISOString();pr.status="Deleted";await saveData();await syncStockTelegramMessages(st);return sendStockAccountRich(ctx,st,true,ctx.callbackQuery.message.message_id);});
function reminderStockListRichHtml(){
 const entries=[];
 for(const st of stocks.filter(s=>s.lifecycleStatus!=="Archived"&&s.status!=="Archived")){
  const profiles=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted");
  if(profiles.length){for(const p of profiles){const date=String(p.customerExpiry||st.originalExpiry||'9999-12-31').slice(0,10);entries.push({st,p,date});}}
  else entries.push({st,p:null,date:String(st.originalExpiry||'9999-12-31').slice(0,10)});
 }
 entries.sort((a,b)=>a.date.localeCompare(b.date)||String(a.st.id).localeCompare(String(b.st.id))||String(a.p?.id||'').localeCompare(String(b.p?.id||'')));
 const rows=entries.map((x,i)=>`<tr><td>${String(i+1).padStart(2,'0')}</td><td><tg-button type="callback_data" style="link" data="reminder_stock:${esc(x.st.id)}">${esc(x.st.email||x.st.id)}</tg-button><br/><i>${esc(x.st.product)} · ${esc(x.st.id)}${x.p?` · ${esc(x.p.profile||'Profile')}`:''}</i></td><td>${x.date==='9999-12-31'?'—':fmtDate(x.date)}</td></tr>`).join('');
 return `<h2>🔔 ADMIN EXPIRY REMINDER</h2><p>Sorted by the earliest actual Profile / Customer Expiry Date. If a stock account has no profile expiry, its Original Account Expiry is used. Admin reminders are sent 7, 3, 1 days before and on the stock account expiry.</p><table bordered compact><tr><th>SL</th><th>ACCOUNT / PROFILE</th><th>EXPIRY</th></tr>${rows||'<tr><td colspan="3">No active stock accounts.</td></tr>'}</table><tg-button-row><tg-button type="callback_data" style="primary" data="stock_menu">← STOCK MENU</tg-button></tg-button-row>`;
}

function expiryReminderMenuHtml(){
 const enabled=data.settings?.expiredRepeatReminderEnabled!==false;
 const entries=[];
 for(const st of stocks){
  if(direct.vpn(st.product,data))continue;
  if(st.lifecycleStatus==='Archived'||st.status==='Archived')continue;
  const expired=Boolean(st.originalExpiry&&String(st.originalExpiry).slice(0,10)<dhakaToday());
  const activeProfiles=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted");
  if(expired)entries.push({st,profile:null,date:st.originalExpiry});
  for(const p of activeProfiles){if(p.customerExpiry&&String(p.customerExpiry).slice(0,10)<dhakaToday())entries.push({st,profile:p,date:p.customerExpiry});}
 }
 entries.sort((a,b)=>String(a.date).localeCompare(String(b.date)));
 const byProduct={};
 for(const e of entries){(byProduct[e.st.product]||=[]).push(e);}
 const products=Object.keys(byProduct).sort();
 const sections=products.map(product=>{
  const rows=byProduct[product].map((x,i)=>{
   const who=x.profile?`${esc(x.profile.profile||'Profile')} · ${esc(x.profile.customerName||x.profile.customerId||'Customer')}`:'<i>Account itself (not sold / not yet renewed)</i>';
   return `<tr><td rowspan="2">${String(i+1).padStart(2,'0')}</td><td rowspan="2"><b>${esc(x.st.email||x.st.id)}</b><br/>${who}</td><td rowspan="2"><tg-button type="disabled" style="danger">EXPIRED</tg-button><br/>${fmtDate(x.date)}</td><td><tg-button type="callback_data" style="primary" data="reminder_stock:${esc(x.st.id)}">VIEW</tg-button></td></tr><tr><td><tg-button type="callback_data" style="success" data="account_stock:renew:${esc(x.st.id)}">RENEW</tg-button></td></tr>`;
  }).join('');
  return `<h3>${esc(product)} · ${byProduct[product].length}</h3><table bordered compact><tr><th>SL</th><th>EMAIL / PROFILE</th><th>EXPIRY</th><th>ACTION</th></tr>${rows}</table>`;
 }).join('');
 return `<h2>🔔 EXPIRY REMINDERS</h2><p>Review account and profile expiry dates, grouped by product. Scheduled reminders are sent 7, 3 and 1 day before expiry, and on the expiry date.</p><h3>REPEATED EXPIRED ACCOUNT ALERTS</h3><table bordered compact><tr><th>SETTING</th><td><tg-button type="disabled" style="${enabled?'success':'danger'}">${enabled?'ENABLED':'PAUSED'}</tg-button></td></tr><tr><th>INTERVAL</th><td>Every 30 minutes for expired accounts</td></tr></table><tg-button-row><tg-button type="callback_data" style="${enabled?'danger':'success'}" data="reminder_toggle_repeat">${enabled?'⏸ STOP REPEATED ALERTS':'▶️ RESUME REPEATED ALERTS'}</tg-button></tg-button-row>${sections||'<h3>EXPIRED ACCOUNTS / PROFILES · 0</h3><p>No expired accounts or profiles.</p>'}<tg-button-row><tg-button type="callback_data" style="primary" data="stock_menu">← STOCK CENTER</tg-button></tg-button-row>`;
}

function expiryReminderPreviewHtml(stock,daysLeft){const activeProfiles=(stock.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted");const today=dhakaToday();const profileRows=activeProfiles.map((p,i)=>{const expired=!!p.customerExpiry&&String(p.customerExpiry)<today;const sold=!!(p.customerId||p.customerLinked);const status=expired?'🔴 EXPIRED':sold?'✓ SOLD':'🟢 ACTIVE';return `<tr><td><b>${String(i+1).padStart(2,"0")} · ${esc(p.profile||`Profile ${i+1}`)}</b><br/><i>${esc(p.customerName||p.customerId||"Available")}</i></td><td>${p.pin?`<code>PIN: ${esc(p.pin)}</code>`:'PIN: —'}<br/>Expiry: ${p.customerExpiry?esc(fmtDate(p.customerExpiry)):'—'}</td><td><b>${status}</b></td></tr>`}).join('')||'<tr><td colspan="3">No profiles linked.</td></tr>';const kind=daysLeft===7?'7 DAYS LEFT':daysLeft===3?'3 DAYS LEFT':daysLeft===1?'1 DAY LEFT':daysLeft===0?'EXPIRES TODAY':`${daysLeft} DAYS LEFT`;return `<h2>🚨🚨 জরুরি মেয়াদ সতর্কতা · EXPIRY WARNING</h2><p><tg-button type="disabled" style="danger">⚠️ ACTION REQUIRED · ACCOUNT EXPIRY</tg-button></p><p><b>🚨 সতর্কবার্তা: এই Account-এর মেয়াদ শেষ হতে চলেছে / শেষ হয়ে গেছে। মেয়াদ শেষ হলে Account ও এর Profile ব্যবহার বন্ধ বা অকার্যকর হয়ে যেতে পারে। এখনই Renew / Replace করুন। দেরি করলে Customer Service ব্যাহত হতে পারে।</b></p><p><tg-button type="disabled" style="${daysLeft<=1?'danger':'primary'}">${kind}</tg-button></p><table bordered compact><tr><th>PRODUCT</th><td>${esc(stock.product)}</td></tr><tr><th>STOCK ID</th><td><code>${esc(stock.id)}</code></td></tr><tr><th>EMAIL / ID</th><td><code>${esc(stock.email||'—')}</code></td></tr><tr><th>PASSWORD</th><td><code>${esc(stock.password||'—')}</code></td></tr><tr><th>ORIGINAL EXPIRY</th><td><b>${stock.originalExpiry?fmtDate(stock.originalExpiry):'—'}</b></td></tr></table><h3>PROFILE DETAILS</h3><table bordered compact><tr><th>PROFILE / CUSTOMER</th><th>PIN / EXPIRY</th><th>STATUS</th></tr>${profileRows}</table><tg-button-row><tg-button type="callback_data" style="primary" data="reminder_menu">← BACK TO EMAIL LIST</tg-button><tg-button type="callback_data" style="success" data="reminder_send:${esc(stock.id)}">SEND REMINDER NOW</tg-button></tg-button-row>`;}
bot.action(/^reminder_stock:(STK-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const s=stocks.find(x=>x.id===ctx.match[1]);if(!s)return ctx.answerCbQuery('Stock not found.',{show_alert:true});if(s.lifecycleStatus==='Archived'||s.status==='Archived')return ctx.answerCbQuery('Archived stock is excluded from Expiry Reminders.',{show_alert:true});const today=dhakaToday();const days=s.originalExpiry?Math.round((new Date(`${s.originalExpiry}T12:00:00+06:00`)-new Date(`${today}T12:00:00+06:00`))/86400000):999;return showStockRichScreen(ctx,expiryReminderPreviewHtml(s,days));});
bot.action(/^reminder_send:(STK-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const s=stocks.find(x=>x.id===ctx.match[1]);if(!s)return ctx.answerCbQuery('Stock not found.',{show_alert:true});if(s.lifecycleStatus==='Archived'||s.status==='Archived')return ctx.answerCbQuery('Archived stock is excluded from Expiry Reminders.',{show_alert:true});const today=dhakaToday();const days=s.originalExpiry?Math.round((new Date(`${s.originalExpiry}T12:00:00+06:00`)-new Date(`${today}T12:00:00+06:00`))/86400000):999;try{await sendExpiryReminder(s,days);return ctx.answerCbQuery('Reminder sent.',{show_alert:true});}catch(e){console.error('Manual expiry reminder send failed:',s.id,e.message);return ctx.answerCbQuery('Reminder could not be sent. Check bot logs.',{show_alert:true});}});
bot.action(/^reminder_test:(1|0)$/, async ctx => { await ctx.answerCbQuery(); if(!await requireAdmin(ctx)) return; const s=stocks.slice().reverse().find(st=>st.lifecycleStatus!=='Archived'&&st.status!=='Archived'); if(!s) return ctx.reply("আগে একটি Active Stock যোগ করো।"); return sendExpiryReminder({...s,originalExpiry:ctx.match[1]==="1"?isoPlusDays(dhakaToday(),1):dhakaToday()},Number(ctx.match[1])); });
function accountUpdateMenuHtml(){return `<h2>🛠️ ACCOUNT UPDATE</h2><p>Select what you want to update. Next, choose the Stock Account from the list.</p><tg-button-row><tg-button type="callback_data" style="primary" data="account_action:renew">🔄 RENEW SUBSCRIPTION</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="account_action:newcycle">＋ CREATE NEW SUBSCRIPTION CYCLE</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="account_action:email">📧 UPDATE EMAIL / ID</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="account_action:password">🔑 UPDATE PASSWORD</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="success" data="account_action:replace">🔄 REPLACE ACCOUNT</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="link" data="stock_menu">← STOCK MENU</tg-button></tg-button-row>`;}
function accountUpdateStockListHtml(action,product){const rows=stocks.filter(st=>st.product===product).slice().reverse().map(st=>`<tr><td><b>${esc(st.product)}</b><br/><code>${esc(st.id)}</code><br/><i>${esc(st.email||'')}</i></td><td>${esc(st.status||st.lifecycleStatus||'Active')}</td><td><tg-button type="callback_data" style="primary" data="account_stock:${action}:${esc(st.id)}">SELECT</tg-button></td></tr>`).join('');const labels={renew:'EXTEND CURRENT ACCOUNT EXPIRY',newcycle:'CREATE NEW SUBSCRIPTION CYCLE',email:'UPDATE EMAIL / ID',password:'UPDATE PASSWORD',replace:'REPLACE ACCOUNT'};return `<h2>🛠️ ${labels[action]||'ACCOUNT UPDATE'}</h2><p>Choose the Stock Account you want to update.</p><table bordered compact><tr><th>STOCK ACCOUNT</th><th>STATUS</th><th>ACTION</th></tr>${rows||'<tr><td colspan="3">No Stock Accounts found.</td></tr>'}</table><tg-button-row><tg-button type="callback_data" style="link" data="account_update_menu">← BACK</tg-button><tg-button type="callback_data" style="danger" data="account_update_cancel">CANCEL</tg-button></tg-button-row>`;}
function accountUpdateProgressHtml(flow,stock,step=flow.step){const labels={renew:'EXTEND CURRENT ACCOUNT EXPIRY',newcycle:'NEW CYCLE ORIGINAL EXPIRY',email:'NEW ACCOUNT EMAIL / ID',password:'NEW ACCOUNT PASSWORD',replace:'NEW ACCOUNT DETAILS'};return `<h2>🛠️ ACCOUNT UPDATE IN PROGRESS</h2><table bordered compact><tr><th>STOCK</th><td><code>${esc(stock.id)}</code></td></tr><tr><th>PRODUCT</th><td>${esc(stock.product)}</td></tr><tr><th>UPDATE</th><td>${labels[flow.action]||flow.action}</td></tr><tr><th>STEP</th><td>${esc(step)}</td></tr></table><p>Send the requested value in the chat. Your current Stock data remains unchanged until the update is validated.</p><tg-button-row><tg-button type="callback_data" style="link" data="account_update_for:${esc(stock.id)}">‹ Back</tg-button><tg-button type="callback_data" style="danger" data="account_update_cancel">CANCEL</tg-button></tg-button-row>`;}
async function showAccountUpdateRich(ctx,html,messageId=ctx.callbackQuery?.message?.message_id){if(messageId){try{return await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:messageId,rich_message:{html}});}catch(e){if(/message is not modified/i.test(e.message||''))return;console.error('Account Update Rich Message edit failed:',e.message);}}return ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});}
async function updateAccountFlowMessage(ctx,flow,html){if(!flow?.messageId)return null;try{return await ctx.telegram.callApi('editMessageText',{chat_id:flow.chatId||ctx.chat.id,message_id:flow.messageId,rich_message:{html}});}catch(e){if(/message is not modified/i.test(e.message||''))return;console.error('Account Update progress Rich Message edit failed:',e.message);return null;}}
function accountUpdateForHtml(st){const actions=[['renew','RENEW SUBSCRIPTION'],['newcycle','NEW SUBSCRIPTION CYCLE'],['email','UPDATE EMAIL / ID'],['password','UPDATE PASSWORD'],['replace','REPLACE ACCOUNT']];return `<h2>ACCOUNT UPDATE</h2><p><b>${esc(st.product)} · ${esc(st.id)}</b><br/>${esc(st.email||'')}</p>${actions.map(([a,label])=>`<tg-button-row><tg-button type="callback_data" style="primary" data="account_stock:${a}:${esc(st.id)}">${label}</tg-button></tg-button-row>`).join('')}<tg-button-row><tg-button type="callback_data" style="link" data="stock_account:${esc(st.id)}">‹ Back to account</tg-button><tg-button type="callback_data" style="link" data="account_notice_stock:${esc(st.id)}">Send notice</tg-button></tg-button-row>`;}
bot.action(/^account_update_for:(STK-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;const st=stocks.find(x=>x.id===ctx.match[1]);if(!st)return ctx.reply('Stock account not found.');return showAccountUpdateRich(ctx,accountUpdateForHtml(st));});
bot.action("account_update_menu", async ctx => { await ctx.answerCbQuery(); if(!await requireAdmin(ctx)) return; return showAccountUpdateRich(ctx,accountUpdateMenuHtml()); });
function linkCustomerActiveStocks(){
 return stocks.filter(st=>st.lifecycleStatus!=="Archived"&&st.status!=="Archived"&&String(st.originalExpiry||"")>=dhakaToday()).slice().reverse();
}
function linkCustomerCategoryHtml(){
 const products=[...new Set(linkCustomerActiveStocks().map(st=>st.product))].sort();
 const rows=products.map((product,i)=>{const accounts=linkCustomerActiveStocks().filter(st=>st.product===product);const available=accounts.reduce((n,st)=>n+(st.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted"&&!p.customerId&&!p.customerLinked&&!p.assignedOrderItemId&&!p.reservedForItemId).length,0);return `<tr><td><b>${esc(product)}</b></td><td>${accounts.length}</td><td>${available}</td><td><tg-button type="callback_data" style="primary" data="link_customer_cat:${i}">OPEN</tg-button></td></tr>`;}).join('');
 return `<h2>🔗 LINK CUSTOMER · CATEGORY</h2><p>আগে Product Category বেছে নাও, তারপর ওই Category-এর Stock Account দেখাবে।</p><table bordered compact><tr><th>CATEGORY</th><th>STOCKS</th><th>AVAILABLE</th><th>ACTION</th></tr>${rows||'<tr><td colspan="4">No active Stock Accounts available.</td></tr>'}</table><tg-button-row><tg-button type="callback_data" style="danger" data="link_customer_cancel">CANCEL</tg-button><tg-button type="callback_data" style="primary" data="stock_menu">STOCK MENU</tg-button></tg-button-row>`;
}
function linkCustomerStockListHtml(product){
 const list=linkCustomerActiveStocks().filter(st=>!product||st.product===product);
 const rows=list.map(st=>{const active=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted").length;const available=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted"&&!p.customerId&&!p.customerLinked&&!p.assignedOrderItemId&&!p.reservedForItemId).length;return `<tr><td><b>${esc(st.product)}</b><br/><code>${esc(st.id)}</code><br/><i>${esc(st.email||'')}</i></td><td>${available}/${domain.slotLimit(st.product)} available</td><td><tg-button type="callback_data" style="primary" data="link_customer_stock:${esc(st.id)}">SELECT</tg-button></td></tr>`;}).join('');
 return `<h2>🔗 ${product?esc(product)+' · SELECT STOCK':'LINK CUSTOMER · SELECT STOCK'}</h2><p>এই তালিকায় শুধু নির্বাচিত Category-এর Stock Account আছে।</p><table bordered compact><tr><th>STOCK ACCOUNT</th><th>AVAILABLE</th><th>ACTION</th></tr>${rows||'<tr><td colspan="3">এই Category-তে কোনো Active Stock Account নেই।</td></tr>'}</table><tg-button-row><tg-button type="callback_data" style="primary" data="link_customer_menu">← CATEGORIES</tg-button><tg-button type="callback_data" style="danger" data="link_customer_cancel">CANCEL</tg-button></tg-button-row>`;
}
function linkCustomerStockHtml(st,flow){
 const active=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted");
 const available=active.filter(p=>!p.customerId&&!p.customerLinked&&!p.assignedOrderItemId&&!p.reservedForItemId);
 const linked=active.filter(p=>stockView.profileDisplay(p,data.crunchyrollProfileJobs||{}).sold);
 const limit=domain.slotLimit(st.product);
 const rows=available.map((p,i)=>`<tr><td><b>${esc(p.profile||`Profile ${i+1}`)}</b><br/><i>${esc(p.pin?'PIN saved':'No PIN')}</i></td><td><tg-button type="callback_data" style="primary" data="link_customer_pick:${i}">SELECT</tg-button></td></tr>`).join('');
 const add=active.length<limit?'<tg-button type="callback_data" style="success" data="link_customer_pick:new">＋ ADD PROFILE & LINK CUSTOMER</tg-button>':'<tg-button type="disabled">PROFILE CAPACITY FULL</tg-button>';
 return `<h2>🔗 ${esc(st.product)} · ${esc(st.id)}</h2><table bordered compact><tr><th>ACCOUNT</th><td>${esc(st.email||'—')}</td></tr><tr><th>PROFILE CAPACITY</th><td>${active.length}/${limit}</td></tr><tr><th>AVAILABLE</th><td>${available.length}</td></tr><tr><th>LINKED</th><td>${linked.length}</td></tr></table><h3>SELECT AN AVAILABLE PROFILE</h3><table bordered compact><tr><th>PROFILE</th><th>ACTION</th></tr>${rows||'<tr><td colspan="2">No existing available profiles.</td></tr>'}</table><tg-button-row>${add}</tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="link_customer_view_profiles">VIEW LINKED PROFILES</tg-button><tg-button type="callback_data" style="primary" data="link_customer_another_stock">CHOOSE ANOTHER STOCK</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="danger" data="link_customer_cancel">CANCEL</tg-button></tg-button-row>`;
}
function linkCustomerLinkedProfilesHtml(st){
 const linked=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=="Deleted"&&stockView.profileDisplay(p,data.crunchyrollProfileJobs||{}).sold);
 const rows=linked.map(p=>`<tr><td><b>${esc(p.profile||'Profile')}</b></td><td>${esc(p.customerName||p.customerId||'Assigned')}</td><td>${p.customerExpiry?esc(fmtDate(p.customerExpiry)):'—'}</td></tr>`).join('');
 return `<h2>👥 LINKED PROFILES · ${esc(st.id)}</h2><table bordered compact><tr><th>PROFILE</th><th>CUSTOMER</th><th>EXPIRY</th></tr>${rows||'<tr><td colspan="3">No linked profiles yet.</td></tr>'}</table><tg-button-row><tg-button type="callback_data" style="primary" data="link_customer_back:chooseProfile">← BACK TO STOCK</tg-button><tg-button type="callback_data" style="primary" data="link_customer_another_stock">CHOOSE ANOTHER STOCK</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="danger" data="link_customer_cancel">CANCEL</tg-button></tg-button-row>`;
}
function linkCustomerStepHtml(st,flow){
 const back=flow.step==='profileName'?'chooseProfile':flow.step==='profilePin'?'profileName':flow.step==='customerName'?(flow.action==='new'?'profilePin':'chooseProfile'):flow.step==='customerExpiry'?'customerName':'chooseProfile';
 const labels={profileName:'NEW PROFILE NAME',profilePin:'PROFILE PIN',customerName:'CUSTOMER NAME',customerExpiry:'CUSTOMER EXPIRY DATE'};
 const details=[['STOCK',st.id],['PROFILE',flow.profileName||'Select existing profile'],['PIN',flow.pin===undefined?'Saved PIN':(flow.pin||'Not set')],['CUSTOMER',flow.customerName||'Not entered']].map(([k,v])=>`<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join('');
 return `<h2>🔗 LINK CUSTOMER · ${labels[flow.step]||'IN PROGRESS'}</h2><table bordered compact>${details}</table><p>Reply to the latest prompt in chat to enter this field. Your previous entries are kept when you go Back.</p><tg-button-row><tg-button type="callback_data" style="primary" data="link_customer_back:${back}">← BACK</tg-button><tg-button type="callback_data" style="danger" data="link_customer_cancel">CANCEL</tg-button></tg-button-row>`;
}
async function editLinkCustomerProgress(ctx,flow,html){if(!flow?.messageId)return null;try{return await ctx.telegram.callApi("editMessageText",{chat_id:flow.chatId||ctx.chat.id,message_id:flow.messageId,rich_message:{html}});}catch(e){if(/message is not modified/i.test(e.message||''))return {notModified:true};console.error("Link Customer progress Rich Message edit failed:",e.message);return null;}}
async function showLinkCustomerScreen(ctx,flow,html){
 stockFlows.set(ctx.from.id,flow);
 if(flow.messageId){const edited=await editLinkCustomerProgress(ctx,flow,html);if(edited)return edited;}
 const sent=await ctx.telegram.callApi('sendRichMessage',{chat_id:flow.chatId||ctx.chat.id,rich_message:{html}});flow.messageId=sent.message_id;flow.chatId=sent.chat.id;stockFlows.set(ctx.from.id,flow);return sent;
}
async function openLinkCustomerMiniApp(ctx){
 const flow={mode:'linkCustomer',step:'category',categories:[...new Set(linkCustomerActiveStocks().map(st=>st.product))].sort(),chatId:ctx.chat.id,messageId:ctx.callbackQuery?.message?.message_id||null};
 if(flow.messageId){await showLinkCustomerScreen(ctx,flow,linkCustomerCategoryHtml());return;}
 try{await showLinkCustomerScreen(ctx,flow,linkCustomerCategoryHtml());}catch(e){console.error('Link Customer stock list Rich Message failed:',e.message);stockFlows.set(ctx.from.id,flow);return ctx.reply('Rich Message unavailable. Please use /linkcustomer again or choose a Stock Account from View Stock.');}
}
bot.action("link_customer_menu", async ctx => { await ctx.answerCbQuery(); if(!await requireAdmin(ctx)) return; return openLinkCustomerMiniApp(ctx); });
bot.command("linkcustomer", async ctx => { if(!await requireAdmin(ctx)) return; return openLinkCustomerMiniApp(ctx); });
bot.action(/^link_customer_cat:(\d+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const f=stockFlows.get(ctx.from.id);if(!f||f.mode!=='linkCustomer')return ctx.answerCbQuery('Link Customer session expired.',{show_alert:true});const product=f.categories?.[Number(ctx.match[1])];if(!product)return ctx.answerCbQuery('Category not found.',{show_alert:true});f.category=product;f.step='stockList';stockFlows.set(ctx.from.id,f);return showLinkCustomerScreen(ctx,f,linkCustomerStockListHtml(product));});
bot.action(/^link_customer_stock:(STK-[A-Za-z0-9-]+)$/,async ctx=>{
 await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const f=stockFlows.get(ctx.from.id)||{mode:'linkCustomer',chatId:ctx.chat.id,messageId:ctx.callbackQuery.message?.message_id};const st=stocks.find(x=>x.id===ctx.match[1]);
 if(!st||st.lifecycleStatus==='Archived'||st.status==='Archived'||String(st.originalExpiry||'')<dhakaToday())return ctx.answerCbQuery('This Stock is expired or unavailable.',{show_alert:true});
 f.stockId=st.id;f.step='chooseProfile';f.profileName='';f.pin=undefined;f.customerName='';return showLinkCustomerScreen(ctx,f,linkCustomerStockHtml(st,f));
});
bot.action(/^link_customer_pick:(new|\d+)$/,async ctx=>{
 await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const f=stockFlows.get(ctx.from.id);if(!f||f.mode!=='linkCustomer'||!f.stockId)return ctx.answerCbQuery('Link Customer session expired. Start again.',{show_alert:true});const st=stocks.find(x=>x.id===f.stockId);if(!st)return ctx.answerCbQuery('Stock account not found.',{show_alert:true});
 if(ctx.match[1]==='new'){
  if(spotifyStock.isSpotify(st.product))return ctx.answerCbQuery('Spotify uses the existing account slot.',{show_alert:true});
  const active=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=='Deleted');if(active.length>=domain.slotLimit(st.product))return ctx.answerCbQuery('Profile capacity is full.',{show_alert:true});
  f.action='new';f.profileId=null;f.profileName='';f.pin='';f.customerName='';f.step='profileName';await showLinkCustomerScreen(ctx,f,linkCustomerStepHtml(st,f));return ctx.reply('নতুন Profile Name পাঠাও (সর্বোচ্চ 60 characters):');
 }
 const available=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=='Deleted'&&!p.customerId&&!p.customerLinked&&!p.assignedOrderItemId&&!p.reservedForItemId);const target=available[Number(ctx.match[1])];if(!target)return ctx.answerCbQuery('এই Profile আর Available নেই। Stock screen আবার খুলে নাও।',{show_alert:true});
 f.action='existing';f.profileId=target.id;f.profileName=target.profile;f.pin=target.pin||'';f.customerName='';f.step='customerName';await showLinkCustomerScreen(ctx,f,linkCustomerStepHtml(st,f));return ctx.reply(`👤 ${esc(target.profile)} নির্বাচন করা হয়েছে। Customer Name পাঠাও:`);
});
bot.action('link_customer_view_profiles',async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const f=stockFlows.get(ctx.from.id),st=stocks.find(x=>x.id===f?.stockId);if(!f||!st)return ctx.answerCbQuery('Select a Stock first.',{show_alert:true});f.step='linkedProfiles';return showLinkCustomerScreen(ctx,f,linkCustomerLinkedProfilesHtml(st));});
bot.action('link_customer_another_stock',async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const f=stockFlows.get(ctx.from.id)||{mode:'linkCustomer',chatId:ctx.chat.id,messageId:ctx.callbackQuery.message?.message_id};f.stockId=null;f.profileId=null;f.profileName='';f.pin='';f.customerName='';f.step='category';f.categories=[...new Set(linkCustomerActiveStocks().map(st=>st.product))].sort();return showLinkCustomerScreen(ctx,f,linkCustomerCategoryHtml());});
bot.action(/^link_customer_back:(stockList|chooseProfile|profileName|profilePin|customerName)$/,async ctx=>{
 await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const f=stockFlows.get(ctx.from.id);if(!f||f.mode!=='linkCustomer')return ctx.answerCbQuery('No active Link Customer flow.',{show_alert:true});const target=ctx.match[1];
 if(target==='stockList'){f.stockId=null;f.step='stockList';return showLinkCustomerScreen(ctx,f,linkCustomerStockListHtml(f.category));}
 const st=stocks.find(x=>x.id===f.stockId);if(!st)return ctx.answerCbQuery('Stock account not found.',{show_alert:true});
 if(target==='chooseProfile'){f.step='chooseProfile';return showLinkCustomerScreen(ctx,f,linkCustomerStockHtml(st,f));}
 f.step=target;await showLinkCustomerScreen(ctx,f,linkCustomerStepHtml(st,f));const prompts={profileName:'আগের Profile Name ঠিক করে আবার পাঠাও:',profilePin:'Profile PIN পাঠাও (না থাকলে NONE):',customerName:'Customer Name পাঠাও:'};return ctx.reply(prompts[target]||'তথ্য পাঠাও:');
});
bot.action('link_customer_cancel',async ctx=>{await ctx.answerCbQuery('Cancelled');if(!await requireAdmin(ctx))return;stockFlows.delete(ctx.from.id);const html='<h2>❌ LINK CUSTOMER CANCELLED</h2><p>No Stock Profile was changed.</p><tg-button-row><tg-button type="callback_data" style="primary" data="stock_menu">BACK TO STOCK MENU</tg-button></tg-button-row>';return editLinkCustomerProgress(ctx,{chatId:ctx.chat.id,messageId:ctx.callbackQuery.message?.message_id},html);});
bot.action('link_customer_addanother',async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const f=stockFlows.get(ctx.from.id),st=stocks.find(x=>x.id===f?.stockId);if(!f||!st)return ctx.answerCbQuery('Select a Stock first.',{show_alert:true});f.step='chooseProfile';f.action=null;f.profileId=null;f.profileName='';f.pin='';f.customerName='';return showLinkCustomerScreen(ctx,f,linkCustomerStockHtml(st,f));});
bot.action(/^account_action:(renew|newcycle|email|password|replace)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const action=ctx.match[1],products=[...new Set(stocks.map(st=>st.product))].sort();return showAccountUpdateRich(ctx,'<h2>ACCOUNT UPDATE · CATEGORY</h2>'+products.map(p=>'<tg-button-row><tg-button type="callback_data" style="link" data="account_cat:'+action+':'+esc(catalogStock.token({name:p}))+'">'+esc(p)+'</tg-button></tg-button-row>').join('')+'<tg-button-row><tg-button type="callback_data" style="link" data="account_update_menu">‹ Back</tg-button></tg-button-row>');});
bot.action(/^account_cat:(renew|newcycle|email|password|replace):(.+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const product=stocks.map(st=>st.product).find(p=>catalogStock.token({name:p})===ctx.match[2]);if(!product)return ctx.reply('Category unavailable.');return showAccountUpdateRich(ctx,accountUpdateStockListHtml(ctx.match[1],product));});
bot.action(/^account_stock:(renew|newcycle|email|password|replace):(STK-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const action=ctx.match[1],stock=stocks.find(x=>x.id===ctx.match[2]);if(!stock)return ctx.answerCbQuery('Stock account not found.',{show_alert:true});const flow={mode:'accountUpdate',action,step:'value',stockId:stock.id,chatId:ctx.chat.id,messageId:ctx.callbackQuery.message?.message_id};stockFlows.set(ctx.from.id,flow);await updateAccountFlowMessage(ctx,flow,accountUpdateProgressHtml(flow,stock));const prompts={renew:'বর্তমান Stock Account-এর নতুন Original Expiry Date পাঠাও (এতে Profile ও History অক্ষত থাকবে):',newcycle:'নতুন Subscription Cycle-এর Original Expiry Date পাঠাও:',email:'নতুন Account Email / ID পাঠাও:',password:'নতুন Account Password পাঠাও:',replace:'নতুন Account Email / ID পাঠাও:'};return ctx.reply(prompts[action]);});
bot.action('account_update_cancel',async ctx=>{await ctx.answerCbQuery('Cancelled');if(!await requireAdmin(ctx))return;stockFlows.delete(ctx.from.id);return showAccountUpdateRich(ctx,'<h2>❌ ACCOUNT UPDATE CANCELLED</h2><p>No account information was changed.</p><tg-button-row><tg-button type="callback_data" style="primary" data="stock_menu">BACK TO STOCK MENU</tg-button></tg-button-row>');});

bot.on("text", async (ctx, next) => {
  const flow = stockFlows.get(ctx.from.id);
  if (!flow) return next();
  if (!await requireAdmin(ctx)) { stockFlows.delete(ctx.from.id); return; }
  let input = String(ctx.message.text || "").trim();
  if (input.startsWith("/")) return next();
  if(flow.mode==='productEditor'){
    if(!productEditorAllowed(ctx)||String(flow.chatId)!==String(ctx.chat.id))return next();
    if(flow.expires<Date.now()){stockFlows.delete(ctx.from.id);return ctx.reply('Product session expired. Reopen /products.');}
    if(flow.step==='renameName'){if(input.length<2||input.length>80||/[|\x00-\x1f\x7f]/.test(input)||catalogStock.shopKey({name:input})>=0||topup.isTopup(input))return ctx.reply('Enter a valid non-specialized product name.');flow.name=input.replace(/\s+/g,' ');flow.step='renameConfirm';return ctx.reply('CONFIRM PRODUCT NAME\n'+flow.name,{reply_markup:{inline_keyboard:[[productEditorButton('CONFIRM & SAVE','pm:renameSave:'+flow.token,'success')],[productEditorButton('CANCEL','pm:abort','danger')]]}});}
    if(flow.step==='name'){if(input.length<2||input.length>80||/[|\x00-\x1f\x7f]/.test(input))return ctx.reply('Enter a valid product name.');flow.name=input;flow.step='days';return ctx.reply('Enter package duration (e.g. 30 or 3 Months).');}
    if(flow.step==='days'){try{flow.days=serviceDelivery.days(input);}catch(e){return ctx.reply(e.message);}flow.step='price';return ctx.reply('Enter price in BDT.');}
    if(flow.step==='price'){const price=Number(input);if(!Number.isFinite(price)||price<=0||price>1000000||Math.abs(price*100-Math.round(price*100))>1e-6)return ctx.reply('Enter a valid price (maximum 2 decimals).');flow.price=price;flow.step='type';const choice=(label,v)=>productEditorButton(label,'pm:choose:'+flow.token+':'+v);return ctx.reply('DELIVERY SETTINGS',{reply_markup:{inline_keyboard:[[choice('ACCOUNT · STOCK DELIVERY','account')],[choice('MANUAL ACCOUNT DELIVERY','manual')],[choice('INVITATION · EMAIL','invite')],[choice('ACTIVATION · ACCOUNT','activation')],[choice('TOP-UP · UID (CUSTOMER)','uid')]]}});}
    return ctx.reply('Use the buttons to continue, or /products to start again.');
  }
  const kind=flow.mode==="accountUpdate"?(flow.step==="stockId"?"stock":(flow.action==="renew"||flow.action==="newcycle")?"date":null):
    flow.mode==="linkCustomer"&&flow.step==="customerExpiry"?"date":
    flow.mode==="setprice"||flow.step==="customPrice"||flow.mode==="vpnCatalogAdd"&&flow.step==="price"?"amount":
    flow.step==="expiry"?"date":null;
  if(kind){const parsed=extractField(kind,input);if(parsed!==null)input=parsed;else if(/[:：=\n]/.test(input))return ctx.reply("একটি স্পষ্ট "+kind+" পাঠাও। একাধিক বা ভুল তথ্য থাকলে বট অনুমান করবে না।");}
  if(flow.step==="email"&&flow.mode!=="accountUpdate"){const parsed=extractField("email",input);if(parsed!==null)input=parsed;else if(/[:：=\n]/.test(input))return ctx.reply("একটি সঠিক Email / ID পাঠাও।");}
  if(flow.mode==='vpnCatalogAdd'){
    if(ctx.chat?.type!=='private'||String(flow.chatId)!==String(ctx.chat.id))return next();
    if(flow.step==='brand'){
      const existing=vpnCatalog.findBrand(data,input);
      if(existing){flow.brandId=existing.id;flow.step='days';return ctx.reply('Brand পাওয়া গেছে। Package-এর মেয়াদ লিখো (যেমন 30)।');}
      // Keep new brand in draft until its package and price are valid.
      if(!input||input.length>40||/[|·]/.test(input))return ctx.reply('সঠিক Brand Name লিখো (সর্বোচ্চ 40 characters)।');
      flow.brandName=input;flow.step='days';return ctx.reply('Package-এর মেয়াদ লিখো (যেমন 30 বা 90 days)।');
    }
    if(flow.step==='days'){try{flow.days=serviceDelivery.days(input);}catch(e){return ctx.reply(e.message);}flow.step='price';return ctx.reply('এই '+serviceDelivery.label(flow.days)+' Package-এর বিক্রয় মূল্য লিখো (টাকা)।');}
    if(flow.step==='price'){
      const price=Number(input.replace(/[,৳\s]/g,''));if(!Number.isFinite(price)||price<=0||price>1000000)return ctx.reply('সঠিক দাম লিখো।');
      if(flow.submitting)return;flow.submitting=true;
      const previousProducts=data.products,previousBrands=data.vpnBrands;
      let p;
      try{
        const draft={...data,products:[...seedStockCatalog()],vpnBrands:(data.vpnBrands||[]).map(b=>({...b}))};
        const brand=flow.brandId?vpnCatalog.findBrand(draft,flow.brandId):vpnCatalog.findBrand(draft,flow.brandName)||vpnCatalog.addBrand(draft,{name:flow.brandName,color:'auto'});
        if(!brand)throw Error('Brand not found.');
        p=vpnCatalog.addPackage(draft,{brandId:brand.id,label:serviceDelivery.label(flow.days),days:flow.days,price});
        data.products=draft.products;data.vpnBrands=draft.vpnBrands;
        await saveData({strict:true});
      }catch(e){data.products=previousProducts;data.vpnBrands=previousBrands;flow.submitting=false;return ctx.reply('Package not saved: '+e.message);}
      stockFlows.delete(ctx.from.id);
      await ctx.reply('✅ '+p.brand+' · '+p.package+' · ৳'+p.price+' saved. Now add the account.');
      return startStockAddFlow(ctx,p.name,null,{vpnPlanId:String(p.id)});
    }
  }
  if (flow.mode === 'crunchyrollReplace'||flow.mode==='crConnectPin') return handleCrunchyrollText(ctx, stocks.find(s => s.id === flow.stockId), input);


  if(flow.mode==="linkCustomer"){
    if(flow.step==='stockList'||flow.step==='chooseProfile'||flow.step==='linkedProfiles')return next();
    const st=stocks.find(x=>x.id===flow.stockId);if(!st){stockFlows.delete(ctx.from.id);return ctx.reply('Stock পাওয়া যায়নি। Link Customer আবার শুরু করো।');}
    if(flow.step==='profileName'){
      if(!input||input.length>60)return ctx.reply('Profile Name 1–60 characters-এর মধ্যে পাঠাও:');
      if((st.profiles||[]).some(p=>p.active!==false&&p.status!=='Deleted'&&String(p.profile||'').toLowerCase()===input.toLowerCase()))return ctx.reply('এই Profile Name আগে থেকেই আছে। অন্য নাম পাঠাও:');
      flow.profileName=input;flow.step='profilePin';stockFlows.set(ctx.from.id,flow);await showLinkCustomerScreen(ctx,flow,linkCustomerStepHtml(st,flow));return ctx.reply('Profile PIN পাঠাও (PIN না থাকলে NONE লিখো):');
    }
    if(flow.step==='profilePin'){
      const pin=input.toUpperCase()==='NONE'?'':input;if(pin.length>30)return ctx.reply('PIN সর্বোচ্চ 30 characters হতে পারে:');flow.pin=pin;flow.step='customerName';stockFlows.set(ctx.from.id,flow);await showLinkCustomerScreen(ctx,flow,linkCustomerStepHtml(st,flow));return ctx.reply('এখন Customer Name পাঠাও:');
    }
    if(flow.step==='customerName'){
      if(!input||input.length>100)return ctx.reply('Customer Name 1–100 characters-এর মধ্যে পাঠাও:');flow.customerName=input;flow.step='customerExpiry';stockFlows.set(ctx.from.id,flow);await showLinkCustomerScreen(ctx,flow,linkCustomerStepHtml(st,flow));return ctx.reply('📅 Customer Expiry Date পাঠাও (YYYY-MM-DD অথবা DD.MM.YYYY):');
    }
    if(flow.step==='customerExpiry'){
      const expiry=parseCustomerExpiryInput(input,dhakaToday())||parseDateInput(input);if(!expiry)return ctx.reply('❌ সঠিক Expiry Date পাঠাও (YYYY-MM-DD / DD.MM.YYYY):');if(expiry<dhakaToday())return ctx.reply('❌ এই তারিখটি ইতিমধ্যে Expired। ভুল করে পরের বছরের তারিখ হিসেবে ধরা হয়নি। ভবিষ্যতের Customer Expiry Date পাঠাও:');
      try{
        const linked=domain.linkNamedCustomer(st,{mode:flow.action,profileId:flow.profileId,profile:flow.profileName,pin:flow.pin,customerName:flow.customerName,customerExpiry:expiry});await saveData();await syncStockTelegramMessages(st);
        flow.step='completed';flow.lastLinkedProfileId=linked.id;flow.lastLinkedProfileName=linked.profile;flow.lastLinkedCustomerName=linked.customerName;flow.lastLinkedExpiry=linked.customerExpiry;stockFlows.set(ctx.from.id,flow);
        const html=`<h2>✅ PROFILE ADDED & CUSTOMER LINKED</h2><h3>PROFILE PREVIEW</h3><table bordered compact><tr><th>STOCK ID</th><td><code>${esc(st.id)}</code></td></tr><tr><th>PROFILE NAME</th><td><b>${esc(linked.profile)}</b></td></tr><tr><th>PIN</th><td><code>${esc(linked.pin||'Not set')}</code></td></tr><tr><th>CUSTOMER</th><td><b>${esc(linked.customerName)}</b></td></tr><tr><th>EXPIRY DATE</th><td>${esc(fmtDate(linked.customerExpiry))}</td></tr><tr><th>EXTRA DAYS</th><td>${Number(linked.extraDaysRequired||0)} days</td></tr></table><p>No sale or payment was created. You can continue with this same Stock Account.</p><tg-button-row><tg-button type="callback_data" style="success" data="link_customer_addanother">＋ ADD ANOTHER PROFILE</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="link_customer_another_stock">CHOOSE ANOTHER STOCK</tg-button><tg-button type="callback_data" style="primary" data="link_customer_view_profiles">VIEW LINKED PROFILES</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="link" data="stock_account:${esc(st.id)}">BACK TO STOCK</tg-button><tg-button type="callback_data" style="danger" data="link_customer_cancel">FINISH / CANCEL</tg-button></tg-button-row>`;
        return showLinkCustomerScreen(ctx,flow,html);
      }catch(e){return ctx.reply(`❌ Link করা যায়নি: ${e.message}\nসমস্যা ঠিক করে আবার Expiry Date পাঠাও:`);}
    }
    if(flow.step==='completed')return next();
  }

  if (flow.mode === "stockProfile") {
    const stock=stocks.find(x=>x.id===flow.stockId);if(!stock){stockFlows.delete(ctx.from.id);return ctx.reply("Stock account not found.");}
    if(flow.step==="name"){if(!input||input.length>60)return ctx.reply("Enter a Profile Name up to 60 characters:");flow.profile=input;flow.step="pin";return ctx.reply("Send Profile PIN (or type NONE if no PIN):");}
    if(flow.step==="pin"){const pin=input.toUpperCase()==="NONE"?"":input;if(pin.length>30)return ctx.reply("PIN must be 30 characters or less:");stock.profiles||=[];let pr;if(flow.action==="add"){if(stock.profiles.filter(x=>x.active!==false).length>=domain.slotLimit(stock.product))return ctx.reply(`Profile capacity reached (${domain.slotLimit(stock.product)}).`);if(stock.profiles.some(x=>x.active!==false&&String(x.profile).toLowerCase()===flow.profile.toLowerCase()))return ctx.reply("This Profile Name already exists. Send another name:");const n=stock.profiles.length+1;pr={id:`${stock.id}-P${String(n).padStart(2,"0")}`,profile:flow.profile,pin,active:true,status:"Available",telegramMessages:[],createdAt:new Date().toISOString()};stock.profiles.push(pr);}else{pr=stock.profiles.find(x=>x.id===flow.profileId);if(!pr){stockFlows.delete(ctx.from.id);return ctx.reply("Profile not found.");}pr.profile=flow.profile;pr.pin=pin;pr.updatedAt=new Date().toISOString();}await saveData({strict:true});await stockBecameAvailable();await syncStockTelegramMessages(stock);stockFlows.delete(ctx.from.id);if(flow.chatId&&flow.messageId){try{await bot.telegram.callApi("editMessageText",{chat_id:flow.chatId,message_id:flow.messageId,rich_message:{html:stockAccountRichHtml(stock)}});}catch(e){console.error("Could not refresh stock rich message:",e.message);}}return ctx.reply(`✅ Profile ${flow.action==="add"?"added":"updated"}: <b>${esc(pr.profile)}</b>`,{parse_mode:"HTML"});}
  }
  if(flow.mode==='crunchyPurchase'){
    const st=stocks.find(x=>x.id===flow.stockId);if(!st||!(/crunchyroll/i.test(st.product))){stockFlows.delete(ctx.from.id);return ctx.reply('Crunchyroll Stock পাওয়া যায়নি।');}
    const value=input.trim();if(!value||value.length>(flow.field==='label'?32:120))return ctx.reply(flow.field==='label'?'Label 1–32 characters-এর মধ্যে পাঠাও:':'Order ID 1–120 characters-এর মধ্যে পাঠাও:');
    if(Number(st.cycle||1)!==Number(flow.cycle)){stockFlows.delete(ctx.from.id);return ctx.reply('এই Stock-এর Cycle পরিবর্তিত হয়েছে। আবার Stock Details থেকে Edit শুরু করো।');}const row=stockPurchaseCycles.updatePurchaseField(st,flow.field,value);await saveData();await syncStockTelegramMessages(st);stockFlows.delete(ctx.from.id);
    return updateAccountFlowMessage(ctx,flow,`<h2>✅ CRUNCHYROLL PURCHASE DETAIL UPDATED</h2><table bordered compact><tr><th>STOCK</th><td><code>${esc(st.id)}</code></td></tr><tr><th>CYCLE</th><td>${Number(st.cycle||1)}</td></tr><tr><th>EMAIL LABEL</th><td><code>${esc(row.emailLabel||'Not set')}</code></td></tr><tr><th>ORDER ID</th><td><code>${esc(row.orderId||'Not set')}</code></td></tr></table><p>Previous subscription cycles remain unchanged.</p><tg-button-row><tg-button type="callback_data" style="primary" data="stock_account:${esc(st.id)}">BACK TO STOCK</tg-button></tg-button-row>`);
  }

  if (flow.mode === "accountUpdate") {
    if (flow.step === "stockId") { const stock=stocks.find(x=>x.id.toLowerCase()===input.toLowerCase()); if(!stock) return ctx.reply("❌ Stock ID পাওয়া যায়নি। আবার দাও:"); flow.stockId=stock.id; flow.step="value"; const prompts={renew:"নতুন Original Account Expiry Date পাঠাও:",email:"নতুন Account Email / ID পাঠাও:",password:"নতুন Password পাঠাও:",replace:"নতুন Account Email / ID পাঠাও:"}; return ctx.reply(prompts[flow.action]); }
    const stock=stocks.find(x=>x.id===flow.stockId); if(!stock){stockFlows.delete(ctx.from.id);return ctx.reply("Stock পাওয়া যায়নি।");}
    if(flow.action==="renew") { const date=parseDateInput(input); if(!date||date<dhakaToday()) return ctx.reply("❌ নতুন Original Expiry Date আজকের বা ভবিষ্যতের তারিখ হতে হবে:");let result;try{result=domain.extendOriginalExpiry(stock,date,{by:String(ctx.from.id)});domain.syncStockToOrders(data,stock);}catch(e){return ctx.reply(`❌ ${e.message}`);}await saveData();await syncStockTelegramMessages(stock);stockFlows.delete(ctx.from.id);return updateAccountFlowMessage(ctx,flow,`<h2>✅ ORIGINAL ACCOUNT EXPIRY EXTENDED</h2><table bordered compact><tr><th>STOCK</th><td><code>${esc(stock.id)}</code></td></tr><tr><th>PREVIOUS EXPIRY</th><td>${fmtDate(result.previousExpiry)}</td></tr><tr><th>NEW EXPIRY</th><td><b>${fmtDate(result.newExpiry)}</b></td></tr><tr><th>PROFILES</th><td>${result.preservedProfiles} preserved</td></tr><tr><th>HISTORY</th><td>Preserved</td></tr></table><p>Same Stock ID retained. No Profile, Customer Link, Order or History was cleared.</p><tg-button-row><tg-button type="callback_data" style="primary" data="stock_account:${esc(stock.id)}">VIEW UPDATED STOCK</tg-button><tg-button type="callback_data" style="primary" data="stock_menu">STOCK MENU</tg-button></tg-button-row>`); }
    if(flow.action==="newcycle") { const date=parseDateInput(input); if(!date||date<dhakaToday()) return ctx.reply("❌ নতুন Original Expiry Date আজকের বা ভবিষ্যতের তারিখ হতে হবে:");refreshStockLifecycle(stock);if(stock.lifecycleStatus!=='Archived'&&String(stock.originalExpiry||'')>=dhakaToday())return ctx.reply('❌ বর্তমান Stock Cycle এখনো Expired/Archived হয়নি। মেয়াদ বাড়াতে RENEW SUBSCRIPTION ব্যবহার করো।'); const running=(stock.profiles||[]).filter(p=>p.active!==false&&p.status!=="Replaced"&&p.customerId&&String(p.customerExpiry||'')>=dhakaToday()); if(running.length)return ctx.reply(`❌ এই Stock-এ এখনো ${running.length} জন Customer-এর মেয়াদ চলছে। আগে Replacement/Expiry সম্পন্ন করো।`); const id=`STK-${String(data.nextStockId++).padStart(4,"0")}`;stock.lifecycleStatus="Archived";stock.status="Archived";stock.archivedAt=new Date().toISOString();stock.nextCycleStockId=id;const next={id,product:stock.product,email:stock.email,password:stock.password,originalExpiry:date,price:stock.price,status:"Available",lifecycleStatus:"Active",cycle:Number(stock.cycle||1)+1,previousStockId:stock.id,profiles:[],purchaseCycles:[],reminderSent:{},addedAt:new Date().toISOString(),updatedAt:new Date().toISOString(),purchaseCycles:[]};spotifyStock.ensureSlot(next,data,dhakaToday());stocks.push(next);await saveData();stockFlows.delete(ctx.from.id);return updateAccountFlowMessage(ctx,flow,`<h2>✅ NEW STOCK CYCLE CREATED</h2><table bordered compact><tr><th>OLD STOCK</th><td><code>${esc(stock.id)}</code> · ARCHIVED</td></tr><tr><th>NEW STOCK</th><td><code>${esc(id)}</code></td></tr><tr><th>NEW EXPIRY</th><td>${fmtDate(date)}</td></tr></table><p>Previous sales, Profiles and History remain attached to the old Stock ID. The new cycle starts with fresh profiles.</p><tg-button-row><tg-button type="callback_data" style="primary" data="stock_account:${esc(id)}">VIEW NEW STOCK</tg-button><tg-button type="callback_data" style="primary" data="stock_menu">STOCK MENU</tg-button></tg-button-row>`); }
    if(flow.action==="replace" && flow.step==="newPassword") { if(!input) return ctx.reply("❌ Password খালি রাখা যাবে না। নতুন Account Password আবার পাঠাও:"); if(input.length>200)return ctx.reply("❌ Password সর্বোচ্চ 200 characters হতে পারে। আবার পাঠাও:"); stock.email=flow.newEmail; domain.updateAccount(stock,{password:input}); domain.syncStockToOrders(data,stock); await saveData(); await syncStockTelegramMessages(stock); stockFlows.delete(ctx.from.id); return updateAccountFlowMessage(ctx,flow,`<h2>✅ ACCOUNT REPLACED</h2><table bordered compact><tr><th>STOCK</th><td><code>${esc(stock.id)}</code></td></tr><tr><th>EMAIL / ID</th><td><code>${esc(stock.email)}</code></td></tr><tr><th>PASSWORD</th><td>Updated successfully</td></tr></table><p>Customer / Reseller notification can be sent separately from Account Update Notice.</p><tg-button-row><tg-button type="callback_data" style="primary" data="stock_account:${esc(stock.id)}">VIEW STOCK ACCOUNT</tg-button><tg-button type="callback_data" style="primary" data="stock_menu">STOCK MENU</tg-button></tg-button-row>`); }
    if(flow.action==="email" || flow.action==="replace") { if(input.length<3||input.length>200) return ctx.reply("❌ সঠিক Email / ID পাঠাও:"); flow.newEmail=input; if(flow.action==="replace"){flow.step="newPassword";stockFlows.set(ctx.from.id,flow);await updateAccountFlowMessage(ctx,flow,accountUpdateProgressHtml(flow,stock,'NEW ACCOUNT PASSWORD'));return ctx.reply("🔑 নতুন Account Password পাঠাও:");} domain.updateAccount(stock,{email:input}); domain.syncStockToOrders(data,stock); await saveData(); await syncStockTelegramMessages(stock); stockFlows.delete(ctx.from.id); return updateAccountFlowMessage(ctx,flow,`<h2>✅ ACCOUNT EMAIL UPDATED</h2><table bordered compact><tr><th>STOCK</th><td><code>${esc(stock.id)}</code></td></tr><tr><th>EMAIL / ID</th><td><code>${esc(stock.email)}</code></td></tr></table><p>Customer / Reseller notification can be sent separately from Account Update Notice.</p><tg-button-row><tg-button type="callback_data" style="primary" data="stock_account:${esc(stock.id)}">VIEW STOCK ACCOUNT</tg-button><tg-button type="callback_data" style="primary" data="stock_menu">STOCK MENU</tg-button></tg-button-row>`); }
    if(flow.action==="password") { if(!input) return ctx.reply("Password খালি রাখা যাবে না:"); domain.updateAccount(stock,{password:input}); domain.syncStockToOrders(data,stock); await saveData(); await syncStockTelegramMessages(stock); stockFlows.delete(ctx.from.id); return updateAccountFlowMessage(ctx,flow,`<h2>✅ ACCOUNT PASSWORD UPDATED</h2><table bordered compact><tr><th>STOCK</th><td><code>${esc(stock.id)}</code></td></tr><tr><th>PRODUCT</th><td>${esc(stock.product)}</td></tr><tr><th>PASSWORD</th><td>Updated successfully</td></tr></table><p>Customer / Reseller notification can be sent separately from Account Update Notice.</p><tg-button-row><tg-button type="callback_data" style="primary" data="stock_account:${esc(stock.id)}">VIEW STOCK ACCOUNT</tg-button><tg-button type="callback_data" style="primary" data="stock_menu">STOCK MENU</tg-button></tg-button-row>`); }
  }

  if (flow.mode === "setprice") {
    const price = Number(input.replace(/,/g, ""));
    if (!Number.isFinite(price) || price <= 0 || price > 1000000) return ctx.reply("❌ সঠিক দাম লিখো, যেমন 80:");
    stockPrices[flow.product] = price; data.settings.prices = { ...stockPrices }; await saveData(); stockFlows.delete(ctx.from.id);
    const html=`<h2>✅ DEFAULT PRICE UPDATED</h2><table bordered compact><tr><th>PRODUCT</th><td>${esc(flow.product)}</td></tr><tr><th>NEW PRICE</th><td>৳${price}</td></tr></table><p>This price will apply to future Stock Accounts.</p><tg-button-row><tg-button type="callback_data" style="primary" data="stock_menu">STOCK CENTER</tg-button></tg-button-row>`;if(flow.chatId&&flow.messageId)return bot.telegram.callApi('editMessageText',{chat_id:flow.chatId,message_id:flow.messageId,rich_message:{html}});return bot.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html}});
  }
  if(flow.step==="vpnCode"){try{flow.activationCode=direct.credentials("code",{code:input}).code;}catch(e){return ctx.reply(e.message);}flow.email="Activation code";flow.password="";flow.step="expiry";return ctx.reply("Send actual stock expiry date (DD/MM).");}
  if (flow.step === "email") {
    if (input.length < 3 || input.length > 200) return ctx.reply("❌ সঠিক Email দাও:");
    flow.email = input; flow.step = "password"; stockFlows.set(ctx.from.id, flow); await updateStockFlowRich(ctx,flow,stockInputProgressHtml(flow,'PASSWORD'));
    return ctx.reply("🔑 এখন শুধু পাসওয়ার্ড পাঠাও:");
  }
  if (flow.step === "password") {
    if (input.length < 1 || input.length > 200) return ctx.reply("❌ সঠিক পাসওয়ার্ড দাও:");
    flow.password = input; flow.step = "expiry"; stockFlows.set(ctx.from.id, flow); await updateStockFlowRich(ctx,flow,stockInputProgressHtml(flow,'ORIGINAL ACCOUNT EXPIRY'));
    return ctx.reply("📅 Original Account Expiry Date পাঠাও (যেমন 4.11 / 4-11 / 4/11 — বছর লাগবে না):");
  }
  if (flow.step === "expiry") {
    const d=parseDateInput(input); if(!d) return ctx.reply("❌ তারিখটি 4.11 / 4-11 / 4/11 ফরম্যাটে দাও:");
    flow.originalExpiry=d; flow.step="priceChoice"; stockFlows.set(ctx.from.id,flow);
    const price=stockFlowPrice(flow);
    const html=`<h2>💰 PRICE CONFIRMATION</h2><table bordered compact><tr><th>PRODUCT</th><td>${esc(flow.product)}</td></tr><tr><th>ACCOUNT EXPIRY</th><td>${fmtDate(d)}</td></tr><tr><th>SELLING PRICE</th><td>${price>0?`৳${price}`:"Not set"}</td></tr></table><p>আগের দাম ব্যবহার করো অথবা নতুন সাধারণ বিক্রয়মূল্য সেট করো।</p><tg-button-row>${price>0?`<tg-button type="callback_data" style="success" data="stockprice:default">USE DEFAULT · ৳${price}</tg-button>`:""}<tg-button type="callback_data" style="primary" data="stockprice:custom">${price>0?"CHANGE SELLING PRICE":"SET SELLING PRICE"}</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="danger" data="stock_cancel_flow">CANCEL</tg-button></tg-button-row>`;
    return updateStockFlowRich(ctx,flow,html);
  }
  if (flow.step === "customPrice") {
    const price = Number(input.replace(/,/g, ""));
    if (!Number.isFinite(price) || price <= 0 || price > 1000000) return ctx.reply("❌ সঠিক custom price দাও, যেমন 95:");
    return saveStock(ctx, flow, price);
  }
  return next();
});

// -------------------- STANDALONE ACCOUNT / PROFILE REMINDER SYSTEM --------------------
// These reminder-only accounts are deliberately separate from sellable Stock, Orders and Sales.
function reminderLimit(product){const p=String(product||'').toLowerCase();return p.includes('amazon')||p.includes('prime')?6:p.includes('crunchyroll')?5:0;}
function reminderDate(v){const x=parseDateInput(v);return x||null;}
function reminderCalculatedExtraDays(accountExpiry,customerExpiry){const n=domain.extraDays(customerExpiry,accountExpiry);if(n>3650)throw Error('Customer expiry cannot be more than 3650 extra days after account expiry');return n;}
async function sendReminderAccountNotice(account,daysLeft){
 const profiles=(account.profiles||[]).filter(p=>p.active!==false);
 const rows=profiles.map((p,i)=>{const left=p.customerExpiry?Math.round((new Date(`${p.customerExpiry}T12:00:00+06:00`)-new Date(`${dhakaToday()}T12:00:00+06:00`))/86400000):null;const leftLabel=left===null?'—':left<0?'Expired':`${left} Days`;return `<tr><td>${String(i+1).padStart(2,'0')} · ${esc(p.profile||`Profile ${i+1}`)}</td><td>${esc(p.customerName||'Customer')}</td><td>${p.customerExpiry?esc(fmtDate(p.customerExpiry)):'—'}</td><td>${esc(leftLabel)}</td></tr>`;}).join('')||'<tr><td colspan="4">No linked customer profiles.</td></tr>';
 const kind=daysLeft===7?'7 DAYS LEFT':daysLeft===3?'3 DAYS LEFT':daysLeft===1?'1 DAY LEFT':'EXPIRES TODAY';
 const alertTitle=daysLeft<0?"🚨 জরুরি সতর্কতা — অ্যাকাউন্টের মেয়াদ শেষ!":daysLeft===0?"🚨 আজই অ্যাকাউন্টের মেয়াদ শেষ হচ্ছে!":daysLeft===1?"⚠️ উচ্চ সতর্কতা — আর মাত্র ১ দিন বাকি!":`⚠️ সতর্কতা — আর ${daysLeft} দিন বাকি!`;const html=`<h2>🚨 ${esc(alertTitle)}</h2><p><b>দয়া করে দ্রুত ব্যবস্থা নিন। এই অ্যাকাউন্টের মেয়াদ শেষ হলে সংশ্লিষ্ট Profile/Service বন্ধ হয়ে যেতে পারে।</b></p><p><tg-button type="disabled" style="${daysLeft<=1?'danger':'primary'}">${kind}</tg-button></p><table bordered compact><tr><th>PRODUCT</th><td><b>${esc(account.product)}</b></td></tr><tr><th>ACCOUNT ID</th><td><code>${esc(account.id)}</code></td></tr><tr><th>EMAIL / ID</th><td><code>${esc(account.email)}</code></td></tr><tr><th>PASSWORD</th><td><code>${esc(account.password)}</code></td></tr><tr><th>ORIGINAL EXPIRY</th><td><b>${esc(fmtDateShort(account.originalExpiry))}</b></td></tr></table><h3>PROFILE DETAILS</h3><table bordered compact><tr><th>PROFILE</th><th>CUSTOMER</th><th>CUSTOMER EXPIRY</th><th>LEFT DAYS</th></tr>${rows}</table><p><i>Admin reminder · EH Gameshop · Asia/Dhaka</i></p>`;
 for(const adminId of ADMIN_IDS)await adminTopics.telegram('expiry',bot.telegram).callApi('sendRichMessage',{chat_id:Number(adminId),rich_message:{html}});
}
let reminderAccountChecksStartedAt=0;
async function runReminderAccountChecks(){if(reminderAccountChecksStartedAt&&Date.now()-reminderAccountChecksStartedAt<10*60*1000)return;reminderAccountChecksStartedAt=Date.now();try{await runReminderAccountChecksOnce();}finally{reminderAccountChecksStartedAt=0;}}
async function runReminderAccountChecksOnce(){if(!ADMIN_IDS.size)return;const today=dhakaToday();for(const a of data.reminderAccounts||[]){if(!a.originalExpiry)continue;const days=Math.round((new Date(a.originalExpiry+'T12:00:00+06:00')-new Date(today+'T12:00:00+06:00'))/86400000);if(![7,3,1,0].includes(days))continue;const key=`${today}:${days}`;if(a.reminderSent?.[key])continue;try{await sendReminderAccountNotice(a,days);a.reminderSent={...(a.reminderSent||{}),[key]:true};await saveData();}catch(e){console.error('Reminder-only account reminder failed:',a.id,e.message);}}}
function adminAuth(req,res){const u=webUser(req);if(!u){res.status(401).json({ok:false,error:'Telegram authentication required'});return false;}if(!ADMIN_IDS.has(String(u.id))){res.status(403).json({ok:false,error:'Admin only'});return false;}return true;}
function stockProductKey(value){return domain.normalizeProductKey(value);}
function recordOrderEvent(order,action,actor,details={}){return orderSupport.recordOrderEvent(order,action,actor,details);}


bot.start(async ctx => {
  const startedUser=data.customers?.[String(ctx.from.id)];if(startedUser){startedUser.startedAt=startedUser.startedAt||new Date().toISOString();startedUser.lastSeen=new Date().toISOString();await saveData();}
  // Telegram retains Reply Keyboards in the chat until the bot explicitly removes/replaces them.
  await ctx.reply('Refreshing EH Gameshop menu…', Markup.removeKeyboard());
  const orderSearchUrl = process.env.WEB_APP_URL ? process.env.WEB_APP_URL.replace(/\/portal\.html(?:\?.*)?$/,'/order-search.html') : '';
  const resellerActive = resellerAccess.panel(data.resellers?.[String(ctx.from.id)]);
  if (ctx.chat.type === 'private') {
    const role = isAdmin(ctx) ? 'admin' : resellerActive ? 'reseller' : 'customer';
    await setChatCommandMenu(ctx.telegram, ctx.chat.id, role).catch(logCommandMenuError);
  }
  if(resellerActive&&!isAdmin(ctx)){
    await ctx.reply('🤝 EH Gameshop Reseller Menu',Markup.keyboard(resellerStore.homeKeyboardRows()).resize().persistent());
    try{const sent=await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:`<h2>🤝 EH GAMESHOP RESELLER PANEL</h2><p>Welcome, <b>${esc(data.resellers[String(ctx.from.id)].name||'Reseller')}</b></p><p>Choose an action below. Your orders, purchase history and account statement are available here in Telegram.</p><tg-button-row><tg-button type="callback_data" style="success" data="rs:shop">🛒 ORDER NOW</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="rs:orders">📦 MY ORDERS</tg-button><tg-button type="callback_data" data="rs:sales">📊 PURCHASE REPORT</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" data="rs:statement">💳 ACCOUNT STATEMENT</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" data="rs:support">🆘 SUPPORT</tg-button></tg-button-row>`}});bot.__ehResellerHomeMessageRefs?.set(String(ctx.from.id),{chatId:sent.chat?.id||ctx.chat.id,messageId:sent.message_id});return sent;}catch(e){console.error('Reseller start Rich Message failed:',e.message);return ctx.reply('🤝 EH GAMESHOP RESELLER PANEL',{...Markup.inlineKeyboard([[Markup.button.callback('🛒 ORDER NOW','rs:shop')],[Markup.button.callback('📦 MY ORDERS','rs:orders'),Markup.button.callback('📊 PURCHASE REPORT','rs:sales')],[Markup.button.callback('💳 ACCOUNT STATEMENT','rs:statement')]])});}
  }
  const rows = isAdmin(ctx)
    ? [[{text:'🌐 OPEN EH GAMESHOP',style:'primary'},{text:'⌕ ORDER SEARCH',style:'primary'}],[{text:'📦 STOCK CENTER',style:'primary'},{text:'🤝 RESELLER MANAGEMENT',style:'success'}],[{text:'📊 PURCHASE & DUE',style:'success'},{text:'💳 DUE REQUESTS',style:'primary'}],[{text:'📦 MANUAL DELIVERY',style:'primary'},{text:'⎚ YOUTUBE REQUESTS',style:'primary'}],[{text:'📋 PRODUCT REQUESTS',style:'primary'}],[{text:'🎮 TOP-UP PACKAGES',style:'primary'},{text:'🛠 SUPPORT INBOX',style:'primary'}]]
    : resellerActive ? resellerStore.homeKeyboardRows() : resellerAccess.customerRows();
  await ctx.reply('<b>EH Gameshop</b>\nশতভাগ বিশ্বস্ততার প্রতিশ্রুতি\n\nWelcome. Choose an option below.', {parse_mode:'HTML', ...Markup.keyboard(rows).resize().persistent()});
  if(isAdmin(ctx) && process.env.WEB_APP_URL) await ctx.reply('Open the Admin Dashboard:',Markup.inlineKeyboard([[Markup.button.webApp('Open EH Gameshop Dashboard',process.env.WEB_APP_URL)]]));
});
bot.hears('📦 STOCK CENTER',async ctx=>{if(!await requireAdmin(ctx))return;return ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:stockMenuRichHtml()}}).catch(()=>ctx.reply('📦 STOCK CENTER',stockMenu()));});
bot.hears('👤 ACCOUNT & PROFILES',async ctx=>{if(!await requireAdmin(ctx))return;if(!process.env.WEB_APP_URL)return ctx.reply('Set WEB_APP_URL in Replit Secrets to open the dashboard.');return ctx.reply('👤 Account & Profile Reminder Dashboard',Markup.inlineKeyboard([[Markup.button.webApp('Open Account Dashboard',process.env.WEB_APP_URL)]]));});
bot.hears('🌐 OPEN EH GAMESHOP',async ctx=>{if(!isAdmin(ctx)&&resellerAccess.enabled(data.resellers?.[String(ctx.from.id)]))return ctx.reply('Reseller Mini App access is temporarily disabled. Use /reseller to open your Telegram Reseller Menu.');if(!process.env.WEB_APP_URL)return ctx.reply('Storefront is not configured yet.');return ctx.reply('🌐 EH Gameshop',Markup.inlineKeyboard([[Markup.button.webApp('Open EH Gameshop',process.env.WEB_APP_URL)]]));});
bot.hears('📋 ORDERS / REPORTS',async ctx=>{if(!await requireAdmin(ctx))return;return ctx.reply('📊 Admin reports and orders are available in the EH Gameshop Dashboard.',process.env.WEB_APP_URL?Markup.inlineKeyboard([[Markup.button.webApp('Open Admin Dashboard',process.env.WEB_APP_URL)]]):{});});
bot.hears('🤝 RESELLER MANAGEMENT',async ctx=>{if(!await requireAdmin(ctx))return;return ctx.reply('🤝 <b>RESELLER MANAGEMENT</b>\nChoose a management action:',{parse_mode:'HTML',...Markup.inlineKeyboard([[Markup.button.callback('➕ Add from Started Users','rs:addusers')],[Markup.button.callback('🆔 Add by Telegram UID','rs:adduid')],[Markup.button.callback('ADD WHATSAPP USER','rs:waadd')],[Markup.button.callback('📋 Reseller List / Status','rs:list')],[Markup.button.callback('🏷️ Assign Rate Tier','rs:assign')],[Markup.button.callback('💰 Special Product Rate','rs:special')],[Markup.button.callback('📊 Reseller Purchase & Due','rf:list:0')]])});});
async function showAdminDueRequests(ctx,page=0){
 if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const rows=(data.dueClearanceRequests||[]).filter(r=>r.status==='Pending'&&!r.isTest&&!duePayment.awaitingAuto(r)).slice().sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
 const size=6;page=Math.max(0,Math.min(page,Math.max(0,Math.ceil(rows.length/size)-1)));
 const kb=rows.slice(page*size,(page+1)*size).map(r=>[{text:String(r.resellerName||r.resellerId).slice(0,32)+' · ৳'+Number(r.amount||0).toFixed(2),callback_data:'adm:due:'+r.id}]);
 const nav=[];if(page>0)nav.push({text:'‹ Previous',callback_data:'adm:duelist:'+(page-1)});if((page+1)*size<rows.length)nav.push({text:'Next ›',callback_data:'adm:duelist:'+(page+1)});if(nav.length)kb.push(nav);
 return ctx.reply('💳 <b>DUE REQUESTS</b>\nPending: <b>'+rows.length+'</b>\n'+(rows.length?'Select a request to review payment. Verify the actual transfer before confirming.\nPage '+(page+1)+' / '+Math.max(1,Math.ceil(rows.length/size)):'No pending requests.'),{parse_mode:'HTML',...(kb.length?{reply_markup:{inline_keyboard:kb}}:{})});
}
bot.hears('💳 DUE REQUESTS',ctx=>showAdminDueRequests(ctx));
bot.action(/^adm:duelist:(\d+)$/,async ctx=>{await ctx.answerCbQuery();return showAdminDueRequests(ctx,Number(ctx.match[1]));});
bot.action(/^adm:due:(DCR-\d+)$/,async ctx=>{
 await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const r=(data.dueClearanceRequests||[]).find(v=>v.id===ctx.match[1]&&!v.isTest);if(!r)return ctx.reply('Request not found.');if(duePayment.awaitingAuto(r))return ctx.reply('Automatic verification is in progress.');
 return ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:dueReviewHtml(r)}}).catch(()=>ctx.reply('💳 <b>DUE REQUEST</b>\n'+esc(r.resellerName||r.resellerId)+'\nAmount: ৳'+Number(r.amount||0).toFixed(2)+'\nMethod: '+esc(r.paymentMethod)+'\nTransaction: <code>'+esc(r.transactionId)+'</code>\nStatus: '+esc(r.status),{parse_mode:'HTML',...(r.status==='Pending'?{reply_markup:{inline_keyboard:[[{text:'CONFIRM PAYMENT',callback_data:'duepay:confirm:'+r.id},{text:'REJECT',callback_data:'duepay:reject:'+r.id}]]}}:{})}));
});
bot.hears('🤝 Reseller Panel',ctx=>{if(!resellerAccess.enabled(data.resellers?.[String(ctx.from.id)]))return ctx.reply('Reseller access is not active.');return ctx.reply('🤝 Open your Telegram Reseller Menu:',Markup.inlineKeyboard([[Markup.button.callback('OPEN RESELLER MENU','rs:menu')]]));});
bot.hears('📦 MY ORDERS',ctx=>{if(!isAdmin(ctx)&&resellerAccess.enabled(data.resellers?.[String(ctx.from.id)]))return ctx.reply('📦 Reseller Order History',Markup.inlineKeyboard([[Markup.button.callback('VIEW MY ORDERS','rs:orders')],[Markup.button.callback('BACK TO RESELLER MENU','rs:menu')]]));return ctx.reply('Use the EH Gameshop Mini App to view your orders.',process.env.WEB_APP_URL?Markup.inlineKeyboard([[Markup.button.webApp('Open EH Gameshop',process.env.WEB_APP_URL)]]):{});});
bot.hears(['⌕ ORDER SEARCH','🔎 ORDER SEARCH'],ctx=>{if(!isAdmin(ctx)&&resellerAccess.enabled(data.resellers?.[String(ctx.from.id)]))return ctx.reply('Use My Orders in the Telegram Reseller Menu to review your orders.',Markup.inlineKeyboard([[Markup.button.callback('MY ORDERS','rs:orders')]]));const url=process.env.WEB_APP_URL?.replace(/\/portal\.html(?:\?.*)?$/,'/order-search.html');if(!url)return ctx.reply('Order Search is not configured.');return ctx.reply('⌕ <b>ORDER SEARCH</b>\nSearch only the orders you are authorized to view.',{parse_mode:'HTML',...Markup.inlineKeyboard([[Markup.button.webApp('Open Order Search',url)]])});});
bot.hears('🛠 SUPPORT INBOX',async ctx=>{if(!await requireAdmin(ctx))return;const base=process.env.WEB_APP_URL;if(!base)return ctx.reply('Open the Admin Dashboard to manage Support Tickets.');const url=base+(base.includes('?')?'&':'?')+'open=support';return ctx.reply('🛠 <b>SUPPORT INBOX</b>\nReview and manage customer support requests.',{parse_mode:'HTML',...Markup.inlineKeyboard([[Markup.button.webApp('Open Support Inbox',url)]])});});
bot.hears('🆘 SUPPORT',ctx=>ctx.reply('For support, contact EH Gameshop Admin.'));

bot.command("portal",ctx=>{if(!isAdmin(ctx)&&resellerAccess.enabled(data.resellers?.[String(ctx.from.id)]))return ctx.reply('Reseller Mini App access is temporarily disabled. Use /reseller for all reseller actions.');if(!process.env.WEB_APP_URL)return ctx.reply("Replit Secrets-এ WEB_APP_URL সেট করতে হবে।");return ctx.reply("🌐 EH Gameshop",Markup.inlineKeyboard([[Markup.button.webApp("Open EH Gameshop",process.env.WEB_APP_URL)]]));});

// -------------------- MINI APP STOCK SEARCH API (ADMIN AUTHENTICATED) --------------------
function verifyWebAppInitData(initData) {
  if (!TOKEN || !initData) return null;
  const params=new URLSearchParams(initData); const hash=params.get("hash"); if(!hash) return null; params.delete("hash");
  const authDate=Number(params.get("auth_date")||0); if(!authDate || Math.abs(Date.now()/1000-authDate)>86400) return null;
  const dataCheck=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join("\n");
  const secret=crypto.createHmac("sha256","WebAppData").update(TOKEN).digest();
  const calculated=crypto.createHmac("sha256",secret).update(dataCheck).digest("hex");
  const a=Buffer.from(calculated,"hex"), b=Buffer.from(hash,"hex"); if(a.length!==b.length||!crypto.timingSafeEqual(a,b)) return null;
  try { const user=JSON.parse(params.get("user")||"{}"); return user && user.id ? user : null; } catch { return null; }
}
const app=express();
const whatsappYoutubeEngine=require("./lib/shared-youtube-invite-engine").createSharedYoutubeInvite({data,saveData,getCatalog:()=>resellerProductCatalog(),quote:(id,p)=>tierPrice(data.resellers[id],p.name,Number(p.price||stockPrices[p.name]||0)),classifyOrder:o=>youtubeFamilyInvites.classifyOrder(o),startOrderProgress:o=>youtubeFamilyInvites.startOrderProgress(o),refreshNotice:o=>youtubeFamilyInvites.refreshNotice(o),notifyAdmin:notifyYoutubeResellerAdmins});
const whatsappYoutube=require("./lib/whatsapp-youtube-invite-handler").createHandler({engine:whatsappYoutubeEngine,identity:whatsappLinkPilot.youtubeIdentity,data,saveData});
const whatsappPayment=require("./lib/whatsapp-due-payment").createPayment({data,identity:whatsappLinkPilot.youtubeIdentity,submit:submitSharedDuePayment,dueFor:id=>domain.dueForReseller(data,id),saveData});
require("./lib/whatsapp-webhook").mount(app,express,{linkPilot:whatsappLinkPilot,youtube:whatsappYoutube,payment:whatsappPayment,notifyRegistration:async({id,name})=>{
 for(const adminId of ADMIN_IDS)try{await bot.telegram.sendMessage(Number(adminId),'NEW WHATSAPP RESELLER\n'+name+'\nID: '+id+'\nPending approval · Credit OFF',{reply_markup:{inline_keyboard:[[{text:'OPEN RESELLER',callback_data:'rs:detail:'+id}]]}});}catch(e){console.warn('WHATSAPP_REGISTRATION_NOTICE_FAILED',e.message);}
}});
app.use(express.json({limit:"5mb"}));
// Authenticated API and HTML must not reuse an old role, catalogue, or checkout screen.
app.use((req,res,next)=>{
 if(req.path.startsWith('/api/')||req.path==='/'||/\.html$/i.test(req.path)){
  res.set('Cache-Control','no-store, private, max-age=0');
  res.set('Pragma','no-cache');
  delete req.headers['if-none-match'];delete req.headers['if-modified-since'];
 }
 return next();
});
app.use("/api/reseller",(req,res,next)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});if(!ADMIN_IDS.has(String(u.id))&&!resellerAccess.enabled(data.resellers?.[String(u.id)]))return res.status(403).json({ok:false,error:"Reseller access disabled"});return next();}); app.use(express.static(path.join(__dirname,"Public"))); app.use("/assets",express.static(path.join(__dirname,"assets")));
async function commitConnectedCrunchyroll(draft,primary,pin,customPrice){
  if(stocks.some(s=>crunchyrollStock.isCrunchyrollStock(s)&&String(s.email).trim().toLowerCase()===String(draft.email).trim().toLowerCase())||stocks.some(s=>s.id===draft.id))throw Error("Account or stock ID already exists.");
  if(String(draft.originalExpiry)<dhakaToday()||!stockSellingPrice.positive(draft.price)||!primary?.primary||!/^\/profiles\/manage\/[\w-]{1,128}$/.test(primary.route))throw Error("Invalid or expired verified account.");
  const now=new Date().toISOString(),previousProducts=data.products,previousPrice=stockPrices.Crunchyroll,previousSettings=data.settings.prices;
  const matching=(data.products||[]).filter(p=>p.active!==false&&!serviceDelivery.manual(p)&&domain.normalizeProductKey(p.name)==="crunchyroll");
  if(customPrice&&matching.length>1)throw Error("Multiple Crunchyroll packages found. Use Manual Add or resolve the exact package price first.");
  const selected=matching.length===1?matching[0]:null;
  const stock={id:draft.id,product:draft.product,email:draft.email,password:draft.password,originalExpiry:draft.originalExpiry,price:draft.price,status:"Available",lifecycleStatus:"Active",cycle:1,profiles:[{id:draft.id+"-P-"+crypto.randomUUID().replace(/-/g,"").slice(0,12),profile:primary.name,pin,primary:true,active:true,status:"Available",crProfileRoute:primary.route,crIdentityEmail:String(draft.email).trim().toLowerCase(),createdAt:now,telegramMessages:[]}],purchaseCycles:[],reminderSent:{},addedAt:now,updatedAt:now};
  if(selected&&Number(selected.durationDays)>0){stock.catalogProductId=String(selected.id||selected.name);stock.packageName=serviceDelivery.display(selected);stock.durationDays=Number(selected.durationDays);}
  if(customPrice){if(selected)data.products=stockSellingPrice.updatePlan(data.products,selected,draft.price);else stockPrices.Crunchyroll=draft.price;}
  stocks.push(stock);data.settings.prices={...stockPrices};
  try{await saveData({strict:true});}
  catch(e){stocks.splice(stocks.indexOf(stock),1);data.products=previousProducts;if(previousPrice===undefined)delete stockPrices.Crunchyroll;else stockPrices.Crunchyroll=previousPrice;data.settings.prices=previousSettings;throw e;}
  return stock;
}
const handleCrunchyrollText = crunchyrollStock.mount({
  bot, app, data, stocks, flow: stockFlows, requireAdmin, adminIds: ADMIN_IDS,
  save: () => saveData({ strict: true }), syncStock: syncStockTelegramMessages, stockBecameAvailable, commitConnection:commitConnectedCrunchyroll
});
const youtubeFamilyInvites = require('./lib/youtube-family-invites').mount({
  retireSandboxTests:true,
  app, bot, data, requireAdmin, save: () => saveData({ strict: true }),
  updateParent: updateYoutubeParentStatus, notifyOwner: notifyYoutubeRequestOwner,
  notifyWhatsapp: (order,job,event)=>require('./lib/whatsapp-youtube-notify').notify({order,job,event,identity:whatsappLinkPilot.youtubeIdentity}),
  notifyWhatsappProgress: (order,job,phase)=>require('./lib/whatsapp-youtube-notify').notifyProgress({order,job,phase,identity:whatsappLinkPilot.youtubeIdentity}),
  onCustomerResult:async(order,job,richDelivered)=>{
    if(job.source==='replacement'){await syncOrderTelegramMessages(order);return;}
    if(job.state==='sent'){
      const item=order.items[0];
      if(richDelivered.includes(String(order.customerId))){item.customerNotifiedAt=new Date().toISOString();await saveData({strict:true});}
      else await completeService(order,'youtube-family-runner');
    }
    await syncOrderTelegramMessages(order);
  }
});
require('./lib/sms-bridge-telegram').mount(bot,{data,isAdmin,save:saveData});
const autoVerifyAdmin=require('./lib/sms-autoverify-admin');
autoVerifyAdmin.mount({
 app,bot,adminIds:ADMIN_IDS,
 getSessions:()=>mongoClient.db(process.env.MONGODB_DB||'eh_gameshop_fresh').collection('sms_autoverify_admin_sessions'),
 getSnapshot:async view=>{
  const projection=autoVerifyAdmin.snapshotProjection(view);
  const row=await mongoCollection.findOne({_id:'main'},{projection,readConcern:{level:'majority'}});
  if(!row)throw Error('Payment state unavailable');
  return row.payload||{};
 },
 getArchive:()=>smsHistory,
 getSender:()=>process.env.BKASH_SMS_SENDER||''
});
function webhookTokenMatches(req){
 const expected=String(process.env.SMS_WEBHOOK_SECRET||'');if(!expected)return false;
 const supplied=String(req.get('authorization')||'').replace(/^Bearer\s+/i,'').trim();
 const a=Buffer.from(supplied),b=Buffer.from(expected);return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
function smsManualReviewHtml(event){return `<h2>📩 SMS ACTIVITY · MANUAL REVIEW</h2><table bordered compact><tr><th>EVENT</th><td><code>${esc(event.id)}</code></td></tr><tr><th>SOURCE</th><td>${esc(event.from||'Unknown')}</td></tr><tr><th>TRANSACTION ID</th><td><code>${esc(event.transactionId||'Not detected')}</code></td></tr><tr><th>AMOUNT</th><td>${event.amountMinor===null?'Not detected':`৳${(event.amountMinor/100).toFixed(2)}`}</td></tr><tr><th>REASON</th><td>${esc(event.reason||'Needs Admin review')}</td></tr><tr><th>STATUS</th><td><b>${esc(event.status)}</b></td></tr></table>`;}
async function notifySmsManualReview(event){
 event.telegramMessages||=[];
 for(const adminId of ADMIN_IDS)try{const sent=await adminTopics.telegram('payments',bot.telegram).callApi('sendRichMessage',{chat_id:Number(adminId),rich_message:{html:smsManualReviewHtml(event)}});domain.trackTelegramMessage(event,{chatId:sent.chat.id,messageId:sent.message_id,kind:'sms_manual_review'});}catch(e){console.error('SMS Activity Admin Review notification failed:',e.message);}
 await saveData();
}
async function syncSmsManualReview(event){return syncTrackedMessages({targets:[event],telegram:bot.telegram,save:saveData,render:async()=>({rich:true,rich_message:{html:smsManualReviewHtml(event)}}),sendFallback:async(ref,rendered)=>bot.telegram.callApi('sendRichMessage',{chat_id:Number(ref.chatId),rich_message:rendered.rich_message})});}
function verifyOrderFromSms(order,event){
 smsActivity.assertUnusedPayment(data,order,'customer_order',event.id);
 if(order.paymentStatus!=='Pending Verification'||!smsActivity.receiptMatchesTarget(order,event,'customer_order',{sender:process.env.BKASH_SMS_SENDER||''}))throw Error('Order no longer matches this SMS payment');
 order.paymentMethod=smsActivity.parsePaymentSms({from:event.from,text:event.text},{sender:process.env.BKASH_SMS_SENDER||''}).paymentMethod;order.paymentStatus='Verified';order.paymentVerifiedAt=new Date().toISOString();order.paymentVerifiedBy='SMS Activity';order.paymentVerificationSource='SMS Activity';order.paymentVerificationEventId=event.id;customerPaymentNotice.mark(order);
 if(serviceDelivery.paid(order)){}else if(order.orderType==='Subscription')order.status='Awaiting Stock';else if(['Pending Payment Verification','Pending Purchase','Rejected'].includes(order.status))order.status='Accepted';
 recordOrderEvent(order,'PAYMENT_AUTO_VERIFIED','SMS Activity',{transactionId:event.transactionId,eventId:event.id});
}
function verifyDueFromSms(request,event){return duePayment.verify(data,request,event,{sender:process.env.BKASH_SMS_SENDER||''});}
let latestSandboxSmsReport=null;
app.post('/webhook/sms-activity/test',(req,res)=>{
 if(!process.env.SMS_WEBHOOK_SECRET)return res.status(503).json({ok:false,error:'SMS webhook secret is not configured'});
 if(!webhookTokenMatches(req))return res.status(401).json({ok:false,error:'Unauthorized'});
 try{
  const report=smsActivity.inspectSandboxRequest(req.body,{sender:process.env.BKASH_SMS_SENDER||''});
  latestSandboxSmsReport={...report,at:new Date().toISOString()};
  console.info('Sandbox SMS test:',report.action);
  return res.status(report.ok?200:202).json({...latestSandboxSmsReport,simulation:true,livePaymentChanged:false,bridgeProtocol:"eh-inbox-v1"});
 }catch(e){return res.status(400).json({ok:false,error:e.message});}
});
async function acknowledgeManualReview(event,res){
 try{await saveData({strict:true});}catch{return res.status(503).json({ok:false,stored:false,error:'Payment persistence unavailable; retry'});}
 // A retry is not required after durable storage, even if Telegram is unavailable.
 res.status(202).json({ok:true,stored:true,action:'manual_review',outcome:'review',eventId:event.id,reason:event.reason});
 try{await notifySmsManualReview(event);}catch{console.warn('SMS manual review notification failed',event.id);}
 return res;
}
function reconcileDeferredCustomerPayment(order){
 const event=smsActivity.findDeferredCustomerReceipt(data,order,{sender:process.env.BKASH_SMS_SENDER||''});
 if(!event)return null;
 verifyOrderFromSms(order,event);
 event.status='Auto Verified';event.waitingForSubmission=false;event.reason='Matched after customer submitted Transaction ID';event.linkedType='customer_order';event.linkedId=order.id;
 return event;
}
async function submitSharedDuePayment(input){
 const result=await duePayment.submit(data,input,{save:saveData,sender:process.env.BKASH_SMS_SENDER||''});
 console.info('RESELLER_DUE_SUBMITTED',JSON.stringify({source:result.item.source,status:result.item.status,autoVerified:!!result.event,request:result.item.id}));
 try{
  if(result.item.status==='Confirmed'&&(result.item.telegramMessages||[]).length)await syncDueClearanceMessages(result.item);else await sendDueClearanceMessages(result.item);
  if(result.event)await syncSmsManualReview(result.event);
 }catch(e){console.warn('Due payment notification failed',result.item.id,e.message);}
 return {...result,due:domain.dueForReseller(data,result.item.resellerId)};
}
app.post('/webhook/sms-activity/heartbeat',async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(!webhookTokenMatches(req))return res.status(401).json({ok:false,stored:false});
 const beat=recovery.heartbeat(req.body);
 if(!beat)return res.status(400).json({ok:false,stored:false});
 try{return res.json(await recovery.recordHeartbeat(data,saveData,beat,req.body));}
 catch{return res.status(503).json({ok:false,stored:false});}
});

function startSmsMaintenance(){
 const started=Date.now();
 let busy=false;
 async function tick(){
  if(busy)return;
  busy=true;
  try{
   if(process.env.SMS_BRIDGE_MONITOR==='true'||data.smsBridge){
    const health=data.smsBridge ||= {lastSeen:started,state:'ok',pending:0};
    const before=health.alert;
    await recovery.monitor(health,async message=>{
     if(!ADMIN_IDS.size)throw Error('Missing SMS alert recipient');
     await Promise.all([...ADMIN_IDS].map(id=>adminTopics.telegram('payments',bot.telegram).sendMessage(Number(id),message)));
    });
    if(before!==health.alert)await saveData({strict:true});
   }
  }catch{console.error('SMS bridge alert unavailable; will retry');}
  try{await recovery.archive(data,smsHistory,saveData);}
  catch{console.error('SMS archive unavailable; will retry');}
  finally{busy=false;}
 }
 void tick();
 setInterval(tick,5*60000).unref();
}
app.post('/webhook/sms-activity',express.text({type:'text/plain',limit:'8kb'}),(req,res)=>receivePaymentSms(req,res));
// A pre-bridge server must never process a historical receipt as a fresh legacy SMS.
app.post('/webhook/sms-activity/receipt',(req,res)=>receivePaymentSms(req,res,true));
async function receivePaymentSms(req,res,bridgeOnly=false){
 if(!process.env.SMS_WEBHOOK_SECRET)return res.status(503).json({ok:false,error:'SMS webhook secret is not configured'});
 if(!webhookTokenMatches(req))return res.status(401).json({ok:false,error:'Unauthorized'});
 if(bridgeOnly && typeof req.body?.receiptId!=='string'){
  return res.status(400).json({ok:false,stored:false,error:'Receipt identity required'});
 }
 let payload;try{payload=smsActivity.decodeSmsPayload(req.body||{});}catch(e){return res.status(400).json({ok:false,stored:false,error:e.message});}if(typeof payload.text!=='string'||typeof payload.from!=='string')return res.status(400).json({ok:false,stored:false,error:'Expected JSON fields: from and text, or plain SMS envelope'});
 if(payload.testMode===true||payload.text.trimStart().startsWith('[SANDBOX]'))return res.status(400).json({ok:false,error:'Sandbox payload cannot enter live payment processing'});
 const classified=smsActivity.classifySms(data,payload,{sender:process.env.BKASH_SMS_SENDER||''});
 if('receiptId' in payload){
  if(!recovery.validReceipt(payload,classified.parsed))return res.status(400).json({ok:false,stored:false});
  payload=recovery.original(payload);
  res.set('X-Receipt-Id',payload.receiptId);
 }
 if(!classified.parsed.received || classified.parsed.outgoing || classified.parsed.sensitive){
  return res.status(202).json({ok:true,stored:false,action:'ignored_source'});
 }
 const result=recovery.checkRecovery(data,payload,classified);
 if(result.action==='duplicate_payload'){try{await saveData({strict:true});}catch{return res.status(503).json({ok:false,error:'Payment persistence unavailable; retry'});}const outcome=payload.receiptId?recovery.receiptOutcomes(data,[payload.receiptId])[payload.receiptId]:undefined;return res.status(200).json({ok:true,stored:true,action:'duplicate_payload',outcome:outcome||'stored'});}
 if(result.action==='ignored_source')return res.status(202).json({ok:true,stored:false,action:'ignored_source'});
 const parsed=result.parsed;const event={id:`SMS-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,fingerprint:result.fingerprint,paymentMethod:parsed.paymentMethod,from:parsed.source,text:String(parsed.text||'').slice(0,2000),sentStamp:parsed.sentStamp,receivedStamp:parsed.receivedStamp,sim:parsed.sim,transactionId:parsed.transactionId,amountMinor:parsed.amountMinor,payerPhone:parsed.payerPhone,status:'Manual Review',reason:result.reason||null,receivedAt:new Date().toISOString(),targetType:result.targetType||null,targetId:result.targetId||null,telegramMessages:[]};
 event.waitingForSubmission=result.action==='manual_review'&&result.reason==='No pending customer order or reseller due request matched this Transaction ID';
 if(payload.receiptId)Object.assign(event,recovery.original(payload));
 data.smsActivityEvents||=[];data.smsActivityEvents.push(event);
 if(result.action==='duplicate_transaction'){event.status='Duplicate';event.reason=result.reason||'Transaction ID already processed';try{await saveData({strict:true});}catch{return res.status(503).json({ok:false,stored:false,error:'Payment persistence unavailable; retry'});}return res.status(200).json({ok:true,stored:true,action:'duplicate_transaction',outcome:'duplicate',eventId:event.id});}
 if(result.action==='auto_verify'){
  let order=null,request=null;
  try{
   if(result.targetType==='customer_order'){order=(data.orders||[]).find(x=>x.id===result.targetId);if(!order)throw Error('Matched customer order no longer exists');verifyOrderFromSms(order,event);event.linkedType='customer_order';event.linkedId=order.id;}
   else if(result.targetType==='reseller_due'){request=(data.dueClearanceRequests||[]).find(x=>x.id===result.targetId);if(!request)throw Error('Matched reseller due request no longer exists');verifyDueFromSms(request,event);event.linkedType='reseller_due';event.linkedId=request.id;}
   else throw Error('Unsupported payment target');
   event.status='Auto Verified';
  }catch(e){event.status='Manual Review';event.reason=e.message;return acknowledgeManualReview(event,res);}
  // Persist the financial decision before any notifications. Notification failure never reverses it.
  try{await saveData({strict:true});}catch(e){console.error('SMS payment persistence failed',event.id);return res.status(503).json({ok:false,error:'Payment persistence failed; retry the same request',eventId:event.id});}
  res.status(200).json({ok:true,stored:true,action:'auto_verified',outcome:'verified',eventId:event.id,linkedType:event.linkedType,linkedId:event.linkedId});
  try{
   if(order){await ensureOrderStatusMessage(order,order.customerId||order.resellerId);await notifyAdminPaymentReview(order);await syncOrderTelegramMessages(order);kickCustomerDelivery(order);}
   if(request){await sendDueClearanceMessages(request);await syncDueClearanceMessages(request);}
   await saveData();
  }catch(e){console.error('SMS payment notification failed',event.id);}
  return res;
 }
 return acknowledgeManualReview(event,res);
}
app.get('/api/admin/sms-activity/events',(req,res)=>{if(!adminAuth(req,res))return;const items=(data.smsActivityEvents||[]).slice().reverse().map(x=>({...x}));res.json({ok:true,items});});
app.post('/api/admin/sms-activity/events/:id/resolve',async(req,res)=>{if(!adminAuth(req,res))return;const event=(data.smsActivityEvents||[]).find(x=>x.id===req.params.id);if(!event)return res.status(404).json({ok:false,error:'SMS Activity event not found'});if(event.status!=='Manual Review')return res.status(409).json({ok:false,error:`Event is already ${event.status}`});try{const targetType=String(req.body?.targetType||''),targetId=String(req.body?.targetId||'');if(!event.transactionId||event.amountMinor===null)throw Error('This SMS does not contain a reliably parsed Transaction ID and amount');if(targetType==='customer_order'){const order=(data.orders||[]).find(x=>x.id===targetId);if(!order)throw Error('Customer order not found');verifyOrderFromSms(order,event);event.linkedType=targetType;event.linkedId=order.id;}
 else if(targetType==='reseller_due'){const request=(data.dueClearanceRequests||[]).find(x=>x.id===targetId);if(!request)throw Error('Reseller due request not found');verifyDueFromSms(request,event);event.linkedType=targetType;event.linkedId=request.id;}
 else throw Error('targetType must be customer_order or reseller_due');event.status='Manually Verified';event.reviewedBy=String(webUser(req).id);event.reviewedAt=new Date().toISOString();event.adminNote=String(req.body?.note||'Manually verified by Admin').slice(0,500);await saveData({strict:true});if(event.linkedType==='customer_order'){const order=(data.orders||[]).find(x=>x.id===event.linkedId);await ensureOrderStatusMessage(order,order.customerId||order.resellerId);await notifyAdminPaymentReview(order);await syncOrderTelegramMessages(order);kickCustomerDelivery(order);}else{const request=(data.dueClearanceRequests||[]).find(x=>x.id===event.linkedId);if(!(request.telegramMessages||[]).length)await sendDueClearanceMessages(request);await syncDueClearanceMessages(request);}await syncSmsManualReview(event);return res.json({ok:true,event});}catch(e){return res.status(409).json({ok:false,error:e.message});}});


// -------------------- MINI APP CATALOGUE, BRANDING & MAINTENANCE --------------------
const PORTAL_DEFAULTS = Object.freeze({brandName:"EH Gameshop",tagline:"Premium Digital Subscriptions · Trusted Service",accent:"#087f6e",font:"Inter",buttonStyle:"rounded",layout:"comfortable",logo:"/eh-logo.png"});
function portalSettings(){return {...PORTAL_DEFAULTS,...(data.settings?.portal||{})};}
function portalCatalog(){
  const configured=(data.products||[]).filter(p=>p.active!==false);
  if((data.products||[]).length){
    const rows=configured.filter(p=>!topup.isTopup(p.name)).map(p=>({id:String(p.id||p.name),name:p.name,category:p.category||"Other",package:catalogStock.shopKey(p)<0?serviceDelivery.display(p):(p.package||p.duration||"Standard"),durationDays:Number(p.durationDays||0),price:Number(p.price||0),description:p.description||"",logo:p.logo||"",fulfillmentType:p.fulfillmentType||'account',manualOnly:p.manualOnly===true,storePlacement:p.storePlacement||'other',...(p.brandId?{brandId:p.brandId}:{}),active:true}));
    // The specialized package manager owns availability. Legacy stock-style product rows do not hide active UID packages.
    const ff=topup.storefrontProduct(data);if(ff)rows.push(ff);
    return require("./lib/spotify-reseller-catalog").catalogue(rows,data.products,stockPrices,stocks,dhakaToday()).map(serviceDelivery.customerProduct);
  }
  const defaults=[
    ["YouTube Premium","Entertainment","1 Month",30,"YouTube","/assets/youtube-premium.png","Premium ad-free video experience"],
    ["Netflix","Entertainment","1 Month",30,"Netflix","/assets/netflix.svg","Movies and series subscription"],
    ["Amazon Prime","Entertainment","1 Month",30,"Prime","/assets/prime-video.png","Prime Video membership"],
    ["Crunchyroll","Entertainment","1 Month",30,"Crunchyroll","/assets/crunchyroll.png","Anime streaming membership"],
    ["VPN Subscription","Privacy & VPN","30 Days",30,"VPN","/assets/vpn.svg","Secure browsing subscription"],
    ["Canva Pro","Productivity","1 Month",30,"Canva","/assets/canva.svg","Premium design tools"],
    ["Duolingo","Education","1 Month",30,"Duolingo","/assets/duolingo.svg","Language learning subscription"],
    ["Spotify","Music","1 Month",30,"Spotify","/assets/spotify.svg","Music streaming subscription"]
  ];
  const rows=defaults.map(([name,category,pkg,durationDays,key,logo,description])=>({id:key.toLowerCase().replace(/[^a-z0-9]+/g,"-"),name,category,package:pkg,durationDays,price:direct.netflix(name)?150:Number(stockPrices[name]||stockPrices[key]||0),logo,description,active:true}));
  const ff=topup.storefrontProduct(data);if(ff)rows.push(ff);return require("./lib/spotify-reseller-catalog").catalogue(rows,data.products,stockPrices,stocks,dhakaToday()).map(serviceDelivery.customerProduct);
}
app.get('/api/portal/settings',(_req,res)=>res.json({ok:true,settings:portalSettings()}));
app.get('/api/catalog',(req,res)=>{const u=webUser(req);res.set('Cache-Control','no-store');const items=portalCatalog().filter(p=>u?.role!=='reseller'||(!topup.isTopup(p.name)&&serviceDelivery.resellerAllowed(p)));const topupGroups=u?.role==='customer'?topup.customerGroups(data):[];if(u?.role==='customer')console.info('CUSTOMER_SHOP_CATALOG',JSON.stringify({products:items.length,topupPackages:topupGroups.reduce((n,g)=>n+g.items.length,0),ui:'topup-4'}));return res.json({ok:true,items,topupGroups,uiRevision:'topup-4'});});
app.get('/api/admin/portal-settings',(req,res)=>{if(!adminAuth(req,res))return;res.json({ok:true,settings:portalSettings(),system:{databaseConnected:Boolean(mongoCollection),uptimeSeconds:Math.floor(process.uptime()),node:process.version,products:(data.products||[]).length,stocks:stocks.length,orders:(data.orders||[]).length,customers:Object.keys(data.customers||{}).length}});});
app.put('/api/admin/portal-settings',async(req,res)=>{if(!adminAuth(req,res))return;try{const b=req.body||{},current=portalSettings();const next={...current};for(const k of ['brandName','tagline'])if(b[k]!==undefined){const v=String(b[k]).trim();if(!v||v.length>(k==='brandName'?48:100))throw Error(`${k} is required and too long`);next[k]=v;}if(b.accent!==undefined){if(!/^#[0-9a-fA-F]{6}$/.test(String(b.accent)))throw Error('Accent must be a six-digit HEX colour');next.accent=String(b.accent);}if(b.font!==undefined){if(!['Inter','Manrope','DM Sans','Roboto','Nunito Sans'].includes(b.font))throw Error('Unsupported font');next.font=b.font;}if(b.buttonStyle!==undefined){if(!['rounded','pill','square'].includes(b.buttonStyle))throw Error('Invalid button style');next.buttonStyle=b.buttonStyle;}if(b.layout!==undefined){if(!['comfortable','compact'].includes(b.layout))throw Error('Invalid layout density');next.layout=b.layout;}if(b.logo!==undefined){const logo=String(b.logo);if(logo.length>650000||!(logo===''||/^\/(?:eh-logo\.png|assets\/[a-z0-9._-]+\.(?:png|svg))$/i.test(logo)||/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(logo)))throw Error('Logo must be a bundled image or PNG/JPG/WEBP image under 450KB');next.logo=logo;}data.settings.portal=next;await saveData();res.json({ok:true,settings:next});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.get('/api/admin/products',(req,res)=>{if(!adminAuth(req,res))return;res.json({ok:true,items:(data.products||[]).map(p=>({...p}))});});
app.get('/api/admin/vpn-brands',(req,res)=>{if(!adminAuth(req,res))return;res.json({ok:true,items:vpnCatalog.listBrands(data,{activeOnly:false}).map(x=>({...x.brand,resolvedColor:vpnCatalog.resolveColor(x.brand.color,x.brand.name),packages:x.packages.length}))});});
// Product administration is Telegram-only. Keep read routes and the shared
// catalogue for existing orders, shop displays and reseller price management.
function catalogueWritesDisabled(req,res){if(!adminAuth(req,res))return;return res.status(410).json({ok:false,error:'Manage products and VPN packages from Telegram Stock Center.'});}
app.post('/api/admin/vpn-brands',catalogueWritesDisabled);
app.patch('/api/admin/vpn-brands/:id',catalogueWritesDisabled);
app.post('/api/admin/vpn-packages',catalogueWritesDisabled);
app.post('/api/admin/products/seed-defaults',catalogueWritesDisabled);
app.post('/api/admin/products',catalogueWritesDisabled);
app.patch('/api/admin/products/:id',catalogueWritesDisabled);
app.delete('/api/admin/products/:id',catalogueWritesDisabled);


// Routes below are registered only after the Express app is initialized.
app.get('/api/admin/due-clearance-requests',(req,res)=>{if(!adminAuth(req,res))return;const items=(data.dueClearanceRequests||[]).map(r=>({...r,verificationState:duePayment.verificationState(r)})).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));res.json({ok:true,items});});
app.post('/api/admin/due-clearance-requests/:id/confirm',async(req,res)=>{if(!adminAuth(req,res))return;const r=(data.dueClearanceRequests||[]).find(x=>x.id===req.params.id);if(!r)return res.status(404).json({ok:false,error:'Payment request not found'});if(r.status!=='Pending')return res.status(409).json({ok:false,error:`Request is already ${r.status}`});if(duePayment.awaitingAuto(r))return res.status(409).json({ok:false,error:'Automatic verification is in progress'});try{if(r.transactionOnly)throw Error('Resolve the actual incoming SMS in SMS Activity before confirming.');smsActivity.assertUnusedPayment(data,r,'reseller_due');r.previousDue=domain.dueForReseller(data,r.resellerId);const row=domain.settleResellerDue(data,r.resellerId,r.amount,{transactionId:r.transactionId,paymentMethod:r.paymentMethod,confirmedBy:String(webUser(req).id),requestId:r.id});r.status='Confirmed';r.confirmedAt=new Date().toISOString();r.confirmedBy=String(webUser(req).id);r.ledgerId=row.id;r.remainingDue=domain.dueForReseller(data,r.resellerId);await saveData();await syncDueClearanceMessages(r);return res.json({ok:true,request:r,settlement:row,due:domain.dueForReseller(data,r.resellerId)});}catch(e){return res.status(400).json({ok:false,error:e.message});}});
app.post('/api/admin/due-clearance-requests/:id/reject',async(req,res)=>{if(!adminAuth(req,res))return;const r=(data.dueClearanceRequests||[]).find(x=>x.id===req.params.id);if(!r)return res.status(404).json({ok:false,error:'Payment request not found'});if(r.status!=='Pending')return res.status(409).json({ok:false,error:`Request is already ${r.status}`});if(duePayment.awaitingAuto(r))return res.status(409).json({ok:false,error:'Automatic verification is in progress'});r.status='Rejected';r.rejectedAt=new Date().toISOString();r.rejectedBy=String(webUser(req).id);r.adminNote=String(req.body?.note||'Payment could not be verified').slice(0,500);await saveData();await syncDueClearanceMessages(r);return res.json({ok:true,request:r,due:domain.dueForReseller(data,r.resellerId)});});
app.get('/api/reseller/due-clearance-requests',(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:'Telegram authentication required'});const id=String(u.id),r=data.resellers?.[id];if(!r?.active)return res.status(403).json({ok:false,error:'Active reseller access required'});res.json({ok:true,...domain.resellerBalance(data,id),items:(data.dueClearanceRequests||[]).filter(x=>x.resellerId===id).map(r=>({...r,verificationState:duePayment.verificationState(r)})).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)))});});
app.post('/api/reseller/due-clearance-requests',async(req,res)=>{
 const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!resellerAccess.enabled(data.resellers?.[String(u.id)]))return res.status(403).json({ok:false,error:'Active reseller credit access required'});
 try{const result=await submitSharedDuePayment({resellerId:u.id,transactionOnly:true,transactionId:req.body?.transactionId,source:'miniapp'});return res.status(201).json({ok:true,request:{...result.item,verificationState:duePayment.verificationState(result.item)},due:Math.max(0,result.due),advance:Math.max(0,-result.due),paymentStatus:duePayment.verificationState(result.item)});}catch(e){return res.status(e.persistenceUncertain?503:400).json({ok:false,error:e.message});}
});
// ---------------- CUSTOMER & SUBSCRIPTION MANAGEMENT ----------------
function customerRecord(id){data.customers||={};return data.customers[String(id)]||null;}
function validIsoDate(v){const x=String(v||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;const d=new Date(x+'T12:00:00+06:00');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===x;}
function customerSubscriptions(id){const out=[];for(const st of stocks.filter(st=>!direct.vpn(st.product,data)))for(const p of st.profiles||[])if(String(p.customerId||'')===String(id)&&p.status!=='Replaced'&&p.active!==false)out.push({stockId:st.id,product:st.product,profileId:p.id,profile:p.profile,customerExpiry:p.customerExpiry||null,originalAccountExpiry:st.originalExpiry||null,status:p.status||'Linked',resellerId:p.resellerId||null,history:p.history||[],subscriptionHistory:p.subscriptionHistory||[],extraDaysRequired:Number(p.extraDaysRequired||0)});return out;}
app.get('/api/admin/customers',(req,res)=>{if(!adminAuth(req,res))return;const q=String(req.query.q||'').trim().toLowerCase(),ids=new Set([...Object.keys(data.customers||{}),...(data.orders||[]).map(o=>String(o.customerId||'')),...stocks.flatMap(s=>(s.profiles||[]).map(p=>String(p.customerId||'')))].filter(Boolean));const items=[...ids].map(id=>{const c=data.customers?.[id]||{},orders=(data.orders||[]).filter(o=>String(o.customerId||'')===id||(o.items||[]).some(i=>String(i.customerId||'')===id));return {id,name:c.name||orders[0]?.customerName||id,phone:c.phone||'',email:c.email||'',notes:c.notes||'',active:c.active!==false,createdAt:c.createdAt||null,orders:orders.length,orderHistory:orders.map(o=>({id:o.id,product:o.product||o.packageName,status:o.status,paymentStatus:o.paymentStatus,price:o.price,createdAt:o.createdAt,items:(o.items||[]).map(i=>({id:i.id,product:i.product,status:i.status,customerExpiry:i.customerExpiry}))})),subscriptions:customerSubscriptions(id)};}).filter(c=>!q||[c.id,c.name,c.phone,c.email,c.notes,...c.subscriptions.flatMap(x=>[x.product,x.profile,x.stockId])].some(v=>String(v||'').toLowerCase().includes(q))).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));res.json({ok:true,items});});
app.post('/api/admin/customers',(req,res)=>{if(!adminAuth(req,res))return;try{const id=String(req.body?.telegramId||req.body?.id||'').trim(),name=String(req.body?.name||'').trim();if(!/^[0-9]{5,20}$/.test(id)||!name)throw Error('Valid Telegram ID and customer name are required');data.customers||={};if(data.customers[id])throw Error('Customer already exists');data.customers[id]={id,name,phone:String(req.body?.phone||'').trim(),email:String(req.body?.email||'').trim(),notes:String(req.body?.notes||'').trim(),active:true,createdAt:new Date().toISOString(),subscriptionHistory:[]};saveData();res.status(201).json({ok:true,item:data.customers[id]});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.patch('/api/admin/customers/:id',(req,res)=>{if(!adminAuth(req,res))return;const c=customerRecord(req.params.id);if(!c)return res.status(404).json({ok:false,error:'Customer not found'});for(const k of ['name','phone','email','notes'])if(req.body?.[k]!==undefined)c[k]=String(req.body[k]).trim();if(!c.name)return res.status(400).json({ok:false,error:'Customer name is required'});c.updatedAt=new Date().toISOString();saveData();res.json({ok:true,item:c});});
app.post('/api/admin/customers/:id/link',async(req,res)=>{if(!adminAuth(req,res))return;try{const id=String(req.params.id),c=customerRecord(id);if(!c)throw Error('Create or select the customer first');const st=stocks.find(x=>x.id===String(req.body?.stockId||''));if(!st||st.lifecycleStatus==='Archived'||st.status==='Archived'||String(st.originalExpiry||'')<dhakaToday())throw Error('Active, unexpired stock is required');const expiry=String(req.body?.customerExpiry||'');if(!validIsoDate(expiry)||expiry<dhakaToday())throw Error('A valid current or future Customer Expiry date is required');let profile=st.profiles?.find(x=>x.id===String(req.body?.profileId||''));if(req.body?.profileId==='NEW'){st.profiles||=[];if(st.profiles.filter(x=>x.active!==false).length>=domain.slotLimit(st.product))throw Error('Profile capacity reached');profile={id:`${st.id}-P${String(st.profiles.length+1).padStart(2,'0')}`,profile:String(req.body?.profileName||`Profile ${st.profiles.length+1}`),active:true,telegramMessages:[]};st.profiles.push(profile);}if(!profile||profile.active===false||profile.customerLinked||profile.customerId&&String(profile.customerExpiry||'')>=dhakaToday())throw Error('Choose an available profile');const old={stockId:st.id,profileId:profile.id,customerExpiry:expiry,linkedAt:new Date().toISOString()};profile.history||=[];if(profile.customerId)profile.history.push({customerId:profile.customerId,customerName:profile.customerName,customerExpiry:profile.customerExpiry,endedAt:new Date().toISOString()});Object.assign(profile,{customerId:id,customerName:c.name,resellerId:null,customerExpiry:expiry,extraDaysRequired:domain.extraDays(expiry,st.originalExpiry),customerExpiryReminderSent:{},status:'Running',linkedAt:old.linkedAt,subscriptionHistory:[...(profile.subscriptionHistory||[]),{type:'LINK',...old}]});c.subscriptionHistory||=[];c.subscriptionHistory.push({type:'LINK',...old,product:st.product,profile:profile.profile});await saveData();await syncStockTelegramMessages(st);res.status(201).json({ok:true,item:{stockId:st.id,profileId:profile.id,customerExpiry:expiry},createsSale:false});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.post('/api/admin/customers/:id/subscriptions/:stockId/:profileId/renew',async(req,res)=>{if(!adminAuth(req,res))return;try{const id=String(req.params.id),c=customerRecord(id),st=stocks.find(x=>x.id===req.params.stockId),p=st?.profiles?.find(x=>x.id===req.params.profileId);if(!c||!p||String(p.customerId)!==id)throw Error('Customer subscription not found');const before=String(p.customerExpiry||''),renewed=subscriptions.renewalExpiry({currentExpiry:before,mode:req.body?.mode,days:req.body?.days,expiryDate:req.body?.expiryDate,today:dhakaToday()}),next=renewed.expiry;const now=new Date().toISOString(),entry={type:'RENEWAL',from:before,to:next,daysAdded:renewed.daysAdded,at:now,by:String(webUser(req).id)};p.customerExpiry=next;p.extraDaysRequired=domain.extraDays(next,st.originalExpiry);p.customerExpiryReminderSent={};p.subscriptionHistory||=[];p.subscriptionHistory.push(entry);c.subscriptionHistory||=[];c.subscriptionHistory.push({...entry,stockId:st.id,profileId:p.id,product:st.product});p.updatedAt=now;await saveData();await syncStockTelegramMessages(st);let notificationSent=false,notificationError=null;try{await bot.telegram.sendMessage(Number(id),`<b>EH GAMESHOP · SUBSCRIPTION RENEWED</b>\n\nProduct: <b>${esc(st.product)}</b>\nProfile: <b>${esc(p.profile||'Your profile')}</b>\nPrevious Expiry: ${esc(fmtDate(before))}\nNew Expiry: <b>${esc(fmtDate(next))}</b>\n\nThank you for renewing with EH Gameshop.`,{parse_mode:'HTML'});notificationSent=true;p.lastCustomerRenewalNoticeAt=new Date().toISOString();await saveData();}catch(e){notificationError=e.message;}res.json({ok:true,customerExpiry:next,extraDaysRequired:p.extraDaysRequired,history:entry,notificationSent,notificationError});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.post('/api/admin/customers/:id/subscriptions/:stockId/:profileId/unlink',async(req,res)=>{if(!adminAuth(req,res))return;try{const id=String(req.params.id),c=customerRecord(id),st=stocks.find(x=>x.id===req.params.stockId),p=st?.profiles?.find(x=>x.id===req.params.profileId);if(!c||!p||String(p.customerId)!==id)throw Error('Customer subscription not found');const now=new Date().toISOString(),entry={type:'UNLINK',stockId:st.id,profileId:p.id,product:st.product,profile:p.profile,customerExpiry:p.customerExpiry,at:now,reason:String(req.body?.reason||'Admin unlinked')};p.history||=[];p.history.push({customerId:id,customerName:c.name,customerExpiry:p.customerExpiry,endedAt:now,reason:entry.reason});p.subscriptionHistory||=[];p.subscriptionHistory.push(entry);c.subscriptionHistory||=[];c.subscriptionHistory.push(entry);Object.assign(p,{customerId:null,customerName:'',customerExpiry:null,extraDaysRequired:0,resellerId:null,assignedOrderItemId:null,status:'Available',unlinkedAt:now});await saveData();await syncStockTelegramMessages(st);res.json({ok:true,history:entry});}catch(e){res.status(409).json({ok:false,error:e.message});}});
app.post('/api/admin/customers/:id/notify',(req,res)=>{if(!adminAuth(req,res))return;const id=String(req.params.id),c=customerRecord(id);if(!c)return res.status(404).json({ok:false,error:'Customer not found'});const message=String(req.body?.message||'').trim();if(!message||message.length>3500)return res.status(400).json({ok:false,error:'Message is required (maximum 3500 characters)'});bot.telegram.sendMessage(Number(id),`<b>EH GAMESHOP · SUBSCRIPTION UPDATE</b>\n\n${esc(message)}`,{parse_mode:'HTML'}).then(()=>res.json({ok:true,sent:true})).catch(e=>res.status(502).json({ok:false,error:`Notification failed: ${e.message}`}));});
app.get('/api/admin/expiry-maintenance',(req,res)=>{if(!adminAuth(req,res))return;const today=dhakaToday(),items=[];for(const st of stocks.filter(st=>!direct.vpn(st.product,data)))for(const p of st.profiles||[])if(st.lifecycleStatus!=='Archived'&&st.status!=='Archived'&&p.active!==false&&p.status!=='Replaced'&&(p.customerId||p.customerLinked)&&p.customerExpiry){const bucket=expiryMaintenance.expiryBucket(p.customerExpiry,today),daysLeft=expiryMaintenance.daysUntilExpiry(p.customerExpiry,today);items.push({stockId:st.id,product:st.product,profileId:p.id,profile:p.profile,customerId:String(p.customerId),customerName:p.customerName||data.customers?.[String(p.customerId)]?.name||String(p.customerId),customerExpiry:p.customerExpiry,daysLeft,bucket,renewalHistory:(p.subscriptionHistory||[]).filter(h=>h.type==='RENEWAL').slice(-5).reverse()});}items.sort((a,b)=>a.daysLeft-b.daysLeft);res.json({ok:true,today,adminStockReminderDays:[1,0],items,summary:{expired:items.filter(x=>x.bucket==='expired').length,today:items.filter(x=>x.bucket==='today').length,within3Days:items.filter(x=>x.daysLeft>=1&&x.daysLeft<=3).length,within7Days:items.filter(x=>x.daysLeft>=4&&x.daysLeft<=7).length,active:items.filter(x=>x.daysLeft>7).length}});});


app.post('/api/admin/stocks/:id/profiles',async(req,res)=>{if(!adminAuth(req,res))return;try{const st=stocks.find(s=>s.id===req.params.id);if(!st)return res.status(404).json({ok:false,error:'Stock not found'});const customerExpiry=reminderDate(req.body?.customerExpiry);if(!customerExpiry||customerExpiry<dhakaToday())throw Error('Customer Expiry Date must be today or a future date');const linked=domain.linkNamedCustomer(st,{mode:req.body?.mode,profileId:req.body?.profileId,profile:req.body?.profile,pin:req.body?.pin,customerName:req.body?.customerName,customerExpiry});await saveData();await syncStockTelegramMessages(st);res.status(201).json({ok:true,item:linked,extraDaysRequired:linked.extraDaysRequired,createsSale:false});}catch(e){res.status(409).json({ok:false,error:e.message});}});
app.post('/api/admin/stocks/:id/profile-slots',async(req,res)=>{if(!adminAuth(req,res))return;try{const st=stocks.find(x=>x.id===req.params.id);if(!st)return res.status(404).json({ok:false,error:'Stock account not found'});if(spotifyStock.isSpotify(st.product))throw Error('Spotify is account-only; no profile is required');if(st.lifecycleStatus==='Archived'||st.status==='Archived'||String(st.originalExpiry||'')<dhakaToday())throw Error('Expired or archived account cannot accept profiles');st.profiles||=[];const active=st.profiles.filter(p=>p.active!==false);const limit=domain.slotLimit(st.product);if(active.length>=limit)throw Error(`Profile capacity reached (${limit})`);const profile=String(req.body?.profile||'').trim(),pin=String(req.body?.pin||'').trim();if(!profile||profile.length>60)throw Error('Profile name is required (max 60 characters)');if(pin.length>30)throw Error('PIN must be 30 characters or less');if(active.some(p=>String(p.profile).toLowerCase()===profile.toLowerCase()))throw Error('Profile name already exists in this account');const n=st.profiles.length+1;const item={id:`${st.id}-P${String(n).padStart(2,'0')}`,profile,pin,active:true,status:'Available',createdAt:new Date().toISOString(),telegramMessages:[]};st.profiles.push(item);st.updatedAt=new Date().toISOString();await saveData({strict:true});await stockBecameAvailable();res.status(201).json({ok:true,item,capacity:{used:active.length+1,limit}});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.patch('/api/admin/stocks/:id/profile-slots/:profileId',async(req,res)=>{if(!adminAuth(req,res))return;try{const st=stocks.find(x=>x.id===req.params.id),p=st?.profiles?.find(x=>x.id===req.params.profileId&&x.active!==false);if(!st||!p)return res.status(404).json({ok:false,error:'Profile not found'});if(spotifyStock.isSpotify(st.product))throw Error('Spotify is account-only; update credentials instead');const name=String(req.body?.profile??p.profile).trim(),pin=String(req.body?.pin??p.pin??'').trim();if(!name||name.length>60||pin.length>30)throw Error('Enter a valid profile name and PIN');if((st.profiles||[]).some(x=>x!==p&&x.active!==false&&String(x.profile).toLowerCase()===name.toLowerCase()))throw Error('Profile name already exists');p.profile=name;p.pin=pin;if(req.body?.customerExpiry!==undefined){const expiry=String(req.body.customerExpiry||'').trim();if(expiry&&!validIsoDate(expiry))throw Error('Enter a valid Customer Expiry date');if(expiry&&!(p.customerId||p.resellerId||p.customerLinked))throw Error('Only an assigned profile can have a Customer Expiry date');p.customerExpiry=expiry||null;p.extraDaysRequired=expiry?domain.extraDays(expiry,st.originalExpiry):0;p.customerExpiryReminderSent={};}p.updatedAt=new Date().toISOString();await saveData();await syncStockTelegramMessages(st);res.json({ok:true,item:p});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.delete('/api/admin/stocks/:id/profile-slots/:profileId',(req,res)=>{if(!adminAuth(req,res))return;try{const st=stocks.find(x=>x.id===req.params.id),p=st?.profiles?.find(x=>x.id===req.params.profileId&&x.active!==false);if(!st||!p)return res.status(404).json({ok:false,error:'Profile not found'});if(spotifyStock.isSpotify(st.product))throw Error('Spotify account slot cannot be manually deleted');if(p.customerId||p.customerLinked||p.assignedOrderItemId||p.reservedForItemId)throw Error('Assigned profile cannot be deleted. Unlink or release it first.');const used=(data.orders||[]).some(o=>(o.items||[]).some(i=>i.stockId===st.id&&i.stockProfileId===p.id));if(used)throw Error('This profile has order history. Keep it for audit and use Release instead.');p.active=false;p.status='Deleted';p.deletedAt=new Date().toISOString();saveData();res.json({ok:true,deleted:true});}catch(e){res.status(409).json({ok:false,error:e.message});}});
app.delete('/api/admin/stocks/:id',(req,res)=>{if(!adminAuth(req,res))return;try{const index=stocks.findIndex(x=>x.id===req.params.id);if(index<0)return res.status(404).json({ok:false,error:'Stock account not found'});const st=stocks[index];const required=`DELETE ${st.id}`;if(String(req.body?.confirm||'')!==required)return res.status(400).json({ok:false,error:`Explicit confirmation required: ${required}`});const refs=(data.orders||[]).reduce((n,o)=>n+(o.items||[]).filter(i=>i.stockId===st.id).length,0);const linked=(st.profiles||[]).filter(p=>p.customerId||p.customerLinked||p.assignedOrderItemId||p.reservedForItemId).length;if((linked||refs)&&req.body?.acknowledgeLinked!==true)return res.status(409).json({ok:false,error:`⚠️ This account has ${linked} linked profile(s) and ${refs} order item reference(s). Review the warning and confirm again to permanently delete it.`});const now=new Date().toISOString();for(const p of st.profiles||[]){const customerId=String(p.customerId||'');if(customerId){data.customers||={};const customer=data.customers[customerId];if(customer){customer.subscriptionHistory||=[];customer.subscriptionHistory.push({type:'STOCK_ACCOUNT_PERMANENTLY_DELETED',stockId:st.id,product:st.product,profileId:p.id,profile:p.profile||'',customerExpiry:p.customerExpiry||null,at:now,note:'Stock account removed by Admin after explicit warning confirmation.'});}}}data.stockDeletionAudit||=[];data.stockDeletionAudit.push({stockId:st.id,product:st.product,deletedAt:now,linkedProfiles:linked,orderItemReferences:refs,lifecycleStatus:st.lifecycleStatus||st.status||'Unknown'});stocks.splice(index,1);saveData();res.json({ok:true,deleted:true,stockId:st.id,retainedOrderReferences:refs,linkedProfilesDetached:linked,auditRecorded:true});}catch(e){res.status(409).json({ok:false,error:e.message});}});
app.post('/api/admin/stocks/:id/delivery-availability',async(req,res)=>{
 if(!adminAuth(req,res))return;const st=stocks.find(x=>x.id===req.params.id);if(!st)return res.status(404).json({ok:false,error:'Stock not found.'});
 try{await setStockDelivery(st,req.body?.paused,webUser(req).id);return res.json({ok:true,paused:st.deliveryPaused===true});}catch(e){return res.status(409).json({ok:false,error:e.message});}
});
app.get('/api/admin/stock-lifecycle',(req,res)=>{if(!adminAuth(req,res))return;refreshAllStockLifecycle();const items=stocks.map(s=>({...s,profileLimit:domain.slotLimit(s.product),stockCapacity:stockView.capacity(s,dhakaToday()),profiles:(s.profiles||[]).map(p=>({...p,canReactivate:!domain.profileReleaseError(s,p),canRemoveExpired:!stockView.expiredRemovalError(data,s,p,dhakaToday()),canManualRemove:!stockView.manualRemovalError(data,s,p,dhakaToday())})),availableProfiles:(s.deliveryPaused===true||s.lifecycleStatus==='Archived'||s.status==='Archived'||String(s.originalExpiry||'')<dhakaToday())?0:(s.profiles||[]).filter(domain.isAvailableProfile).length,runningProfiles:(s.profiles||[]).filter(p=>p.active!==false&&(p.customerId||p.customerLinked)&&String(p.customerExpiry||'')>=dhakaToday()).length,orderItemReferences:(data.orders||[]).reduce((n,o)=>n+(o.items||[]).filter(i=>i.stockId===s.id).length,0),archived:s.lifecycleStatus==='Archived'}));res.json({ok:true,items});});
app.post('/api/admin/stocks/:id/new-cycle',(req,res)=>{if(!adminAuth(req,res))return;try{const old=stocks.find(s=>s.id===req.params.id);if(!old)return res.status(404).json({ok:false,error:'Stock not found'});const expiry=reminderDate(req.body?.originalExpiry);if(!expiry||expiry<dhakaToday())throw Error('A valid future Original Account Expiry Date is required');const running=(old.profiles||[]).filter(p=>p.active!==false&&p.status!=="Replaced"&&p.customerId&&String(p.customerExpiry||'')>=dhakaToday());if(running.length)throw Error(`This stock still has ${running.length} running customer profile(s). Complete or replace them before starting a new cycle.`);refreshStockLifecycle(old);if(old.lifecycleStatus!=='Archived'&&String(old.originalExpiry||'')>=dhakaToday())throw Error('The previous stock cycle is not complete yet.');const id=`STK-${String(data.nextStockId++).padStart(4,'0')}`;const next={id,product:old.product,email:String(req.body?.email||old.email).trim(),password:String(req.body?.password||old.password),originalExpiry:expiry,price:Number(req.body?.price||old.price||0),status:'Available',lifecycleStatus:'Active',cycle:Number(old.cycle||1)+1,previousStockId:old.id,profiles:[],purchaseCycles:[],reminderSent:{},addedAt:new Date().toISOString(),updatedAt:new Date().toISOString()};if(!next.email||!next.password)throw Error('Email and password are required');old.lifecycleStatus='Archived';old.status='Archived';old.archivedAt=old.archivedAt||new Date().toISOString();old.nextCycleStockId=id;spotifyStock.ensureSlot(next,data,dhakaToday());stocks.push(next);saveData();res.status(201).json({ok:true,item:next,previousStockId:old.id});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.post('/api/admin/stocks/:id/profiles/:profileId/manual-remove',async(req,res)=>{
 if(!adminAuth(req,res))return;
 const st=stocks.find(x=>x.id===req.params.id),p=st?.profiles?.find(x=>x.id===req.params.profileId);
 if(!st||!p)return res.status(404).json({ok:false,error:'Profile not found'});
 if(req.body?.confirmation!=='PROFILE ABSENT')return res.status(400).json({ok:false,error:'Confirm the profile is absent from the actual service first.'});
 let undo;try{undo=stockView.removeManually(data,st,p,webUser(req).id,dhakaToday());await saveData({strict:true});}catch(e){undo?.();return res.status(409).json({ok:false,error:e.message});}
 try{await syncStockTelegramMessages(st);}catch{}
 return res.json({ok:true,deleted:true,historyPreserved:true});
});
app.post('/api/admin/stocks/:id/profiles/:profileId/request-expired-removal',async(req,res)=>{
 if(!adminAuth(req,res))return;
 try{
  const u=webUser(req),st=stocks.find(x=>x.id===req.params.id),p=st?.profiles?.find(x=>x.id===req.params.profileId);
  if(!st||!p)return res.status(404).json({ok:false,error:'Profile not found'});
  const error=stockView.expiredRemovalError(data,st,p,dhakaToday());if(error)return res.status(409).json({ok:false,error});
  const action=(/crunchyroll/i.test(st.product)?'crrep:remove:':'stock_expired_remove:')+st.id+':'+p.id;
  if(Buffer.byteLength(action,'utf8')>64)return res.status(409).json({ok:false,error:'Open this stock account directly from the Telegram Stock Center.'});
  await bot.telegram.sendMessage(Number(u.id),'Expired profile removal request\nStock: '+st.id+'\nProfile: '+p.profile+'\nContinue only after reviewing the verified removal steps. No stock has been changed yet.',{reply_markup:{inline_keyboard:[[{text:'REVIEW EXPIRED REMOVAL',callback_data:action,style:'danger'}]]}});
  return res.json({ok:true,requiresTelegramConfirmation:true});
 }catch(e){return res.status(409).json({ok:false,error:'Could not open the Telegram removal confirmation. Open Stock Center in the bot.'});}
});
app.post('/api/admin/stocks/:id/profiles/:profileId/release',async(req,res)=>{if(!adminAuth(req,res))return;try{const st=stocks.find(s=>s.id===req.params.id);const p=st?.profiles?.find(x=>x.id===req.params.profileId);if(!st||!p)return res.status(404).json({ok:false,error:'Stock profile not found'});domain.reactivateExpiredProfile(st,p.id,{by:String(webUser(req).id),data});await saveData({strict:true});await stockBecameAvailable();try{await syncStockTelegramMessages(st)}catch(e){console.error('Released slot message sync failed:',e.message)}res.json({ok:true,profile:p,createsSale:false});}catch(e){res.status(409).json({ok:false,error:e.message});}});

app.post('/api/admin/stocks/:id/profiles/:profileId/replace',async(req,res)=>{if(!adminAuth(req,res))return;try{const oldStock=stocks.find(s=>s.id===req.params.id);const oldProfile=oldStock?.profiles?.find(p=>p.id===req.params.profileId);const newStock=stocks.find(s=>s.id===String(req.body?.newStockId||''));let newProfile=newStock?.profiles?.find(p=>p.id===String(req.body?.newProfileId||''));if(!oldStock||!oldProfile||!newStock)throw Error('Old or replacement stock not found');if(String(req.body?.newProfileId||'')==='NEW'){newStock.profiles||=[];const activeSlots=newStock.profiles.filter(p=>p.active!==false);if(activeSlots.length>=domain.slotLimit(newStock.product))throw Error('Replacement account has no free profile slots');const n=newStock.profiles.length+1;newProfile={id:`${newStock.id}-P${String(n).padStart(2,'0')}`,profile:`Profile ${n}`,active:true,telegramMessages:[]};newStock.profiles.push(newProfile);}if(!newProfile||newProfile.active===false)throw Error('Replacement profile not found');if(!oldProfile.customerId||!oldProfile.customerExpiry||String(oldProfile.customerExpiry)<dhakaToday())throw Error('Only a currently running customer subscription can be replaced');if(newStock.lifecycleStatus==='Archived'||newStock.status==='Archived'||String(newStock.originalExpiry||'')<dhakaToday())throw Error('Replacement account is expired or archived');if(newProfile.customerId&&(!newProfile.customerExpiry||String(newProfile.customerExpiry)>=dhakaToday()))throw Error('Replacement profile is already assigned');if(oldStock.id===newStock.id&&oldProfile.id===newProfile.id)throw Error('Choose a different replacement profile');const customer=subscriptions.replacementSubscription(oldProfile,newStock);newProfile.history||=[];if(newProfile.customerId)newProfile.history.push({customerId:newProfile.customerId,customerName:newProfile.customerName,customerExpiry:newProfile.customerExpiry,endedAt:new Date().toISOString()});const replacementAt=new Date().toISOString(),replacementEvent={type:'REPLACEMENT',from:{stockId:oldStock.id,profileId:oldProfile.id},to:{stockId:newStock.id,profileId:newProfile.id},customerExpiry:customer.customerExpiry,at:replacementAt};newProfile.subscriptionHistory||=[];newProfile.subscriptionHistory.push(replacementEvent);oldProfile.subscriptionHistory||=[];oldProfile.subscriptionHistory.push(replacementEvent);data.customers||={};if(data.customers[customer.customerId]){data.customers[customer.customerId].subscriptionHistory||=[];data.customers[customer.customerId].subscriptionHistory.push(replacementEvent);}Object.assign(newProfile,customer,{status:'Running',replacedFrom:{stockId:oldStock.id,profileId:oldProfile.id},updatedAt:replacementAt});oldProfile.status='Replaced';oldProfile.replacedAt=new Date().toISOString();oldProfile.replacedBy={stockId:newStock.id,profileId:newProfile.id};oldProfile.history||=[];oldProfile.history.push({event:'Replacement',to:oldProfile.replacedBy,customerExpiry:oldProfile.customerExpiry,at:oldProfile.replacedAt});for(const order of data.orders||[])for(const item of order.items||[])if(item.stockId===oldStock.id&&item.stockProfileId===oldProfile.id&&String(item.customerId||order.customerId||'')===String(customer.customerId)){item.replacement={stockId:newStock.id,profileId:newProfile.id,at:oldProfile.replacedAt};item.replacementExpiry=customer.customerExpiry;}await saveData();await syncStockTelegramMessages(oldStock);if(newStock!==oldStock)await syncStockTelegramMessages(newStock);let notified=false;try{const copyText=`${newStock.product}\nEmail: ${newStock.email}\nPassword: ${newStock.password}\nProfile: ${newProfile.profile}\nExpiry: ${customer.customerExpiry}`;const rendered=renderPreview('customer_delivery',{product:newStock.product,package:'Replacement',orderId:'REPLACEMENT',itemId:newProfile.id,email:newStock.email,password:newStock.password,profile:newProfile.profile,pin:newProfile.pin||'N/A',customerExpiry:customer.customerExpiry,callbackPrefix:'delivery',copyText,orderStatus:'ACCOUNT REPLACED',paymentStatus:'NOT APPLICABLE',timelineHtml:`<pre>● ACCOUNT REPLACED · ${timelineTime(replacementAt)}</pre>`});const sent=await sendPreviewMessage(customer.customerId,rendered);domain.trackTelegramMessage(newProfile,{chatId:sent.chat.id,messageId:sent.message_id,kind:'replacement'});saveData();notified=true;}catch(sendError){console.error('Replacement notification failed:',sendError.message);}res.json({ok:true,notified,customer,oldProfile:{id:oldProfile.id,status:oldProfile.status},replacement:{stockId:newStock.id,profileId:newProfile.id,extraDaysRequired:customer.extraDaysRequired}});}catch(e){res.status(409).json({ok:false,error:e.message});}});

app.get('/api/admin/preview-templates',(req,res)=>{if(!adminAuth(req,res))return;res.json({ok:true,templates:activePreviewTemplates(),defaults:DEFAULT_PREVIEW_TEMPLATES,types:PREVIEW_TEMPLATE_KEYS,mainDeliveryTemplate:data.settings?.mainDeliveryTemplate||'customer_delivery'});});
app.put('/api/admin/main-delivery-template',async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});const allowed=['customer_delivery','customer_delivery_new','customer_delivery_reference'];const value=String(req.body?.template||'');if(!allowed.includes(value))return res.status(400).json({ok:false,error:'Unsupported delivery template'});data.settings||={};data.settings.mainDeliveryTemplate=value;await saveData();res.json({ok:true,mainDeliveryTemplate:value});});
app.put('/api/admin/preview-templates',(req,res)=>{if(!adminAuth(req,res))return;try{const incoming=req.body?.templates;if(!incoming||typeof incoming!=="object"||Array.isArray(incoming))throw Error("JSON must contain a templates object");for(const key of PREVIEW_TEMPLATE_KEYS){const t=incoming[key];if(!t)continue;const rich=t.format==="rich_html"||t.format==="rich_markdown";const source=rich?(t.format==="rich_html"?t.html:t.markdown):t.text;if(typeof source!=="string"||source.length>32768)throw Error(`${key}: template content is required and must be under 32,768 characters`);if(!["HTML","Markdown","MarkdownV2",null,undefined].includes(t.parse_mode))throw Error(`${key}: unsupported parse_mode`);if(t.buttons!==undefined&&(!Array.isArray(t.buttons)||t.buttons.length>20||t.buttons.some(r=>!Array.isArray(r)||r.length>8)))throw Error(`${key}: buttons must be rows of up to 8 buttons`);for(const row of t.buttons||[])for(const b of row){if(!b.text||(!b.callback_data&&!b.url&&!b.copy_text))throw Error(`${key}: each button needs text and callback_data, url or copy_text`);if(b.callback_data&&String(b.callback_data).length>64)throw Error(`${key}: callback_data is over Telegram's 64-byte limit`);}}data.settings||={};data.settings.previewTemplates={...activePreviewTemplates(),...Object.fromEntries(PREVIEW_TEMPLATE_KEYS.filter(k=>incoming[k]).map(k=>[k,incoming[k]]))};saveData();res.json({ok:true,templates:activePreviewTemplates()});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.post('/api/admin/preview-templates/:name/test',(req,res)=>{if(!adminAuth(req,res))return;try{const name=String(req.params.name);if(!PREVIEW_TEMPLATE_KEYS.includes(name))throw Error("Unknown preview type");const out=renderPreview(name,previewSampleData(name),{adminPreview:true});res.json({ok:true,preview:out.text||out.rich_message,rich:out.rich,options:out.options,sample:true});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.post('/api/admin/preview-templates/:name/test-send',async(req,res)=>{if(!adminAuth(req,res))return;try{const name=String(req.params.name);if(!PREVIEW_TEMPLATE_KEYS.includes(name))throw Error("Unknown preview type");const user=webUser(req);const out=renderPreview(name,previewSampleData(name),{adminPreview:true});const sent=await sendOrEditAdminPreview(user.id,out);res.json({ok:true,sentTo:String(user.id),messageId:sent.message_id,updatedExisting:sent.updatedExisting,rich:out.rich,sample:true});}catch(e){res.status(502).json({ok:false,error:e.message});}});
app.get("/api/stock",(req,res)=>{ const user=verifyWebAppInitData(req.get("x-telegram-init-data")); if(!user) return res.status(401).json({ok:false,error:"Telegram authentication required"}); if(!ADMIN_IDS.has(String(user.id))) return res.status(403).json({ok:false,error:"Admin only"}); const q=String(req.query.q||"").toLowerCase(); const rows=stocks.filter(s=>s.lifecycleStatus!=="Archived"&&s.status!=="Archived"&&(!q||[s.id,s.product,s.email].some(v=>String(v||"").toLowerCase().includes(q)))).map(s=>({id:s.id,product:s.product,email:s.email,expiry:s.originalExpiry,status:s.status,lifecycleStatus:s.lifecycleStatus||"Active"})); res.json({ok:true,items:rows}); });
app.get("/api/stock/:id",(req,res)=>{ const user=verifyWebAppInitData(req.get("x-telegram-init-data")); if(!user) return res.status(401).json({ok:false,error:"Telegram authentication required"}); if(!ADMIN_IDS.has(String(user.id))) return res.status(403).json({ok:false,error:"Admin only"}); const s=stocks.find(x=>x.id.toLowerCase()===String(req.params.id).toLowerCase()); if(!s) return res.status(404).json({ok:false,error:"Stock not found"}); res.json({ok:true,item:{...s}}); });

function webUser(req){const u=verifyWebAppInitData(req.get("x-telegram-init-data"));return u?{...u,role:resellerAccess.role(data,u.id,ADMIN_IDS.has(String(u.id)))}:null;}
// Reseller Mini App access is intentionally disabled for now. Reseller workflows run in Telegram Bot UI.
app.use('/api', (req,res,next)=>{const u=webUser(req);if(!u)return next();const id=String(u.id);if(!ADMIN_IDS.has(id)&&resellerAccess.enabled(data.resellers?.[id]))return res.status(403).json({ok:false,error:'Reseller Mini App access is temporarily disabled. Use /reseller in Telegram.'});return next();});
app.get('/api/admin/reminder-accounts',(req,res)=>{if(!adminAuth(req,res))return;const items=(data.reminderAccounts||[]).map(a=>({...a,profiles:(a.profiles||[]).map(p=>({...p,extraDaysRequired:Number(p.extraDaysRequired||0)}))}));res.json({ok:true,items,limits:{'Amazon Prime':6,'Crunchyroll':5}});});
app.post('/api/admin/reminder-accounts',(req,res)=>{if(!adminAuth(req,res))return;try{const product=String(req.body?.product||'').trim();if(!['Amazon Prime','Crunchyroll'].includes(product))throw Error('Choose Amazon Prime or Crunchyroll');const email=String(req.body?.email||'').trim();const password=String(req.body?.password||'').trim();const originalExpiry=reminderDate(req.body?.originalExpiry);if(!email||!password||!originalExpiry)throw Error('Email, password and valid original expiry are required');const id=`RAC-${String(data.nextReminderAccountId++).padStart(4,'0')}`;const account={id,product,email,password,originalExpiry,profiles:[],reminderSent:{},createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),recordType:'reminder-only'};(data.reminderAccounts||=[]).push(account);saveData();res.status(201).json({ok:true,item:account});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.post('/api/admin/reminder-accounts/:id/profiles',(req,res)=>{if(!adminAuth(req,res))return;try{const a=(data.reminderAccounts||[]).find(x=>x.id===req.params.id);if(!a)return res.status(404).json({ok:false,error:'Account not found'});a.profiles||=[];const active=a.profiles.filter(p=>p.active!==false);const limit=reminderLimit(a.product);if(active.length>=limit)throw Error(`Profile capacity reached (${limit})`);const profile=String(req.body?.profile||'').trim();const customerName=String(req.body?.customerName||'').trim();const customerExpiry=reminderDate(req.body?.customerExpiry);if(!profile||!customerName||!customerExpiry)throw Error('Profile name, customer name and valid Customer Expiry Date are required');if(active.some(p=>p.profile.toLowerCase()===profile.toLowerCase()))throw Error('This profile is already linked');const days=reminderCalculatedExtraDays(a.originalExpiry,customerExpiry);const p={id:`${a.id}-P${String(a.profiles.length+1).padStart(2,'0')}`,profile,customerName,customerExpiry,extraDaysRequired:days,active:true,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};a.profiles.push(p);a.updatedAt=new Date().toISOString();saveData();res.status(201).json({ok:true,item:p});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.patch('/api/admin/reminder-accounts/:id/profiles/:profileId',(req,res)=>{if(!adminAuth(req,res))return;try{const a=(data.reminderAccounts||[]).find(x=>x.id===req.params.id);const p=a?.profiles?.find(x=>x.id===req.params.profileId);if(!p)return res.status(404).json({ok:false,error:'Profile not found'});if(req.body?.customerName!==undefined)p.customerName=String(req.body.customerName).trim();if(req.body?.profile!==undefined)p.profile=String(req.body.profile).trim();if(req.body?.customerExpiry!==undefined){const d=reminderDate(req.body.customerExpiry);if(!d)throw Error('Invalid Customer Expiry Date');p.customerExpiry=d;p.extraDaysRequired=reminderCalculatedExtraDays(a.originalExpiry,d);}p.updatedAt=new Date().toISOString();a.updatedAt=new Date().toISOString();saveData();res.json({ok:true,item:p});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.delete('/api/admin/reminder-accounts/:id/profiles/:profileId',(req,res)=>{if(!adminAuth(req,res))return;const a=(data.reminderAccounts||[]).find(x=>x.id===req.params.id);const p=a?.profiles?.find(x=>x.id===req.params.profileId);if(!p)return res.status(404).json({ok:false,error:'Profile not found'});p.active=false;p.unlinkedAt=new Date().toISOString();a.updatedAt=new Date().toISOString();saveData();res.json({ok:true});});
app.patch('/api/admin/reminder-accounts/:id',(req,res)=>{if(!adminAuth(req,res))return;try{const a=(data.reminderAccounts||[]).find(x=>x.id===req.params.id);if(!a)return res.status(404).json({ok:false,error:'Account not found'});if(req.body?.email!==undefined)a.email=String(req.body.email).trim();if(req.body?.password!==undefined)a.password=String(req.body.password).trim();if(req.body?.originalExpiry!==undefined){const d=reminderDate(req.body.originalExpiry);if(!d)throw Error('Invalid expiry date');a.originalExpiry=d;for(const p of a.profiles||[])p.extraDaysRequired=reminderCalculatedExtraDays(d,p.customerExpiry);a.reminderSent={};}a.updatedAt=new Date().toISOString();saveData();res.json({ok:true,item:a});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.post('/api/admin/reminder-accounts/:id/test-reminder',(req,res)=>{if(!adminAuth(req,res))return;const a=(data.reminderAccounts||[]).find(x=>x.id===req.params.id);if(!a)return res.status(404).json({ok:false,error:'Account not found'});sendReminderAccountNotice(a,'MANUAL PREVIEW').then(()=>res.json({ok:true})).catch(e=>res.status(502).json({ok:false,error:e.message}));});

async function syncStockTelegramMessages(stock,{profileRenames=[]}={}){
 const related=(data.orders||[]).filter(order=>(order.items||[]).some(item=>String(item.stockId||'')===String(stock.id)));
 const summary={total:0,edited:0,replaced:0,failed:0,skipped:0};
 const renameDeliveryRefs=new Set();
 for(const [item,oldName] of profileRenames){
  const order=related.find(o=>(o.items||[]).includes(item));
  const profile=(stock.profiles||[]).find(p=>String(p.id)===String(item.stockProfileId));
  if(!order||!profile)continue;
  for(const owner of [item,profile])for(const ref of owner.telegramMessages||[])if(ref.kind==='delivery')renameDeliveryRefs.add(String(ref.chatId)+':'+String(ref.messageId));
  try{
   const result=await require('./lib/profile-rename-delivery').refreshRenamedDelivery({order,item,stock,profile,oldName,recipient:customerDelivery.recipient(order,item),today:dhakaToday(),telegram:bot.telegram,save:saveData,
    render:()=>{return deliveryCardMessage(order,item,stock,profile,item.customerExpiry);}
   });
   console.info('PROFILE_RENAME_DELIVERY',order.id,item.id,result);
  }catch(e){console.warn('PROFILE_RENAME_DELIVERY_FAILED',order.id,item.id,e.message);}
 }
 for(const order of related){const out=await syncOrderTelegramMessages(order,{renameDeliveryRefs});for(const key of Object.keys(summary))summary[key]+=Number(out[key]||0);}
 const notices=await syncTrackedMessages({targets:[stock],telegram:bot.telegram,save:saveData,
  render:async(_owner,ref)=>({rich:true,rich_message:{html:ref.kind==='stock_account'?stockAccountRichHtml(stock):accountUpdateNoticeHtml(stock,(stock.profiles||[]).find(p=>String(p.id)===String(ref.profileId)),ref.recipientId)}}),
  sendFallback:async(ref,rendered)=>bot.telegram.callApi('sendRichMessage',{chat_id:Number(ref.chatId),rich_message:rendered.rich_message})
 });
 for(const key of Object.keys(summary))summary[key]+=Number(notices[key]||0);
 return summary;
}

app.get("/api/me",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});const id=String(u.id),admin=ADMIN_IDS.has(id),r=data.resellers?.[id];res.json({ok:true,user:{id,name:[u.first_name,u.last_name].filter(Boolean).join(" "),username:u.username||"",role:resellerAccess.role(data,id,admin)}});});
app.get("/api/freefire/packages",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});if(u.role!=="customer")return res.status(403).json({ok:false,error:"Customer account required for this flow"});res.set('Cache-Control','no-store');const groups=topup.customerGroups(data);console.info('CUSTOMER_TOPUP_CATALOG',JSON.stringify({packages:groups.reduce((n,g)=>n+g.items.length,0),categories:groups.map(g=>({name:g.name,count:g.items.length}))}));return res.json({ok:true,items:groups.flatMap(g=>g.items),categories:groups.map(g=>g.name),groups});});
app.post("/api/freefire/orders",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});const id=String(u.id);if(ADMIN_IDS.has(id)||resellerAccess.enabled(data.resellers?.[id]))return res.status(403).json({ok:false,error:"Customer account required for this flow"});const pkg=topup.list(data).find(x=>x.id===String(req.body?.packageId));if(!pkg)return res.status(400).json({ok:false,error:"Package is unavailable"});if(req.body?.quotedPrice!==undefined&&(Number(req.body.quotedPrice)!==Number(pkg.price)||req.body.quotedPackage!==topup.fingerprint(pkg)))return res.status(409).json({ok:false,error:"Package or price changed. Reopen the top-up list."});try{const order=topup.snapshot(domain.createFreeFireOrder(data,{customerId:id,customerName:[u.first_name,u.last_name].filter(Boolean).join(" "),uid:req.body?.uid,packageId:pkg.id,packageName:pkg.name,price:pkg.price}),pkg);await saveData();await ensureOrderStatusMessage(order,id);return res.status(201).json({ok:true,order:{id:order.id,status:order.status,price:order.price}});}catch(e){return res.status(400).json({ok:false,error:e.message});}});
// Native customer checkout uses a server-side credit reservation. Do not
// discard an ambiguous write: that could allow the same credit to be spent again.
async function persistCustomerCreditCheckout(order,expected){
 let q;
 try{q=customerCredit.reserve(data,order,expected);}catch(e){data.orders=data.orders.filter(x=>x!==order);throw e;}
 if(!q.creditApplied){try{await saveData({strict:true});}catch(e){data.orders=data.orders.filter(x=>x!==order);throw e;}return q;}
 if(q.cashDue===0){
  Object.assign(order,{paymentStatus:'Verified',paymentMethod:'Customer Credit',paymentVerifiedAt:new Date().toISOString(),paymentVerifiedBy:'Customer Credit',paymentVerificationSource:'Customer Credit'});
  customerPaymentNotice.mark(order);
  if(serviceDelivery.paid(order)){}else if(order.orderType==='Subscription')order.status='Awaiting Stock';
  recordOrderEvent(order,'CUSTOMER_CREDIT_FULL_PAYMENT',order.customerId,{creditApplied:q.creditApplied});
 }
 customerCredit.markPending(order);
 try{await saveData({strict:true});}catch(e){throw Error('Credit checkout persistence uncertain. Contact Admin with Order ID '+order.id+' before paying or retrying.');}
 customerCredit.finish(order);
 return q;
}
function canIssueCustomerCredit(order){try{return !customerCredit.isPending(order)&&!customerCredit.sourceError(data,order);}catch{return false;}}
const creditAdminQuotes=new Map();
async function openCustomerCreditReview(ctx,action,oid){
 if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 if(!oid)return ctx.reply('Usage: /customercredit ORDER_ID\nFor an expired unpaid credit reservation: /customercredit release ORDER_ID');
 let order;try{order=customerCredit.findOrder(data,oid);}catch(e){return ctx.reply(e.message);}if(!order)return ctx.reply('Order not found or ambiguous.');
 oid=order.id;
 try{if(action==='issue'){const reason=customerCredit.sourceError(data,order);if(reason)throw Error(reason);}else if(!order.customerCredit||order.customerCreditReleasedAt||order.paymentStatus!=='Expired')throw Error('No expired credit reservation to release.');}catch(e){return ctx.reply(e.message);}
 const token=require('node:crypto').randomBytes(8).toString('hex');
 creditAdminQuotes.set(String(ctx.from.id),{token,action,oid,price:order.price,transactionId:order.transactionId,customerId:order.customerId,expires:Date.now()+300000});
 return ctx.reply((action==='issue'?'CANCEL & CREDIT VERIFIED PAYMENT':'RELEASE EXPIRED CREDIT RESERVATION')+'\nOrder: '+oid+'\nCustomer: '+String(order.customerName||order.customerId)+'\n'+(action==='issue'?'Credit: ৳'+Number(order.price).toFixed(2)+'\nConfirm no product was delivered and no refund was paid.':'Confirm no new cash was received for this expired order. The old payment instruction will no longer be valid.')+'\nOriginal financial history is retained.',{reply_markup:{inline_keyboard:[[{text:'CONFIRM',callback_data:'ccredit:confirm:'+token}]]}});
}
bot.command('customercredit',async ctx=>{const args=String(ctx.message?.text||'').trim().split(/\s+/),action=args[1]==='release'?'release':'issue';return openCustomerCreditReview(ctx,action,args[action==='release'?2:1]);});
bot.action(/^ccredit:open:([A-Za-z0-9-]{1,45})$/,async ctx=>{await ctx.answerCbQuery();return openCustomerCreditReview(ctx,'issue',ctx.match[1]);});
bot.action(/^ccredit:confirm:([a-f0-9]{16})$/,async ctx=>{
 await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const key=String(ctx.from.id),q=creditAdminQuotes.get(key);if(!q||q.token!==ctx.match[1]||q.expires<Date.now())return ctx.reply('Confirmation expired. Reopen /customercredit.');
 creditAdminQuotes.delete(key);
 const o=(data.orders||[]).find(x=>x.id===q.oid);if(!o||o.price!==q.price||o.transactionId!==q.transactionId||o.customerId!==q.customerId||customerCredit.isPending(o))return ctx.reply('Order changed or saving. Review again.');
 try{
  if(q.action==='issue')customerCredit.issue(data,o,key);else customerCredit.release(data,o,key);
  customerCredit.markPending(o);
  await saveData({strict:true});customerCredit.finish(o);
 }catch(e){return ctx.reply('Credit not confirmed: '+e.message+' — if saving failed, check the order before retrying.');}
 try{await ensureOrderStatusMessage(o,o.customerId);await syncOrderTelegramMessages(o);await bot.telegram.sendMessage(Number(o.customerId),'Customer payment credit updated. Available credit: ৳'+customerCredit.available(data,o.customerId).toFixed(2)+'. Open the product store to use it.');}catch{}
 return ctx.reply('Credit updated · '+o.id+'\nAvailable credit: ৳'+customerCredit.available(data,o.customerId).toFixed(2));
});
async function createNativeFreeFireCheckout(u,body){
 const reply=(status,body)=>({status,body}),id=String(u.id);
 if(resellerAccess.role(data,id,ADMIN_IDS.has(id))!=="customer")return reply(403,{ok:false,error:"Customer account required"});
 const pkg=topup.list(data).find(x=>x.id===String(body?.packageId));
 if(!pkg||Number(body.quotedPrice)!==Number(pkg.price)||body.quotedPackage!==topup.fingerprint(pkg))return reply(409,{ok:false,error:"Package or price changed. Reopen /ff."});
 try{
  const order=topup.snapshot(domain.createFreeFireOrder(data,{customerId:id,customerName:[u.first_name,u.last_name].filter(Boolean).join(" "),deferUid:true,packageId:pkg.id,packageName:pkg.name,price:pkg.price}),pkg);
  Object.assign(order,{source:"customer_telegram",deliveryMode:"Manual",paymentMethodAuto:true,paymentExpiresAt:new Date(unpaidCheckout.deadline(order)).toISOString()});
  const creditQuote=await persistCustomerCreditCheckout(order,body.expectedCredit);
  try{await ensureOrderStatusMessage(order,id);}catch(e){console.error("Free Fire checkout status notification failed",order.id);}
  if(order.paymentStatus==='Verified'){try{await notifyAdminPaymentReview(order);}catch{}kickCustomerDelivery(order);}
  return reply(201,{ok:true,order:{id:order.id,status:order.status,price:order.price,orderType:order.orderType,paymentStatus:order.paymentStatus,...creditQuote}});
 }catch(e){return reply(400,{ok:false,error:e.message});}
}
const nativeFreeFireUidLocks=new Set();
async function submitNativeFreeFireUid(u,orderId,uid){
 const reply=(status,body)=>({status,body}),id=String(u.id);
 if(resellerAccess.role(data,id,ADMIN_IDS.has(id))!=="customer")return reply(403,{ok:false,error:"Customer account required"});
 const order=(data.orders||[]).find(o=>o.id===orderId&&String(o.customerId)===id&&!o.resellerId);
 if(!order||customerCredit.isPending(order)||!customerCredit.valid(data,order)||!topup.awaitingUid(order)||nativeFreeFireUidLocks.has(orderId))return reply(409,{ok:false,error:"Order is not awaiting your Player UID."});
 nativeFreeFireUidLocks.add(orderId);
 const item=order.items[0],old={...order,history:order.history?[...order.history]:undefined},oldItem={...item};
 try{
  topup.attachPaidUid(order,id,uid);recordOrderEvent(order,"FREE_FIRE_UID_SUBMITTED",id,{uid:order.uid});
  try{await saveData({strict:true});}catch(e){for(const k of Object.keys(order))delete order[k];Object.assign(order,old);for(const k of Object.keys(item))delete item[k];Object.assign(item,oldItem);throw e;}
  try{await ensureOrderStatusMessage(order,id);await notifyAdminPaymentReview(order);await syncOrderTelegramMessages(order);}catch(e){console.error("Free Fire UID status sync failed",order.id);}
  for(const adminId of ADMIN_IDS){try{const sent=await adminTopics.telegram('orders',bot.telegram).callApi('sendRichMessage',{chat_id:Number(adminId),rich_message:{html:topupDeliveryHtml(order)}});domain.trackTelegramMessage(order,{chatId:sent.chat.id,messageId:sent.message_id,kind:'admin_topup_delivery'});}catch(e){console.error("Free Fire UID admin notification failed",order.id);}}
  await saveData();
  return reply(200,{ok:true});
 }catch(e){return reply(409,{ok:false,error:e.message});}finally{nativeFreeFireUidLocks.delete(orderId);}
}
async function createCustomerCheckout(u,body,{native=false}={}){const reply=(status,body)=>({status,body});

 const id=String(u.id);if(ADMIN_IDS.has(id)||resellerAccess.enabled(data.resellers?.[id]))return reply(403,{ok:false,error:"Customer account required for this flow"});
 try{
  const product=portalCatalog().find(p=>String(p.id)===String(body?.productId)&&p.active!==false);
  if(!product)throw Error("This product is unavailable. Please refresh the catalogue.");
  if(native&&(!body.expectedQuote||customerRichCheckout.quote(product)!==body.expectedQuote))throw Error("Package or price changed. Open the product again.");
  if(/free\s*fire/i.test(product.name))throw Error("Use the Free Fire UID top-up flow for this product.");
  if(!Number.isFinite(Number(product.price))||Number(product.price)<=0)throw Error("This product is not available for direct purchase yet. Please contact support.");
  const quantity=Number(body?.quantity||1),target=serviceDelivery.target(product,body?.serviceTarget,quantity);
  const order=domain.createCustomerSubscriptionOrder(data,{customerId:id,customerName:[u.first_name,u.last_name].filter(Boolean).join(" "),product:(String(product.category||"").toLowerCase().includes("vpn")?"VPN":product.name),productId:product.id,packageName:(String(product.category||"").toLowerCase().includes("vpn")?`${product.name} · ${product.package||product.duration||"Standard"}`:(product.package||product.duration||"Standard")),durationDays:product.durationDays,quantity,priceEach:Number(product.price)});
  serviceDelivery.attach(order,product,target);if(product.manualOnly===true)order.deliveryMode='Manual';order.paymentMethodAuto=true;
  if(native){order.source="customer_telegram";order.deliveryMode=(product.manualOnly===true||serviceDelivery.manual(order))?"Manual":"Auto";order.paymentExpiresAt=new Date(unpaidCheckout.deadline(order)).toISOString();}
  const creditQuote=native?await persistCustomerCreditCheckout(order,body.expectedCredit):null;
  if(!native){try{await saveData({strict:true});}catch(e){data.orders=data.orders.filter(x=>x!==order);throw e;}}await ensureOrderStatusMessage(order,id);
  // Keep the unpaid checkout as a payment reference only. Admin fulfillment notice is sent after verification.
  if(order.paymentStatus==='Verified'){try{await notifyAdminPaymentReview(order);}catch{}kickCustomerDelivery(order);}
  return reply(201,{ok:true,order:{id:order.id,status:order.status,price:order.price,quantity:order.quantity,paymentStatus:order.paymentStatus,...(creditQuote||{})}});
 }catch(e){return reply(400,{ok:false,error:e.message});}
}
app.post("/api/customer/subscription-orders",async(req,res)=>{
 const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});
 const result=await createCustomerCheckout(u,req.body);return res.status(result.status).json(result.body);
});
app.get("/api/payment-instructions",(_req,res)=>res.json({ok:true,methods:paymentNumbers()}));
async function submitCustomerCheckoutPayment(u,orderId,body){const reply=(status,body)=>({status,body});const id=String(u.id);if(ADMIN_IDS.has(id)||resellerAccess.enabled(data.resellers?.[id]))return reply(403,{ok:false,error:"Customer account required"});const order=(data.orders||[]).find(x=>x.id===orderId&&!x.resellerId&&String(x.customerId)===id);if(!order)return reply(404,{ok:false,error:"Order not found"});if(order.isTest||order.sandbox)return reply(409,{ok:false,error:"Test orders cannot submit real payments"});if(customerCredit.isPending(order)||!customerCredit.valid(data,order))return reply(409,{ok:false,error:"Credit allocation needs Admin review. Do not pay again."});const lateClaim=body?.latePaymentClaim===true&&unpaidCheckout.lateClaimable(order);if(["Rejected","Cancelled","Canceled","Refunded","Expired"].includes(order.status)&&!lateClaim)return reply(409,{ok:false,error:"Order is closed. If you already paid, contact support with the Order ID and original Transaction ID. Do not pay again."});if(order.paymentStatus==="Verified"||order.status==="Completed")return reply(409,{ok:false,error:"Payment is already verified"});if(order.paymentStatus==="Pending Verification")return reply(409,{ok:false,error:"Payment is already awaiting Admin verification"});const transactionId=String(body?.transactionId||"").trim().toUpperCase();if(!/^[A-Z0-9]{5,80}$/.test(transactionId))return reply(400,{ok:false,error:"Enter a valid Transaction ID"});if((data.orders||[]).some(x=>String(x.transactionId||"").toLowerCase()===transactionId.toLowerCase())||(data.dueClearanceRequests||[]).some(x=>String(x.transactionId||"").trim().toLowerCase()===transactionId.toLowerCase())||smsActivity.transactionUsed(data,transactionId))return reply(409,{ok:false,error:"This Transaction ID has already been submitted"});if(lateClaim&&!unpaidCheckout.reopenForPaymentClaim(data,order,id))return reply(409,{ok:false,error:"Late payment claim requires review. Contact support; do not pay again."});order.paymentMethodAuto=true;delete order.paymentMethod;order.transactionId=transactionId;order.paymentStatus="Pending Verification";order.paymentSubmittedAt=new Date().toISOString();order.status=order.status==="Pending Purchase"?"Pending Payment Verification":order.status;recordOrderEvent(order,"PAYMENT_SUBMITTED",id,{transactionId,methodDetection:"SMS receipt"});let deferred=null;try{deferred=reconcileDeferredCustomerPayment(order);}catch(e){console.error('Deferred SMS match failed',order.id);}try{await saveData({strict:true});}catch(e){return reply(503,{ok:false,error:'Payment submission persistence unavailable; contact support before retrying'});}try{await ensureOrderStatusMessage(order,id);await notifyAdminPaymentReview(order);await syncOrderTelegramMessages(order);if(deferred)await syncSmsManualReview(deferred);}catch(e){console.error('Payment submission notification failed',order.id);}kickCustomerDelivery(order);return reply(202,{ok:true,order:{id:order.id,paymentStatus:order.paymentStatus,paymentMethod:order.paymentMethod||null}});}
app.post("/api/customer/orders/:id/payment",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});const result=await submitCustomerCheckoutPayment(u,req.params.id,req.body);return res.status(result.status).json(result.body);});
bot.action(/^pay(verify|reject):([A-Za-z0-9-]+)$/,(async ctx=>{await ctx.answerCbQuery();if(!isAdmin(ctx))return ctx.reply("Admin only");const [,decision,id]=ctx.match;const order=(data.orders||[]).find(x=>x.id===id);if(!order)return ctx.reply("Order not found");if(ctx.callbackQuery?.message?.chat?.id&&ctx.callbackQuery?.message?.message_id)domain.trackTelegramMessage(order,{chatId:ctx.callbackQuery.message.chat.id,messageId:ctx.callbackQuery.message.message_id,kind:'admin_payment_review'});if(order.paymentStatus!=="Pending Verification"){await syncOrderTelegramMessages(order);return;} if(decision==="verify"){try{smsActivity.assertUnusedPayment(data,order,"customer_order");}catch(e){return ctx.reply(e.message);}} order.paymentStatus=decision==="verify"?"Verified":"Rejected";order.paymentVerifiedAt=new Date().toISOString();order.paymentVerifiedBy=String(ctx.from.id);if(decision==="verify"){if(serviceDelivery.paid(order)){}else if(order.orderType==="Subscription")order.status="Awaiting Stock";else if(order.status==="Pending Payment Verification"||order.status==="Pending Purchase"||order.status==="Rejected")order.status="Accepted";}else order.status="Rejected";customerPaymentNotice.mark(order);await saveData({strict:true});await ensureOrderStatusMessage(order,order.customerId||order.resellerId);await syncOrderTelegramMessages(order);kickCustomerDelivery(order);return;}));
const topupCompletionLocks=new Set();
async function completeTopup(order){
 if(!order||order.orderType!=='Free Fire Top-up')throw Error('Free Fire order not found');
 if(order.adminHold)throw Error('Order is on hold. Resume before delivery.');
 if(customerCredit.isPending(order)||!customerCredit.valid(data,order))throw Error('Credit allocation needs Admin review.');
 if(order.paymentStatus!=='Verified'&&!(order.resellerId&&order.paymentStatus==='Due'&&(data.ledger||[]).some(l=>l.orderId===order.id&&String(l.resellerId)===String(order.resellerId)&&l.type==='SALE_DUE')))throw Error('Verify payment or approved reseller credit first.');
 if(['Rejected','Cancelled','Canceled','Refunded'].includes(order.status))throw Error('Order is closed.');
 if(order.uidAfterPayment&&(!topup.validUid(order.uid)||order.items?.[0]?.uid!==order.uid))throw Error('Customer must submit Player UID after verified payment.');
 if(topupCompletionLocks.has(order.id))throw Error('Completion is in progress.');
 topupCompletionLocks.add(order.id);
 try{
  let item=order.items?.[0];if(!item)throw Error('Order item missing.');
  if(order.purchaseStatus!=='Completed'){
   const before={...order},old={...item};domain.markFreeFirePurchaseCompleted(order,item.id);
   try{await saveData({strict:true});}catch(e){for(const k of Object.keys(order))delete order[k];Object.assign(order,before);for(const k of Object.keys(item))delete item[k];Object.assign(item,old);throw e;}
  }
  if(!item.customerNotifiedAt){
   try{const sent=await bot.telegram.sendMessage(Number(order.resellerId||order.customerId),'<b>🎮 FREE FIRE · TOP-UP COMPLETED</b>\nOrder: <code>'+esc(order.id)+'</code>\nUID: <code>'+esc(order.uid)+'</code>\nPackage: '+esc(order.packageName)+'\nDelivered: '+esc(topup.delivery({name:order.packageName,quantity:order.deliveryQuantity,unit:order.deliveryUnit,category:order.packageCategory})),{parse_mode:'HTML'});domain.trackTelegramMessage(item,{chatId:sent.chat.id,messageId:sent.message_id,kind:'topup_delivery'});item.customerNotifiedAt=new Date().toISOString();await saveData({strict:true});}
   catch(e){console.error('Top-up completion notice failed',order.id,e.message);try{await syncOrderTelegramMessages(order);}catch{}return {notified:false};}
  }
  try{await syncOrderTelegramMessages(order);}catch(e){console.error('Top-up status sync failed',order.id,e.message);}
  return {notified:true};
 }finally{topupCompletionLocks.delete(order.id);}
}
app.post("/api/admin/freefire/:id/purchase-complete",async(req,res)=>{if(!adminAuth(req,res))return;const order=(data.orders||[]).find(x=>x.id===req.params.id&&x.orderType==="Free Fire Top-up");if(!order)return res.status(404).json({ok:false,error:"Free Fire order not found"});try{const result=await completeTopup(order);return res.json({ok:true,order:{id:order.id,status:order.status},...result});}catch(e){return res.status(409).json({ok:false,error:e.message});}});
bot.action(/^ffdone:(ask|yes):([A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx)||ctx.chat?.type!=='private')return;const o=(data.orders||[]).find(x=>x.id===ctx.match[2]&&x.orderType==='Free Fire Top-up');if(!o)return ctx.reply('Top-up order not found.');if(ctx.match[1]==='ask'){if(topup.deliveryState(o)!=='ready')return ctx.reply('Order is no longer awaiting top-up. Open /topuporders to refresh.');return ctx.reply('Confirm only AFTER purchasing the exact package for UID '+o.uid+' · '+o.packageName,{reply_markup:{inline_keyboard:[[{text:'CONFIRM PURCHASED',callback_data:'ffdone:yes:'+o.id}]]}});}try{const result=await completeTopup(o);return ctx.reply('✅ Top-up marked completed · '+o.id+(result.notified?' · notification sent':' · notification failed; retry from Admin Orders'));}catch(e){return ctx.reply(e.message);}});

app.get('/api/admin/freefire/packages',(req,res)=>{if(!adminAuth(req,res))return;res.json({ok:true,items:topup.list(data,true),categories:topup.groupNames(data)});});
async function saveTopupPackage(body,id){
 const p=topup.prepare(data,body,id),previous=data.settings.freeFirePackages||[];
 data.settings.freeFirePackages=id?previous.map(x=>x.id===id?p:x):[...previous,p];
 try{await saveData({strict:true});}catch(e){data.settings.freeFirePackages=previous;throw e;}console.info('TOPUP_PACKAGE_SAVED',JSON.stringify({active:p.active,category:p.category,packageCount:topup.list(data).length}));return p;
}
app.post("/api/admin/freefire/packages",async(req,res)=>{if(!adminAuth(req,res))return;try{const item=await saveTopupPackage(req.body||{});return res.status(201).json({ok:true,item});}catch(e){return res.status(400).json({ok:false,error:e.message});}});
app.patch('/api/admin/freefire/packages/:id',async(req,res)=>{if(!adminAuth(req,res))return;try{const item=await saveTopupPackage(req.body||{},req.params.id);return res.json({ok:true,item});}catch(e){return res.status(400).json({ok:false,error:e.message});}});
async function topupAdminMenu(ctx){
 if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const rows=topup.list(data,true).map(p=>'<tr><td><b>'+esc(p.name)+'</b><br/><small>'+esc(p.category)+' · '+esc(topup.delivery(p))+'</small></td><td>৳'+p.price+'</td><td>'+(p.active?'ACTIVE':'OFF')+'</td></tr>').join('');
 await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:'<h2>🎮 FREE FIRE · TOP-UP PACKAGES</h2><p>UID delivery · no account stock or password.</p><table bordered compact><tr><th>PACKAGE</th><th>PRICE</th><th>STATUS</th></tr>'+rows+'</table><p>Open the Admin Dashboard → Top-up Packages to add categories, packages, prices and delivery quantities.</p>'}}).catch(()=>{});
 if(process.env.WEB_APP_URL)return ctx.reply('Manage categories & packages / verified orders',Markup.inlineKeyboard([[Markup.button.callback('🎮 TOP-UP DELIVERY QUEUE','ffqueue:1')],[Markup.button.webApp('OPEN TOP-UP PACKAGES',process.env.WEB_APP_URL+(process.env.WEB_APP_URL.includes('?')?'&':'?')+'open=topup')]]));
}
async function topupOrdersMenu(ctx){
 if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const queue=topup.deliveryQueue(data),pages=Math.max(1,Math.ceil(queue.length/8));
 const requested=Number(ctx.match?.[1]||String(ctx.message?.text||'').split(/\s+/)[1]||1),page=Math.min(pages,Math.max(1,Number.isFinite(requested)?Math.floor(requested):1));
 await ctx.reply('🎮 FREE FIRE · DELIVERY QUEUE\nVerified orders / pending customer notifications: '+queue.length+' · Page '+page+'/'+pages+(queue.length?'':'\nNo pending deliveries.'),{reply_markup:{inline_keyboard:[...(page>1?[[{text:'‹ Previous',callback_data:'ffqueue:'+(page-1)}]]:[]),...(page<pages?[[{text:'Next ›',callback_data:'ffqueue:'+(page+1)}]]:[]),[{text:'↻ Refresh',callback_data:'ffqueue:'+page}]]}});
 for(const order of queue.slice((page-1)*8,page*8)){
  try{const sent=await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:topupDeliveryHtml(order)}});domain.trackTelegramMessage(order,{chatId:sent.chat.id,messageId:sent.message_id,kind:'admin_topup_delivery'});}
  catch(e){await ctx.reply('Order: '+order.id+'\nUID: '+order.uid+'\nPackage: '+order.packageName+'\nPayment: '+order.paymentStatus,{reply_markup:{inline_keyboard:[[{text:topup.deliveryState(order)==='ready'?'CONFIRM DELIVERY':'RETRY NOTIFICATION',callback_data:'ffdone:'+(topup.deliveryState(order)==='ready'?'ask':'yes')+':'+order.id}]]}});}
 }
 await saveData();
}
const serviceLocks=new Set();
function serviceOrderHtml(o){
 const state=serviceDelivery.state(o),action=state==='ready'?'<tg-button-row><tg-button type="callback_data" style="success" data="svc:ask:'+esc(o.id)+'">CONFIRM DELIVERY</tg-button></tg-button-row>':state==='notify'?'<tg-button-row><tg-button type="callback_data" data="svc:yes:'+esc(o.id)+'">RETRY NOTIFICATION</tg-button></tg-button-row>':'';
 return '<h2>⛟ SERVICE DELIVERY</h2><table bordered compact><tr><th>ORDER</th><td><code>'+esc(o.id)+'</code></td></tr><tr><th>PRODUCT</th><td>'+esc(o.product)+'</td></tr><tr><th>PACKAGE</th><td>'+esc(o.packageName)+'</td></tr><tr><th>TYPE</th><td>'+esc(serviceDelivery.TYPES[o.fulfillmentType])+'</td></tr><tr><th>CUSTOMER ACCOUNT / UID</th><td><code>'+esc(o.serviceTarget)+'</code></td></tr><tr><th>PAYMENT</th><td>'+esc(o.paymentStatus)+' · ৳'+esc(o.price)+'</td></tr><tr><th>STATUS</th><td>'+esc(o.status)+'</td></tr></table>'+action;
}
async function completeService(o,actor){
 if(!o||!['ready','notify','done'].includes(serviceDelivery.state(o)))throw Error('Verified or authorized reseller service order required.');
 if(serviceLocks.has(o.id))throw Error('Delivery confirmation in progress.');serviceLocks.add(o.id);
 try{
  const item=o.items[0];
  if(serviceDelivery.state(o)==='ready'){
   const before={...o},old={...item};
   serviceDelivery.complete(o,dhakaToday(),actor);
   try{await saveData({strict:true});}catch(e){Object.keys(o).forEach(k=>delete o[k]);Object.assign(o,before);Object.keys(item).forEach(k=>delete item[k]);Object.assign(item,old);throw e;}
  }
  if(!item.customerNotifiedAt){
   try{await bot.telegram.sendMessage(Number(o.customerId),'✅ '+o.product+' · DELIVERY COMPLETED\nOrder: '+o.id+'\nPackage: '+o.packageName+'\n'+(o.fulfillmentType==='invite'?'Invitation sent. Check your email and accept the invitation.':o.fulfillmentType==='activation'?'Activation completed. Check your account.':'Top-up completed. Check your account.')+'\nValidity until: '+item.customerExpiry);item.customerNotifiedAt=new Date().toISOString();await saveData({strict:true});}
   catch(e){console.error('Service notification failed',o.id,e.message);}
  }
  await syncOrderTelegramMessages(o).catch(e=>console.warn('Service order sync failed',o.id,e.message));
  return {notified:!!item.customerNotifiedAt,status:o.status};
 }finally{serviceLocks.delete(o.id);}
}
async function serviceOrdersMenu(ctx){
 if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 const rows=(data.orders||[]).filter(o=>['ready','notify'].includes(serviceDelivery.state(o))),pages=Math.max(1,Math.ceil(rows.length/8)),page=Math.min(pages,Math.max(1,Number(ctx.match?.[1])||1));
 await ctx.reply('⛟ SERVICE DELIVERY QUEUE · '+rows.length+' order(s) · Page '+page+'/'+pages,Markup.inlineKeyboard([[...(page>1?[Markup.button.callback('‹ Previous','svcq:'+(page-1))]:[]),Markup.button.callback('Refresh','svcq:'+page),...(page<pages?[Markup.button.callback('Next ›','svcq:'+(page+1))]:[])]]));
 for(const o of rows.slice((page-1)*8,page*8)){
  try{const sent=await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:serviceOrderHtml(o)}});domain.trackTelegramMessage(o,{chatId:sent.chat.id,messageId:sent.message_id,kind:'admin_service_delivery'});}
  catch(e){await ctx.reply(o.id+' · '+o.product+' · '+o.packageName+'\nAccount / UID: '+o.serviceTarget,Markup.inlineKeyboard([[Markup.button.callback(serviceDelivery.state(o)==='ready'?'CONFIRM DELIVERY':'RETRY NOTIFICATION','svc:'+(serviceDelivery.state(o)==='ready'?'ask':'yes')+':'+o.id)]]));}
 }await saveData();
}
bot.command('serviceorders',serviceOrdersMenu);
bot.action(/^svcq:(\d+)$/,async ctx=>{await ctx.answerCbQuery();return serviceOrdersMenu(ctx);});
bot.action(/^svc:(ask|yes):([A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;const o=(data.orders||[]).find(x=>x.id===ctx.match[2]);if(ctx.match[1]==='ask'){if(serviceDelivery.state(o)!=='ready')return ctx.reply('Order is not awaiting delivery.');return ctx.reply('Confirm only after completing '+o.product+' · '+o.packageName+' for '+o.serviceTarget,Markup.inlineKeyboard([[Markup.button.callback('CONFIRM COMPLETED','svc:yes:'+o.id)]]));}try{const r=await completeService(o,ctx.from.id);return ctx.reply('✅ Completed · '+(r.notified?'Customer notified':'Notification pending; retry /serviceorders'));}catch(e){return ctx.reply(e.message);}});
app.post('/api/admin/services/:id/complete',async(req,res)=>{if(!adminAuth(req,res))return;try{const o=(data.orders||[]).find(x=>x.id===req.params.id);return res.json({ok:true,...await completeService(o,webUser(req).id)});}catch(e){return res.status(409).json({ok:false,error:e.message});}});
bot.command('topuporders',topupOrdersMenu);
bot.action(/^ffqueue:(\d+)$/,async ctx=>{await ctx.answerCbQuery();return topupOrdersMenu(ctx);});
bot.command('topup',topupAdminMenu);
bot.hears('🎮 TOP-UP PACKAGES',topupAdminMenu);

function clientSafeOrder(order,admin=false,includeCustomerDelivery=false){if(!order)return order;if(admin)return order;const copy={...order};delete copy.resellerId;delete copy.extraDaysRequired;if(copy.paymentTransfer){const t=copy.paymentTransfer;copy.paymentTransfer={sourceId:t.sourceId,targetId:t.targetId,applied:t.applied,remainingOrderDue:t.remainingOrderDue,unappliedPayment:t.unappliedPayment};}copy.items=(order.items||[]).map(item=>{const row={...item};if(item.profileReleasedAt||item.status!=='Completed'||!includeCustomerDelivery){delete row.delivery;delete row.pin;}const canViewDelivery=includeCustomerDelivery&&!item.profileReleasedAt&&item.status==='Completed'&&item.accountEmail&&item.accountPassword;if(canViewDelivery){row.delivery={product:item.product||order.product||'Digital Service',packageName:item.packageName||order.packageName||'Standard',email:item.accountEmail,password:item.accountPassword,profile:item.profileName||item.profile||'N/A',pin:item.pin||'N/A',customerExpiry:item.customerExpiry||null,orderNumber:order.id,amount:Number(item.price||order.price||0),deliveredAt:item.deliveredAt||null};}if(spotifyStock.isSpotify(item.product||order.product)){delete row.profile;delete row.profileName;delete row.pin;if(row.delivery){delete row.delivery.profile;delete row.delivery.pin;}}for(const key of ["extraDaysRequired","accountPassword","accountEmail","stockId","stockProfileId","directDelivery","deliverySnapshot","deliveryAttempt"])delete row[key];return row;});return copy;}
app.get("/api/order-search",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});const id=String(u.id),admin=ADMIN_IDS.has(id),r=data.resellers?.[id];const owned=admin?(data.orders||[]):resellerAccess.enabled(r)?customerDelivery.ownOrders(data,id,true):domain.customerOwnOrders(data,id).filter(o=>!o.resellerId);const q=String(req.query.q||"").trim().toLowerCase();const unified=require("./lib/unified-order-search");const items=unified.search(owned,unified.youtubeOrders(data,id,admin),q).slice().reverse().map(o=>clientSafeOrder(o,admin));res.set("Cache-Control","no-store");res.json({ok:true,role:resellerAccess.role(data,id,admin),items});});
app.get("/api/me/orders",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});const id=String(u.id),admin=ADMIN_IDS.has(id),r=data.resellers?.[id];let rows=admin?(data.orders||[]):resellerAccess.enabled(r)?customerDelivery.ownOrders(data,id,true):domain.customerOwnOrders(data,id).filter(o=>!o.resellerId);res.json({ok:true,items:rows.map(o=>{const safeOrder=clientSafeOrder(o,admin,!admin&&!o.resellerId);return {...safeOrder,history:(o.history||[]).map(h=>({action:h.action,details:admin?h.details:undefined,at:h.at})),items:(safeOrder.items||[]).map((i,n)=>({...i,history:(o.items?.[n]?.history||[]).map(h=>({action:h.action,at:h.at}))}))}})});});
app.get("/api/me/profiles",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});const id=String(u.id),admin=ADMIN_IDS.has(id),r=data.resellers?.[id],out=[];for(const st of stocks.filter(st=>!direct.vpn(st.product,data)))for(const p of st.profiles||[])if(admin||String(p.customerId)===id||(resellerAccess.enabled(r)&&String(p.resellerId)===id)){const row={stockId:st.id,product:st.product,profile:p.profile,customerExpiry:p.customerExpiry,status:p.active===false?"Unlinked":"Linked"};if(admin){row.extraDaysRequired=p.extraDaysRequired;row.accountEmail=st.email;row.accountPassword=st.password;}out.push(row);}res.json({ok:true,items:out});});
app.post("/api/support/tickets",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});const {subject,details,orderId,attachment}=req.body||{};if(!String(subject||"").trim()||!String(details||"").trim())return res.status(400).json({ok:false,error:"Subject and details are required"});const suppliedOrder=String(orderId||"").trim(),linkedOrder=suppliedOrder?supportLinks.ownedOrder(data,suppliedOrder,u.id):null;if(suppliedOrder&&!linkedOrder)return res.status(400).json({ok:false,error:"Select your own valid Order ID"});let savedAttachment=null;if(attachment){const m=String(attachment.data||"").match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);if(!m)return res.status(400).json({ok:false,error:"Only JPG, PNG or WEBP screenshots are allowed"});const bytes=Buffer.from(m[2],"base64");if(bytes.length>3*1024*1024)return res.status(413).json({ok:false,error:"Screenshot must be 3MB or smaller"});const dir=path.join(__dirname,"PrivateUploads");fs.mkdirSync(dir,{recursive:true,mode:0o700});const ext=m[1]==="image/jpeg"?"jpg":m[1].split("/")[1];const file=`${Date.now()}-${crypto.randomBytes(5).toString("hex")}.${ext}`;fs.writeFileSync(path.join(dir,file),bytes,{mode:0o600});savedAttachment={file,mime:m[1],size:bytes.length};}const ticket={id:`EH-${String(data.nextTicketId++).padStart(5,"0")}`,customerId:String(u.id),customerName:[u.first_name,u.last_name].filter(Boolean).join(" "),orderId:linkedOrder?linkedOrder.id:"",subject:String(subject).slice(0,120),issue:String(details).slice(0,4000),status:"Open",messages:[{id:`MSG-${Date.now()}-initial`,senderRole:"customer",senderId:String(u.id),senderName:[u.first_name,u.last_name].filter(Boolean).join(" "),message:String(details).slice(0,4000),createdAt:new Date().toISOString()}],statusHistory:[],createdAt:new Date().toISOString(),attachment:savedAttachment};data.tickets.push(ticket);saveData();for(const a of ADMIN_IDS){supportLinks.sendTicketNotice(adminTopics.telegram("support",bot.telegram),a,data,ticket,{heading:"NEW SUPPORT TICKET"}).catch(()=>console.warn("SUPPORT_NOTICE_SEND_FAILED",ticket.id));if(savedAttachment)adminTopics.telegram("support",bot.telegram).sendPhoto(Number(a),{source:path.join(__dirname,"PrivateUploads",savedAttachment.file)},{caption:`${ticket.id} · ${ticket.subject}`}).catch(()=>{});}res.status(201).json({ok:true,ticket:{id:ticket.id,status:ticket.status,attachment:Boolean(savedAttachment)}});});
app.get("/api/me/tickets/:id/attachment",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});const t=(data.tickets||[]).find(x=>x.id===req.params.id);if(!t?.attachment)return res.status(404).json({ok:false});if(!ADMIN_IDS.has(String(u.id))&&String(t.customerId)!==String(u.id))return res.status(403).json({ok:false});res.type(t.attachment.mime).sendFile(path.join(__dirname,"PrivateUploads",t.attachment.file));});
app.get("/api/admin/tickets/:id/attachment",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});const t=(data.tickets||[]).find(x=>x.id===req.params.id);if(!t?.attachment)return res.status(404).json({ok:false});res.type(t.attachment.mime).sendFile(path.join(__dirname,"PrivateUploads",t.attachment.file));});
app.post("/api/youtube/requests",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});const {type,emails,email,notes}=req.body||{};if(!["family","individual"].includes(type))return res.status(400).json({ok:false,error:"Invalid request type"});let items;try{items=youtubeRequests.createYoutubeItems({type,emails,email,notes,idPrefix:`YTI-${Date.now()}`});}catch(e){return res.status(400).json({ok:false,error:e.message});}const parent={id:newYoutubeRequestId(data),customerId:String(u.id),customerName:[u.first_name,u.last_name].filter(Boolean).join(" "),type,status:"Pending Review",items,createdAt:new Date().toISOString()};(data.youtubeRequests||=[]).push(parent);await saveData();const adminHtml=`<h2>▶️ YOUTUBE ${type.toUpperCase()} REQUEST</h2><table bordered compact><tr><th>REQUEST</th><td><code>${esc(parent.id)}</code></td></tr><tr><th>CUSTOMER</th><td>${esc(parent.customerName||parent.customerId)} · <code>${esc(parent.customerId)}</code></td></tr><tr><th>TYPE</th><td>${type==='family'?'FAMILY INVITE':'INDIVIDUAL'}</td></tr><tr><th>ITEMS</th><td>${items.length}</td></tr><tr><th>ITEM STATUS</th><td>${esc(youtubeStatusSummary(parent))}</td></tr></table><table bordered compact><tr><th>EMAIL</th><th>STATUS</th><th>ACTION</th></tr>${items.map((it,i)=>`<tr><td>${String(i+1).padStart(2,'0')} · <code>${esc(it.email)}</code></td><td>${esc(it.status)}</td><td><tg-button type="callback_data" style="primary" data="ytadm:item:${esc(parent.id)}:${esc(it.id)}">UPDATE</tg-button></td></tr>`).join('')}</table><tg-button-row><tg-button type="callback_data" style="primary" data="ytadm:req:${esc(parent.id)}">OPEN REQUEST</tg-button></tg-button-row>`;for(const a of ADMIN_IDS){try{const sent=await bot.telegram.callApi('sendRichMessage',{chat_id:Number(a),rich_message:{html:adminHtml}});domain.trackTelegramMessage(parent,{chatId:sent.chat.id,messageId:sent.message_id,kind:'youtube_admin_request'});}catch(e){console.error('YouTube Admin action notification failed:',parent.id,e.message);}}await saveData();res.status(201).json({ok:true,request:{id:parent.id,status:parent.status,itemCount:items.length}});});
function youtubeStatusPill(status){const value=String(status||'Pending Review');if(value==='Completed')return `<tg-button type="disabled" style="success">✓ COMPLETED</tg-button>`;if(value==='Cancelled'||value==='Rejected')return `<tg-button type="disabled" style="danger">✕ CANCELLED</tg-button>`;if(value==='Hold')return `<tg-button type="disabled">🟠 HOLD</tg-button>`;if(value==='Accepted')return `<tg-button type="disabled" style="success">✓ ACCEPTED</tg-button>`;if(value==='Processing')return `<tg-button type="disabled" style="primary">PROCESSING</tg-button>`;return `<tg-button type="disabled">${esc(value).toUpperCase()}</tg-button>`;}
function youtubeRequestStatusHtml(parent){
 const rows=(parent.items||[]).map((it,i)=>`<tr><td>${String(i+1).padStart(2,'0')} · <code>${esc(it.email)}</code></td><td align="center">${youtubeStatusPill(it.status)}</td></tr>`).join('');
 return `<h2>▶️ YOUTUBE REQUEST UPDATE</h2><table bordered compact><tr><th>REQUEST</th><td><code>${esc(parent.id)}</code></td></tr><tr><th>TYPE</th><td>${parent.type==='family'?'FAMILY INVITE':'INDIVIDUAL'}</td></tr><tr><th>OVERALL</th><td align="center">${youtubeStatusPill(parent.status||'Pending Review')}</td></tr></table><table bordered compact><tr><th>EMAIL</th><th>STATUS</th></tr>${rows}</table><p>Order status · EH Gameshop</p>`;
}
async function notifyYoutubeRequestOwner(parent){
 if(parent.resellerId)await youtubeFamilyInvites.refreshNotice(parent);
 if(data.resellers?.[String(parent.resellerId||parent.customerId)]?.channel==='whatsapp_only')return;
 const html=youtubeRequestStatusHtml(parent),refs=(parent.telegramMessages||[]).filter(x=>x.kind==='youtube_reseller_status');
 if(refs.length){await syncTrackedMessages({targets:[parent],filterRef:ref=>ref.kind==='youtube_reseller_status',telegram:bot.telegram,save:saveData,render:async()=>({rich:true,rich_message:{html}}),sendFallback:async ref=>bot.telegram.callApi('sendRichMessage',{chat_id:Number(ref.chatId),rich_message:{html}})});return;}
 try{const sent=await bot.telegram.callApi('sendRichMessage',{chat_id:Number(parent.resellerId||parent.customerId),rich_message:{html}});domain.trackTelegramMessage(parent,{chatId:sent.chat.id,messageId:sent.message_id,kind:'youtube_reseller_status'});await saveData();}catch(e){console.error('YouTube request status notification failed:',parent.id,e.message);}
}
function updateYoutubeParentStatus(parent){const rows=parent.items||[],done=rows.length&&rows.every(x=>['Completed','Cancelled'].includes(x.status));parent.status=done?(rows.some(x=>x.status==='Completed')?'Completed':'Cancelled'):rows.some(x=>x.status==='Hold')?'Hold':'In Progress';parent.updatedAt=new Date().toISOString();}
function youtubeItemEligibleForBulk(item){return youtubeAdminSelection.eligible(item);}
function youtubeStatusCounts(parent){const counts={};for(const item of parent.items||[]){const status=String(item.status||'Pending Review');counts[status]=(counts[status]||0)+1;}return counts;}
function youtubeStatusSummary(parent){const counts=youtubeStatusCounts(parent),order=['Pending Review','Accepted','Processing','Hold','Completed','Cancelled'];return order.filter(k=>counts[k]).map(k=>`${k}: ${counts[k]}`).join(' · ')||'No email items';}
function youtubeAdminRequestHtml(parent,adminId){
 const selected=youtubeAdminSelection.get(data.youtubeAdminSelections,`${adminId}:${parent.id}`,parent.items||[]);
 const items=parent.items||[];
 const eligibleItems=items.filter(youtubeItemEligibleForBulk),eligible=eligibleItems.length;
 const selectedEligible=eligibleItems.filter(x=>selected.has(x.id)).length;
 const allSelected=eligible>0&&selectedEligible===eligible;
 const rows=items.map((it,i)=>{const eligibleItem=youtubeItemEligibleForBulk(it),chosen=selected.has(it.id),status=String(it.status||'Pending Review');const mark=eligibleItem?`<tg-button type="callback_data" ${chosen?'style="success" ':''}data="ytadm:sel:${esc(parent.id)}:${esc(it.id)}">${chosen?'✓':'☐'}</tg-button>`:esc(status==='Cancelled'?'CANCELLED':status==='Completed'?'DONE':status.toUpperCase());return `<tr><td>${String(i+1).padStart(2,'0')}. <tg-button type="callback_data" style="link" data="ytadm:item:${esc(parent.id)}:${esc(it.id)}">${esc(it.email)}</tg-button></td><td align="center">${mark}</td></tr>`;}).join('');
 return `<h2>▶️ ADMIN · YOUTUBE REQUEST</h2><p><b>REQUEST</b> <code>${esc(parent.id)}</code><br/>${esc(parent.customerName||parent.resellerId||parent.customerId)} · ${parent.type==='family'?'FAMILY INVITE':'INDIVIDUAL'} · ${esc(parent.status||'Pending Review')}<br/>${esc(youtubeStatusSummary(parent))} · Selected: <b>${selectedEligible}</b> / ${eligible}</p><table compact>${rows}</table><p>Tap ☐ to select an email. Tap an email address to update just that one.</p><tg-button-row><tg-button type="callback_data" data="ytadm:bulk:all:${esc(parent.id)}">${allSelected?'DESELECT ALL':'SELECT ALL'} (${eligible})</tg-button><tg-button type="callback_data" style="success" data="ytadm:bulk:ask:${esc(parent.id)}:s">COMPLETE SELECTED (${selectedEligible})</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="success" data="ytadm:bulk:ask:${esc(parent.id)}:a">COMPLETE ALL (${eligible})</tg-button><tg-button type="callback_data" data="ytadm:bulk:clear:${esc(parent.id)}" style="link">CLEAR</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" data="ytadm:list" style="link">← ALL REQUESTS</tg-button></tg-button-row>`;
}
async function showYoutubeAdminRequest(ctx,parent){return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html:youtubeAdminRequestHtml(parent,ctx.from.id)}});}
function youtubeRequestBucket(p){const s=String(p?.status||'');return s==='Completed'?'Completed':s==='Cancelled'?'Cancelled':s==='Hold'?'Hold':'Pending';}
function youtubeOverviewCounts(list){const c={total:list.length,Pending:0,Completed:0,Cancelled:0,Hold:0,items:0};for(const p of list){c[youtubeRequestBucket(p)]++;c.items+=(p.items||[]).length;}return c;}
// All Requests = one flat list of individual email addresses. Each email is selected on its own, even when two emails belong to the same order.
const YOUTUBE_LIST_LIMIT=60;
const youtubeEmailSelectionKey=adminId=>`${adminId}:__emails__`;
function youtubeAllEmails(){const out=[];for(const p of (data.youtubeRequests||[]).slice().reverse())for(const it of (p.items||[]))out.push({id:`${p.id}:${it.id}`,status:it.status,parent:p,item:it});return out;}
function youtubeActionableEmails(){return youtubeAllEmails().filter(x=>youtubeItemEligibleForBulk(x));}
function youtubeEmailSelected(adminId){return youtubeAdminSelection.get(data.youtubeAdminSelections,youtubeEmailSelectionKey(adminId),youtubeAllEmails());}
function youtubeBulkTargets(adminId,mode){const sel=youtubeEmailSelected(adminId);return youtubeActionableEmails().filter(x=>mode==='a'||sel.has(x.id));}
function youtubeAdminRequestListHtml(adminId){
 const c=youtubeOverviewCounts(data.youtubeRequests||[]),actionable=youtubeActionableEmails(),selected=youtubeEmailSelected(adminId);
 const selectedCount=actionable.filter(x=>selected.has(x.id)).length,allSelected=actionable.length>0&&selectedCount===actionable.length;
 const rows=actionable.slice(0,YOUTUBE_LIST_LIMIT).map((x,i)=>{const chosen=selected.has(x.id);return `<tr><td>${String(i+1).padStart(2,'0')}. <tg-button type="callback_data" style="link" data="ytadm:item:${esc(x.parent.id)}:${esc(x.item.id)}">${esc(x.item.email)}</tg-button></td><td align="center"><tg-button type="callback_data" ${chosen?'style="success" ':''}data="ytadm:gs:${esc(x.parent.id)}:${esc(x.item.id)}">${chosen?'✓':'☐'}</tg-button></td></tr>`;}).join('');
 const list=rows?`<table compact>${rows}</table>`:'<p>No unfinished emails.</p>';
 const more=actionable.length>YOUTUBE_LIST_LIMIT?`<p>Showing the first ${YOUTUBE_LIST_LIMIT} of ${actionable.length} unfinished emails. Select All and Complete All cover every unfinished email.</p>`:'';
 return `<h2>⎚ YOUTUBE REQUESTS</h2><p>Requests: <b>${c.total}</b> · Pending ${c.Pending} · Completed ${c.Completed} · Cancelled ${c.Cancelled} · On Hold ${c.Hold}<br/>Unfinished emails: <b>${actionable.length}</b> · Selected: <b>${selectedCount}</b></p>${list}${more}<tg-button-row><tg-button type="callback_data" data="ytadm:gall">${allSelected?'DESELECT ALL':'SELECT ALL'} (${actionable.length})</tg-button><tg-button type="callback_data" data="ytadm:gclr">CLEAR SELECTION</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="success" data="ytadm:gask:s">COMPLETE SELECTED (${selectedCount})</tg-button><tg-button type="callback_data" style="success" data="ytadm:gask:a">COMPLETE ALL (${actionable.length})</tg-button></tg-button-row>`;
}
async function showYoutubeAdminList(ctx){try{return await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html:youtubeAdminRequestListHtml(ctx.from.id)}});}catch(e){if(/message is not modified/i.test(String(e?.message||e)))return;throw e;}}
// Admin helper: shows the Custom Emoji ID of any custom emoji in the command message or in the replied message.
// Admin helper: sends each colouring idea separately so you can see on your own phone what really renders.
bot.command('colortest',async ctx=>{if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 await ctx.reply('<b>COLOUR TEST 1/2 · ordinary message</b>\n<pre><code class="language-diff">+ 30/11/2026 ACTIVE\n- 20/11/2026 EXPIRED\n! 05/12/2026 HOLD</code></pre>\n🟢 30/11/2026   🟠 05/12/2026   🔴 20/11/2026\n<code>30/11/2026</code>',{parse_mode:'HTML'});
 const variants=[
  ['A · diff code block (block, own lines)','<pre><code class="language-diff">+ 30/11/2026 ACTIVE\n- 20/11/2026 EXPIRED</code></pre>'],
  ['B · highlight (mark) in text','<p>Expiry: <mark>30/11/2026</mark></p>'],
  ['C · highlight (mark) inside a table cell','<table compact><tr><td>email@gmail.com</td><td align="right"><mark>30/11/2026</mark></td></tr></table>'],
  ['D · coloured circle inside a table cell','<table compact><tr><td>email@gmail.com</td><td align="right">🟢 30/11/2026</td></tr><tr><td>other@gmail.com</td><td align="right">🔴 20/11/2026</td></tr></table>'],
  ['E · inline diff language inside stock date cell','<table compact><tr><td><code>sample@example.com</code></td><td align="right">ACTIVE</td></tr><tr><td><code>Sample password</code></td><td align="right"><code class="language-diff">+ 30/12/2026</code></td></tr></table>'],
  ['F · nested diff block inside stock date cell','<table compact><tr><td><code>sample@example.com</code></td><td align="right">ACTIVE</td></tr><tr><td><code>Sample password</code></td><td align="right"><pre><code class="language-diff">+ 30/12/2026</code></pre></td></tr></table>'],
  ['G · inline HTML color inside stock date cell','<table compact><tr><td><code>sample@example.com</code></td><td align="right">ACTIVE</td></tr><tr><td><code>Sample password</code></td><td align="right"><span style="color:#83ce95">30/12/2026</span></td></tr></table>'],
  ['H · inline math color (experimental)','<table compact><tr><td><code>sample@example.com</code></td><td align="right">ACTIVE</td></tr><tr><td><code>Sample password</code></td><td align="right"><tg-math>\\color{green}{\\mathrm{30/12/2026}}</tg-math></td></tr></table>']
 ];
 for(const [name,html] of variants){try{await bot.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:`<h2>COLOUR TEST 2/2 · ${name}</h2>${html}`}});}catch(e){await ctx.reply(`❌ ${name}\nTelegram refused it: ${String(e.message||e).slice(0,200)}`);}}
});
bot.command('emojiid',async ctx=>{if(!await requireAdmin(ctx))return;const read=m=>[...(m?.entities||[]),...(m?.caption_entities||[])].filter(e=>e.type==='custom_emoji'&&e.custom_emoji_id).map(e=>e.custom_emoji_id);const ids=[...new Set([...read(ctx.message),...read(ctx.message?.reply_to_message)])];if(!ids.length)return ctx.reply('Send /emojiid followed by a Telegram Premium custom emoji in the same message, or reply to a message that contains one. Custom emoji IDs can only be read from real custom emoji.');return ctx.reply('Custom emoji ID(s):\n'+ids.map(id=>`<code>${esc(id)}</code>`).join('\n'),{parse_mode:'HTML'});});
bot.command('youtube',async ctx=>{if(!await requireAdmin(ctx))return;return bot.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:youtubeAdminRequestListHtml(ctx.from.id)}});});
require('./lib/admin-reseller-notice-actions').register(bot,{data,isAdmin,finance:resellerFinance});
bot.action(/^ytadm:notice:(YT\d{4,10}|YT(?:P)?-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const parent=(data.youtubeRequests||[]).find(x=>x.id===ctx.match[1]);if(!parent)return ctx.reply('YouTube request not found.');return ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:youtubeAdminRequestHtml(parent,ctx.from.id)}});});
bot.action(/^ytadm:req:(YT\d{4,10}|YT(?:P)?-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const parent=(data.youtubeRequests||[]).find(x=>x.id===ctx.match[1]);if(!parent)return ctx.reply('YouTube request not found.');return showYoutubeAdminRequest(ctx,parent);});
bot.action(/^ytadm:sel:(YT\d{4,10}|YT(?:P)?-[A-Za-z0-9-]+):(YTI-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const parent=(data.youtubeRequests||[]).find(x=>x.id===ctx.match[1]),item=parent?.items?.find(x=>x.id===ctx.match[2]);if(!parent||!item)return ctx.reply('YouTube email item not found.');if(!youtubeItemEligibleForBulk(item))return ctx.answerCbQuery('Completed/Cancelled items cannot be selected.',{show_alert:true});youtubeAdminSelection.toggle(data.youtubeAdminSelections,`${ctx.from.id}:${parent.id}`,item.id,parent.items||[]);await saveData();return showYoutubeAdminRequest(ctx,parent);});
bot.action(/^ytadm:bulk:all:(YT\d{4,10}|YT(?:P)?-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const parent=(data.youtubeRequests||[]).find(x=>x.id===ctx.match[1]);if(!parent)return ctx.reply('YouTube request not found.');const key=`${ctx.from.id}:${parent.id}`,eligible=(parent.items||[]).filter(youtubeItemEligibleForBulk),selected=youtubeAdminSelection.get(data.youtubeAdminSelections,key,parent.items||[]);if(eligible.length&&eligible.every(x=>selected.has(x.id)))youtubeAdminSelection.clear(data.youtubeAdminSelections,key);else youtubeAdminSelection.selectAll(data.youtubeAdminSelections,key,parent.items||[]);await saveData();return showYoutubeAdminRequest(ctx,parent);});
bot.action(/^ytadm:bulk:clear:(YT\d{4,10}|YT(?:P)?-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const parent=(data.youtubeRequests||[]).find(x=>x.id===ctx.match[1]);if(!parent)return ctx.reply('YouTube request not found.');youtubeAdminSelection.clear(data.youtubeAdminSelections,`${ctx.from.id}:${parent.id}`);await saveData();return showYoutubeAdminRequest(ctx,parent);});
bot.action(/^ytadm:bulk:ask:(YT\d{4,10}|YT(?:P)?-[A-Za-z0-9-]+):(s|a)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const parent=(data.youtubeRequests||[]).find(x=>x.id===ctx.match[1]);if(!parent)return ctx.reply('YouTube request not found.');const selected=youtubeAdminSelection.get(data.youtubeAdminSelections,`${ctx.from.id}:${parent.id}`,parent.items||[]),targets=(parent.items||[]).filter(x=>youtubeItemEligibleForBulk(x)&&(ctx.match[2]==='a'||selected.has(x.id)));if(!targets.length)return ctx.answerCbQuery(ctx.match[2]==='s'?'Select at least one unfinished email item.':'No remaining items to complete.',{show_alert:true});const mode=ctx.match[2],count=targets.length;const html=`<h2>⚠️ CONFIRM BULK COMPLETION</h2><p>You are about to mark <b>${count}</b> email item(s) as COMPLETED in request <code>${esc(parent.id)}</code>.</p><p>This records that EH Gameshop has sent the invitation / finished its processing. It does not mean the recipient has accepted Google's invitation.</p><p>${mode==='a'?'All remaining non-completed, non-cancelled items in this request will be updated.':'Only the selected unfinished items will be updated.'}</p><tg-button-row><tg-button type="callback_data" style="success" data="ytadm:bulk:do:${esc(parent.id)}:${mode}">CONFIRM · COMPLETE ${count}</tg-button><tg-button type="callback_data" data="ytadm:req:${esc(parent.id)}" style="link">CANCEL</tg-button></tg-button-row>`;return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html}});});
bot.action(/^ytadm:bulk:do:(YT\d{4,10}|YT(?:P)?-[A-Za-z0-9-]+):(s|a)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const parent=(data.youtubeRequests||[]).find(x=>x.id===ctx.match[1]);if(!parent)return ctx.reply('YouTube request not found.');const selected=youtubeAdminSelection.get(data.youtubeAdminSelections,`${ctx.from.id}:${parent.id}`,parent.items||[]),targets=(parent.items||[]).filter(x=>youtubeItemEligibleForBulk(x)&&(ctx.match[2]==='a'||selected.has(x.id)));if(!targets.length)return showYoutubeAdminRequest(ctx,parent);try{for(const item of targets)youtubeRequests.updateYoutubeItemStatus(item,'Completed',ctx.from.id);updateYoutubeParentStatus(parent);youtubeAdminSelection.clear(data.youtubeAdminSelections,`${ctx.from.id}:${parent.id}`);await saveData();await notifyYoutubeRequestOwner(parent);}catch(e){return ctx.reply(`Could not complete YouTube items: ${e.message}`);}const html=`<h2>✅ BULK UPDATE COMPLETE</h2><p><b>${targets.length}</b> email item(s) marked COMPLETED.</p><p>Request: <code>${esc(parent.id)}</code></p><p>Overall status: <b>${esc(parent.status)}</b></p><p>${esc(youtubeStatusSummary(parent))}</p><tg-button-row><tg-button type="callback_data" style="primary" data="ytadm:req:${esc(parent.id)}">OPEN REQUEST</tg-button><tg-button type="callback_data" data="ytadm:list" style="link">ALL REQUESTS</tg-button></tg-button-row>`;return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html}});});
bot.action('ytadm:list',async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;return showYoutubeAdminList(ctx);});
bot.action(/^ytadm:gs:(YT\d{4,10}|YT(?:P)?-[A-Za-z0-9-]+):([A-Za-z0-9_-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const parent=(data.youtubeRequests||[]).find(x=>x.id===ctx.match[1]),item=parent?.items?.find(x=>x.id===ctx.match[2]);if(!parent||!item)return ctx.reply('YouTube email item not found.');youtubeAdminSelection.toggle(data.youtubeAdminSelections,youtubeEmailSelectionKey(ctx.from.id),`${parent.id}:${item.id}`,youtubeAllEmails());await saveData();return showYoutubeAdminList(ctx);});
bot.action('ytadm:gall',async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const key=youtubeEmailSelectionKey(ctx.from.id),rows=youtubeActionableEmails(),sel=youtubeEmailSelected(ctx.from.id);if(rows.length&&rows.every(x=>sel.has(x.id)))youtubeAdminSelection.clear(data.youtubeAdminSelections,key);else youtubeAdminSelection.selectAll(data.youtubeAdminSelections,key,rows);await saveData();return showYoutubeAdminList(ctx);});
bot.action('ytadm:gclr',async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;youtubeAdminSelection.clear(data.youtubeAdminSelections,youtubeEmailSelectionKey(ctx.from.id));await saveData();return showYoutubeAdminList(ctx);});
bot.action(/^ytadm:gask:(s|a)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const mode=ctx.match[1],targets=youtubeBulkTargets(ctx.from.id,mode);if(!targets.length)return showYoutubeAdminList(ctx);const requestCount=new Set(targets.map(x=>x.parent.id)).size;const html=`<h2>⚠️ CONFIRM COMPLETION</h2><p>Emails: <b>${targets.length}</b> · from <b>${requestCount}</b> request(s)</p><p>${mode==='a'?'Every unfinished email':'Only the selected emails'} will be marked COMPLETED. Emails that are not included stay exactly as they are, even if they belong to the same order.</p><p>This records that EH Gameshop has sent the invitation / finished its processing. It does not mean the recipient has accepted Google's invitation.</p><tg-button-row><tg-button type="callback_data" style="success" data="ytadm:gdo:${mode}">CONFIRM · COMPLETE ${targets.length}</tg-button><tg-button type="callback_data" data="ytadm:list" style="link">CANCEL</tg-button></tg-button-row>`;return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html}});});
bot.action(/^ytadm:gdo:(s|a)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const mode=ctx.match[1],targets=youtubeBulkTargets(ctx.from.id,mode);if(!targets.length)return showYoutubeAdminList(ctx);const parents=new Map();for(const x of targets){youtubeRequests.updateYoutubeItemStatus(x.item,'Completed',ctx.from.id);parents.set(x.parent.id,x.parent);}for(const parent of parents.values()){updateYoutubeParentStatus(parent);youtubeAdminSelection.clear(data.youtubeAdminSelections,`${ctx.from.id}:${parent.id}`);}youtubeAdminSelection.clear(data.youtubeAdminSelections,youtubeEmailSelectionKey(ctx.from.id));await saveData();let notifyFailed=0;for(const parent of parents.values()){try{await notifyYoutubeRequestOwner(parent);}catch(e){notifyFailed++;console.error('YouTube bulk notification failed:',parent.id,e.message);}}const html=`<h2>✅ DONE</h2><p>Emails completed: <b>${targets.length}</b> · Requests updated: <b>${parents.size}</b></p>${notifyFailed?`<p>${notifyFailed} reseller notification(s) could not be delivered; the data was saved.</p>`:''}<tg-button-row><tg-button type="callback_data" data="ytadm:list" style="link">← ALL REQUESTS</tg-button></tg-button-row>`;return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html}});});
bot.action(/^ytadm:item:(YT\d{4,10}|YT(?:P)?-[A-Za-z0-9-]+):(YTI-[A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const parent=(data.youtubeRequests||[]).find(x=>x.id===ctx.match[1]),item=parent?.items?.find(x=>x.id===ctx.match[2]);if(!parent||!item)return ctx.reply('YouTube email item not found.');const buttons=[['Accepted','accepted'],['Processing','processing'],['Hold','hold'],['Completed','done'],['Cancelled','cancelled']].map(([label,key])=>`<tg-button type="callback_data" ${key==='hold'?'':`style="${key==='done'?'success':key==='cancelled'?'danger':'primary'}" `}data="ya:s:${esc(parent.id)}:${esc(item.id)}:${({accepted:"a",processing:"p",hold:"h",done:"d",cancelled:"r"})[key]}">${key==='hold'?'🟠 ':''}${label.toUpperCase()}</tg-button>`);const html=`<h2>▶️ UPDATE YOUTUBE EMAIL</h2><table bordered compact><tr><th>REQUEST</th><td><code>${esc(parent.id)}</code></td></tr><tr><th>EMAIL</th><td><code>${esc(item.email)}</code></td></tr><tr><th>CURRENT STATUS</th><td><b>${esc(item.status||'Pending Review')}</b></td></tr></table><p>Select the current processing status. Mark COMPLETED after sending the Google Family invitation manually.</p><tg-button-row>${buttons[0]}${buttons[1]}</tg-button-row><tg-button-row>${buttons[2]}${buttons[3]}</tg-button-row><tg-button-row>${buttons[4]}</tg-button-row><tg-button-row><tg-button type="callback_data" data="ytadm:req:${esc(parent.id)}" style="link">← REQUEST</tg-button></tg-button-row>`;return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html}});});
bot.action(/^ya:s:(YT\d{4,10}|YT(?:P)?-[A-Za-z0-9-]+):(YTI-[A-Za-z0-9-]+):(a|p|i|h|d|r)$/,async ctx=>{await ctx.answerCbQuery();if(!await requireAdmin(ctx))return;const parent=(data.youtubeRequests||[]).find(x=>x.id===ctx.match[1]),item=parent?.items?.find(x=>x.id===ctx.match[2]);if(!parent||!item)return ctx.reply('YouTube email item not found.');const statusMap={a:'Accepted',p:'Processing',i:'Completed',h:'Hold',d:'Completed',r:'Cancelled'};/* i = legacy Invited button on old messages; treated as Completed */try{youtubeRequests.updateYoutubeItemStatus(item,statusMap[ctx.match[3]],ctx.from.id);updateYoutubeParentStatus(parent);if(statusMap[ctx.match[3]]==="Cancelled")require("./lib/order-cancellation-reconcile").reconcile(data,{onlyOrder:parent});await saveData({strict:true});await notifyYoutubeRequestOwner(parent);}catch(e){return ctx.reply(`Could not update YouTube request: ${e.message}`);}const rows=(parent.items||[]).map((it,i)=>`<tr><td>${String(i+1).padStart(2,'0')} · <code>${esc(it.email)}</code></td><td>${esc(it.status)}</td><td><tg-button type="callback_data" style="primary" data="ytadm:item:${esc(parent.id)}:${esc(it.id)}">UPDATE</tg-button></td></tr>`).join('');const html=`<h2>✅ YOUTUBE STATUS UPDATED</h2><table bordered compact><tr><th>REQUEST</th><td><code>${esc(parent.id)}</code></td></tr><tr><th>OVERALL STATUS</th><td><b>${esc(parent.status)}</b></td></tr><tr><th>ITEM STATUS SUMMARY</th><td>${esc(youtubeStatusSummary(parent))}</td></tr></table><table bordered compact><tr><th>EMAIL</th><th>STATUS</th><th>ACTION</th></tr>${rows}</table><tg-button-row><tg-button type="callback_data" data="ytadm:list" style="link">← ALL REQUESTS</tg-button></tg-button-row>`;return ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html}});});
app.get("/api/me/youtube",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});const id=String(u.id),admin=ADMIN_IDS.has(id);const rows=(data.youtubeRequests||[]).filter(x=>admin||String(x.customerId)===id||String(x.resellerId||'')===id).map(x=>({id:x.id,type:x.type,status:x.status,createdAt:x.createdAt,items:(x.items||[]).map(it=>({id:it.id,email:it.email,status:it.status,replacementCount:Number(it.replacementCount||0),replacementAvailable:Number(it.replacementCount||0)<1,notes:admin?it.notes:undefined,history:it.history||[]}))}));res.json({ok:true,items:rows});});
app.post("/api/youtube/requests/:id/items/:itemId/replace",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});const parent=(data.youtubeRequests||[]).find(v=>v.id===req.params.id);if(!parent)return res.status(404).json({ok:false,error:"Request not found"});const owner=String(parent.resellerId||parent.customerId||'');if(String(u.id)!==owner&&!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false,error:"Only the request owner or Admin can change this email"});const item=(parent.items||[]).find(v=>v.id===req.params.itemId);if(!item)return res.status(404).json({ok:false,error:"Email item not found"});try{if(parent.type==='family'&&youtubeFamilyInvites.hasTrackedInvite(parent.id,item.id)){await youtubeFamilyInvites.requestReplacement(parent.id,item.id,req.body?.newEmail,u.id);return res.json({ok:true,queued:true,item:{id:item.id,email:item.email,replacementCount:Number(item.replacementCount||0),status:item.status,replacementPending:true}});}youtubeRequests.replaceYoutubeItem(item,req.body?.newEmail,req.body?.reason,u.id);updateYoutubeParentStatus(parent);await saveData();await notifyYoutubeRequestOwner(parent);const adminHtml=`<h2>✉️ CUSTOMER-PROVIDED YOUTUBE EMAIL</h2><table bordered compact><tr><th>REQUEST</th><td><code>${esc(parent.id)}</code></td></tr><tr><th>TYPE</th><td>${parent.type==='family'?'FAMILY INVITE':'INDIVIDUAL'}</td></tr><tr><th>NEW EMAIL</th><td><code>${esc(item.email)}</code></td></tr><tr><th>STATUS</th><td>PENDING REVIEW</td></tr></table><p>The customer/reseller supplied this new email. EH Gameshop is not supplying a replacement account.</p><tg-button-row><tg-button type="callback_data" style="primary" data="ytadm:item:${esc(parent.id)}:${esc(item.id)}">UPDATE REQUEST</tg-button></tg-button-row>`;for(const adminId of ADMIN_IDS){try{const sent=await bot.telegram.callApi('sendRichMessage',{chat_id:Number(adminId),rich_message:{html:adminHtml}});domain.trackTelegramMessage(parent,{chatId:sent.chat.id,messageId:sent.message_id,kind:'youtube_admin_request'});}catch(e){console.error('YouTube email change Admin notification failed:',parent.id,e.message);}}await saveData();return res.json({ok:true,item:{id:item.id,email:item.email,replacementCount:1,status:item.status}});}catch(e){return res.status(e.message.includes("already been used")?409:400).json({ok:false,error:e.message});}});
app.get("/api/admin/youtube",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});res.json({ok:true,items:data.youtubeRequests||[]});});
app.patch("/api/admin/youtube/:id/items/:itemId",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});const parent=(data.youtubeRequests||[]).find(v=>v.id===req.params.id);if(!parent)return res.status(404).json({ok:false,error:"Request not found"});const item=(parent.items||[]).find(v=>v.id===req.params.itemId);if(!item)return res.status(404).json({ok:false,error:"Email item not found"});try{youtubeRequests.updateYoutubeItemStatus(item,req.body?.status,u.id);}catch(e){return res.status(400).json({ok:false,error:e.message});}updateYoutubeParentStatus(parent);await saveData();await notifyYoutubeRequestOwner(parent);res.json({ok:true,item:{id:item.id,status:item.status,replacementCount:item.replacementCount}});});
app.post("/api/admin/youtube/:id/items/:itemId/replace",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});const parent=(data.youtubeRequests||[]).find(v=>v.id===req.params.id);if(!parent)return res.status(404).json({ok:false,error:"Request not found"});const item=(parent.items||[]).find(v=>v.id===req.params.itemId);if(!item)return res.status(404).json({ok:false,error:"Email item not found"});try{if(parent.type==='family'&&youtubeFamilyInvites.hasTrackedInvite(parent.id,item.id)){await youtubeFamilyInvites.requestReplacement(parent.id,item.id,req.body?.newEmail,u.id);return res.json({ok:true,queued:true,item:{id:item.id,email:item.email,replacementCount:Number(item.replacementCount||0),status:item.status,replacementPending:true}});}youtubeRequests.replaceYoutubeItem(item,req.body?.newEmail,req.body?.reason,u.id);}catch(e){return res.status(e.message.includes("already been used")?409:400).json({ok:false,error:e.message});}updateYoutubeParentStatus(parent);await saveData();await notifyYoutubeRequestOwner(parent);res.json({ok:true,item:{id:item.id,email:item.email,replacementCount:1,status:item.status}});});
app.get("/api/admin/tickets",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});res.json({ok:true,items:(data.tickets||[]).map(t=>({...t,attachment:t.attachment?{available:true,mime:t.attachment.mime,size:t.attachment.size}:null})).sort((a,b)=>String(b.updatedAt||b.createdAt).localeCompare(String(a.updatedAt||a.createdAt)))});});
app.get("/api/me/tickets",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});const id=String(u.id),admin=ADMIN_IDS.has(id);const items=(data.tickets||[]).filter(t=>admin||String(t.customerId)===id).map(t=>({...t,attachment:t.attachment?{available:true,mime:t.attachment.mime,size:t.attachment.size}:null})).sort((a,b)=>String(b.updatedAt||b.createdAt).localeCompare(String(a.updatedAt||a.createdAt)));res.json({ok:true,items});});
app.post("/api/support/tickets/:id/messages",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});const id=String(u.id),admin=ADMIN_IDS.has(id),t=(data.tickets||[]).find(x=>x.id===req.params.id);if(!t)return res.status(404).json({ok:false,error:"Ticket not found"});if(!orderSupport.canViewTicket(t,id,admin))return res.status(403).json({ok:false,error:"This ticket belongs to another customer"});let row;try{row=orderSupport.addTicketMessage(t,{senderRole:admin?"admin":"customer",senderId:id,senderName:admin?(u.first_name||"Admin"):(t.customerName||u.first_name||"Customer"),message:req.body?.message});}catch(e){return res.status(e.message.includes("resolved")?409:400).json({ok:false,error:e.message});}saveData();const notice=`${admin?"💬 SUPPORT REPLY":"🛟 CUSTOMER REPLIED"}\nTicket: <code>${esc(t.id)}</code>\n${esc(row.message.slice(0,1200))}`;if(admin){try{await bot.telegram.sendMessage(Number(t.customerId),notice,{parse_mode:"HTML"});}catch{}}else{await Promise.all([...ADMIN_IDS].map(a=>supportLinks.sendTicketNotice(adminTopics.telegram("support",bot.telegram),a,data,t,{heading:"CUSTOMER REPLIED",message:row.message}).catch(()=>null)));}res.status(201).json({ok:true,message:row,status:t.status});});
app.patch("/api/admin/tickets/:id",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});const t=(data.tickets||[]).find(x=>x.id===req.params.id);if(!t)return res.status(404).json({ok:false,error:"Ticket not found"});if(!["Open","Hold","Resolved"].includes(req.body?.status))return res.status(400).json({ok:false,error:"Invalid status"});try{orderSupport.setTicketStatus(t,req.body.status,u.id);}catch(e){return res.status(400).json({ok:false,error:e.message});}saveData();try{await bot.telegram.sendMessage(Number(t.customerId),`🛟 <b>SUPPORT TICKET UPDATE</b>
Ticket: <code>${esc(t.id)}</code>
Subject: ${esc(t.subject)}
Status: <b>${esc(t.status)}</b>`,{parse_mode:"HTML"});}catch{}res.json({ok:true,ticket:{id:t.id,status:t.status,reviewAt:t.reviewAt||null}});});
app.get("/api/me/ledger",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});const id=String(u.id),admin=ADMIN_IDS.has(id),r=data.resellers?.[id];if(!admin&&!resellerAccess.enabled(r))return res.status(403).json({ok:false,error:"Active reseller access required"});const rows=(data.ledger||[]).filter(x=>admin||String(x.resellerId)===id);const testRows=rows.filter(x=>x.isTest===true);res.json({ok:true,...domain.resellerBalance(data,id),testActivity:{entries:testRows.length,amount:testRows.reduce((n,x)=>n+Number(x.debit||0)-Number(x.credit||0),0)},items:rows});});
const serializeResellerDelivery=restockFulfillment.serial();
const paymentNoticeSender=customerPaymentNotice.create({telegram:bot.telegram,save:saveData,log:console.warn});
function kickCustomerDelivery(order){if(order?.paymentStatus!=='Verified')return;void (async()=>{await paymentNoticeSender.deliver(order);if(customerPaid.paid(data,order)&&customerPaymentNotice.ready(order))await runCustomerAutoDelivery();})().catch(()=>console.warn("CUSTOMER_AUTO_DELIVERY_CHECK_FAILED",order.id));}
async function runCustomerAutoDelivery(){for(const order of data.orders||[])if(customerPaymentNotice.required(order))await paymentNoticeSender.deliver(order);await youtubeFamilyInvites.enqueueCustomerOrders();return runPendingResellerDeliveries();}
let pendingResellerRun=null;
async function fulfillWaitingProfiles(order){
 if(order.isTest===true||order.sandbox===true)return [];
 const results=await restockFulfillment.fulfill(data,order,{
  today:dhakaToday,
  assign:(o,i,st,p)=>assignFulfillment(o,i,st,p,'auto-restock'),
  deliver:(o,i)=>deliverFulfillment(o,i,'auto-restock'),
  onError:(o,i,e)=>console.error('Reseller stock delivery requires review:',o.id,i.id,String(e.message||e).slice(0,160))
 });
 if(results.some(x=>x.delivered)){
  console.info(order.resellerId?'RESELLER_AUTO_STOCK_DELIVERED':'CUSTOMER_AUTO_STOCK_DELIVERED',order.id,results.filter(x=>x.delivered).map(x=>x.itemId).join(','));
  try{await ensureOrderStatusMessage(order,String(order.resellerId||order.customerId));await syncOrderTelegramMessages(order);}catch(e){console.error('Reseller status sync:',order.id,e.message);}
 }
 return results;
}
// Stocked VPN credentials have a different allocation model from profiles.
async function fulfillCustomerVpn(o,i){
 if(!customerPaid.vpnItem(data,o,i)||customerFulfillmentLocks.has(i.id))return null;
 const today=dhakaToday(),pkg=(data.products||[]).find(p=>String(p.id||p.name)===String(i.productId||''));
 const product=pkg?pkg.name:String(i.product||o.product);
 // The checkout historically collapses branded VPN orders to "VPN". Match
 // the saved catalogue ID/name, never substitute another brand or package.
 if(!product||!direct.vpn(product,data)||(!pkg&&String(i.packageName||'').includes(' · ')))return null;
 const target={...i,product};
 const candidate=stocks.filter(st=>direct.eligible(st,target,today)).sort((a,b)=>a.originalExpiry.localeCompare(b.originalExpiry))[0];
 if(!candidate)return null;
 const oldStock=structuredClone(candidate),oldItem={...i},oldOrder={...o};let picked,sent;
 customerFulfillmentLocks.add(i.id);
 try{
  picked=direct.prepare({...data,stocks:[candidate]},o,target,today);
  if(!picked)return null;
  const expiry=direct.datePlus(today,Math.max(1,Number(i.durationDays)||30));
  if(candidate.originalExpiry<expiry)throw Error('VPN validity insufficient');
  Object.assign(i,{stockId:candidate.id,status:'Processing',deliveryAttempt:{at:new Date().toISOString(),by:'auto-customer',mode:'stock-vpn'}});
  o.status=domain.aggregateOrderStatus(o);
  try{await saveData({strict:true});}catch(e){for(const k of Object.keys(candidate))delete candidate[k];Object.assign(candidate,oldStock);for(const k of Object.keys(i))delete i[k];Object.assign(i,oldItem);Object.assign(o,oldOrder);throw e;}
  // Once the attempt is durable, preserve it and the reserved unit on any
  // uncertain result. No second send or reallocation without review.
  sent=await sendPreviewMessage(String(o.customerId),direct.render(o,i,picked.payload,expiry));
  direct.complete(o,i,picked.payload,today,candidate);
  domain.trackTelegramMessage(i,{chatId:sent.chat.id,messageId:sent.message_id,kind:'delivery'});
  delete i.deliveryAttempt;o.status=domain.aggregateOrderStatus(o);o.updatedAt=new Date().toISOString();
  try{await saveData({strict:true});}catch(e){i.deliveryAttempt={at:new Date().toISOString(),by:'auto-customer',mode:'stock-vpn',sentMessageId:sent.message_id};throw e;}
  console.info('CUSTOMER_AUTO_VPN_DELIVERED',o.id,i.id);
  await syncOrderTelegramMessages(o).catch(()=>{});
  return {itemId:i.id,delivered:true};
 }catch(e){
  if(picked&&!i.deliveryAttempt&&i.status!=='Completed'){for(const k of Object.keys(candidate))delete candidate[k];Object.assign(candidate,oldStock);}
  console.warn('CUSTOMER_AUTO_VPN_REVIEW',o.id,i.id);
  return {itemId:i.id,delivered:i.status==='Completed'};
 }finally{customerFulfillmentLocks.delete(i.id);}
}
async function drainWaitingResellerOrders(excludeId){
 const results=[];
 const waiting=[...new Set([...restockFulfillment.ordered(data,excludeId),...(data.orders||[]).filter(o=>o.id!==excludeId&&(o.items||[]).some(i=>customerPaid.vpnItem(data,o,i)))])].sort((a,b)=>String(a.createdAt||'').localeCompare(String(b.createdAt||'')));
 for(const order of waiting){
  try{const delivery=await fulfillWaitingProfiles(order);if(!order.resellerId)for(const item of order.items||[]){const result=await fulfillCustomerVpn(order,item);if(result)delivery.push(result);}if(delivery.length)results.push({orderId:order.id,delivery});}
  catch(e){console.error('Pending reseller delivery:',order.id,e.message);}
 }
 return results;
}
function runPendingResellerDeliveries(){
 if(pendingResellerRun)return pendingResellerRun;
 pendingResellerRun=serializeResellerDelivery(()=>drainWaitingResellerOrders()).finally(()=>{pendingResellerRun=null;});
 return pendingResellerRun;
}
async function stockBecameAvailable(){
 // Stock must be persisted before this is called. Old orders take priority over new product requests.
 try{await runCustomerAutoDelivery();}catch(e){console.error('Pending stock delivery check:',e.message);}
 try{await notifyProductRequests();}catch(e){console.error('Product request availability check:',e.message);}
}
function deliverResellerAutoOrder(order){
 if(order.adminHold||order.isTest===true||order.sandbox===true)return Promise.resolve([]);
 return serializeResellerDelivery(async()=>{
  if(order.adminHold||serviceDelivery.manual(order)||order.deliveryMode!=='Auto'||['Completed','Rejected','Cancelled','Canceled','Refunded'].includes(order.status))return [];
  await drainWaitingResellerOrders(order.id);
  return deliverResellerAutoOrderOnce(order);
 });
}
async function deliverResellerAutoOrderOnce(order){
 if(order.adminHold)return [];
 order.deliveryTemplateKey=selectedDeliveryTemplate('reseller');
 const results=[];
 for(const item of order.items||[]){if(order.adminHold||!direct.kind(item.product,data)||['Completed','Rejected','Processing','Cancelled','Canceled','Refunded'].includes(item.status)||item.deliveryAttempt)continue;if(direct.netflix(item.product)){item.status='Manual Delivery';continue;}let picked;try{picked=direct.prepare(data,order,item,dhakaToday());if(!picked){item.status='Manual Delivery';continue;}item.status='Processing';const deliveredToday=dhakaToday(),expiry=direct.datePlus(deliveredToday,Math.max(1,Number(item.durationDays)||30));await saveData({strict:true});const sent=await sendPreviewMessage(String(order.resellerId),direct.render(order,item,picked.payload,expiry));direct.complete(order,item,picked.payload,deliveredToday,picked.st);domain.trackTelegramMessage(item,{chatId:sent.chat.id,messageId:sent.message_id,kind:'delivery'});results.push({itemId:item.id,delivered:true});await saveData();}catch(e){if(item.status!=='Completed'){if(picked){picked.st.status='Available';picked.st.reservedForItemId=null;picked.st.testOrderId=null;}item.status='Manual Delivery';}results.push({itemId:item.id,delivered:item.status==='Completed'});}}
 results.push(...await fulfillWaitingProfiles(order));
 order.status=domain.aggregateOrderStatus(order);order.updatedAt=new Date().toISOString();await saveData();await refreshResellerAdminNotice(order);return results;
}
function resellerProductCatalog(){const spotifyCatalogue=require('./lib/spotify-reseller-catalog');const applySpotify=rows=>spotifyCatalogue.catalogue(rows,data.products,stockPrices,stocks,dhakaToday());const configured=(data.products||[]).filter(p=>p.active!==false&&!topup.isTopup(p.name)&&serviceDelivery.resellerAllowed(p));if((data.products||[]).length)return applySpotify(configured.map(p=>catalogStock.shopKey(p)<0?{...p,package:serviceDelivery.display(p)}:p));const names=[...new Set([...STOCK_PRODUCTS,...stocks.map(s=>s.product).filter(p=>p&&!topup.isTopup(p)&&!spotifyStock.isSpotify(p)),'Netflix'])];return applySpotify(names.map(name=>({id:name,name,category:"Other",package:direct.netflix(name)?'1 Month':"Standard",durationDays:30,price:direct.netflix(name)?150:Number(stockPrices[name]||0),active:true})));}
app.get("/api/reseller/catalog",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});const r=data.resellers?.[String(u.id)];if(!r?.active)return res.status(403).json({ok:false,error:"Active reseller access required"});const items=resellerProductCatalog().map(p=>({id:String(p.id||p.name),name:p.name,category:p.category||"Other",package:p.package||p.duration||"Standard",durationDays:Number(p.durationDays||0),price:tierPrice(r,p.name,Number(p.price||stockPrices[p.name]||0)),fulfillmentType:p.fulfillmentType||'account'}));res.json({ok:true,creditAuthorized:Boolean(r.creditAuthorized),items});});
app.get('/api/reseller/report',(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(u.role!=='reseller')return res.status(403).json({ok:false,error:'Reseller access required'});const id=String(u.id),orders=resellerFinance.chargedOrders(sandbox.preview(data,id),id),summary=resellerFinance.financialSummary(sandbox.preview(data,id),id),today=summary.today,daily=summary.daily,monthly=summary.monthly,lifetime=reports.sums(orders),todayOrders=orders.filter(o=>reports.dateKey(o.createdAt||o.date)===today).map(o=>({id:o.id,product:o.product||o.productName||((o.items||[]).map(i=>i.product).filter(Boolean).join(', ')),price:Number(o.price||0),status:o.status||'Pending',paymentStatus:o.paymentStatus||'Due',createdAt:o.createdAt||o.date,items:o.items||[]})),delivered=orders.reduce((n,o)=>n+(o.items||[]).filter(i=>i.status==='Completed').length,0),pending=orders.reduce((n,o)=>n+(o.items||[]).filter(i=>!['Completed','Rejected','Cancelled'].includes(i.status)).length,0);res.json({ok:true,today,daily,monthly,lifetime,todayOrders,due:summary.due,delivered,pending});});
app.get('/api/reseller/profile',(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(u.role!=='reseller')return res.status(403).json({ok:false,error:'Reseller access required'});const id=String(u.id),r=data.resellers?.[id]||{},c=data.customers?.[id]||{};res.json({ok:true,profile:{id,name:r.name||c.name||id,username:r.username||c.username||'',active:Boolean(r.active),creditAuthorized:Boolean(r.creditAuthorized),tier:r.tier||'Rate 1',joinedAt:r.createdAt||c.joinedAt||null,lastSeen:c.lastSeen||r.lastSeen||null,...domain.resellerBalance(data,id)}});});
app.post("/api/reseller/orders",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});if(u.role==='reseller')return res.status(403).json({ok:false,error:"Reseller ordering is available only in the Telegram Reseller Panel."});const id=String(u.id),r=data.resellers?.[id];if(sandbox.isOwner(id))return res.status(410).json({ok:false,error:'Sandbox ordering is retired'});if(!r||!r.active)return res.status(403).json({ok:false,error:"Active reseller access required"});if(!r.creditAuthorized)return res.status(403).json({ok:false,error:"Admin has not authorized credit purchasing for this reseller"});try{let lines=Array.isArray(req.body?.lines)?req.body.lines:null;if(!lines){const product=String(req.body?.product||"").trim();lines=[{product,quantity:Number(req.body?.quantity||1)}];}const normalized=lines.map(line=>{const key=String(line.product||line.productId||"").trim();const p=resellerProductCatalog().find(x=>x.active!==false&&(String(x.id||x.name).toLowerCase()===key.toLowerCase()||String(x.name||"").toLowerCase()===key.toLowerCase()));if(!p)throw Error(`Active product not found: ${key}`);if(serviceDelivery.manual(p))throw Error('Use the Telegram Reseller Panel for service orders.');const base=Number(p.price||stockPrices[p.name]||0),unit=tierPrice(r,p.name,base);if(!(unit>0))throw Error(`Product price is not configured: ${p.name}`);return {product:p.name,quantity:Number(line.quantity||1),priceEach:unit,packageName:p.package||p.duration||"Standard",durationDays:Number(p.durationDays||0)};});const order=domain.createResellerCartOrder(data,{resellerId:id,lines:normalized});order.deliveryMode=req.body?.deliveryMode==='Manual'?'Manual':'Auto';let delivery=[];if(order.deliveryMode==='Manual'){order.status='Manual Delivery';for(const item of order.items)item.status='Manual Delivery';await saveData();}else{await saveData();delivery=await deliverResellerAutoOrder(order);}await ensureOrderStatusMessage(order,id);await syncOrderTelegramMessages(order);await notifyResellerAdmins(order,r,delivery);return res.status(201).json({ok:true,order:clientSafeOrder(order,false),due:domain.dueForReseller(data,id),delivery});}catch(e){return res.status(400).json({ok:false,error:e.message});}});
app.post("/api/reseller/orders/:id/retry",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});const id=String(u.id);const order=(data.orders||[]).find(x=>x.id===req.params.id&&String(x.resellerId)===id);if(!order)return res.status(404).json({ok:false,error:"Reseller order not found"});if(order.deliveryMode!=="Auto")return res.status(409).json({ok:false,error:"Only Auto Delivery orders can be retried"});const delivery=await deliverResellerAutoOrder(order);return res.json({ok:true,order:clientSafeOrder(order,false),delivery,due:domain.dueForReseller(data,id)});});
app.post("/api/admin/reseller-orders",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});try{if(sandbox.isOwner(req.body?.resellerId))throw Error('Sandbox ordering is retired');const order=domain.createResellerBuyOrder(data,req.body||{});saveData();res.status(201).json({ok:true,order});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.get("/api/admin/report",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false,error:"Admin only"});const mode=String(req.query.mode||"monthly");if(mode==="daily"){const date=String(req.query.date||"");const [dy,dm,dd]=date.split("-").map(Number);const check=new Date(Date.UTC(dy,dm-1,dd));if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||check.getUTCFullYear()!==dy||check.getUTCMonth()!==dm-1||check.getUTCDate()!==dd)return res.status(400).json({ok:false,error:"Valid Dhaka date is required"});const live=reports.dailyReport(data.orders,date);const testItems=(data.orders||[]).filter(o=>o.isTest===true&&reports.dateKey(o.createdAt||o.date)===date);return res.json({ok:true,...live,testActivity:{orders:testItems.length,amount:testItems.reduce((n,o)=>n+Number(o.price||0),0),items:testItems.reduce((n,o)=>n+(o.items||[]).length,0),rows:testItems.map(o=>({id:o.id,resellerId:o.resellerId,product:o.product,price:o.price,status:o.status,createdAt:o.createdAt}))}});}if(mode!=="monthly")return res.status(400).json({ok:false,error:"Mode must be daily or monthly"});const year=Number(req.query.year),month=Number(req.query.month);if(!Number.isInteger(year)||year<2000||year>2100||!Number.isInteger(month)||month<1||month>12)return res.status(400).json({ok:false,error:"Valid year and month are required"});const live=reports.monthlyReport(data.orders,year,month);const prefix=`${String(year).padStart(4,"0")}-${String(month).padStart(2,"0")}-`;const testItems=(data.orders||[]).filter(o=>o.isTest===true&&reports.dateKey(o.createdAt||o.date).startsWith(prefix));return res.json({ok:true,...live,testActivity:{orders:testItems.length,amount:testItems.reduce((n,o)=>n+Number(o.price||0),0),items:testItems.reduce((n,o)=>n+(o.items||[]).length,0),rows:testItems.map(o=>({id:o.id,resellerId:o.resellerId,product:o.product,price:o.price,status:o.status,createdAt:o.createdAt}))}});});
app.get("/api/admin/lifetime-purchases",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false,error:"Telegram authentication required"});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false,error:"Admin only"});const items=reports.lifetimePurchases(data.orders,data.customers);const totals=items.reduce((a,x)=>({customers:a.customers+1,orders:a.orders+x.orders,quantity:a.quantity+x.quantity,purchase:a.purchase+x.purchase,received:a.received+x.received,due:a.due+x.due}),{customers:0,orders:0,quantity:0,purchase:0,received:0,due:0});return res.json({ok:true,totals,items});});
app.post("/api/admin/orders/:id/payment",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});const o=(data.orders||[]).find(x=>x.id===req.params.id);if(!o)return res.status(404).json({ok:false,error:"Order not found"});if(o.paymentStatus!=="Pending Verification")return res.status(409).json({ok:false,error:"Payment is not awaiting verification"});const decision=String(req.body?.decision||"");if(!["verify","reject"].includes(decision))return res.status(400).json({ok:false,error:"Decision must be verify or reject"});if(decision==="verify"){try{smsActivity.assertUnusedPayment(data,o,"customer_order");}catch(e){return res.status(409).json({ok:false,error:e.message});}}o.paymentStatus=decision==="verify"?"Verified":"Rejected";o.paymentVerifiedAt=new Date().toISOString();o.paymentVerifiedBy=String(u.id);recordOrderEvent(o,`PAYMENT_${decision.toUpperCase()}`,u.id,{paymentStatus:o.paymentStatus});o.status=decision==="verify"?(serviceDelivery.paid(o)?o.status:o.orderType==="Subscription"?"Awaiting Stock":(o.status==="Pending Payment Verification"||o.status==="Pending Purchase"||o.status==="Rejected"?"Accepted":o.status)):"Rejected";customerPaymentNotice.mark(o);await saveData({strict:true});await ensureOrderStatusMessage(o,o.customerId||o.resellerId);await syncOrderTelegramMessages(o);kickCustomerDelivery(o);return res.json({ok:true,order:{id:o.id,paymentStatus:o.paymentStatus,status:o.status}});});
app.get("/api/admin/orders",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});const items=(data.orders||[]).slice().reverse().map(o=>({...o,items:(o.items||[]).map(i=>({...i,accountPassword:undefined,accountEmail:undefined}))}));const stockRows=stocks.map(s=>({id:s.id,product:s.product,profiles:(s.profiles||[]).filter(p=>p.active!==false).map(p=>({id:p.id,profile:p.profile,customerId:p.customerId||null,available:s.deliveryPaused!==true&&!p.customerId&&!p.customerLinked&&domain.isAvailableProfile(p)&&stockView.capacity(s,dhakaToday()).usable}))}));res.json({ok:true,items,stocks:stockRows,resellers:Object.entries(data.resellers||{}).filter(([,r])=>r.active).map(([id,r])=>({id,name:r.name||id}))});});
app.patch("/api/admin/orders/:id/status",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});const o=(data.orders||[]).find(x=>x.id===req.params.id||x.orderCode===req.params.id);if(!o)return res.status(404).json({ok:false,error:"Order not found"});const next=String(req.body?.status||"");if(o.paymentTransfer&&o.status==="Cancelled")return res.status(409).json({ok:false,error:"Duplicate order closed by payment transfer."});if(!o.resellerId&&o.paymentStatus==="Verified"&&next==="Rejected")return res.status(409).json({ok:false,error:"Verified payment needs reconciliation before cancellation."});if(next==="Completed")return res.status(409).json({ok:false,error:"Complete each item only after its credential delivery succeeds"});const allowed={Pending:["Accepted","Rejected"],Accepted:["Processing","Rejected"],Processing:["Rejected"],"Awaiting Stock":["Processing","Rejected"],"Manual Delivery":["Processing","Rejected"],Completed:[],Rejected:[],"Partially Completed":[]};if(!(allowed[o.status]||[]).includes(next))return res.status(409).json({ok:false,error:`Invalid transition ${o.status} → ${next}`});for(const item of o.items||[])if(!["Completed","Rejected"].includes(item.status))item.status=next;o.status=domain.aggregateOrderStatus(o);recordOrderEvent(o,"ORDER_STATUS_UPDATED",u.id,{status:o.status});await saveData();await ensureOrderStatusMessage(o,o.customerId||o.resellerId);await syncOrderTelegramMessages(o);res.json({ok:true,order:o});});
app.patch("/api/admin/orders/:id/items/:itemId/status",async(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});const o=(data.orders||[]).find(x=>x.id===req.params.id);if(!o)return res.status(404).json({ok:false,error:"Order not found"});try{if(o.paymentTransfer&&o.status==="Cancelled")throw Error("Duplicate order closed by payment transfer.");if(!o.resellerId&&o.paymentStatus==="Verified"&&req.body?.status==="Rejected")throw Error("Verified payment needs reconciliation before cancellation.");const result=domain.setOrderItemStatus(o,req.params.itemId,String(req.body?.status||""));recordOrderEvent(o,"ITEM_STATUS_UPDATED",u.id,{itemId:result.item.id,status:result.item.status});await saveData();await ensureOrderStatusMessage(o,result.item.customerId||o.customerId||o.resellerId);await syncOrderTelegramMessages(o);return res.json({ok:true,orderStatus:o.status,item:{id:result.item.id,status:result.item.status}});}catch(e){return res.status(409).json({ok:false,error:e.message});}});
app.get("/api/admin/orders/:id/payment-transfer",(req,res)=>{
 if(!adminAuth(req,res))return;try{res.set('Cache-Control','no-store');return res.json({ok:true,...customerPaymentTransfer.candidates(data,req.params.id)});}catch(e){return res.status(409).json({ok:false,error:e.message});}
});
app.post("/api/admin/orders/:id/payment-transfer",async(req,res)=>{
 if(!adminAuth(req,res))return;const q=req.body?.quote;
 if(req.body?.confirm!==true||!q||String(q.sourceId)!==req.params.id)return res.status(400).json({ok:false,error:'Review and confirm the payment transfer.'});
 const source=(data.orders||[]).find(o=>o.id===q.sourceId);if(source?.items?.some(i=>customerFulfillmentLocks.has(i.id)))return res.status(409).json({ok:false,error:'A delivery is in progress.'});
 let result;try{result=customerPaymentTransfer.apply(data,q,webUser(req).id);await saveData({strict:true});}catch(e){result?.rollback();return res.status(409).json({ok:false,error:e.message});}
 try{await syncOrderTelegramMessages(result.source);await syncOrderTelegramMessages(result.target);}catch{}
 return res.json({ok:true,transfer:q,entryId:result.entry.id});
});
const customerFulfillmentLocks=new Set();
const resellerCancelRestock=require('./lib/reseller-cancel-restock');
const adminOrderControls=require('./lib/admin-order-controls');
const orderControlQuotes=new Map(),orderControlBusy=new Set();
function orderControlCheck(o){if(serviceLocks.has(o.id)||topupCompletionLocks.has(o.id)||cancelRestockBusy.has(o.id)||(o.items||[]).some(i=>customerFulfillmentLocks.has(i.id)||directLocks.has(i.id)||i.deliveryAttempt))throw Error('Delivery in progress or uncertain. Review before changing this order.');}
async function prepareOrderControl(o,actor,manual=false){
 orderControlCheck(o);const plan=adminOrderControls.plan(data,o,dhakaToday());
 if(manual){if(plan.kind!=='family')throw Error('Manual Google cancellation is only for open Family orders.');const q=await youtubeFamilyInvites.prepareManualCancellation(o.id);Object.assign(plan,{kind:'family_manual',signature:q.signature,message:q.message});}
 else if(plan.kind==='family'){const q=await youtubeFamilyInvites.prepareAdminCancellation(o.id);if(q.needsReview)return {needsReview:true,message:q.message||'Google invitation verification requested. Retry after the check completes.'};plan.signature=q.signature;plan.refundPending=q.refundPending;plan.amount=q.amount;if(q.resolution){plan.kind='family_resolution';plan.message=q.message;}}
 const now=Date.now();for(const [k,v] of orderControlQuotes)if(v.until<=now)orderControlQuotes.delete(k);while(orderControlQuotes.size>=100)orderControlQuotes.delete(orderControlQuotes.keys().next().value);
 const token=crypto.randomBytes(12).toString('hex');orderControlQuotes.set(token,{actor:String(actor),id:o.id,plan,until:now+120000});
 const message=['family_resolution','family_manual'].includes(plan.kind)?plan.message:plan.kind==='credit'?'Cancel the undelivered order and credit ৳'+Number(o.price).toFixed(2)+'. Confirm NO delivery and NO refund was made.':plan.kind==='family'?'Cancel only the verified unsent Family order. '+(plan.refundPending?'Verified payment will need Credit settlement afterward.':'Due reversal: ৳'+Number(plan.amount).toFixed(2)):plan.kind==='reseller'?'Cancel and reverse ৳'+Number(plan.q.amount).toFixed(2)+' of the reseller charge. No delivered access.':'Cancel this unpaid order. Confirm no payment was received.';
 return {token,message};
}
async function applyOrderControl(o,action,actor,token){
 if(orderControlBusy.has(o.id))throw Error('Order update in progress.');
 orderControlCheck(o);orderControlBusy.add(o.id);
 try{
  if(action==='hold'||action==='resume'){const previous=o.adminHold;adminOrderControls.hold(data,o,actor,action==='hold');if(action==='resume'&&previous)Object.defineProperty(o,'adminHold',{value:previous,configurable:true,enumerable:false});try{await saveData({strict:true});}catch(e){if(previous){delete o.adminHold;o.adminHold=previous;}throw Error('Order update not confirmed. Review before retrying.');}if(action==='resume')delete o.adminHold;}
  else if(action==='confirm'){
   const q=orderControlQuotes.get(token);if(!q||q.actor!==String(actor)||q.id!==o.id||q.until<Date.now())throw Error('Confirmation expired. Reopen cancellation.');
   orderControlQuotes.delete(token);
   if(q.plan.kind==='family_resolution')return await youtubeFamilyInvites.resolveAdminCancellation(o.id,actor,q.plan.signature);
   if(['family','family_manual'].includes(q.plan.kind)){await youtubeFamilyInvites.executeOrderCancellation(o.id,actor,q.plan.signature,{manual:q.plan.kind==='family_manual'});}
   else{const result=adminOrderControls.apply(data,o,q.plan,actor,dhakaToday());if(result.credit)customerCredit.markPending(o);await saveData({strict:true});if(result.credit)customerCredit.finish(o);}
  }else throw Error('Invalid order action.');
  try{if((data.orders||[]).includes(o))await syncOrderTelegramMessages(o);else await youtubeFamilyInvites.refreshNotice(o);}catch{}
  if(action==='resume'){if(o.resellerId&&(data.orders||[]).includes(o)&&o.deliveryMode==='Auto')await deliverResellerAutoOrder(o);else await runCustomerAutoDelivery();}
  return {status:o.status,held:Boolean(o.adminHold),credited:Boolean(o.customerCreditIssued),refundPending:Boolean(o.familyCancellation?.refundPending)};
 }finally{orderControlBusy.delete(o.id);}
}
app.post('/api/admin/orders/:id/control',async(req,res)=>{
 if(!adminAuth(req,res))return;
 try{const o=adminOrderControls.lookup(data,req.params.id),actor=String(webUser(req).id),action=String(req.body?.action||'');
  if(['prepare','manual'].includes(action))return res.json({ok:true,...await prepareOrderControl(o,actor,action==='manual')});
  return res.json({ok:true,...await applyOrderControl(o,action,actor,req.body?.token)});
 }catch(e){return res.status(409).json({ok:false,error:e.message});}
});
async function orderControlMenu(ctx,o){
 const rows=[];
 if(!['Completed','Cancelled','Canceled','Refunded','Rejected','Expired','Replaced','Partially Completed'].includes(o.status))rows.push([{text:o.adminHold?'RESUME ORDER':'HOLD ORDER',callback_data:'oc:'+(o.adminHold?'resume':'hold')+':'+o.id,style:o.adminHold?'success':'primary'}],[{text:'CANCEL ORDER',callback_data:'oc:prepare:'+o.id,style:'danger'}]);
 if(rows.length&&adminOrderControls.isFamily(o)&&!['Completed','Cancelled','Canceled','Refunded','Rejected','Expired','Replaced','Partially Completed'].includes(o.status))rows.push([{text:'MANUAL CANCEL · GOOGLE CHECKED',callback_data:'oc:manual:'+o.id,style:'danger'}]);
 else if(canIssueCustomerCredit(o))rows.push([{text:'CREDIT VERIFIED PAYMENT',callback_data:'oc:prepare:'+o.id,style:'success'}]);
 return ctx.reply('ORDER MANAGEMENT · '+o.id+'\n'+String(o.product||'Order')+'\nStatus: '+(o.adminHold?'ON HOLD · ':'')+o.status+'\nPayment: '+String(o.paymentStatus||'—'),{reply_markup:{inline_keyboard:rows}});
}
bot.command('ordercontrol',async ctx=>{if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;try{return orderControlMenu(ctx,adminOrderControls.lookup(data,commandArgs(ctx).trim()));}catch(e){return ctx.reply('Open Admin Order Management or use /ordercontrol ORDER_ID. '+e.message);}});
bot.action(/^oc:(hold|resume|prepare|manual|open):([A-Za-z0-9-]{1,45})$/,async ctx=>{
 await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 try{const o=adminOrderControls.lookup(data,ctx.match[2]),action=ctx.match[1];if(action==='open')return orderControlMenu(ctx,o);
 if(['prepare','manual'].includes(action)){const q=await prepareOrderControl(o,ctx.from.id,action==='manual');if(q.needsReview)return ctx.reply(q.message);return ctx.reply(q.message,{reply_markup:{inline_keyboard:[[{text:'CONFIRM',callback_data:'oc:confirm:'+q.token,style:'danger'}],[{text:'BACK',callback_data:'oc:open:'+o.id}]]}});}
 await applyOrderControl(o,action,ctx.from.id);return orderControlMenu(ctx,o);
 }catch(e){return ctx.reply(e.message);}
});
bot.action(/^oc:confirm:([a-f0-9]{24})$/,async ctx=>{
 await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;
 try{const q=orderControlQuotes.get(ctx.match[1]);if(!q)throw Error('Confirmation expired.');const o=adminOrderControls.lookup(data,q.id);const result=await applyOrderControl(o,'confirm',ctx.from.id,ctx.match[1]);if(result.resolutionPending)await ctx.reply(result.message);return orderControlMenu(ctx,o);}catch(e){return ctx.reply(e.message);}
});

const cancelRestockSessions=new Map(),cancelRestockBusy=new Set();
function cancelRestockAccess(ctx){return ctx.chat?.type==='private'&&isAdmin(ctx);}
function cancelRestockBusyCheck(o){if(serviceLocks.has(o.id)||o.items?.some(i=>customerFulfillmentLocks.has(i.id)))throw Error('Delivery in progress. Retry after it finishes.');}
bot.command('cancelrestock',async ctx=>{
 if(!cancelRestockAccess(ctx))return;
 const id=commandArgs(ctx).trim();
 if(!id)return ctx.reply('Usage: /cancelrestock ORDER_ID\nAdmin only. Cancel one whole unpaid reseller order and reverse its due.');
 try{
  const existing=(data.orders||[]).find(o=>o.id===id);
  if(existing?.cancellation){if(cancelRestockBusy.has(id))return ctx.reply('Cleanup already running.');cancelRestockBusy.add(id);try{const result=await resellerCancelRestock.cleanMessages(existing,bot.telegram);await saveData({strict:true});return ctx.reply('Order already cancelled. Due was not reversed again.\nDeleted: '+result.deleted+' · Redacted: '+result.redacted+' · Failed: '+result.failed);}finally{cancelRestockBusy.delete(id);}}
  const q=resellerCancelRestock.quote(data,id,dhakaToday());cancelRestockBusyCheck(existing);
  const token=crypto.randomBytes(8).toString('hex');cancelRestockSessions.set(String(ctx.from.id),{q,token,until:Date.now()+5*60*1000});
  const warning=q.secured?'Delivered credentials or external service may still be usable. Revoke access / invalidate codes or reverse the external service BEFORE confirming. Deleting Telegram messages does not revoke access.':'No delivery recorded. Confirm cancellation and release matching stock if assigned.';
  return ctx.reply('↩️ CANCEL & RESTOCK\n\nOrder: '+q.id+'\nProduct: '+q.product+'\nOrder amount: ৳'+q.amount+'\nCurrent due: ৳'+q.dueBefore+'\nDue reversal: −৳'+q.amount+'\nRemaining due: ৳'+q.dueAfter+'\nStock allocations: '+q.assignments.length+'\nDelivery messages: '+q.refs.length+'\n\n'+warning,{reply_markup:{inline_keyboard:[[{text:q.secured?'ACCESS REVOKED · CANCEL & RESTOCK':'CONFIRM CANCEL & RESTOCK',callback_data:'rcs:yes:'+token}],[{text:'CANCEL',callback_data:'rcs:no:'+token}]]}});
 }catch(e){return ctx.reply('Cannot cancel: '+e.message);}
});
bot.action(/^rcs:(yes|no):([a-f0-9]{16})$/,async ctx=>{
 await ctx.answerCbQuery();if(!cancelRestockAccess(ctx))return;
 const k=String(ctx.from.id),f=cancelRestockSessions.get(k);
 if(!f||f.token!==ctx.match[2]||Date.now()>f.until)return ctx.reply('Confirmation expired. Reopen /cancelrestock.');
 cancelRestockSessions.delete(k);if(ctx.match[1]==='no')return ctx.editMessageText('Cancellation stopped. No changes made.');
 if(cancelRestockBusy.has(f.q.id))return ctx.reply('Cancellation already running.');cancelRestockBusy.add(f.q.id);
 try{
  const result=await serializeResellerDelivery(async()=>{
   const o=(data.orders||[]).find(o=>o.id===f.q.id);if(!o)throw Error('Order no longer available.');cancelRestockBusyCheck(o);
   const r=resellerCancelRestock.apply(data,f.q,k,dhakaToday(),f.q.secured);
   try{await saveData({strict:true});}catch(e){r.rollback();throw e;}return r;
  });
  const cleanup=await resellerCancelRestock.cleanMessages(result.order,bot.telegram);
  await saveData({strict:true});
  await syncOrderTelegramMessages(result.order).catch(()=>{});
  let notified=true;try{await bot.telegram.sendMessage(Number(f.q.rid),'ORDER CANCELLED\nOrder: '+f.q.id+'\nDue reversed: ৳'+f.q.amount+'\nOutstanding due: ৳'+domain.dueForReseller(data,f.q.rid),{protect_content:true});}catch{notified=false;}
  await ctx.reply('✅ CANCEL & RESTOCK COMPLETE\nOrder: '+f.q.id+'\nDue reversed: ৳'+f.q.amount+'\nRemaining due: ৳'+domain.dueForReseller(data,f.q.rid)+'\nStock allocations released: '+f.q.assignments.length+'\nMessages deleted: '+cleanup.deleted+' · Redacted: '+cleanup.redacted+' · Failed: '+cleanup.failed+'\nReseller notified: '+(notified?'Yes':'No')+(cleanup.failed?'\nUse /cancelrestock '+f.q.id+' to retry message cleanup.':''));
  for(const st of result.stocks)await syncStockTelegramMessages(st).catch(()=>{});
  await stockBecameAvailable();
 }catch(e){return ctx.reply('Cancellation status: '+e.message+'\nCheck /cancelrestock '+f.q.id+' before retrying.');}finally{cancelRestockBusy.delete(f.q.id);}
});
function fulfillmentOrder(id,itemId){const o=(data.orders||[]).find(x=>String(x.id)===String(id)||String(x.orderCode)===String(id));return {o,item:o?.items?.find(x=>String(x.id)===String(itemId))};}
function fulfillmentChoices(o,item){return stocks.flatMap(st=>(st.profiles||[]).filter(p=>!direct.kind(item.product||o.product,data)&&!customerDelivery.stockError(o,item,st,p,dhakaToday())).map(p=>({stockId:st.id,profileId:p.id,label:st.id+' · '+p.profile+' · '+st.email,expiry:st.originalExpiry,assigned:String(item.stockId)===String(st.id)&&String(item.stockProfileId)===String(p.id)}))).sort((a,b)=>String(a.expiry).localeCompare(String(b.expiry)));}
app.get("/api/admin/orders/:id/items/:itemId/fulfillment",(req,res)=>{
 if(!adminAuth(req,res))return;const {o,item}=fulfillmentOrder(req.params.id,req.params.itemId);if(!item)return res.status(404).json({ok:false,error:'Order item not found'});
 const reason=customerDelivery.error(o,item);res.set('Cache-Control','no-store');return res.json({ok:true,eligible:!reason,reason,choices:reason?[]:fulfillmentChoices(o,item),manualAllowed:!reason&&!o.resellerId&&!item.stockId&&!item.stockProfileId,directKind:direct.kind(item.product||o.product,data),assigned:Boolean(item.stockId&&item.stockProfileId)});
});
async function assignFulfillment(o,item,st,p,actor){
 if(!item||!st||!p)throw Error('Order item or active stock profile not found');
 if(direct.kind(item.product||o.product,data))throw Error('Use manual delivery for VPN or Netflix.');
 if(customerFulfillmentLocks.has(item.id))throw Error('Delivery is already in progress.');
 const undo=customerDelivery.assign(o,item,st,p,dhakaToday());const oldHistory=(o.history||[]).slice();
 try{recordOrderEvent(o,'ITEM_ASSIGNED',actor,{itemId:item.id,stockId:st.id,profileId:p.id});await saveData({strict:true});}
 catch(e){undo();o.history=oldHistory;throw e;}
}
async function deliverFulfillment(o,item,actor,manual=null){
 if(o.isTest===true||o.sandbox===true)throw Error('Test fulfillment retired; review any existing allocation.');
 const reason=customerDelivery.error(o,item);if(reason)throw Error(reason);
 if(customerFulfillmentLocks.has(item.id))throw Error('Delivery is already in progress.');
 const today=dhakaToday(),recipient=customerDelivery.recipient(o,item);
 let st,profile,rendered,manualPlan,expiry;
 if(manual){manualPlan=customerDelivery.manualPayload(o,item,manual,data,today);expiry=manualPlan.expiry;}
 else{st=stocks.find(x=>x.id===item.stockId);profile=st?.profiles?.find(x=>x.id===item.stockProfileId);if(!st||!profile)throw Error('Active stock profile must be assigned before delivery');const problem=customerDelivery.stockError(o,item,st,profile,today);if(problem)throw Error(problem);if(direct.kind(item.product||o.product,data))throw Error('Use manual delivery for VPN or Netflix.');expiry=profile.customerExpiry||isoPlusDays(today,Math.max(1,Number(item.durationDays)||30));}
 customerFulfillmentLocks.add(item.id);
 const priorAttempt=item.deliveryAttempt,priorStatus=item.status;
 const deliveredAt=new Date().toISOString(),template=selectedDeliveryTemplate(o.resellerId?'reseller':'customer');
 const shownItem={...item,customerExpiry:expiry,status:'Completed',deliveredAt};
 try{
  if(manualPlan?.kind==='direct')rendered=direct.render(o,shownItem,manualPlan.payload,expiry);
  else{const source=manualPlan?{product:item.product||o.product,email:manualPlan.payload.email,password:manualPlan.payload.password}:st,slot=manualPlan?{profile:manualPlan.payload.profile,pin:manualPlan.payload.pin,customerExpiry:expiry}:profile;rendered=spotifyStock.isSpotify(item.product||o.product)?spotifyStock.render(o,shownItem,source,fmtDate(expiry)):deliveryCardMessage(o,shownItem,source,slot,expiry);}
  item.deliveryAttempt={at:deliveredAt,by:String(actor),mode:manual?'manual':'stock'};item.status='Processing';
  try{await saveData({strict:true});}catch(e){if(priorAttempt===undefined)delete item.deliveryAttempt;else item.deliveryAttempt=priorAttempt;item.status=priorStatus;throw Error('Could not save delivery attempt. No message was sent.');}
  let sent;try{sent=manual?await sendPreviewMessage(recipient,rendered):await runDeliveryGallery({chat:{id:Number(recipient)},telegram:bot.telegram},item.product||o.product, ['spinner','dots','native'][require('node:crypto').randomInt(3)],{orderId:o.id,packageName:item.packageName||'Standard',email:manualPlan?.payload?.email||st.email,password:manualPlan?.payload?.password||st.password,profile:manualPlan?.payload?.profile||profile?.profile||item.profileName||'N/A',pin:manualPlan?.payload?.pin||profile?.pin||item.pin||'N/A',expiry:fmtDate(expiry)});}catch(e){
    const code=Number(e?.response?.error_code||e?.response?.status||e?.statusCode||0);
    if(code>=400&&code<500){delete item.deliveryAttempt;item.status=priorStatus;await saveData({strict:true});throw Error('Telegram refused the message. Check the customer bot access and retry.');}
    throw Error('Telegram delivery result is uncertain. Review the customer chat before another delivery.');
  }
  o.deliveryTemplateKey=template;item.status='Completed';item.deliveredAt=deliveredAt;item.customerExpiry=expiry;item.customerValidityPending=false;
  if(manualPlan){
   item.manualDelivery=true;
   if(manualPlan.kind==='direct')item.directDelivery=manualPlan.payload;
   else Object.assign(item,{accountEmail:manualPlan.payload.email,accountPassword:manualPlan.payload.password,profileName:manualPlan.payload.profile,pin:manualPlan.payload.pin});
  }else{
   Object.assign(profile,{customerId:recipient,customerLinked:!sandbox.isOrder(o),customerName:item.customerName||o.customerName||'',customerExpiry:expiry,extraDaysRequired:domain.extraDays(expiry,st.originalExpiry),reservedForItemId:null,assignedOrderItemId:item.id,resellerId:o.resellerId||null,status:'Running',linkedAt:profile.linkedAt||deliveredAt,customerExpiryReminderSent:{}});
   Object.assign(item,{accountEmail:st.email,accountPassword:st.password,profileName:profile.profile,pin:profile.pin||'N/A',originalExpiry:st.originalExpiry,extraDaysRequired:profile.extraDaysRequired});
  }
  if(item.accountEmail)item.deliverySnapshot={accountEmail:item.accountEmail,accountPassword:item.accountPassword,profileName:item.profileName,pin:item.pin,customerExpiry:expiry,deliveredAt};
  domain.trackTelegramMessage(item,{chatId:sent.chat.id,messageId:sent.message_id,kind:'delivery'});
  if(st&&profile){
   domain.trackTelegramMessage(profile,{chatId:sent.chat.id,messageId:sent.message_id,kind:'delivery'});
   if(sandbox.isOrder(o))profile.testOrderId=o.id;
   const occupied=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=='Deleted'&&(p.customerId||p.customerLinked||p.assignedOrderItemId||p.reservedForItemId)).length;
   st.status=occupied>=domain.slotLimit(st.product)?'Fully Allocated':occupied?'Partially Allocated':'Available';st.updatedAt=deliveredAt;
  }
  delete item.deliveryAttempt;o.status=domain.aggregateOrderStatus(o);o.updatedAt=deliveredAt;
  recordOrderEvent(o,'ITEM_DELIVERED',actor,{itemId:item.id,recipient,mode:manual?'manual':'stock'});
  try{await saveData({strict:true});}catch(e){item.deliveryAttempt={at:deliveredAt,by:String(actor),mode:manual?'manual':'stock',sentMessageId:sent.message_id};throw Error('Message sent; save needs review. Do not send again.');}
  try{await syncOrderTelegramMessages(o);}catch{}
  return {ok:true,delivered:true,item:{id:item.id,status:item.status}};
 }finally{customerFulfillmentLocks.delete(item.id);}
}
app.post("/api/admin/orders/:id/items/:itemId/assign",async(req,res)=>{
 if(!adminAuth(req,res))return;const {o,item}=fulfillmentOrder(req.params.id,req.params.itemId),st=stocks.find(x=>x.id===req.body?.stockId),p=st?.profiles?.find(x=>x.id===req.body?.profileId);
 try{await assignFulfillment(o,item,st,p,webUser(req).id);res.json({ok:true,item:{id:item.id,status:item.status,stockId:item.stockId,stockProfileId:item.stockProfileId}});}catch(e){res.status(409).json({ok:false,error:e.message});}
});
app.post("/api/admin/orders/:id/items/:itemId/deliver",async(req,res)=>{
 if(!adminAuth(req,res))return;const {o,item}=fulfillmentOrder(req.params.id,req.params.itemId);
 try{res.json(await deliverFulfillment(o,item,webUser(req).id));}catch(e){res.status(409).json({ok:false,error:e.message});}
});
app.post("/api/admin/orders/:id/items/:itemId/manual-deliver",async(req,res)=>{
 if(!adminAuth(req,res))return;const {o,item}=fulfillmentOrder(req.params.id,req.params.itemId);
 try{res.json(await deliverFulfillment(o,item,webUser(req).id,req.body||{}));}catch(e){res.status(409).json({ok:false,error:e.message});}
});
app.get("/api/admin/test-orders",(req,res)=>{const u=webUser(req);if(!u)return res.status(401).json({ok:false});if(!ADMIN_IDS.has(String(u.id)))return res.status(403).json({ok:false});const items=(data.orders||[]).filter(o=>o.isTest===true).slice().reverse();const ledger=(data.ledger||[]).filter(x=>x.isTest===true);const totals={orders:items.length,amount:items.reduce((n,o)=>n+Number(o.price||0),0),items:items.reduce((n,o)=>n+(o.items||[]).length,0),delivered:items.reduce((n,o)=>n+(o.items||[]).filter(i=>i.status==='Completed').length,0)};res.json({ok:true,items,totals,resellers:Object.entries(data.resellers||{}).filter(([,r])=>r.active).map(([id,r])=>({id,name:r.name||id})),products:resellerProductCatalog().filter(p=>!serviceDelivery.manual(p)).map(p=>({id:String(p.id||p.name),name:p.name,package:p.package||p.duration||'Standard',durationDays:Number(p.durationDays||0),price:Number(p.price||stockPrices[p.name]||0),active:p.active!==false})),testLedger:ledger});});
app.post("/api/admin/test-orders",(req,res)=>{if(!adminAuth(req,res))return;return res.status(410).json({ok:false,error:"Test order creation retired"});});
app.delete("/api/admin/test-orders/:id",(req,res)=>{if(!adminAuth(req,res))return;return res.status(410).json({ok:false,error:"Legacy test deletion disabled; safe retirement requires verified references."});});



const requestNotifyLocks=new Set();
async function notifyProductRequests(){
 for(const q of data.productRequests||[]){
  if(q.status!=='Pending'||requestNotifyLocks.has(q.id)||!data.resellers?.[q.resellerId]?.active)continue;
  const p=productRequests.match(data,q,resellerProductCatalog(),dhakaToday(),domain.isAvailableProfile);if(!p)continue;
  requestNotifyLocks.add(q.id);
  try{
   await bot.telegram.sendMessage(Number(q.resellerId),'✅ <b>PRODUCT AVAILABLE</b>\n'+esc(p.brand||p.name)+' · '+esc(p.package||'Standard')+'\nYour request '+esc(q.id)+' has matching stock. Open the shop to place your order.',{parse_mode:'HTML',reply_markup:{inline_keyboard:[[{text:'ORDER NOW',callback_data:'rs:shop',style:'success'}]]}});
   q.status='Available';q.notifiedAt=new Date().toISOString();q.matchedProduct=p.name;await saveData();
  }catch(e){console.error('Product request notification failed:',q.id,e.message);}
  finally{requestNotifyLocks.delete(q.id);}
 }
}
async function submitNewProductRequest(uid,name){
 const result=productRequests.create(data,uid,name);
 if(result.created){await saveData({strict:true});for(const admin of ADMIN_IDS){try{await adminTopics.telegram('stock',bot.telegram).sendMessage(Number(admin),'🔔 <b>PRODUCT REQUEST · '+esc(result.request.name)+'</b>\nReseller: '+esc(data.resellers?.[uid]?.name||uid)+'\nRequest: <code>'+esc(result.request.id)+'</code>\nAdd the product/package and available stock to notify the reseller.',{parse_mode:'HTML',reply_markup:{inline_keyboard:[[{text:'VIEW PRODUCT REQUESTS',callback_data:'rq:admin'}]]}});}catch(e){console.error('Product request admin notification failed:',result.request.id);}}}
 await notifyProductRequests();return result;
}
async function adminProductRequests(ctx){
 if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;
 const rows=(data.productRequests||[]).filter(q=>q.status==='Pending').slice().reverse().slice(0,20);
 return ctx.reply('📋 PRODUCT REQUESTS\n'+(rows.length?rows.map(q=>q.id+' · '+q.name+' · '+String(data.resellers?.[q.resellerId]?.name||q.resellerId).slice(0,50)).join('\n'):'No pending requests.')+'\n\nMatching available stock sends an automatic notification.',{reply_markup:{inline_keyboard:[[{text:'CHECK AVAILABLE STOCK',callback_data:'rq:check',style:'success'}]]}});
}
bot.command('productrequests',adminProductRequests);
bot.action('rq:admin',async ctx=>{await ctx.answerCbQuery();return adminProductRequests(ctx);});
bot.action('rq:check',async ctx=>{await ctx.answerCbQuery();if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;await notifyProductRequests();return adminProductRequests(ctx);});

const directFlows=new Map(),directLocks=new Set();
const directMenuLabels=new Set(['📦 MANUAL DELIVERY','▶️ YOUTUBE REQUESTS','▶ YOUTUBE REQUESTS','⎚ YOUTUBE REQUESTS','💳 DUE REQUESTS','📋 PRODUCT REQUESTS','🧪 SANDBOX ORDERS','📦 STOCK CENTER','🤝 RESELLER MANAGEMENT','📊 PURCHASE & DUE','🔎 ORDER SEARCH','⌕ ORDER SEARCH','Back','Cancel','Main Menu']);
const directAdmin=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
async function directOrderMenu(ctx,id){
 if(!directAdmin(ctx))return;
 const order=(data.orders||[]).find(o=>o.id===id&&o.resellerId);
 if(!order)return ctx.reply('Order not found.');
 const items=(order.items||[]).filter(i=>direct.manualEligible(data,order,i,{replacement:true}));
 if(!items.length)return ctx.reply('No eligible undelivered item. For closed orders use Order Search.');
 return ctx.reply('DIRECT DELIVERY · '+order.id,{reply_markup:{inline_keyboard:items.map(i=>[{text:(i.status==='Completed'?'Replace ':'Deliver ')+i.id+' · '+String(i.product).slice(0,30),callback_data:'dd:item:'+i.id}])}});
}
async function openDirectDelivery(ctx){if(!directAdmin(ctx))return;const id=String(ctx.message?.text||'').startsWith('/')?String(ctx.message.text).trim().split(/\s+/)[1]:null;if(id)return directOrderMenu(ctx,id);const rows=(data.orders||[]).filter(o=>o.resellerId&&(o.items||[]).some(i=>direct.manualEligible(data,o,i))).slice().reverse().slice(0,15);if(!rows.length)return ctx.reply('DIRECT DELIVERY · No pending orders.');return ctx.reply('DIRECT DELIVERY · Select an order',{reply_markup:{inline_keyboard:rows.map(o=>[{text:o.id+' · '+String(o.product).slice(0,35),callback_data:'dd:open:'+o.id}])}});}
bot.command('directdelivery',openDirectDelivery);
function customerDeliveryUrl(order){const base=process.env.WEB_APP_URL;if(!base)return '';return new URL('/order-search.html?order='+encodeURIComponent(order.id),base).href;}
const nativeDeliverySelections=new Map();
function nativeDeliveryToken(ctx,order,item,choice){const now=Date.now();for(const [k,v] of nativeDeliverySelections)if(v.expires<now)nativeDeliverySelections.delete(k);const token=require('node:crypto').randomBytes(12).toString('hex');nativeDeliverySelections.set(token,{admin:String(ctx.from.id),orderId:order.id,itemId:item.id,stockId:choice.stockId,profileId:choice.profileId,expires:now+300000});return token;}
async function customerDeliveryMenu(ctx,orderId){
 if(!directAdmin(ctx))return;
 const rows=(data.orders||[]).filter(o=>!o.resellerId&&!o.isTest&&(o.items||[]).some(i=>!customerDelivery.error(o,i)));
 if(orderId){const o=rows.find(o=>String(o.id)===String(orderId)||String(o.orderCode)===String(orderId));if(!o)return ctx.reply('No verified customer item awaiting delivery for this order.');const url=customerDeliveryUrl(o);const kb=(o.items||[]).filter(i=>!customerDelivery.error(o,i)&&!direct.kind(i.product||o.product,data)).map(i=>[Markup.button.callback('ASSIGN / DELIVER · '+String(i.id).slice(0,26),'custdel:stock:'+i.id)]);if(url)kb.push([Markup.button.webApp('OPEN DELIVERY MANAGEMENT',url)]);if(!kb.length)return ctx.reply('Open Admin Order Search in the Mini App.');return ctx.reply('CUSTOMER DELIVERY · '+o.id+'\n'+String(o.product||'Order')+'\nPayment: '+o.paymentStatus+'\nChoose a stock profile here, or open Delivery Management for manual credentials.',Markup.inlineKeyboard(kb));}
 const kb=rows.slice().reverse().slice(0,20).map(o=>[Markup.button.callback(String(o.id)+' · '+String(o.product||'Order').slice(0,24),'custdel:open:'+o.id)]);
 kb.push([Markup.button.callback('RESELLER DIRECT DELIVERY','custdel:reseller')]);
 return ctx.reply('MANUAL DELIVERY · Verified customer orders\n'+rows.length+' order(s) waiting for delivery.',Markup.inlineKeyboard(kb));
}
bot.action(/^custdel:stock:([A-Za-z0-9-]+)$/,async ctx=>{
 await ctx.answerCbQuery();if(!directAdmin(ctx))return;
 const o=(data.orders||[]).find(o=>!o.resellerId&&(o.items||[]).some(i=>i.id===ctx.match[1])),item=o?.items?.find(i=>i.id===ctx.match[1]);const reason=customerDelivery.error(o,item);if(reason)return ctx.reply(reason);
 const choices=fulfillmentChoices(o,item);const url=customerDeliveryUrl(o);const kb=choices.slice(0,15).map(choice=>[Markup.button.callback((choice.assigned?'ASSIGNED · ':'')+choice.label.slice(0,55),'custdel:choose:'+nativeDeliveryToken(ctx,o,item,choice))]);if(url)kb.push([Markup.button.webApp(choices.length?'ALL OPTIONS / MANUAL DELIVERY':'MANUAL DELIVERY',url)]);
 return ctx.reply('Choose stock profile · '+item.id+'\n'+(choices.length?choices.length+' eligible profile(s).':'No eligible stock; manual delivery is available in the Mini App.'),kb.length?Markup.inlineKeyboard(kb):{});
});
bot.action(/^custdel:choose:([a-f0-9]{24})$/,async ctx=>{
 await ctx.answerCbQuery();if(!directAdmin(ctx))return;const token=ctx.match[1],v=nativeDeliverySelections.get(token);if(!v||v.admin!==String(ctx.from.id)||v.expires<Date.now())return ctx.reply('Selection expired. Reopen Delivery Management.');
 const {o,item}=fulfillmentOrder(v.orderId,v.itemId),st=stocks.find(x=>x.id===v.stockId),p=st?.profiles?.find(x=>x.id===v.profileId);const reason=customerDelivery.stockError(o,item,st,p,dhakaToday());if(reason)return ctx.reply(reason);
 return ctx.reply('CONFIRM CUSTOMER DELIVERY\nOrder: '+o.id+'\nProduct: '+item.product+'\nStock: '+st.id+'\nProfile: '+p.profile+'\nOriginal customer: '+customerDelivery.recipient(o,item)+'\nPayment: Verified\nPrice stays unchanged.',Markup.inlineKeyboard([[Markup.button.callback('CONFIRM DELIVER','custdel:send:'+token)],[Markup.button.callback('CANCEL','custdel:cancel:'+token)]]));
});
bot.action(/^custdel:cancel:([a-f0-9]{24})$/,async ctx=>{await ctx.answerCbQuery();if(!directAdmin(ctx))return;const v=nativeDeliverySelections.get(ctx.match[1]);if(v?.admin===String(ctx.from.id))nativeDeliverySelections.delete(ctx.match[1]);return ctx.reply('Delivery cancelled.');});
bot.action(/^custdel:send:([a-f0-9]{24})$/,async ctx=>{
 await ctx.answerCbQuery();if(!directAdmin(ctx))return;const token=ctx.match[1],v=nativeDeliverySelections.get(token);if(!v||v.admin!==String(ctx.from.id)||v.expires<Date.now())return ctx.reply('Selection expired. Reopen Delivery Management.');nativeDeliverySelections.delete(token);
 const {o,item}=fulfillmentOrder(v.orderId,v.itemId),st=stocks.find(x=>x.id===v.stockId),p=st?.profiles?.find(x=>x.id===v.profileId);const reason=customerDelivery.stockError(o,item,st,p,dhakaToday());if(reason)return ctx.reply(reason);
 try{if(String(item.stockId)!==String(st.id)||String(item.stockProfileId)!==String(p.id))await assignFulfillment(o,item,st,p,ctx.from.id);await deliverFulfillment(o,item,ctx.from.id);return ctx.reply('✅ Customer delivery completed · '+item.id);}catch(e){return ctx.reply(e.message);}
});

bot.command('deliverorder',ctx=>{if(!directAdmin(ctx))return;const value=String(ctx.message?.text||'').replace(/^\/deliverorder(?:@\w+)?\s*/i,'').trim();if(!value)return customerDeliveryMenu(ctx);const exact=(data.orders||[]).find(o=>String(o.id)===value||String(o.orderCode)===value);const id=exact?value:extractField('order',value);return id?customerDeliveryMenu(ctx,id):ctx.reply('Send one Order ID, e.g. /deliverorder EHG-7K4P9Q2M');});
bot.action(/^custdel:open:([A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();return customerDeliveryMenu(ctx,ctx.match[1]);});
bot.action('custdel:reseller',async ctx=>{await ctx.answerCbQuery();return openDirectDelivery(ctx);});
bot.hears('📦 MANUAL DELIVERY',ctx=>customerDeliveryMenu(ctx));
bot.hears('⎚ YOUTUBE REQUESTS',async ctx=>{if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;return showYoutubeAdminList(ctx);});
bot.hears('📋 PRODUCT REQUESTS',adminProductRequests);
bot.hears('🧪 SANDBOX ORDERS',async ctx=>{if(ctx.chat?.type!=='private'||!await requireAdmin(ctx))return;return sandboxOrderList(ctx);});
bot.action(/^dd:open:([A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();return directOrderMenu(ctx,ctx.match[1]);});
bot.action(/^dd:item:([A-Za-z0-9-]+)$/,async ctx=>{await ctx.answerCbQuery();if(!directAdmin(ctx))return;const o=(data.orders||[]).find(o=>o.resellerId&&(o.items||[]).some(i=>i.id===ctx.match[1]));const i=o?.items?.find(i=>i.id===ctx.match[1]);if(!direct.manualEligible(data,o,i,{replacement:true}))return ctx.reply('Item is unavailable for manual delivery.');
 stockFlows.delete(ctx.from.id);directFlows.set(String(ctx.from.id),{order:o.id,item:i.id,expires:Date.now()+300000,step:direct.netflix(i.product)?'link':'type'});
 return ctx.reply(direct.netflix(i.product)?'Send the HTTPS Netflix delivery link. Replacement preserves existing expiry and price.':'Choose VPN credential type.',direct.netflix(i.product)?{}:{reply_markup:{inline_keyboard:[[{text:'LOGIN / PASSWORD',callback_data:'dd:type:login'},{text:'ACTIVATION CODE',callback_data:'dd:type:code'}]]}});
});
bot.action(/^dd:type:(login|code)$/,async ctx=>{await ctx.answerCbQuery();if(!directAdmin(ctx))return;const f=directFlows.get(String(ctx.from.id));if(!f||f.step!=='type'||f.expires<Date.now())return ctx.reply('Delivery session expired.');f.step=ctx.match[1];return ctx.reply(f.step==='login'?'Send account ID and password on two separate lines.':'Send activation code.');});
bot.on('text',async(ctx,next)=>{
 const key=String(ctx.from.id),f=directFlows.get(key);if(!f||!directAdmin(ctx))return next();if(isMenuInput(ctx.message.text,screenMenuLabels,directMenuLabels)){directFlows.delete(key);return next();}
 if(f.expires<Date.now()){directFlows.delete(key);return ctx.reply('Delivery session expired.');}
 const o=(data.orders||[]).find(o=>o.id===f.order),i=o?.items?.find(i=>i.id===f.item);
 if(!direct.manualEligible(data,o,i,{replacement:true})||directLocks.has(i.id)){directFlows.delete(key);return ctx.reply('Item is no longer available.');}
 const raw=String(ctx.message.text||'').trim();let payload;
 try{if(f.step==='login'){const parts=raw.split(/\r?\n/);if(parts.length!==2)throw Error('Send exactly two lines.');payload=direct.credentials('login',{email:parts[0],password:parts[1]});}else if(f.step==='link')payload=direct.credentials('link',{link:raw});else if(f.step==='code')payload=direct.credentials('code',{code:raw});else return ctx.reply('Choose credential type first.');}catch(e){return ctx.reply(e.message);}
 directFlows.delete(key);directLocks.add(i.id);
 try{
 const replacement=i.status==='Completed',deliveredToday=dhakaToday(),expiry=i.customerExpiry||direct.datePlus(deliveredToday,Math.max(1,Number(i.durationDays)||30));
 if(replacement&&!i.directDelivery)throw Error('Legacy delivery must be reviewed manually.');
 const originalStatus=i.status;i.status='Processing';
 const prior=(i.telegramMessages||[]).filter(ref=>ref.kind==='delivery'&&String(ref.chatId)===String(o.resellerId));
 const sent=await sendPreviewMessage(o.resellerId,direct.render(o,i,payload,expiry));
 direct.complete(o,i,payload,deliveredToday);domain.trackTelegramMessage(i,{chatId:sent.chat.id,messageId:sent.message_id,kind:'delivery'});o.status=domain.aggregateOrderStatus(o);o.updatedAt=new Date().toISOString();await saveData({strict:true});
 for(const ref of prior){try{await bot.telegram.deleteMessage(Number(ref.chatId),Number(ref.messageId));}catch{}i.telegramMessages=(i.telegramMessages||[]).filter(x=>!(String(x.chatId)===String(ref.chatId)&&Number(x.messageId)===Number(ref.messageId)));}
 await saveData();try{await syncOrderTelegramMessages(o);}catch{}
 try{await bot.telegram.deleteMessage(ctx.chat.id,ctx.message.message_id);}catch{}
 return ctx.reply('✅ '+(replacement?'Replacement delivered':'Delivery completed')+' · '+i.id+' · Valid until '+fmtDate(expiry)+'. Order price unchanged.');
 }catch(e){if(i.status==='Processing')i.status=i.directDelivery?'Completed':'Manual Delivery';return ctx.reply('Delivery could not be completed. Review order before retrying.');}
 finally{directLocks.delete(i.id);}
});

const sandboxRestoreSessions=new Map();
function sandboxAccess(ctx){return ctx.chat?.type==='private'&&(isAdmin(ctx)||(sandbox.isOwner(ctx.from.id)&&resellerAccess.enabled(data.resellers?.[String(ctx.from.id)])));}
async function sandboxOrderList(ctx){
 if(!sandboxAccess(ctx))return;
 const rows=[...(data.orders||[]),...(data.youtubeRequests||[])].filter(sandbox.isOrder).slice().reverse().slice(0,15);
 return ctx.reply('🧪 <b>SANDBOX ORDERS</b>\nTest due: ৳'+sandbox.due(data,sandbox.UID)+'\nSelect an order to restore. Only new sandbox orders are listed.',{parse_mode:'HTML',...(rows.length?{reply_markup:{inline_keyboard:rows.map(o=>[{text:o.id+' · '+String(o.product||'Order').slice(0,28)+' · ৳'+o.price,callback_data:'sb:restore:'+o.id}])}}:{})});
}
bot.command('sandbox',sandboxOrderList);
bot.action('sb:list',async ctx=>{await ctx.answerCbQuery();return sandboxOrderList(ctx);});
bot.action(/^sb:restore:([A-Za-z0-9-]+)$/,async ctx=>{
 await ctx.answerCbQuery();if(!sandboxAccess(ctx))return;
 try{const o=sandbox.restorable(data,ctx.match[1]),token=crypto.randomBytes(6).toString('hex');sandboxRestoreSessions.set(String(ctx.from.id),{id:o.id,token,expires:Date.now()+300000});
 return ctx.reply('Restore '+o.id+'? Stock will be released only if it still belongs to this sandbox order. Test due will be removed. For stocked items, confirm only after stopping access and if any activation code is unused. Manual deliveries without stock are cleared from test records only; no link or credential is added to stock and external access is not revoked.',{reply_markup:{inline_keyboard:[[{text:'CONFIRM RESTORE',callback_data:'sb:confirm:'+token,style:'danger'}],[{text:'CANCEL',callback_data:'sb:list'}]]}});
 }catch(e){return ctx.reply(e.message);}
});
bot.action(/^sb:confirm:([a-f0-9]{12})$/,async ctx=>{
 await ctx.answerCbQuery();if(!sandboxAccess(ctx))return;
 const key=String(ctx.from.id),f=sandboxRestoreSessions.get(key);if(!f||f.token!==ctx.match[1]||f.expires<Date.now())return ctx.reply('Confirmation expired. Open /sandbox again.');
 sandboxRestoreSessions.delete(key);let result;
 try{result=sandbox.restore(data,f.id,ctx.from.id,dhakaToday(),domain.slotLimit);await saveData({strict:true});result.unlock();}
 catch(e){result?.rollback();return ctx.reply('Restore failed: '+e.message);}
 let removed=0;for(const ref of result.refs){try{if(String(ref.chatId)===sandbox.UID||ADMIN_IDS.has(String(ref.chatId))){await bot.telegram.deleteMessage(Number(ref.chatId),Number(ref.messageId));removed++;}}catch{}}
 return ctx.reply('✅ '+f.id+' restored. Test due: ৳'+sandbox.due(data,sandbox.UID)+'. Delivery messages removed: '+removed+'. Expired stock remains unavailable. Manual credentials are not added to stock. Previously copied credentials cannot be revoked.');
});

bot.action(/^delivery_more:([A-Za-z0-9-]+):([A-Za-z0-9-]+)$/,(async ctx=>{const o=(data.orders||[]).find(x=>x.id===ctx.match[1]);const item=o?.items?.find(x=>x.id===ctx.match[2]);if(!o||!item)return ctx.answerCbQuery("Order details are unavailable.",{show_alert:true});const recipient=String(item.customerId||o.customerId||o.resellerId||"");if(String(ctx.from.id)!==recipient&&!isAdmin(ctx))return ctx.answerCbQuery("This delivery belongs to another account.",{show_alert:true});await ctx.answerCbQuery();return ctx.reply(`📦 <b>ADDITIONAL ORDER DETAILS</b>\nOrder: <code>${esc(o.id)}</code>\nItem: <code>${esc(item.id)}</code>\nProduct: ${esc(item.product||o.product)}\nQuantity: ${Number(item.quantity||1)}\nOrder Time: ${esc(dhakaTime(o.createdAt))}\nDelivery Time: ${esc(item.deliveredAt?dhakaTime(item.deliveredAt):"Pending")}`,{parse_mode:"HTML"});}));
bot.action(/^delivery_live:([A-Za-z0-9-]+):([A-Za-z0-9-]+)$/,(async ctx=>{const o=(data.orders||[]).find(x=>x.id===ctx.match[1]);const item=o?.items?.find(x=>x.id===ctx.match[2]);if(!o||!item)return ctx.answerCbQuery("Order not found.",{show_alert:true});const recipient=String(item.customerId||o.customerId||o.resellerId||"");if(String(ctx.from.id)!==recipient&&!isAdmin(ctx))return ctx.answerCbQuery("This order belongs to another account.",{show_alert:true});return ctx.answerCbQuery(`LIVE UPDATE · ${item.status||o.status} · ${item.deliveredAt?dhakaTime(item.deliveredAt):"In progress"}`,{show_alert:true});}));
app.get('/api/admin/reseller-finance',(req,res)=>{if(!adminAuth(req,res))return;const items=resellerFinance.financialRows(data);res.json({ok:true,today:reports.dateKey(new Date()),items});});
app.get('/api/admin/reseller-settings',(req,res)=>{if(!adminAuth(req,res))return;res.json({ok:true,resellers:Object.values(data.resellers||{}).filter(resellerMembership.registered).map(r=>({id:r.id,name:r.name,active:r.active,creditAuthorized:Boolean(r.creditAuthorized),tier:r.tier||'Rate 1',specialPrices:r.specialPrices||{},tierPrices:r.tierPrices||{}})),products:resellerProductCatalog().map(p=>({id:p.id,name:p.name,displayName:p.displayName||p.name,price:Number(p.price||stockPrices[p.name]||0),active:p.active!==false}))});});
app.patch('/api/admin/resellers/:id/credit',async(req,res)=>{if(!adminAuth(req,res))return;const r=data.resellers?.[req.params.id];if(!resellerMembership.registered(r))return res.status(404).json({ok:false,error:'Reseller not found'});const previous={...r};const creditOff=resellerMembership.credit(r,req.body?.authorized===true,webUser(req).id);r.creditAuthorizedAt=new Date().toISOString();r.creditAuthorizedBy=String(webUser(req).id);try{await saveData({strict:true});}catch(e){for(const k of Object.keys(r))delete r[k];Object.assign(r,previous);return res.status(503).json({ok:false,error:'Credit change could not be saved'});}await bot.__ehRefreshResellerAccess?.(req.params.id,r);const notified=creditOff?await bot.__ehNotifyResellerMembership?.(req.params.id,'credit',r):null;res.json({ok:true,notified,reseller:{id:r.id,creditAuthorized:r.creditAuthorized,effectiveRole:resellerAccess.role(data,req.params.id)}});});
app.put('/api/admin/resellers/:id/pricing',(req,res)=>{if(!adminAuth(req,res))return;const r=data.resellers?.[req.params.id];if(!resellerMembership.registered(r))return res.status(404).json({ok:false,error:'Reseller not found'});const tier=String(req.body?.tier||r.tier||'Rate 1');if(!['Rate 1','Rate 2','Rate 3'].includes(tier))return res.status(400).json({ok:false,error:'Invalid rate tier'});const specials=req.body?.specialPrices||{},tierPrices=req.body?.tierPrices||{};for(const [k,v] of Object.entries(specials))if(!Number.isFinite(Number(v))||Number(v)<=0)return res.status(400).json({ok:false,error:`Invalid special price for ${k}`});for(const [t,prices] of Object.entries(tierPrices)){if(!['Rate 1','Rate 2','Rate 3'].includes(t)||!prices||typeof prices!=='object'||Array.isArray(prices))return res.status(400).json({ok:false,error:'Invalid tier price matrix'});for(const [k,v] of Object.entries(prices))if(!Number.isFinite(Number(v))||Number(v)<=0)return res.status(400).json({ok:false,error:`Invalid ${t} price for ${k}`});}r.tier=tier;r.specialPrices={...specials};r.tierPrices=Object.fromEntries(['Rate 1','Rate 2','Rate 3'].map(t=>[t,{...(tierPrices[t]||{})}]));saveData();res.json({ok:true,reseller:{id:r.id,tier:r.tier,specialPrices:r.specialPrices,tierPrices:r.tierPrices}});});
app.get('/api/admin/reseller-customers',(req,res)=>{if(!adminAuth(req,res))return;const q=String(req.query.q||'').trim().toLowerCase();const orders=(data.orders||[]).filter(o=>o.resellerId&&!o.isTest&&(!q||[o.resellerId,o.customerId,o.customerName,o.id,...(o.items||[]).flatMap(i=>[i.id,i.product,i.accountEmail])].some(v=>String(v||'').toLowerCase().includes(q))));const ids=new Set();for(const o of orders){if(o.customerId)ids.add(String(o.customerId));for(const i of o.items||[])if(i.customerId)ids.add(String(i.customerId));}const profiles=[];for(const st of stocks)for(const p of st.profiles||[])if(ids.has(String(p.customerId))||q&&[p.customerName,p.customerId,p.profile].some(v=>String(v||'').toLowerCase().includes(q)))profiles.push({stockId:st.id,product:st.product,profile:p.profile,customerId:p.customerId,customerName:p.customerName,customerExpiry:p.customerExpiry,history:p.history||[]});res.json({ok:true,customers:[...ids].map(id=>({id,name:data.customers?.[id]?.name||orders.find(o=>String(o.customerId)===id)?.customerName||id,orders:orders.filter(o=>String(o.customerId)===id||(o.items||[]).some(i=>String(i.customerId)===id))})),orders,profiles});});
app.post("/api/admin/reseller-settlement",(req,res)=>res.status(410).json({ok:false,error:"Direct settlement is disabled. Verify and confirm a pending due-clearance request."}));
// Public contact redirect uses the authenticated bot's identity, not user input.
app.get("/connect/telegram",(_req,res)=>{
  const username=bot.botInfo?.username;
  res.set("Cache-Control","no-store");
  if(typeof username!=="string"||!/^[A-Za-z0-9_]{5,32}$/.test(username)){
    return res.status(503).type("text").send("Telegram is temporarily unavailable. Please return to /business.html and use WhatsApp.");
  }
  return res.redirect(302,"https://t.me/"+username);
});
app.get("/bridge/update",(_req,res)=>{
 res.set("Cache-Control","no-store");
 return res.sendFile(path.join(__dirname,"lib","sms-bridge-release.json"));
});
app.get("/health",(_req,res)=>res.json({ok:true,service:"EH Gameshop"}));
const PORT=Number(process.env.PORT||3000);

// Only unhandled private reseller text reaches this fallback; checkout and payment flows take precedence.
bot.on('text',async(ctx,next)=>{
 const id=String(ctx.from?.id||''),input=String(ctx.message?.text||'').trim();
 if(ctx.chat?.type!=='private'||String(ctx.chat.id)!==id||isAdmin(ctx)||sandbox.isOwner(id)||!resellerAccess.enabled(data.resellers?.[id])||!input||input.startsWith('/'))return next();
 if(stockFlows.has(ctx.from.id)||directFlows.has(id))return next();
 const name=String(data.resellers[id].name||ctx.from.first_name||'Reseller'),at=new Date().toISOString();
 const messageKey='tg:'+id+':'+String(ctx.message.message_id);
 if((data.tickets||[]).some(t=>t.telegramMessageKey===messageKey))return;
 const ticket={id:'EH-'+String(data.nextTicketId++).padStart(5,'0'),customerId:id,customerName:name,orderId:'',subject:'Reseller message',issue:input.slice(0,4000),status:'Open',telegramMessageKey:messageKey,messages:[{id:'MSG-'+crypto.randomBytes(8).toString('hex'),senderRole:'customer',senderId:id,senderName:name,message:input.slice(0,4000),createdAt:at}],statusHistory:[],createdAt:at};
 (data.tickets||=[]).push(ticket);
 try{await saveData({strict:true});}catch{data.tickets=data.tickets.filter(t=>t!==ticket);return ctx.reply('মেসেজ সংরক্ষণ করা যায়নি। আবার পাঠাও।');}
 for(const a of ADMIN_IDS){try{await supportLinks.sendTicketNotice(adminTopics.telegram('support',bot.telegram),a,data,ticket,{heading:'RESELLER MESSAGE',message:ticket.issue});}catch{console.warn('RESELLER_MESSAGE_NOTICE_FAILED',ticket.id);}}
 return ctx.reply('✅ মেসেজ Support Inbox-এ জমা হয়েছে।');
});

bot.catch(error => console.error("Telegram bot error:", error));
function logCommandMenuError(error) { console.error('Telegram command menu update failed:', error.message); }

async function runResellerSlaChecks(){const now=Date.now();for(const o of data.orders||[]){if(o.isTest||!o.resellerId||!o.deliveryDueAt||o.slaAlertSent||new Date(o.deliveryDueAt).getTime()>now)continue;const pending=(o.items||[]).filter(i=>i.status!=='Completed'&&i.status!=='Rejected');if(!pending.length)continue;for(const adminId of ADMIN_IDS){try{await adminTopics.telegram("orders",bot.telegram).sendMessage(Number(adminId),`⏰ <b>RESELLER 30-MINUTE SLA BREACHED</b>\nOrder: <code>${esc(o.id)}</code>\nReseller: <code>${esc(o.resellerId)}</code>\nPending Items: ${pending.length}\nPlease review stock / delivery.`,{parse_mode:'HTML'});}catch{}}try{await bot.telegram.sendMessage(Number(o.resellerId),`⚠️ Order ${o.id} is taking longer than the 30-minute target. Admin has been alerted.`);}catch{}o.slaAlertSent=true;o.slaBreachedAt=new Date().toISOString();saveData();}}

async function runTicketHoldChecks(){const now=Date.now();for(const t of data.tickets||[]){if(!["Hold","On Hold"].includes(t.status)||!t.reviewAt||t.holdReminderSent||new Date(t.reviewAt).getTime()>now)continue;for(const adminId of ADMIN_IDS){try{await adminTopics.telegram("support",bot.telegram).sendMessage(Number(adminId),`⏰ <b>SUPPORT HOLD REVIEW DUE</b>\nTicket: <code>${esc(t.id)}</code>\nCustomer: <code>${esc(t.customerId)}</code>\nSubject: ${esc(t.subject||t.issue)}`,{parse_mode:"HTML"});}catch(e){console.error("Hold reminder failed",t.id,e.message);}}t.holdReminderSent=true;saveData();}}

let unpaidExpirySweepRunning=false;
async function runUnpaidCheckoutExpiry(){
 if(unpaidExpirySweepRunning)return;
 unpaidExpirySweepRunning=true;
 try{
  const count=await unpaidCheckout.sweep(data,{save:saveData,sync:async order=>{
   await ensureOrderStatusMessage(order,order.customerId);
   await syncOrderTelegramMessages(order);
  },log:(event,id)=>console.warn(event,id)});
  if(count)console.info('UNPAID_CHECKOUTS_EXPIRED',count);
 }finally{unpaidExpirySweepRunning=false;}
}

let telegramStopping=false;
async function runTelegramPolling(bot,{isStopping,sleep,log,now=Date.now}){
 let delay=5000;
 while(!isStopping()){
  const started=now();
  log('info','TELEGRAM_POLLING_START_ATTEMPT');
  try{
   await bot.launch();
   if(isStopping())return;
   log('warn','TELEGRAM_POLLING_ENDED');
  }catch(error){
   if(isStopping())return;
   const code=Number(error?.response?.error_code||error?.code||0);
   // Never dump a Telegram request payload or credentials.
   log('warn',`TELEGRAM_POLLING_INTERRUPTED code=${code||'unknown'}`);
   if(code===409)log('warn','TELEGRAM_POLLING_CONFLICT: retrying after deployment handoff');
   if(code===401||code===403)delay=60000;
  }
  if(now()-started>=120000)delay=5000;
  if(isStopping())return;
  log('info',`TELEGRAM_POLLING_RETRY delay_ms=${delay}`);
  await sleep(delay);
  delay=Math.min(delay*2,60000);
 }
}

async function startApplication() {
  await connectMongoAndLoad();
  // One-time approved identity repair is performed in the process that owns
  // the MongoDB snapshot, before startup handlers can write an older copy.
  if (process.env.CRUNCHYROLL_APPROVED_IDENTITY_REPAIR) {
    try {
      const approval=JSON.parse(process.env.CRUNCHYROLL_APPROVED_IDENTITY_REPAIR);
      const result=await require('./lib/crunchyroll-approved-identity-repair')
        .applyApprovedIdentityRepair(data,approval,saveData);
      console.info('CR_APPROVED_IDENTITY_REPAIR',result.repaired,result.already?'ALREADY_APPLIED':'COMMITTED');
    } catch (error) {
      const marker=/^[A-Z][A-Z0-9_]{1,55}$/.test(error?.message||'')?error.message:'PERSISTENCE_OR_INPUT_ERROR';
      console.warn('CR_APPROVED_IDENTITY_REPAIR_BLOCKED',marker);
    }
  }
  const spotifyBackfill=stocks.filter(st=>spotifyStock.ensureSlot(st,data,dhakaToday()));
  const priceRepair=stockSellingPrice.reconcileSpotify(data.products||[],stocks,dhakaToday());
  if(priceRepair.count)data.products=priceRepair.rows;
  if(spotifyBackfill.length||priceRepair.count){await saveData({strict:true});console.info("SPOTIFY_ACCOUNT_SLOTS_CREATED",spotifyBackfill.length,"SPOTIFY_PACKAGE_PRICE_RECONCILED",priceRepair.count);}
  await require('./lib/sandbox-restock-repair').run(data,{today:dhakaToday,save:saveData,removeMessage:r=>bot.telegram.deleteMessage(Number(r.chatId),Number(r.messageId)),syncOrder:syncOrderTelegramMessages,log:outcomes=>console.info('SANDBOX_RESTOCK_REPAIR',JSON.stringify(outcomes))}).catch(e=>console.error('Sandbox restock repair failed:',e.message));
  await require('./lib/sandbox-restock-repair').runLegacy(data,{today:dhakaToday,save:saveData,removeMessage:r=>bot.telegram.deleteMessage(Number(r.chatId),Number(r.messageId)),syncOrder:syncOrderTelegramMessages,syncStock:syncStockTelegramMessages,log:outcomes=>console.info('LEGACY_SANDBOX_RESTOCK_20261207',JSON.stringify(outcomes))}).catch(e=>console.error('Legacy incident restock failed:',e.message));
  // Verify saved recovery records against current persisted profile and ledger state (no credentials).
  try {
    const recovered=require('./lib/sandbox-restock-repair').targets.slice(0,4).map(([oid,iid])=>{
      const a=(data.sandboxRestores||[]).find(x=>x.orderId===oid&&x.itemId===iid&&x.reason==='sandbox-crunchyroll-legacy-restock-20261207');
      const st=(data.stocks||[]).find(x=>x.id===a?.stockId),p=st?.profiles?.find(x=>x.id===a?.profileId);
      const o=(data.orders||[]).find(x=>x.id===oid),l=(data.ledger||[]).filter(x=>x.orderId===oid);
      return {order:oid,item:iid,repairRecorded:!!a,profileAvailable:!!p&&domain.isAvailableProfile(p),profileUnassigned:!!p&&!p.customerId&&!p.customerLinked&&!p.resellerId&&!p.assignedOrderItemId&&!p.reservedForItemId,orderItemRemoved:!o?.items?.some(x=>x.id===iid),ledgerConsistent:o?l.length===1&&Number(l[0].debit)===Number(o.price):l.length===0,remainingItems:o?.items?.length||0,accountStatus:st?.status,availableSlots:st?stockView.capacity(st,dhakaToday()).ready+stockView.capacity(st,dhakaToday()).empty:null};
    });
    console.info('LEGACY_RESTOCK_VERIFIED_20261207',JSON.stringify(recovered));
  } catch(e) { console.error('Legacy restock verification failed:',e.message); }
  // Purge only test records with no possible live payment, delivery or stock reference.
  try{
    const cleanup=require('./lib/retire-test-orders').retire(data);
    try{if(cleanup.removed)await saveData({strict:true});}catch(e){cleanup.rollback();throw e;}
    let messageRemoved=0;for(const ref of cleanup.refs){if(!ADMIN_IDS.has(String(ref.chatId))&&String(ref.chatId)!==sandbox.UID)continue;try{await bot.telegram.deleteMessage(Number(ref.chatId),Number(ref.messageId));messageRemoved++;}catch{}}
    console.info('TEST_RETIREMENT_RESULT',JSON.stringify({removed:cleanup.removed,blocked:cleanup.blocked,messageRemoved}));
  }catch(e){console.warn('TEST_RETIREMENT_SAVE_FAILED');}
  try{
    const cleanup=require('./lib/retire-test-orders').retireYoutube(data);
    try{if(cleanup.removed||cleanup.policyDisabled)await saveData({strict:true});}catch(e){cleanup.rollback();throw e;}
    let messagesRemoved=0;for(const ref of cleanup.refs){if(!ADMIN_IDS.has(String(ref.chatId))&&String(ref.chatId)!==sandbox.UID)continue;try{await bot.telegram.deleteMessage(Number(ref.chatId),Number(ref.messageId));messagesRemoved++;}catch{}}
    console.info('YOUTUBE_TEST_RETIREMENT_RESULT',JSON.stringify({removed:cleanup.removed,jobsRemoved:cleanup.jobsRemoved,ticketsRemoved:cleanup.ticketsRemoved,blocked:cleanup.blocked,messagesRemoved}));
  }catch(e){console.warn('YOUTUBE_TEST_RETIREMENT_SAVE_FAILED');}
  await youtubeFamilyInvites.initialize().catch(() => console.error('YOUTUBE_FAMILY_MANAGER_NOT_SAVED'));
  if(!data.settings.netflixLinkDeliveryInitialized){const existing=(data.products||[]).find(p=>direct.netflix(p.name));if(existing){Object.assign(existing,{price:150,package:'1 Month',durationDays:30,active:true});}else if((data.products||[]).length){data.products.push({id:'netflix-monthly',name:'Netflix',category:'Entertainment',package:'1 Month',durationDays:30,price:150,active:true,logo:'/assets/netflix.svg',createdAt:new Date().toISOString()});}data.settings.netflixLinkDeliveryInitialized=true;await saveData({strict:true});}
  startSmsMaintenance();
  app.listen(PORT, "0.0.0.0", () => console.log(`EH Gameshop API listening on ${PORT}`));
  void runTelegramPolling(bot,{
    isStopping:()=>telegramStopping,
    sleep:ms=>new Promise(resolve=>setTimeout(resolve,ms)),
    log:(level,message)=>console[level](message)
  }).catch(e=>console.error('Telegram polling supervisor failed:',String(e?.message||'unknown error').slice(0,160)));
  if(process.env.WEB_APP_URL){try{const miniAppUrl=new URL(process.env.WEB_APP_URL);miniAppUrl.searchParams.set("v",process.env.RAILWAY_GIT_COMMIT_SHA||'customer-topup-4');await bot.telegram.setChatMenuButton({menu_button:{type:"web_app",text:"Open EH Gameshop",web_app:{url:miniAppUrl.toString()}}});console.log("Telegram Mini App menu button configured:",miniAppUrl.toString());}catch(e){console.error("Mini App menu button setup failed:",e.message);}}
  void syncCommandMenus(bot.telegram, ADMIN_IDS, data.resellers, logCommandMenuError).catch(logCommandMenuError);
  console.log("EH Gameshop Bot running with MongoDB storage.");
  // Set up real private admin topics before the first scheduled notifications.
  // If Telegram refuses topic creation, continue serving the existing chat.
  for(const adminId of ADMIN_IDS){try{await adminTopics.setup(bot.telegram,adminId);}catch(e){console.error("Admin topic setup incomplete:",String(e?.response?.description||e?.message||"Telegram error").slice(0,160));}}
  runExpiryChecks().catch(e => console.error("Initial expiry check:", e.message));
  runReminderAccountChecks().catch(e => console.error("Initial reminder-only account check:", e.message));
  runTicketHoldChecks().catch(e => console.error("Initial ticket reminder:", e.message));
  await stockBecameAvailable();
  setInterval(()=>stockBecameAvailable().catch(e=>console.error('Scheduled pending reseller stock check:',e.message)),30*1000);
  setInterval(()=>whatsappPayment.notifyResults().catch(()=>console.warn('WHATSAPP_PAYMENT_NOTICE_CHECK_FAILED')),5000);
  setInterval(()=>checkDueReviewWindows().catch(e=>console.error('Due review window check:',e.message)),1000);
  runUnpaidCheckoutExpiry().catch(e=>console.error('Initial unpaid checkout expiry:',e.message));
  setInterval(()=>runUnpaidCheckoutExpiry().catch(e=>console.error('Unpaid checkout expiry:',e.message)),30*1000);
  runResellerSlaChecks().catch(e => console.error("Initial reseller SLA check:", e.message));
  setInterval(()=>runResellerSlaChecks().catch(e=>console.error("Reseller SLA check:",e.message)),60*1000);
  setInterval(() => runExpiryChecks().catch(e => console.error("Scheduled expiry check:", e.message)), 5 * 60 * 1000);
  setInterval(() => runReminderAccountChecks().catch(e => console.error("Scheduled reminder-only account check:", e.message)), 30 * 60 * 1000);
  setInterval(() => runTicketHoldChecks().catch(e => console.error("Scheduled ticket reminder:", e.message)), 60 * 1000);
}

startApplication().catch(error => {
  console.error("Startup failed:", error.message);
  process.exit(1);
});

async function shutdown(signal) {
  if(telegramStopping)return;
  telegramStopping=true;
  // Stop long polling immediately; only then wait for in-flight database writes.
  try { bot.stop(signal); } catch {}
  console.log(`${signal} received; waiting for MongoDB writes...`);
  try { await mongoWriteChain; } catch {}
  try { await mongoClient?.close(); } catch {}
  process.exit(0);
}
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
