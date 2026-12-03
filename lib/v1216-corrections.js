'use strict';
const {syncTrackedMessages}=require('./telegram-message-sync');

function isMenuInput(input,...sets){
  const norm=x=>String(x||'').trim().toLocaleLowerCase('en-US');
  const value=norm(input);
  return value.startsWith('/') || sets.some(set=>set && [...set].some(label=>norm(label)===value));
}
function paymentNumbers(env=process.env){
  return {bKash:String(env.BKASH_NUMBER||'').trim(),Nagad:String(env.NAGAD_NUMBER||'').trim(),Rocket:String(env.ROCKET_NUMBER||'').trim()};
}
function paymentInstructions(method,number,amount){
  return '💳 PAYMENT INSTRUCTIONS\n\nPayment Method: '+method+'\nSend Money To: '+number+'\nAmount: ৳'+Number(amount).toFixed(2)+'\n\nCheck the number before sending your payment. Then send your Transaction ID.';
}
// Public receiving numbers only; never embed or log environment values.
function paymentCard(numbers=paymentNumbers()){
  const labels={bKash:'🩷',Nagad:'🟠',Rocket:'🟣'};
  const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const methods=Object.keys(labels).flatMap(method=>{
    const number=String(numbers[method]||'').trim();
    return number?[{method,number,label:labels[method]+' '+method}]:[];
  });
  const title='💳 PAYMENT INFORMATION';
  const empty='Payment numbers are not set. Please contact Admin.';
  const instructions='Before sending money, verify the receiver number. Keep your Transaction ID for payment verification.';
  if(!methods.length)return {html:'<h2>'+title+'</h2><p>'+empty+'</p>',fallback:empty,keyboard:[]};
  const rows=methods.map(({label,number})=>'<tr><td><b>'+esc(label)+'</b></td><td><tg-button type="copy_text" text="'+esc(number)+'">'+esc(number)+'</tg-button></td></tr>').join('');
  const html='<h2>EH Gameshop</h2><h3>'+title+'</h3><p>Tap a number to copy it.</p><table bordered compact><tr><th>METHOD</th><th>RECEIVER NUMBER</th></tr>'+rows+'</table><pre><code class="language-diff">+ Tap to copy the receiver number\n- Verify before sending money</code></pre><p>'+esc(instructions)+'</p>';
  const fallback='<b>EH Gameshop · '+title+'</b>\n\n'+methods.map(({label,number})=>'<b>'+esc(label)+'</b>\n<code>'+esc(number)+'</code>').join('\n\n')+'\n\n'+esc(instructions);
  const keyboard=methods.map(({method,number})=>[{text:method+' · '+number,copy_text:{text:number}}]);
  return {html,fallback,keyboard};
}
async function sendPaymentCard(ctx,numbers=paymentNumbers()){
  const card=paymentCard(numbers);
  try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:card.html}});}
  catch(_){return ctx.reply(card.fallback,{parse_mode:'HTML',...(card.keyboard.length?{reply_markup:{inline_keyboard:card.keyboard}}:{})});}
}
const inFlight=new WeakMap();
async function syncDueMessages(args){
  const {request,telegram,save,renderReseller,render,sendFallback}=args;
  if(request.status!=='Confirmed')return syncTrackedMessages({targets:[request],telegram,save,render,sendFallback});
  if(inFlight.has(request))return inFlight.get(request);
  const run=async()=>{
    let refs=request.telegramMessages||=[];
    if(!refs.some(ref=>ref.kind==='reseller_due_confirmed')){
      const old=refs.filter(ref=>ref.kind==='reseller_due_status');
      let sent;
      try{sent=await telegram.callApi('sendRichMessage',{chat_id:Number(request.resellerId),rich_message:{html:renderReseller(request)}});}
      catch(e){console.warn('Due confirmation send failed:',request.id,e.message);}
      if(sent?.message_id){
        const newRef={chatId:String(sent.chat?.id||request.resellerId),messageId:Number(sent.message_id),kind:'reseller_due_confirmed',sentAt:new Date().toISOString()};
        request.telegramMessages=[...refs.filter(ref=>ref.kind!=='reseller_due_status'),newRef];
        await save();
        for(const ref of old){
          try{await telegram.callApi('deleteMessage',{chat_id:Number(ref.chatId),message_id:Number(ref.messageId)});}
          catch(e){
            // If the old message is too old to delete, avoid leaving a misleading Pending receipt.
            try{await telegram.callApi('editMessageText',{chat_id:Number(ref.chatId),message_id:Number(ref.messageId),rich_message:{html:'<p>Payment confirmed. See the latest payment receipt below.</p>'}});}catch(_){}
          }
        }
      }
    }
    const adminOnly={telegramMessages:(request.telegramMessages||[]).filter(ref=>ref.kind==='admin_due_review')};
    const result=await syncTrackedMessages({targets:[adminOnly],telegram,render:(_owner,ref)=>render(request,ref),sendFallback,save:async()=>{request.telegramMessages=[...(request.telegramMessages||[]).filter(ref=>ref.kind!=='admin_due_review'),...adminOnly.telegramMessages];await save();}});
    return result;
  };
  const task=run();inFlight.set(request,task);
  try{return await task;}finally{inFlight.delete(request);}
}
module.exports={isMenuInput,paymentNumbers,paymentInstructions,paymentCard,sendPaymentCard,syncDueMessages};
