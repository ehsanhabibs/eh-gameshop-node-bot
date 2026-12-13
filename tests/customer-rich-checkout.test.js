'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const checkout=require('../lib/customer-rich-checkout'),queue=require('../lib/restock-fulfillment'),domain=require('../lib/domain');
test('customer rich menu has ten product buttons in the requested order',()=>{
 assert.deepEqual(checkout.homeRows().map(r=>r.length),[2,2,2,2,2]);
 assert.deepEqual(checkout.products.map(p=>p[1]),['Spotify','YouTube Premium','Amazon Prime','Crunchyroll','Netflix','Disney Plus','VPN','Gemini AI','Canva Pro','Duolingo']);
 assert.deepEqual(checkout.homeRows().map(row=>row.map(b=>b.text)),[['ᯤ Spotify','⎚ YouTube'],['Prime⤸Video','֎ Crunchyroll'],['▥ Netflix','✧ Disney+'],['⚿ VPN','✦ Gemini AI'],['Ⓒ Canva Pro','𓅓 Duolingo']]);
 assert.deepEqual(checkout.homeRows().flat().map(b=>b.style),Array(10).fill(null));
 const html=checkout.homeGrid();
 assert.match(html,/^<table compact>/);
 assert.equal((html.match(/<tr>/g)||[]).length,5);
 assert.equal((html.match(/<td align="center" valign="middle">/g)||[]).length,10);
 assert.equal((html.match(/data="cc:product:/g)||[]).length,10);
 assert.equal(checkout.group({name:'Prime Video'}),'prime');
 for(const [name,group] of [['Netflix','netflix'],['Canva Pro','canva'],['Duolingo','duolingo'],['VPN Subscription','vpn']])assert.equal(checkout.group({name}),group);
 assert.equal(checkout.group({name:'Example VPN Brand',brandId:'b1'}),'vpn');
 assert.equal(checkout.catalogue([{id:'1',name:'Spotify',price:0},{id:'2',name:'Spotify',price:100,active:false}],'spotify').length,0);
});
test('native checkout validates ownership, price, duplicate tap, and transaction format',async()=>{
 const previous=process.env.BKASH_NUMBER;process.env.BKASH_NUMBER='01234567890';
 try{
 const data={resellers:{},orders:[]};let middleware,creates=0,submits=0,log=[];
 let catalogue=[{id:'prime',name:'Amazon Prime',price:100,package:'1 Month',durationDays:30}];
 checkout.register({use:f=>middleware=f},{data,isAdmin:()=>false,getCatalog:()=>catalogue,
  createOrder:async(u,b)=>{creates++;const p=catalogue[0];assert.equal(b.expectedQuote,checkout.quote(p));const o=domain.createCustomerSubscriptionOrder(data,{customerId:u.id,product:p.name,priceEach:p.price});Object.assign(o,{source:'customer_telegram',nativePaymentMethod:b.method});return {status:201,body:{order:o}};},
  submitPayment:async(u,id,b)=>{submits++;assert.equal(u.id,'123456');assert.equal(id,data.orders[0].id);assert.equal(b.transactionId,'ABC12345');assert.equal(b.autoDetectPayment,true);assert.equal(b.method,undefined);return {status:202,body:{order:{id,paymentStatus:'Pending Verification'}}};}});
 const tap=(action,id=123456,text)=>middleware({chat:{id,type:'private'},from:{id},callbackQuery:action?{data:action}:undefined,message:text===undefined?undefined:{text},answerCbQuery:async()=>{},telegram:{callApi:async(_,args)=>log.push(args.rich_message.html)},reply:async(t)=>log.push(t)},async()=>log.push('NEXT'));
 await tap('cc:product:prime');let pick=log.at(-1).match(/data="(cc:pick:[^"]+)"/)[1];await tap(pick,987654);assert.equal(creates,0);await tap(pick);
 let pay=log.at(-1).match(/data="(cc:checkout:[^"]+)"/)[1];catalogue=[{...catalogue[0],price:110}];await tap(pay);assert.equal(creates,0);
 await tap('cc:product:prime');pick=log.at(-1).match(/data="(cc:pick:[^"]+)"/)[1];await tap(pick);pay=log.at(-1).match(/data="(cc:checkout:[^"]+)"/)[1];
 await Promise.all([tap(pay),tap(pay)]);assert.equal(creates,1);await tap(null,123456,'bad');assert.equal(submits,0);await tap(null,123456,'ABC12345');assert.equal(submits,1);
 await tap('cc:resume:'+data.orders[0].id,987654);assert.match(log.at(-1),/no longer awaiting/);
 }finally{if(previous===undefined)delete process.env.BKASH_NUMBER;else process.env.BKASH_NUMBER=previous;}
});
test('verified native customer order can use matching stock, never unpaid or twice',async()=>{
 const data={orders:[],stocks:[],resellers:{},ledger:[]};
 const o=domain.createCustomerSubscriptionOrder(data,{customerId:'123456',product:'Amazon Prime',priceEach:100,durationDays:30});
 Object.assign(o,{source:'customer_telegram',deliveryMode:'Auto'});const i=o.items[0],today=()=> '2026-12-09';
 assert.equal(queue.eligible(data,o,i),false);Object.assign(o,{paymentStatus:'Verified',transactionId:'VERIFIED123',paymentVerifiedAt:'2026-12-09T01:00:00Z',paymentVerifiedBy:'SMS Activity'});assert.equal(queue.eligible(data,o,i),true);
 assert.equal(queue.choice(data,o,i,today()),null);
 data.stocks.push({id:'st',product:'Prime',originalExpiry:'2027-01-09',status:'Available',lifecycleStatus:'Active',email:'sample@example.com',password:'sample',profiles:[{id:'p',profile:'Profile 1',active:true,status:'Available'}]});
 const delivery=require('../lib/customer-delivery');let sends=0;
 const deps={today,assign:async(o,i,s,p)=>delivery.assign(o,i,s,p,today()),deliver:async(o,i)=>{sends++;i.status='Completed';i.deliveredAt='now';}};
 assert.equal(queue.ordered(data)[0],o);await queue.fulfill(data,o,deps);await queue.fulfill(data,o,deps);assert.equal(sends,1);assert.equal(data.ledger.length,0);
});

test('generic YouTube checkout requires valid email before payment even with legacy account type',async()=>{
 const service=require('../lib/service-delivery'),old=process.env.BKASH_NUMBER;process.env.BKASH_NUMBER='01234567890';
 const p={id:'yt',name:'YouTube Premium',price:100,package:'1 Month',durationDays:30,fulfillmentType:'account'};
 assert.equal(service.customerProduct(p).fulfillmentType,'invite');
 assert.equal(service.customerProduct({...p,package:'Individual'}).fulfillmentType,'account');
 assert.equal(service.customerProduct({...p,fulfillmentType:'activation'}).fulfillmentType,'activation');
 assert.throws(()=>service.target(service.customerProduct(p),'',1),/valid invitation email/);
 let middleware,created=0,log=[];
 try{
 checkout.register({use:f=>middleware=f},{data:{resellers:{},orders:[]},isAdmin:()=>false,getCatalog:()=>[p],createOrder:async(u,body)=>{created++;assert.equal(body.serviceTarget,'buyer@example.test');assert.equal(body.expectedQuote,checkout.quote(service.customerProduct(p)));return {status:201,body:{order:{id:'EHG-TEST',price:100}}};},submitPayment:async()=>{}});
 const tap=(action,text)=>middleware({chat:{id:123456,type:'private'},from:{id:123456},callbackQuery:action?{data:action}:undefined,message:text===undefined?undefined:{text},answerCbQuery:async()=>{},telegram:{callApi:async(_,args)=>log.push(args.rich_message.html)},reply:async(t)=>log.push(t)},async()=>{});
 await tap('cc:product:youtube');await tap(log.at(-1).match(/data="(cc:pick:[^"]+)"/)[1]);assert.match(log.at(-1),/Send the eligible recipient email/);assert.equal(created,0);
 await tap(null,'not-an-email');assert.match(log.at(-1),/valid invitation email/);assert.equal(created,0);
 await tap(null,'buyer@example.test');assert.match(log.at(-1),/buyer@example.test/);
 await tap(log.at(-1).match(/data="(cc:checkout:[^"]+)"/)[1]);assert.equal(created,1);
 }finally{if(old===undefined)delete process.env.BKASH_NUMBER;else process.env.BKASH_NUMBER=old;}
});

test('store shows Resume Payment only for owned actionable unpaid checkout and hides it after submission',async()=>{
 const pending={id:'ORDER-1',customerId:'123456',source:'customer_telegram',paymentStatus:'Pending',status:'Pending',product:'Spotify',price:100,createdAt:new Date().toISOString(),nativePaymentMethod:'bKash',items:[{id:'ITEM-1',status:'Awaiting Stock',paymentStatus:'Pending'}]};
 const orders=[],data={resellers:{},orders};let middleware,html;
 const api=checkout.register({use:f=>middleware=f},{data,isAdmin:()=>false,getCatalog:()=>[],createOrder:async()=>{},submitPayment:async()=>{}});
 const ctx={chat:{id:123456,type:'private'},from:{id:123456},telegram:{callApi:async(_,args)=>{html=args.rich_message.html;}},answerCbQuery:async()=>{},reply:async()=>{}};
 const open=async()=>{await api.sendHome(ctx);assert.equal((html.match(/data="cc:product:/g)||[]).length,10);return html;};
 assert.doesNotMatch(await open(),/cc:resume/);
 for(const variant of [{customerId:'999'},{resellerId:'42'},{isTest:true},{sandbox:true},{source:'miniapp'},{paymentStatus:'Verified'},{paymentStatus:'Pending Verification'},{transactionId:'ABC12345'},...['Completed','Rejected','Cancelled','Canceled','Refunded','Expired'].map(status=>({status}))]){
  orders.splice(0,orders.length,{...pending,...variant});
  assert.doesNotMatch(await open(),/cc:resume/,JSON.stringify(variant));
 }
 orders.splice(0,orders.length,{...pending});
 assert.match(await open(),/data="cc:resume">RESUME PAYMENT/);
 await middleware({...ctx,callbackQuery:{data:'cc:resume'}},async()=>{});
 assert.match(html,/data="cc:resume:ORDER-1"/);
 orders[0].transactionId='ABC12345';orders[0].paymentStatus='Pending Verification';
 assert.doesNotMatch(await open(),/cc:resume/);
 await middleware({...ctx,callbackQuery:{data:'cc:resume'}},async()=>{});
 assert.match(html,/No unpaid checkout found/);
});

test('store hides expired checkout and late claim accepts only original transaction for owned auto-cancelled order',async()=>{
 const expiry=require('../lib/unpaid-checkout-expiry');
 let now=Date.parse('2026-12-13T10:00:00Z'),middleware,html,reply,submissions=[];
 const order={id:'ORDER-2',customerId:'123456',source:'customer_telegram',paymentStatus:'Pending',status:'Awaiting Stock',createdAt:new Date(now).toISOString(),nativePaymentMethod:'bKash',product:'Spotify',price:100,items:[{id:'ITEM-2',status:'Awaiting Stock',paymentStatus:'Pending'}]};
 const data={resellers:{},orders:[order]};
 const api=checkout.register({use:f=>middleware=f},{data,isAdmin:()=>false,getCatalog:()=>[],createOrder:async()=>{},submitPayment:async(u,id,b)=>{submissions.push({u,id,b});return {status:202,body:{order:{id,paymentStatus:'Pending Verification'}}};},now:()=>now});
 const ctx=(id=123456)=>({chat:{id,type:'private'},from:{id},telegram:{callApi:async(_,args)=>{html=args.rich_message.html;}},answerCbQuery:async()=>{},reply:async(t)=>{reply=t;}});
 const tap=(action,id=123456)=>middleware({...ctx(id),callbackQuery:{data:action}},async()=>{});
 await api.sendHome(ctx());assert.match(html,/cc:resume/);
 now+=expiry.PAYMENT_WINDOW_MS;
 await api.sendHome(ctx());assert.doesNotMatch(html,/cc:resume/);
 await tap('cc:resume:ORDER-2');assert.match(reply,/no longer awaiting payment/);
 assert.equal(await expiry.sweep(data,{save:async()=>{},now:()=>now}),1);
 await tap('cc:late:ORDER-2',999999);assert.match(reply,/not eligible/);
 await tap('cc:late:ORDER-2');assert.match(html,/ALREADY PAID/);assert.match(html,/Do not send another payment/);
 await middleware({...ctx(),message:{text:'bad'}},async()=>{});assert.equal(submissions.length,0);
 await middleware({...ctx(),message:{text:'ABC12345'}},async()=>{});assert.equal(submissions.length,1);
 assert.deepEqual(submissions[0].b,{autoDetectPayment:true,transactionId:'ABC12345',latePaymentClaim:true});
 assert.equal(submissions[0].id,'ORDER-2');
});

test('direct transaction message uses only owned unpaid orders and asks to select when ambiguous',async()=>{
 const now=Date.parse('2026-12-13T10:00:00Z'),make=(id,customerId='123456')=>({id,customerId,source:'customer_telegram',paymentStatus:'Pending',status:'Awaiting Stock',createdAt:new Date(now).toISOString(),product:'Spotify',price:100,items:[{id:id+'-01',status:'Awaiting Stock',paymentStatus:'Pending'}]});
 const data={resellers:{},orders:[make('ORDER-A'),make('ORDER-B'),make('ORDER-C','999999')]};let middleware,html,delegated=0;const calls=[];
 checkout.register({use:f=>middleware=f},{data,isAdmin:()=>false,getCatalog:()=>[],createOrder:async()=>{},submitPayment:async(u,id,b)=>{calls.push({u,id,b});return {status:202,body:{receiptSent:true,order:{id,paymentStatus:'Pending Verification'}}};},now:()=>now});
 const tap=(action,text,id=123456)=>middleware({chat:{id,type:'private'},from:{id},callbackQuery:action?{data:action}:undefined,message:text?{text}:undefined,answerCbQuery:async()=>{},telegram:{callApi:async(_,args)=>{html=args.rich_message.html;}},reply:async()=>{}},async()=>{delegated++;});
 await tap(null,'EHG-1234');assert.equal(delegated,1);
 await tap(null,'ABC12345');assert.match(html,/SELECT PAYMENT ORDER/);assert.doesNotMatch(html,/ORDER-C/);assert.equal(calls.length,0);
 const callback=html.match(/data="(cc:claim:[^"]+)"/)[1];await tap(callback,null,999999);assert.equal(calls.length,0);
 await tap(callback);assert.equal(calls.length,1);assert.deepEqual(calls[0].b,{autoDetectPayment:true,transactionId:'ABC12345'});assert.equal(calls[0].u.id,'123456');
});
