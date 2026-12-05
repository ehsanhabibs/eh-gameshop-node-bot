'use strict';
const {createHash}=require('node:crypto');
const {widgetError}=require('./widget-demo');
const finance=require('./reseller-finance');
const reports=require('./reports');
const TOPICS=[['orders','Orders'],['expiry','Expiry Reminders'],['payments','Payment Verification'],['due','Purchase & Due'],['stock','Stock Alerts'],['support','Support Tickets']];
const esc=v=>String(v??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const short=(v,n=100)=>Array.from(String(v??'').replace(/[\r\n\t]+/g,' ').trim()).slice(0,n).join('');
const money=v=>'৳'+Number(v||0).toLocaleString('en-BD',{maximumFractionDigits:2});
const safeUsername=v=>/^[A-Za-z0-9_]{5,32}$/.test(String(v||''))?String(v):'';
function inlinePage(products,query,offset,username,base){
 const terms=String(query||'').toLowerCase().trim().split(/\s+/).filter(Boolean).slice(0,12);
 const aliases=name=>/prime|amazon/i.test(name)?'amazon prime video':/crunchy/i.test(name)?'crunchyroll anime':/youtube/i.test(name)?'youtube yt':'';
 const rows=(products||[]).filter(p=>p.active!==false&&String(p.name||'').trim()&&Number.isFinite(Number(p.price))&&Number(p.price)>0&&terms.every(t=>(String(p.name)+' '+String(p.package||'')+' '+String(p.category||'')+' '+aliases(p.name)).toLowerCase().includes(t)));
 const n=/^\d{1,5}$/.test(String(offset||''))?Number(offset):0,start=Math.min(n,rows.length),size=25;
 let origin='';try{const u=new URL(base);if(u.protocol==='https:')origin=u.origin;}catch{}
 const user=safeUsername(username);
 const results=rows.slice(start,start+size).map((p,i)=>{
  const name=short(p.name,80),pkg=short(p.package||p.duration||'Standard',70),price=money(p.price);
  const id=createHash('sha256').update(JSON.stringify([p.id,name,pkg,start+i])).digest('hex').slice(0,32);
  const known=/^\/(?:assets\/[a-z0-9._-]+\.(?:png|jpg|jpeg)|eh-logo\.png)$/i.test(String(p.logo||''));
  return {type:'article',id:'eh-'+id,title:name+' · '+pkg,description:'Price '+price+' · EH Gameshop',
   ...(origin&&known?{thumbnail_url:origin+p.logo}:{}),
   input_message_content:{message_text:'<b>EH GAMESHOP</b>\n\n<b>'+esc(name)+'</b>\nPackage: '+esc(pkg)+'\nPrice: <b>'+esc(price)+'</b>\n\nCheck availability and current price in the bot before ordering.',parse_mode:'HTML',link_preview_options:{is_disabled:true}},
   ...(user?{reply_markup:{inline_keyboard:[[{text:'OPEN EH GAMESHOP',url:'https://t.me/'+user}]]}}:{})};
 });
 return {results,next_offset:start+size<rows.length?String(start+size):''};
}
function createAdminTopics({data,saveData,adminIds}){
 const locks=new Set(),allowed=id=>adminIds.has(String(id));
 function state(){data.settings||={};data.settings.adminTopics||={};return data.settings.adminTopics;}
 function thread(id,key){if(!allowed(id))return null;const t=data.settings?.adminTopics?.[String(id)]?.[key];return Number.isInteger(t)&&t>0?t:null;}
 function invalidTopic(e){return Number(e?.response?.error_code)===400&&/message thread not found|topic not found|topic_closed|topic closed|forum topic|not a forum|message_thread_id_invalid|thread.*invalid/i.test(String(e?.response?.description||''));}
 async function route(id,key,extra,send){
  const tid=thread(id,key);if(!tid||extra?.message_thread_id||extra?.business_connection_id||extra?.reply_parameters||extra?.reply_to_message_id)return send(extra||{});
  try{return await send({...extra,message_thread_id:tid});}
  catch(e){if(!invalidTopic(e))throw e;return send(extra||{});}
 }
 function telegram(key,tg){
  return {sendMessage:(id,text,extra={})=>route(id,key,extra,x=>tg.sendMessage(id,text,x)),
   sendPhoto:(id,photo,extra={})=>route(id,key,extra,x=>tg.sendPhoto(id,photo,x)),
   callApi:(method,payload)=>['sendMessage','sendRichMessage','sendPhoto'].includes(method)?route(payload.chat_id,key,payload,x=>tg.callApi(method,x)):tg.callApi(method,payload)};
 }
 async function setup(tg,id){
  id=String(id);if(!allowed(id))throw Error('Admin only.');
  if(locks.has(id))return {busy:true};locks.add(id);
  try{
   const me=await tg.callApi('getMe',{});
   if(me.has_topics_enabled!==true||me.has_topic_sidebar!==true)return {off:true};
   const all=state(),row=all[id]||={};
   for(const [key,name] of TOPICS){
    if(thread(id,key))continue;
    const t=await tg.callApi('createForumTopic',{chat_id:Number(id),name});
    if(!Number.isInteger(t?.message_thread_id)||t.message_thread_id<=0)throw Error('Invalid topic response.');
    row[key]=t.message_thread_id;
    // Keep the returned thread in memory even if persistence fails; never recreate in the same process.
    await saveData({strict:true});
   }
   return {topics:{...row},username:me.username};
  }finally{locks.delete(id);}
 }
 function links(id,user){user=safeUsername(user);return !user?[]:TOPICS.flatMap(([k,name])=>thread(id,k)?[[{text:'OPEN '+name.toUpperCase(),url:'https://t.me/'+user+'/'+thread(id,k)}]]:[]);}
 return {thread,telegram,setup,links};
}
function registerProductionNavigation(bot,{data,saveData,isAdmin,adminIds,getCatalog,baseUrl}){
 const adminTopics=createAdminTopics({data,saveData,adminIds}),admin=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
 bot.on('inline_query',async ctx=>{
  const q=ctx.inlineQuery||ctx.update?.inline_query;if(!q)return;
  try{const page=inlinePage(getCatalog(),q.query,q.offset,ctx.botInfo?.username,baseUrl());
   await ctx.telegram.callApi('answerInlineQuery',{inline_query_id:q.id,...page,cache_time:0,is_personal:true});
  }catch(e){console.error('Public inline catalogue:',widgetError(e));}
 });
 bot.command('inline',async ctx=>{
  if(ctx.chat?.type!=='private')return;
  try{const me=await ctx.telegram.callApi('getMe',{});if(!me.supports_inline_queries)return ctx.reply('Inline Mode is OFF. Enable it in BotFather.');
   return ctx.reply('EH GAMESHOP · PRODUCT SEARCH\n\nSearch active public products and share the current catalogue price in any chat. No order is placed by sharing.',{reply_markup:{inline_keyboard:[[{text:'SEARCH & SHARE PRODUCTS',switch_inline_query:''}],[{text:'SEARCH IN THIS CHAT',switch_inline_query_current_chat:''}]]}});
  }catch(e){return ctx.reply('Inline status: '+widgetError(e));}
 });
 bot.command('sidebar',async ctx=>{
  if(!admin(ctx))return;
  try{const result=await adminTopics.setup(ctx.telegram,ctx.chat.id);
   if(result.off)return ctx.reply('Enable Topic Mode and Topic Sidebar in BotFather, then run /sidebar.');
   if(result.busy)return ctx.reply('Topic setup already running.');
   const kb=adminTopics.links(ctx.chat.id,result.username);
   kb.push([{text:"TODAY'S ORDERS",callback_data:'prodnav:today'},{text:'PURCHASE & DUE',callback_data:'prodnav:due'}]);
   if(data.settings?.navigationLabTopics?.[String(ctx.from.id)]?.length)kb.push([{text:'REMOVE OLD DEMO TOPICS',callback_data:'prodnav:ask_cleanup'}]);
   return ctx.reply('EH GAMESHOP · ADMIN TOPICS\n\nNew notifications are routed into the appropriate topic. All Messages remains available. Old messages stay where they were.',{reply_markup:{inline_keyboard:kb}});
  }catch(e){return ctx.reply('Sidebar setup: '+widgetError(e)+'\nRun /sidebar to resume missing topics. Existing business messages were not deleted.');}
 });
 const cleanLocks=new Set();
 async function today(ctx){
  const date=reports.dateKey(new Date().toISOString());
  const rows=[...(data.orders||[]),...(data.youtubeRequests||[])].filter(o=>!o.isTest&&reports.dateKey(o.createdAt||o.date)===date).sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
  const size=16,pages=Math.max(1,Math.ceil(rows.length/size)),tg=adminTopics.telegram('orders',ctx.telegram);
  for(let p=0;p<pages;p++){
   const list=rows.slice(p*size,(p+1)*size).map(o=>'<b>'+esc(short(o.id,40))+'</b> · '+esc(short(o.product||'Order',50))+'\n'+esc(short(o.customerName||o.resellerId||o.customerId||'Customer',40))+' · '+money(o.price)+' · '+esc(short(o.status||'Pending',25)));
   await tg.sendMessage(ctx.chat.id,'<b>TODAY’S ORDERS</b> · '+esc(date)+'\n'+rows.length+' orders · Page '+(p+1)+'/'+pages+'\n\n'+(list.join('\n\n')||'No orders today.'),{parse_mode:'HTML'});
  }
 }
 async function due(ctx){
  const rows=finance.financialRows(data),size=12,pages=Math.max(1,Math.ceil(rows.length/size)),tg=adminTopics.telegram('due',ctx.telegram);
  for(let p=0;p<pages;p++){const list=rows.slice(p*size,(p+1)*size).map(r=>'<b>'+esc(short(r.name,70))+'</b>\nToday: '+money(r.daily.sales)+' · Due: <b>'+money(r.due)+'</b>');
   await tg.sendMessage(ctx.chat.id,'<b>PURCHASE &amp; DUE</b>\nToday: '+money(rows.reduce((n,r)=>n+r.daily.sales,0))+' · Total due: '+money(rows.reduce((n,r)=>n+Math.max(0,r.due),0))+'\nPage '+(p+1)+'/'+pages+'\n\n'+(list.join('\n\n')||'No resellers.'),{parse_mode:'HTML'});
  }
 }
 bot.command('todayorders',async ctx=>{if(admin(ctx))return today(ctx);});
 bot.action(/^prodnav:(today|due|ask_cleanup|cleanup)$/,async ctx=>{
  if(!admin(ctx))return;try{await ctx.answerCbQuery();}catch{}
  const action=ctx.match[1],id=String(ctx.from.id);
  if(action==='today')return today(ctx);if(action==='due')return due(ctx);
  if(action==='ask_cleanup')return ctx.reply('Delete only the recorded old EH LAB demo topics and their messages? Do not proceed if you have used them for real work.',{reply_markup:{inline_keyboard:[[{text:'CONFIRM DELETE DEMOS',callback_data:'prodnav:cleanup'}]]}});
  if(cleanLocks.has(id))return;cleanLocks.add(id);
  try{const rows=data.settings?.navigationLabTopics?.[id]||[];
   for(const r of rows.slice()){if(String(r.chatId)!==String(ctx.chat.id)||TOPICS.some(([k])=>adminTopics.thread(id,k)===r.threadId))continue;
    try{await ctx.telegram.callApi('deleteForumTopic',{chat_id:ctx.chat.id,message_thread_id:r.threadId});}catch(e){if(!/not found/i.test(String(e?.response?.description||'')))throw e;}
    rows.splice(rows.indexOf(r),1);await saveData({strict:true});
   }
   return ctx.reply('Recorded demo topics removed. Production topics were not deleted.');
  }catch(e){return ctx.reply('Demo cleanup: '+widgetError(e));}finally{cleanLocks.delete(id);}
 });
 return adminTopics;
}
module.exports={TOPICS,inlinePage,createAdminTopics,registerProductionNavigation};
