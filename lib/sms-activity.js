'use strict';
const DAY = 86400000;
const RECEIPT_WINDOW_MS = 3 * DAY;
function recentReceipt(event, now) {
  const uploaded = Date.parse(event.receivedAt);
  const original = event.receiptId ? event.receivedStamp : uploaded;
  return [original, uploaded].every(t => Number.isFinite(t) && t <= now && now - t <= RECEIPT_WINDOW_MS);
}
const crypto = require('node:crypto');

function amountToMinor(value) {
  const text = String(value ?? '').trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ''] = text.replace(/,/g,'').split('.');
  const minor = Number(whole) * 100 + Number(frac.padEnd(2,'0'));
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

// Extended bKash templates are fully matched. A Download App footer is inert
// data and must point to a bKash-controlled URL or its official Play listing.
const BK_MONEY = String.raw`(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,2})?`;
const BK_CURRENCY = String.raw`(?:Tk\.?|BDT|৳) *`;
const BK_ACCOUNT = String.raw`(?:(?:TallyPay +)?A/C *[:#]? *[x*\d-]{3,24}|(?:\+?88)?01[3-9]\d{8}|[x*\d-]{5,24})`;
const BK_DATE = String.raw`\d{1,2}[/-](?:\d{1,2}|[a-z]{3})[/-]\d{2,4}`;
const BK_TIME = String.raw`\d{1,2}:\d{2}(?::\d{2})?(?: *[ap]m)?`;
const BK_FIELDS = String.raw`(?:[.,;]? +(?:Ref *[:#]? *(?:N/A|[a-z0-9-]{1,20})|Fee *:? *${BK_CURRENCY}${BK_MONEY}|(?:New )?Balance *:? *${BK_CURRENCY}${BK_MONEY})){0,3}`;
const BK_TRX = String.raw`(?:trx *id|txn *id|transaction id) *[:#]? *[a-z0-9]{6,24}`;
const BK_WHEN = String.raw`(?:(?:[.,;]? +(?:at |Date *: *))?(?:${BK_TIME} +${BK_DATE}|${BK_DATE} +${BK_TIME}))?`;
const BK_FOOTER = String.raw`(?:\.? +Download App *:? *https://(?:(?:bka\.sh|(?:www\.)?bkash\.com)/[a-z0-9/_-]{1,80}|play\.google\.com/store/apps/details\?id=com\.bKash\.customerapp))?`;
const BK_EXTENDED = [
  String.raw`Cash *In (?:of )?${BK_CURRENCY}(${BK_MONEY})(?: from ${BK_ACCOUNT})? (?:is |was )?successful`,
  String.raw`Cash *In (?:was )?successful *[.:-]? +(?:Amount *: *|of )?${BK_CURRENCY}(${BK_MONEY})(?: from ${BK_ACCOUNT})?`,
  String.raw`You have received deposit from iBanking of ${BK_CURRENCY}(${BK_MONEY}) from [A-Za-z][A-Za-z .&()'-]{0,60}`,
  String.raw`(?:You (?:have )?received|Payment received|You got|Cash *In received) *[:=-]? *${BK_CURRENCY}(${BK_MONEY}) from (?:(?:NPSB(?: Transfer)?)|(?:NPSB +)?${BK_ACCOUNT})(?: (?:via|through) NPSB)?`,
  String.raw`(?:NPSB (?:Transfer|Fund Transfer) received|NPSB Receipt) *[.:-]? +(?:Amount *: *|of )?${BK_CURRENCY}(${BK_MONEY})(?: from ${BK_ACCOUNT})?`,
  String.raw`NPSB (?:Transfer|Fund Transfer) successful *[.:-]? +(?:Amount *: *|of )?${BK_CURRENCY}(${BK_MONEY}) from ${BK_ACCOUNT}`
].map(prefix=>new RegExp('^'+prefix+BK_FIELDS+'[.,;]? +'+BK_TRX+BK_FIELDS+BK_WHEN+BK_FOOTER+'\\.?$', 'i'));

