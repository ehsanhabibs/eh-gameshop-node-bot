'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {loadingHtml,withLoading}=require('../lib/live-operation-feedback');
test('fast operations do not send loading messages or delay completion',async()=>{
 let calls=0;const ctx={chat:{id:1},telegram:{callApi:async()=>{calls++;}}};
 assert.equal(await withLoading(ctx,'CHECKING',async()=>42,{delayMs:10}),42);assert.equal(calls,0);
});
test('slow work displays honest loading feedback and cleans it up on success or failure',async()=>{
 for(const fail of [false,true]){
  const calls=[],ctx={chat:{id:1},telegram:{callApi:async(method,body)=>{calls.push([method,body]);return {message_id:2};},deleteMessage:async(...args)=>{calls.push(['deleteMessage',args]);}}};
  const work=()=>new Promise((resolve,reject)=>setTimeout(()=>fail?reject(Error('failed')):resolve(42),20));
  const result=withLoading(ctx,'SUBMITTING PAYMENT',work,{delayMs:0});
  if(fail)await assert.rejects(result,/failed/);else assert.equal(await result,42);
  assert.equal(calls[0][0],'sendRichMessage');assert.match(calls[0][1].rich_message.html,/SUBMITTING PAYMENT/);assert.equal(calls[1][0],'deleteMessage');
 }
 assert.doesNotMatch(loadingHtml('SUBMITTING PAYMENT'),/100%|VERIFIED|DELIVERED/);
});
