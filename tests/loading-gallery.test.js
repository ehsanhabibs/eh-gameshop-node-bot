'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {FLOWS,SPINNERS,BARS,REFINED,ARC,STEP_SPINNERS,SPINNER_VARIANTS,LIVE_TYPE_STYLES,ACTION_EMOJI,renderOuterBorder,renderLiveType,refinedFrames,renderRefined,boldUnicode,mixedText,renderProgress,renderLoading,registerLoadingGallery}=require('../lib/loading-gallery');
function harness(admin=true){
 const commands={},actions=[],replies=[],calls=[];let mid=0;
 registerLoadingGallery({command(n,f){commands[n]=f},action(r,f){actions.push([r,f])}},{isAdmin:()=>admin,sleep:async()=>{},baseUrl:()=>'https://example.com/portal.html'});
 const ctx={from:{id:12345},chat:{id:12345,type:'private'},message:{message_thread_id:8},reply:async(text,extra)=>{replies.push({text,extra});return {message_id:++mid}},answerCbQuery:async()=>{},telegram:{sendPhoto:async(id,photo,extra)=>{calls.push({method:'sendPhoto',id,photo,extra});return true;},callApi:async(method,payload)=>{calls.push({method,payload});return true;}}};
 const action=async s=>{const [r,f]=actions.find(([r])=>r.test(s));ctx.match=s.match(r);await f(ctx)};
 return {commands,ctx,action,replies,calls};
}
test('every spinner and bar is bounded, table-free and reaches completion',()=>{assert.equal(SPINNERS.length,10);assert.equal(BARS.length,11);for(const f of Object.values(FLOWS)){for(const b of BARS){assert.match(renderProgress(f,b,0),/0%/);assert.match(renderProgress(f,b,5),/100%/);assert.doesNotMatch(renderProgress(f,b,2),/<table|<tr|<td/);}for(const s of SPINNERS){assert.match(renderLoading(f,s,0),/Sample loading/);assert.match(renderLoading(f,s,10,true),/Completed/);}}});
test('one menu offers flows and all styles, includes blue and green emoji and safe color tests',async()=>{const h=harness();await h.commands.loadinglab(h.ctx);assert.equal(h.replies[0].extra.reply_markup.inline_keyboard.flat().length,7);await h.action('lg:list:y:p');const buttons=h.replies.at(-1).extra.reply_markup.inline_keyboard.flat();assert.ok(buttons.some(b=>b.text.includes('Blue emoji')));assert.ok(buttons.some(b=>b.text.includes('Green emoji')));await h.action('lg:colors');assert.match(h.replies.at(-1).text,/language-diff/);});
test('loading and progress update one message, with navigation on final frame',async()=>{for(const [type,n] of [['s',10],['p',5],['d',5],['k',5],['f',5],['r',5],['v',5]]){const h=harness();await h.action('lg:run:y:'+type+':0');assert.equal(h.replies.length,1);assert.equal(h.calls.length,n);assert.ok(h.calls.every(c=>c.method==='editMessageText'&&c.payload.message_id===1));assert.ok(h.calls.at(-1).payload.reply_markup);assert.match(h.calls.at(-1).payload.text,/Completed/);}});
test('native draft uses one id and correct topic; non-admin has no access',async()=>{const h=harness();await h.action('lg:run:c:n:1');assert.equal(h.calls.length,6);assert.ok(h.calls.every(c=>c.method==='sendRichMessageDraft'&&c.payload.message_thread_id===8));assert.equal(new Set(h.calls.map(c=>c.payload.draft_id)).size,1);const denied=harness(false);await denied.commands.loadinglab(denied.ctx);await denied.action('lg:run:y:p:0');assert.equal(denied.calls.length,0);assert.equal(denied.replies.length,0);});

test('real brand headers are generated from the bundled artwork rather than missing asset paths',async()=>{const h=harness();for(const k of ['y','c']){await h.action('lg:flow:'+k);const p=h.calls.at(-1);assert.equal(p.method,'sendPhoto');assert.ok(Buffer.isBuffer(p.photo.source));assert.equal(p.photo.source.subarray(1,4).toString(),'PNG');assert.ok(p.extra.reply_markup.inline_keyboard.length);}});

test('diff checkmark style prefixes completed lines only with plus and checkmark',()=>{
 const code=html=>html.match(/<pre><code class="language-diff">([\s\S]+?)<\/code><\/pre>/)[1];
 for(const f of Object.values(FLOWS))for(let done=0;done<=5;done++){
  const lines=code(renderProgress(f,BARS[1],done,'diff-check')).split('\n');
  assert.equal(lines.length,5);
  assert.equal(lines.filter(l=>l.startsWith('+ ✓ ')).length,done);
  assert.ok(lines.slice(done).every(l=>!l.startsWith('+')));
 }
});
test('final-only diff retains neutral checkmarks, running and waiting marks, and colors just final success',()=>{
 const code=html=>html.match(/<pre><code class="language-diff">([\s\S]+?)<\/code><\/pre>/)[1];
 for(const f of Object.values(FLOWS))for(let done=0;done<=5;done++){
  const lines=code(renderProgress(f,BARS[1],done,'diff-final')).split('\n');
  assert.equal(lines.length,5);
  assert.deepEqual(lines,f.steps.map((s,i)=>(done===5&&i===4?'+ ✓ ':i<done?'  ✓ ':i===done?'  › ':'  ○ ')+s));
  assert.equal(lines.filter(l=>l.startsWith('+')).length,done===5?1:0);
 }
});
test('sequential variants reveal only started steps and preserve correct color semantics',()=>{
 const code=html=>html.match(/<pre><code class="language-diff">([\s\S]+?)<\/code><\/pre>/)[1];
 for(const f of Object.values(FLOWS))for(let done=0;done<=5;done++)for(const mode of ['reveal-check','reveal-final']){
  const html=renderProgress(f,BARS[1],done,mode),lines=code(html).split('\n');
  assert.equal(lines.length,Math.min(done+1,5));
  for(const hidden of f.steps.slice(done+1))assert.ok(!html.includes(hidden));
  assert.equal(lines.filter(l=>l.startsWith('+ ✓ ')).length,mode==='reveal-check'?done:done===5?1:0);
  for(let j=0;j<Math.min(done,4);j++)assert.equal(lines[j],(mode==='reveal-check'?'+ ✓ ':'  ✓ ')+f.steps[j]);
  if(done<5)assert.equal(lines[done],'  › '+f.steps[done]);
 }
});

