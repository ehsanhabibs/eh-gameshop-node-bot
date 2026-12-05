'use strict';
const zlib=require('node:zlib');
const html=`<style>
body{margin:0;padding:12px;color:var(--tg-theme-text-color)}
.header{background:linear-gradient(115deg,#b91c1c,#ef4444);color:white;border-radius:12px;padding:14px}
.title{font-size:20px;font-weight:bold;margin:4px 0}
.small{font-size:12px;color:var(--tg-theme-hint-color)}
.track{height:7px;border-radius:8px;background:var(--tg-theme-secondary-bg-color);overflow:hidden;margin:8px 0 14px}
.fill{height:7px;width:100%;background:#16a34a;border-radius:8px;animation:grow .8s ease-out}
@keyframes grow{from{width:0}to{width:100%}}
@media(prefers-reduced-motion:reduce){.fill{animation:none}}
.step{display:flex;align-items:center;gap:10px;padding:8px 0}
.dot{width:28px;height:28px;border-radius:50%;background:#16a34a;color:white;text-align:center;line-height:28px;font-weight:bold}
.good{color:light-dark(#15803d,#4ade80);font-weight:bold}
.warn{color:light-dark(#c2410c,#fb923c)}
.bad{color:light-dark(#b91c1c,#f87171)}
.info{color:light-dark(#1d4ed8,#60a5fa)}
</style>
<div class="header"><small>EH GAMESHOP · UI LAB</small><div class="title">▶ YouTube Premium</div>Individual Plan · Design Demo</div>
<p><b>Activation Progress</b> <span class="good">100%</span></p><div class="track"><div class="fill"></div></div>
<div class="step"><div class="dot">✓</div><div><div class="good">Order Submitted</div><small class="small">Sample order received.</small></div></div>
<div class="step"><div class="dot">✓</div><div><div class="good">Activation Completed</div><small class="small">Sample activation status.</small></div></div>
<div class="step"><svg width="28" height="28" viewBox="0 0 28 28"><path d="M14 2L25 6V14Q25 21 14 26Q3 21 3 14V6Z" fill="#16a34a"/><path d="M8 14L12 18L20 10" fill="none" stroke="white" stroke-width="2.5"/></svg><div><div class="good">Sensitive Data Cleanup</div><small class="small">Illustration only.</small></div></div>
<hr><p class="good">● Confirmed</p><p class="warn">● Pending</p><p class="bad">● Rejected</p><p class="info">● Information</p><small class="small">Experimental design · Sample data only</small>`;
function validateWidget(source){const bytes=Buffer.byteLength(source,'utf8'),compressed=zlib.deflateSync(source,{level:9}).length;if(source.includes('\0')||bytes>32768||compressed>4096)throw Error('Widget exceeds Telegram HTML limits');return{bytes,compressed};}
// Never expose a token, request URL, payload or stack trace in diagnostic replies.
function widgetError(e){
 const code=e?.response?.error_code;
 const description=typeof e?.response?.description==='string'?e.response.description:'';
 if(!description)return 'No Telegram API error response (transport or client error).';
 const safe=description.replace(/\b\d{5,}:\S+/g,'[redacted]').replace(/https?:\/\/\S+/gi,'[redacted URL]').replace(/[\r\n]+/g,' ').slice(0,240);
 return (Number.isInteger(code)?code+' — ':'')+safe;
}
function registerWidgetDemo(bot,{isAdmin}){validateWidget(html);
 bot.command('widgetdemo',async ctx=>{
   if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;
   try{await ctx.telegram.callApi('sendWidget',{chat_id:ctx.chat.id,html,caption:'EH Gameshop · UI experiment · Sample data only.'});return;}
   catch(e){
     const fullError=widgetError(e);
     try{
       await ctx.telegram.callApi('sendWidget',{chat_id:ctx.chat.id,html:'<p>EH Gameshop — Widget API test ✓</p>'});
       return ctx.reply('Basic widget sent successfully. Full design was refused.\nFull widget: '+fullError);
     }catch(probeError){
       return ctx.reply('Widget API test failed.\nFull widget: '+fullError+'\nBasic widget: '+widgetError(probeError)+'\nNo order or payment was changed.');
     }
   }
 });
 // Admin-only feature lab. All amounts and products are synthetic; never touch order/stock/ledger.
 const privateAdmin=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
 const topicDemos=new Map(),topicLocks=new Set();
 const reportError=(ctx,label,e)=>ctx.reply(label+' failed.\n'+widgetError(e)+'\nNo business records were changed.');
 const quoteDemo=async ctx=>{
   try{
     return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:
       '<h2>📊 PURCHASE &amp; DUE</h2><p>UI LAB · Sample data only</p>'+
       '<blockquote expandable><h3>Reseller A</h3><p>Today: <b>৳1,250</b><br>Outstanding due: <b>৳750</b></p>'+
       '<table bordered compact><tr><th>PRODUCT</th><th>QTY</th><th>TOTAL</th></tr><tr><td>Amazon Prime</td><td>5</td><td>৳350</td></tr><tr><td>Crunchyroll</td><td>4</td><td>৳400</td></tr><tr><td>YouTube Premium</td><td>2</td><td>৳500</td></tr></table>'+
       '<p>Purchase total: <b>৳1,250</b><br>Previous payment: ৳500<br>Remaining due: <b>৳750</b></p></blockquote>'+
       '<blockquote expandable><h3>Reseller B</h3><p>Today: <b>৳420</b><br>Outstanding due: <b>৳120</b></p>'+
       '<table bordered compact><tr><th>PRODUCT</th><th>QTY</th><th>TOTAL</th></tr><tr><td>Spotify</td><td>3</td><td>৳300</td></tr><tr><td>VPN</td><td>2</td><td>৳120</td></tr></table><p>Previous payment: ৳300<br>Remaining due: <b>৳120</b></p></blockquote>'+
       '<p>Tap the quote expansion control to view the nested table. This is a real Rich Message, not a widget.</p>'}});
   }catch(e){return reportError(ctx,'Expandable Rich Quote',e);}
 };
 const detailsDemo=async ctx=>{
   try{
     const sent=await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:
       '<h2>📊 PURCHASE &amp; DUE · UI LAB</h2><p>Sample data only. Tap each summary to open or close the report.</p>'+
       '<details><summary><b>Reseller A · Due ৳750</b></summary><p>Today’s purchase: <b>৳1,250</b><br>Paid: ৳500</p><table bordered compact><tr><th>PRODUCT</th><th>QTY</th><th>AMOUNT</th></tr><tr><td>Amazon Prime</td><td>5</td><td>৳350</td></tr><tr><td>Crunchyroll</td><td>4</td><td>৳400</td></tr><tr><td>YouTube Premium</td><td>2</td><td>৳500</td></tr></table></details>'+
       '<details><summary><b>Reseller B · Due ৳120</b></summary><p>Today’s purchase: <b>৳420</b><br>Paid: ৳300</p><table bordered compact><tr><th>PRODUCT</th><th>QTY</th><th>AMOUNT</th></tr><tr><td>Spotify</td><td>3</td><td>৳300</td></tr><tr><td>VPN</td><td>2</td><td>৳120</td></tr></table></details>'+
       '<hr><h3>Expandable Quote comparison</h3><blockquote expandable><p>Demo account · Prime Video</p><p>Order: EH-DEMO-01</p><p>Package: 1 Month</p><p>Payment: Verified</p><p>Delivery: Completed</p><p>Sample account expires: 31 Dec</p><p>Sample delivery date: 1 Dec</p><p>End of sample quote</p></blockquote><p>Try expanding and collapsing the quote separately from the two Details blocks above.</p>'}});
     const types=sent?.rich_message?.blocks?.map(b=>String(b.type||'unknown')).join(', ');
     return ctx.reply('Rich Message API accepted.\nReturned block types: '+(types||'Not reported')+'\nCheck whether the two reseller summaries open and close in your Telegram app. Server acceptance alone does not prove client rendering.');
   }catch(e){return reportError(ctx,'Collapsible details',e);}
 };
 bot.command('detailsdemo',async ctx=>{if(!privateAdmin(ctx))return;return detailsDemo(ctx);});
 const topicStatus=async ctx=>{
   try{
     const me=await ctx.telegram.callApi('getMe',{});
     const label=k=>me[k]===true?'ON':me[k]===false?'OFF':'Not reported';
     const status='PRIVATE CHAT TOPICS · UI LAB\n\nTopic mode: '+label('has_topics_enabled')+'\nTopic sidebar: '+label('has_topic_sidebar')+'\nUser-created topics: '+label('allows_users_to_create_topics')+'\n\nRead-only check. No bot-wide settings changed.';
     return ctx.reply(status,me.has_topics_enabled===true?{reply_markup:{inline_keyboard:[[{text:'CREATE ONE DEMO TOPIC',callback_data:'uilab:topic:create'}]]}}:{});
   }catch(e){return reportError(ctx,'Topic settings check',e);}
 };
 bot.command('apidemo',async ctx=>{if(!privateAdmin(ctx))return;return ctx.reply('EH GAMESHOP · API FEATURE LAB\n\nChoose a real Telegram API test. All data is fictional.',{reply_markup:{inline_keyboard:[[{text:'COLLAPSIBLE DETAILS',callback_data:'uilab:details'}],[{text:'EXPANDABLE RICH QUOTE',callback_data:'uilab:quote'}],[{text:'EPHEMERAL REPLY',callback_data:'uilab:ephemeral'}],[{text:'TOPIC / SIDEBAR STATUS',callback_data:'uilab:topics'}]]}});});
 bot.command('quotedemo',async ctx=>{if(!privateAdmin(ctx))return;return quoteDemo(ctx);});
 bot.command('ephemeraldemo',async ctx=>{if(!privateAdmin(ctx))return;return ctx.reply('EPHEMERAL REPLY · UI LAB\n\nTap below to request a private temporary response. Sample balance only.',{reply_markup:{inline_keyboard:[[{text:'CHECK DEMO DUE',callback_data:'uilab:ephemeral'}]]}});});
 bot.command('topicdemo',async ctx=>{if(!privateAdmin(ctx))return;return topicStatus(ctx);});
 bot.action(/^uilab:(details|quote|ephemeral|topics|topic:create|topic:cleanup)$/,async ctx=>{
   if(!privateAdmin(ctx)){try{await ctx.answerCbQuery('Admin private chat only.');}catch{}return;}
   const action=ctx.match[1],chatId=ctx.chat.id,owner=String(ctx.from.id);
   if(action==='ephemeral'){
     // The eligible callback ID must be used promptly; do not wait on other API calls.
     try{
       const m=await ctx.telegram.callApi('sendMessage',{chat_id:chatId,text:'🧪 EPHEMERAL DEMO\n\nSample outstanding due: ৳750\nOnly the person who tapped the button should see this temporary message.\nNo payment or order was changed.',ephemeral_message_parameters:{callback_query_id:ctx.callbackQuery.id}});
       try{await ctx.answerCbQuery(m?.ephemeral_message_id!=null?'Ephemeral API accepted.':'API accepted; check temporary reply.');}catch{}
       // A non-ephemeral reply is not a passing test, even if the API ignored the new parameter.
       if(m?.ephemeral_message_id==null&&m?.message_id!==0)await ctx.reply('API returned a normal message instead of an identifiable ephemeral message. Test NOT confirmed.');
     }catch(e){try{await ctx.answerCbQuery();}catch{}return reportError(ctx,'Ephemeral reply',e);}return;
   }
   try{await ctx.answerCbQuery();}catch{}
   if(action==='details')return detailsDemo(ctx);
   if(action==='quote')return quoteDemo(ctx);
   if(action==='topics')return topicStatus(ctx);
   if(topicLocks.has(owner))return ctx.reply('Demo topic operation is already running.');
   topicLocks.add(owner);
   try{
     if(action==='topic:create'){
       if(topicDemos.has(owner))return ctx.reply('A demo topic is already recorded in this session.',{reply_markup:{inline_keyboard:[[{text:'REMOVE DEMO TOPIC',callback_data:'uilab:topic:cleanup'}]]}});
       const me=await ctx.telegram.callApi('getMe',{});
       if(me.has_topics_enabled!==true)return ctx.reply('Private-chat topic mode is not enabled. No settings were changed.');
       const topic=await ctx.telegram.callApi('createForumTopic',{chat_id:chatId,name:'EH UI LAB · Demo',icon_color:7322096});
       if(!Number.isInteger(topic?.message_thread_id)||topic.message_thread_id<=0)throw Error('Invalid topic response');
       topicDemos.set(owner,{chatId,threadId:topic.message_thread_id});
       await ctx.telegram.callApi('sendMessage',{chat_id:chatId,message_thread_id:topic.message_thread_id,text:'🧪 UI LAB · Test topic\n\nSample order: EH-DEMO-01\nPayment: Verified\nDelivery: Completed\nNo business records changed.'});
       return ctx.reply('Demo topic created. Open EH UI LAB · Demo in your topic list.',{reply_markup:{inline_keyboard:[[{text:'REMOVE DEMO TOPIC',callback_data:'uilab:topic:cleanup'}]]}});
     }
     const saved=topicDemos.get(owner);
     if(!saved||saved.chatId!==chatId)return ctx.reply('No demo topic recorded in this session. Remove the demo manually if it exists. No other topic will be deleted.');
     await ctx.telegram.callApi('deleteForumTopic',{chat_id:chatId,message_thread_id:saved.threadId});
     topicDemos.delete(owner);return ctx.reply('Only the recorded demo topic was removed.');
   }catch(e){return reportError(ctx,'Demo topic operation',e);}
   finally{topicLocks.delete(owner);}
 });
 bot.command('diffdemo',async ctx=>{if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;await ctx.reply('<pre><code class="language-diff">+ Payment Confirmed\n- Payment Rejected\n  Pending Verification</code></pre>',{parse_mode:'HTML'});});
}
module.exports={html,validateWidget,registerWidgetDemo,widgetError};
