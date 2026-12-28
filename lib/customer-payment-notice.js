'use strict';
const topup=require('./topup-catalog');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const closed=new Set(['Rejected','Cancelled','Canceled','Refunded','Expired']);
const maxAttempts=4;
function eligible(order){return !!order&&!order.resellerId&&!order.isTest&&!order.sandbox&&order.paymentStatus==='Verified'&&!closed.has(order.status);}
function required(order){return eligible(order)&&order.paymentNoticePending===true;}
function mark(order){
 topup.markAwaitingUid(order);
 if(eligible(order)&&!order.paymentNoticeSentAt&&order.paymentNoticePending!==true){
  order.paymentNoticePending=true;
  order.paymentNoticeRecovery={state:'ready',format:'rich',attempts:0};
 }
}
function ready(order){return order?.paymentNoticePending!==true;}
function html(order){return '<h2>✓ PAYMENT VERIFIED</h2><blockquote><b>'+esc(order.product||order.packageName||'Order')+'</b> · <code>'+esc(order.id)+'</code></blockquote><table compact><tr><td>Amount</td><td align="right"><b>৳'+Number(order.price||0).toFixed(2)+'</b></td></tr><tr><td>Method</td><td align="right">'+esc(order.paymentMethod||'Manual verification')+'</td></tr><tr><td>Transaction ID</td><td align="right"><code>'+esc(order.transactionId||'—')+'</code></td></tr><tr><td>Status</td><td align="right"><tg-button type="disabled" style="success">✓ VERIFIED</tg-button></td></tr></table>'+(topup.awaitingUid(order)?'<p>Payment received. Submit your Free Fire Player UID to begin your top-up.</p><tg-button-row><tg-button type="callback_data" style="primary" data="cc:ffuid:'+esc(order.id)+'">SUBMIT PLAYER UID</tg-button></tg-button-row>':'<p>Your order is ready for processing.</p>')+'<p><small>ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ</small></p>';}
function plain(order){
 const uid=topup.awaitingUid(order),id=String(order.id||'');
 const args={chat_id:Number(order.customerId),text:[
 '✓ PAYMENT VERIFIED',String(order.product||order.packageName||'Order'), 'Order: '+id,
 'Amount: ৳'+Number(order.price||0).toFixed(2),'Method: '+String(order.paymentMethod||'Manual verification'),
 'Transaction ID: '+String(order.transactionId||'—'),
 uid?'Payment received. Submit your Free Fire Player UID to begin your top-up.':'Your order is ready for processing.'
 ].join('\n')};
 if(uid&&/^[A-Za-z0-9-]{1,45}$/.test(id))args.reply_markup={inline_keyboard:[[{text:'SUBMIT PLAYER UID',callback_data:'cc:ffuid:'+id}]]};
 return args;
}
// Only a structured Telegram rejection establishes that a send was refused.
// Network failures and generic exceptions could occur AFTER Telegram accepted it.
function formatRejected(error){
 const r=error?.response;
 if(!r||r.ok!==false)return false;
 const d=String(r.description||'').toLowerCase();
 return Number(r.error_code)===404&&/not found|unknown method/.test(d)||
 Number(r.error_code)===400&&/rich.message|rich_message|can't parse|cannot parse|unsupported.*(html|format|method)|invalid.*(html|format)/.test(d);
}
function rateDelay(error){
 const r=error?.response;
 if(r?.ok!==false||Number(r.error_code)!==429)return null;
 const n=Number(r.parameters?.retry_after);
 return Number.isFinite(n)&&n>0?n*1000:60000;
}
function state(order,now=Date.now()){
 if(!required(order))return 'not_pending';
 if(order.paymentNoticeSentAt)return 'save_pending';
 const r=order.paymentNoticeRecovery;
 if(!r)return 'legacy_review';
 if(r.state==='sending'||r.state==='review')return 'review';
 if(r.state==='retry'&&Number(r.nextAt)>now)return 'retry_wait';
 if(['ready','retry'].includes(r.state)&&Number(r.attempts)<maxAttempts)return 'ready';
 return 'review';
}
function create({telegram,save,log=()=>{},clock=Date.now}){
 const pending=new Map();
 const strict=()=>save({strict:true});
 async function run(order){
  if(!required(order))return ready(order);
  if(!/^\d{5,20}$/.test(String(order.customerId)))return false;
  if(order.paymentNoticeSentAt){
   order.paymentNoticePending=false;
   try{await strict();return true;}catch{order.paymentNoticePending=true;return false;}
  }
  while(state(order,clock())==='ready'){
   const previous=order.paymentNoticeRecovery,format=previous.format==='plain'?'plain':'rich',recipient=String(order.customerId);
   order.paymentNoticeRecovery={state:'sending',format,attempts:Number(previous.attempts)+1,at:clock()};
   try{await strict();}catch{
    // No API call made. The durable write outcome is unknown; a later
    // strict write may re-establish the old ready state before sending.
    order.paymentNoticeRecovery=previous;return false;
   }
   // Payment/order membership could have changed while the save awaited.
   if(!required(order)||recipient!==String(order.customerId)){order.paymentNoticeRecovery.state='review';return false;}
   let message;
   try{
    message=format==='plain'?await telegram.callApi('sendMessage',plain(order)):
      await telegram.callApi('sendRichMessage',{chat_id:Number(recipient),rich_message:{html:html(order)}});
   }catch(error){
    const r=order.paymentNoticeRecovery,delay=rateDelay(error);
    if(format==='rich'&&formatRejected(error)&&r.attempts<maxAttempts){
     Object.assign(r,{state:'ready',format:'plain',reason:'rich_rejected'});
     try{await strict();}catch{r.state='review';return false;}
     continue;
    }
    if(delay!==null&&r.attempts<maxAttempts)Object.assign(r,{state:'retry',nextAt:clock()+delay,reason:'rate_limited'});
    else Object.assign(r,{state:'review',reason:delay!==null?'retry_limit':'send_unconfirmed'});
    try{await strict();}catch{r.state='review';}
    log('CUSTOMER_PAYMENT_NOTICE_REVIEW',order.id);return false;
   }
   if(!Number.isInteger(message?.message_id)||message.message_id<=0){
    order.paymentNoticeRecovery.state='review';order.paymentNoticeRecovery.reason='missing_message_id';
    try{await strict();}catch{}return false;
   }
   order.paymentNoticeSentAt=new Date(clock()).toISOString();order.paymentNoticeMessageId=message.message_id;
   order.paymentNoticeRecovery.state='sent';order.paymentNoticePending=false;
   try{await strict();return true;}catch{order.paymentNoticePending=true;return false;}
  }
  return false;
 }
 async function deliver(order){
  if(!required(order))return ready(order);
  if(pending.has(order.id))return pending.get(order.id);
  // Install the lock before the first save or send starts.
  const task=Promise.resolve().then(()=>run(order)).catch(()=>{log('CUSTOMER_PAYMENT_NOTICE_REVIEW',order.id);return false;});
  pending.set(order.id,task);
  try{return await task;}finally{pending.delete(order.id);}
 }
 return {deliver};
}
module.exports={required,mark,ready,html,plain,formatRejected,state,create};
