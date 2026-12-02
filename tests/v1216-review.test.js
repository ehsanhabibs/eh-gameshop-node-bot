'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {isMenuInput,paymentNumbers,paymentInstructions,syncDueMessages}=require('../lib/v1216-corrections');
const {createScreenCleanup}=require('../lib/screen-cleanup');
const {html,validateWidget}=require('../lib/widget-demo');

test('menu cancellation is case-insensitive and covers registered persistent labels',()=>{
 const labels=new Set(['🤝 RESELLER MANAGEMENT','🛒 ORDER NOW','📦 STOCK CENTER']);
 assert.equal(isMenuInput('🤝 Reseller Management',labels),true);
 assert.equal(isMenuInput('🛒 ORDER NOW',labels),true);
 assert.equal(isMenuInput('/start',labels),true);
 assert.equal(isMenuInput('Rate 1',labels),false);
 assert.equal(isMenuInput('123456789',labels),false);
});
test('payment numbers are shared and missing methods are empty',()=>{
 const numbers=paymentNumbers({BKASH_NUMBER:' 01700000000 '});
 assert.deepEqual(numbers,{bKash:'01700000000',Nagad:'',Rocket:''});
 const prompt=paymentInstructions('bKash',numbers.bKash,150);
 assert.match(prompt,/01700000000/);
 assert.match(prompt,/150\.00/);
 assert.match(prompt,/Transaction ID/);
});
test('confirmation is sent before pending deletion; retry does not duplicate receipt',async()=>{
 const request={id:'DCR-test',status:'Confirmed',resellerId:'1',telegramMessages:[{chatId:'1',messageId:10,kind:'reseller_due_status'},{chatId:'2',messageId:20,kind:'admin_due_review'}]};
 const calls=[];
 const telegram={callApi:async(method,payload)=>{calls.push([method,payload]);return method==='sendRichMessage'?{chat:{id:1},message_id:11}:true;}};
 const args={request,telegram,save:async()=>{},renderReseller:()=>'<p>Confirmed</p>',render:()=>({rich:true,rich_message:{html:'<p>Confirmed</p>'}})};
 await syncDueMessages(args);await syncDueMessages(args);
 assert.equal(calls.filter(([m])=>m==='sendRichMessage').length,1);
 assert.equal(calls[0][0],'sendRichMessage');
 assert.equal(calls[1][0],'deleteMessage');
 assert.equal(calls[1][1].message_id,10);
 assert.ok(request.telegramMessages.some(x=>x.kind==='reseller_due_confirmed'&&x.messageId===11));
});
test('failed confirmation send keeps pending receipt',async()=>{
 const request={id:'DCR-test',status:'Confirmed',resellerId:'1',telegramMessages:[{chatId:'1',messageId:10,kind:'reseller_due_status'}]};
 let deletes=0;
 await syncDueMessages({request,telegram:{callApi:async(method)=>{if(method==='sendRichMessage')throw Error('offline');if(method==='deleteMessage')deletes++;}},save:async()=>{},renderReseller:()=>'<p>Confirmed</p>'});
 assert.equal(deletes,0);assert.equal(request.telegramMessages[0].messageId,10);
});
test('preview refresh preserves same-screen editing and replaces stale preview after other menu',async()=>{
 const store={},calls=[];let id=100;
 class Telegram{async callApi(method,payload){calls.push([method,payload]);return method==='sendRichMessage'?{message_id:++id,chat:{id:1}}:{message_id:payload.message_id,chat:{id:1}};}}
 const cleanup=createScreenCleanup({store,labels:new Set(['ORDER NOW','REPORT']),saveData:async()=>{}});
 cleanup.patch(Telegram);const t=new Telegram(),chat={id:1,type:'private'};
 const menu=text=>cleanup.middleware({chat,message:{text}},()=>t.callApi('sendRichMessage',{chat_id:1,rich_message:{html:'<p>Menu</p>'}}));
 const tap=message_id=>cleanup.middleware({chat,callbackQuery:{message:{message_id}}},()=>t.callApi('editMessageText',{chat_id:1,message_id,rich_message:{html:'<p>Next</p>'}}));
 await menu('ORDER NOW');await tap(101);assert.equal(calls.at(-1)[0],'editMessageText');
 await menu('REPORT');await tap(101);assert.equal(store['1|ORDER NOW'],103);
 assert.equal(calls.at(-2)[0],'sendRichMessage');assert.equal(calls.at(-1)[0],'deleteMessage');assert.equal(calls.at(-1)[1].message_id,101);
});
test('widget uses red branding, fits API limits and is a demo only',()=>{
 assert.match(html,/#b91c1c/);assert.match(html,/Sample data only/i);
 const size=validateWidget(html);assert.ok(size.bytes<=32768);assert.ok(size.compressed<=4096);
});
