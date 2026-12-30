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
    if ((Number.isFinite(submitted) ? submitted : now) - payload.receivedStamp > sms.RECEIPT_WINDOW_MS) {
      return review('Original receipt predates submission by more than 72 hours');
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
  if (event.receiptId) {
    index.receipts.add(event.receiptId);
    index.outcomes.set(event.receiptId, outcome(event.status));
  }
  if (event.transactionId && event.status !== 'Duplicate') index.used.add(event.transactionId.trim().toUpperCase());
}
async function loadArchive(data, collection) {
  const index = {used:new Set(), fingerprints:new Set(), receipts:new Set(), outcomes:new Map()};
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

const HEARTBEAT_STALE = 45*60000;
const COMMAND_TTL = 60*60000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function outcome(status) {
  if (status === 'Auto Verified' || status === 'Manually Verified') return 'verified';
  if (status === 'Duplicate') return 'duplicate';
  return status === 'Manual Review' ? 'review' : 'stored';
}

function receiptOutcomes(data, ids) {
  const pending = new Set(ids);
  const result = {};
  for (const event of data.smsActivityEvents || []) {
    if (pending.delete(event.receiptId)) result[event.receiptId] = outcome(event.status);
  }
  for (const id of pending) {
    const archived = data.smsArchive?.outcomes?.get(id);
    if (archived) result[id] = archived;
  }
  return result;
}

function heartbeat(body, now = Date.now()) {
  if (!['ok','scan_failed','send_failed','permission_denied','database_failed'].includes(body?.state) ||
      !Number.isSafeInteger(body.pending) || body.pending < 0) return null;
  const formatMask = body.formatMask ?? 0;
  if (!Number.isInteger(formatMask) || formatMask < 0 || formatMask > 7) return null;
  const beat = {lastSeen:now, state:body.state, pending:body.pending, formatMask};
  if (body.deviceId === undefined) return beat;
  if (typeof body.deviceId!=='string' || !uuid.test(body.deviceId) ||
      !Number.isSafeInteger(body.build) || body.build<3 ||
      typeof body.smsPermission!=='boolean' || typeof body.backgroundRestricted!=='boolean' ||
      typeof body.batteryOptimized!=='boolean' || !Number.isSafeInteger(body.lastScan) ||
      body.lastScan<0 || body.lastScan>now+60000) return null;
  return {...beat,deviceId:body.deviceId,build:body.build,smsPermission:body.smsPermission,
    backgroundRestricted:body.backgroundRestricted,batteryOptimized:body.batteryOptimized,
    lastScan:Math.min(body.lastScan,now)};
}

function commandState(health, now=Date.now()) {
  const command=health?.command;
  if (!command) return null;
  if (command.state==='queued' && command.expiresAt<=now) return {...command,state:'expired'};
  return command;
}

const writes = new WeakMap();
function writeHealth(data, save, update) {
  const previousWrite = writes.get(data) || Promise.resolve();
  const write = previousWrite.then(async()=>{
    const previous = data.smsBridge;
    const next = update(previous);
    if (!next) return previous;
    data.smsBridge = next;
    try { await save({strict:true}); }
    catch(error) {
      if (previous) data.smsBridge = previous;
      else delete data.smsBridge;
      throw error;
    }
    return next;
  });
  writes.set(data,write.catch(()=>{}));
  return write;
}

async function recordHeartbeat(data, save, beat, body) {
  const health=await writeHealth(data,save,prev=>{
    // 1.1 may still be running on a second phone. Keep a recent 1.2 command
    // channel bound to its issuing device for its lifetime.
    if (!beat.deviceId && prev?.deviceId && beat.lastSeen-prev.lastSeen<HEARTBEAT_STALE) return null;
    const command=commandState(prev,beat.lastSeen);
    const pendingSince=beat.pending>0 ? prev?.pendingSince || beat.lastSeen : null;
    let next={...prev,...beat,command,pendingSince};
    if (!beat.deviceId) next={...beat,command,pendingSince,alert:prev?.alert};
    const done=body.commandResult;
    if (command?.state==='queued' && command.deviceId===beat.deviceId && command.id===done?.id &&
        ['scanned','permission_denied','scan_failed','expired'].includes(done.state) &&
        Number.isSafeInteger(done.pending) && done.pending>=0) {
      next.command={...command,state:done.state,pending:done.pending,finishedAt:beat.lastSeen};
    }
    return next;
  });
  const ids=Array.isArray(body.receiptIds) && body.receiptIds.length<=80
    ? body.receiptIds.filter(id=>typeof id==='string' && /^[0-9a-f]{64}$/.test(id)) : [];
  const command=commandState(health);
  return {
    ok:true,stored:true,protocol:'eh-inbox-v1',
    ...(beat.deviceId?{outcomes:receiptOutcomes(data,ids)}:{}),
    ...(command?.state==='queued' && command.deviceId===beat.deviceId?{
      command:{id:command.id,type:'sync',expiresAt:command.expiresAt}
    }:{})
  };
}

async function queueSync(data, save, now=Date.now()) {
  return writeHealth(data,save,health=>{
    if (!health?.deviceId) return null;
    const command=commandState(health,now);
    if (command?.state==='queued' || (command?.issuedAt && now-command.issuedAt<60000)) return null;
    return {...health,command:{id:crypto.randomUUID(),deviceId:health.deviceId,
      issuedAt:now,expiresAt:now+COMMAND_TTL,state:'queued'}};
  });
}

async function monitor(health, send, now = Date.now()) {
  const providers = ['bKash','Nagad','Rocket'].filter((_,i) => health.formatMask & (1 << i));
  const reason = now - health.lastSeen > HEARTBEAT_STALE ? 'heartbeat missing' :
    health.state !== 'ok' ? health.state : health.pending && now-(health.pendingSince ?? health.lastSeen)>30*60000 ? 'queue pending' :
    providers.length ? 'unrecognized receipt format for ' + providers.join(', ') : null;
  if (!reason) {
    delete health.alert;
    return;
  }
  const interval = reason.startsWith('unrecognized receipt') ? sms.DAY : 60*60000;
  if (health.alert?.reason === reason && now - health.alert.at < interval) return;
  const hint = reason.startsWith('unrecognized receipt') ? 'Review the SMS template on the phone. Its contents stayed in the inbox.' :
    reason === 'heartbeat missing' ? 'Open the Bridge on the payment phone. Check internet, Auto-start and battery settings.' :
    reason === 'permission_denied' ? 'Restore SMS access in Android Settings.' :
    reason === 'database_failed' ? 'Check free device storage. Keep the app installed to preserve its queue.' :
    'Check the Bridge diagnostics and webhook storage. Do not clear the payment queue.';
  await send('EH SMS Bridge: ' + reason + '. Pending: ' + health.pending + '. ' + hint);
  health.alert = {reason, at:now};
}
module.exports = {identity, validReceipt, original, checkRecovery, loadArchive, archive, heartbeat,
  recordHeartbeat, queueSync, commandState, receiptOutcomes, outcome, monitor, HEARTBEAT_STALE};