test('refined skins preserve separate completion frames, rotating arcs and final-only color',()=>{
 for(const f of Object.values(FLOWS))for(const style of Object.values(REFINED)){
  const frames=refinedFrames(f,style);
  assert.equal(frames.filter(x=>x.running===null).length,5);
  assert.equal(frames.at(-1).done,5);
  for(let i=0;i<frames.length;i++){
   const fr=frames[i],html=renderRefined(f,style,fr);
   const code=html.match(/<pre><code class="language-diff">([\s\S]+?)<\/code><\/pre>/)[1];
   const lines=code.split('\n');
   assert.equal(lines.length,style.reveal?fr.running===null?fr.done:fr.running+1:5);
   assert.equal(lines.filter(l=>l.startsWith('+ ✓ ')).length,style.finalOnly?(fr.done===5?1:0):fr.done);
   if(fr.running!==null)assert.ok(lines[fr.running].startsWith('  '+ARC[fr.arc%ARC.length]+' '));
   else{
    assert.ok(lines.slice(0,fr.done).every(l=>l.startsWith('+ ✓ ')||l.startsWith('  ✓ ')));
    if(i<frames.length-1)assert.equal(frames[i+1].running,fr.done);
   }
   assert.doesNotMatch(html,/<table|<tr|<td/);
  }
  assert.match(renderRefined(f,style,frames.at(-1)),/100%/);
 }
});
test('streaming adds word chunks with ellipsis rather than tall cursor and mixed weight is Unicode',()=>{
 assert.equal(boldUnicode('Ab9'),'𝗔𝗯𝟵');
 assert.equal(mixedText('Delivery completed'),'𝗗𝗲𝗹𝗶𝘃𝗲𝗿𝘆 completed');
 const f=FLOWS.y,frames=refinedFrames(f,REFINED.f);
 assert.equal(frames[0].partial,'Checking');
 assert.match(renderRefined(f,REFINED.f,frames[0]),/𝗖𝗵𝗲𝗰𝗸𝗶𝗻𝗴…/);
 assert.doesNotMatch(renderRefined(f,REFINED.f,frames[0]),/▏|invitation request/);
 assert.ok(frames.some(x=>x.partial==='Checking invitation'));
 assert.equal(frames[3].running,null);
 assert.equal(frames[3].done,1);
});
test('refined options use one edited message and old skins stay separately accessible',async()=>{
 const h=harness();
 await h.action('lg:flow:y');
 const buttons=h.calls.at(-1).extra.reply_markup.inline_keyboard.flat();
 for(const id of Object.keys(REFINED))assert.ok(buttons.some(b=>b.callback_data==='lg:ref:y:'+id));
 await h.action('lg:legacy:y');
 assert.ok(h.replies.at(-1).extra.reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='lg:run:y:v:1'));
 const run=harness();await run.action('lg:ref:y:f');
 assert.equal(run.replies.length,1);
 assert.equal(run.calls.length,refinedFrames(FLOWS.y,REFINED.f).length-1);
 assert.ok(run.calls.every(c=>c.method==='editMessageText'&&c.payload.message_id===1));
 assert.ok(run.calls.at(-1).payload.reply_markup);
 const denied=harness(false);await denied.action('lg:ref:y:f');assert.equal(denied.calls.length,0);
});
test('color comparison explicitly labels no-plus syntax as client-dependent',async()=>{
 const h=harness();await h.action('lg:typecolors');assert.match(h.replies.at(-1).text,/language-python/);assert.match(h.replies.at(-1).text,/language-diff/);assert.match(h.replies.at(-1).text,/no supported way to hide/);
});

test('spinner comparisons use selected symbols and preserve final-only success semantics',()=>{
 for(const f of Object.values(FLOWS))for(const s of Object.values(SPINNER_VARIANTS)){
  for(const frame of refinedFrames(f,s)){
   const html=renderRefined(f,s,frame);
   const code=html.match(/<pre><code class="language-diff">([\s\S]+?)<\/code><\/pre>/)[1];
   const lines=code.split('\n');
   if(frame.running!==null){const chars=STEP_SPINNERS[s.spinner];assert.ok(lines[frame.running].startsWith('  '+chars[frame.arc%chars.length]+' '));}
   assert.equal(lines.filter(l=>l.startsWith('+ ✓ ')).length,frame.done===5?1:0);
  }
 }
});
test('spinner menu routes each comparison, and native button waits before acknowledging',async()=>{
 const h=harness();await h.action('lg:spinners:y');
 const buttons=h.replies.at(-1).extra.reply_markup.inline_keyboard.flat();
 for(const k of Object.keys(SPINNER_VARIANTS))assert.ok(buttons.some(b=>b.callback_data==='lg:spinrun:y:'+k));
 await h.action('lg:spinrun:y:b');assert.match(h.replies.at(-1).text,/⠋/);
 const events=[];let handler,match;
 registerLoadingGallery({command(){},action(r,f){match=r;handler=f;}},{isAdmin:()=>true,sleep:async ms=>events.push(['wait',ms])});
 const ctx={chat:{type:'private',id:123},from:{id:123},match:'lg:buttonwait'.match(match),answerCbQuery:async t=>events.push(['answer',t])};
 await handler(ctx);assert.deepEqual(events,[['wait',2500],['answer','Demo update complete']]);
});

