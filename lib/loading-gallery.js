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
function successBlock(rows,language='python'){
 const body=rows.map((row,i)=>language==='diff'?(i===rows.length-1?'+ ':'  ')+row:i===rows.length-1?'"'+row+'"':row).map(esc).join('\n');
 return '<pre><code class="language-'+language+'">'+body+'</code></pre>';
}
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
function runningLabel(f,i){if(f.runningLabels?.[i])return f.runningLabels[i];return i===f.steps.length-1?({y:'Confirming invitation status',c:'Finalizing connection',s:'Preparing stock results',o:'Preparing search results'}[Object.keys(FLOWS).find(k=>FLOWS[k]===f)]||'Finalizing result'):f.steps[i];}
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
 j:{label:'BLUE LINK · RICH BORDER · SQUARES',kind:'link',barIndex:2,spinner:'clockwise'},
 k:{label:'NATIVE STATUS BUTTON',kind:'button',barIndex:2,spinner:'arc'},
 l:{label:'ACTION EMOJI · NO PLUS',kind:'actionEmoji',barIndex:0,spinner:'clockwise'},
 m:{label:'ACTION EMOJI · GREEN EACH STEP',kind:'actionDiff',finalOnly:false,barIndex:7,spinner:'arc'},
 n:{label:'ACTION EMOJI · FINAL GREEN',kind:'actionDiff',finalOnly:true,barIndex:1,spinner:'clockwise'},
 o:{label:'QUOTE · NO COPY BUTTON',kind:'quoteProgress',barIndex:2,spinner:'arc'},
 p:{label:'PYTHON · BOLD → COMMENT → STRING',kind:'pythonLifecycle',barIndex:0,spinner:'clockwise'},
 q:{label:'ACTION EMOJI → LEFT CHECK',kind:'leftLifecycle',barIndex:7,spinner:'arc'},
 r:{label:'RIGHT MARK · ALIGNED',kind:'rightAligned',barIndex:2,spinner:'clockwise'},
 s:{label:'OUTER BORDER · BLUE ACTIVE · COMPLETED',kind:'outerBorder',barIndex:0,spinner:'arc'},
 t:{label:'OUTER BORDER · LEFT SPINNER',kind:'outerCode',barIndex:2,spinner:'arc'},
 u:{label:'ACTION EMOJI → CHECK · CODE',kind:'codeLifecycle',barIndex:7,spinner:'clockwise'},
 v:{label:'PYTHON · FADED → BOLD → STRING',kind:'reversePython',barIndex:0,spinner:'arc'},
 w:{label:'BLUE ACTIVE · FINAL GREEN · ONE BLOCK',kind:'linkGreen',barIndex:1,spinner:'clockwise'},
 x:{label:'CODE · FINAL STRING (NO PLUS)',kind:'stringFinal',barIndex:2,spinner:'arc'},
 y:{label:'UNICODE BORDER · ACTION COPY',kind:'unicodeBox',barIndex:2,spinner:'arc'},
 z:{label:'RICH QUOTE · ACTION COPY',kind:'quoteCode',barIndex:1,spinner:'clockwise'},
 aa:{label:'NATIVE BORDER · ITALIC ACTIONS',kind:'actionCell',barIndex:0,spinner:'arc'},
 ab:{label:'UNIFIED · ACTION COPY + FINAL GREEN',kind:'unifiedDiff',barIndex:2,spinner:'clockwise'},
 ac:{label:'RIGHT ALIGNED · NO EMOJI · FINAL DIFF',kind:'rightDiff',barIndex:0,spinner:'arc'},
 ad:{label:'RIGHT ALIGNED · ACTION ICON · FINAL DIFF',kind:'rightDiff',icons:true,barIndex:7,spinner:'clockwise'},
 ae:{label:'ONE DIFF · ACTIVE COLOR EXPERIMENT',kind:'diffActive',barIndex:1,spinner:'arc'}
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
// Fixed-width approximation for the emoji and box drawing glyphs in this demo.
function displayWidth(value){
 return Array.from(value).reduce((n,ch)=>n+(/[\uFE0F\uFE0E\u200D]/u.test(ch)?0:/\p{Extended_Pictographic}/u.test(ch)&&!/[✓◜◝◞◟⟳↻]/u.test(ch)?2:1),0);
}
function wrapAction(text,width){
 const lines=[];let line='';
 for(const word of text.split(' ')){
  if(line&&displayWidth(line+' '+word)>width){lines.push(line);line='  '+word;}
  else line+=(line?' ':'')+word;
 }
 if(line)lines.push(line);return lines;
}
function actionCopyRows(f,style,frame){
 const count=Math.max(frame.done,frame.running===null?0:frame.running+1);
 const chars=STEP_SPINNERS[style.spinner],spin=chars[frame.arc%chars.length];
 return f.steps.slice(0,count).map((label,i)=>i<frame.done?'✓ '+label:style.kind==='outerCode'?spin+' '+runningLabel(f,i):actionIcon(f,i)+' '+runningLabel(f,i)+' '+spin);
}
function unicodeBox(rows){
 const width=28;
 const wrapped=rows.flatMap(row=>wrapAction(row,width));
 return ['┌'+'─'.repeat(width+2)+'┐','│'+' '.repeat(width+2)+'│',
  ...wrapped.map(row=>'│ '+row+' '.repeat(Math.max(0,width-displayWidth(row)))+' │'),
  '│'+' '.repeat(width+2)+'│','└'+'─'.repeat(width+2)+'┘'].join('\n');
}
function actionOnlyHeader(f,style,frame){
 return title(f)+'\n\n<b>'+frame.done*20+'%</b>  <code>'+bar(BARS[style.barIndex],frame.done)+'</code>\n<b>'+(frame.done===f.steps.length?'Completed':frame.running===null?'Step completed':'Processing')+'</b>';
}
function finalStyleRows(f,style){
 const right=['rightAligned','actionEmoji','quoteProgress'].includes(style.kind);
 const withIcons=['rightAligned','actionEmoji','quoteProgress'].includes(style.kind);
 const width=Math.max(...f.steps.map(x=>x.length),...f.steps.map((_,i)=>runningLabel(f,i).length));
 return f.steps.map((label,i)=>{
  const icon=withIcons?actionIcon(f,i):'';
  const prefix=icon?icon+' '.repeat(Math.max(1,3-displayWidth(icon))):'';
  const text=style.kind==='unicode'?boldUnicode(label):style.kind==='mixed'?mixedText(label):label;
  if(right)return prefix+(style.kind==='rightAligned'?text.padEnd(width+2):text+' ')+'✓';
  return '✓ '+text;
 });
}
function finalNativeStyle(f,style,frame){
 const header=actionOnlyHeader(f,style,frame);
 return header+'\n\n'+successBlock(finalStyleRows(f,style),'diff')+'\n\n<i>'+esc(style.label)+' · '+frame.done+'/'+f.steps.length+' steps · Simulated only'+(['comment','link'].includes(style.kind)?' · Experimental theme-dependent color; not a guaranteed green or blue.':'')+'</i>';
}
function renderActionOnlyRich(f,style,frame){
 const header='<p>'+actionOnlyHeader(f,style,frame).replace(/\n/g,'<br>')+'</p>';
 const rows=actionCopyRows(f,style,frame);
 const complete=frame.done===f.steps.length;
 const codeRows=rows.map((row,i)=>complete&&i===f.steps.length-1?'+ ✓ '+boldUnicode(f.steps[i]):'  '+row);
 const actions=style.kind==='quoteCode'?'<blockquote><pre><code class="language-diff">'+esc(codeRows.join('\n'))+'</code></pre></blockquote>':
  '<table bordered><tr><td>'+rows.map((row,i)=>complete&&i===f.steps.length-1?'📩 <i>'+esc(f.steps[i])+'</i>':'<i>'+esc(row)+'</i>').join('<br>')+'</td></tr></table>';
 return {html:header+actions+'<footer>'+frame.done+'/'+f.steps.length+' steps · Simulated only</footer>'};
}
function renderOuterBorder(f,style,frame,{statusInCell=true}={}){
 if(style.kind==='link'){
  const done=frame.done,complete=done===f.steps.length,n=f.steps.length;
  const symbols=STEP_SPINNERS[style.spinner],spinner=symbols[frame.arc%symbols.length];
  const count=Math.max(done,frame.running===null?0:frame.running+1);
  const timing=frame.timing||{total:0,steps:[]};
  const seconds=(ms,total=false)=>{
   const value=Math.max(0,Number(ms)||0)/1000;
   const whole=Math.floor(value),m=Math.floor(whole/60),h=Math.floor(m/60),d=Math.floor(h/24);
   const duration=value<60?Math.min(59.9,value).toFixed(1)+'s':m<60?m+'m'+(whole%60?' '+whole%60+'s':''):h<24?h+'h'+(m%60?' '+m%60+'m':''):d+'d'+(h%24?' '+h%24+'h':'');
   return {type:'superscript',text:(total?'◷ ':'')+duration};
  };
  const statusIndicator=ARC[frame.running===null?done%ARC.length:frame.arc%ARC.length];
  const header=[{type:'bold',text:f.name},'\n'+f.task+(f.liveTest?'':' · UI LAB')+'\n\n',{type:'bold',text:Math.round(done*100/n)+'%'},'  ',{type:'code',text:BARS[style.barIndex][1].repeat(Math.round(done*10/n))+BARS[style.barIndex][2].repeat(10-Math.round(done*10/n))},'\n\n'];
  const status=complete?(statusInCell?{type:'button',button:{text:'✓ COMPLETED',style:'success',callback_data:f.liveTest?'ytf:completed':'lg:completed'}}:{type:'bold',text:'✓ Completed'}):{type:'superscript',text:statusIndicator+' Running step '+Math.min(n,frame.running===null?done+1:frame.running+1)+'/'+n};
  // Approximate Android proportional glyph advances (Roboto regular/medium).
  // Preserve the two-row frame: real column alignment would reintroduce grid.
  const alphabet='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const regular=[54,56,52,56,53,35,56,55,24,24,51,24,88,55,57,56,57,34,52,33,55,48,75,50,47,50,65,62,65,66,57,55,68,71,27,55,63,54,87,71,69,63,69,62,59,60,65,64,89,63,60,60,56,56,56,56,56,56,56,56,56,56];
  const medium=[54,56,52,56,54,35,57,56,26,25,52,26,87,56,57,56,57,35,52,33,56,50,74,50,49,50,67,63,65,65,57,55,68,71,28,56,63,54,88,71,69,64,69,62,60,61,65,65,88,63,61,60,57,57,57,57,57,57,57,57,57,57];
  const special={' ':0.248,'.':0.263,'/':0.412,'✓':0.83,'↻':0.8,'⟳':0.8,'📩':1.32,'◷':0.74,'◜':0.62,'◝':0.62,'◞':0.62,'◟':0.62};
  const width=(value,bold=false)=>Array.from(value).reduce((sum,ch)=>{const k=alphabet.indexOf(ch);return sum+(k>=0?(bold?medium:regular)[k]/100:(special[ch]??0.55));},0);
  const actionPrefix=label=>label.split(' ').slice(0,2).join(' ');
  const completedWidth=label=>{const first=actionPrefix(label);return width('✓ ')+width(first,true)+width(label.slice(first.length));};
  const timerWidth=value=>width(value)*0.72;
  const target=Math.max(f.orderTimestamp?20.3:17.8,...f.steps.map(completedWidth).map(w=>w+3),...f.steps.map((_,k)=>width(spinner+' '+runningLabel(f,k))+3),width('📩 ')+width(f.steps[n-1],true)+3);
  const pad=(left,right,rightWidth=timerWidth(right))=>{let remain=Math.max(0.51,target-left-rightWidth);
   const en=Math.floor(remain/0.51);remain-=en*0.51;
   const thin=Math.floor(remain/0.204);remain-=thin*0.204;
   return ' '.repeat(en)+' '.repeat(thin)+' '.repeat(Math.round(remain/0.102));
  };
  if(f.orderRef){
   const ref=String(f.orderRef);
   // Telegram native copy buttons do not expose a font-size option. Limit
   // long visible references, retaining the full canonical copy_text.
   const shortRef=f.orderTimestamp&&f.orderCopy&&Array.from(ref).length>10?Array.from(ref).slice(0,5).join('')+'…'+Array.from(ref).slice(-4).join(''):ref;
   const label=f.orderTimestamp?shortRef:ref+' ⧉';
   const refPart=f.orderCopy?{type:'button',button:{text:label,style:'primary',copy_text:{text:f.orderCopy}}}:{type:'code',text:ref};
   // Copy pills already render a native copy icon. Account for its width and padding.
   const buttonWidth=f.orderCopy?width(label)+(f.orderTimestamp?2.4:0.3):Array.from(ref).length*0.60;
   header.splice(1,1,'\n'+f.task,pad(width(f.task),ref,buttonWidth),refPart,'\n\n');
   if(f.orderTimestamp)header.splice(1,0,pad(width(f.name,true),f.orderTimestamp),{type:'superscript',text:f.orderTimestamp});
  }
  const total=seconds(timing.total,true);
  const statusWidth=complete&&statusInCell?8.1:width(status.text||'✓ Completed',complete)*(complete?1:0.72);
  // Keep status non-italic, with a normal-size leading symbol and a small label.
  if(!complete&&f.liveTest){
   const dots=STEP_SPINNERS.braille[frame.arc%STEP_SPINNERS.braille.length];
   status.text=dots+' Running step '+Math.min(n,frame.running===null?done+1:frame.running+1)+'/'+n;
   header.push(status,pad(width(status.text)*0.72,total.text),total);
  }else if(!complete){status.text=status.text.slice(statusIndicator.length+1);header.push(statusIndicator+' ',status,pad(statusWidth+0.2,total.text),total);}
  else header.push(status,pad(statusWidth,total.text),total);
  const actions=[];
  for(let k=0;k<count;k++){
   // No empty line between actions: retain normal non-compact cell padding.
   if(k)actions.push('\n');
   const label=k===frame.running?runningLabel(f,k):f.steps[k];
   let left;
   if(k===frame.running){actions.push(spinner+' ',{type:'url',url:'https://example.com/',text:label});left=width(spinner+' '+label);}
   else if(complete&&k===n-1){actions.push('📩 ',{type:'bold',text:label});left=width('📩 ')+width(label,true);}
   else {
    const first=actionPrefix(label);
    actions.push('✓ ',{type:'bold',text:first},label.slice(first.length));left=completedWidth(label);
   }
   const timer=seconds(timing.steps[k]);
   actions.push(pad(left,timer.text),timer);
  }
  return {blocks:[{type:'table',is_bordered:true,cells:[[{text:header}],[{text:actions}]]},{type:'footer',text:done+'/'+n+' steps'+(f.liveTest?'':' · Simulated only')}]};
 }
 if(['quoteCode','actionCell'].includes(style.kind))return renderActionOnlyRich(f,style,frame);
 const done=frame.done,n=f.steps.length,complete=done===n;
 const symbols=STEP_SPINNERS[style.spinner],spinner=symbols[frame.arc%symbols.length];
 const count=Math.max(done,frame.running===null?0:frame.running+1);
 const rows=f.steps.slice(0,count).map((label,i)=>i<done
  ? (complete&&i===n-1?'✓ <b>'+esc(label)+'</b>':'✓ <i>'+esc(label)+'</i>')
  : actionIcon(f,i)+' <a href="https://example.com/"><b>'+esc(runningLabel(f,i))+'</b></a> '+spinner);
 if(style.kind==='outerCode'){
  const log=actionCopyRows(f,style,frame).join('\n');
  const content='<b>'+esc(f.name)+'</b><br>'+esc(f.task)+'<br><br><code>'+esc(done*20+'%  '+bar(BARS[style.barIndex],done)+'\n\n'+log) .replace(/\n/g,'<br>')+'</code>';
  return {html:'<table bordered><tr><td>'+content+'</td></tr></table>'+'<footer>'+done+'/'+n+' steps · Simulated only · Code text inside border</footer>'};
 }
 const status=complete&&statusInCell?'<br><br><tg-button type="callback_data" style="success" data="lg:completed">✓ COMPLETED</tg-button>':'';
 const body='<b>'+esc(f.name)+'</b><br>'+esc(f.task)+'<br><br><b>'+done*20+'%</b> '+bar(BARS[style.barIndex],done)+'<br><br>'+rows.join('<br>')+status;
 return {html:'<table bordered><tr><td>'+body+'</td></tr></table><footer>'+done+'/'+n+' steps · Simulated only</footer>'};
}
function renderLiveType(f,style,frame){
 const n=f.steps.length,done=frame.done,complete=done===n,running=frame.running;
 const count=Math.max(done,running===null?0:running+1),symbols=STEP_SPINNERS[style.spinner]||STEP_SPINNERS.braille;
 const spinner=symbols[frame.arc%symbols.length],progressBar=BARS[style.barIndex]||BARS[1];
 if(complete&&style.kind==='rightAligned')return finalNativeStyle(f,style,frame);
 if(style.kind==='unifiedDiff'){
  const rows=f.steps.map((label,i)=>{
   if(complete&&i===n-1)return '+ ✓ '+boldUnicode(label);
   if(i<done)return '  ✓ '+label;
   if(i===running)return '  '+actionIcon(f,i)+' '+runningLabel(f,i)+' '+spinner;
   // Keep the five-row container stable without revealing future action labels.
   return '  ○ '+ '·'.repeat(Math.max(8,Math.min(24,label.length)));
  });
  return actionOnlyHeader(f,style,frame)+'\n\n<pre><code class="language-diff">'+rows.map(esc).join('\n')+'</code></pre>\n\n<i>'+esc(style.label)+' · '+done+'/'+n+' steps · Simulated only</i>';
 }
 if(['unicodeBox','quoteCode','actionCell'].includes(style.kind)){
  const rows=actionCopyRows(f,style,frame);
  if(complete&&style.kind==='quoteCode')return actionOnlyHeader(f,style,frame)+'\n\n'+successBlock(rows,'diff')+'\n\n<i>'+esc(style.label)+' · '+done+'/'+n+' steps · Simulated only</i>';
  const body=style.kind==='unicodeBox'?unicodeBox(rows):rows.join('\n');
  return actionOnlyHeader(f,style,frame)+'\n\n<pre>'+esc(body)+'</pre>\n\n<i>'+esc(style.label)+' · '+done+'/'+n+' steps · Simulated only</i>';
 }
 if(style.kind==='stringFinal'){
  const rows=f.steps.slice(0,count).map((label,i)=>{
   if(complete&&i===n-1)return '"✓ '+boldUnicode(label)+'"';
   if(i<done)return '✓ '+label;
   return actionIcon(f,i)+' '+boldUnicode(runningLabel(f,i))+' '+spinner;
  });
  return actionOnlyHeader(f,style,frame)+'\n\n<pre><code class="language-python">'+rows.map(esc).join('\n')+'</code></pre>\n\n<i>'+esc(style.label)+' · '+done+'/'+n+' steps · Simulated only</i>';
 }
 if(style.kind==='linkGreen'){
  // Native links and syntax-colored code cannot share one pre entity.
  // Replace the WHOLE action container on final success, never append a second block.
  const rows=f.steps.map((label,i)=>{
   if(i<done)return '✓ '+esc(label);
   if(i===running)return spinner+' <a href="https://example.com/">'+esc(runningLabel(f,i))+'</a>';
   return '○ '+esc(label);
  });
  const content=complete?'<pre><code class="language-diff">'+f.steps.map((label,i)=>esc((i===n-1?'+ ✓ ':'  ✓ ')+label)).join('\n')+'</code></pre>':'<blockquote>'+rows.join('\n')+'</blockquote>';
  return actionOnlyHeader(f,style,frame)+'\n\n'+content+'\n\n<i>'+esc(style.label)+' · '+done+'/'+n+' steps · Simulated only</i>';
 }
 if(style.kind==='rightDiff'||style.kind==='diffActive'){
  const right=style.kind==='rightDiff';
  const width=Math.max(...f.steps.map(x=>x.length),...f.steps.map((_,i)=>runningLabel(f,i).length));
  const rows=f.steps.map((label,i)=>{
   const finished=i<done,final=complete&&i===n-1,active=i===running;
   const txt=active?runningLabel(f,i):label;
   if(!right){
    if(final)return '+ ✓ '+txt;
    if(active)return '@@ '+spinner+' '+txt+' @@';
    return '  '+(finished?'✓ ':'○ ')+txt;
   }
   const icon=style.icons?actionIcon(f,i):'';
   const iconPrefix=icon?icon+' '.repeat(Math.max(1,3-displayWidth(icon))):'';
   const status=finished?'✓':active?spinner:'○';
   return (final?'+ ':'  ')+iconPrefix+txt.padEnd(width+2)+status;
  });
  return actionOnlyHeader(f,style,frame)+'\n\n<pre><code class="language-diff">'+rows.map(esc).join('\n')+'</code></pre>\n\n<i>'+esc(style.label)+' · '+done+'/'+n+' steps · Simulated only'+(right?'':' · Active syntax color is client dependent')+'</i>';
 }
 if(['codeLifecycle','reversePython','outerCode'].includes(style.kind)){
  const limit=style.kind==='reversePython'?n:count;
  const rows=f.steps.slice(0,limit).map((label,i)=>{
   const active=i===running,finished=i<done,icon=actionIcon(f,i),txt=active?runningLabel(f,i):label;
   if(style.kind==='outerCode')return finished?'✓ '+txt:spinner+' '+txt;
   if(style.kind==='reversePython'){
    if(complete&&i===n-1)return '"✓ '+boldUnicode(label)+'"';
    return finished?'✓ '+boldUnicode(txt):active?icon+' '+boldUnicode(txt)+' '+spinner:'# '+txt;
   }
   if(complete&&i===n-1)return '+ ✓ '+boldUnicode(label);
   return '  '+(finished?'✓ '+txt:icon+' '+boldUnicode(txt)+' '+spinner);
  });
  return actionOnlyHeader(f,style,frame)+'\n\n<pre><code class="language-'+(style.kind==='reversePython'?'python':'diff')+'">'+rows.map(esc).join('\n')+'</code></pre>\n\n<i>'+esc(style.label)+' · '+done+'/'+n+' steps · Simulated only</i>';
 }
 const lines=f.steps.slice(0,count).map((s,i)=>{
  const finished=i<done,final=finished&&i===n-1&&complete;
  const label=finished?s:runningLabel(f,i);
  const prefix=finished?'✓ ':spinner+' ';
  if(style.kind==='leftLifecycle'||style.kind==='outerBorder'){
   if(style.kind==='outerBorder'&&!finished)return actionIcon(f,i)+' <a href="https://example.com/"><b>'+esc(label)+'</b></a> '+spinner;
   if(final)return '✓ <b>'+esc(label)+'</b>';
   if(finished)return '✓ <i>'+esc(label)+'</i>';
   return actionIcon(f,i)+' <b>'+esc(label)+'</b> '+spinner;
  }
  if(style.kind==='rightAligned'){
   // ASCII labels and fixed-width padding keep the status column stable.
   const width=Math.max(...f.steps.map(x=>x.length),...f.steps.map((_,j)=>runningLabel(f,j).length));
   const icon=actionIcon(f,i);
   return esc(icon+' '.repeat(Math.max(1,3-displayWidth(icon)))+label.padEnd(width+2)+(finished?'✓':spinner));
  }
  if(style.kind==='diff')return (finished&&(!style.finalOnly||final)?'+ ':'  ')+prefix+esc(mixedText(label,final));
  if(style.kind==='comment'||style.kind==='string'){
   const line=prefix+esc(mixedText(label,final));
   return final?'"'+line+'"':line;
  }
  if(style.kind==='quoteProgress'||style.kind==='pythonLifecycle'){
   const key=Object.keys(FLOWS).find(k=>FLOWS[k]===f);
   const icon=ACTION_EMOJI[key]?.[i]||'•';
   if(style.kind==='quoteProgress'){
    if(final)return icon+' <b>'+esc(label)+'</b> ✓';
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
   return icon+' '+text+' '+(finished?'✓':spinner);
  }
  if(style.kind==='normal')return prefix+esc(label);
  if(style.kind==='bold')return prefix+'<b>'+esc(label)+'</b>';
  if(style.kind==='mixed'||style.kind==='emoji'||style.kind==='button'||style.kind==='link'){
   const [first,...rest]=label.split(' ');
   const text='<b>'+esc(first)+'</b>'+(rest.length?' '+esc(rest.join(' ')):'');
   if(style.kind==='emoji')return (final?'🟩 ':finished?'✓ ':'🟦 '+spinner+' ')+text;
   if(style.kind==='link'&&!finished)return spinner+' <a href="https://example.com/">'+esc(label)+'</a>';
   if(style.kind==='link'&&final)return '📩 <b>'+esc(label)+'</b>';
   return prefix+text;
  }
  return prefix+esc(boldUnicode(label));
 });
 let content=lines.join('\n');
 if(style.kind==='diff'||style.kind==='actionDiff')content='<pre><code class="language-diff">'+content+'</code></pre>';
 if(style.kind==='comment'||style.kind==='string'||style.kind==='pythonLifecycle')content='<pre><code class="language-python">'+content+'</code></pre>';
 if(style.kind==='quoteProgress'||style.kind==='leftLifecycle'||style.kind==='outerBorder')content='<blockquote>'+content+'</blockquote>';
 if(style.kind==='rightAligned'){
  content='<pre>'+content+'</pre>';
 }
 const status=complete?'Completed':running===null?'Step completed':'Processing';
 const note=['comment','string','link','pythonLifecycle'].includes(style.kind)?'\n<i>Experimental theme-dependent color; not a guaranteed green or blue.</i>':'';
 return title(f)+'\n\n<b>'+done*20+'%</b>  <code>'+bar(progressBar,done)+'</code>\n<b>'+status+'</b>\n\n'+content+'\n\n<i>'+esc(style.label)+' · '+done+'/'+n+' steps · Simulated only</i>'+note;
}
function renderLoading(f,s,frame,done=false){
 return title(f)+'\n\n'+(done?'<b>Completed</b>\n\n✓ '+esc(f.steps.at(-1)): '<code>'+esc(s[1][frame%s[1].length])+'</code> <b>'+esc(f.steps[Math.min(4,Math.floor(frame/2))])+'…</b>')+'\n\n<i>Sample loading · '+esc(s[0])+'</i>';
}
// Timings are sampled at the existing frame cadence, not a second edit loop.
function stepTimer(clock=()=>Number(process.hrtime.bigint()/1000000n)){
 const start=clock(),began=[],ended=[];
 return frame=>{
  const now=clock();
  if(frame.running!==null&&began[frame.running]===undefined)began[frame.running]=now;
  for(let i=0;i<frame.done;i++)if(ended[i]===undefined)ended[i]=now;
  const steps=began.map((at,i)=>Math.max(0,(ended[i]??now)-at));
  return {...frame,timing:{total:Math.max(0,now-start),steps}};
 };
}
function registerLoadingGallery(bot,{isAdmin,sleep=delay,baseUrl=()=>process.env.WEB_APP_URL,data={},saveData=async()=>{},detached=false,cleanup=detached,clock}){
 const locks=new Set(),active=new Map(),admin=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
 // Track only this lab's own messages, per admin chat and topic.
 const screens=new Map();
 const screenKey=ctx=>String(ctx.chat.id)+':'+(thread(ctx).message_thread_id||0);
 const storedScreens=()=>data.loadingLabScreens||={};
 const rememberedIds=key=>new Set([...(screens.get(key)||[]),...(Array.isArray(storedScreens()[key])?storedScreens()[key]:[])]);
 const remember=(ctx,msg)=>{if(cleanup&&Number.isInteger(msg?.message_id)){const key=screenKey(ctx),ids=rememberedIds(key);ids.add(msg.message_id);screens.set(key,ids);storedScreens()[key]=[...ids].slice(-30);}return msg;};
 const clearScreen=async(ctx,source=false)=>{
  if(!cleanup)return;
  const key=screenKey(ctx),ids=rememberedIds(key);
  const msg=ctx.callbackQuery?.message;
  if(source&&Number.isInteger(msg?.message_id)&&msg.reply_markup?.inline_keyboard?.some(row=>row.some(b=>String(b.callback_data||'').startsWith('lg:'))))ids.add(msg.message_id);
  screens.set(key,new Set());delete storedScreens()[key];
  await Promise.all([...ids].map(async id=>{try{await ctx.telegram.callApi('deleteMessage',{chat_id:ctx.chat.id,message_id:id});}catch{/* Telegram may reject old or already deleted messages. */}}));
 };
 const persistScreen=async(ctx,msg)=>{remember(ctx,msg);if(cleanup&&detached)try{await saveData({strict:true});}catch(e){console.error('Loading Lab screen tracking:',widgetError(e));}return msg;};
 const reply=async(ctx,text,extra={})=>persistScreen(ctx,await ctx.reply(text,{...thread(ctx),parse_mode:'HTML',link_preview_options:{is_disabled:true},...extra}));
 const keyboard=rows=>({reply_markup:{inline_keyboard:rows}});
 const btn=(text,data,style)=>({text,callback_data:'lg:'+data,...(style?{style}:{})});
 const back=[[btn('‹ ALL FLOWS','home','primary')]];
 const savedFor=ctx=>((data.loadingLabSelections||={})[String(ctx.from.id)]||=[]);
 const picked=(ctx,id)=>savedFor(ctx).includes(id);
 const rankedFor=ctx=>((data.loadingLabPriority||={})[String(ctx.from.id)]||=[]);
 const rankOf=(ctx,id)=>rankedFor(ctx).indexOf(id)+1;
 const priorityRow=ctx=>[btn('★★ MY PRIORITY STYLES ('+rankedFor(ctx).length+'/5)','priority','success')];
 const rankBtn=(ctx,id)=>btn(rankOf(ctx,id)?'★★ #'+rankOf(ctx,id)+' · REMOVE PRIORITY':'☆ ADD TO PRIORITY','rank:'+id,rankOf(ctx,id)?'success':'primary');
 const priorityOrder=(ctx,ids)=>ids.slice().sort((a,b)=>(rankOf(ctx,a)||99)-(rankOf(ctx,b)||99));
 const testedFor=ctx=>((data.loadingLabTested||={})[String(ctx.from.id)]||=[]);
 const cancelledFor=ctx=>((data.loadingLabCancelled||={})[String(ctx.from.id)]||=[]);
 const tested=(ctx,id)=>testedFor(ctx).includes(id);
 const cancelled=(ctx,id)=>cancelledFor(ctx).includes(id);
 const revised=new Set(['a','b','c','d','g','i','j','k','l','o','q','r','s','t','u','v','w','x','y','z','aa','ab','ac','ad','ae']);
 const leftSpinnerRevision=id=>/^typerun:[ycso]:t$/.test(id);
 const needsReview=id=>{const [kind,,key]=id.split(':');return kind==='typerun'?revised.has(key):kind==='run'&&['s','p','n'].includes(key);};
 async function prepareReview(ctx){
  const user=String(ctx.from.id),versions=data.loadingLabReviewVersions||={};
  if(versions[user]===11)return;
  const changedNative=new Set(['a','b','c','d','g','i','j','k','l','o','q','s','t','y','aa']);
  const nativeRevision=id=>{const [kind,,key]=id.split(':');return kind==='typerun'?changedNative.has(key):kind==='run'&&['s','p','n'].includes(key);};
  const linkRevision=id=>/^typerun:[ycso]:(?:j|aa)$/.test(id);
  const shouldReset=versions[user]>=6?id=>/^typerun:[ycso]:j$/.test(id):versions[user]>=3?linkRevision:versions[user]===2?id=>nativeRevision(id)||linkRevision(id):versions[user]===1?id=>leftSpinnerRevision(id)||nativeRevision(id)||linkRevision(id):id=>needsReview(id)||nativeRevision(id)||linkRevision(id);
  const previousVersion=versions[user];
  const checked=testedFor(ctx),stopped=cancelledFor(ctx);
  const beforeChecked=checked.slice(),beforeStopped=stopped.slice();
  const removed=checked.filter(shouldReset);
  checked.splice(0,checked.length,...checked.filter(id=>!shouldReset(id)));
  // A rejected/cancelled style remains rejected until the admin explicitly tests it again.
  versions[user]=11;
  if(removed.length){try{await saveData({strict:true});}catch(e){checked.splice(0,checked.length,...beforeChecked);stopped.splice(0,stopped.length,...beforeStopped);if(previousVersion===undefined)delete versions[user];else versions[user]=previousVersion;console.error('Loading Lab review reset failed',widgetError(e));}}
 }
 const stylePrefix=(ctx,id)=>(rankOf(ctx,id)?'★★'+rankOf(ctx,id)+' ':picked(ctx,id)?'★ ':'')+(cancelled(ctx,id)?'✕ ':tested(ctx,id)?'✓ ':'○ ');
 const styleButton=(ctx,label,id)=>btn(stylePrefix(ctx,id)+label,id,cancelled(ctx,id)?'danger':picked(ctx,id)?'success':tested(ctx,id)?undefined:'primary');
 async function markOutcome(ctx,id,isCancelled){
  const checked=testedFor(ctx),stopped=cancelledFor(ctx),beforeChecked=checked.slice(),beforeStopped=stopped.slice();
  const target=isCancelled?stopped:checked,other=isCancelled?checked:stopped;
  if(target.includes(id)&&!other.includes(id))return;
  const i=other.indexOf(id);if(i>=0)other.splice(i,1);
  if(!target.includes(id))target.push(id);
  try{await saveData({strict:true});}catch(e){checked.splice(0,checked.length,...beforeChecked);stopped.splice(0,stopped.length,...beforeStopped);console.error('Loading Lab: could not save review status',widgetError(e));}
 }
 const markTested=(ctx,id)=>markOutcome(ctx,id,false);
 const markCancelled=(ctx,id)=>markOutcome(ctx,id,true);
 const markBtn=(ctx,id)=>btn(picked(ctx,id)?'★ SELECTED · REMOVE':'☆ SELECT STYLE','pick:'+id,picked(ctx,id)?'success':'primary');
 const selectedRow=ctx=>[btn('★ MY SELECTED STYLES ('+savedFor(ctx).length+')','selected','success')];
 const demoLabel=id=>{const [a,k,key,i]=id.split(':');return (FLOWS[k]?.name||'')+' · '+(a==='typerun'?LIVE_TYPE_STYLES[key]?.label:a==='ref'?REFINED[key]?.label:a==='spinrun'?SPINNER_VARIANTS[key]?.label:a==='run'?(key==='s'?SPINNERS[i]?.[0]:BARS[i]?.[0])+' · '+key:id);};
 const selected=ctx=>{
  const ids=priorityOrder(ctx,savedFor(ctx));
  return reply(ctx,'<b>MY SELECTED LOADING STYLES</b>\n\n'+(ids.map((id,i)=>(i+1)+'. '+esc(stylePrefix(ctx,id)+demoLabel(id))+' · <code>'+esc(id)+'</code>').join('\n')||'No style selected yet.')+'\n\n★ Selected · ★★ Priority. Priority styles appear first. Selections are candidates, not production design changes.',keyboard([priorityRow(ctx),...ids.map(id=>[styleButton(ctx,demoLabel(id),id),btn(rankOf(ctx,id)?'★★'+rankOf(ctx,id):'☆','ranklist:'+id,rankOf(ctx,id)?'success':undefined),btn('✕','pick:'+id,'danger')]),...back]));
 };
 const priorityMenu=ctx=>{
  const ids=rankedFor(ctx);
  return reply(ctx,'<b>MY PRIORITY LOADING STYLES</b>\n\n'+(ids.map((id,i)=>'★★ #'+(i+1)+' · '+esc(demoLabel(id))).join('\n')||'No priority style yet.')+'\n\nChoose up to 5. Move ↑ or ↓ to change order; ✕ removes priority only. Saved for later design review. No live order rotation is enabled.',keyboard([...ids.flatMap((id,i)=>[[styleButton(ctx,demoLabel(id),id)],[...(i>0?[btn('↑','rankup:'+id)]:[]),...(i<ids.length-1?[btn('↓','rankdown:'+id)]:[]),btn('✕ REMOVE PRIORITY','unrank:'+id,'danger')]]),selectedRow(ctx),...back]));
 };
 const token=ctx=>active.get(String(ctx.from.id));
 const pause=async(ctx,ms)=>{const run=token(ctx);if(!run)return false;await Promise.race([sleep(ms),run.stop]);return !run.cancelled;};
 const cancelRow=run=>[btn('✕ CANCEL DEMO','cancel:'+run.id,'danger')];
 const stopRun=ctx=>{const run=token(ctx);if(run&&run.id===ctx.match[1].split(':')[1]){run.cancelled=true;run.resolve();return true;}return false;};
 const runKeyboard=(ctx,id,nav,last=false)=>keyboard([...(last?[[markBtn(ctx,id)],[rankBtn(ctx,id)],selectedRow(ctx),priorityRow(ctx),...nav]:[cancelRow(token(ctx)),[markBtn(ctx,id)]])]);
 const pairs=xs=>Array.from({length:Math.ceil(xs.length/2)},(_,i)=>xs.slice(i*2,i*2+2));
 const home=ctx=>reply(ctx,'<b>EH GAMESHOP · LOADING LAB</b>\nChoose a sample action. All demos use fictional actions; no real orders, logins or invitations.',keyboard([...pairs(Object.entries(FLOWS).map(([k,f])=>btn(f.icon+' '+f.name,'flow:'+k,'primary'))),[btn('COLOR / DIFF TEST','colors')],[btn('NATIVE THINKING TEST','thinking')],[btn('NATIVE BUTTON LOADING','buttonlab')]]));
 function flowKeyboard(ctx,k){return keyboard([[btn('LOADING · 10 STYLES','list:'+k+':s','primary')],[btn('PROGRESS · 11 STYLES','list:'+k+':p','primary')],...Object.entries(REFINED).map(([id,s])=>[styleButton(ctx,s.label,'ref:'+k+':'+id)]),[btn('STEP SPINNER COMPARISON','spinners:'+k,'primary')],[btn('LEGACY DIFF STYLES','legacy:'+k)],[btn('TEXT / COLOR COMPARISON','typelist:'+k,'primary')],[btn('NATIVE DRAFT','run:'+k+':n:1')],...back]);}
 async function flowMenu(ctx,k){
  const f=FLOWS[k];if(!f)return;
  // Use a real existing brand image once as a separate media header, not on every animated frame.
  if(f.logo){try{
   const source=fs.readFileSync(path.join(__dirname,'../Public/brand-logos.js'),'utf8');
   const encoded=source.match(new RegExp('"'+f.logo+'":"data:image/svg\\+xml,([^"]+)"'))?.[1];
   if(!encoded)throw Error('Bundled brand artwork missing');
   const png=await sharp(Buffer.from(decodeURIComponent(encoded))).resize(120,120,{fit:'contain',background:'#ffffff'}).png().toBuffer();
   return remember(ctx,await ctx.telegram.sendPhoto(ctx.chat.id,{source:png,filename:f.logo+'.png'},{...thread(ctx),caption:title(f)+'\n\nChoose a loading or progress skin.',parse_mode:'HTML',...flowKeyboard(ctx,k)}));
  }catch(e){console.error('Loading Lab logo:',widgetError(e));}}
  return reply(ctx,title(f)+'\n\nChoose a loading or progress skin.',flowKeyboard(ctx,k));
 }
 function styles(ctx,k,type){
  const f=FLOWS[k],list=type==='s'?SPINNERS:type==='p'?BARS:null;if(!f||!list)return;
  const buttons=list.map((s,i)=>styleButton(ctx,s[0]+' '+(type==='s'?s[1][0]:s[1].repeat(2)+s[2].repeat(2)),'run:'+k+':'+type+':'+i));
  return reply(ctx,title(f)+'\n\n'+(type==='s'?'LOADING SKINS · Watch the symbol change.':'PROGRESS SKINS · Watch each completed step.')+'\nSelect one style to run.',keyboard([...pairs(buttons),[btn('‹ FLOW MENU','flow:'+k,'primary')],...back]));
 }
 async function exclusive(ctx,fn){
  const id=String(ctx.from.id);if(locks.has(id))return reply(ctx,'A demo is already running.');locks.add(id);
  let resolve;const stop=new Promise(r=>{resolve=r;});active.set(id,{id:String(Date.now())+String(Math.floor(Math.random()*10000)),stop,resolve,cancelled:false});
  try{return await fn();}catch(e){return reply(ctx,'<b>DEMO FAILED</b>\n'+esc(widgetError(e))+'\nNo real business data changed.');}finally{active.delete(id);locks.delete(id);}
 }
 async function run(ctx,k,type,index){
  const f=FLOWS[k],s=SPINNERS[index],b=BARS[index];if(!f||!['s','p','d','n','k','f','r','v'].includes(type)||(type==='s'?!s:!b))return;
  return exclusive(ctx,async()=>{
   const demoId='run:'+k+':'+type+':'+index,navRows=[[btn('TRY ANOTHER STYLE','list:'+k+':'+(type==='s'?'s':'p'),'primary')],[btn('‹ FLOW MENU','flow:'+k)],...back];
   const nav=runKeyboard(ctx,demoId,navRows,true);
   if(type==='n'){
    const draft_id=randomInt(1,2147483647);
    for(let i=0;i<=5;i++){const html=renderProgress(f,b,i).replace(/\n/g,'<br>');const ok=await ctx.telegram.callApi('sendRichMessageDraft',{chat_id:ctx.chat.id,...thread(ctx),draft_id,rich_message:{html:'<p>'+html+'</p>'}});if(ok!==true)throw Error('Native draft not confirmed');if(i<5)await sleep(2300);}
    await markTested(ctx,demoId);return reply(ctx,renderProgress(f,b,5),runKeyboard(ctx,demoId,navRows,true));
   }
   const loading=type==='s',mode=type==='d'?'diff':type==='k'?'diff-check':type==='f'?'diff-final':type==='r'?'reveal-check':type==='v'?'reveal-final':'plain';
   const render=i=>loading?renderLoading(f,s,i,i===10):renderProgress(f,b,i,mode);
   const m=await reply(ctx,render(0),runKeyboard(ctx,demoId,navRows));if(!m?.message_id)throw Error('No message ID returned');
   const count=loading?10:5;
   for(let i=1;i<=count;i++){
    if(!await pause(ctx,loading?850:900)){await markCancelled(ctx,demoId);await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:m.message_id,text:'DEMO CANCELLED',...nav});return;}
    await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:m.message_id,text:render(i),parse_mode:'HTML',...runKeyboard(ctx,demoId,navRows,i===count)});
    if(i===count)await markTested(ctx,demoId);
   }
  });
 }
 async function refined(ctx,k,key,variant=false){
  const f=FLOWS[k],style=(variant?SPINNER_VARIANTS:REFINED)[key];if(!f||!style)return;
  return exclusive(ctx,async()=>{
   const frames=refinedFrames(f,style);
   const demoId=(variant?'spinrun:':'ref:')+k+':'+key,navRows=[[btn('REPLAY THIS STYLE',demoId,'success')],[btn('TRY ANOTHER STYLE',variant?'spinners:'+k:'flow:'+k,'primary')],...back];
   const nav=runKeyboard(ctx,demoId,navRows,true);
   const first=await reply(ctx,renderRefined(f,style,frames[0]),runKeyboard(ctx,demoId,navRows));
   if(!first?.message_id)throw Error('No message ID returned');
   for(let i=1;i<frames.length;i++){
    // The completed-only frame has its own hold before the next action appears.
    if(!await pause(ctx,frames[i-1].running===null?350:850)){await markCancelled(ctx,demoId);await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:first.message_id,text:'DEMO CANCELLED',...nav});return;}
    await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:first.message_id,text:renderRefined(f,style,frames[i]),parse_mode:'HTML',...runKeyboard(ctx,demoId,navRows,i===frames.length-1)});
    if(i===frames.length-1)await markTested(ctx,demoId);
   }
  });
 }
 function spinnerMenu(ctx,k){
  if(!FLOWS[k])return;
  return reply(ctx,'<b>STEP SPINNER COMPARISON</b>\n\nSame progress style, different running-step symbols.\n◜ ◝ ◞ ◟ · Arc\n⠋ ⠙ ⠹ ⠸ · Braille\n◴ ◷ ◶ ◵ · Circular\n⟳ ↻ · Clockwise arrow\n⟲ ↺ · Counterclockwise arrow\n\nChoose one. Completed steps stay neutral; only final success is green.',keyboard([...Object.entries(SPINNER_VARIANTS).map(([id,s])=>[styleButton(ctx,s.label,'spinrun:'+k+':'+id)]),[btn('NATIVE BUTTON LOADING','buttonlab')],[btn('‹ FLOW MENU','flow:'+k)],...back]));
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
  return reply(ctx,'<b>LEGACY DIFF STYLES</b>\nOriginal demos retained for comparison.',keyboard([[styleButton(ctx,'DIFF PROGRESS · ORIGINAL','run:'+k+':d:1')],[styleButton(ctx,'DIFF · + ✓ EACH STEP','run:'+k+':k:1')],[styleButton(ctx,'DIFF · FINAL ONLY','run:'+k+':f:1')],[styleButton(ctx,'SEQUENTIAL · GREEN STEPS','run:'+k+':r:1')],[styleButton(ctx,'SEQUENTIAL · FINAL GREEN','run:'+k+':v:1')],[btn('‹ FLOW MENU','flow:'+k)],...back]));
 }
 function liveTypeMenu(ctx,k){
  const f=FLOWS[k];if(!f)return;
  return reply(ctx,title(f)+'\n\n<b>LIVE TEXT / COLOR STYLES</b>\n○ Not tested · ✓ Tested · ✕ Cancelled · ★ Selected · ★★ Ranked priority\nA selected star and review status are independent. Choose a style. TRY ANOTHER returns here; selected styles are saved.',keyboard([selectedRow(ctx),priorityRow(ctx),...priorityOrder(ctx,['w','ae','r','ac','ad','ab',...Object.keys(LIVE_TYPE_STYLES).filter(id=>!['w','ae','r','ac','ad','ab'].includes(id))].map(id=>'typerun:'+k+':'+id)).map(id=>[styleButton(ctx,LIVE_TYPE_STYLES[id.split(':')[2]].label,id)]),[btn('STATIC COLOR REFERENCE','typecolors')],[btn('‹ FLOW MENU','flow:'+k)],...back]));
 }
 function inspectLinkEcho(message,style,frame){
  if(style.kind!=='link'||frame.running===null||!message?.rich_message?.blocks)return;
  const retained=JSON.stringify(message.rich_message.blocks).includes('"type":"url"');
  console.info('Loading Lab: bordered active URL retained in Telegram response:',retained);
 }
 async function runLiveType(ctx,k,key){
  const f=FLOWS[k],style=LIVE_TYPE_STYLES[key];if(!f||!style)return;
  return exclusive(ctx,async()=>{
   const frames=refinedFrames(f,{reveal:true});
   const demoId='typerun:'+k+':'+key;
   const rich=['outerBorder','outerCode','quoteCode','actionCell','link'].includes(style.kind);
   const stamp=style.kind==='link'?stepTimer(clock):frame=>frame;
   frames[0]=stamp(frames[0]);
   const nav=[[btn('REPLAY THIS STYLE','typerun:'+k+':'+key,'success')],[btn('TRY ANOTHER TEXT / COLOR','typelist:'+k,'primary')],[btn('‹ FLOW MENU','flow:'+k)],...back];
   const statusButton=frame=>[btn(frame.done===f.steps.length?'COMPLETED':'PROCESSING','ack',frame.done===f.steps.length?'success':'primary')];
   const markup=(frame,last)=>keyboard([...(style.kind==='button'?[statusButton(frame)]:[]),...runKeyboard(ctx,demoId,nav,last).reply_markup.inline_keyboard]);
   const first=rich?await persistScreen(ctx,await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,...thread(ctx),rich_message:renderOuterBorder(f,style,frames[0]),...markup(frames[0],false)})):await reply(ctx,renderLiveType(f,style,frames[0]),markup(frames[0],false));
   if(!first?.message_id)throw Error('No message ID returned');
   inspectLinkEcho(first,style,frames[0]);
   for(let i=1;i<frames.length;i++){
    if(!await pause(ctx,frames[i-1].running===null?350:850)){
     await markCancelled(ctx,demoId);
     await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:first.message_id,...(rich?{rich_message:{html:'<p><b>DEMO CANCELLED</b><br>'+esc(style.label)+'</p>'}}:{text:'<b>DEMO CANCELLED</b>\n'+esc(style.label),parse_mode:'HTML'}),...runKeyboard(ctx,demoId,nav,true)});return;
    }
    const last=i===frames.length-1;
    frames[i]=stamp(frames[i]);
    const payload={chat_id:ctx.chat.id,message_id:first.message_id,...(rich?{rich_message:renderOuterBorder(f,style,frames[i])}:{text:renderLiveType(f,style,frames[i]),parse_mode:'HTML',link_preview_options:{is_disabled:true}}),...markup(frames[i],last)};
    try{const edited=await ctx.telegram.callApi('editMessageText',payload);inspectLinkEcho(edited,style,frames[i]);}
    catch(e){
     if(!(last&&['outerBorder','link'].includes(style.kind)))throw e;
     // Preserve the native border if in-cell button rendering is rejected.
     await ctx.telegram.callApi('editMessageText',{...payload,rich_message:renderOuterBorder(f,style,frames[i],{statusInCell:false}),...keyboard([[btn('✓ COMPLETED','completed','success')],...markup(frames[i],last).reply_markup.inline_keyboard])});
    }
    if(last)await markTested(ctx,demoId);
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
 bot.command('loadinglab',async ctx=>{if(admin(ctx)){if(locks.has(String(ctx.from.id)))return ctx.reply('Cancel the running demo first.');await prepareReview(ctx);await clearScreen(ctx);return home(ctx);}});
 bot.action(/^lg:(home|colors|typecolors|thinking|ack|completed|buttonlab|buttonwait|spinners:[ycso]|spinrun:[ycso]:[a-f]|typelist:[ycso]|typerun:[ycso]:(?:[a-z]|a[a-e])|selected|priority|cancel:\d+|(?:pick|rank|ranklist|rankup|rankdown|unrank):(?:typerun:[ycso]:(?:[a-z]|a[a-e])|ref:[ycso]:[a-f]|spinrun:[ycso]:[a-f]|run:[ycso]:[spdnkfrv]:\d{1,2})|legacy:[ycso]|ref:[ycso]:[a-f]|flow:[ycso]|list:[ycso]:[sp]|run:[ycso]:[spdnkfrv]:\d{1,2})$/,async ctx=>{
  if(!admin(ctx)){try{await ctx.answerCbQuery('Admin only');}catch{}return;}
  await prepareReview(ctx);
  const [action,k,type,idx]=ctx.match[1].split(':');if(action==='buttonwait')return buttonWait(ctx);
  if(action==='cancel'){const stopped=stopRun(ctx);return ctx.answerCbQuery(stopped?'Cancelling demo…':'Demo already finished');}
  if(['rank','ranklist','rankup','rankdown','unrank'].includes(action)){
   const id=ctx.match[1].slice(action.length+1),list=savedFor(ctx),ranks=rankedFor(ctx),before=list.slice(),beforeRank=ranks.slice(),pos=ranks.indexOf(id);
   if(locks.has(String(ctx.from.id)))return ctx.answerCbQuery('Finish or cancel the demo first.');
   if(action==='rank'||action==='ranklist'){
    if(pos>=0)ranks.splice(pos,1);
    else {if(ranks.length>=5)return ctx.answerCbQuery('Priority list is full (5). Remove one first.',{show_alert:true});if(!list.includes(id))list.push(id);ranks.push(id);}
   }else if(pos>=0){
    if(action==='unrank')ranks.splice(pos,1);
    else {const next=pos+(action==='rankup'?-1:1);if(next>=0&&next<ranks.length)[ranks[pos],ranks[next]]=[ranks[next],ranks[pos]];}
   }
   try{await saveData({strict:true});}catch(e){list.splice(0,list.length,...before);ranks.splice(0,ranks.length,...beforeRank);return ctx.answerCbQuery('Priority could not be saved',{show_alert:true});}
   await ctx.answerCbQuery('Priority order saved');
   if(action!=='rank'){await clearScreen(ctx,true);return action==='ranklist'?selected(ctx):priorityMenu(ctx);}
   const msg=ctx.callbackQuery?.message,rows=msg?.reply_markup?.inline_keyboard;
   if(rows){const next=rows.map(row=>row.map(b=>b.callback_data==='lg:rank:'+id?rankBtn(ctx,id):b.callback_data==='lg:pick:'+id?markBtn(ctx,id):b.callback_data==='lg:selected'?selectedRow(ctx)[0]:b.callback_data==='lg:priority'?priorityRow(ctx)[0]:b));try{await ctx.telegram.callApi('editMessageReplyMarkup',{chat_id:ctx.chat.id,message_id:msg.message_id,reply_markup:{inline_keyboard:next}});}catch{}}
   return;
  }
  if(action==='pick'){
   const id=ctx.match[1].slice(5),list=savedFor(ctx),before=list.slice(),pos=list.indexOf(id),ranks=rankedFor(ctx),beforeRank=ranks.slice();
   if(pos<0)list.push(id);else {list.splice(pos,1);const r=ranks.indexOf(id);if(r>=0)ranks.splice(r,1);}
   try{await saveData({strict:true});}catch(e){list.splice(0,list.length,...before);ranks.splice(0,ranks.length,...beforeRank);return ctx.answerCbQuery('Selection could not be saved',{show_alert:true});}
   await ctx.answerCbQuery(pos<0?'Style selected':'Style removed');
   const msg=ctx.callbackQuery?.message,rows=msg?.reply_markup?.inline_keyboard;
   if(rows){const next=rows.map(row=>row.map(b=>b.callback_data==='lg:pick:'+id&&b.text!=='✕'?markBtn(ctx,id):b.callback_data==='lg:selected'?selectedRow(ctx)[0]:b.callback_data==='lg:rank:'+id?rankBtn(ctx,id):b.callback_data==='lg:priority'?priorityRow(ctx)[0]:b));if(rows.some(row=>row.some(b=>b.callback_data==='lg:pick:'+id&&b.text==='✕'))){await clearScreen(ctx,true);return selected(ctx);}try{await ctx.telegram.callApi('editMessageReplyMarkup',{chat_id:ctx.chat.id,message_id:msg.message_id,reply_markup:{inline_keyboard:next}});}catch{}}
   return;
  }
  try{await ctx.answerCbQuery(action==='completed'?'Demo completed':action==='ack'?'Color button works':'');}catch{}
  if(action==='completed')return;
  if(action!=='ack'){
   if(locks.has(String(ctx.from.id)))return;
   await clearScreen(ctx,true);
  }
  if(action==='selected')return selected(ctx);
  if(action==='priority')return priorityMenu(ctx);
  const launch=fn=>{if(!detached)return fn();void fn().catch(e=>console.error('Loading Lab:',widgetError(e)));};
  if(action==='typelist')return liveTypeMenu(ctx,k);if(action==='typerun')return launch(()=>runLiveType(ctx,k,type));if(action==='buttonlab')return buttonLab(ctx);if(action==='spinners')return spinnerMenu(ctx,k);if(action==='spinrun')return launch(()=>refined(ctx,k,type,true));if(action==='ref')return launch(()=>refined(ctx,k,type));if(action==='legacy')return legacy(ctx,k);if(action==='typecolors')return typeColors(ctx);if(action==='home')return home(ctx);if(action==='flow')return flowMenu(ctx,k);if(action==='list')return styles(ctx,k,type);if(action==='colors')return colors(ctx);if(action==='thinking')return thinking(ctx);if(action==='run')return launch(()=>run(ctx,k,type,Number(idx)));
 });
}
module.exports={stepTimer,FLOWS,SPINNERS,BARS,REFINED,ARC,STEP_SPINNERS,SPINNER_VARIANTS,LIVE_TYPE_STYLES,ACTION_EMOJI,displayWidth,unicodeBox,renderActionOnlyRich,renderOuterBorder,renderLiveType,boldUnicode,mixedText,refinedFrames,renderRefined,renderProgress,renderLoading,registerLoadingGallery};
