'use strict';
const money=v=>{const n=Number(v),m=Math.round(n*100);if(!Number.isFinite(n)||!Number.isSafeInteger(m)||m<0||m>100000000000||Math.abs(n*100-m)>0.00001)throw Error('Invalid payment amount');return m;};
const id=v=>String(v??'');
const tx=v=>id(v).trim().toUpperCase();
const live=o=>o&&!o.resellerId&&!o.isTest&&!o.sandbox&&!o.testMode&&/^\d{5,20}$/.test(id(o.customerId));
const pending=new WeakSet();
const markPending=o=>pending.add(o),finish=o=>pending.delete(o),isPending=o=>Boolean(o&&pending.has(o));
const closed=o=>['Cancelled','Canceled'].includes(o.status);
const deliveryEvidence=o=>['deliveredAt','completedAt','assignedAt','stockId','stockProfileId','deliveryAttempt','deliveryError','directDelivery','manualDelivery','accountEmail','accountPassword','customerNotifiedAt','deliverySnapshot','purchaseCompletedAt','reservedForItemId','assignedOrderItemId','refundedAt','refundTransactionId','refundAmount','refund','paymentTransfer'].some(k=>Boolean(o[k]))||(o.telegramMessages||[]).some(r=>/delivery/i.test(r.kind||''))||(o.history||[]).some(h=>/refund|deliver(?:ed|y_attempt|y_completed)|assign(?:ed|ment)|restock|transfer/i.test(h.action||''));
// Only the existing Family cancellation workflow can establish that an
// invitation order is fully cancelled and has a payment awaiting settlement.
const family=o=>Boolean(o?.customerFamilyAuto&&o.type==='family'&&o.fulfillmentType==='invite');
const unfulfilledStatus=new Set(['Awaiting Stock','Manual Delivery','Pending Purchase','Awaiting UID','Hold','Accepted','Cancelled','Canceled']);
const unsentReasons=new Set(['GOOGLE_RECHECK_UNSENT','CONFIRMED_UNSENT','GOOGLE_SEND_NOT_READY','GOOGLE_PAGE_UNAVAILABLE','MANAGER_NOT_VERIFIED','GOOGLE_INVITE_UNAVAILABLE','GOOGLE_APPROVAL_REQUIRED','GOOGLE_EMAIL_FIELD_AMBIGUOUS','GOOGLE_EMAIL_CHOICE_AMBIGUOUS','GOOGLE_EMAIL_NOT_VERIFIED','ORDER_CHANGED']);
function familyCreditError(data,o){
 const c=o.familyCancellation;
 if(!closed(o)||!c||c.refundPending!==true||c.dueCredit!==0||c.ledgerId||!c.by||!Number.isFinite(Date.parse(c.at))||c.creditIssuedAt||c.refundedAt)return 'Cancel the undelivered Family order through the verified cancellation flow first; confirm no refund was made.';
 if(o.items.some(i=>!closed(i)||i.replacementCount||i.replacedAt||(i.history||[]).some(h=>['Completed','Delivered','Sent','Invited'].includes(h.status))))return 'Family item is not confirmed undelivered.';
 const jobs=(data.youtubeFamilyInvites||[]).filter(j=>id(j.orderId)===id(o.id));
 if(jobs.some(j=>!o.items.some(i=>id(i.id)===id(j.itemId)&&String(i.email||'').toLowerCase()===String(j.email||'').toLowerCase())||j.sentAt||j.invitedAt||j.deliveredAt||j.replacedAt||j.replacement||j.replacementPending||j.source==='replacement'||!((j.state==='cancelled'&&j.cancelReason==='ADMIN_VERIFIED_UNSENT')||(j.state==='failed'&&unsentReasons.has(j.reason)))))return 'Family invitation history requires manual reconciliation; no credit was issued.';
 return '';
}
function findOrder(data,ref){
 const key=id(ref).trim().toUpperCase();if(!key)return null;
 const matches=(data.orders||[]).filter(o=>id(o.id).toUpperCase()===key||id(o.orderCode).toUpperCase()===key||(o.items||[]).some(i=>id(i.id).toUpperCase()===key));
 if(matches.length!==1)return null;
 const o=matches[0];
 if(id(o.id).toUpperCase()!==key&&id(o.orderCode).toUpperCase()!==key&&o.items.length!==1)throw Error('Use the parent Order ID for a multi-item order. Partial credit requires manual reconciliation.');
 return o;
}
function sourceError(data,o){
 if(!live(o)||!['Subscription','Free Fire Top-up'].includes(o.orderType)||o.paymentStatus!=='Verified'||!unfulfilledStatus.has(o.status)||o.customerCreditIssued||o.customerCredit||(o.customerFamilyAuto&&!family(o))||!o.paymentVerifiedBy||!Number.isFinite(Date.parse(o.paymentVerifiedAt))||!tx(o.transactionId)||tx(o.transactionId).length<5)return 'Select a verified, undelivered customer order with an original Transaction ID.';
 if(deliveryEvidence(o)||!o.items?.length||o.items.some(i=>!unfulfilledStatus.has(i.status)||deliveryEvidence(i)))return 'Delivery, assignment, refund or transfer evidence exists. Review manually.';
 if(o.fulfillmentType==='invite'&&/youtube/i.test(String(o.product||''))&&!family(o))return 'YouTube invitation needs verified cancellation before credit.';
 if(o.orderType==='Free Fire Top-up'&&(o.purchaseStatus==='Completed'||o.items.some(i=>i.purchaseStatus==='Completed')))return 'Top-up purchase already completed.';
 if(family(o)){const issue=familyCreditError(data,o);if(issue)return issue;}
 const ids=new Set(o.items.map(i=>id(i.id)));
 if((data.stocks||[]).some(s=>(s.profiles||[]).some(p=>[p.assignedOrderItemId,p.reservedForItemId].some(v=>v&&ids.has(id(v)))))||(data.youtubeRequests||[]).some(x=>id(x.id)===id(o.id))||(!family(o)&&(data.youtubeFamilyInvites||[]).some(x=>id(x.orderId)===id(o.id))))return 'Order has a stock or automation link. Review manually.';
 if((data.orders||[]).some(x=>x!==o&&(id(x.id)===id(o.id)||tx(x.transactionId)===tx(o.transactionId)))||(data.ledger||[]).some(x=>id(x.orderId)===id(o.id)||tx(x.transactionId)===tx(o.transactionId))||(data.dueClearanceRequests||[]).some(x=>tx(x.transactionId)===tx(o.transactionId)))return 'Payment or order reference is already shared with another record.';
 if(money(o.price)<=0)return 'No payment to credit.';
 return '';
}
function issue(data,o,actor,now=new Date()){
 const problem=sourceError(data,o);if(problem)throw Error(problem);
 const at=now.toISOString(),minor=money(o.price);
 o.status='Cancelled';delete o.adminHold;o.cancelledAt=at;o.cancelledBy=id(actor);o.cancelReason='CUSTOMER_PAYMENT_CREDIT';
 o.customerCreditIssued={minor,at,by:id(actor),transactionId:tx(o.transactionId)};
 if(family(o))o.familyCancellation={...o.familyCancellation,refundPending:false,creditIssuedAt:at,creditIssuedBy:id(actor)};
 o.paymentNoticePending=false;
 for(const i of o.items){i.status='Cancelled';i.cancelledAt=at;}
 o.history=[...(o.history||[]),{action:'CUSTOMER_PAYMENT_CREDIT_ISSUED',actor:id(actor),details:{amount:minor/100},at}];
 return o.customerCreditIssued;
}
function issued(o){const c=o?.customerCreditIssued;return live(o)&&!isPending(o)&&closed(o)&&o.paymentStatus==='Verified'&&o.cancelReason==='CUSTOMER_PAYMENT_CREDIT'&&c&&Number.isSafeInteger(c.minor)&&c.minor>0&&c.minor===money(o.price)&&c.transactionId===tx(o.transactionId)&&!!c.by&&!deliveryEvidence(o);}
function usage(data,sourceId){let n=0;for(const o of data.orders||[]){if(o.customerCreditReleasedAt&&!isPending(o))continue;for(const a of o.customerCredit?.allocations||[])if(id(a.sourceId)===id(sourceId)){if(!Number.isSafeInteger(a.minor)||a.minor<=0)throw Error('Invalid credit allocation');n+=a.minor;}}return n;}
function sources(data,customerId){return (data.orders||[]).filter(o=>id(o.customerId)===id(customerId)&&issued(o)).map(o=>({sourceId:id(o.id),minor:o.customerCreditIssued.minor-usage(data,o.id)})).filter(a=>a.minor>0);}
function available(data,customerId){return sources(data,customerId).reduce((n,a)=>n+a.minor,0)/100;}
function quote(data,customerId,price){const total=money(price),credit=Math.min(total,money(available(data,customerId)));return {creditApplied:credit/100,cashDue:(total-credit)/100};}
function reserve(data,o,expected){
 if(!live(o)||o.paymentStatus!=='Pending'||o.customerCredit||o.customerCreditIssued)throw Error('Invalid credit checkout');
 const q=quote(data,o.customerId,o.price);
 if(expected!=null&&money(expected)!==money(q.creditApplied))throw Error('Available credit changed. Reopen checkout.');
 if(!q.creditApplied)return q;
 let left=money(q.creditApplied);const allocations=[];
 for(const a of sources(data,o.customerId)){const minor=Math.min(left,a.minor);if(minor>0)allocations.push({sourceId:a.sourceId,minor});left-=minor;if(!left)break;}
 if(left)throw Error('Credit changed. Reopen checkout.');
 o.customerCredit={allocations,appliedMinor:money(q.creditApplied),cashMinor:money(q.cashDue),reservedAt:new Date().toISOString()};
 return q;
}
function valid(data,o){
 try{
 if(!o?.customerCredit)return true;if(isPending(o))return false;
 const c=o.customerCredit;if(!live(o)||o.customerCreditReleasedAt||!Array.isArray(c.allocations)||!c.allocations.length||!Number.isSafeInteger(c.appliedMinor)||c.appliedMinor<=0||!Number.isSafeInteger(c.cashMinor)||c.cashMinor<0||c.appliedMinor+c.cashMinor!==money(o.price))return false;
 const seen=new Set();let sum=0;
 for(const a of c.allocations){if(seen.has(a.sourceId)||!Number.isSafeInteger(a.minor)||a.minor<=0)return false;seen.add(a.sourceId);const found=(data.orders||[]).filter(x=>id(x.id)===id(a.sourceId));const src=found[0];if(found.length!==1||src===o||!issued(src)||id(src.customerId)!==id(o.customerId)||usage(data,src.id)>src.customerCreditIssued.minor)return false;sum+=a.minor;}
 return sum===c.appliedMinor;
 }catch{return false;}
}
function payable(o){return o?.customerCredit?o.customerCredit.cashMinor/100:Number(o?.price||0);}
function release(data,o,actor){if(!live(o)||!o.customerCredit||!valid(data,o)||!closed(o)||o.paymentStatus!=='Expired'||o.cancelReason!=='UNPAID_CHECKOUT_TIMEOUT'||o.transactionId||o.paymentSubmittedAt||o.paymentVerifiedAt||deliveryEvidence(o)||(o.items||[]).some(deliveryEvidence))throw Error('Only expired, unpaid, undelivered credit reservations may be released after checking no cash was received.');o.customerCreditReleasedAt=new Date().toISOString();o.customerCreditReleasedBy=id(actor);o.history=[...(o.history||[]),{action:'CUSTOMER_CREDIT_RESERVATION_RELEASED',actor:id(actor),at:o.customerCreditReleasedAt}];}
module.exports={findOrder,sourceError,issue,available,quote,reserve,valid,payable,release,markPending,finish,isPending};