test('circular arrow choices are runnable and separate from native button animation',async()=>{
 assert.deepEqual(STEP_SPINNERS.clockwise,['⟳','↻']);
 assert.deepEqual(STEP_SPINNERS.counterclockwise,['⟲','↺']);
 for(const key of ['e','f']){
  const h=harness();await h.action('lg:spinrun:y:'+key);
  assert.ok(h.calls.every(c=>c.method==='editMessageText'&&c.payload.message_id===1));
  const symbols=STEP_SPINNERS[SPINNER_VARIANTS[key].spinner];
  assert.ok(symbols.every(s=>[...h.replies.map(x=>x.text),...h.calls.map(x=>x.payload.text)].some(t=>t.includes(s))));
 }
});
test('each live font and color style reveals steps with separate completion frames and final result',async()=>{
 const styles=Object.entries(LIVE_TYPE_STYLES);assert.equal(styles.length,31);
 for(const [key,style] of styles){
  const f=FLOWS.y,frames=refinedFrames(f,{reveal:true});
  const start=renderLiveType(f,style,frames[0]),end=renderLiveType(f,style,frames.at(-1));
  assert.match(start,/0%/);assert.match(end,/100%/);
  if(!['reversePython','linkGreen','rightDiff','diffActive'].includes(style.kind))assert.doesNotMatch(start,/Connecting to family manager|Invitation successfully sent/);
  assert.doesNotMatch(start,/<table|<tr|<td/);
  assert.match(end,/Completed/);
  if(['outerBorder','outerCode','quoteCode','actionCell','link'].includes(style.kind))continue;
  const h=harness();await h.action('lg:typerun:y:'+key);
  assert.equal(h.replies.length,1);assert.equal(h.calls.length,frames.length-1);
  assert.ok(h.calls.every(c=>c.method==='editMessageText'&&c.payload.message_id===1));
  assert.ok(h.calls.at(-1).payload.reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='lg:typelist:y'));
  if(style.kind==='button'){
   assert.equal(h.replies[0].extra.reply_markup.inline_keyboard[0][0].style,'primary');
   assert.equal(h.calls.at(-1).payload.reply_markup.inline_keyboard[0][0].style,'success');
  }
  if(style.kind==='diff'){
   const code=end.match(/<pre><code class="language-diff">([\s\S]+?)<\/code><\/pre>/)[1];
   assert.equal(code.split('\n').filter(l=>l.startsWith('+ ✓ ')).length,style.finalOnly?1:5);
  }
  if(style.kind==='emoji'){assert.match(start,/🟦/);assert.match(end,/🟩/);assert.doesNotMatch(end,/language-python|\+ ✓/);}
  if(['comment','string','link'].includes(style.kind))assert.match(end,/Experimental theme-dependent color/);
 }
});
test('live color options preserve selected workflow and reject non-admin access',async()=>{
 const h=harness();await h.action('lg:flow:c');
 assert.ok(h.calls.at(-1).extra.reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='lg:typelist:c'));
 await h.action('lg:typelist:c');
 for(const key of Object.keys(LIVE_TYPE_STYLES))assert.ok(h.replies.at(-1).extra.reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='lg:typerun:c:'+key));
 const denied=harness(false);await denied.action('lg:typerun:y:i');assert.equal(denied.calls.length,0);assert.equal(denied.replies.length,0);
});

test('action emoji identifies each step, keeps progress marks separate and reveals no future actions',async()=>{
 const style=LIVE_TYPE_STYLES.l;
 for(const [key,f] of Object.entries(FLOWS)){
  for(const frame of refinedFrames(f,{reveal:true})){
   if(frame.done===5)continue;
   const html=renderLiveType(f,style,frame),count=Math.max(frame.done,frame.running===null?0:frame.running+1);
   const lines=html.split('\n\n')[2].split('\n');
   assert.equal(lines.length,count);
   for(let i=0;i<count;i++)assert.ok(lines[i].startsWith(ACTION_EMOJI[key][i]+' '));
   assert.ok(lines.slice(0,frame.done).every((line,i)=>line.endsWith('✓')));
   if(frame.running!==null)assert.ok(lines[frame.running].endsWith(STEP_SPINNERS[style.spinner][frame.arc%STEP_SPINNERS[style.spinner].length]));
   assert.doesNotMatch(html,/\+ ✓|language-diff/);
  }
 }
 const h=harness();await h.action('lg:typerun:y:l');
 assert.equal(h.replies.length,1);
 assert.match(h.calls.at(-1).payload.text,/✉️ <b>Invitation successfully sent<\/b> ✓/);
});

test('action diff retains semantic emoji, highlights only finished rows and uses invitation-specific success',async()=>{
 for(const [key,f] of Object.entries(FLOWS))for(const id of ['m','n']){
  const style=LIVE_TYPE_STYLES[id],frames=refinedFrames(f,{reveal:true});
  for(const frame of frames){
   const html=renderLiveType(f,style,frame);
   const lines=html.match(/<pre><code class="language-diff">([\s\S]+?)<\/code><\/pre>/)[1].split('\n');
   assert.equal(lines.length,Math.max(frame.done,frame.running===null?0:frame.running+1));
   assert.equal(lines.filter(l=>l.startsWith('+ ')).length,id==='m'?frame.done:frame.done===5?1:0);
   for(let i=0;i<lines.length;i++){
    assert.ok(lines[i].slice(2).startsWith(ACTION_EMOJI[key][i]+' '));
    if(i<frame.done)assert.ok(lines[i].endsWith(' ✓'));
    else assert.ok(!lines[i].startsWith('+ '));
   }
   if(key==='y')assert.doesNotMatch(html,/Delivery completed|Finalizing delivery/);
  }
  const h=harness();await h.action('lg:typerun:'+key+':'+id);
  assert.equal(h.calls.length,frames.length-1);
 }
 assert.equal(FLOWS.y.steps.at(-1),'Invitation successfully sent');
 assert.equal(ACTION_EMOJI.y.at(-1),'✉️');
});

test('native quote uses no pre/code container and active bold becomes completed italic',async()=>{
 for(const f of Object.values(FLOWS))for(const frame of refinedFrames(f,{reveal:true})){
  if(frame.done===5)continue;
  const html=renderLiveType(f,LIVE_TYPE_STYLES.o,frame);
  const quote=html.match(/<blockquote>([\s\S]+?)<\/blockquote>/)[1];
  assert.doesNotMatch(quote,/<pre|<code|language-|Copy Text/);
  const lines=quote.split('\n');
  assert.equal(lines.length,Math.max(frame.done,frame.running===null?0:frame.running+1));
  if(frame.running!==null)assert.match(lines[frame.running],/<b>.*<\/b>/);
  for(let i=0;i<Math.min(frame.done,4);i++)assert.match(lines[i],/<i>.*<\/i> ✓$/);
  if(frame.done===5)assert.match(lines.at(-1),/<b>.*<\/b> ✓$/);
 }
 const h=harness();await h.action('lg:typerun:y:o');assert.match(h.calls.at(-1).payload.text,/<blockquote>[\s\S]*Invitation successfully sent<\/b> ✓<\/blockquote>/);
});
test('python lifecycle changes running Unicode bold to comments and only final result to a quoted string',async()=>{
 for(const f of Object.values(FLOWS))for(const frame of refinedFrames(f,{reveal:true})){
  const html=renderLiveType(f,LIVE_TYPE_STYLES.p,frame);
  const lines=html.match(/<pre><code class="language-python">([\s\S]+?)<\/code><\/pre>/)[1].split('\n');
  assert.equal(lines.filter(l=>l.startsWith('# ')).length,Math.min(4,frame.done));
  assert.equal(lines.filter(l=>l.startsWith('"')).length,frame.done===5?1:0);
  if(frame.running!==null){assert.ok(!lines[frame.running].startsWith('# '));assert.match(lines[frame.running],/[\u{1D5D4}-\u{1D621}]/u);}
  if(frame.done===5)assert.match(lines.at(-1),/^".* ✓"$/);
  assert.match(html,/Experimental theme-dependent color/);
 }
 const h=harness();await h.action('lg:typerun:y:p');assert.match(h.calls.at(-1).payload.text,/language-python/);
});

