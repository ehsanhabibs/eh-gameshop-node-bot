'use strict';
const topup=require('./topup-catalog');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function required(order){return !!order&&!require('./customer-payment-credit').isPending(order)&&!order.resellerId&&!order.isTest&&!order.sandbox&&order.paymentStatus==='Verified'&&order.paymentNoticePending===true;}
function isAutoAccountDelivery(order){return order?.deliveryMode==='Auto'&&order.orderType!=='Free Fire Top-up';}
function mark(order){topup.markAwaitingUid(order);if(order&&!order.resellerId&&!order.isTest&&!order.sandbox&&order.paymentStatus==='Verified'&&!order.paymentNoticeSentAt)order.paymentNoticePending=true;}
function ready(order){return order?.paymentNoticePending!==true;}
function html(order){return '<h2>✓ PAYMENT VERIFIED</h2><blockquote><b>'+esc(order.product||order.packageName||'Order')+'</b> · <code>'+esc(order.id)+'</code></blockquote><table compact><tr><td>Amount</td><td align="right"><b>৳'+Number(order.price||0).toFixed(2)+'</b></td></tr>'+(order.customerCredit?'<tr><td>Previous payment credit</td><td align="right">৳'+(order.customerCredit.appliedMinor/100).toFixed(2)+'</td></tr><tr><td>New payment</td><td align="right">৳'+(order.customerCredit.cashMinor/100).toFixed(2)+'</td></tr>':'')+'<tr><td>Method</td><td align="right">'+esc(order.paymentMethod||'Manual verification')+'</td></tr><tr><td>Transaction ID</td><td align="right"><code>'+esc(order.transactionId||'—')+'</code></td></tr><tr><td>Status</td><td align="right"><tg-button type="disabled" style="success">✓ VERIFIED</tg-button></td></tr></table>'+(topup.awaitingUid(order)?'<p>Payment received. Submit your Free Fire Player UID to begin your top-up.</p><tg-button-row><tg-button type="callback_data" style="primary" data="cc:ffuid:'+esc(order.id)+'">SUBMIT PLAYER UID</tg-button></tg-button-row>':'<p>Your order is ready for processing.</p>')+'<p><small>ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ</small></p>';}
function create({telegram,save,log=()=>{}}){
 const pending=new Map();
 async function deliver(order){
  if(!required(order))return ready(order);
  if(isAutoAccountDelivery(order)){
   order.paymentNoticePending=false;
   try{await save({strict:true});return true;}catch(e){order.paymentNoticePending=true;log('CUSTOMER_PAYMENT_NOTICE_SUPPRESSED_RETRY',order.id);return false;}
  }
  if(pending.has(order.id))return pending.get(order.id);
  const task=(async()=>{
   try{
    if(!/^\d{5,20}$/.test(String(order.customerId)))return false;
    if(!order.paymentNoticeSentAt){
     const message=await telegram.callApi('sendRichMessage',{chat_id:Number(order.customerId),rich_message:{html:html(order)}});
     if(!Number.isInteger(message?.message_id))return false;
     order.paymentNoticeSentAt=new Date().toISOString();order.paymentNoticeMessageId=message.message_id;
    }
    order.paymentNoticePending=false;
    try{await save({strict:true});}catch(e){order.paymentNoticePending=true;throw e;}
    return true;
   }catch(e){log('CUSTOMER_PAYMENT_NOTICE_RETRY',order.id);return false;}
  })();
  pending.set(order.id,task);
  try{return await task;}finally{pending.delete(order.id);}
 }
 return {deliver};
}
module.exports={required,mark,ready,html,create};
test('auto account delivery clears payment notice without sending a separate customer message',async()=>{
 const o=order();o.deliveryMode='Auto';notice.mark(o);let calls=0,saves=0;
 const sender=notice.create({telegram:{callApi:async()=>{calls++;return {message_id:10};}},save:async()=>{saves++;}});
 assert.equal(notice.required(o),true);
 assert.equal(await sender.deliver(o),true);
 assert.equal(calls,0);assert.equal(saves,1);assert.equal(notice.ready(o),true);
});
