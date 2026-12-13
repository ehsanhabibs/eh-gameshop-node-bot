'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),due=require('../lib/reseller-due-payment'),sms=require('../lib/sms-activity'),domain=require('../lib/domain');
const now=Date.parse('2026-12-08T08:00:00Z'),tx='ABC123XYZ',input={resellerId:'12345',amount:100,paymentMethod:'bKash',transactionId:tx,source:'telegram'};
function fixture({amount=100,age=1000,method=true}={}){
 const data={resellers:{'12345':{active:true,creditAuthorized:true}},ledger:[{resellerId:'12345',type:'SALE_DUE',debit:300,credit:0}],orders:[],dueClearanceRequests:[],smsActivityEvents:[]};
 if(method)data.smsActivityEvents.push({id:'SMS-1',from:'bKash',text:'You have received Tk '+amount+'.00 from 01712345678. TrxID '+tx,transactionId:tx,amountMinor:amount*100,status:'Manual Review',waitingForSubmission:true,receivedAt:new Date(now-age).toISOString()});
 return data;
}
const opts={save:async o=>assert.equal(o.strict,true),sender:'bKash',now};
test('Telegram and Mini App due submission settle a prior matching receipt exactly once',async()=>{
 for(const source of ['telegram','miniapp']){const data=fixture();const r=await due.submit(data,{...input,source},opts);assert.equal(r.item.status,'Confirmed');assert.equal(r.item.confirmedBy,'SMS Activity');assert.equal(r.due,200);assert.equal(data.ledger.length,2);assert.equal(data.smsActivityEvents[0].linkedId,r.item.id);await assert.rejects(due.submit(data,input,opts),/already been submitted/);assert.equal(domain.dueForReseller(data,'12345'),200);}
});
test('unmatched, wrong amount, old receipt and non-bKash stay pending; no due decrease',async()=>{
 for(const [data,req] of [[fixture({method:false}),input],[fixture({amount:99}),input],[fixture({age:86400001}),input],[fixture(),{...input,paymentMethod:'Nagad'}]]){const r=await due.submit(data,req,opts);assert.equal(r.item.status,'Pending');assert.equal(r.due,300);assert.equal(data.ledger.length,1);}
});
test('receipt arriving after Telegram submission still matches and settles',async()=>{
 const data=fixture({method:false});const {item}=await due.submit(data,input,opts);const event=fixture().smsActivityEvents[0];
 assert.equal(sms.classifySms(data,{from:event.from,text:event.text},{sender:'bKash'}).action,'auto_verify');due.verify(data,item,event);assert.equal(item.status,'Confirmed');assert.equal(domain.dueForReseller(data,'12345'),200);assert.throws(()=>due.verify(data,item,event));
});
test('cross-order duplicate and disabled reseller cannot create settlement',async()=>{
 const data=fixture();data.orders.push({transactionId:tx,paymentStatus:'Pending Verification'});await assert.rejects(due.submit(data,input,opts),/already been submitted/);data.orders=[];data.resellers['12345'].creditAuthorized=false;await assert.rejects(due.submit(data,input,opts),/credit access/);assert.equal(data.ledger.length,1);
});

test('Nagad and Rocket due settlement keeps correct method in request and ledger',async()=>{
 for(const [method,from,text,id] of [
 ['Nagad','NAGAD','Money Received.\nAmount: Tk 100.00\nSender: 01700000000\nRef: N/A\nTxnID: NTEST123\nBalance: Tk 900.00','NTEST123'],
 ['Rocket','16216','Tk100.00 received from A/C:***111 Fee:Tk.90, Your A/C Balance: Tk133.87 TxnId:1234567890 Date:08-DEC-26 10:00:00 am.','1234567890']
 ]){
  const data=fixture({method:false});
  data.smsActivityEvents.push({id:'E',from,text,paymentMethod:method,transactionId:id,amountMinor:10000,status:'Manual Review',waitingForSubmission:true,receivedAt:new Date(now-1000).toISOString()});
  const result=await due.submit(data,{...input,paymentMethod:method,transactionId:id},opts);
  assert.equal(result.item.status,'Confirmed');assert.equal(result.due,200);
  assert.equal(data.ledger.at(-1).paymentMethod,method);
  await assert.rejects(due.submit(data,{...input,paymentMethod:method,transactionId:id},opts),/already been submitted/);
 }
});