test('live text styles use selected bars and two spinners without changing text lifecycle',()=>{
 const styles=Object.values(LIVE_TYPE_STYLES);
 assert.deepEqual([...new Set(styles.map(s=>s.barIndex))].sort((a,b)=>a-b),[0,1,2,7]);
 assert.deepEqual([...new Set(styles.map(s=>s.spinner))].sort(),['arc','clockwise']);
 assert.deepEqual(BARS[7],['Green emoji','🟩','⬜']);
 assert.ok(styles.filter(s=>s.spinner==='arc').length>=3);
 for(const f of Object.values(FLOWS))for(const style of styles){
  const b=BARS[style.barIndex],symbols=STEP_SPINNERS[style.spinner];
  assert.ok(b&&symbols.length>=2);
  const frames=refinedFrames(f,{reveal:true});
  let previous=null;
  for(const frame of frames){
   const html=renderLiveType(f,style,frame);
   const expected=b[1].repeat(frame.done*2)+b[2].repeat(10-frame.done*2);
   assert.ok(html.includes('<code>'+expected+'</code>'));
   if(frame.running!==null)assert.ok(html.includes(symbols[frame.arc%symbols.length]));
   assert.notEqual(html,previous,'successive edits must change message text');
   previous=html;
  }
 }
});

test('new left lifecycle replaces action emoji with check; right status column stays fixed',()=>{
 for(const [k,f] of Object.entries(FLOWS))for(const frame of refinedFrames(f,{reveal:true})){
  if(frame.done===5)continue;
  const left=renderLiveType(f,LIVE_TYPE_STYLES.q,frame).match(/<blockquote>([\s\S]*?)<\/blockquote>/)[1].split('\n');
  for(let i=0;i<frame.done;i++)assert.ok(left[i].startsWith('✓ '));
  if(frame.running!==null)assert.ok(left[frame.running].startsWith(ACTION_EMOJI[k][frame.running]+' '));
  const right=renderLiveType(f,LIVE_TYPE_STYLES.r,frame).match(/<pre>([\s\S]*?)<\/pre>/)[1].split('\n');
  assert.equal(new Set(right.map(x=>x.slice(x.indexOf(' ')+1).length)).size,1);
 }
});
test('outer border is a single rich table cell with no internal grid',()=>{
 for(const f of Object.values(FLOWS))for(const fr of refinedFrames(f,{reveal:true})){
  if(fr.done===5)continue;
  const {html}=renderOuterBorder(f,LIVE_TYPE_STYLES.s,fr);
  assert.match(html,/<table bordered><tr><td>/);
  assert.equal((html.match(/<td>/g)||[]).length,1);
  assert.equal((html.match(/<tr>/g)||[]).length,1);
  assert.doesNotMatch(html,/<pre|<code/);
 }
});
test('blue link uses explicit rich URL only on active row, two-row outer border, square bar and envelope final',async()=>{
 for(const f of Object.values(FLOWS))for(const frame of refinedFrames(f,{reveal:true})){
  const {blocks}=renderOuterBorder(f,LIVE_TYPE_STYLES.j,frame);
  assert.equal(blocks.length,2);assert.equal(blocks[0].type,'table');assert.equal(blocks[0].is_bordered,true);
  const count=Math.max(frame.done,frame.running===null?0:frame.running+1);
  assert.equal(blocks[0].cells.length,2);assert.ok(blocks[0].cells.every(row=>row.length===1));
  const parts=blocks[0].cells.flatMap(row=>row[0].text),links=parts.filter(x=>x.type==='url');
  const header=blocks[0].cells[0][0].text,actions=blocks[0].cells[1][0].text;
  assert.equal(actions.filter(x=>x.type==='superscript'&&x.text.endsWith('s')).length,count);
  assert.equal(parts.filter(x=>x.type==='button').length,frame.done===5?1:0);
  if(frame.done===5)assert.deepEqual(header.find(x=>x.type==='button').button,{text:'✓ COMPLETED',style:'success',callback_data:'lg:completed'});
  assert.equal(links.length,frame.running===null?0:1);
  if(links.length){assert.equal(links[0].url,'https://example.com/');assert.ok(links[0].text);}
  assert.ok(parts.some(x=>x.type==='code'&&x.text==='■'.repeat(frame.done*2)+'□'.repeat(10-frame.done*2)));
  assert.equal(parts.filter(x=>x==='📩 ').length,frame.done===5?1:0);
  if(frame.done===5)assert.ok(parts.some(x=>x.type==='bold'&&x.text===f.steps.at(-1)));
  assert.ok(!JSON.stringify(blocks).includes('✅'));
  assert.ok(!JSON.stringify(blocks).includes('language-python'));
 }
 let handler,regex;const calls=[];
 registerLoadingGallery({command(){},action(r,f){regex=r;handler=f}},{isAdmin:()=>true,sleep:async()=>{}});
 const ctx={chat:{type:'private',id:123},from:{id:123},match:'lg:typerun:y:j'.match(regex),reply:async()=>{throw Error('Unexpected plain reply')},answerCbQuery:async()=>{},telegram:{callApi:async(method,payload)=>{calls.push({method,payload});return method==='sendRichMessage'?{message_id:1}:true;}}};
 await handler(ctx);
 assert.equal(calls.length,15);assert.equal(calls[0].method,'sendRichMessage');
 assert.ok(calls.slice(1).every(c=>c.method==='editMessageText'&&c.payload.message_id===1&&c.payload.rich_message.blocks[0].type==='table'&&c.payload.rich_message.blocks[0].is_bordered));
});

