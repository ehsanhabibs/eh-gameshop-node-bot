'use strict';
const crypto=require('node:crypto');
const sms=require('./sms-activity');
const domain=require('./domain');
const reasons=['Payment already received','Service cancelled','Refund adjustment','Balance correction','Other'];
// The delivery balance recognizes charges only once fulfilled. Preserve
// the part of displayed advance already committed to outstanding charges.
function advanceBreakdown(data,rid){
 rid=String(rid);const balance=Math.round(domain.dueForReseller(data,rid)*100);
 const raw=(data.ledger||[]).filter(r=>!r.isTest&&!r.sandbox&&String(r.resellerId)===rid).reduce((sum,r)=>sum+Math.round(Number(r.debit||0)*100)-Math.round(Number(r.credit||0)*100),0);
 if(!Number.isSafeInteger(balance)||!Number.isSafeInteger(raw)||raw<balance)throw Error('Balance needs ledger review.');
 const displayed=Math.max(0,-balance),correctable=Math.min(displayed,Math.max(0,-raw));
 return {displayed,correctable,pending:raw-balance,protected:displayed-correctable};
}
function quote(data,rid,mode,amount,reason,tx=''){
 rid=String(rid);if(!data.resellers?.[rid])throw Error('Reseller not found');
 const before=Math.round(domain.dueForReseller(data,rid)*100),n=Math.round(Number(amount)*100);
 if(mode==='advance_clear'||mode==='advance_reduce'){
  if(reason!=='Balance correction'||String(tx||'').trim())throw Error('Advance correction cannot be recorded as a payment');
  if(!Number.isSafeInteger(before)||before>=0)throw Error('No advance balance to correct');
  if((data.dueClearanceRequests||[]).some(r=>String(r.resellerId)===rid&&String(r.status).toLowerCase()==='pending'))throw Error('Resolve pending payments before correcting advance');
  const b=advanceBreakdown(data,rid);
  if(!b.correctable)throw Error('No uncommitted advance to correct. Review pending orders: deliver or cancel them first.');
  const reduction=mode==='advance_clear'?b.correctable:n;
  if(!Number.isSafeInteger(reduction)||reduction<=0||reduction>b.correctable||(mode==='advance_reduce'&&Math.abs(Number(amount)*100-n)>0.000001))throw Error('Enter an amount up to the correctable advance: ৳'+(b.correctable/100).toFixed(2)+' (maximum two decimals).');
  return {rid,mode,amount:mode==='advance_clear'?0:n/100,reason,tx:'',before:before/100,after:(before+reduction)/100,delta:reduction/100,requestId:null,pendingCharges:b.pending/100,protectedAdvance:b.protected/100};
 }
 if(!['set','minus','plus','clear'].includes(mode)||!reasons.includes(reason))throw Error('Invalid adjustment');
 if(mode!=='clear'&&(!Number.isFinite(n)||n<0||n>100000000||Math.abs(Number(amount)*100-n)>0.000001))throw Error('Enter a valid amount with up to two decimals');
 const after=mode==='clear'?0:mode==='set'?n:mode==='minus'?before-n:before+n;
 if(after<0||before<0||after===before)throw Error('Adjustment must change a nonnegative due without creating advance');
 tx=String(tx||'').trim().toUpperCase();
 if(reason==='Payment already received'&&after>=before)throw Error('Payment must reduce due');
 if(tx&&(!/^[A-Z0-9]{4,100}$/.test(tx)||reason!==reasons[0]||sms.transactionUsed(data,tx)))throw Error('Invalid or already used Transaction ID');
 const pending=(data.dueClearanceRequests||[]).filter(r=>String(r.resellerId)===rid&&r.status==='Pending');
 const matches=(data.dueClearanceRequests||[]).filter(r=>String(r.transactionId||'').toUpperCase()===tx&&tx);
 if(matches.some(r=>String(r.resellerId)!==rid||r.status!=='Pending'))throw Error('Transaction belongs to another or closed request');
 if(pending.some(r=>String(r.transactionId||'').toUpperCase()!==tx))throw Error('Resolve other pending payments before adjustment');
 if(matches.length>1||matches.some(r=>r.amount!=null&&Math.round(Number(r.amount)*100)!==before-after))throw Error('Pending payment amount does not match reduction');
 if(tx&&(data.orders||[]).some(o=>String(o.transactionId||'').toUpperCase()===tx))throw Error('Transaction belongs to an order');
 return {rid,mode,amount:mode==='clear'?0:n/100,reason,tx,before:before/100,after:after/100,delta:(after-before)/100,requestId:matches[0]?.id||null};
}
function apply(data,q,admin){
 if(JSON.stringify(quote(data,q.rid,q.mode,q.amount,q.reason,q.tx))!==JSON.stringify(q))throw Error('Balance changed; reopen adjustment');
 const now=new Date().toISOString(),entry={id:'DUE-ADJ-'+crypto.randomUUID(),resellerId:q.rid,type:q.mode.startsWith('advance_')?'ADVANCE_ADJUSTMENT':'DUE_ADJUSTMENT',debit:Math.max(0,q.delta),credit:Math.max(0,-q.delta),balanceDelta:q.delta,createdAt:now,confirmedBy:String(admin),note:q.reason,previousDue:q.before,remainingDue:q.after,...(q.tx?{transactionId:q.tx}:{}),...(q.requestId?{requestId:q.requestId}:{})};
 const request=(data.dueClearanceRequests||[]).find(r=>r.id===q.requestId);
 (data.ledger||=[]).push(entry);
 if(request)Object.assign(request,{status:'Confirmed',amount:-q.delta,previousDue:q.before,remainingDue:q.after,confirmedAt:now,confirmedBy:String(admin),ledgerId:entry.id,manualAdjustment:true});
 return entry;
}
module.exports={quote,apply,reasons,advanceBreakdown};
