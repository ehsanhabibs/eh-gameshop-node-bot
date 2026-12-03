'use strict';
// Delete only the incoming command/menu text after its registered handler succeeds.
function afterHandled(handler){
 return async function(ctx,next){
  let delegated=false;
  const result=await handler.call(this,ctx,()=>{delegated=true;return next?.();});
  const msg=ctx.message;
  if(!delegated&&ctx.chat?.type==='private'&&msg?.text&&msg.message_id&&ctx.from&&!ctx.from.is_bot){
   try{await ctx.telegram.deleteMessage(ctx.chat.id,msg.message_id);}catch{/* Telegram may disallow deletion; action remains successful. */}
  }
  return result;
 };
}
function installInputCleanup(bot,labels){
 const originalHears=bot.hears.bind(bot),originalCommand=bot.command.bind(bot);
 bot.hears=(trigger,...handlers)=>{
  if(typeof trigger==='string'){
   labels.add(trigger);
   if(typeof handlers.at(-1)==='function')handlers[handlers.length-1]=afterHandled(handlers.at(-1));
  }
  return originalHears(trigger,...handlers);
 };
 bot.command=(trigger,...handlers)=>{
  if(typeof handlers.at(-1)==='function')handlers[handlers.length-1]=afterHandled(handlers.at(-1));
  return originalCommand(trigger,...handlers);
 };
}
module.exports={afterHandled,installInputCleanup};