test('new code lifecycle, reverse Python and link green show final diff; no-plus variant uses string',()=>{
 for(const f of Object.values(FLOWS))for(const key of ['u','v','w','x']){
  const frames=refinedFrames(f,{reveal:true}),style=LIVE_TYPE_STYLES[key];
  const start=renderLiveType(f,style,frames[0]),end=renderLiveType(f,style,frames.at(-1));
  if(key==='v')assert.match(start,/# /);
  if(key==='w')assert.match(start,/<a href=/);
  if(key==='w'){assert.match(end,/\n\+ ✓ /);assert.doesNotMatch(end,/<a href=|<blockquote>/);}else if(key==='v'||key==='x')assert.match(end,/\n"✓ [^\n]+"<\/code>/);else assert.match(end,/\n\+ ✓ /);
 }
});
test('outer code text and final success remain inside one border',()=>{
 const f=FLOWS.y,style=LIVE_TYPE_STYLES.t,frames=refinedFrames(f,{reveal:true});
 assert.match(renderOuterBorder(f,style,frames[0]).html,/<td>[\s\S]*<code>[\s\S]*<\/code><\/td>/);
 const end=renderOuterBorder(f,style,frames.at(-1)).html;
 assert.match(end,/✓ Invitation successfully sent[\s\S]*<\/td><\/tr><\/table>/);
 assert.doesNotMatch(end,/<pre>/);
});

test('running demo can be cancelled and selected style is saved and removed',async()=>{
 let handler,regexp;const data={},calls=[],replies=[],answers=[];let writes=0;let started;
 const first=new Promise(r=>{started=r;});
 registerLoadingGallery({command(){},action(r,f){regexp=r;handler=f}},{isAdmin:()=>true,data,saveData:async()=>{writes++},sleep:()=>new Promise(()=>{})});
 const ctx={chat:{type:'private',id:123},from:{id:123},reply:async(text,extra)=>{replies.push({text,extra});started();return {message_id:1}},answerCbQuery:async t=>answers.push(t),telegram:{callApi:async(method,payload)=>{calls.push({method,payload});return true;}}};
 const action=(value)=>handler({...ctx,match:value.match(regexp)});
 const run=action('lg:typerun:y:u');await first;
 const buttons=replies[0].extra.reply_markup.inline_keyboard.flat();
 const cancel=buttons.find(b=>b.callback_data.startsWith('lg:cancel:')).callback_data;
 await action('lg:pick:typerun:y:u');if(data.loadingLabSelections['123'][0]!=='typerun:y:u'||writes!==1)throw Error('save failed');
 await action(cancel);await run;
 assert.deepEqual(data.loadingLabCancelled['123'],['typerun:y:u']);
 assert.ok(!(data.loadingLabTested['123']||[]).includes('typerun:y:u'));
 if(!calls.at(-1).payload.text.includes('DEMO CANCELLED'))throw Error('cancel failed');
 await action('lg:selected');if(!replies.at(-1).text.includes('typerun:y:u'))throw Error('selected list missing');
 await action('lg:pick:typerun:y:u');if(data.loadingLabSelections['123'].length||writes!==3)throw Error('remove failed');
});

test('action-only variants leave header and progress outside and offer Unicode frame or rich alternatives',()=>{
 const f=FLOWS.y,frame={done:2,running:2,arc:2};
 const plain=renderLiveType(f,LIVE_TYPE_STYLES.y,frame);
 assert.match(plain,/<b>YouTube Premium<\/b>[\s\S]*40%[\s\S]*<pre>┌/);
 const box=plain.match(/<pre>([\s\S]*?)<\/pre>/)[1];
 const lines=box.split('\n');
 assert.ok(lines[0].endsWith('┐')&&lines.at(-1).endsWith('┘'));
 assert.ok(lines.slice(1,-1).every(l=>l.startsWith('│')&&l.endsWith('│')));
 assert.match(box,/📨/);assert.match(box,/✓ Checking/);
 const quote=renderOuterBorder(f,LIVE_TYPE_STYLES.z,frame).html;
 assert.match(quote,/<\/p><blockquote><pre><code class="language-diff">[\s\S]*<\/code><\/pre><\/blockquote>/);
 const cell=renderOuterBorder(f,LIVE_TYPE_STYLES.aa,frame).html;
 assert.match(cell,/<\/p><table bordered><tr><td><i>/);
 assert.doesNotMatch(cell,/<pre>/);
 assert.equal((cell.match(/<td>/g)||[]).length,1);
});

test('unified copy block stays five rows and only final success uses diff plus',()=>{
 for(const f of Object.values(FLOWS))for(const frame of refinedFrames(f,{reveal:true})){
  const html=renderLiveType(f,LIVE_TYPE_STYLES.ab,frame);
  const lines=html.match(/<pre><code class="language-diff">([\s\S]*?)<\/code><\/pre>/)[1].split('\n');
  assert.equal((html.match(/<pre>/g)||[]).length,1);
  assert.equal(lines.length,5);
  assert.equal(lines.filter(l=>l.startsWith('+ ')).length,frame.done===5?1:0);
 }
});
test('lab cleans only its own screens and remembers tested vs selected across menus',async()=>{
 let handler,regexp,command,mid=10;const data={},calls=[],replies=[];let saves=0;
 registerLoadingGallery({command(n,f){command=f},action(r,f){regexp=r;handler=f}},{isAdmin:()=>true,data,saveData:async()=>{saves++},sleep:async()=>{},cleanup:true});
 const ctx={chat:{type:'private',id:123},from:{id:123},reply:async(text,extra)=>{const msg={message_id:++mid,reply_markup:extra.reply_markup};replies.push({text,extra,msg});return msg;},answerCbQuery:async()=>{},telegram:{callApi:async(method,payload)=>{calls.push({method,payload});return true;}}};
 const action=async(value,msg)=>handler({...ctx,callbackQuery:msg?{message:msg}:undefined,match:value.match(regexp)});
 await command(ctx);
 await action('lg:typelist:y',replies.at(-1).msg);
 await action('lg:typerun:y:ab',replies.at(-1).msg);
 assert.deepEqual(data.loadingLabTested['123'],['typerun:y:ab']);
 assert.equal((data.loadingLabSelections['123']||[]).length,0);
 await action('lg:typelist:y',replies.at(-1).msg);
 assert.ok(replies.at(-1).extra.reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='lg:typerun:y:ab'&&b.text.startsWith('✓ ')));
 await action('lg:pick:typerun:y:ab');
 await action('lg:typelist:y',replies.at(-1).msg);
 assert.ok(replies.at(-1).extra.reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='lg:typerun:y:ab'&&b.text.startsWith('★ ✓ ')));
 assert.equal(saves,2);
 const deleted=calls.filter(c=>c.method==='deleteMessage').map(c=>c.payload.message_id);
 assert.deepEqual([...new Set(deleted)],[11,12,13,14]);
});

