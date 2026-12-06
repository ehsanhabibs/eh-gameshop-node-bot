'use strict';
const {widgetError}=require('./widget-demo');
const {randomInt}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const sharp=require('sharp');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const FLOWS={
 y:{name:'YouTube Premium',task:'Family invitation',icon:'▶️',logo:'youtube',steps:['Checking invitation request','Connecting to family manager','Submitting sample invitation','Verifying invitation result','Invitation successfully sent']},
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
const BARS=[['Solid','█','░'],['Segmented','▰','▱'],['Squares','■','□'],['Circles','●','○'],['Diamonds','◆','◇'],['Minimal line','━','─'],['Braille','⣿','⣀'],['Green emoji','🟩','⬜'],['Dot matrix','▪','▫'],['Vertical','▮','▯'],['Blue emoji','🟦','⬜']];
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
// The refined gallery is isolated from legacy skins and production automation.
const REFINED={
 a:{label:'DIFF · + ✓ EACH STEP',reveal:false,finalOnly:false},
 b:{label:'DIFF · FINAL ONLY',reveal:false,finalOnly:true},
 c:{label:'SEQUENTIAL · GREEN STEPS',reveal:true,finalOnly:false},
 d:{label:'SEQUENTIAL · FINAL GREEN',reveal:true,finalOnly:true},
 e:{label:'STREAMING · GREEN STEPS',reveal:true,finalOnly:false,stream:true},
 f:{label:'STREAMING · FINAL GREEN',reveal:true,finalOnly:true,stream:true}
};
const ARC=['◜','◝','◞','◟'];
const STEP_SPINNERS={arc:ARC,braille:SPINNERS[0][1],circle:SPINNERS[1][1],clockwise:['⟳','↻'],counterclockwise:['⟲','↺'],half:SPINNERS[2][1],orbit:SPINNERS[3][1],dots:SPINNERS[5][1],diamond:SPINNERS[8][1],line:SPINNERS[9][1]};
const SPINNER_VARIANTS={a:{...REFINED.d,label:'ARC · FINAL GREEN',spinner:'arc'},b:{...REFINED.d,label:'BRAILLE · FINAL GREEN',spinner:'braille'},c:{...REFINED.d,label:'CIRCLE · FINAL GREEN',spinner:'circle'},d:{...REFINED.f,label:'BRAILLE · STREAMING',spinner:'braille'},e:{...REFINED.d,label:'⟳ ↻ · CLOCKWISE ARROW',spinner:'clockwise'},f:{...REFINED.d,label:'⟲ ↺ · COUNTERCLOCKWISE ARROW',spinner:'counterclockwise'}};
function boldUnicode(value){
 return String(value).replace(/[A-Za-z0-9]/g,ch=>{
  const n=ch.charCodeAt(0);
  return String.fromCodePoint(n>=97?0x1d5ee+n-97:n>=65?0x1d5d4+n-65:0x1d7ec+n-48);
 });
}
function mixedText(value,full=false){
 const words=String(value).split(' ');
 return words.map((word,i)=>full||i===0?boldUnicode(word):word).join(' ');
}
function runningLabel(f,i){return i===f.steps.length-1?({y:'Confirming invitation status',c:'Finalizing connection',s:'Preparing stock results',o:'Preparing search results'}[Object.keys(FLOWS).find(k=>FLOWS[k]===f)]||'Finalizing result'):f.steps[i];}
function refinedFrames(f,style){
 const frames=[];
 for(let i=0;i<f.steps.length;i++){
  const label=runningLabel(f,i),words=label.split(' ');
  if(style.stream){
   // Word chunks, not per-character API spam. A small ellipsis replaces the tall cursor.
   const prefix=words[0];
   if(words.length>1)frames.push({done:i,running:i,arc:i*2,partial:prefix});
   if(words.length>2)frames.push({done:i,running:i,arc:i*2+1,partial:words.slice(0,-1).join(' ')});
   frames.push({done:i,running:i,arc:i*2+2});
  }else{
   frames.push({done:i,running:i,arc:i*2});
   frames.push({done:i,running:i,arc:i*2+1});
  }
  // This frame intentionally has no next running action. It is shown on its own.
  frames.push({done:i+1,running:null,arc:0});
 }
 return frames;
}
function renderRefined(f,style,frame){
 const n=f.steps.length,done=frame.done,complete=done===n,running=frame.running;
 const visible=style.reveal?Math.max(done,running===null?0:running+1):n;
 const lines=f.steps.slice(0,visible).map((s,i)=>{
  if(i<done){
   const green=!style.finalOnly||i===n-1&&complete;
   return (green?'+ ✓ ':'  ✓ ')+mixedText(s,i===n-1&&complete);
  }
  if(i===running){
   const label=frame.partial||runningLabel(f,i);
   const spinner=STEP_SPINNERS[style.spinner]||ARC;
   return '  '+spinner[frame.arc%spinner.length]+' '+mixedText(label)+(frame.partial?'…':'');
  }
  return '  ○ '+s;
 });
 const status=complete?'Completed':running===null?'Step completed':'Processing';
 return title(f)+'\n\n<b>'+Math.round(done*100/n)+'%</b>  <code>'+bar(BARS[1],done)+'</code>\n<b>'+status+'</b>\n\n<pre><code class="language-diff">'+lines.map(esc).join('\n')+'</code></pre>\n\n<i>'+done+'/'+n+' steps · Simulated only</i>';
}
const LIVE_TYPE_STYLES={
 a:{label:'NORMAL TEXT',kind:'normal',barIndex:0,spinner:'arc'},
 b:{label:'NATIVE BOLD',kind:'bold',barIndex:2,spinner:'clockwise'},
 c:{label:'MIXED BOLD · KEYWORD',kind:'mixed',barIndex:1,spinner:'arc'},
 d:{label:'UNICODE FULL BOLD',kind:'unicode',barIndex:0,spinner:'clockwise'},
 e:{label:'DIFF · FINAL GREEN',kind:'diff',finalOnly:true,barIndex:2,spinner:'arc'},
 f:{label:'DIFF · GREEN EACH STEP',kind:'diff',finalOnly:false,barIndex:7,spinner:'clockwise'},
 g:{label:'PYTHON · COMMENT COLOR',kind:'comment',barIndex:1,spinner:'arc'},
 h:{label:'PYTHON · STRING COLOR',kind:'string',barIndex:0,spinner:'clockwise'},
 i:{label:'NO PLUS · EMOJI COLOR',kind:'emoji',barIndex:2,spinner:'arc'},
 j:{label:'BLUE LINK · TEST',kind:'link',barIndex:1,spinner:'clockwise'},
 k:{label:'NATIVE STATUS BUTTON',kind:'button',barIndex:2,spinner:'arc'},
 l:{label:'ACTION EMOJI · NO PLUS',kind:'actionEmoji',barIndex:0,spinner:'clockwise'},
 m:{label:'ACTION EMOJI · GREEN EACH STEP',kind:'actionDiff',finalOnly:false,barIndex:7,spinner:'arc'},
 n:{label:'ACTION EMOJI · FINAL GREEN',kind:'actionDiff',finalOnly:true,barIndex:1,spinner:'clockwise'},
 o:{label:'QUOTE · NO COPY BUTTON',kind:'quoteProgress',barIndex:2,spinner:'arc'},
 p:{label:'PYTHON · BOLD → COMMENT → STRING',kind:'pythonLifecycle',barIndex:0,spinner:'clockwise'},
 q:{label:'ACTION EMOJI → LEFT CHECK',kind:'leftLifecycle',barIndex:7,spinner:'arc'},
 r:{label:'RIGHT MARK · ALIGNED',kind:'rightAligned',barIndex:2,spinner:'clockwise'},
 s:{label:'OUTER BORDER · NO GRID',kind:'outerBorder',barIndex:0,spinner:'arc'}
};
const ACTION_EMOJI={
 y:['🔍','🔗','📨','🛡️','✉️'],
 c:['🌐','🔗','🔐','🛡️','✅'],
 s:['📋','📅','🔍','🧮','📦'],
 o:['🔎','📂','🔐','📋','✅']
};
function actionIcon(f,i){
 const key=Object.keys(FLOWS).find(k=>FLOWS[k]===f);
 return ACTION_EMOJI[key]?.[i]||'•';
}
function renderOuterBorder(f,style,frame){
 const done=frame.done,n=f.steps.length,complete=done===n;
 const symbols=STEP_SPINNERS[style.spinner],spinner=symbols[frame.arc%symbols.length];
 const count=Math.max(done,frame.running===null?0:frame.running+1);
 const rows=f.steps.slice(0,count).map((label,i)=>i<done
  ? (complete&&i===n-1?'✅ <b>'+esc(label)+'</b>':'✓ <i>'+esc(label)+'</i>')
  : actionIcon(f,i)+' <b>'+esc(runningLabel(f,i))+'</b> '+spinner);
 const body='<b>'+esc(f.name)+'</b><br>'+esc(f.task)+'<br><br><b>'+done*20+'%</b> '+bar(BARS[style.barIndex],done)+'<br><br>'+rows.join('<br>');
 return {html:'<table bordered><tr><td>'+body+'</td></tr></table><footer>'+done+'/'+n+' steps · Simulated only</footer>'};
}
function renderLiveType(f,style,frame){
 const n=f.steps.length,done=frame.done,complete=done===n,running=frame.running;
 const count=Math.max(done,running===null?0:running+1),symbols=STEP_SPINNERS[style.spinner]||STEP_SPINNERS.braille;
 const spinner=symbols[frame.arc%symbols.length],progressBar=BARS[style.barIndex]||BARS[1];
 const lines=f.steps.slice(0,count).map((s,i)=>{
  const finished=i<done,final=finished&&i===n-1&&complete;
  const label=finished?s:runningLabel(f,i);
  const prefix=finished?'✓ ':spinner+' ';
  if(style.kind==='leftLifecycle'||style.kind==='outerBorder'){
   if(final)return '✅ <b>'+esc(label)+'</b>';
   if(finished)return '✓ <i>'+esc(label)+'</i>';
   return actionIcon(f,i)+' <b>'+esc(label)+'</b> '+spinner;
  }
  if(style.kind==='rightAligned'){
   // ASCII labels and fixed-width padding keep the status column stable.
   const width=Math.max(...f.steps.map(x=>x.length),...f.steps.map((_,j)=>runningLabel(f,j).length));
   return esc(label.padEnd(width+2)+(finished?'✓':spinner));
  }
  if(style.kind==='diff')return (finished&&(!style.finalOnly||final)?'+ ':'  ')+prefix+esc(mixedText(label,final));
  if(style.kind==='comment'||style.kind==='string'){
   const line=prefix+esc(mixedText(label,final));
   return final?(style.kind==='comment'?'# '+line:'"'+line+'"'):line;
  }
  if(style.kind==='quoteProgress'||style.kind==='pythonLifecycle'){
   const key=Object.keys(FLOWS).find(k=>FLOWS[k]===f);
   const icon=ACTION_EMOJI[key]?.[i]||'•';
   if(style.kind==='quoteProgress'){
    if(final)return icon+' <b>'+esc(label)+'</b> ✅';
    if(finished)return icon+' <i>'+esc(label)+'</i> ✓';
    return icon+' <b>'+esc(label)+'</b> '+spinner;
   }
   if(final)return '"'+icon+' '+esc(boldUnicode(label))+' ✓"';
   if(finished)return '# '+icon+' '+esc(label)+' ✓';
   return icon+' '+esc(boldUnicode(label))+' '+spinner;
  }
  if(style.kind==='actionDiff'){
   const key=Object.keys(FLOWS).find(k=>FLOWS[k]===f);
   const icon=ACTION_EMOJI[key]?.[i]||'•';
   const green=finished&&(!style.finalOnly||final);
   return (green?'+ ':'  ')+icon+' '+esc(mixedText(label,final))+' '+(finished?'✓':spinner);
  }
  if(style.kind==='actionEmoji'){
   const key=Object.keys(FLOWS).find(k=>FLOWS[k]===f);
   const icon=ACTION_EMOJI[key]?.[i]||'•';
   const [first,...rest]=label.split(' ');
   const text=final?'<b>'+esc(label)+'</b>':'<b>'+esc(first)+'</b>'+(rest.length?' '+esc(rest.join(' ')):'');
   return icon+' '+text+' '+(finished?(final?'✅':'✓'):spinner);
  }
  if(style.kind==='normal')return prefix+esc(label);
  if(style.kind==='bold')return prefix+'<b>'+esc(label)+'</b>';
  if(style.kind==='mixed'||style.kind==='emoji'||style.kind==='button'||style.kind==='link'){
   const [first,...rest]=label.split(' ');
   const text='<b>'+esc(first)+'</b>'+(rest.length?' '+esc(rest.join(' ')):'');
   if(style.kind==='emoji')return (final?'🟩 ':finished?'✓ ':'🟦 '+spinner+' ')+text;
   if(style.kind==='link'&&!finished)return spinner+' <a href="https://example.com/">'+esc(label)+'</a>';
   return prefix+text;
  }
  return prefix+esc(boldUnicode(label));
 });
 let content=lines.join('\n');
 if(style.kind==='diff'||style.kind==='actionDiff')content='<pre><code class="language-diff">'+content+'</code></pre>';
 if(style.kind==='comment'||style.kind==='string'||style.kind==='pythonLifecycle')content='<pre><code class="language-python">'+content+'</code></pre>';
 if(style.kind==='quoteProgress'||style.kind==='leftLifecycle'||style.kind==='outerBorder')content='<blockquote>'+content+'</blockquote>';
 if(style.kind==='rightAligned')content='<pre>'+content+'</pre>';
 const status=complete?'Completed':running===null?'Step completed':'Processing';
 const note=['comment','string','link','pythonLifecycle'].includes(style.kind)?'\n<i>Experimental theme-dependent color; not a guaranteed green or blue.</i>':'';
 return title(f)+'\n\n<b>'+done*20+'%</b>  <code>'+bar(progressBar,done)+'</code>\n<b>'+status+'</b>\n\n'+content+'\n\n<i>'+esc(style.label)+' · '+done+'/'+n+' steps · Simulated only</i>'+note;
}
function renderLoading(f,s,frame,done=false){
 return title(f)+'\n\n'+(done?'✅ <b>Completed</b>': '<code>'+esc(s[1][frame%s[1].length])+'</code> <b>'+esc(f.steps[Math.min(4,Math.floor(frame/2))])+'…</b>')+'\n\n<i>Sample loading · '+esc(s[0])+'</i>';
}
function registerLoadingGallery(bot,{isAdmin,sleep=delay,baseUrl=()=>process.env.WEB_APP_URL}){
 const locks=new Set(),admin=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
 const reply=(ctx,text,extra={})=>ctx.reply(text,{...thread(ctx),parse_mode:'HTML',link_preview_options:{is_disabled:true},...extra});
 const keyboard=rows=>({reply_markup:{inline_keyboard:rows}});
 const btn=(text,data,style)=>({text,callback_data:'lg:'+data,...(style?{style}:{})});
 const back=[[btn('‹ ALL FLOWS','home','primary')]];
 const pairs=xs=>Array.from({length:Math.ceil(xs.length/2)},(_,i)=>xs.slice(i*2,i*2+2));
 const home=ctx=>reply(ctx,'<b>EH GAMESHOP · LOADING LAB</b>\nChoose a sample action. All demos use fictional actions; no real orders, logins or invitations.',keyboard([...pairs(Object.entries(FLOWS).map(([k,f])=>btn(f.icon+' '+f.name,'flow:'+k,'primary'))),[btn('COLOR / DIFF TEST','colors')],[btn('NATIVE THINKING TEST','thinking')],[btn('NATIVE BUTTON LOADING','buttonlab')]]));
 function flowKeyboard(k){return keyboard([[btn('LOADING · 10 STYLES','list:'+k+':s','primary')],[btn('PROGRESS · 11 STYLES','list:'+k+':p','primary')],...Object.entries(REFINED).map(([id,s])=>[btn(s.label,'ref:'+k+':'+id,'success')]),[btn('STEP SPINNER COMPARISON','spinners:'+k,'primary')],[btn('LEGACY DIFF STYLES','legacy:'+k)],[btn('TEXT / COLOR COMPARISON','typelist:'+k,'primary')],[btn('NATIVE DRAFT','run:'+k+':n:1')],...back]);}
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
 async function refined(ctx,k,key,variant=false){
  const f=FLOWS[k],style=(variant?SPINNER_VARIANTS:REFINED)[key];if(!f||!style)return;
  return exclusive(ctx,async()=>{
   const frames=refinedFrames(f,style);
   const nav=keyboard([[btn('REPLAY THIS STYLE',(variant?'spinrun:':'ref:')+k+':'+key,'success')],[btn('TRY ANOTHER STYLE','flow:'+k,'primary')],...back]);
   const first=await reply(ctx,renderRefined(f,style,frames[0]));
   if(!first?.message_id)throw Error('No message ID returned');
   for(let i=1;i<frames.length;i++){
    // The completed-only frame has its own hold before the next action appears.
    await sleep(frames[i-1].running===null?1800:1500);
    await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:first.message_id,text:renderRefined(f,style,frames[i]),parse_mode:'HTML',...(i===frames.length-1?nav:{})});
   }
  });
 }
 function spinnerMenu(ctx,k){
  if(!FLOWS[k])return;
  return reply(ctx,'<b>STEP SPINNER COMPARISON</b>\n\nSame progress style, different running-step symbols.\n◜ ◝ ◞ ◟ · Arc\n⠋ ⠙ ⠹ ⠸ · Braille\n◴ ◷ ◶ ◵ · Circular\n⟳ ↻ · Clockwise arrow\n⟲ ↺ · Counterclockwise arrow\n\nChoose one. Completed steps stay neutral; only final success is green.',keyboard([...Object.entries(SPINNER_VARIANTS).map(([id,s])=>[btn(s.label,'spinrun:'+k+':'+id,'primary')]),[btn('NATIVE BUTTON LOADING','buttonlab')],[btn('‹ FLOW MENU','flow:'+k)],...back]));
 }
 function buttonLab(ctx){
  return reply(ctx,'<b>NATIVE BUTTON LOADING</b>\n\nTap LIVE UPDATE and watch the button itself. Telegram controls its native pending indicator. This test performs no real operation.',keyboard([[btn('LIVE UPDATE','buttonwait','primary')],...back]));
 }
 async function buttonWait(ctx){
  // A short, deliberate delay only for this admin demo. Real callbacks should be answered promptly.
  const id=String(ctx.from.id);
  if(locks.has(id)){await ctx.answerCbQuery('A demo is already running.');return;}
  locks.add(id);
  try{await sleep(2500);await ctx.answerCbQuery('Demo update complete');}
  finally{locks.delete(id);}
 }
 function legacy(ctx,k){
  if(!FLOWS[k])return;
  return reply(ctx,'<b>LEGACY DIFF STYLES</b>\nOriginal demos retained for comparison.',keyboard([[btn('DIFF PROGRESS · ORIGINAL','run:'+k+':d:1')],[btn('DIFF · + ✓ EACH STEP','run:'+k+':k:1')],[btn('DIFF · FINAL ONLY','run:'+k+':f:1')],[btn('SEQUENTIAL · GREEN STEPS','run:'+k+':r:1')],[btn('SEQUENTIAL · FINAL GREEN','run:'+k+':v:1')],[btn('‹ FLOW MENU','flow:'+k)],...back]));
 }
 function liveTypeMenu(ctx,k){
  const f=FLOWS[k];if(!f)return;
  return reply(ctx,title(f)+'\n\n<b>LIVE TEXT / COLOR STYLES</b>\nSolid, Squares, Segmented and Green/White bars; Arc or Clockwise spinners. Compare left replacement, aligned right marks and a single outer border. Quote has no code-copy control. Python and link colors are client/theme dependent.',keyboard([...Object.entries(LIVE_TYPE_STYLES).map(([id,s])=>[btn(s.label,'typerun:'+k+':'+id,'primary')]),[btn('STATIC COLOR REFERENCE','typecolors')],[btn('‹ FLOW MENU','flow:'+k)],...back]));
 }
 async function runLiveType(ctx,k,key){
  const f=FLOWS[k],style=LIVE_TYPE_STYLES[key];if(!f||!style)return;
  return exclusive(ctx,async()=>{
   const frames=refinedFrames(f,{reveal:true});
   const nav=[[btn('REPLAY THIS STYLE','typerun:'+k+':'+key,'success')],[btn('TRY ANOTHER TEXT / COLOR','typelist:'+k,'primary')],[btn('‹ FLOW MENU','flow:'+k)],...back];
   const statusButton=frame=>[btn(frame.done===f.steps.length?'COMPLETED':'PROCESSING','ack',frame.done===f.steps.length?'success':'primary')];
   const markup=(frame,last)=>keyboard([...(style.kind==='button'?[statusButton(frame)]:[]),...(last?nav:[])]);
   const first=style.kind==='outerBorder'?await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,...thread(ctx),rich_message:renderOuterBorder(f,style,frames[0])}):await reply(ctx,renderLiveType(f,style,frames[0]),...(style.kind==='button'?[markup(frames[0],false)]:[]));
   if(!first?.message_id)throw Error('No message ID returned');
   for(let i=1;i<frames.length;i++){
    await sleep(frames[i-1].running===null?1800:1500);
    const last=i===frames.length-1;
    await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:first.message_id,...(style.kind==='outerBorder'?{rich_message:renderOuterBorder(f,style,frames[i])}:{text:renderLiveType(f,style,frames[i]),parse_mode:'HTML',link_preview_options:{is_disabled:true}}),...(style.kind==='button'||last?markup(frames[i],last):{})});
   }
  });
 }
 function typeColors(ctx){
  return reply(ctx,'<b>TEXT / COLOR COMPARISON</b>\n\n<b>1 · Normal / native bold</b>\n✓ Invitation verified\n✓ <b>Invitation verified</b>\n\n<b>2 · Mixed Unicode weight</b>\n✓ '+mixedText('Invitation verified')+'\n✓ '+boldUnicode('Invitation verified')+'\n\n<b>3 · Diff green with required plus</b>\n<pre><code class="language-diff">+ ✓ '+boldUnicode('Invitation successfully sent')+'\n  ✓ '+mixedText('Invitation verified')+'</code></pre>\n\n<b>4 · No-plus syntax experiment</b>\n<pre><code class="language-python"># ✓ Invitation successfully sent\n"✓ Invitation successfully sent"</code></pre>\nThe comment/string colors depend on the Telegram client and theme; quotes or # remain visible.\n\n<b>5 · No-plus reliable emoji color</b>\n🟩 <b>Invitation successfully sent</b>\n🟦 Processing\n✓ <b>Invitation</b> verified\n\n<i>There is no supported way to hide the diff plus or set arbitrary text color.</i>',keyboard([[btn('RUN LIVE TEXT / COLOR TESTS','typelist:y','primary')],...back]));
 }
 async function colors(ctx){
  return reply(ctx,'<b>TELEGRAM COLOR LAB</b>\n\n<b>1 · Native emoji</b>\n🟩 Completed   🟦 Running   🟥 Failed\n\n<b>2 · Diff syntax highlighting</b>\n<pre><code class="language-diff">+ Invitation verified\n! Checking result\n- Connection failed\n  Waiting for action</code></pre>\n\n<b>3 · Blue link (theme dependent)</b>\n<a href="https://example.com/">Blue text sample</a>\n\n<b>4 · Native button backgrounds</b>\nThese sample buttons only acknowledge a tap. Compare them on your Telegram theme.',keyboard([[btn('GREEN · SUCCESS','ack','success'),btn('BLUE · PRIMARY','ack','primary'),btn('RED · DANGER','ack','danger')],[btn('RUN LIVE TEXT / COLOR TESTS','typelist:y','primary')],...back]));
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
 bot.action(/^lg:(home|colors|typecolors|thinking|ack|buttonlab|buttonwait|spinners:[ycso]|spinrun:[ycso]:[a-f]|typelist:[ycso]|typerun:[ycso]:[a-s]|legacy:[ycso]|ref:[ycso]:[a-f]|flow:[ycso]|list:[ycso]:[sp]|run:[ycso]:[spdnkfrv]:\d{1,2})$/,async ctx=>{
  if(!admin(ctx)){try{await ctx.answerCbQuery('Admin only');}catch{}return;}
  const [action,k,type,idx]=ctx.match[1].split(':');if(action==='buttonwait')return buttonWait(ctx);try{await ctx.answerCbQuery(action==='ack'?'Color button works':'');}catch{}
  if(action==='typelist')return liveTypeMenu(ctx,k);if(action==='typerun')return runLiveType(ctx,k,type);if(action==='buttonlab')return buttonLab(ctx);if(action==='spinners')return spinnerMenu(ctx,k);if(action==='spinrun')return refined(ctx,k,type,true);if(action==='ref')return refined(ctx,k,type);if(action==='legacy')return legacy(ctx,k);if(action==='typecolors')return typeColors(ctx);if(action==='home')return home(ctx);if(action==='flow')return flowMenu(ctx,k);if(action==='list')return styles(ctx,k,type);if(action==='colors')return colors(ctx);if(action==='thinking')return thinking(ctx);if(action==='run')return run(ctx,k,type,Number(idx));
 });
}
module.exports={FLOWS,SPINNERS,BARS,REFINED,ARC,STEP_SPINNERS,SPINNER_VARIANTS,LIVE_TYPE_STYLES,ACTION_EMOJI,renderOuterBorder,renderLiveType,boldUnicode,mixedText,refinedFrames,renderRefined,renderProgress,renderLoading,registerLoadingGallery};
