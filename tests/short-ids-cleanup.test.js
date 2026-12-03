'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {shortId,newOrderId,newYoutubeRequestId,isYoutubeRequestId}=require('../lib/short-ids');
const {afterHandled,installInputCleanup}=require('../lib/input-cleanup');
test('New IDs are compact, existing IDs and ledger references preserved, collisions retried',()=>{
 const d={orders:[{id:'EH-OLD123'},{id:'EHG-AAAA'}],youtubeRequests:[{id:'YT-legacy'},{id:'YTP-0000'}],ledger:[{orderId:'EHG-BBBB'}]};
 const before=JSON.stringify(d);
 let n=0;assert.equal(shortId(d,'EHG','ABCD',4,()=>Math.floor(n++/4)%4),'EHG-CCCC');
 assert.equal(JSON.stringify(d),before);
 assert.match(newOrderId(d),/^EHG-\d{4}$/);
 assert.match(newYoutubeRequestId(d),/^YT\d{4}$/);
 assert.ok(isYoutubeRequestId('YT4837'));assert.ok(isYoutubeRequestId('YT-legacy'));assert.ok(isYoutubeRequestId('YTP-1234'));assert.equal(isYoutubeRequestId('EHG-1234'),false);
});
test('Command cleanup occurs after handler, skips ordinary delegated input, errors, and groups',async()=>{
 const calls=[],ctx={chat:{type:'private',id:1},from:{id:1},message:{text:'/payment',message_id:9},telegram:{deleteMessage:async(a,b)=>calls.push('delete:'+a+':'+b)}};
 await afterHandled(async()=>{calls.push('action')})(ctx);assert.deepEqual(calls,['action','delete:1:9']);
 calls.length=0;await afterHandled(async(c,next)=>next())(ctx,async()=>calls.push('next'));assert.deepEqual(calls,['next']);
 calls.length=0;await assert.rejects(()=>afterHandled(async()=>{throw Error('failed')})(ctx));assert.equal(calls.length,0);
 await afterHandled(async()=>calls.push('group'))({...ctx,chat:{id:1,type:'group'}});assert.deepEqual(calls,['group']);
});