test('final string keeps every action in one Python block and highlights only the final quoted line',()=>{
 for(const f of Object.values(FLOWS))for(const frame of refinedFrames(f,{reveal:true})){
  const html=renderLiveType(f,LIVE_TYPE_STYLES.x,frame);
  assert.equal((html.match(/<pre>/g)||[]).length,1);
  const lines=html.match(/<pre><code class="language-python">([\s\S]*?)<\/code><\/pre>/)[1].split('\n');
  assert.equal(lines.length,Math.max(frame.done,frame.running===null?0:frame.running+1));
  assert.equal(lines.filter(l=>l.startsWith('"')).length,frame.done===5?1:0);
  if(frame.done===5){
   assert.ok(lines.slice(0,4).every((line,i)=>line==='✓ '+f.steps[i]));
   assert.ok(lines[4].startsWith('"✓ ')&&lines[4].endsWith('"'));
  }
 }
});

test('active link only is blue; final entire list is one diff without emoji',()=>{
 for(const f of Object.values(FLOWS))for(const frame of refinedFrames(f,{reveal:true})){
  const html=renderLiveType(f,LIVE_TYPE_STYLES.w,frame);
  if(frame.done===5){
   assert.equal((html.match(/<pre>/g)||[]).length,1);
   assert.doesNotMatch(html,/<blockquote>|<a href=|✅/);
   const rows=html.match(/<pre><code class="language-diff">([\s\S]*?)<\/code><\/pre>/)[1].split('\n');
   assert.equal(rows.length,5);assert.equal(rows[4],'+ ✓ '+f.steps[4]);
  }else{
   const rows=html.match(/<blockquote>([\s\S]*?)<\/blockquote>/)[1].split('\n');
   assert.equal(rows.length,5);
   assert.equal((html.match(/<a href=/g)||[]).length,frame.running===null?0:1);
   for(let i=0;i<rows.length;i++)if(i===frame.running)assert.match(rows[i],/<a href=/);else assert.doesNotMatch(rows[i],/<a href=/);
   assert.doesNotMatch(html,/<pre>/);
  }
 }
});
test('all previously split action styles keep final result in the same single container',()=>{
 for(const f of Object.values(FLOWS))for(const key of ['t','u','v','w','x','y','z','aa']){
  const style=LIVE_TYPE_STYLES[key],frame=refinedFrames(f,{reveal:true}).at(-1);
  const rich=['t','z','aa'].includes(key);
  const html=rich?renderOuterBorder(f,style,frame).html:renderLiveType(f,style,frame);
  assert.ok((html.match(/<pre>/g)||[]).length<=1);
  assert.doesNotMatch(html,/<\/table><pre>|<\/pre>\s*<pre>|<\/blockquote>\s*<pre>/);
  if(['t','aa','y','w'].includes(key))assert.match(html,/✓/);
 }
});

test('right side variants keep marks aligned and final green within same diff block',()=>{
 for(const f of Object.values(FLOWS))for(const id of ['ac','ad','ae'])for(const fr of refinedFrames(f,{reveal:true})){
  const html=renderLiveType(f,LIVE_TYPE_STYLES[id],fr);
  assert.equal((html.match(/<pre>/g)||[]).length,1);
  const rows=html.match(/<pre><code class="language-diff">([\s\S]*?)<\/code><\/pre>/)[1].split('\n');
  assert.equal(rows.length,5);
  assert.equal(rows.filter(l=>l.startsWith('+ ')).length,fr.done===5?1:0);
  if(id==='ae')assert.equal(rows.filter(l=>l.startsWith('@@ ')).length,fr.running===null?0:1);
  if(id==='ac')assert.equal(new Set(rows.map(l=>l.length)).size,1);
 }
});

test('only explicitly Python styles use Python; native styles retain their original final containers',()=>{
 for(const f of Object.values(FLOWS))for(const [key,style] of Object.entries(LIVE_TYPE_STYLES)){
  const fr=refinedFrames(f,{reveal:true}).at(-1);
  const html=style.kind==='link'?JSON.stringify(renderOuterBorder(f,style,fr)):['outerBorder','outerCode','quoteCode','actionCell'].includes(style.kind)?renderOuterBorder(f,style,fr).html:renderLiveType(f,style,fr);
  assert.equal(/language-python/.test(html),['g','h','p','v','x'].includes(key),key);
  assert.ok((html.match(/<pre>/g)||[]).length<=1);
  if(['s','t','aa'].includes(key)){assert.match(html,/<table bordered>/);assert.doesNotMatch(html,/<pre>/);}
  if(['o','q'].includes(key))assert.match(html,/<blockquote>/);
  if(key==='y')assert.match(html,/<pre>┌/);
  if(['a','b','c','d','i','j','k','l'].includes(key))assert.doesNotMatch(html,/<pre>/);
 }
});
test('revised styles reset review once, preserve stars, cancelled markers and unchanged tests',async()=>{
 let handler,regex;const data={loadingLabTested:{'123':['typerun:y:a','typerun:y:e','typerun:y:ad']},loadingLabSelections:{'123':['typerun:y:a']},loadingLabCancelled:{'123':['typerun:y:y']}};
 const replies=[];let saves=0;
 registerLoadingGallery({command(){},action(r,f){regex=r;handler=f}},{isAdmin:()=>true,data,saveData:async()=>{saves++},sleep:async()=>{}});
 const ctx={chat:{type:'private',id:123},from:{id:123},reply:async(text,extra)=>{replies.push({text,extra});return {message_id:1}},answerCbQuery:async()=>{},telegram:{callApi:async()=>true}};
 const act=x=>handler({...ctx,match:x.match(regex)});
 await act('lg:typelist:y');const buttons=replies.at(-1).extra.reply_markup.inline_keyboard.flat();
 assert.deepEqual(data.loadingLabTested['123'],['typerun:y:e']);
 assert.deepEqual(data.loadingLabSelections['123'],['typerun:y:a']);
 assert.ok(buttons.some(b=>b.callback_data==='lg:typerun:y:a'&&b.text.startsWith('★ ○ ')));
 assert.ok(buttons.some(b=>b.callback_data==='lg:typerun:y:y'&&b.text.startsWith('✕ ')&&b.style==='danger'));
 assert.ok(buttons.some(b=>b.callback_data==='lg:typerun:y:e'&&b.text.startsWith('✓ ')));
 assert.ok(buttons.some(b=>b.callback_data==='lg:typerun:y:ad'&&b.text.startsWith('○ ')));
 await act('lg:typerun:y:a');await act('lg:typelist:y');
 assert.ok(data.loadingLabTested['123'].includes('typerun:y:a'));assert.equal(saves,2);
 await act('lg:typerun:y:y');assert.ok(!data.loadingLabCancelled['123'].includes('typerun:y:y'));assert.ok(data.loadingLabTested['123'].includes('typerun:y:y'));
});

