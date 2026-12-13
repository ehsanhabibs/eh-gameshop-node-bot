'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),m=require('../lib/customer-menu'),a=require('../lib/reseller-access');
test('all customer keyboard buttons have authenticated deep links, including former resellers',async()=>{
 const data={resellers:{'2':{active:true,creditAuthorized:false},'3':{active:true,creditAuthorized:true}}};
 const handler=m.middleware({data,isAdmin:c=>c.from.id===4,baseUrl:()=> 'https://example.com/portal.html?v=1',clearFlow:()=>{}});
 for(const id of [1,2])for(const row of a.customerRows())for(const button of row){
  let result,delegated=false;
  await handler({from:{id},chat:{type:'private'},message:{text:button.text},reply:async(title,opts)=>{result=opts.reply_markup.inline_keyboard[0][0]}},()=>{delegated=true;});
  assert.equal(delegated,false);assert.equal(new URL(result.web_app.url).searchParams.get('open'),m.routeFor(button.text).open);
  assert.equal(new URL(result.web_app.url).searchParams.get('v'),'1');
 }
 for(const id of [3,4]){
  let delegated=false;await handler({from:{id},chat:{type:'private'},message:{text:'📦 MY ORDERS'},reply:()=>assert.fail('must delegate')},()=>{delegated=true});assert.ok(delegated);
 }
});
test('invalid base URL produces a visible error, no silent button failure',async()=>{
 const handler=m.middleware({data:{},isAdmin:()=>false,baseUrl:()=>''});
 let message;await handler({from:{id:1},chat:{type:'private'},message:{text:'🆘 SUPPORT'},reply:async t=>{message=t}},()=>assert.fail('must handle'));assert.match(message,/unavailable/);
});

test('customer keyboard removes stale keyboard and always sends customer buttons',async()=>{
 const calls=[];await m.sendHome(async(text,extra)=>{calls.push({text,extra});return {message_id:2}},{formerReseller:true,baseUrl:'https://example.com/portal.html',logger:{warn(){}}});
 assert.equal(calls[0].extra.reply_markup.remove_keyboard,true);
 assert.match(calls[2].text,/CUSTOMER MENU/);
 assert.match(calls[2].text,/Reseller access is disabled/);
 assert.equal(calls[2].extra.reply_markup.inline_keyboard.flat().length,5);
 assert.deepEqual(calls[1].extra.reply_markup.keyboard,a.customerRows());
 assert.equal(calls[1].extra.reply_markup.is_persistent,true);
});
test('customer keyboard retries without style if Telegram rejects styled buttons',async()=>{
 const calls=[];await m.sendHome(async(text,extra)=>{calls.push(extra);if(calls.length<=2)throw Error('simulated Telegram rejection');return {}},{baseUrl:'https://example.com/portal.html',logger:{warn(){}}});
 assert.equal(calls.length,4);
 assert.deepEqual(calls[2].reply_markup.keyboard,a.customerRows().map(row=>row.map(b=>({text:b.text}))));
});

test('inline customer menu works even when both reply-keyboard sends fail',async()=>{
 const calls=[];await m.sendHome(async(text,extra)=>{calls.push(extra);if(extra.reply_markup?.keyboard)throw Error('reply keyboard unavailable');return {message_id:9};},{baseUrl:'https://example.com/portal.html?v=1',logger:{warn(){}}});
 const inline=calls.at(-1).reply_markup.inline_keyboard.flat();
 assert.equal(inline.length,5);
 assert.deepEqual(inline.map(b=>new URL(b.web_app.url).searchParams.get('open')),['shop','freefire','orders','search','support']);
});

test('legacy search button and new Unicode search label resolve the same authenticated route',()=>{assert.deepEqual(m.routeFor('🔎 ORDER SEARCH'),m.routeFor('⌕ ORDER SEARCH'));assert.equal(m.routeFor('⌕ ORDER SEARCH').open,'search');});
