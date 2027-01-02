'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sms = require('../lib/sms-activity');

const sample = (overrides={}) => ({
  from:'bKash', text:'You have received Tk 45.00 from 01712345678. TrxID ABCD123456. Thank you.',
  sentStamp:'2026-11-09T10:00:00+06:00', receivedStamp:'2026-11-09T10:00:01+06:00', sim:'SIM 1', ...overrides
});

test('SMS Activity parser extracts bKash source, received amount, TrxID and payer number',()=>{
 const p=sms.parseBkashSms(sample());assert.equal(p.sourceMatch,true);assert.equal(p.received,true);assert.equal(p.amountMinor,4500);assert.equal(p.transactionId,'ABCD123456');assert.equal(p.payerPhone,'01712345678');
});

test('SMS Activity ignores a non-bKash source unless a sender filter is configured',()=>{
 assert.equal(sms.classifySms({smsActivityEvents:[]},sample({from:'01700000000'})).action,'ignored_source');
 assert.equal(sms.parseBkashSms(sample({from:'01700000000'}),{sender:'01700000000'}).sourceMatch,true);
});

test('SMS Activity auto-match requires one pending bKash order and exact amount',()=>{
 const data={smsActivityEvents:[],orders:[{id:'EH-001',paymentMethod:'bKash',transactionId:'ABCD123456',paymentStatus:'Pending Verification',price:45}],dueClearanceRequests:[]};
 const out=sms.classifySms(data,sample());assert.equal(out.action,'auto_verify');assert.equal(out.targetType,'customer_order');assert.equal(out.targetId,'EH-001');
});

test('SMS Activity auto-match supports reseller due clearance separately',()=>{
 const data={smsActivityEvents:[],orders:[],dueClearanceRequests:[{id:'DCR-1',paymentMethod:'bKash',transactionId:'ABCD123456',status:'Pending',amount:45}]};
 const out=sms.classifySms(data,sample());assert.equal(out.action,'auto_verify');assert.equal(out.targetType,'reseller_due');
});

test('SMS Activity sends unknown, outgoing, ambiguous, or amount-mismatched SMS to manual review',()=>{
 const data={smsActivityEvents:[],orders:[{id:'EH-001',paymentMethod:'bKash',transactionId:'ABCD123456',paymentStatus:'Pending Verification',price:50}],dueClearanceRequests:[]};
 assert.equal(sms.classifySms(data,sample()).action,'manual_review');
 assert.equal(sms.classifySms(data,sample({text:'Send Money Tk 45.00 to 01712345678. TrxID ABCD123456'})).action,'manual_review');
 assert.equal(sms.classifySms({smsActivityEvents:[],orders:[],dueClearanceRequests:[]},sample()).action,'manual_review');
});

test('SMS Activity detects repeated payload and previously verified transaction IDs',()=>{
 const payload=sample(),fingerprint=sms.smsFingerprint(payload);
 assert.equal(sms.classifySms({smsActivityEvents:[{fingerprint}]},payload).action,'duplicate_payload');
 assert.equal(sms.classifySms({smsActivityEvents:[{transactionId:'ABCD123456',status:'Auto Verified'}],orders:[],dueClearanceRequests:[]},payload).action,'duplicate_transaction');
});

