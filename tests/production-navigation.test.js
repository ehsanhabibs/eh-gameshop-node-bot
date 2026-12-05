'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {TOPICS,inlinePage,createAdminTopics,registerProductionNavigation}=require('../lib/production-navigation');
const products=[{id:'p1',name:'Amazon Prime',package:'1 Month',price:80,active:true,logo:'/assets/prime-video.png',specialPrices:{abc:10},password:'secret'},{id:'p2',name:'Crunchyroll',price:100,active:false},{id:'p3',name:'Netflix',price:0,active:true},{id:'p4',name:'YouTube Premium',price:150,active:true}];
test('public inline result uses only active catalogue price and safe public thumbnail',()=>{
 const page=inlinePage(products,'prime video','','EH360_BOT','https://example.com/portal.html');
 assert.equal(page.results.length,1);assert.equal(page.results[0].description,'Price ৳80 · EH Gameshop');
 assert.equal(page.results[0].thumbnail_url,'https://example.com/assets/prime-video.png');
 assert.doesNotMatch(JSON.stringify(page),/specialPrices|secret|Demo price/);
 assert.equal(inlinePage(products,'crunchy','','EH360_BOT','').results.length,0);
 assert.equal(inlinePage(products,'','','EH360_BOT','').results.length,2);
});
test('pagination returns remaining products and no unsafe logo URLs',()=>{
 const rows=Array.from({length:27},(_,i)=>({id:i,name:'Product '+i,price:20,logo:'/private/secret.png'}));
 const a=inlinePage(rows,'','','EH360_BOT','https://example.com');assert.equal(a.results.length,25);assert.equal(a.next_offset,'25');
 const b=inlinePage(rows,'',a.next_offset,'EH360_BOT','https://example.com');assert.equal(b.results.length,2);assert.equal(b.next_offset,'');assert.ok(b.results.every(x=>!x.thumbnail_url));
});
function harness({enabled=true,error=null}={}){
 const data={settings:{}},calls=[],writes=[];let tid=100;
 const telegram={callApi:async(method,payload)=>{calls.push({method,payload});if(method==='getMe')return {has_topics_enabled:enabled,has_topic_sidebar:enabled,supports_inline_queries:true,username:'EH360_BOT'};if(method==='createForumTopic')return {message_thread_id:++tid};return {message_id:2,chat:{id:payload.chat_id}};},sendMessage:async(id,text,extra)=>{calls.push({method:'sendMessage',id,text,extra});if(error&&extra.message_thread_id)throw error;return {message_id:1,chat:{id}};}};
 const adminIds=new Set(['12345']),saveData=async opts=>writes.push(opts),router=createAdminTopics({data,saveData,adminIds});
 return {data,calls,writes,telegram,adminIds,saveData,router};
}
test('production topics are persisted exactly once per admin; route only to authorized admin threads',async()=>{
 const h=harness();await h.router.setup(h.telegram,12345);await h.router.setup(h.telegram,12345);
 assert.equal(h.calls.filter(c=>c.method==='createForumTopic').length,TOPICS.length);
 assert.equal(h.writes.length,TOPICS.length);assert.ok(h.writes.every(x=>x.strict));
 const tg=h.router.telegram('expiry',h.telegram);await tg.sendMessage(12345,'expiry',{parse_mode:'HTML'});await tg.sendMessage(54321,'customer',{});
 const sends=h.calls.filter(c=>c.method==='sendMessage');assert.equal(sends[0].extra.message_thread_id,h.router.thread(12345,'expiry'));assert.equal(sends[1].extra.message_thread_id,undefined);
 assert.equal(h.router.links(12345,'EH360_BOT').length,TOPICS.length);
 await assert.rejects(()=>h.router.setup(h.telegram,54321),/Admin only/);
});
test('topic mode off does not mutate bot-wide settings or create topics',async()=>{const h=harness({enabled:false});assert.equal((await h.router.setup(h.telegram,12345)).off,true);assert.deepEqual(h.calls.map(x=>x.method),['getMe']);assert.equal(h.writes.length,0);});
test('explicit invalid thread falls back, uncertain network failure never causes second send',async()=>{
 for(const [error,success] of [[{response:{error_code:400,description:'Bad Request: message thread not found'}},true],[Error('network timeout'),false]]){
  const h=harness({error});await h.router.setup(h.telegram,12345);const send=()=>h.router.telegram('orders',h.telegram).sendMessage(12345,'order',{});
  if(success)await send();else await assert.rejects(send);
  const sends=h.calls.filter(c=>c.method==='sendMessage');assert.equal(sends.length,success?2:1);
  if(success)assert.equal(sends[1].extra.message_thread_id,undefined);
 }
});
test('production inline is usable by ordinary users while admin sidebar commands remain protected',async()=>{
 const h=harness(),cmds={},events={};registerProductionNavigation({command(n,f){cmds[n]=f},on(n,f){events[n]=f},action(){}},{data:h.data,saveData:h.saveData,adminIds:h.adminIds,isAdmin:()=>false,getCatalog:()=>products,baseUrl:()=>''});
 const ctx={from:{id:54321},chat:{type:'private',id:54321},inlineQuery:{id:'q1',query:'prime'},botInfo:{username:'EH360_BOT'},telegram:h.telegram,reply:async()=>{}};
 await events.inline_query(ctx);assert.equal(h.calls.at(-1).method,'answerInlineQuery');assert.equal(h.calls.at(-1).payload.results.length,1);await cmds.sidebar(ctx);assert.equal(h.calls.length,1);
});