function parseBkashSms(payload = {}, options = {}) {
  const source = String(payload.from ?? '').trim();
  const text = String(payload.text ?? '').trim();
  const configuredSender = String(options.sender || '').trim().toLowerCase();
  const sourceMatch = source.toLowerCase() === (configuredSender || 'bkash');
  const ids = [...text.matchAll(/\b(?:trx\s*id|trxid|txn\s*id|transaction\s*id)\s*[:#=-]?\s*([a-z0-9]{6,24})\b/gi)].map(m=>m[1].toUpperCase());
  const uniqueIds = [...new Set(ids)];
  // Read only the amount attached to the incoming-payment phrase, not a balance or fee.
  const line = text.replace(/\s+/g, ' ');
  const extended = BK_EXTENDED.map(rule => line.match(rule)).find(Boolean);
  const requiresExtended = /\b(?:successful|tallypay|npsb|download app)\b|\bfrom\s+(?:a\/c|[x*])/i.test(line);
  const receipt = extended || (!requiresExtended && text.match(/^(?:you\s+(?:have\s+)?received|payment\s+received|you\s+got|cash\s*in(?:\s+received)?)\s*[:=-]?\s*(?:tk\.?|bdt|৳)\s*([0-9][0-9,]*(?:\.\d{1,2})?)(?![\d.,]\d)(?=\s|[.!;]|$)/i));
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


const methodKey = v => String(v ?? '').trim().toLowerCase();
const supportedMethods = new Set(['bkash','nagad','rocket']);
// Customer selections are not payment evidence. Legacy real customer orders also use the authenticated receipt.
const autoCustomerMethod=o=>Boolean(o&&!o.resellerId&&(o.paymentMethodAuto===true||(o.orderType==='Subscription'&&/^\d{5,20}$/.test(String(o.customerId||'')))));
const autoResellerMethod=r=>Boolean(r?.transactionOnly===true);
const targetMethodMatches=(target,method,kind)=>supportedMethods.has(methodKey(method))&&((kind==='customer_order'&&autoCustomerMethod(target))||(kind==='reseller_due'&&autoResellerMethod(target))||methodKey(target.paymentMethod)===methodKey(method));
// Complete bank-to-wallet receipt. Never infer the wallet from the bank name.
const WALLET_NPSB = new RegExp("^Tk *((?:\\d{1,10}|\\d{1,3}(?:,\\d{3}){1,3})(?:\\.\\d{1,2})?) received from Ac\\. *[0-9]{2,10}\\*{2,20}[0-9]{2,8} via NPSB\\. From: *(?:[A-Za-z][A-Za-z .&()'-]{0,60} )?Bank(?: [A-Za-z][A-Za-z .&()'-]{0,60})? Txn ID: *([A-Z0-9]{6,24}) Balance: *Tk *(?:\\d{1,10}|\\d{1,3}(?:,\\d{3}){1,3})(?:\\.\\d{1,2})? \\d{2}/\\d{2}/\\d{4} \\d{2}:\\d{2}$", 'i');
function parsePaymentSms(payload={},options={}) {
 const source=String(payload.from??'').trim(), text=String(payload.text??'').trim();
 const sender=source.toLowerCase(), bkash=methodKey(options.sender)||'bkash';
 const method=sender==='nagad'?'Nagad':sender==='16216'?'Rocket':sender===bkash?'bKash':null;
 const base=parseBkashSms(payload,options);
 const sensitive=/(?:otp|pin|verificationcode|passcode|password|securitycode|onetime|ওটিপি|পিন)/i.test(text.normalize("NFKC").replace(/[^\p{L}\p{M}]/gu,""));
 if((method==='Nagad' && /\bNPSB\b/i.test(text))||(method==='bKash' && /^Tk\s*[0-9,.]+\s+received from Ac\./i.test(text))) {
   const receipt=text.replace(/\s+/g,' ').match(WALLET_NPSB);
   const tx=receipt&&base.transactionId===receipt[2].toUpperCase()?base.transactionId:null;
   return {...base,sourceMatch:true,paymentMethod:method,received:!!receipt&&!sensitive,amountMinor:receipt?amountToMinor(receipt[1]):null,transactionId:tx,payerPhone:null,sensitive};
 }
 if(!method||method==='bKash')return {...base,sourceMatch:!!method,paymentMethod:method,received:base.received&&!sensitive,sensitive};
 const amountPattern=method==='Nagad'
  ? /^Money Received\.\s+Amount:\s*Tk\s*([0-9][0-9,]*(?:\.\d{1,2})?)\s+Sender:\s*(?:\+?88)?01[3-9]\d{8}\b/i
  : /^Tk\s*([0-9][0-9,]*(?:\.\d{1,2})?)\s+received from A\/C\s*:\s*[\d*]+\s+Fee\s*:/i;
 const receipt=text.match(amountPattern);
 const ids=[...text.matchAll(/\bTxnId\s*:\s*([A-Z0-9]{6,24})\b/gi)].map(m=>m[1].toUpperCase());
 const unique=[...new Set(ids)];
 const tx=unique.length===1&&base.transactionId===unique[0]&&(method!=='Rocket'||/^\d+$/.test(unique[0]))?unique[0]:null;
 return {...base,sourceMatch:true,paymentMethod:method,received:!!receipt&&!sensitive,amountMinor:receipt?amountToMinor(receipt[1]):null,transactionId:tx,sensitive};
}
function decodeSmsPayload(body) {
 if(typeof body!=='string')return body;
 const parts=body.split('|||');
 if(parts.length!==3||!parts[0].trim()||parts[0].length>2000||!/^[A-Za-z0-9+ -]{1,40}$/.test(parts[1])||!parts[2].trim()||parts[2].length>100)throw Error('Expected SMS text|||sender|||sent time');
 return {text:parts[0],from:parts[1],sentStamp:parts[2]};
}
function receiptMatchesTarget(target,event,kind,options={}) {
 const p=parsePaymentSms({from:event.from,text:event.text},options);
 return p.sourceMatch&&p.received&&!p.outgoing&&!p.sensitive&&p.transactionId!==null&&p.transactionId===normalizedTx(target.transactionId)&&p.transactionId===normalizedTx(event.transactionId)&&targetMethodMatches(target,p.paymentMethod,kind)&&(!event.paymentMethod||methodKey(event.paymentMethod)===methodKey(p.paymentMethod))&&p.amountMinor!==null&&p.amountMinor===event.amountMinor&&((kind==='reseller_due'&&autoResellerMethod(target))||p.amountMinor===amountToMinor(kind==='customer_order'?require('./customer-payment-credit').payable(target):target.amount));
}

function smsFingerprint(payload = {}) {
  const stable = [payload.from, payload.text, payload.sentStamp, payload.receivedStamp, payload.sim].map(x => String(x ?? '')).join('\u001f');
  return crypto.createHash('sha256').update(stable).digest('hex');
}

const normalizedTx = value => String(value ?? '').trim().toUpperCase();
function transactionUsed(data, transactionId, excludeEventId) {
  const tx = normalizedTx(transactionId);
  if (!tx) return false;
  if (data.smsArchive?.used.has(tx)) return true;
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
  if(kind==='customer_order'&&!require('./customer-payment-credit').valid(data,target))throw Error('Customer credit allocation needs review');
  const tx = normalizedTx(target.transactionId);
  if (!tx) throw Error('Missing Transaction ID');
  if (transactionUsed(data, tx, excludeEventId)) throw Error('Transaction ID was already verified or settled');
}
function findPaymentMatches(data, parsed) {
  const tx = normalizedTx(parsed.transactionId);
  const method=methodKey(parsed.paymentMethod);
  if (!tx||!supportedMethods.has(method)) return { customerOrders: [], dueRequests: [] };
  const customerOrders = (data.orders || []).filter(o => !o.isTest && !o.sandbox && !o.testMode && normalizedTx(o.transactionId) === tx && targetMethodMatches(o,method,'customer_order') && o.paymentStatus === 'Pending Verification');
  const hasAutoCustomer=customerOrders.some(autoCustomerMethod);
  const dueRequests = (data.dueClearanceRequests || []).filter(r => !r.isTest && !r.sandbox && !r.testMode && normalizedTx(r.transactionId) === tx && (hasAutoCustomer||targetMethodMatches(r,method,'reseller_due')) && r.status === 'Pending');
  return { customerOrders, dueRequests };
}

function classifySms(data, payload, options = {}) {
  const parsed = parsePaymentSms(payload, options);
  const fingerprint = smsFingerprint(payload);
  const events = data.smsActivityEvents || [];
  if (data.smsArchive?.fingerprints.has(fingerprint) || data.smsArchive?.receipts.has(payload.receiptId) ||
      events.some(e => e.fingerprint === fingerprint || (payload.receiptId && e.receiptId === payload.receiptId))) return { action: 'duplicate_payload', parsed, fingerprint };
  if (!parsed.sourceMatch || parsed.sensitive) return { action: 'ignored_source', parsed, fingerprint };
  if (parsed.outgoing || !parsed.received) return { action: 'manual_review', reason: 'SMS is not clearly an incoming payment receipt', parsed, fingerprint };
  if (!parsed.transactionId || parsed.amountMinor === null) return { action: 'manual_review', reason: 'Could not reliably extract Transaction ID and amount', parsed, fingerprint };
  if (transactionUsed(data, parsed.transactionId)) return { action: 'duplicate_transaction', reason: 'Transaction ID was already verified or settled', parsed, fingerprint };
  const matches = findPaymentMatches(data, parsed);
  const all = [...matches.customerOrders.map(target => ({ type: 'customer_order', target })), ...matches.dueRequests.map(target => ({ type: 'reseller_due', target }))];
  if (all.length !== 1) return { action: 'manual_review', reason: all.length ? 'Transaction ID matched more than one pending payment' : 'No pending customer order or reseller due request matched this Transaction ID', parsed, fingerprint };
  const [{ type, target }] = all;
  const expected = amountToMinor(type === "customer_order" ? require("./customer-payment-credit").payable(target) : target.amount);
  if (!(type==='reseller_due'&&autoResellerMethod(target))&&expected !== parsed.amountMinor) return { action: 'manual_review', reason: `SMS amount does not match the pending ${type === 'customer_order' ? 'order' : 'due request'} amount`, parsed, fingerprint, targetType: type, targetId: target.id };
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
  if(!target || target.isTest || target.sandbox || target.testMode || (!(kind==='customer_order'&&autoCustomerMethod(target))&&!(kind==='reseller_due'&&autoResellerMethod(target))&&!supportedMethods.has(methodKey(target.paymentMethod))))return null;
  const customer=kind==='customer_order';
  if(customer ? target.paymentStatus!=='Pending Verification' : kind!=='reseller_due'||target.status!=='Pending')return null;
  const tx=normalizedTx(target.transactionId), now=options.now??Date.now();
  if(!tx || transactionUsed(data,tx))return null;
  const events=(data.smsActivityEvents||[]).filter(e=>normalizedTx(e.transactionId)===tx);
  if(events.length!==1)return null;
  const event=events[0];
  if(event.status!=='Manual Review'||event.waitingForSubmission!==true||!recentReceipt(event,now))return null;
  if(!receiptMatchesTarget(target,event,kind,options))return null;
  const parsed=parsePaymentSms({from:event.from,text:event.text},options);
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
  const parsed=parsePaymentSms({from:payload.from,text:payload.text.slice(10)},options);
  if(!parsed.sourceMatch||!parsed.received||parsed.outgoing||!parsed.transactionId||parsed.amountMinor===null)return {ok:false,action:'test_manual_review',senderMatched:parsed.sourceMatch,receiptMatched:parsed.received&&!parsed.outgoing,transactionDetected:!!parsed.transactionId,amountDetected:parsed.amountMinor!==null};
  const expectedTx=normalizedTx(payload.expectedTransactionId), expectedMinor=amountToMinor(payload.expectedAmount);
  if(!/^[A-Z0-9]{6,24}$/.test(expectedTx)||expectedMinor===null)throw Error('Expected test transaction and amount required');
  const fixture={orders:[{id:'TEST-FIXTURE',paymentMethod:parsed.paymentMethod,transactionId:expectedTx,paymentStatus:'Pending Verification',price:expectedMinor/100}],ledger:[],dueClearanceRequests:[],smsActivityEvents:[]};
  const result=classifySms(fixture,{from:payload.from,text:payload.text.slice(10)},options);
  return {ok:result.action==='auto_verify',action:result.action==='auto_verify'?'test_auto_verified':'test_manual_review',senderMatched:true,receiptMatched:true,transactionDetected:true,amountDetected:true};
}
module.exports = { DAY, RECEIPT_WINDOW_MS, recentReceipt, parsePaymentSms, decodeSmsPayload, receiptMatchesTarget, amountToMinor, parseBkashSms, smsFingerprint, findPaymentMatches, classifySms, transactionUsed, assertUnusedPayment, runPaymentSimulation, findDeferredCustomerReceipt, findDeferredResellerReceipt, inspectSandboxRequest };