test('outer code left spinner replaces action emoji and becomes a plain check',()=>{
 for(const f of Object.values(FLOWS)){
  const style=LIVE_TYPE_STYLES.t;
  for(const fr of refinedFrames(f,{reveal:true})){
   const rich=renderOuterBorder(f,style,fr).html;
   const plain=renderLiveType(f,style,fr);
   if(fr.done===5){
    assert.match(rich,/<table bordered>[\s\S]*✓ /);assert.doesNotMatch(rich,/<pre>/);
    continue;
   }
   const log=rich.match(/<code>([\s\S]*?)<\/code>/)[1].split('<br>').slice(2);
   const count=Math.max(fr.done,fr.running===null?0:fr.running+1);
   assert.equal(log.length,count);
   for(let i=0;i<count;i++){
    const chars=STEP_SPINNERS[style.spinner];
    const marker=i<fr.done?'✓':chars[fr.arc%chars.length];
    const label=i<fr.done?f.steps[i]:i===4?({y:'Confirming invitation status',c:'Finalizing connection',s:'Preparing stock results',o:'Preparing search results'}[Object.keys(FLOWS).find(k=>FLOWS[k]===f)]):f.steps[i];
    assert.equal(log[i],marker+' '+label);
   }
   assert.doesNotMatch(log.join('\n'),/\p{Extended_Pictographic}/u);
   assert.ok(plain.includes(log.at(-1)));
  }
 }
});
test('second review migration resets only revised outer code tested status',async()=>{
 let handler,regex;const data={loadingLabReviewVersions:{'123':1},loadingLabTested:{'123':['typerun:y:t','typerun:y:e','typerun:y:r']},loadingLabSelections:{'123':['typerun:y:t']}};
 registerLoadingGallery({command(){},action(r,f){regex=r;handler=f}},{isAdmin:()=>true,data,saveData:async()=>{},sleep:async()=>{}});
 const ctx={chat:{type:'private',id:123},from:{id:123},match:'lg:typelist:y'.match(regex),reply:async()=>({message_id:1}),answerCbQuery:async()=>{},telegram:{callApi:async()=>true}};
 await handler(ctx);
 assert.deepEqual(data.loadingLabTested['123'],['typerun:y:e','typerun:y:r']);
 assert.deepEqual(data.loadingLabSelections['123'],['typerun:y:t']);
 assert.equal(data.loadingLabReviewVersions['123'],11);
});

test('outer border keeps native cell, active blue link only and completed green button without code swap',()=>{
 for(const f of Object.values(FLOWS))for(const frame of refinedFrames(f,{reveal:true})){
  const {html}=renderOuterBorder(f,LIVE_TYPE_STYLES.s,frame);
  assert.equal((html.match(/<table bordered>/g)||[]).length,1);
  assert.equal((html.match(/<td>/g)||[]).length,1);
  assert.doesNotMatch(html,/<pre>|language-python|language-diff/);
  assert.equal((html.match(/<a href=/g)||[]).length,frame.running===null?0:1);
  assert.equal((html.match(/style="success"/g)||[]).length,frame.done===5?1:0);
  if(frame.done===5)assert.doesNotMatch(renderOuterBorder(f,LIVE_TYPE_STYLES.s,frame,{statusInCell:false}).html,/<tg-button/);
 }
});
test('third review migration resets native changes only and keeps selections',async()=>{
 let handler,regex;const data={loadingLabReviewVersions:{'123':2},loadingLabTested:{'123':['typerun:y:s','typerun:y:a','typerun:y:x','typerun:y:ad']},loadingLabSelections:{'123':['typerun:y:s','typerun:y:x']}};
 registerLoadingGallery({command(){},action(r,f){regex=r;handler=f}},{isAdmin:()=>true,data,saveData:async()=>{},sleep:async()=>{}});
 const ctx={chat:{type:'private',id:123},from:{id:123},match:'lg:typelist:y'.match(regex),reply:async()=>({message_id:1}),answerCbQuery:async()=>{},telegram:{callApi:async()=>true}};
 await handler(ctx);
 assert.deepEqual(data.loadingLabTested['123'],['typerun:y:x','typerun:y:ad']);
 assert.deepEqual(data.loadingLabSelections['123'],['typerun:y:s','typerun:y:x']);
});

