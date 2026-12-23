'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const checkout=require('../lib/customer-rich-checkout'),domain=require('../lib/domain'),topup=require('../lib/topup-catalog');
test('FF command isolates packages, validates UID and quote, prevents duplicate checkout and submits owned payment',async()=>{
 const old=process.env.BKASH_NUMBER;process.env.BKASH_NUMBER='01234567890';
 try{
  const data={resellers:{},orders:[],settings:{freeFirePackages:[{id:'ff1',name:'100 Diamonds',category:'Diamonds',quantity:100,unit:'Diamonds',price:85,active:true},{id:'ff2',name:'Hidden Package',price:5,active:false}]}};
  let middleware,created=0,submitted=0,log=[];
  checkout.register({use:f=>middleware=f},{data,isAdmin:ctx=>ctx.from.id===999999,getCatalog:()=>[{id:'prime',name:'Amazon Prime',price:100}],createOrder:async()=>{throw Error('Wrong checkout');},
   createFreeFireOrder:async(u,v)=>{created++;const p=topup.list(data)[0];assert.equal(v.quotedPackage,topup.fingerprint(p));assert.equal(v.quotedPrice,p.price);assert.equal(v.uid,'123456789');const o=topup.snapshot(domain.createFreeFireOrder(data,{customerId:u.id,uid:v.uid,packageId:p.id,packageName:p.name,price:p.price}),p);Object.assign(o,{source:'customer_telegram',paymentMethodAuto:true});return {status:201,body:{order:o}};},
   submitPayment:async(u,id,v)=>{submitted++;assert.equal(u.id,'123456');assert.equal(id,data.orders[0].id);assert.equal(v.transactionId,'ABC12345');data.orders[0].paymentStatus='Pending Verification';return {status:202};}});
  const tap=(action,text,id=123456)=>middleware({chat:{id,type:'private'},from:{id},callbackQuery:action?{data:action}:undefined,message:text===undefined?undefined:{text},answerCbQuery:async()=>{},telegram:{callApi:async(_,args)=>log.push(args.rich_message.html)},reply:async(t)=>log.push(t)},async()=>log.push('NEXT'));
  const pick=()=>log.at(-1).match(/data="(cc:ffpick:[^"]+)"/)[1];
  const confirm=()=>log.at(-1).match(/data="(cc:ffconfirm:[^"]+)"/)[1];
  await tap(null,'/ff',999999);assert.equal(log.at(-1),'NEXT');
  await tap(null,'/ff');assert.match(log.at(-1),/100 Diamonds/);assert.doesNotMatch(log.at(-1),/Hidden Package|Amazon Prime|cc:product:/);
  const p=pick();await tap(p,undefined,222222);assert.equal(created,0);await tap(p);
  await tap(null,'bad');assert.match(log.at(-1),/valid Free Fire Player UID/);
  await tap(null,'123456789');assert.match(log.at(-1),/123456789/);
  const c=confirm();data.settings.freeFirePackages[0].price=90;await tap(c);assert.equal(created,0);assert.match(log.at(-1),/90.00/);
  await tap(pick());await tap(null,'123456789');const c2=confirm();
  await Promise.all([tap(c2),tap(c2)]);assert.equal(created,1);
  assert.ok(log.some(x=>x.includes('copy_text')&&x.includes('cc:ff')));
  await tap(null,'/ff');assert.match(log.at(-1),/cc:ffresume/);await tap('cc:ffresume');assert.match(log.at(-1),/100 Diamonds/);
  await tap('cc:resume:'+data.orders[0].id,undefined,222222);assert.match(log.at(-1),/no longer awaiting/);
  await tap('cc:resume:'+data.orders[0].id);await tap(null,'bad');assert.equal(submitted,0);await tap(null,'ABC12345');assert.equal(submitted,1);
  await tap(null,'/ff');assert.doesNotMatch(log.at(-1),/cc:ffresume/);
 }finally{if(old===undefined)delete process.env.BKASH_NUMBER;else process.env.BKASH_NUMBER=old;}
});
