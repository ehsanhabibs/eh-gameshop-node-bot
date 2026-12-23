'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const checkout=require('../lib/customer-rich-checkout'),domain=require('../lib/domain'),topup=require('../lib/topup-catalog'),notice=require('../lib/customer-payment-notice');
test('FF command isolates packages, validates UID and quote, prevents duplicate checkout and submits owned payment',async()=>{
 const old=process.env.BKASH_NUMBER;process.env.BKASH_NUMBER='01234567890';
 try{
  const data={resellers:{},orders:[],settings:{freeFirePackages:[{id:'ff1',name:'100 Diamonds',category:'Diamonds',quantity:100,unit:'Diamonds',price:85,active:true},{id:'ff2',name:'Hidden Package',price:5,active:false}]}};
  let middleware,created=0,submitted=0,uidSubmitted=0,log=[];
  checkout.register({use:f=>middleware=f},{data,isAdmin:ctx=>ctx.from.id===999999,getCatalog:()=>[{id:'prime',name:'Amazon Prime',price:100}],createOrder:async()=>{throw Error('Wrong checkout');},
   createFreeFireOrder:async(u,v)=>{created++;const p=topup.list(data)[0];assert.equal(v.quotedPackage,topup.fingerprint(p));assert.equal(v.quotedPrice,p.price);assert.equal(v.uid,undefined);const o=topup.snapshot(domain.createFreeFireOrder(data,{customerId:u.id,deferUid:true,packageId:p.id,packageName:p.name,price:p.price}),p);Object.assign(o,{source:'customer_telegram',paymentMethodAuto:true});return {status:201,body:{order:o}};},
   submitFreeFireUid:async(u,id,v)=>{uidSubmitted++;const o=data.orders.find(x=>x.id===id);topup.attachPaidUid(o,u.id,v);return {status:200};},
   submitPayment:async(u,id,v)=>{submitted++;assert.equal(u.id,'123456');assert.equal(id,data.orders[0].id);assert.equal(v.transactionId,'ABC12345');data.orders[0].paymentStatus='Pending Verification';return {status:202};}});
  const tap=(action,text,id=123456)=>middleware({chat:{id,type:'private'},from:{id},callbackQuery:action?{data:action}:undefined,message:text===undefined?undefined:{text},answerCbQuery:async()=>{},telegram:{callApi:async(_,args)=>log.push(args.rich_message.html)},reply:async(t)=>log.push(t)},async()=>log.push('NEXT'));
  const pick=()=>log.at(-1).match(/data="(cc:ffpick:[^"]+)"/)[1];
  const confirm=()=>log.at(-1).match(/data="(cc:ffconfirm:[^"]+)"/)[1];
  await tap(null,'/ff',999999);assert.equal(log.at(-1),'NEXT');
  await tap(null,'/ff');assert.match(log.at(-1),/100 Diamonds/);assert.doesNotMatch(log.at(-1),/Hidden Package|Amazon Prime|cc:product:/);
  const p=pick();await tap(p,undefined,222222);assert.equal(created,0);await tap(p);
  assert.match(log.at(-1),/after payment verification/);
  const c=confirm();data.settings.freeFirePackages[0].price=90;await tap(c);assert.equal(created,0);assert.match(log.at(-1),/90.00/);
  await tap(pick());const c2=confirm();
  await Promise.all([tap(c2),tap(c2)]);assert.equal(created,1);
  assert.ok(log.some(x=>x.includes('copy_text')&&x.includes('cc:ff')));
  await tap(null,'/ff');assert.match(log.at(-1),/cc:ffresume/);await tap('cc:ffresume');assert.match(log.at(-1),/100 Diamonds/);
  await tap('cc:resume:'+data.orders[0].id,undefined,222222);assert.match(log.at(-1),/no longer awaiting/);
  await tap('cc:resume:'+data.orders[0].id);await tap(null,'bad');assert.equal(submitted,0);await tap(null,'ABC12345');assert.equal(submitted,1);
  const o=data.orders[0];assert.equal(o.uid,undefined);assert.equal(topup.deliveryState(o),'blocked');
  await tap('cc:ffuid:'+o.id);assert.match(log.at(-1),/Payment must be verified first/);
  assert.throws(()=>topup.attachPaidUid(o,'123456','123456789'));
  o.paymentStatus='Verified';notice.mark(o);
  assert.equal(o.status,'Awaiting UID');assert.equal(topup.deliveryState(o),'awaiting_uid');assert.equal(topup.deliveryQueue(data).length,0);
  assert.match(notice.html(o),/SUBMIT PLAYER UID/);assert.throws(()=>domain.markFreeFirePurchaseCompleted(o,o.items[0].id));
  await tap('cc:ffuid:'+o.id,undefined,222222);assert.match(log.at(-1),/Payment must be verified first/);
  await tap(null,'/ff');assert.doesNotMatch(log.at(-1),/cc:ffresume/);assert.match(log.at(-1),/cc:ffuids/);
  await tap('cc:ffuids');assert.match(log.at(-1),/cc:ffuid:/);await tap('cc:ffuid:'+o.id);
  await tap(null,'bad');assert.equal(uidSubmitted,0);await tap(null,'123456789');assert.equal(uidSubmitted,1);assert.equal(o.uid,'123456789');assert.equal(o.items[0].uid,o.uid);
  assert.equal(topup.deliveryState(o),'ready');assert.equal(topup.deliveryQueue(data).length,1);
  assert.throws(()=>topup.attachPaidUid(o,'123456','987654321'));assert.doesNotMatch(notice.html(o),/SUBMIT PLAYER UID/);
  domain.markFreeFirePurchaseCompleted(o,o.items[0].id);assert.equal(topup.deliveryState(o),'notify');
 }finally{if(old===undefined)delete process.env.BKASH_NUMBER;else process.env.BKASH_NUMBER=old;}
});

test('one-time membership offer updates existing rows without duplicates or future price resets',()=>{
 const data={settings:{freeFirePackages:[{id:'custom-week',name:'Weekly Membership',price:155,active:false},{id:'other',name:'100 Diamonds',price:80,active:true}]}};
 assert.equal(topup.seedMembershipOffer(data),true);
 assert.deepEqual(topup.list(data).map(p=>[p.name,p.price]),[['Weekly Membership',160],['100 Diamonds',80],['Monthly Membership',780]]);
 data.settings.freeFirePackages[0].price=165;
 assert.equal(topup.seedMembershipOffer(data),false);
 assert.equal(data.settings.freeFirePackages[0].price,165);
});
