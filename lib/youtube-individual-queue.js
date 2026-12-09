'use strict';
const { requiresRestartReview } = require('./youtube-individual-recovery');

// Use the existing persisted YouTube requests; never store Google credentials,
// create a second order ledger, or infer successful activation from UI text.
const TERMINAL = new Set(['Completed', 'Cancelled', 'Rejected', 'Invited']);
const ACTIVE = new Set(['Pending Review', 'Accepted', 'Processing', 'Hold']);
const STALE_MS = 30 * 60 * 1000;
function millis(value) {
  const n = Date.parse(value || '');
  return Number.isFinite(n) ? n : null;
}
// Authorization only: never add another SALE_DUE or trust a client-supplied payment flag.
function fundingStatus(data, order) {
  if (order?.type !== 'individual') return 'NOT_INDIVIDUAL';
  if (order.resellerId) {
    const id = String(order.resellerId);
    const reseller = data.resellers?.[id];
    if (!reseller?.active || !reseller.creditAuthorized) return 'CREDIT_NOT_AUTHORIZED';
    if (String(order.customerId || '') !== id || order.source !== 'reseller_telegram') return 'ORDER_REVIEW';
    const amount = Number(order.price);
    const unit = Number(order.unitPrice);
    if (!(amount > 0) || !(unit > 0) || !Number.isFinite(amount) || amount !== unit * (order.items || []).length) return 'RATE_REVIEW';
    const ledger = (data.ledger || []).filter(x => x.orderId === order.id && String(x.resellerId) === id);
    if (order.isTest || order.sandbox || ledger.some(x => x.isTest || x.sandbox)) return 'SANDBOX_REVIEW';
    const sales = ledger.filter(x => x.type === 'SALE_DUE');
    if (sales.length !== 1 || Number(sales[0].debit) !== amount || Number(sales[0].credit || 0) !== 0 ||
        ledger.some(x => Number(x.credit || 0) > 0)) return 'LEDGER_REVIEW';
    return 'CREDIT_DUE_RECORDED';
  }
  // Current customer YouTube request endpoint does not create a linked paid order.
  // Never release a request based on a transaction ID, a claimed payment, or a different order.
  return 'PAYMENT_LINK_REQUIRED';
}
function individualQueue(requests, now = Date.now(), data = null) {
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
        funding: data ? fundingStatus(data, parent) : null,
        created,
        needsReview: requiresRestartReview(item, parent) || !ACTIVE.has(status) || (status === 'Processing' && (updated === null || now - updated >= STALE_MS))
      });
    }
  }
  rows.sort((a,b) => (a.created ?? Number.MAX_SAFE_INTEGER) - (b.created ?? Number.MAX_SAFE_INTEGER) ||
    a.requestId.localeCompare(b.requestId) || a.itemId.localeCompare(b.itemId));
  let position = 0;
  return rows.map(row => ({ ...row, queuePosition: (!data || row.funding === 'CREDIT_DUE_RECORDED') && (row.status === 'Pending Review' || row.status === 'Accepted') ? ++position : null }));
}
function ownerRequests(requests, userId) {
  if (!userId) return [];
  return (Array.isArray(requests) ? requests : []).filter(p => p?.type === 'individual' &&
    String(p.resellerId || p.customerId || '') === String(userId)).slice().reverse();
}
module.exports = { individualQueue, ownerRequests, fundingStatus, STALE_MS };
