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
 if(!o||o.isTest||o.sandbox||o.resellerId||o.paymentStatus!=='Verified'||closed.has(o.status))return null;
 const items=Array.isArray(o.items)?o.items:[];
 if(items.some(i=>i.deliveryAttempt||i.deliveryError))return ['review','Delivery evidence requires review'];
 const receipt=notice.state(o,now);
 if(receipt==='review'&&o.paymentNoticeRecovery?.state==='sending'&&now-Number(o.paymentNoticeRecovery.at)<2*60000)return ['queue','Receipt send in progress'];
 if(['review','legacy_review'].includes(receipt))return ['review','Receipt send unconfirmed; do not resend blindly'];
 if(receipt==='save_pending')return ['queue','Receipt sent; saving confirmation'];
 if(['ready','retry_wait'].includes(receipt))return ['queue','Payment receipt waiting for retry'];
 if(o.status==='Completed'||items.length&&items.every(i=>done.has(i.status)))return null;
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
 const list=rows.slice(0,20).map(r=>r.id+' · '+r.product+'\n'+r.reason+(r.ageMinutes===null?'':' ('+r.ageMinutes+'m)'));
 return ['🛠 ORDER RECOVERY','Verified customer orders waiting 10+ min',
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
function register({bot,isAdmin,getData}){
 const allowed=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
 const refresh={inline_keyboard:[[{text:'REFRESH',callback_data:'recovery:refresh'}]]};
 async function show(ctx,edit=false){
  if(!allowed(ctx))return;
  const rows=collect(getData()),chat_id=ctx.chat.id,message_id=ctx.callbackQuery?.message?.message_id;
  if(edit&&!Number.isInteger(message_id))return;
  const method=edit?'editMessageText':'sendRichMessage',ids=edit?{chat_id,message_id}:{chat_id};
  try{return await ctx.telegram.callApi(method,{...ids,rich_message:{html:rich(rows)}});}
  catch(error){
   if(edit&&/message is not modified/i.test(String(error?.response?.description||'')))return;
   if(!notice.formatRejected(error))throw error;
   // Edit the same message on fallback rather than issuing a second screen.
   if(edit)return ctx.telegram.callApi('editMessageText',{...ids,text:render(rows),reply_markup:refresh});
   return ctx.reply(render(rows),{reply_markup:refresh});
  }
 }
 bot.command('recovery',ctx=>show(ctx));
 bot.action('recovery:refresh',async ctx=>{await ctx.answerCbQuery();return show(ctx,true);});
}
// Admin alerts are read-only except for their own deduplication marker. Never
// start work from an alert. Old backlog stays visible in /recovery without a flood.
function createAlerts({getData,save,notify,clock=Date.now,log=()=>{}}){
 let running=null;
 async function run(){
  const data=getData(),now=clock();
  const rows=collect(data,{now,maxAge:24*60*60000}).filter(r=>r.kind==='review'&&r.ageMinutes!==null);
  const selected=[];
  for(const r of rows){
   // Require an exact unique ID; truncated or ambiguous IDs cannot be marked.
   const found=(data.orders||[]).filter(o=>String(o.id)===r.id);
   if(found.length!==1)continue;
   const o=found[0],prior=o.recoveryAdminAlert;
   if(prior?.reason===r.reason||now-Number(prior?.at||0)<60*60000)continue;
   selected.push({o,r,prior});
   if(selected.length>=10)break;
  }
  if(!selected.length)return 0;
  for(const {o,r} of selected)o.recoveryAdminAlert={at:now,reason:r.reason};
  try{await save({strict:true});}catch{
   // No notification was attempted. Restore in-memory marker.
   for(const {o,prior} of selected){if(prior===undefined)delete o.recoveryAdminAlert;else o.recoveryAdminAlert=prior;}
   return 0;
  }
  // Persist before sending: even ambiguous Telegram errors cannot spam admins.
  // The current /recovery screen is always available if the alert is missed.
  try{await notify('⚠️ Recovery review needed\n'+selected.map(({r})=>r.id+' · '+r.reason).join('\n')+'\nOpen /recovery for the current list.');}
  catch{log('ORDER_RECOVERY_ALERT_UNCONFIRMED');}
  return selected.length;
 }
 return ()=>{if(running)return running;running=Promise.resolve().then(run).finally(()=>{running=null;});return running;};
}
module.exports={classify,collect,render,rich,register,createAlerts};
