'use strict';
// An admin-only diagnostic. It never assigns stock, changes payment or sends
// account credentials. Existing fulfillment and receipt workers retain ownership.
const notice=require('./customer-payment-notice');
const paid=require('./customer-paid-delivery');
const restock=require('./restock-fulfillment');
const topup=require('./topup-catalog');
const direct=require('./direct-delivery');
const closed=new Set(['Cancelled','Canceled','Rejected','Refunded','Expired']);
const done=new Set(['Completed','Rejected','Cancelled','Canceled','Refunded','Expired','Replaced']);
const rank={review:0,stock:1,manual:2,queue:3};
const safe=(v,max=45)=>String(v||'').replace(/[\r\n\x00-\x1f]/g,' ').slice(0,max);
function classify(data,o,now,today){
 if(!o||o.isTest||o.testMode||o.sandbox||o.resellerId||o.paymentStatus!=='Verified'||closed.has(o.status))return null;
 const items=Array.isArray(o.items)?o.items:[];
 if(items.some(i=>i?.isTest||i?.sandbox||i?.testMode))return null;
 if(items.some(i=>!i))return ['review','Malformed order items'];
 if(items.some(i=>i?.deliveryAttempt||i?.deliveryError))return ['review','Delivery evidence requires review'];
 // Observe existing receipt state only. Never write a marker or call the sender.
 if(notice.required(o)){
  if(o.paymentNoticeSentAt)return ['queue','Receipt sent; confirmation save pending'];
  return ['review','Payment receipt pending; verify before resending'];
 }
 if(o.status==='Completed'||items.length&&items.every(i=>i&&done.has(i.status)))return null;
 if(!items.length)return ['review','Order items missing'];
 if(topup.awaitingUid(o))return ['manual','Waiting for player UID'];
 if(o.orderType==='Free Fire Top-up')return ['manual','Waiting for authorized top-up'];
 if(!paid.paid(data,o))return ['review','Payment or order evidence needs checking'];
 const open=items.filter(i=>!done.has(i.status));
 if(open.some(i=>i.stockId||i.stockProfileId||i.deliveredAt||i.customerNotifiedAt||(i.telegramMessages||[]).some(r=>r.kind==='delivery')))return ['review','Existing assignment or send evidence'];
 if(o.fulfillmentType==='invite'){
  const jobs=(data.youtubeFamilyInvites||[]).filter(j=>j.orderId===o.id);
  if(jobs.some(j=>['review','cancel_review','sent','failed'].includes(j.state)))return ['review','Invitation result needs reconciliation'];
  if(jobs.some(j=>['queued','claimed','running'].includes(j.state)))return ['queue','Invitation worker queue'];
  if(paid.familyEligible(data,o)||o.customerFamilyAuto)return ['queue','Waiting for invitation worker / verified capacity'];
  return ['manual','Invitation needs admin review'];
 }
 if(o.fulfillmentType==='activation'||o.fulfillmentType==='uid'||o.deliveryMode==='Manual'||open.some(i=>['activation','uid','invite'].includes(i.fulfillmentType)))return ['manual','Manual service or activation'];
 if(open.some(i=>i.status==='Awaiting Stock'&&paid.vpnItem(data,o,i)))return ['queue','VPN queue; check matching stock'];
 if(open.some(i=>restock.choice(data,o,i,today)))return ['queue','Matching stock exists; auto queue'];
 if(open.some(i=>restock.eligible(data,o,i)))return ['stock','No eligible matching stock'];
 if(open.some(i=>direct.kind(i.product||o.product,data)))return ['manual','Manual / direct fulfillment'];
 return ['review','Delivery state needs checking'];
}
function collect(data,{now=Date.now(),today,minAge=10*60000,maxAge=Infinity}={}){
 const rows=[];
 if(!today)today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dhaka',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 for(const o of data.orders||[]){
  const verified=Date.parse(o.paymentVerifiedAt),age=Number.isFinite(verified)?Math.max(0,now-verified):null;
  if(age!==null&&(age<minAge||age>maxAge))continue;
  const reason=classify(data,o,now,today);if(!reason)continue;
  rows.push({id:safe(o.id),product:safe(o.product||o.packageName),kind:reason[0],reason:reason[1],ageMinutes:age===null?null:Math.floor(age/60000)});
 }
 return rows.sort((a,b)=>rank[a.kind]-rank[b.kind]||(b.ageMinutes??Infinity)-(a.ageMinutes??Infinity)||a.id.localeCompare(b.id));
}
function render(rows){
 const counts={review:0,stock:0,manual:0,queue:0};
 for(const r of rows)counts[r.kind]++;
 const list=rows.slice(0,20).map(r=>r.id+' · '+r.product+'\n'+r.reason+(r.ageMinutes===null?' (age unknown)':' ('+r.ageMinutes+'m)'));
 return ['🛠 ORDER RECOVERY','Verified customer orders waiting 10+ min or unknown age',
 'Review: '+counts.review+' | Stock: '+counts.stock+' | Manual: '+counts.manual+' | Queue: '+counts.queue,
 '',...(list.length?list:['No blocked orders found.']),...(rows.length>20?['','+'+(rows.length-20)+' more orders']:[]),
 '','Read-only. Do not collect another payment or repeat uncertain delivery.'].join('\n');
}
const escape=v=>String(v).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function rich(rows){
 const lines=render(rows).split('\n').slice(1).filter(Boolean);
 return '<h2>🛠 ORDER RECOVERY</h2>'+lines.map(line=>'<p>'+escape(line)+'</p>').join('')+
 '<tg-button-row><tg-button type="callback_data" data="recovery:refresh">REFRESH</tg-button></tg-button-row>';
}
// Fallback only when Telegram explicitly rejected the rich request.
function formatRejected(error){
 const r=error?.response;
 if(!r||r.ok!==false)return false;
 const d=String(r.description||'').toLowerCase();
 return Number(r.error_code)===404&&/not found|unknown method/.test(d)||
 Number(r.error_code)===400&&/rich.message|rich_message|can't parse|cannot parse|unsupported.*(html|format|method)|invalid.*(html|format)|message text is empty/.test(d);
}
function register({bot,isAdmin,getData}){
 const allowed=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
 const refresh={inline_keyboard:[[{text:'REFRESH',callback_data:'recovery:refresh'}]]};
 async function show(ctx,edit=false){
  if(!allowed(ctx))return;
  const data=getData();
  if(!data||!Array.isArray(data.orders))return ctx.reply('Order data is not ready. Try /recovery again shortly.');
  const rows=collect(data),chat_id=ctx.chat.id,message_id=ctx.callbackQuery?.message?.message_id;
  if(edit&&!Number.isInteger(message_id))return;
  // A basic fallback card refreshes directly as basic text.
  const message=ctx.callbackQuery?.message;
  async function basicEdit(){
   try{return await ctx.telegram.callApi('editMessageText',{chat_id,message_id,text:render(rows),reply_markup:refresh});}
   catch(error){if(/message is not modified/i.test(String(error?.response?.description||'')))return;throw error;}
  }
  if(edit&&typeof message?.text==='string'&&!message.rich_message)return basicEdit();
  const method=edit?'editMessageText':'sendRichMessage',ids=edit?{chat_id,message_id}:{chat_id};
  try{return await ctx.telegram.callApi(method,{...ids,rich_message:{html:rich(rows)}});}
  catch(error){
   if(edit&&/message is not modified/i.test(String(error?.response?.description||'')))return;
   if(!formatRejected(error))throw error;
   // Edit the same message on fallback rather than issuing a second screen.
   if(edit)return basicEdit();
   return ctx.reply(render(rows),{reply_markup:refresh});
  }
 }
 bot.command('recovery',ctx=>show(ctx));
 bot.action('recovery:refresh',async ctx=>{if(!allowed(ctx))return;await ctx.answerCbQuery();return show(ctx,true);});
}
module.exports={classify,collect,render,rich,register};