test('SMS Activity manual review queue and webhook authorization are wired in the server',()=>{
 const fs=require('node:fs');const path=require('node:path');const source=fs.readFileSync(path.join(__dirname,'..','index.js'),'utf8');
 assert.match(source,/app\.post\('\/webhook\/sms-activity'/);
 assert.match(source,/function webhookTokenMatches\(req\)/);
 assert.match(source,/crypto\.timingSafeEqual\(a,b\)/);
 assert.match(source,/app\.get\('\/api\/admin\/sms-activity\/events'/);
 assert.match(source,/app\.post\('\/api\/admin\/sms-activity\/events\/:id\/resolve'/);
});

test('manual confirmation and automatic SMS cannot reuse an already consumed transaction',()=>{
 const order={id:'ORDER-1',paymentMethod:'bKash',transactionId:'ABCD123456',paymentStatus:'Pending Verification',price:45};
 const due={id:'DUE-1',paymentMethod:'bKash',transactionId:' abcd123456 ',status:'Pending',amount:45};
 const data={orders:[order],dueClearanceRequests:[due],ledger:[],smsActivityEvents:[]};
 sms.assertUnusedPayment(data,order,'customer_order');
 order.paymentStatus='Verified';
 assert.throws(()=>sms.assertUnusedPayment(data,order,'customer_order'),/no longer awaiting/);
 assert.throws(()=>sms.assertUnusedPayment(data,due,'reseller_due'),/already verified/);
 assert.equal(sms.classifySms(data,sample()).action,'duplicate_transaction');
});
test('confirmed reseller due prevents a subsequent customer payment on same transaction',()=>{
 const order={id:'ORDER-1',paymentMethod:'bKash',transactionId:'ABCD123456',paymentStatus:'Pending Verification',price:45};
 const due={id:'DUE-1',paymentMethod:'bKash',transactionId:'ABCD123456',status:'Pending',amount:45};
 const data={orders:[order],dueClearanceRequests:[due],ledger:[],smsActivityEvents:[]};
 sms.assertUnusedPayment(data,due,'reseller_due');due.status='Confirmed';
 assert.throws(()=>sms.assertUnusedPayment(data,order,'customer_order'),/already verified/);
 assert.equal(sms.classifySms(data,sample()).action,'duplicate_transaction');
});
test('sandbox records never become live SMS verification targets',()=>{
 const order={id:'SANDBOX',isTest:true,paymentMethod:'bKash',transactionId:'76G5CNQF',paymentStatus:'Pending Verification',price:45};
 const data={orders:[order],dueClearanceRequests:[],ledger:[],smsActivityEvents:[]};
 assert.throws(()=>sms.assertUnusedPayment(data,order,'customer_order'),/Test payments/);
 assert.equal(sms.classifySms(data,sample({text:'You have received Tk 45.00. TrxID 76G5CNQF.'})).action,'manual_review');
 assert.equal(order.paymentStatus,'Pending Verification');
});
test('lookalike senders, balances, refund receipts and invalid amounts fail closed',()=>{
 const order={id:'ORDER-1',paymentMethod:'bKash',transactionId:'ABCD123456',paymentStatus:'Pending Verification',price:45};
 const data={orders:[order],dueClearanceRequests:[],ledger:[],smsActivityEvents:[]};
 assert.equal(sms.classifySms(data,sample({from:'fake-bKash'})).action,'ignored_source');
 for(const text of ['Balance Tk 45.00. TrxID ABCD123456.','You have received Tk 45.00. Refunded. TrxID ABCD123456.','You have received Tk 45.001. TrxID ABCD123456.','You have received Tk 45.00. TrxID ABCD123456. TrxID ZZZZ123456.']){
   assert.notEqual(sms.classifySms(data,sample({text})).action,'auto_verify');
 }
 assert.equal(sms.amountToMinor('0'),null);
 assert.equal(sms.amountToMinor('45.001'),null);
});

test('simulation is isolated and covers both manual/auto ordering',()=>{
 const out=sms.runPaymentSimulation('76G5CNQF',45);
 assert.equal(out.amountMinor,4500);
 assert.equal(Object.keys(out.checks).length,6);
 assert.equal(Object.values(out.checks).every(Boolean),true);
 assert.throws(()=>sms.runPaymentSimulation('bad',45),/valid test/);
 assert.throws(()=>sms.runPaymentSimulation('76G5CNQF',0),/valid test/);
});

test('deferred customer matching requires one fresh explicitly unmatched receipt and exact amount',()=>{
 const now=Date.parse('2026-12-08T00:00:00Z');
 const order={id:'ORDER-1',paymentMethod:'bKash',transactionId:'ABCD123456',paymentStatus:'Pending Verification',price:45};
 const event={id:'SMS-1',status:'Manual Review',waitingForSubmission:true,receivedAt:new Date(now-60000).toISOString(),from:'bKash',text:'You have received Tk 45.00. TrxID ABCD123456.',transactionId:'ABCD123456',amountMinor:4500};
 const data={orders:[order],dueClearanceRequests:[],ledger:[],smsActivityEvents:[event]};
 assert.equal(sms.findDeferredCustomerReceipt(data,order,{now}),event);
 for(const bad of [{waitingForSubmission:false},{receivedAt:new Date(now-259200001).toISOString()},{receivedAt:new Date(now+1).toISOString()},{from:'fake-bKash'},{amountMinor:4501},{text:'You have received Tk 45.00. Refunded. TrxID ABCD123456.'},{status:'Manually Verified'}]){
   assert.equal(sms.findDeferredCustomerReceipt({...data,smsActivityEvents:[{...event,...bad}]},order,{now}),null);
 }
 assert.equal(sms.findDeferredCustomerReceipt({...data,smsActivityEvents:[event,{...event,id:'SMS-2'}]},order,{now}),null);
 assert.equal(sms.findDeferredCustomerReceipt({...data,ledger:[{transactionId:order.transactionId}]},order,{now}),null);
 assert.equal(sms.findDeferredCustomerReceipt({...data,dueClearanceRequests:[{transactionId:order.transactionId,status:'Pending',paymentMethod:'bKash'}]},order,{now}),null);
 assert.equal(sms.findDeferredCustomerReceipt(data,{...order,isTest:true},{now}),null);
 assert.equal(sms.findDeferredCustomerReceipt(data,{...order,price:46},{now}),null);
});
test('sandbox webhook requires explicit marker and independent expected values',()=>{
 const payload={testMode:true,from:'bKash',text:'[SANDBOX] You have received Tk 45.00. TrxID TEST1234.',expectedTransactionId:'TEST1234',expectedAmount:45};
 assert.equal(sms.inspectSandboxRequest(payload).action,'test_auto_verified');
 assert.equal(sms.inspectSandboxRequest({...payload,expectedAmount:46}).action,'test_manual_review');
 assert.equal(sms.inspectSandboxRequest({...payload,expectedTransactionId:'TEST1235'}).action,'test_manual_review');
 assert.equal(sms.inspectSandboxRequest({...payload,from:'fake-bKash'}).action,'test_manual_review');
 assert.throws(()=>sms.inspectSandboxRequest({...payload,testMode:false}),/Explicit testMode/);
 assert.throws(()=>sms.inspectSandboxRequest({...payload,text:payload.text.slice(10)}),/Explicit testMode/);
 assert.notEqual(sms.parseBkashSms(payload).received,true);
});

test('manual review acknowledgement waits for durable storage and survives notification failure',async()=>{
 const fs=require('node:fs'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'..','index.js'),'utf8');
 const start=source.indexOf('async function acknowledgeManualReview(event,res){');
 const end=source.indexOf('\nfunction reconcileDeferredCustomerPayment',start);
 assert.ok(start>=0&&end>start);
 const create=new Function('saveData','notifySmsManualReview','console',source.slice(start,end)+'\nreturn acknowledgeManualReview;');
 const event={id:'TEST',reason:'unmatched'};
 const reply=()=>({status(n){this.code=n;return this;},json(o){this.body=o;return this;}});
 let notified=false;
 let result=reply();
 await create(async({strict})=>{assert.equal(strict,true);throw Error('offline');},async()=>{notified=true;},{warn(){}})(event,result);
 assert.equal(result.code,503);assert.equal(result.body.stored,false);assert.equal(notified,false);
 result=reply();
 await create(async({strict})=>assert.equal(strict,true),async()=>{throw Error('notification unavailable');},{warn(){}})(event,result);
 assert.equal(result.code,202);assert.equal(result.body.stored,true);
});

test('reseller submission reconciles fresh SMS received before TrxID, with the same safeguards as customers',()=>{
 const now=Date.parse('2026-12-08T00:00:00Z');
 const request={id:'DUE-1',resellerId:'R-1',status:'Pending',paymentMethod:'bKash',transactionId:'ABCD123456',amount:45};
 const event={id:'SMS-1',status:'Manual Review',waitingForSubmission:true,receivedAt:new Date(now-60000).toISOString(),from:'bKash',text:'You have received Tk 45.00. TrxID ABCD123456.',transactionId:'ABCD123456',amountMinor:4500};
 const data={orders:[],dueClearanceRequests:[request],ledger:[],smsActivityEvents:[event]};
 assert.equal(sms.findDeferredResellerReceipt(data,request,{now}),event);
 assert.equal(sms.classifySms({...data,smsActivityEvents:[]},sample()).targetType,'reseller_due');
 for(const bad of [{waitingForSubmission:false},{receivedAt:new Date(now-259200001).toISOString()},{from:'fake-bKash'},{amountMinor:4501},{status:'Manually Verified'}]){
  assert.equal(sms.findDeferredResellerReceipt({...data,smsActivityEvents:[{...event,...bad}]},request,{now}),null);
 }
 assert.equal(sms.findDeferredResellerReceipt({...data,ledger:[{transactionId:request.transactionId}]},request,{now}),null);
 assert.equal(sms.findDeferredResellerReceipt({...data,orders:[{paymentMethod:'bKash',paymentStatus:'Pending Verification',transactionId:request.transactionId,price:45}]},request,{now}),null);
 for(const patch of [{sandbox:true},{status:'Confirmed'},{amount:46},{paymentMethod:'Nagad'}]){
  const target={...request,...patch};
  assert.equal(sms.findDeferredResellerReceipt({...data,dueClearanceRequests:[target]},target,{now}),null);
 }
 assert.equal(sms.findDeferredResellerReceipt({...data,smsActivityEvents:[event,{...event,id:'SMS-2'}]},request,{now}),null);
});

test('Nagad and Rocket match both payment targets; fee and balance never count as amount',()=>{
 const receipts=[
 {from:'NAGAD',text:'Money Received.\nAmount: Tk 310.00\nSender: 01700000000\nRef: N/A\nTxnID: TESTN123\nBalance: Tk 1091.35\n08/12/2026 10:00',method:'Nagad',id:'TESTN123',amount:310},
 {from:'16216',text:'Tk100.00 received from A/C:***111 Fee:Tk.90, Your A/C Balance: Tk133.87 TxnId:1234567890 Date:08-DEC-26 10:00:00 am.',method:'Rocket',id:'1234567890',amount:100}
 ];
 for(const p of receipts){
 const payload=sms.decodeSmsPayload(p.text+'|||'+p.from+'|||2026-12-08 10:00:00');
 assert.equal(payload.text,p.text);
 const parsed=sms.parsePaymentSms(payload);assert.equal(parsed.paymentMethod,p.method);assert.equal(parsed.amountMinor,p.amount*100);
 const order={id:'O',paymentMethod:p.method,transactionId:p.id,price:p.amount,paymentStatus:'Pending Verification'};
 const due={id:'D',paymentMethod:p.method,transactionId:p.id,amount:p.amount,status:'Pending'};
 const data={orders:[order],dueClearanceRequests:[],smsActivityEvents:[],ledger:[]};
 assert.equal(sms.classifySms(data,payload).action,'auto_verify');
 assert.equal(sms.classifySms({...data,orders:[],dueClearanceRequests:[due]},payload).targetType,'reseller_due');
 assert.equal(sms.classifySms(data,{...payload,from:'fake-'+p.from}).action,'ignored_source');
 assert.notEqual(sms.classifySms(data,{...payload,text:p.text+' OTP 123456'}).action,'auto_verify');
 assert.notEqual(sms.classifySms(data,{...payload,text:p.text+' TxnID: DIFFERENT123'}).action,'auto_verify');
 for(const patch of [{paymentMethod:'bKash'},{price:p.amount+1},{isTest:true}]){
 assert.notEqual(sms.classifySms({...data,orders:[{...order,...patch}]},payload).action,'auto_verify');
 }
 const now=Date.parse('2026-12-08T08:00:00Z'),event={id:'E',from:p.from,text:p.text,paymentMethod:p.method,transactionId:p.id,amountMinor:p.amount*100,status:'Manual Review',waitingForSubmission:true,receivedAt:new Date(now-1000).toISOString()};
 assert.equal(sms.findDeferredCustomerReceipt({...data,smsActivityEvents:[event]},order,{now}),event);
 assert.equal(sms.findDeferredResellerReceipt({...data,orders:[],dueClearanceRequests:[due],smsActivityEvents:[event]},due,{now}),event);
 assert.equal(sms.receiptMatchesTarget({...order,paymentMethod:'bKash'},event,'customer_order'),false);
 assert.equal(sms.classifySms({...data,ledger:[{transactionId:p.id}]},payload).action,'duplicate_transaction');
 assert.equal(sms.inspectSandboxRequest({...payload,text:'[SANDBOX] '+p.text,testMode:true,expectedAmount:p.amount,expectedTransactionId:p.id}).action,'test_auto_verified');
 }
 assert.throws(()=>sms.decodeSmsPayload('a|||b'),/Expected SMS/);
 assert.throws(()=>sms.decodeSmsPayload('a|||b|||c|||d'),/Expected SMS/);
});

 test('customer method is inferred from trusted incoming SMS, with both arrival sequences and legacy wrong method',()=>{
 const now=Date.now();const receipts=[{from:'bKash',text:'You have received Tk 100.00. TrxID BKTEST123.',id:'BKTEST123',method:'bKash'},{from:'NAGAD',text:'Money Received.\nAmount: Tk 100.00\nSender: 01700000000\nTxnID: NGTEST123\nBalance: Tk 999.00',id:'NGTEST123',method:'Nagad'},{from:'16216',text:'Tk100.00 received from A/C:***111 Fee:Tk.90, Your A/C Balance: Tk133.87 TxnId:1234567890 Date:08-DEC-26 10:00:00 am.',id:'1234567890',method:'Rocket'}];
 for(const r of receipts){const p=sms.parsePaymentSms(r),order={id:'ORDER',customerId:'123456',orderType:'Subscription',paymentMethodAuto:true,transactionId:r.id,price:100,paymentStatus:'Pending Verification'},data={orders:[order],ledger:[],dueClearanceRequests:[],smsActivityEvents:[]};assert.equal(p.paymentMethod,r.method);assert.equal(sms.classifySms(data,r).action,'auto_verify');const event={id:'SMS',from:r.from,text:r.text,paymentMethod:r.method,transactionId:r.id,amountMinor:10000,receivedAt:new Date(now-1000).toISOString(),status:'Manual Review',waitingForSubmission:true};assert.equal(sms.findDeferredCustomerReceipt({...data,smsActivityEvents:[event]},order,{now}),event);const old={...order,paymentMethodAuto:false,paymentMethod:r.method==='bKash'?'Nagad':'bKash'};assert.equal(sms.classifySms({...data,orders:[old]},r).action,'auto_verify');assert.equal(sms.receiptMatchesTarget(old,event,'customer_order'),true);assert.equal(sms.classifySms({...data,orders:[{...order,price:101}]},r).action,'manual_review');assert.equal(sms.classifySms({...data,dueClearanceRequests:[{transactionId:r.id,status:'Pending',paymentMethod:'bKash',amount:100}]},r).action,'manual_review');assert.equal(sms.classifySms({...data,ledger:[{transactionId:r.id}]},r).action,'duplicate_transaction');assert.equal(sms.receiptMatchesTarget({...order,resellerId:'R1',amount:100,paymentMethod:'Unknown'},event,'reseller_due'),false);}
 });


test('Nagad NPSB bank receipt uses received amount, not balance, and matches both payment flows safely',()=>{
 const text="Tk 50.00 received from Ac. 2050**********000 via NPSB. \nFrom: Islami Bank Bangladesh PLC\nTxn ID: TEST534E\nBalance: Tk 65.25\n19/11/2026 09:54";
 const payload=sample({from:'Nagad',text});
 const p=sms.parsePaymentSms(payload);
 assert.equal(p.paymentMethod,'Nagad');assert.equal(p.received,true);assert.equal(p.amountMinor,5000);assert.equal(p.transactionId,'TEST534E');assert.equal(p.payerPhone,null);
 const order={id:'NPSB-TEST',paymentMethodAuto:true,transactionId:'TEST534E',paymentStatus:'Pending Verification',price:50};
 const data={orders:[order],dueClearanceRequests:[],ledger:[],smsActivityEvents:[]};
 assert.equal(sms.classifySms(data,payload).action,'auto_verify');
 assert.equal(sms.classifySms({...data,orders:[{...order,price:65.25}]},payload).action,'manual_review');
 assert.equal(sms.classifySms({...data,orders:[],dueClearanceRequests:[{id:'DUE-TEST',transactionOnly:true,transactionId:'TEST534E',status:'Pending'}]},payload).action,'auto_verify');
 assert.equal(sms.classifySms({...data,ledger:[{transactionId:'TEST534E'}]},payload).action,'duplicate_transaction');
 assert.equal(sms.classifySms(data,{...payload,from:'friend'}).action,'ignored_source');
 for(const bad of [text+' OTP 1234',text+' Txn ID: OTHER123',text+' extra text',text.replace('received from','sent to'),text.replace('50.00','50.001'),text.replace('via NPSB','via OTHER'),text.replace('Bank Bangladesh','Other Bangladesh')]){
   assert.notEqual(sms.classifySms(data,{...payload,text:bad}).action,'auto_verify');
 }
});


test('bKash proposed bank template uses authenticated wallet sender and complete receipt',()=>{
 const text="Tk 50.00 received from Ac. 2050**********000 via NPSB.\nFrom: Example Bank PLC\nTxn ID: TESTBK53\nBalance: Tk 65.25\n19/11/2026 09:54",payload=sample({from:'bKash',text});
 const order={id:'BANK-TEST',paymentMethodAuto:true,transactionId:'TESTBK53',paymentStatus:'Pending Verification',price:50};
 const data={orders:[order],dueClearanceRequests:[],ledger:[],smsActivityEvents:[]};
 assert.equal(sms.parsePaymentSms(payload).paymentMethod,'bKash');
 assert.equal(sms.classifySms(data,payload).action,'auto_verify');
 assert.equal(sms.classifySms({...data,orders:[{...order,price:65.25}]},payload).action,'manual_review');
 assert.equal(sms.classifySms(data,{...payload,from:'friend'}).action,'ignored_source');
 for(const bad of [text+' OTP 1234',text+' Txn ID: OTHER123',text+' unknown',text.replace('received from','sent to')])assert.notEqual(sms.classifySms(data,{...payload,text:bad}).action,'auto_verify');
});

test('bKash iBanking deposit parser accepts variable bank names and ignores fee and balance',()=>{
 const cases=[
  {bank:'City Bank',amount:'75.00',balance:'2,280.06',tx:'EA26NNSH1Y'},
  {bank:'Eastern Bank PLC',amount:'125.50',balance:'2,405.56',tx:'EA26NNSH2Z'}
 ];
 for(const item of cases){
  const text=`You have received deposit from iBanking of Tk ${item.amount} from ${item.bank}. Fee Tk 0.00. Balance Tk ${item.balance}. TrxID ${item.tx} at 02/01/2027 02:17`;
  const payload={from:'bKash',text};
  const parsed=sms.parsePaymentSms(payload);
  assert.equal(parsed.paymentMethod,'bKash');
  assert.equal(parsed.sourceMatch,true);
  assert.equal(parsed.received,true);
  assert.equal(parsed.amountMinor,Math.round(Number(item.amount)*100));
  assert.equal(parsed.transactionId,item.tx);
  const order={id:'IBANK-TEST',paymentMethodAuto:true,transactionId:item.tx,paymentStatus:'Pending Verification',price:Number(item.amount)};
  const data={orders:[order],dueClearanceRequests:[],ledger:[],smsActivityEvents:[]};
  assert.equal(sms.classifySms(data,payload).action,'auto_verify');
  assert.equal(sms.classifySms({...data,orders:[{...order,price:Number(item.balance.replace(',',''))}]},payload).action,'manual_review');
  assert.equal(sms.classifySms(data,{...payload,from:'fake-bKash'}).action,'ignored_source');
  assert.notEqual(sms.classifySms(data,{...payload,text:text.replace('deposit','withdrawal')}).action,'auto_verify');
  assert.notEqual(sms.classifySms(data,{...payload,text:text+' OTP 123456'}).action,'auto_verify');
 }
});
