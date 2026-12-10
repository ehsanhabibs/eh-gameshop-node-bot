'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {resellerOrderNotice,sendResellerOrderNotice}=require('../lib/reseller-order-notice');
const order={id:'EH-12ABC3',resellerId:'12345',customerName:'Sample Reseller',product:'Amazon Prime',price:140,paymentStatus:'Due',status:'Completed',deliveryMode:'Auto',createdAt:'2026-12-03T15:00:00Z',items:[{id:'I1',product:'Amazon Prime',packageName:'1 Month',durationDays:30,price:70,status:'Completed'},{id:'I2',product:'Amazon Prime',packageName:'1 Month',durationDays:30,price:70,status:'Completed'}]};
test('admin notice has highlighted reseller, real item count, copyable identifiers, Dhaka time and completed-only diff',()=>{
 const text=resellerOrderNotice(order,{name:'A < B',username:'sample'});
 for(const v of ['<b>A &lt; B</b>','<code>EH-12ABC3</code>','Amazon Prime','1 Month','×2','৳140','Due','09:00 PM','+ DELIVERY COMPLETED · 2/2'])assert.ok(text.includes(v),v);
 assert.doesNotMatch(text,/<table|<tg-button/);
 assert.match(text.split('\n')[0],/Amazon Prime.*A &lt; B/);
});
test('partial and manual delivery never claim completed and list actual pending',()=>{
 const o={...order,status:'Manual Delivery',deliveryMode:'Manual',items:[order.items[0],{...order.items[1],status:'Awaiting Stock'}]};
 const text=resellerOrderNotice(o,{},[{itemId:'I2',delivered:false}]);
 assert.ok(text.includes('1/2 delivered'));assert.ok(text.includes('Pending: 1'));assert.ok(text.includes('Failed attempts: 1'));assert.doesNotMatch(text,/DELIVERY COMPLETED/);
});
test('YouTube request shows full individually copyable recipient and preserves request button',async()=>{
 const req={id:'YT-123-test',resellerId:'12345',customerName:'Sample',type:'family',status:'Pending Review',price:50,unitPrice:50,createdAt:order.createdAt,items:[{email:'sample@example.com',status:'Pending Review'}]};
 const calls=[],kb=[[{text:'OPEN REQUEST',callback_data:'ytadm:notice:'+req.id}]];
 await sendResellerOrderNotice({sendMessage:async(...args)=>calls.push(args)},42,req,{},[],kb);
 assert.equal(calls[0][0],42);assert.ok(calls[0][1].includes('Family Invite'));assert.ok(calls[0][1].includes('<b>CUSTOMER EMAIL</b>\n<code>sample@example.com</code>'));assert.ok(calls[0][1].indexOf('</pre>')<calls[0][1].indexOf('CUSTOMER EMAIL'));assert.ok(calls[0][1].includes('×1'));assert.equal(calls[0][2].parse_mode,'HTML');assert.deepEqual(calls[0][2].reply_markup.inline_keyboard,kb);
});
test('maximum 20 separate order groups fit message limits and do not expose credentials',()=>{
 const o={...order,items:Array.from({length:20},(_,i)=>({product:'P'+i+'x'.repeat(100),packageName:'a'.repeat(100),price:123,status:'Awaiting Stock',durationDays:30,accountPassword:'private-password'})),status:'Awaiting Stock'};
 const text=resellerOrderNotice(o,{name:'A'.repeat(200)});assert.ok(text.replace(/<[^>]*>/g,'').length<4096);assert.ok(!text.includes('private-password'));
});

test('ordinary single-product alert is compact and uses one grey diff status block',()=>{
 const text=resellerOrderNotice(order,{name:'Sample'});
 assert.ok(text.split('\n').length<=12);assert.equal((text.match(/<pre>/g)||[]).length,1);
 assert.ok(text.includes('Auto'));assert.ok(text.includes('Due'));
});

test('manual Netflix notification has one mode and short progress lines',()=>{
 const o={...order,product:'Netflix',price:150,status:'Manual Delivery',deliveryMode:'Manual',items:[{product:'Netflix',packageName:'1 Month',price:150,status:'Manual Delivery'}]};
 const text=resellerOrderNotice(o);
 assert.equal((text.match(/Manual/g)||[]).length,1);
 assert.ok(text.includes('Mode: Manual\n  0/1 delivered'));
 assert.doesNotMatch(text,/Pending: 1|Manual Delivery/);
});

test('auto YouTube notice uses green diff mode and actual delivered count',()=>{const req={id:'YT1234',type:'family',deliveryMode:'Auto',price:50,unitPrice:50,createdAt:order.createdAt,items:[{status:'Pending Review'}]};assert.match(resellerOrderNotice(req),/\+ Mode: AUTO\n  0\/1 delivered/);req.items[0].status='Completed';assert.match(resellerOrderNotice(req),/\+ Mode: AUTO\n\+ DELIVERY COMPLETED · 1\/1/);});

