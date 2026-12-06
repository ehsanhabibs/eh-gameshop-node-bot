'use strict';
const {widgetError}=require('./widget-demo');
const {randomInt}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const sharp=require('sharp');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const FLOWS={
 y:{name:'YouTube Premium',task:'Family invitation',icon:'▶️',logo:'youtube',steps:['Checking invitation request','Connecting to family manager','Submitting sample invitation','Verifying invitation result','Delivery completed']},
 c:{name:'Crunchyroll',task:'Account login',icon:'🟠',logo:'crunchyroll',steps:['Opening browser','Connecting to account','Checking login session','Verifying account access','Connection completed']},
 s:{name:'Stock Center',task:'Available profiles',icon:'📦',steps:['Reading stock','Checking expiry','Finding available profiles','Calculating capacity','Stock ready']},
 o:{name:'Order Search',task:'Find order',icon:'🔎',steps:['Reading query','Searching orders','Checking access','Preparing results','Search complete']}
};
const SPINNERS=[
 ['Braille',['⠋','⠙','⠹','⠸','⠼','⠴','⠦','⠧','⠇','⠏']],
 ['Circular',['◴','◷','◶','◵']],
 ['Half circle',['◐','◓','◑','◒']],
 ['Orbit',['⠁','⠂','⠄','⡀','⢀','⠠','⠐','⠈']],
 ['Wave',['▁▂▃▄▅','▂▃▄▅▆','▃▄▅▆▇','▄▅▆▇█','▅▆▇█▇','▆▇█▇▆']],
 ['Moving dots',['● ○ ○ ○','○ ● ○ ○','○ ○ ● ○','○ ○ ○ ●']],
 ['Pulse',['·','··','···','····']],
 ['Moving block',['▰▱▱▱▱','▱▰▱▱▱','▱▱▰▱▱','▱▱▱▰▱','▱▱▱▱▰']],
 ['Diamond',['◇','◈','◆','◈']],
 ['Line',['│','╱','─','╲']]
];
const BARS=[['Solid','█','░'],['Segmented','▰','▱'],['Squares','■','□'],['Circles','●','○'],['Diamonds','◆','◇'],['Minimal line','━','─'],['Braille','⣿','⣀'],['Green emoji','🟩','⬛'],['Dot matrix','▪','▫'],['Vertical','▮','▯'],['Blue emoji','🟦','⬜']];
const esc=v=>String(v??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const thread=ctx=>{const n=ctx.message?.message_thread_id||ctx.callbackQuery?.message?.message_thread_id;return Number.isInteger(n)&&n>0?{message_thread_id:n}:{};};
const title=f=>'<b>'+esc(f.name)+'</b>\n'+esc(f.task)+' · UI LAB';
const bar=(b,done)=>b[1].repeat(done*2)+b[2].repeat(10-done*2);
function renderProgress(f,b,done,mode='plain'){
 const complete=done===5,action=complete?'Completed':f.steps[done]+'…';
 const reveal=mode==='reveal-check'||mode==='reveal-final';
 const finalOnly=mode==='diff-final'||mode==='reveal-final';
 // A sequential log reveals only completed steps and the currently running action.
 const visible=reveal?f.steps.slice(0,Math.min(f.steps.length,done+1)):f.steps;
 const rows=visible.map((s,i)=>(i<done?'✓ ':i===done?'› ':'○ ')+s);
 let result=title(f)+'\n\n<b>'+done*20+'%</b>  <code>'+bar(b,done)+'</code>\n'+(finalOnly?'':complete?'✅ ':'⏳ ')+'<b>'+esc(action)+'</b>\n\n';
 if(mode==='diff')result+='<pre><code class="language-diff">'+visible.map((s,i)=>(i<done?'+ ':i===done?'! ':'  ')+esc(s)).join('\n')+'</code></pre>';
 else if(mode==='diff-check'||mode==='reveal-check')result+='<pre><code class="language-diff">'+visible.map((s,i)=>(i<done?'+ ✓ ':i===done?'  › ':'  ○ ')+esc(s)).join('\n')+'</code></pre>';
 else if(finalOnly)result+='<pre><code class="language-diff">'+visible.map((s,i)=>(complete&&i===f.steps.length-1?'+ ✓ ':i<done?'  ✓ ':i===done?'  › ':'  ○ ')+esc(s)).join('\n')+'</code></pre>';
 else result+=rows.map(esc).join('\n');
 return result+'\n\n<i>'+done+'/5 steps · Simulated only</i>';
}
function renderLoading(f,s,frame,done=false){
 return title(f)+'\n\n'+(done?'✅ <b>Completed</b>': '<code>'+esc(s[1][frame%s[1].length])+'</code> <b>'+esc(f.steps[Math.min(4,Math.floor(frame/2))])+'…</b>')+'\n\n<i>Sample loading · '+esc(s[0])+'</i>';
}
function registerLoadingGallery(bot,{isAdmin,sleep=delay,baseUrl=()=>process.env.WEB_APP_URL}){
 const locks=new Set(),admin=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
 const reply=(ctx,text,extra={})=>ctx.reply(text,{...thread(ctx),parse_mode:'HTML',...extra});
 const keyboard=rows=>({reply_markup:{inline_keyboard:rows}});
 const btn=(text,data,style)=>({text,callback_data:'lg:'+data,...(style?{style}:{})});
 const back=[[btn('‹ ALL FLOWS','home','primary')]];
 const pairs=xs=>Array.from({length:Math.ceil(xs.length/2)},(_,i)=>xs.slice(i*2,i*2+2));
 const home=ctx=>reply(ctx,'<b>EH GAMESHOP · LOADING LAB</b>\nChoose a sample action. All demos use fictional actions; no real orders, logins or invitations.',keyboard([...pairs(Object.entries(FLOWS).map(([k,f])=>btn(f.icon+' '+f.name,'flow:'+k,'primary'))),[btn('COLOR / DIFF TEST','colors')],[btn('NATIVE THINKING TEST','thinking')]]));
 function flowKeyboard(k){return keyboard([[btn('LOADING · 10 STYLES','list:'+k+':s','primary')],[btn('PROGRESS · 11 STYLES','list:'+k+':p','primary')],[btn('DIFF PROGRESS · ORIGINAL','run:'+k+':d:1','success')],[btn('DIFF · + ✓ EACH STEP','run:'+k+':k:1','success')],[btn('DIFF · FINAL ONLY','run:'+k+':f:1','success')],[btn('SEQUENTIAL · GREEN STEPS','run:'+k+':r:1','success')],[btn('SEQUENTIAL · FINAL GREEN','run:'+k+':v:1','success')],[btn('NATIVE DRAFT','run:'+k+':n:1')],...back]);}
 async function flowMenu(ctx,k){
  const f=FLOWS[k];if(!f)return;
  // Use a real existing brand image once as a separate media header, not on every animated frame.
  if(f.logo){try{
   const source=fs.readFileSync(path.join(__dirname,'../Public/brand-logos.js'),'utf8');
   const encoded=source.match(new RegExp('"'+f.logo+'":"data:image/svg\\+xml,([^"]+)"'))?.[1];
   if(!encoded)throw Error('Bundled brand artwork missing');
   const png=await sharp(Buffer.from(decodeURIComponent(encoded))).resize(120,120,{fit:'contain',background:'#ffffff'}).png().toBuffer();
   return await ctx.telegram.sendPhoto(ctx.chat.id,{source:png,filename:f.logo+'.png'},{...thread(ctx),caption:title(f)+'\n\nChoose a loading or progress skin.',parse_mode:'HTML',...flowKeyboard(k)});
  }catch(e){console.error('Loading Lab logo:',widgetError(e));}}
  return reply(ctx,title(f)+'\n\nChoose a loading or progress skin.',flowKeyboard(k));
 }
 function styles(ctx,k,type){
  const f=FLOWS[k],list=type==='s'?SPINNERS:type==='p'?BARS:null;if(!f||!list)return;
  const buttons=list.map((s,i)=>btn(s[0]+' '+(type==='s'?s[1][0]:s[1].repeat(2)+s[2].repeat(2)),'run:'+k+':'+type+':'+i));
  return reply(ctx,title(f)+'\n\n'+(type==='s'?'LOADING SKINS · Watch the symbol change.':'PROGRESS SKINS · Watch each completed step.')+'\nSelect one style to run.',keyboard([...pairs(buttons),[btn('‹ FLOW MENU','flow:'+k,'primary')],...back]));
 }
 async function exclusive(ctx,fn){
  const id=String(ctx.from.id);if(locks.has(id))return reply(ctx,'A demo is already running.');locks.add(id);
  try{return await fn();}catch(e){return reply(ctx,'<b>DEMO FAILED</b>\n'+esc(widgetError(e))+'\nNo real business data changed.');}finally{locks.delete(id);}
 }
 async function run(ctx,k,type,index){
  const f=FLOWS[k],s=SPINNERS[index],b=BARS[index];if(!f||!['s','p','d','n','k','f','r','v'].includes(type)||(type==='s'?!s:!b))return;
  return exclusive(ctx,async()=>{
   const nav=keyboard([[btn('TRY ANOTHER STYLE','list:'+k+':'+(type==='s'?'s':'p'),'primary')],[btn('‹ FLOW MENU','flow:'+k)],...back]);
   if(type==='n'){
    const draft_id=randomInt(1,2147483647);
    for(let i=0;i<=5;i++){const html=renderProgress(f,b,i).replace(/\n/g,'<br>');const ok=await ctx.telegram.callApi('sendRichMessageDraft',{chat_id:ctx.chat.id,...thread(ctx),draft_id,rich_message:{html:'<p>'+html+'</p>'}});if(ok!==true)throw Error('Native draft not confirmed');if(i<5)await sleep(2300);}
    return reply(ctx,renderProgress(f,b,5),nav);
   }
   const loading=type==='s',mode=type==='d'?'diff':type==='k'?'diff-check':type==='f'?'diff-final':type==='r'?'reveal-check':type==='v'?'reveal-final':'plain';
   const render=i=>loading?renderLoading(f,s,i,i===10):renderProgress(f,b,i,mode);
   const m=await reply(ctx,render(0));if(!m?.message_id)throw Error('No message ID returned');
   const count=loading?10:5;
   for(let i=1;i<=count;i++){
    await sleep(loading?1300:2300);
    await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:m.message_id,text:render(i),parse_mode:'HTML',...(i===count?nav:{})});
   }
  });
 }
 async function colors(ctx){
  return reply(ctx,'<b>TELEGRAM COLOR LAB</b>\n\n<b>1 · Native emoji</b>\n🟩 Completed   🟦 Running   🟥 Failed\n\n<b>2 · Diff syntax highlighting</b>\n<pre><code class="language-diff">+ Invitation verified\n! Checking result\n- Connection failed\n  Waiting for action</code></pre>\n\n<b>3 · Blue link (theme dependent)</b>\n<a href="https://t.me/EH360_BOT">View EH Gameshop</a>\n\n<b>4 · Native button backgrounds</b>\nThese sample buttons only acknowledge a tap. Compare them on your Telegram theme.',keyboard([[btn('GREEN · SUCCESS','ack','success'),btn('BLUE · PRIMARY','ack','primary'),btn('RED · DANGER','ack','danger')],...back]));
 }
 async function thinking(ctx){return exclusive(ctx,async()=>{
  const draft_id=randomInt(1,2147483647);await reply(ctx,'<b>NATIVE THINKING</b>\nWatch below for the Telegram loading placeholder.');
  for(const text of ['Opening browser…','Connecting to account…','Checking session…']){
   const ok=await ctx.telegram.callApi('sendRichMessageDraft',{chat_id:ctx.chat.id,...thread(ctx),draft_id,rich_message:{blocks:[{type:'thinking',text}]}});
   if(ok!==true)throw Error('Thinking draft not confirmed');await sleep(3000);
  }
  return reply(ctx,'✅ <b>Thinking test complete</b>\nAPI accepted all three stages. Actual animation is client-controlled.',keyboard(back));
 });}
 bot.command('loadinglab',ctx=>{if(admin(ctx))return home(ctx);});
 bot.action(/^lg:(home|colors|thinking|ack|flow:[ycso]|list:[ycso]:[sp]|run:[ycso]:[spdnkfrv]:\d{1,2})$/,async ctx=>{
  if(!admin(ctx)){try{await ctx.answerCbQuery('Admin only');}catch{}return;}
  const [action,k,type,idx]=ctx.match[1].split(':');try{await ctx.answerCbQuery(action==='ack'?'Color button works':'');}catch{}
  if(action==='home')return home(ctx);if(action==='flow')return flowMenu(ctx,k);if(action==='list')return styles(ctx,k,type);if(action==='colors')return colors(ctx);if(action==='thinking')return thinking(ctx);if(action==='run')return run(ctx,k,type,Number(idx));
 });
}
module.exports={FLOWS,SPINNERS,BARS,renderProgress,renderLoading,registerLoadingGallery};
