'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {paymentCard,sendPaymentCard,paymentNumbers}=require('../lib/v1216-corrections');
test('stacked payment card highlights method headings and copies only each configured number',()=>{
 const numbers=paymentNumbers({BKASH_NUMBER:' 01700000000 ',NAGAD_NUMBER:'01800000000',ROCKET_NUMBER:'019000000000'});
 const card=paymentCard(numbers);
 const copy=[...card.html.matchAll(/<tg-button type="copy_text" text="([^"]+)">([^<]+)<\/tg-button>/g)].map(m=>[m[1],m[2]]);
 assert.deepEqual(copy,Object.values(numbers).map(n=>[n,n]));
 assert.deepEqual(card.keyboard.map(r=>r[0].copy_text.text),Object.values(numbers));
 assert.doesNotMatch(card.html,/<table\b|<pre\b|language-diff|language-json/);
 assert.deepEqual([...card.html.matchAll(/<mark>([^<]+)<\/mark>/g)].map(m=>m[1]),Object.keys(numbers));
 assert.equal((card.html.match(/<tg-button-row>/g)||[]).length,3);
 for(const n of Object.values(numbers))assert.ok(![...card.html.matchAll(/<mark>([^<]+)<\/mark>/g)].some(m=>m[1].includes(n)));
 assert.ok(!paymentCard({bKash:'01700000000'}).html.includes('Rocket'));
 assert.equal(paymentCard({}).keyboard.length,0);
 assert.ok(paymentCard({bKash:'<x>&"'}).html.includes('&lt;x&gt;&amp;&quot;'));
});
test('payment card uses rich message and falls back to number-only native copy buttons',async()=>{
 const calls=[],ctx={chat:{id:42},telegram:{callApi:async(...a)=>{calls.push(a);return {message_id:1}}},reply:async(...a)=>{calls.push(a);return {message_id:2}}};
 const n={bKash:'01700000000',Nagad:'01800000000'};
 await sendPaymentCard(ctx,n);assert.equal(calls[0][0],'sendRichMessage');assert.equal(calls[0][1].chat_id,42);
 ctx.telegram.callApi=async()=>{throw Error('unsupported')};await sendPaymentCard(ctx,n);
 assert.deepEqual(calls[1][1].reply_markup.inline_keyboard.map(r=>r[0].copy_text.text),Object.values(n));
});
