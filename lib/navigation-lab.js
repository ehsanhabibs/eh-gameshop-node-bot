'use strict';
const {widgetError}=require('./widget-demo');
const sampleProducts=[
 {id:'prime',name:'Amazon Prime',package:'1 Month',price:70,aliases:'prime video amazon'},
 {id:'crunchyroll',name:'Crunchyroll Premium',package:'1 Month',price:100,aliases:'anime crunchyroll'},
 {id:'youtube',name:'YouTube Premium',package:'1 Month',price:150,aliases:'youtube yt'}
];
function inlineResults(query,username){
 const q=String(query||'').trim().toLowerCase().split(/\s+/).filter(Boolean);
 return sampleProducts.filter(p=>q.every(t=>(p.name+' '+p.package+' '+p.aliases+' demo').toLowerCase().includes(t))).map(p=>({
  type:'article',id:'eh-lab-'+p.id,title:p.name+' · '+p.package,description:'Demo price ৳'+p.price+' · Sample only',
  input_message_content:{message_text:'<b>EH GAMESHOP · DEMO</b>\n\n<b>'+p.name+'</b>\nPackage: '+p.package+'\nSample price: <b>৳'+p.price+'</b>\n\nDemo only — not a live quotation. No order has been created.',parse_mode:'HTML'},
  ...(username?{reply_markup:{inline_keyboard:[[{text:'OPEN EH GAMESHOP',url:'https://t.me/'+username}]]}}:{})
 }));
}
const topics=[{key:'orders',name:'EH LAB · Orders',text:'📦 ORDERS · DEMO\n\nOrder EH-DEMO-01\nAmazon Prime · 1 Month\nStatus: Awaiting Stock\n\nThis is a sample order.'},{key:'payments',name:'EH LAB · Payments',text:'💳 PAYMENTS · DEMO\n\nOrder EH-DEMO-01\nSample payment: ৳70\nStatus: Verified\n\nNo real payment was received.'},{key:'stock',name:'EH LAB · Stock',text:'📦 STOCK · DEMO\n\nAmazon Prime\n2 sample profiles available\n\nNo real stock was modified.'}];
function registerNavigationLab(bot,{isAdmin,data,saveData}){
 const locks=new Set(),admin=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
 const username=ctx=>String(ctx.botInfo?.username||'').match(/^[A-Za-z0-9_]{5,32}$/)?.[0]||'';
 const fail=(ctx,label,e)=>ctx.reply(label+' failed.\n'+widgetError(e)+'\nNo business records changed.');
 const state=()=>{data.settings||={};data.settings.navigationLabTopics||={};return data.settings.navigationLabTopics;};
 const buttons=(rows,user)=>rows.flatMap(row=>row.threadId&&user?[[{text:'OPEN '+row.key.toUpperCase()+' TOPIC',url:'https://t.me/'+user+'/'+row.threadId}]]:[]);
 bot.on('inline_query',async ctx=>{
  const query=ctx.inlineQuery||ctx.update?.inline_query;
  if(!query)return;
  // Never expose live prices, orders, balances or credentials to other chats.
  const results=isAdmin(ctx)?inlineResults(query.query,username(ctx)):[];
  try{await ctx.telegram.callApi('answerInlineQuery',{inline_query_id:query.id,results,cache_time:0,is_personal:true});}
  catch(e){console.error('Inline demo API:',widgetError(e));}
 });
 bot.command('inlinedemo',async ctx=>{
  if(!admin(ctx))return;
  try{
   const me=await ctx.telegram.callApi('getMe',{});
   if(me.supports_inline_queries!==true)return ctx.reply('INLINE LAB · OFF\n\nEnable Inline Mode in BotFather for this bot, then run /inlinedemo again. No settings changed.');
   const name=String(me.username||username(ctx));
   return ctx.reply('INLINE LAB · ON\n\nOpen Saved Messages or any private chat. Type @'+name+' prime (with a space after the username). Wait for the result list and tap one sample product to send it.\n\nAll prices are demo only. No order or payment is created.',{reply_markup:{inline_keyboard:[[{text:'TRY INLINE SEARCH',switch_inline_query:'prime'}],[{text:'TRY IN THIS CHAT',switch_inline_query_current_chat:'prime'}]]}});
  }catch(e){return fail(ctx,'Inline status check',e);}
 });
 bot.command('sidebardemo',async ctx=>{
  if(!admin(ctx))return;
  try{
   const me=await ctx.telegram.callApi('getMe',{});
   const rows=state()[String(ctx.from.id)]||[];
   const kb=buttons(rows,username(ctx)||me.username);
   if(me.has_topics_enabled&&me.has_topic_sidebar)kb.push([{text:'CREATE / COMPLETE 3 DEMO TOPICS',callback_data:'navlab:create'}]);
   if(rows.length)kb.push([{text:'REMOVE DEMO TOPICS',callback_data:'navlab:ask_remove'}]);
   return ctx.reply('SIDEBAR LAB\n\nTopic mode: '+(me.has_topics_enabled?'ON':'OFF')+'\nSidebar: '+(me.has_topic_sidebar?'ON':'OFF')+'\nRecorded demo topics: '+rows.length+'\n\nCreate three sample topics to check the sidebar. No global settings or business data will be changed.',kb.length?{reply_markup:{inline_keyboard:kb}}:{});
  }catch(e){return fail(ctx,'Sidebar check',e);}
 });
 bot.action(/^navlab:(create|ask_remove|remove)$/,async ctx=>{
  if(!admin(ctx)){try{await ctx.answerCbQuery('Admin only');}catch{}return;}
  try{await ctx.answerCbQuery();}catch{}
  const owner=String(ctx.from.id),chat=ctx.chat.id,action=ctx.match[1];
  if(locks.has(owner))return ctx.reply('Demo operation already running.');
  if(action==='ask_remove')return ctx.reply('Delete only the recorded EH LAB topics and their messages? Do not use these topics for real work.',{reply_markup:{inline_keyboard:[[{text:'CONFIRM DELETE DEMO TOPICS',callback_data:'navlab:remove'}]]}});
  locks.add(owner);
  try{
   const records=state(),rows=records[owner]||[];
   if(action==='create'){
    const me=await ctx.telegram.callApi('getMe',{});
    if(!me.has_topics_enabled||!me.has_topic_sidebar)return ctx.reply('Enable both Topic Mode and Topic Sidebar in BotFather first.');
    records[owner]=rows;
    for(const spec of topics){
     if(rows.some(x=>x.key===spec.key))continue;
     const t=await ctx.telegram.callApi('createForumTopic',{chat_id:chat,name:spec.name});
     if(!Number.isInteger(t?.message_thread_id)||t.message_thread_id<=0)throw Error('Invalid demo topic response.');
     rows.push({key:spec.key,threadId:t.message_thread_id,chatId:chat});
     try{await saveData({strict:true});}catch(e){return ctx.reply('Demo topic created, but recording failed. Open /sidebardemo to review before repeating. No other topics were changed.');}
     await ctx.telegram.callApi('sendMessage',{chat_id:chat,message_thread_id:t.message_thread_id,text:spec.text});
    }
    const kb=buttons(rows,username(ctx)||me.username);
    kb.push([{text:'REMOVE DEMO TOPICS',callback_data:'navlab:ask_remove'}]);
    return ctx.reply('Three separate demo topics are ready. Open each link and compare the messages. Close the keyboard and look for the topic list/sidebar. Actual placement depends on your Telegram client.',{reply_markup:{inline_keyboard:kb}});
   }
   for(const row of rows.slice()){
    if(row.chatId!==chat)continue;
    await ctx.telegram.callApi('deleteForumTopic',{chat_id:chat,message_thread_id:row.threadId});
    rows.splice(rows.indexOf(row),1);await saveData({strict:true});
   }
   return ctx.reply('Recorded sidebar demo topics removed. Existing chats and other topics were not targeted.');
  }catch(e){return fail(ctx,'Sidebar lab',e);}
  finally{locks.delete(owner);}
 });
}
module.exports={inlineResults,registerNavigationLab};
