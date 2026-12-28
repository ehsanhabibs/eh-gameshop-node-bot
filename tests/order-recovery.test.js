'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const recovery=require('../lib/order-recovery'),notice=require('../lib/customer-payment-notice');
const now=Date.parse('2026-12-28T12:00:00Z');
const order=(id='EH-1',extra={})=>({id,customerId:'123456',orderType:'Subscription',product:'Amazon Prime',paymentStatus:'Verified',paymentVerifiedAt:'2026-12-28T11:30:00Z',paymentVerifiedBy:'SMS Activity',transactionId:'PAY'+id,price:100,status:'Awaiting Stock',deliveryMode:'Auto',source:'customer_telegram',items:[{id:id+'-1',status:'Awaiting Stock',product:'Amazon Prime',durationDays:30}],...extra});
const data=(orders)=>({orders,stocks:[],ledger:[]});
test('report separates paid stock, ambiguous assignment, customer UID, and receipt review; no private values',()=>{
 const wait=order(),amb=order('EH-2'),ff=order('EH-3',{orderType:'Free Fire Top-up',uidAfterPayment:true}),legacy=order('EH-4',{paymentNoticePending:true}),receipt=order('EH-5');
 amb.items[0].deliveryAttempt={at:'earlier'};amb.items[0].accountPassword='SECRET';notice.mark(receipt);
 const d=data([wait,amb,ff,legacy,receipt,order('EH-6',{paymentStatus:'Pending Verification'}),order('EH-7',{isTest:true}),order('EH-8',{resellerId:'654321'}),order('EH-9',{status:'Cancelled'}),order('EH-10',{paymentVerifiedAt:new Date(now-60000).toISOString()}),order('EH-11',{status:'Completed'})]);const before=structuredClone(d);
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
 recovery.register({bot:{command(name,fn){assert.equal(name,'recovery');handler=fn;},action(name,fn){assert.equal(name,'recovery:refresh');refresh=fn;}},isAdmin:ctx=>ctx.from.id===1,getData:()=>data([order()])});
 const ctx=(id,type)=>({chat:{id,type},from:{id},callbackQuery:{message:{message_id:77}},answerCbQuery:async()=>{},telegram:{callApi:async(method,args)=>{calls.push({method,args});assert.match(args.rich_message.html,/ORDER RECOVERY/);}}});
 await handler(ctx(1,'group'));await handler(ctx(2,'private'));await refresh(ctx(2,'private'));assert.equal(calls.length,0);
 await handler(ctx(1,'private'));await refresh(ctx(1,'private'));assert.equal(calls.length,2);
 assert.equal(calls[0].method,'sendRichMessage');assert.equal(calls[1].method,'editMessageText');assert.equal(calls[1].args.message_id,77);
});
test('admin report uses basic message only after definite Rich rejection and never on timeout',async()=>{
 let handler,plain=0;
 recovery.register({bot:{command(n,fn){handler=fn;},action(){}},isAdmin:()=>true,getData:()=>data([])});
 const ctx={chat:{id:1,type:'private'},reply:async(t,options)=>{plain++;assert.match(t,/ORDER RECOVERY/);assert.equal(options.reply_markup.inline_keyboard[0][0].callback_data,'recovery:refresh');},telegram:{callApi:async()=>{throw Object.assign(Error('bad format'),{response:{ok:false,error_code:400,description:'invalid rich_message'}});}}};
 await handler(ctx);assert.equal(plain,1);ctx.telegram.callApi=async()=>{throw Error('timeout');};
 await assert.rejects(handler(ctx),/timeout/);assert.equal(plain,1);
});
test('alerts persist before send and deduplicate concurrent calls, restart, and ambiguous notify result',async()=>{
 const o=order('EH-2');o.items[0].deliveryAttempt={at:'earlier'};
 const old=order('EH-OLD',{paymentVerifiedAt:'2026-12-01'});old.items[0].deliveryAttempt={at:'earlier'};
 const d=data([o,old]);let calls=0,saves=0;
 const options={getData:()=>d,clock:()=>now,save:async({strict})=>{assert.equal(strict,true);saves++;assert.ok(o.recoveryAdminAlert);},notify:async t=>{calls++;assert.equal(saves,1);assert.doesNotMatch(t,/EH-OLD/);throw Error('unknown');}};
 const tick=recovery.createAlerts(options);assert.deepEqual(await Promise.all([tick(),tick()]),[1,1]);assert.equal(calls,1);
 assert.equal(await recovery.createAlerts(options)(),0);assert.equal(calls,1);assert.equal(old.recoveryAdminAlert,undefined);
});
