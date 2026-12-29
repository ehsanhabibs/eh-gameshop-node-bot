'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const recovery=require('../lib/order-recovery'),notice=require('../lib/customer-payment-notice');
const now=Date.parse('2026-12-28T12:00:00Z');
const order=(id='EH-1',extra={})=>({id,customerId:'123456',orderType:'Subscription',product:'Amazon Prime',paymentStatus:'Verified',paymentVerifiedAt:'2026-12-28T11:30:00Z',paymentVerifiedBy:'SMS Activity',transactionId:'PAY'+id,price:100,status:'Awaiting Stock',deliveryMode:'Auto',source:'customer_telegram',items:[{id:id+'-1',status:'Awaiting Stock',product:'Amazon Prime',durationDays:30}],...extra});
const data=(orders)=>({orders,stocks:[],ledger:[]});
test('report separates paid stock, ambiguous assignment, customer UID, and receipt review; no private values',()=>{
 const wait=order(),amb=order('EH-2'),ff=order('EH-3',{orderType:'Free Fire Top-up',uidAfterPayment:true}),legacy=order('EH-4',{paymentNoticePending:true}),receipt=order('EH-5');
 amb.items[0].deliveryAttempt={at:'earlier'};amb.items[0].accountPassword='SECRET';receipt.paymentNoticePending=true;receipt.paymentNoticeSentAt='2026-12-28T11:31:00Z';
 const d=data([wait,amb,ff,legacy,receipt,order('EH-6',{paymentStatus:'Pending Verification'}),order('EH-7',{isTest:true}),order('EH-8',{resellerId:'654321'}),order('EH-9',{status:'Cancelled'}),order('EH-10',{paymentVerifiedAt:new Date(now-60000).toISOString()}),order('EH-11',{status:'Completed'}),order('EH-12',{testMode:true}),order('EH-13',{sandbox:true})]);const before=structuredClone(d);
 const rows=recovery.collect(d,{now,today:'2026-12-28'});assert.deepEqual(d,before);
 assert.deepEqual(Object.fromEntries(rows.map(r=>[r.id,r.kind])),{'EH-1':'stock','EH-2':'review','EH-3':'manual','EH-4':'review','EH-5':'queue'});
 assert.doesNotMatch(recovery.render(rows),/SECRET|123456|PAYEH/);
});
test('matching stock shows existing queue; assignment and uncertain invite never auto-retry from report',()=>{
 const o=order();const d=data([o]);d.stocks=[{id:'s',product:'Prime',status:'Available',originalExpiry:'2027-02-10',email:'example@test.local',password:'test',profiles:[{id:'p',profile:'Profile',active:true,status:'Available'}]}];
 assert.equal(recovery.classify(d,o,now,'2026-12-28')[0],'queue');
 o.items[0].stockId='s';assert.equal(recovery.classify(d,o,now,'2026-12-28')[0],'review');
});
test('private authorized command shows report and refresh edits same message; no group/customer data',async()=>{
 let handler,refresh,calls=[];
 recovery.register({bot:{command(name,fn){assert.equal(name,'recovery');handler=fn;},action(name,fn){if(name==='recovery:refresh')refresh=fn;}},isAdmin:ctx=>ctx.from.id===1,getData:()=>data([order()])});
 const ctx=(id,type)=>({chat:{id,type},from:{id},callbackQuery:{message:{message_id:77}},answerCbQuery:async()=>{},telegram:{callApi:async(method,args)=>{calls.push({method,args});assert.match(args.rich_message.html,/ORDER RECOVERY/);}}});
 await handler(ctx(1,'group'));await handler(ctx(2,'private'));await refresh(ctx(2,'private'));assert.equal(calls.length,0);
 await handler(ctx(1,'private'));await refresh(ctx(1,'private'));assert.equal(calls.length,2);
 assert.equal(calls[0].method,'sendRichMessage');assert.equal(calls[1].method,'editMessageText');assert.equal(calls[1].args.message_id,77);
});
test('admin report uses basic message only after definite Rich rejection and never on timeout',async()=>{
 let handler,plain=0;
 recovery.register({bot:{command(n,fn){handler=fn;},action(){}},isAdmin:()=>true,getData:()=>data([])});
 const ctx={chat:{id:1,type:'private'},from:{id:1},reply:async(t,options)=>{plain++;assert.match(t,/ORDER RECOVERY/);assert.equal(options.reply_markup.inline_keyboard[0][0].callback_data,'recovery:refresh');},telegram:{callApi:async()=>{throw Object.assign(Error('bad format'),{response:{ok:false,error_code:400,description:'invalid rich_message'}});}}};
 await handler(ctx);assert.equal(plain,1);ctx.telegram.callApi=async()=>{throw Error('timeout');};
 await assert.rejects(handler(ctx),/timeout/);assert.equal(plain,1);
});

