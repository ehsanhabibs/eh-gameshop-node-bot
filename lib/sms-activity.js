'use strict';
const crypto = require('node:crypto');

function amountToMinor(value) {
  const text = String(value ?? '').trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ''] = text.replace(/,/g,'').split('.');
  const minor = Number(whole) * 100 + Number(frac.padEnd(2,'0'));
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

function parseBkashSms(payload = {}, options = {}) {
  const source = String(payload.from ?? '').trim();
  const text = String(payload.text ?? '').trim();
  const configuredSender = String(options.sender || '').trim().toLowerCase();
  const sourceMatch = source.toLowerCase() === (configuredSender || 'bkash');
  const ids = [...text.matchAll(/\b(?:trx\s*id|trxid|txn\s*id|transaction\s*id)\s*[:#=-]?\s*([a-z0-9]{6,24})\b/gi)].map(m=>m[1].toUpperCase());
  const uniqueIds = [...new Set(ids)];
  // Read only the amount attached to the incoming-payment phrase, not a balance or fee.
  const receipt = text.match(/^(?:you\s+(?:have\s+)?received|payment\s+received|you\s+got|cash\s*in(?:\s+received)?)\s*[:=-]?\s*(?:tk\.?|bdt|৳)\s*([0-9][0-9,]*(?:\.\d{1,2})?)(?![\d.,]\d)(?=\s|[.!;]|$)/i);
  const payerMatch = text.match(/\b(?:from|sender)\s*[:=-]?\s*(?:\+?88)?(01[3-9]\d{8})\b/i);
  const received = Boolean(receipt);
  const outgoing = /\b(send\s*money|sent\s+to|payment\s+to|cash\s*out|refund(?:ed)?|revers(?:al|ed)|failed|declined|cancel(?:led|ed))\b/i.test(text);
  return {
    source, text,
    sourceMatch,
    transactionId: uniqueIds.length === 1 ? uniqueIds[0] : null,
    amountMinor: receipt ? amountToMinor(receipt[1]) : null,
    payerPhone: payerMatch ? payerMatch[1] : null,
    received,
    outgoing,
    sentStamp: payload.sentStamp ?? null,
    receivedStamp: payload.receivedStamp ?? null,
    sim: payload.sim ?? null
  };
}

function smsFingerprint(payload = {}) {
  const stable = [payload.from, payload.text, payload.sentStamp, payload.receivedStamp, payload.sim].map(x => String(x ?? '')).join('\u001f');
  return crypto.createHash('sha256').update(stable).digest('hex');
}

const normalizedTx = value => String(value ?? '').trim().toUpperCase();
function transactionUsed(data, transactionId, excludeEventId) {
  const tx = normalizedTx(transactionId);
  if (!tx) return false;
  const matches = item => normalizedTx(item.transactionId) === tx;
  return (data.smsActivityEvents || []).some(e => (excludeEventId == null || e.id !== excludeEventId) && matches(e) && ['Auto Verified','Manually Verified'].includes(e.status))
    || (data.ledger || []).some(matches)
    || (data.orders || []).some(o => matches(o) && ['Verified','Paid','Partially Paid'].includes(o.paymentStatus))
    || (data.dueClearanceRequests || []).some(r => matches(r) && r.status === 'Confirmed');
}
// Call immediately before changing the payment state, without an intervening await.
function assertUnusedPayment(data, target, kind, excludeEventId) {
  if (!target || target.isTest || target.sandbox || target.testMode) throw Error('Test payments cannot change live payment records');
  const pending = kind === 'customer_order' ? target.paymentStatus === 'Pending Verification' : kind === 'reseller_due' && target.status === 'Pending';
  if (!pending) throw Error('Payment is no longer awaiting verification');
  const tx = normalizedTx(target.transactionId);
  if (!tx) throw Error('Missing Transaction ID');
  if (transactionUsed(data, tx, excludeEventId)) throw Error('Transaction ID was already verified or settled');
}
function findPaymentMatches(data, parsed) {
  const tx = normalizedTx(parsed.transactionId);
  if (!tx) return { customerOrders: [], dueRequests: [] };
  const customerOrders = (data.orders || []).filter(o => !o.isTest && !o.sandbox && !o.testMode && normalizedTx(o.transactionId) === tx && String(o.paymentMethod || '').toLowerCase() === 'bkash' && o.paymentStatus === 'Pending Verification');
  const dueRequests = (data.dueClearanceRequests || []).filter(r => !r.isTest && !r.sandbox && !r.testMode && normalizedTx(r.transactionId) === tx && String(r.paymentMethod || '').toLowerCase() === 'bkash' && r.status === 'Pending');
  return { customerOrders, dueRequests };
}

function classifySms(data, payload, options = {}) {
  const parsed = parseBkashSms(payload, options);
  const fingerprint = smsFingerprint(payload);
  const events = data.smsActivityEvents || [];
  if (events.some(e => e.fingerprint === fingerprint)) return { action: 'duplicate_payload', parsed, fingerprint };
  if (!parsed.sourceMatch) return { action: 'ignored_source', parsed, fingerprint };
  if (parsed.outgoing || !parsed.received) return { action: 'manual_review', reason: 'SMS is not clearly an incoming payment receipt', parsed, fingerprint };
  if (!parsed.transactionId || parsed.amountMinor === null) return { action: 'manual_review', reason: 'Could not reliably extract Transaction ID and amount', parsed, fingerprint };
  if (transactionUsed(data, parsed.transactionId)) return { action: 'duplicate_transaction', reason: 'Transaction ID was already verified or settled', parsed, fingerprint };
  const matches = findPaymentMatches(data, parsed);
  const all = [...matches.customerOrders.map(target => ({ type: 'customer_order', target })), ...matches.dueRequests.map(target => ({ type: 'reseller_due', target }))];
  if (all.length !== 1) return { action: 'manual_review', reason: all.length ? 'Transaction ID matched more than one pending payment' : 'No pending customer order or reseller due request matched this Transaction ID', parsed, fingerprint };
  const [{ type, target }] = all;
  const expected = amountToMinor(type === "customer_order" ? target.price : target.amount);
  if (expected !== parsed.amountMinor) return { action: 'manual_review', reason: `SMS amount does not match the pending ${type === 'customer_order' ? 'order' : 'due request'} amount`, parsed, fingerprint, targetType: type, targetId: target.id };
  return { action: 'auto_verify', parsed, fingerprint, targetType: type, targetId: target.id };
}

// Isolated test fixture: never receives production data and never invokes a payment handler.
function runPaymentSimulation(transactionId, amount, options = {}) {
  const tx = normalizedTx(transactionId), minor = amountToMinor(amount);
  if (!/^[A-Z0-9]{6,24}$/.test(tx) || minor === null || minor > 100000000) throw Error('Enter a valid test TrxID and amount (up to 1,000,000 BDT)');
  const sender = String(options.sender || 'bKash').trim();
  const fixture = () => ({orders:[{id:'SIMULATION-ONLY',paymentMethod:'bKash',transactionId:tx,paymentStatus:'Pending Verification',price:minor/100}],dueClearanceRequests:[],ledger:[],smsActivityEvents:[]});
  const payload = {from:sender,text:'You have received Tk '+(minor/100).toFixed(2)+'. TrxID '+tx+'.'};
  const action = (d,p=payload) => classifySms(d,p,{sender}).action;
  const fresh = fixture(), manual = fixture(), auto = fixture();
  const matched = action(fresh)==='auto_verify';
  const wrong = action(fresh,{...payload,text:'You have received Tk '+((minor+1)/100).toFixed(2)+'. TrxID '+tx+'.'})==='manual_review';
  assertUnusedPayment(manual,manual.orders[0],'customer_order');manual.orders[0].paymentStatus='Verified';
  const manualFirst = action(manual)==='duplicate_transaction';
  assertUnusedPayment(auto,auto.orders[0],'customer_order');auto.orders[0].paymentStatus='Verified';
  let autoFirst=false;try{assertUnusedPayment(auto,auto.orders[0],'customer_order');}catch{autoFirst=true;}
  const missing=action({...fixture(),orders:[]})==='manual_review';
  const sandbox=fixture();sandbox.orders[0].isTest=true;
  const excluded=action(sandbox)==='manual_review';
  return {transactionId:tx,amountMinor:minor,checks:{matching:matched,wrongAmount:wrong,manualFirst,autoFirst,missingOrder:missing,sandboxExcluded:excluded}};
}
// Only newly received, unambiguous, previously unmatched receipts are eligible.
function findDeferredReceipt(data, target, kind, options = {}) {
  if(!target || target.isTest || target.sandbox || target.testMode || String(target.paymentMethod||'').toLowerCase()!=='bkash')return null;
  const customer=kind==='customer_order';
  if(customer ? target.paymentStatus!=='Pending Verification' : kind!=='reseller_due'||target.status!=='Pending')return null;
  const tx=normalizedTx(target.transactionId), now=options.now??Date.now();
  if(!tx || transactionUsed(data,tx))return null;
  const events=(data.smsActivityEvents||[]).filter(e=>normalizedTx(e.transactionId)===tx);
  if(events.length!==1)return null;
  const event=events[0], age=now-Date.parse(event.receivedAt);
  if(event.status!=='Manual Review'||event.waitingForSubmission!==true||!Number.isFinite(age)||age<0||age>24*60*60*1000)return null;
  const parsed=parseBkashSms({from:event.from,text:event.text},{sender:options.sender});
  if(!parsed.sourceMatch||!parsed.received||parsed.outgoing||parsed.transactionId!==tx||parsed.amountMinor===null||parsed.amountMinor!==event.amountMinor||parsed.amountMinor!==amountToMinor(customer?target.price:target.amount))return null;
  const matches=findPaymentMatches(data,parsed);
  return customer
   ? matches.customerOrders.length===1&&matches.customerOrders[0]===target&&matches.dueRequests.length===0?event:null
   : matches.dueRequests.length===1&&matches.dueRequests[0]===target&&matches.customerOrders.length===0?event:null;
}
function findDeferredCustomerReceipt(data,order,options={}) {
 return findDeferredReceipt(data,order,'customer_order',options);
}
function findDeferredResellerReceipt(data,request,options={}) {
 return findDeferredReceipt(data,request,'reseller_due',options);
}
// A sandbox request must be clearly marked and never reads live data.
function inspectSandboxRequest(payload, options={}) {
  if(payload?.testMode!==true||typeof payload.from!=='string'||typeof payload.text!=='string'||!payload.text.startsWith('[SANDBOX] ')||payload.text.length>500)throw Error('Explicit testMode and [SANDBOX] prefix required');
  const parsed=parseBkashSms({from:payload.from,text:payload.text.slice(10)},options);
  if(!parsed.sourceMatch||!parsed.received||parsed.outgoing||!parsed.transactionId||parsed.amountMinor===null)return {ok:false,action:'test_manual_review',senderMatched:parsed.sourceMatch,receiptMatched:parsed.received&&!parsed.outgoing,transactionDetected:!!parsed.transactionId,amountDetected:parsed.amountMinor!==null};
  const expectedTx=normalizedTx(payload.expectedTransactionId), expectedMinor=amountToMinor(payload.expectedAmount);
  if(!/^[A-Z0-9]{6,24}$/.test(expectedTx)||expectedMinor===null)throw Error('Expected test transaction and amount required');
  const fixture={orders:[{id:'TEST-FIXTURE',paymentMethod:'bKash',transactionId:expectedTx,paymentStatus:'Pending Verification',price:expectedMinor/100}],ledger:[],dueClearanceRequests:[],smsActivityEvents:[]};
  const result=classifySms(fixture,{from:payload.from,text:payload.text.slice(10)},options);
  return {ok:result.action==='auto_verify',action:result.action==='auto_verify'?'test_auto_verified':'test_manual_review',senderMatched:true,receiptMatched:true,transactionDetected:true,amountDetected:true};
}
module.exports = { amountToMinor, parseBkashSms, smsFingerprint, findPaymentMatches, classifySms, transactionUsed, assertUnusedPayment, runPaymentSimulation, findDeferredCustomerReceipt, findDeferredResellerReceipt, inspectSandboxRequest };
