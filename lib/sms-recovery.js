'use strict';
const crypto = require('node:crypto');
const sms = require('./sms-activity');

function identity({from, text, receivedStamp}) {
  return crypto.createHash('sha256').update([from, text, receivedStamp].join('\x1f')).digest('hex');
}

function validReceipt(payload, parsed, now = Date.now()) {
  const {receivedStamp, sentStamp, receiptId, from, text} = payload;
  return Number.isSafeInteger(receivedStamp) && receivedStamp > 0 && receivedStamp <= now &&
    Number.isSafeInteger(sentStamp) && sentStamp >= 0 && from.length <= 40 &&
    text.length <= 2000 && !/[\x00\x1f]/.test(from + text) &&
    parsed.sourceMatch && parsed.received && !parsed.outgoing && !parsed.sensitive &&
    !!parsed.amountMinor && !!parsed.transactionId && receiptId === identity(payload);
}

// Don't let backfill reset the submission window. A late upload can still
// settle a claim made at the time of the SMS, even after days offline.
function checkRecovery(data, payload, result, now = Date.now()) {
  const p = result.parsed;
  const same = (data.smsActivityEvents || []).filter(e =>
    p.transactionId && e.transactionId === p.transactionId);
  const previous = same.find(e => e.from?.trim().toLowerCase() === p.source.toLowerCase() &&
    e.text?.trim() === p.text && (e.receiptId || payload.receiptId) &&
    (!e.receiptId || !payload.receiptId || e.receiptId === payload.receiptId));
  if (previous) {
    if (payload.receiptId && !previous.receiptId) {
      Object.assign(previous, original(payload));
    }
    return { ...result, action: 'duplicate_payload', eventId: previous.id };
  }
  if (result.action !== 'auto_verify') return result;
  const review = reason => ({...result, action:'manual_review', reason});
  if (same.length) return review('Multiple receipts for this Transaction ID');
  if (payload.receiptId) {
    const customer = result.targetType === 'customer_order';
    const target = (customer ? data.orders : data.dueClearanceRequests).find(x => x.id === result.targetId);
    if (customer && ['Cancelled','Canceled','Expired','Refunded','Rejected','Completed'].includes(target.status)) {
      return review('Order is closed');
    }
    const submitted = Date.parse(customer ? target.paymentSubmittedAt : target.createdAt);
    if ((Number.isFinite(submitted) ? submitted : now) - payload.receivedStamp > sms.DAY) {
      return review('Original receipt predates submission by more than 24 hours');
    }
  }
  return result;
}

function original({from, text, receiptId, receivedStamp, sentStamp}) {
  return {from, text, receiptId, receivedStamp, sentStamp};
}

// Keep unresolved reviews in app_state. Only immutable, already committed
// decisions leave the rolling history. The index is rebuilt on restart.
function remember(index, event) {
  if (event.fingerprint) index.fingerprints.add(event.fingerprint);
  if (event.receiptId) index.receipts.add(event.receiptId);
  if (event.transactionId && event.status !== 'Duplicate') index.used.add(event.transactionId.trim().toUpperCase());
}
async function loadArchive(data, collection) {
  const index = {used:new Set(), fingerprints:new Set(), receipts:new Set()};
  for await (const event of collection.find({}, {projection:{fingerprint:1,receiptId:1,transactionId:1,status:1}})) {
    remember(index, event);
  }
  Object.defineProperty(data, 'smsArchive', {value:index, configurable:true});
}
async function archive(data, collection, save) {
  const old = data.smsActivityEvents.slice(0,-500)
    .filter(e => ['Auto Verified','Manually Verified','Duplicate'].includes(e.status)).slice(0,250);
  if (!old.length) return;
  await save({strict:true});
  await collection.bulkWrite(old.map(event => ({updateOne:{
    filter:{_id:event.id}, update:{$setOnInsert:event}, upsert:true
  }})), {writeConcern:{w:'majority'}});
  const removed = new Set(old);
  for (const event of old) remember(data.smsArchive, event);
  data.smsActivityEvents = data.smsActivityEvents.filter(e => !removed.has(e));
  await save({strict:true});
}

function heartbeat(body, now = Date.now()) {
  if (!['ok','scan_failed','send_failed','permission_denied'].includes(body?.state) ||
      !Number.isSafeInteger(body.pending) || body.pending < 0) return null;
  const formatMask = body.formatMask ?? 0;
  if (!Number.isInteger(formatMask) || formatMask < 0 || formatMask > 7) return null;
  return {lastSeen:now, state:body.state, pending:body.pending, formatMask};
}
async function monitor(health, send, now = Date.now()) {
  const providers = ['bKash','Nagad','Rocket'].filter((_,i) => health.formatMask & (1 << i));
  const reason = now - health.lastSeen > 45*60000 ? 'heartbeat missing' :
    health.state !== 'ok' ? health.state : health.pending ? 'queue pending' :
    providers.length ? 'unrecognized receipt format for ' + providers.join(', ') : null;
  if (!reason) {
    delete health.alert;
    return;
  }
  const interval = reason.startsWith('unrecognized receipt') ? sms.DAY : 60*60000;
  if (health.alert?.reason === reason && now - health.alert.at < interval) return;
  await send('EH SMS Bridge: ' + reason + '. Pending: ' + health.pending +
    (reason.startsWith('unrecognized receipt') ?
      '. Review the original inbox on the payment phone. Unrecognized SMS stayed on the device.' :
      '. Check device, SMS access, connectivity and webhook storage.'));
  health.alert = {reason, at:now};
}
module.exports = {identity, validReceipt, original, checkRecovery, loadArchive, archive, heartbeat, monitor};
