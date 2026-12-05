'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {registerWidgetDemo}=require('../lib/widget-demo');
function harness({admin=true,type='private',topics=true,fail=''}={}){
 const commands={},actions=[],calls=[],replies=[],answers=[];
 registerWidgetDemo({command(n,f){commands[n]=f},action(r,f){actions.push([r,f])}},{isAdmin:()=>admin});
 const ctx={chat:{type,id:12345},from:{id:12345},callbackQuery:{id:'demo-query'},reply:async(...v)=>{replies.push(v);},answerCbQuery:async v=>answers.push(v),telegram:{callApi:async(method,payload)=>{calls.push({method,payload});if(method===fail)throw {response:{error_code:400,description:'Bad Request: demo refused'}};if(method==='getMe')return {has_topics_enabled:topics,has_topic_sidebar:false,allows_users_to_create_topics:false};if(method==='createForumTopic')return {message_thread_id:81};if(method==='sendMessage')return payload.ephemeral_message_parameters?{message_id:0,ephemeral_message_id:4}:{message_id:82};return true;}}};
 async function action(data){const entry=actions.find(([r])=>r.test(data));ctx.match=data.match(entry[0]);await entry[1](ctx);}
 return {commands,ctx,calls,replies,answers,action};
}
test('new feature lab restricts demos to admin private chat',async()=>{for(const options of [{admin:false},{type:'group'}]){const h=harness(options);for(const n of ['apidemo','quotedemo','ephemeraldemo','topicdemo'])await h.commands[n](h.ctx);await h.action('uilab:ephemeral');await h.action('uilab:topic:create');assert.equal(h.calls.length,0);assert.equal(h.replies.length,0);}});
test('quote demo sends nested table through real rich-message API shape',async()=>{const h=harness();await h.commands.quotedemo(h.ctx);assert.equal(h.calls[0].method,'sendRichMessage');assert.match(h.calls[0].payload.rich_message.html,/<blockquote expandable>[\s\S]*?<table bordered compact>/);});
test('ephemeral test binds the current callback to a synthetic reply',async()=>{const h=harness();await h.action('uilab:ephemeral');assert.equal(h.calls[0].method,'sendMessage');assert.deepEqual(h.calls[0].payload.ephemeral_message_parameters,{callback_query_id:'demo-query'});assert.match(h.answers[0],/accepted/);});
test('topic status read-only; disabled mode never mutates global settings or creates topics',async()=>{const h=harness({topics:false});await h.commands.topicdemo(h.ctx);await h.action('uilab:topic:create');assert.deepEqual(h.calls.map(x=>x.method),['getMe','getMe']);});
test('topic create only once, cleanup deletes only the recorded test topic',async()=>{const h=harness();await h.action('uilab:topic:cleanup');assert.equal(h.calls.length,0);await h.action('uilab:topic:create');await h.action('uilab:topic:create');await h.action('uilab:topic:cleanup');assert.deepEqual(h.calls.map(x=>x.method),['getMe','createForumTopic','sendMessage','deleteForumTopic']);assert.deepEqual(h.calls[3].payload,{chat_id:12345,message_thread_id:81});});
test('failed Telegram API call reports actual sanitized error',async()=>{const h=harness({fail:'sendRichMessage'});await h.commands.quotedemo(h.ctx);assert.match(h.replies[0][0],/400 — Bad Request: demo refused/);});