test('45 second auto-first window persists across reload and falls back exactly at deadline',async()=>{
 const data=fixture({method:false});const {item}=await due.submit(data,input,opts);
 assert.equal(Date.parse(item.autoVerifyUntil),now+45000);
 const restored=JSON.parse(JSON.stringify(item));
 assert.equal(due.verificationState(restored,now),'Verifying');
 assert.equal(due.verificationState(restored,now+44999),'Verifying');
 assert.equal(due.awaitingAuto(restored,now+44999),true);
 assert.equal(due.verificationState(restored,now+45000),'Pending Review');
 assert.equal(due.awaitingAuto(restored,now+45000),false);
 assert.equal(domain.dueForReseller(data,'12345'),300);
 const event=fixture().smsActivityEvents[0];
 due.verify(data,item,event);
 assert.equal(due.verificationState(item,now+45001),'Verified');
 assert.equal(item.previousDue,300);assert.equal(item.remainingDue,200);
 assert.equal(domain.dueForReseller(data,'12345'),200);
 assert.throws(()=>due.verify(data,item,event));
});
test('already matched receipt succeeds immediately without waiting, legacy pending remains reviewable',async()=>{
 const {item}=await due.submit(fixture(),input,opts);
 assert.equal(due.verificationState(item,now),'Verified');
 assert.equal(due.awaitingAuto(item,now),false);
 assert.equal(due.verificationState({status:'Pending'},now),'Pending Review');
 assert.equal(due.verificationState({status:'Rejected',autoVerifyUntil:new Date(now+45000).toISOString()},now),'Rejected');
});

test('WhatsApp reuses the shared receipt, ledger and duplicate guard with membership binding',async()=>{
 const data=fixture();data.resellers['12345'].createdAt='membership';
 await assert.rejects(due.submit(data,{...input,source:'whatsapp',waMembership:'other'},opts),/membership changed/);
 const r=await due.submit(data,{...input,source:'whatsapp',waMembership:'membership'},opts);
 assert.equal(r.item.source,'whatsapp');assert.equal(r.item.waMembership,'membership');assert.equal(r.item.status,'Confirmed');assert.equal(r.due,200);
 await assert.rejects(due.submit(data,input,opts),/already been submitted/);
 assert.equal(data.ledger.length,2);
});
test('WhatsApp payment handler submits exactly to the linked reseller and existing service',async()=>{
 const data=fixture();data.resellers['12345'].createdAt='membership';
 const {createPayment}=require('../lib/whatsapp-due-payment');
 const p=createPayment({data,identity:from=>from==='linked'?{id:'12345',membership:'membership'}:null,submit:i=>due.submit(data,i,opts),dueFor:id=>domain.dueForReseller(data,id),env:{BKASH_NUMBER:'01700000000'},now:()=>now,saveData:opts.save});
 assert.equal(await p.handle('pay:start',null,'other'),null);
 assert.equal((await p.handle('pay:start',null,'linked')).header.text,'CLEAR DUE');
 assert.equal((await p.handle(null,'100','linked')).header.text,'PAYMENT METHOD');
 assert.equal((await p.handle('pay:method:bKash',null,'linked')).header.text,'PAYMENT INSTRUCTIONS');
 assert.equal((await p.handle(null,tx,'linked')).header.text,'✓ PAYMENT VERIFIED');
 assert.equal(domain.dueForReseller(data,'12345'),200);
 assert.equal(data.dueClearanceRequests.length,1);
 assert.equal((await p.handle('pay:status',null,'linked')).header.text,'✓ PAYMENT VERIFIED');
 assert.equal(await p.handle('pay:status',null,'other'),null);
});