test('priority shortlist ranks up to five, reorders, preserves selection and removes independently',async()=>{
 let handler,regex;const data={},replies=[],answers=[];let writes=0;
 registerLoadingGallery({command(){},action(r,f){regex=r;handler=f}},{isAdmin:()=>true,data,saveData:async()=>{writes++},sleep:async()=>{}});
 const ctx={chat:{type:'private',id:123},from:{id:123},reply:async(text,extra)=>{replies.push({text,extra});return {message_id:1}},answerCbQuery:async(text)=>answers.push(text),telegram:{callApi:async()=>true}};
 const act=x=>handler({...ctx,match:x.match(regex)});
 const ids=['a','b','c','d','e','f'].map(x=>'typerun:y:'+x);
 for(const id of ids)await act('lg:rank:'+id);
 assert.deepEqual(data.loadingLabPriority['123'],ids.slice(0,5));
 assert.deepEqual(data.loadingLabSelections['123'],ids.slice(0,5));
 assert.match(answers.at(-1),/full/);
 await act('lg:rankup:'+ids[2]);
 assert.deepEqual(data.loadingLabPriority['123'],[ids[0],ids[2],ids[1],ids[3],ids[4]]);
 await act('lg:priority');assert.match(replies.at(-1).text,/★★ #1/);
 await act('lg:typelist:y');
 const ranked=replies.at(-1).extra.reply_markup.inline_keyboard.flat().filter(b=>b.callback_data.startsWith('lg:typerun:')).slice(0,5);
 assert.deepEqual(ranked.map(b=>b.callback_data.slice(3)),data.loadingLabPriority['123']);
 assert.ok(ranked[0].text.startsWith('★★1 '));
 await act('lg:unrank:'+ids[2]);assert.ok(data.loadingLabSelections['123'].includes(ids[2]));
 await act('lg:pick:'+ids[0]);assert.ok(!data.loadingLabPriority['123'].includes(ids[0]));
 assert.ok(!data.loadingLabSelections['123'].includes(ids[0]));assert.equal(writes,8);
});
test('fourth review migration resets blue link only and preserves rankings',async()=>{
 let handler,regex;const data={loadingLabReviewVersions:{'123':3},loadingLabTested:{'123':['typerun:y:j','typerun:y:s']},loadingLabSelections:{'123':['typerun:y:j']},loadingLabPriority:{'123':['typerun:y:j']}};
 registerLoadingGallery({command(){},action(r,f){regex=r;handler=f}},{isAdmin:()=>true,data,saveData:async()=>{},sleep:async()=>{}});
 const ctx={chat:{type:'private',id:123},from:{id:123},match:'lg:typelist:y'.match(regex),reply:async()=>({message_id:1}),answerCbQuery:async()=>{},telegram:{callApi:async()=>true}};
 await handler(ctx);
 assert.deepEqual(data.loadingLabTested['123'],['typerun:y:s']);assert.deepEqual(data.loadingLabPriority['123'],['typerun:y:j']);assert.equal(data.loadingLabReviewVersions['123'],11);
});

test('italic action cell has one border and envelope final without monospace',()=>{
 for(const f of Object.values(FLOWS))for(const fr of refinedFrames(f,{reveal:true})){
  const {html}=renderOuterBorder(f,LIVE_TYPE_STYLES.aa,fr);
  const cell=html.match(/<td>([\s\S]*?)<\/td>/)[1];
  assert.doesNotMatch(cell,/<code>|<pre>/);
  assert.match(cell,/<i>/);
  assert.equal((cell.match(/📩/g)||[]).length,fr.done===5?1:0);
  if(fr.done===5)assert.ok(cell.endsWith('📩 <i>'+f.steps.at(-1)+'</i>'));
 }
});

test('timing uses actual elapsed clock and completed step durations freeze',()=>{
 const {stepTimer}=require('../lib/loading-gallery');let now=1000;const stamp=stepTimer(()=>now);
 assert.deepEqual(stamp({done:0,running:0}).timing,{total:0,steps:[0]});
 now=1850;assert.deepEqual(stamp({done:0,running:0}).timing,{total:850,steps:[850]});
 now=2700;assert.deepEqual(stamp({done:1,running:null}).timing,{total:1700,steps:[1700]});
 now=3050;assert.deepEqual(stamp({done:1,running:1}).timing,{total:2050,steps:[1700,0]});
 now=3900;const frame=stamp({done:1,running:1,arc:2});
 assert.deepEqual(frame.timing,{total:2900,steps:[1700,850]});
 const {blocks}=renderOuterBorder(FLOWS.y,LIVE_TYPE_STYLES.j,frame);
 assert.equal(blocks[0].cells[0][0].text.at(-1).text,'◷ 2.9s');
 assert.deepEqual(blocks[0].cells[1][0].text.filter(x=>x.type==='superscript'&&x.text.endsWith('s')).map(x=>x.text),['1.7s','0.8s']);
});
test('timed completed style has a safe inline fallback without losing its border or timers',()=>{
 const f=FLOWS.y,frame={...refinedFrames(f,{reveal:true}).at(-1),timing:{total:10000,steps:[1700,1700,1700,1700,1800]}};
 const {blocks}=renderOuterBorder(f,LIVE_TYPE_STYLES.j,frame,{statusInCell:false});
 assert.equal(blocks[0].is_bordered,true);assert.equal(blocks[0].cells[0][0].text.at(-1).text,'◷ 10.0s');
 assert.ok(blocks[0].cells[0][0].text.some(x=>x.type==='bold'&&x.text==='✓ Completed'));
 assert.equal(blocks[0].cells[1][0].text.at(-1).text,'1.8s');
});
test('priority link demo restores two-row border, small inline timers and open arc status spinner',()=>{
 for(const frame of refinedFrames(FLOWS.y,{reveal:true})){
  const {blocks}=renderOuterBorder(FLOWS.y,LIVE_TYPE_STYLES.j,frame);
  const table=blocks[0],header=table.cells[0][0].text,actions=table.cells[1][0].text;
  assert.equal(table.is_bordered,true);assert.equal(table.cells.length,2);
  assert.ok(table.cells.every(row=>row.length===1));
  assert.ok(header.at(-1).text.startsWith('◷ '));
  assert.equal(header.at(-1).type,'superscript');
  for(const x of actions.filter(x=>x.type==='superscript'))assert.doesNotMatch(x.text,/◷|⏱/);
  if(frame.running!==null){
   assert.ok(header.some(x=>x.type==='superscript'&&x.text==='Running step '+(frame.running+1)+'/5'));
   assert.ok(actions.includes(STEP_SPINNERS.clockwise[frame.arc%STEP_SPINNERS.clockwise.length]+' '));
  }
 }
});

test('priority style keeps spacious frame, separate status and measured small timer padding',()=>{
 for(const f of Object.values(FLOWS))for(const fr of refinedFrames(f,{reveal:true})){
  const frame={...fr,timing:{total:15300,steps:[3400,2300,2300,2400,2400]}};
  const table=renderOuterBorder(f,LIVE_TYPE_STYLES.j,frame).blocks[0];
  const header=table.cells[0][0].text,actions=table.cells[1][0].text;
  const count=Math.max(fr.done,fr.running===null?0:fr.running+1);
  assert.equal(table.is_bordered,true);assert.equal(table.is_compact,undefined);
  assert.equal(table.cells.length,2);assert.ok(table.cells.every(row=>row.length===1));
  assert.ok(header.includes('\n\n'));
  assert.equal(actions.filter(x=>x==='\n').length,count-1);
  assert.equal(actions.filter(x=>x.type==='superscript'&&x.text==='\u00a0').length,0);
  assert.equal(actions.filter(x=>x.type==='superscript'&&x.text.endsWith('s')).length,count);
  assert.equal(header.at(-1).text,'◷ 15.3s');
  assert.match(header.at(-2),/^[   ]+$/);
  for(let k=0;k<actions.length;k++)if(actions[k]?.type==='superscript'&&actions[k].text.endsWith('s'))assert.match(actions[k-1],/^[   ]+$/);
  if(fr.done!==5)assert.ok(header.some(x=>x.type==='superscript'&&x.text.includes('Running step')));
 }
});

test('priority action labels have stronger two-word bold emphasis and no extra blank rows',()=>{
 const f=FLOWS.y,frame=refinedFrames(f,{reveal:true}).at(-1);
 const {cells}=renderOuterBorder(f,LIVE_TYPE_STYLES.j,frame).blocks[0];
 const actions=cells[1][0].text;
 assert.deepEqual(actions.filter(x=>x.type==='bold').map(x=>x.text),['Checking invitation','Connecting to','Submitting sample','Verifying invitation','Invitation successfully sent']);
 assert.equal(actions.filter(x=>x==='\n').length,4);
 assert.equal(actions.filter(x=>x.type==='italic').length,0);
});
