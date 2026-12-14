'use strict';
const crypto=require('node:crypto');
const sms=require('./sms-activity');
const domain=require('./domain');
const access=require('./reseller-access');
const tx=v=>String(v||'').trim().toUpperCase();
const AUTO_VERIFY_MS=45000;
function awaitingAuto(request,now=Date.now()){return request?.status==='Pending'&&Number.isFinite(Date.parse(request.autoVerifyUntil))&&now<Date.parse(request.autoVerifyUntil);}
function verificationState(request,now=Date.now()){return request.status==='Confirmed'?'Verified':request.status==='Rejected'?'Rejected':awaitingAuto(request,now)?'Verifying':'Pending Review';}
function verify(data,request,event,options={}){
 sms.assertUnusedPayment(data,request,'reseller_due',event.id);
 if(request.status!=='Pending'||!sms.receiptMatchesTarget(request,event,'reseller_due',options))throw Error('Due request no longer matches this SMS payment');
 const before=domain.resellerBalance(data,request.resellerId);
 const parsed=sms.parsePaymentSms({from:event.from,text:event.text},options);
 const amount=request.transactionOnly?parsed.amountMinor/100:request.amount,method=parsed.paymentMethod;
 const row=domain.settleResellerDue(data,request.resellerId,amount,{transactionId:event.transactionId,paymentMethod:method,confirmedBy:'SMS Activity',requestId:request.id,note:'SMS verified reseller payment',allowAdvance:request.transactionOnly===true});
 const after=domain.resellerBalance(data,request.resellerId);
 Object.assign(request,{amount,paymentMethod:method,previousDue:before.due,previousAdvance:before.advance,remainingDue:after.due,advanceBalance:after.advance,amountAppliedToDue:Math.min(before.due,amount),advanceAdded:Math.round(Math.max(0,amount-before.due)*100)/100,status:'Confirmed',confirmedAt:new Date().toISOString(),confirmedBy:'SMS Activity',ledgerId:row.id,autoVerifiedAt:new Date().toISOString()});return row;
}
function reconcile(data,request,options={}){
 const event=sms.findDeferredResellerReceipt(data,request,options);
 if(!event)return null;
 verify(data,request,event,options);
 Object.assign(event,{status:'Auto Verified',waitingForSubmission:false,reason:'Matched after reseller submitted Transaction ID',linkedType:'reseller_due',linkedId:request.id});return event;
}
async function submit(data,input,{save,sender='',now=Date.now()}){
 const id=String(input.resellerId),r=data.resellers?.[id],transactionOnly=input.transactionOnly===true||(input.amount==null&&input.paymentMethod==null),amount=transactionOnly?null:Number(input.amount),due=domain.dueForReseller(data,id),method=transactionOnly?null:String(input.paymentMethod||''),transactionId=tx(input.transactionId);
 if(input.source==='whatsapp'&&(!input.waMembership||input.waMembership!==r?.createdAt))throw Error('WhatsApp membership changed');
 if(!access.enabled(r))throw Error('Active reseller credit access required');
 if(!transactionOnly&&(!Number.isFinite(amount)||amount<=0||amount>due||Math.abs(amount*100-Math.round(amount*100))>0.000001))throw Error('Enter an amount up to your current due ৳'+due+' (maximum two decimal places)');
 if(!transactionOnly&&!['bKash','Nagad','Rocket'].includes(method))throw Error('Choose a supported payment method');
 if(!/^[A-Z0-9]{4,100}$/.test(transactionId))throw Error('Enter a valid Transaction ID');
 if((data.dueClearanceRequests||[]).some(x=>tx(x.transactionId)===transactionId)||(data.orders||[]).some(x=>tx(x.transactionId)===transactionId)||sms.transactionUsed(data,transactionId))throw Error('This Transaction ID has already been submitted');
 let stamp=Math.floor(now);const requests=data.dueClearanceRequests||=[];while(requests.some(x=>x.id==='DCR-'+stamp))stamp++;
 const item={id:'DCR-'+stamp,resellerId:id,resellerName:r.name||id,amount,paymentMethod:method,transactionOnly,transactionId,status:'Pending',autoVerifyUntil:new Date(now+AUTO_VERIFY_MS).toISOString(),previousDue:Math.max(0,due),previousAdvance:Math.max(0,-due),createdAt:new Date(now).toISOString(),source:input.source==='whatsapp'?'whatsapp':input.source==='telegram'?'telegram':'miniapp',...(input.source==='whatsapp'?{waMembership:r.createdAt}:{})};
 requests.push(item);
 let event=null;
 // Financial matching is synchronous before the persistence await.
 try{event=reconcile(data,item,{sender,now});}catch(e){console.warn('Deferred due match blocked',item.id,e.message);}
 // Never report a settlement as successful until the durable write succeeds.
 // On uncertain persistence keep the transaction reserved in memory rather than allowing a duplicate.
 try{await save({strict:true});}catch(e){const err=Error('Payment submission persistence unavailable. Contact support before retrying.');err.persistenceUncertain=true;throw err;}
 return {item,event,due:domain.dueForReseller(data,id)};
}
function knownReceipt(data,input,now=Date.now()){
 const id=tx(input);if(!/^[A-Z0-9]{6,24}$/.test(id)||sms.transactionUsed(data,id))return false;
 const events=(data.smsActivityEvents||[]).filter(e=>tx(e.transactionId)===id);
 if(events.length!==1)return false;const e=events[0],age=now-Date.parse(e.receivedAt);
 return e.status==='Manual Review'&&e.waitingForSubmission===true&&Number.isFinite(age)&&age>=0&&age<=86400000&&e.amountMinor>0;
}
module.exports={verify,reconcile,submit,knownReceipt,awaitingAuto,verificationState,AUTO_VERIFY_MS};
