'use strict';

// Use the existing persisted YouTube requests; never store Google credentials,
// create a second order ledger, or infer successful activation from UI text.
const TERMINAL = new Set(['Completed', 'Cancelled', 'Rejected', 'Invited']);
const ACTIVE = new Set(['Pending Review', 'Accepted', 'Processing', 'Hold']);
const STALE_MS = 30 * 60 * 1000;
function millis(value) {
  const n = Date.parse(value || '');
  return Number.isFinite(n) ? n : null;
}
function individualQueue(requests, now = Date.now()) {
  const rows = [];
  for (const parent of Array.isArray(requests) ? requests : []) {
    if (parent?.type !== 'individual') continue;
    for (const item of Array.isArray(parent.items) ? parent.items : []) {
      const status = String(item?.status || 'Pending Review');
      if (TERMINAL.has(status)) continue;
      const created = millis(item.createdAt) ?? millis(parent.createdAt);
      const updated = millis(item.updatedAt) ?? created;
      rows.push({
        requestId: String(parent.id),
        itemId: String(item.id),
        ownerId: String(parent.resellerId || parent.customerId || ''),
        status,
        created,
        needsReview: !ACTIVE.has(status) || (status === 'Processing' && (updated === null || now - updated >= STALE_MS))
      });
    }
  }
  rows.sort((a,b) => (a.created ?? Number.MAX_SAFE_INTEGER) - (b.created ?? Number.MAX_SAFE_INTEGER) ||
    a.requestId.localeCompare(b.requestId) || a.itemId.localeCompare(b.itemId));
  let position = 0;
  return rows.map(row => ({ ...row, queuePosition: row.status === 'Pending Review' || row.status === 'Accepted' ? ++position : null }));
}
function ownerRequests(requests, userId) {
  if (!userId) return [];
  return (Array.isArray(requests) ? requests : []).filter(p => p?.type === 'individual' &&
    String(p.resellerId || p.customerId || '') === String(userId)).slice().reverse();
}
module.exports = { individualQueue, ownerRequests, STALE_MS };