test('multiple YouTube recipients remain full, separate and escaped after status changes',()=>{
 const long='a'.repeat(64)+'@'+'b'.repeat(60)+'.example.com';
 const req={...order,id:'YT1234',type:'family',deliveryMode:'Auto',items:[{email:long,status:'Completed',password:'hidden-password'},{email:'a&b@example.com',status:'Pending Review',notes:'private-note'}]};
 let text=resellerOrderNotice(req);
 assert.ok(text.includes('<b>CUSTOMER EMAILS · 2</b>\n<code>'+long+'</code>\n<code>a&amp;b@example.com</code>'));
 assert.doesNotMatch(text,/hidden-password|private-note/);
 req.items[1].status='Completed';text=resellerOrderNotice(req);
 assert.match(text,/DELIVERY COMPLETED · 2\/2/);
 assert.ok(text.includes('<code>'+long+'</code>'));
});
test('ordinary product notices do not expose customer or account email fields',()=>{
 const o={...order,items:[{...order.items[0],email:'private@example.com',accountEmail:'stock@example.com'}]};
 assert.doesNotMatch(resellerOrderNotice(o),/private@example.com|stock@example.com|CUSTOMER EMAIL/);
});

test('rich preview retains diff and copyable order ID, separate callbacks and small footer',()=>{
 const {renderNotice}=require('../lib/reseller-order-notice');
 const v=renderNotice(order,{name:'Sample < Sales'});
 const h=v.rich_message.html;
 assert.match(h,/🛒/);assert.match(h,/data="rn:sales:12345">Sample &lt; Sales/);
 assert.match(h,/<code>EH-12ABC3<\/code> · <tg-button[^>]*data="rn:detail:EH-12ABC3"/);
 assert.match(h,/<footer>03 Dec 2026 · 09:00 PM<\/footer>/);
 assert.match(h,/<pre><code class="language-diff">/);
 assert.match(h,/\+ Mode: Auto\n\+ DELIVERY COMPLETED · 2\/2/);
});
test('pending and partial YouTube retain OPEN REQUEST; full completion disables it with Unicode check',()=>{
 const {renderNotice,requestKeyboard}=require('../lib/reseller-order-notice');
 const o={...order,id:'YT1234',type:'family',deliveryMode:'Manual',unitPrice:70,items:[{status:'Completed',email:'one@example.test'},{status:'Hold',email:'two@example.test'}]};
 let v=renderNotice(o,{},[],requestKeyboard(o));
 assert.equal(v.options.reply_markup.inline_keyboard[0][0].text,'OPEN REQUEST');
 o.items[1].status='Completed';v=renderNotice(o,{},[],requestKeyboard(o));
 assert.deepEqual(v.options.reply_markup.inline_keyboard[0][0],{text:'✓ DELIVERED',style:'success',disabled:{}});
 assert.match(v.rich_message.html,/\+ Mode: Manual\n\+ DELIVERY COMPLETED · 2\/2/);
});
test('tracked notification is edited in original format and message id, with regular fallback actions',async()=>{
 const {refreshNotice,requestKeyboard}=require('../lib/reseller-order-notice');
 const o={...order,id:'YT1234',type:'individual',items:[{status:'Completed',email:'a@example.test'}],telegramMessages:[{kind:'youtube_admin_request',chatId:'42',messageId:7,noticeFormat:'rich'},{kind:'youtube_admin_request',chatId:'42',messageId:8},{kind:'delivery',chatId:'9',messageId:10}]};
 const calls=[];const result=await refreshNotice({callApi:async(...x)=>calls.push(x)},o,{},[],{kind:'youtube_admin_request',keyboardFor:()=>requestKeyboard(o)});
 assert.equal(result.edited,2);assert.deepEqual(calls.map(x=>x[1].message_id),[7,8]);
 assert.ok(calls[0][1].rich_message.html.includes('language-diff'));
 assert.match(calls[1][1].text,/language-diff/);
 assert.equal(calls[1][1].reply_markup.inline_keyboard.at(-1)[0].text,'✓ DELIVERED');
});
test('rich send falls back only on definite formatting rejection and not ambiguous transport failure',async()=>{
 const calls=[],tg={callApi:async()=>{throw {response:{error_code:400,description:'rich message parse error'}}},sendMessage:async(...x)=>{calls.push(x);return {message_id:9,chat:{id:42}}}};
 const result=await sendResellerOrderNotice(tg,42,order,{});
 assert.equal(result.noticeFormat,'regular');assert.ok(calls[0][1].includes('language-diff'));
 assert.equal(calls[0][2].reply_markup.inline_keyboard[0][0].text,'Details');
 tg.callApi=async()=>{throw Error('network failure')};
 await assert.rejects(sendResellerOrderNotice(tg,42,order,{}),/network failure/);assert.equal(calls.length,1);
});
