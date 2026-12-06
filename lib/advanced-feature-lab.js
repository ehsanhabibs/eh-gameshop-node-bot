'use strict';
const {randomInt}=require('node:crypto');
const {widgetError}=require('./widget-demo');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const FLOWS={
 youtube:{title:'YOUTUBE PREMIUM · DEMO',steps:['Checking request','Connecting to family manager','Sending sample invitation','Verifying invitation result','Invitation successfully sent']},
 crunchyroll:{title:'CRUNCHYROLL · DEMO',steps:['Opening browser','Connecting to account','Checking login session','Verifying account access','Connection completed']}
};
const esc=v=>String(v??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
function progressHtml(flow,done){
 const total=flow.steps.length,percent=Math.round(done*100/total),bar='▰'.repeat(done*2)+'▱'.repeat((total-done)*2);
 const rows=flow.steps.map((s,i)=>i<done?'✅ '+esc(s):i===done?'⏳ <b>'+esc(s)+'</b>':'○ '+esc(s)).join('<br>');
 return '<h3>'+esc(flow.title)+'</h3><p><b>'+percent+'%</b> · <code>'+bar+'</code><br><b>'+(done===total?'Completed':esc(flow.steps[done])+'…')+'</b></p><hr/><p>'+rows+'</p><footer>UI LAB · '+done+'/'+total+' steps · Simulated only</footer>';
}
function progressText(flow,done){
 const n=flow.steps.length;
 return '<b>'+esc(flow.title)+'</b>\n\n<b>'+Math.round(done*100/n)+'%</b>  <code>'+'▰'.repeat(done*2)+'▱'.repeat((n-done)*2)+'</code>\n'+(done===n?'✅ <b>Completed</b>':'⏳ <b>'+esc(flow.steps[done])+'…</b>')+'\n\n'+flow.steps.map((s,i)=>(i<done?'✓ ':i===done?'› ':'○ ')+esc(s)).join('\n')+'\n\n<i>UI LAB · '+done+'/'+n+' steps · Simulated only</i>';
}
function thread(ctx){const n=ctx.message?.message_thread_id||ctx.callbackQuery?.message?.message_thread_id;return Number.isInteger(n)&&n>0?{message_thread_id:n}:{};}
function registerAdvancedLab(bot,{isAdmin,sleep=delay}){
 const active=new Set(),admin=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
 const reply=(ctx,text,extra={})=>ctx.reply(text,{...thread(ctx),...extra});
 const fail=(ctx,label,e)=>reply(ctx,label+' failed.\n'+widgetError(e)+'\nNo real account, order or payment changed.');
 const sendRich=(ctx,html)=>ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,...thread(ctx),rich_message:{html}});
 async function exclusive(ctx,fn){if(!admin(ctx))return;const key=String(ctx.from.id);if(active.has(key))return reply(ctx,'A UI Lab demo is already running.');active.add(key);try{return await fn();}finally{active.delete(key);}}
 async function progress(ctx,key){
  const flow=FLOWS[key];if(!flow)return;
  return exclusive(ctx,async()=>{
   const draft_id=randomInt(1,2147483647),params={chat_id:ctx.chat.id,...thread(ctx),draft_id};
   try{
    for(let i=0;i<=flow.steps.length;i++){
     const accepted=await ctx.telegram.callApi('sendRichMessageDraft',{...params,rich_message:{html:progressHtml(flow,i)}});
     if(accepted!==true)throw Error('Draft API did not confirm success.');
     if(i<flow.steps.length)await sleep(2800);
    }
    await sendRich(ctx,progressHtml(flow,flow.steps.length));
    return reply(ctx,'Native Rich Draft: API accepted every stage. Did the same preview update on your screen? The final report is permanent.');
   }catch(e){
    await fail(ctx,'Native Rich Draft',e);
    return reply(ctx,'Use EDITED LIVE PROGRESS in /advancedlab to compare a persistent message. Native draft failure is not a successful animation test.');
   }
  });
 }
 async function editedProgress(ctx){return exclusive(ctx,async()=>{
  const flow=FLOWS.crunchyroll;
  try{
   const m=await reply(ctx,progressText(flow,0),{parse_mode:'HTML'});
   if(!m?.message_id)throw Error('No message ID returned.');
   for(let i=1;i<=flow.steps.length;i++){
    await sleep(2800);
    await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:m.message_id,text:progressText(flow,i),parse_mode:'HTML'});
   }
   return reply(ctx,'Edited progress comparison complete. This is one persistent message, not native draft animation.');
  }catch(e){return fail(ctx,'Edited progress',e);}
 });}
 async function loading(ctx){return exclusive(ctx,async()=>{
  const params={chat_id:ctx.chat.id,...thread(ctx),draft_id:randomInt(1,2147483647)};
  try{
   await reply(ctx,'NATIVE LOADING TEST A\nWatch the bottom of the chat: a Telegram Thinking placeholder should appear before the final message.');
   for(let i=0;i<3;i++){
    const result=await ctx.telegram.callApi('sendMessageDraft',{...params,text:''});
    if(result!==true)throw Error('Plain draft not confirmed.');
    await sleep(3000);
   }
   await reply(ctx,'✅ TEST A COMPLETE · Plain Thinking placeholder');
  }catch(e){await fail(ctx,'Plain native loading',e);}
  try{
   const richParams={...params,draft_id:randomInt(1,2147483647)};
   await reply(ctx,'NATIVE LOADING TEST B\nWatch the temporary rich preview for each changing action.');
   for(const text of ['Opening browser…','Connecting to account…','Checking session…']){
    const result=await ctx.telegram.callApi('sendRichMessageDraft',{...richParams,rich_message:{blocks:[{type:'thinking',text}]}});
    if(result!==true)throw Error('Thinking draft not confirmed.');
    await sleep(3000);
   }
   return sendRich(ctx,'<h3>✅ TEST B COMPLETE</h3><p>Rich Thinking block accepted.</p><footer>UI LAB · No real automation.</footer>');
  }catch(e){return fail(ctx,'Native Thinking Block',e);}
 });}
 async function emoji(ctx){return exclusive(ctx,async()=>{
  try{
   const stickers=await ctx.telegram.callApi('getForumTopicIconStickers',{});
   const selected=(Array.isArray(stickers)?stickers:[]).filter(s=>/^\d{5,24}$/.test(String(s.custom_emoji_id||''))).slice(0,3);
   if(!selected.length)return reply(ctx,'Telegram did not return usable topic emoji IDs.');
   await reply(ctx,'CUSTOM EMOJI LAB\nTelegram returned '+stickers.length+' allowed topic icons. Testing custom button icons separately (owner Premium / Fragment eligibility).');
   try{
    const sent=await reply(ctx,'CUSTOM BUTTON ICON TEST\nIf icons appear next to the labels, rendering works.',{reply_markup:{inline_keyboard:[selected.map((s,i)=>({text:['PRIMARY','SUCCESS','DANGER'][i],style:['primary','success','danger'][i],icon_custom_emoji_id:String(s.custom_emoji_id),callback_data:'adv:emoji_ack'}))]}});
    const returned=sent?.reply_markup?.inline_keyboard?.[0]||[];
    const count=returned.filter(b=>b.icon_custom_emoji_id).length;
    await reply(ctx,'Custom button API accepted. Returned custom icon IDs: '+count+'/'+selected.length+'. If icons are missing on screen, treat them as unsupported. Standard emoji comparison:',{reply_markup:{inline_keyboard:[[{text:'✓ CONFIRM',style:'success',callback_data:'adv:emoji_ack'},{text:'↻ RETRY',style:'primary',callback_data:'adv:emoji_ack'},{text:'✕ CANCEL',style:'danger',callback_data:'adv:emoji_ack'}]]}});
   }catch(e){await fail(ctx,'Custom button icon',e);}
   try{
    const html='<h3>Emoji in Rich Message</h3><p>'+selected.map(s=>'<tg-emoji emoji-id="'+s.custom_emoji_id+'">'+esc(s.emoji||'⭐')+'</tg-emoji>').join(' ')+'</p><footer>Check whether custom images or plain fallback emoji appear.</footer>';
    await sendRich(ctx,html);
   }catch(e){await fail(ctx,'Rich custom emoji',e);}
  }catch(e){return fail(ctx,'Emoji catalogue',e);}
 });}
 async function rich(ctx){return exclusive(ctx,async()=>{
  try{return await sendRich(ctx,'<h2>EH GAMESHOP · DESIGN LAB</h2><p><mark>Renewal required</mark> · <b>Amazon Prime</b></p><p><a href="#breakdown">Jump to breakdown ↓</a></p><hr/><details><summary>Account summary · 7 days left</summary><table compact bordered striped><tr><th>PROFILE</th><th>STATUS</th></tr><tr><td>Sample A</td><td>Active</td></tr><tr><td>Sample B</td><td>Available</td></tr></table></details><a name="breakdown"></a><h3>Purchase breakdown</h3><blockquote><p>Sample purchase: <b>৳250</b></p><p>Sample due: <b>৳100</b></p></blockquote><footer>UI LAB · No real customer data · Test the mark, anchor, expandable summary and footer.</footer>');}catch(e){return fail(ctx,'Advanced Rich Message',e);}
 });}
 async function guestStatus(ctx){
  try{const me=await ctx.telegram.callApi('getMe',{});return reply(ctx,'GUEST MODE · '+(me.supports_guest_queries===true?'ON':'OFF / not reported')+'\n\nEnable Guest Chat Mode in BotFather if OFF. Then open a normal private chat with a trusted person or a test group where the bot is not a member. Type @'+me.username+' demo as ONE message and press Send. Do not tap inline product results. Only an authorized admin can trigger this sample answer. No business data is shared.');}catch(e){return fail(ctx,'Guest mode status',e);}
 }
 // Raw update handler avoids relying on new guest_message getters in older Telegraf.
 bot.use(async(ctx,next)=>{
  const m=ctx.update?.guest_message;if(!m)return next();
  const from=m.from||m.guest_bot_caller_user;
  if(!from||!isAdmin({from})||!m.guest_query_id)return;
  const user=String(ctx.botInfo?.username||'');
  if(!/^[A-Za-z0-9_]{5,32}$/.test(user)||String(m.text||'').trim().toLowerCase()!==('@'+user+' demo').toLowerCase())return;
  try{await ctx.telegram.callApi('answerGuestQuery',{guest_query_id:m.guest_query_id,result:{type:'article',id:'eh-guest-demo',title:'EH Gameshop demo',input_message_content:{message_text:'EH GAMESHOP · GUEST DEMO\n\nAmazon Prime · 1 Month\nSample price: ৳80\n\nGuest mode answered without joining this chat. This is not a live quotation.'},reply_markup:{inline_keyboard:[[{text:'OPEN SHOP',url:'https://t.me/'+user}]]}}});}catch(e){console.error('Guest demo API:',widgetError(e));}
 });
 bot.command('advancedlab',async ctx=>{if(!admin(ctx))return;return reply(ctx,'EH GAMESHOP · ADVANCED API LAB\nChoose a real Telegram API test. All data is simulated.',{reply_markup:{inline_keyboard:[[{text:'LIVE PROGRESS · YOUTUBE',callback_data:'adv:youtube'}],[{text:'LIVE PROGRESS · CRUNCHYROLL',callback_data:'adv:crunchyroll'}],[{text:'EDITED LIVE PROGRESS · COMPARISON',callback_data:'adv:edited'}],[{text:'NATIVE LOADING / THINKING',callback_data:'adv:loading'}],[{text:'CUSTOM EMOJI ICONS',callback_data:'adv:emoji'}],[{text:'ADVANCED RICH MESSAGE',callback_data:'adv:rich'}],[{text:'GUEST CHAT MODE',callback_data:'adv:guest'}]]}});});
 bot.command('progressdemo',ctx=>progress(ctx,'crunchyroll'));
 bot.command('editedprogressdemo',editedProgress);
 bot.command('guestdemo',async ctx=>{if(admin(ctx))return guestStatus(ctx);});
 bot.command('loadingdemo',loading);
 bot.command('emojidemo',emoji);
 bot.action(/^adv:(youtube|crunchyroll|edited|loading|emoji|rich|guest|emoji_ack)$/,async ctx=>{
  if(!admin(ctx)){try{await ctx.answerCbQuery('Admin only');}catch{}return;}
  const key=ctx.match[1];try{await ctx.answerCbQuery(key==='emoji_ack'?'Button works':'');}catch{}
  if(FLOWS[key])return progress(ctx,key);
  if(key==='edited')return editedProgress(ctx);
  if(key==='loading')return loading(ctx);if(key==='emoji')return emoji(ctx);if(key==='rich')return rich(ctx);if(key==='guest')return guestStatus(ctx);
 });
}
module.exports={FLOWS,progressHtml,registerAdvancedLab};
