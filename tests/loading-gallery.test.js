'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {FLOWS,SPINNERS,BARS,renderProgress,renderLoading,registerLoadingGallery}=require('../lib/loading-gallery');
function harness(admin=true){
 const commands={},actions=[],replies=[],calls=[];let mid=0;
 registerLoadingGallery({command(n,f){commands[n]=f},action(r,f){actions.push([r,f])}},{isAdmin:()=>admin,sleep:async()=>{},baseUrl:()=>'https://example.com/portal.html'});
 const ctx={from:{id:12345},chat:{id:12345,type:'private'},message:{message_thread_id:8},reply:async(text,extra)=>{replies.push({text,extra});return {message_id:++mid}},answerCbQuery:async()=>{},telegram:{sendPhoto:async(id,photo,extra)=>{calls.push({method:'sendPhoto',id,photo,extra});return true;},callApi:async(method,payload)=>{calls.push({method,payload});return true;}}};
 const action=async s=>{const [r,f]=actions.find(([r])=>r.test(s));ctx.match=s.match(r);await f(ctx)};
 return {commands,ctx,action,replies,calls};
}
test('every spinner and bar is bounded, table-free and reaches completion',()=>{assert.equal(SPINNERS.length,10);assert.equal(BARS.length,11);for(const f of Object.values(FLOWS)){for(const b of BARS){assert.match(renderProgress(f,b,0),/0%/);assert.match(renderProgress(f,b,5),/100%/);assert.doesNotMatch(renderProgress(f,b,2),/<table|<tr|<td/);}for(const s of SPINNERS){assert.match(renderLoading(f,s,0),/Sample loading/);assert.match(renderLoading(f,s,10,true),/Completed/);}}});
test('one menu offers flows and all styles, includes blue and green emoji and safe color tests',async()=>{const h=harness();await h.commands.loadinglab(h.ctx);assert.equal(h.replies[0].extra.reply_markup.inline_keyboard.flat().length,6);await h.action('lg:list:y:p');const buttons=h.replies.at(-1).extra.reply_markup.inline_keyboard.flat();assert.ok(buttons.some(b=>b.text.includes('Blue emoji')));assert.ok(buttons.some(b=>b.text.includes('Green emoji')));await h.action('lg:colors');assert.match(h.replies.at(-1).text,/language-diff/);});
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
