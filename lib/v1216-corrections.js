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
module.exports={isMenuInput,paymentNumbers,paymentInstructions,syncDueMessages};
