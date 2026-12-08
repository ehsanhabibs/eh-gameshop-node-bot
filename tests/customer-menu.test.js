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