test('plain refresh edits the same message and treats unchanged text as success',async()=>{
 let refresh;const calls=[];
 recovery.register({bot:{command(){},action(n,fn){if(n==='recovery:refresh')refresh=fn;}},isAdmin:()=>true,getData:()=>data([])});
 const ctx={chat:{id:1,type:'private'},from:{id:1},callbackQuery:{message:{message_id:77,text:'old report'}},answerCbQuery:async()=>{},telegram:{callApi:async(method,args)=>{calls.push({method,args});throw Object.assign(Error('unchanged'),{response:{ok:false,error_code:400,description:'Bad Request: message is not modified'}});}}};
 await refresh(ctx);assert.equal(calls.length,1);assert.equal(calls[0].method,'editMessageText');assert.equal(calls[0].args.message_id,77);assert.match(calls[0].args.text,/ORDER RECOVERY/);
});
test('read only pending receipt report does not mark or send customer receipts',()=>{
 const pending=order('EH-13',{paymentNoticePending:true});
 const d=data([pending]),before=structuredClone(d);
 const rows=recovery.collect(d,{now,today:'2026-12-28'});
 assert.match(rows[0].reason,/Payment receipt pending/);assert.deepEqual(d,before);
 assert.equal(typeof recovery.createAlerts,'undefined');
 assert.equal(typeof notice.create,'function');
});

test('each unique report order opens exact current detail and routes to existing authenticated order management',async()=>{
 const o=order('EHG-A'),other=order('EHG-B'),d=data([o,other]),before=structuredClone(d);
 const handlers=[];let command;const calls=[];
 recovery.register({bot:{command(n,fn){command=fn;},action(trigger,fn){handlers.push([trigger,fn]);}},isAdmin:ctx=>ctx.from.id===1,getData:()=>d,orderUrl:o=>'https://shop.example/order-search.html?order='+encodeURIComponent(o.id)});
 const ctx={chat:{id:1,type:'private'},from:{id:1},callbackQuery:{message:{message_id:77}},answerCbQuery:async()=>{},telegram:{callApi:async(method,args)=>{calls.push({method,args});}}};
 const tap=async(value,context=ctx)=>{const [trigger,fn]=handlers.find(([t])=>typeof t==='string'?t===value:t.test(value));context.match=typeof trigger==='string'?[value]:value.match(trigger);return fn(context);};
 await command(ctx);assert.match(calls[0].args.rich_message.html,/recovery:open:EHG-A:0/);
 await tap('recovery:open:EHG-A:0');assert.equal(calls[1].method,'editMessageText');assert.equal(calls[1].args.message_id,77);
 const detail=calls[1].args.rich_message.html;assert.match(detail,/RECOVERY ORDER/);assert.match(detail,/order-search\.html\?order=EHG-A/);assert.doesNotMatch(detail,/EHG-B|123456|PAYEHG/);
 await tap('recovery:page:0');assert.match(calls[2].args.rich_message.html,/ORDER RECOVERY/);assert.equal(calls[2].args.message_id,77);
 assert.deepEqual(d,before);
 const nonAdmin={...ctx,chat:{id:2,type:'private'},from:{id:2}};await tap('recovery:open:EHG-A:0',nonAdmin);assert.equal(calls.length,3);
 o.status='Completed';await tap('recovery:open:EHG-A:0');assert.match(calls[3].args.rich_message.html,/NO LONGER IN RECOVERY/);assert.doesNotMatch(calls[3].args.rich_message.html,/OPEN ORDER MANAGEMENT/);
});
test('pagination includes all counts, rejects duplicate IDs, and emits normal keyboard actions',()=>{
 const rows=data(Array.from({length:11},(_,i)=>order('EH-'+i)));rows.orders.push(order('EH-0'));
 const report=recovery.collect(rows,{now,today:'2026-12-28'}),first=recovery.reportView(report),second=recovery.reportView(report,1);
 assert.match(first.text,/12 order\(s\)/);assert.match(second.text,/Page 2 \/ 2/);
 assert.ok(first.keyboard.flat().some(b=>b.callback_data==='recovery:page:1'));assert.ok(second.keyboard.flat().some(b=>b.callback_data==='recovery:page:0'));
 assert.equal(report.filter(r=>r.id==='EH-0').every(r=>r.openId===null),true);
 assert.equal(recovery.detailView(rows,report,'EH-0',0,()=> 'https://shop.example/order-search.html?order=EH-0').keyboard.flat().some(b=>b.web_app),false);
});
test('plain detail navigation includes exact mini app link and back without exposing account data',()=>{
 const o=order('EH-31');o.items[0].pin='SECRET';o.items[0].accountEmail='private@example.test';const d=data([o]),rows=recovery.collect(d,{now,today:'2026-12-28'});
 const v=recovery.detailView(d,rows,o.id,0,()=> 'https://shop.example/order-search.html?order=EH-31');
 assert.equal(v.keyboard[0][0].web_app.url,'https://shop.example/order-search.html?order=EH-31');
 assert.match(v.keyboard.at(-1)[0].callback_data,/recovery:page:0/);assert.doesNotMatch(v.text+v.html,/SECRET|private@example|123456|PAYEH/);
 assert.equal(recovery.detailView(d,rows,o.id,0,()=> 'https://shop.example/order-search.html?order=OTHER').keyboard.flat().some(b=>b.web_app),false);
});
