'use strict';
// Display feedback only. Never simulate verification, delivery or percentages.
const esc=v=>String(v??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
function loadingHtml(label){
 return '<h2>⧖ '+esc(label)+'</h2><blockquote>⠙ Processing your request…</blockquote><p>EH Gameshop · Please wait.</p>';
}
async function withLoading(ctx,label,work,{delayMs=650,html=null}={}){
 let pending=null;
 const timer=setTimeout(()=>{pending=(async()=>{
  try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:html||loadingHtml(label)}});}catch{return null;}
 })();},delayMs);
 try{return await work();}
 finally{
  clearTimeout(timer);
  if(pending){
   const message=await pending;
   if(message?.message_id){
    try{await ctx.telegram.deleteMessage(ctx.chat.id,message.message_id);}
    catch{try{await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:message.message_id,rich_message:{html:'<p>✓ Request processing ended. See the latest order update.</p>'}});}catch{}}
   }
  }
 }
}
module.exports={loadingHtml,withLoading};
