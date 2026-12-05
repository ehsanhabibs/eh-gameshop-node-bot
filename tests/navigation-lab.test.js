'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {inlineResults,registerNavigationLab}=require('../lib/navigation-lab');
test('inline results are public-safe synthetic products with matching search and a demo notice',()=>{const rows=inlineResults('prime','EH360_BOT');assert.equal(rows.length,1);assert.equal(rows[0].type,'article');assert.match(rows[0].input_message_content.message_text,/not a live quotation/);assert.equal(inlineResults('unknown','EH360_BOT').length,0);assert.equal(inlineResults('','EH360_BOT').length,3);});
function harness(admin=true){
 const cmds={},actions=[],handlers={},calls=[],replies=[],data={settings:{}};
 let tid=80;
 registerNavigationLab({command(n,f){cmds[n]=f},on(n,f){handlers[n]=f},action(r,f){actions.push([r,f])}},{isAdmin:()=>admin,data,saveData:async()=>{}});
 const ctx={chat:{id:12345,type:'private'},from:{id:12345},botInfo:{username:'EH360_BOT'},inlineQuery:{id:'i1',query:'prime'},reply:async(...v)=>replies.push(v),answerCbQuery:async()=>{},telegram:{callApi:async(method,payload)=>{calls.push({method,payload});if(method==='getMe')return {username:'EH360_BOT',supports_inline_queries:true,has_topics_enabled:true,has_topic_sidebar:true};if(method==='createForumTopic')return {message_thread_id:++tid};return true;}}};
 const action=async s=>{const [r,f]=actions.find(([r])=>r.test(s));ctx.match=s.match(r);await f(ctx)};
 return {cmds,handlers,ctx,calls,replies,data,action};
}
test('inline query handler uses private zero-cache results and excludes unauthorized users',async()=>{for(const admin of [true,false]){const h=harness(admin);await h.handlers.inline_query(h.ctx);assert.equal(h.calls[0].method,'answerInlineQuery');assert.equal(h.calls[0].payload.results.length,admin?1:0);assert.equal(h.calls[0].payload.is_personal,true);assert.equal(h.calls[0].payload.cache_time,0);}});
test('sidebar demo creates three separate topic threads, links and cleanup records; repeated create does not duplicate',async()=>{const h=harness();await h.action('navlab:create');await h.action('navlab:create');assert.equal(h.calls.filter(x=>x.method==='createForumTopic').length,3);assert.deepEqual(h.calls.filter(x=>x.method==='sendMessage').map(x=>x.payload.message_thread_id),[81,82,83]);assert.equal(h.data.settings.navigationLabTopics['12345'].length,3);assert.equal(h.replies.at(-1)[1].reply_markup.inline_keyboard[0][0].url,'https://t.me/EH360_BOT/81');await h.action('navlab:ask_remove');assert.equal(h.calls.filter(x=>x.method==='deleteForumTopic').length,0);await h.action('navlab:remove');assert.deepEqual(h.calls.filter(x=>x.method==='deleteForumTopic').map(x=>x.payload.message_thread_id),[81,82,83]);assert.equal(h.data.settings.navigationLabTopics['12345'].length,0);});
test('nonadmin cannot create demo topics',async()=>{const h=harness(false);await h.action('navlab:create');assert.equal(h.calls.length,0);});