test('transaction-only Telegram due detects method and actual amount from all three trusted receipt formats',async()=>{
 for(const [method,from,text,id] of [
 ['bKash','bKash','You have received Tk 125.50. TrxID ABC123XYZ','ABC123XYZ'],
 ['Nagad','NAGAD','Money Received.\nAmount: Tk 125.50\nSender: 01700000000\nTxnID: NTEST123\nBalance: Tk 900.00','NTEST123'],
 ['Rocket','16216','Tk125.50 received from A/C:***111 Fee:Tk.90, Your A/C Balance: Tk133.87 TxnId:1234567890 Date:08-DEC-26 10:00:00 am.','1234567890']
 ]){
  const data=fixture({method:false});data.smsActivityEvents.push({id:'E',from,text,paymentMethod:method,transactionId:id,amountMinor:12550,status:'Manual Review',waitingForSubmission:true,receivedAt:new Date(now-1000).toISOString()});
  const result=await due.submit(data,{resellerId:'12345',source:'telegram',autoDetectPayment:true,transactionId:id},opts);
  assert.equal(result.item.status,'Confirmed');assert.equal(result.item.amount,125.5);assert.equal(result.item.paymentMethod,method);assert.equal(result.due,174.5);assert.equal(data.ledger.at(-1).credit,125.5);assert.equal(data.ledger.at(-1).paymentMethod,method);
  await assert.rejects(due.submit(data,{resellerId:'12345',source:'telegram',autoDetectPayment:true,transactionId:id},opts),/already been submitted/);
 }
});
test('transaction-only due waits without changing ledger; late SMS settles once; manual approval without receipt is blocked',async()=>{
 const data=fixture({method:false}),request={resellerId:'12345',source:'telegram',autoDetectPayment:true,transactionId:tx};
 const {item}=await due.submit(data,request,opts);assert.equal(item.amount,null);assert.equal(item.paymentMethod,null);assert.equal(item.status,'Pending');assert.equal(domain.dueForReseller(data,'12345'),300);
 assert.throws(()=>sms.assertUnusedPayment(data,item,'reseller_due'),/matching incoming SMS/);
 const event=fixture().smsActivityEvents[0];assert.equal(sms.classifySms(data,{from:event.from,text:event.text}).action,'auto_verify');
 due.verify(data,item,event);assert.equal(item.status,'Confirmed');assert.equal(item.amount,100);assert.equal(item.paymentMethod,'bKash');assert.equal(domain.dueForReseller(data,'12345'),200);
 assert.throws(()=>due.verify(data,item,event));
});
test('transaction-only excessive, stale, wrong sender, changed membership and competing claims never settle',async()=>{
 const request={resellerId:'12345',source:'telegram',autoDetectPayment:true,transactionId:tx};
 for(const data of [fixture({amount:400}),fixture({age:86400001}),fixture({method:false})]){
  const result=await due.submit(data,request,opts);assert.equal(result.item.status,'Pending');assert.equal(result.due,300);
 }
 const data=fixture({method:false});data.resellers['12345'].createdAt='original';const {item}=await due.submit(data,request,opts);data.resellers['12345'].createdAt='new';
 assert.throws(()=>due.verify(data,item,fixture().smsActivityEvents[0]),/access changed/);assert.equal(domain.dueForReseller(data,'12345'),300);
 const bogus=fixture({method:false});bogus.smsActivityEvents.push({...fixture().smsActivityEvents[0],from:'fake-bKash'});
 assert.equal((await due.submit(bogus,request,opts)).item.status,'Pending');
 const competing=fixture();competing.orders.push({transactionId:tx,paymentStatus:'Pending Verification'});await assert.rejects(due.submit(competing,request,opts),/already been submitted/);
});
