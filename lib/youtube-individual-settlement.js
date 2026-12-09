'use strict';
const { fundingStatus } = require('./youtube-individual-queue');
const { updateYoutubeItemStatus } = require('./youtube-requests');

// Only a human-confirmed failure with no external activation or payment in flight
// may be settled here. Unknown results must stay in review.
function settleVerifiedFailure(data, order, actor, now = new Date().toISOString()) {
  if (!order || order.type !== 'individual' || !order.resellerId || order.items?.length !== 1)
    throw Error('A single Individual reseller request is required.');
  const item = order.items[0];
  const id = String(order.resellerId);
  const ledger = data.ledger || [];
  if (ledger.some(e => e.orderId === order.id && e.type === 'SALE_REFUND'))
    throw Error('This order already has a refund.');
  if (['Completed','Cancelled','Rejected','Invited'].includes(item.status))
    throw Error('Terminal orders require manual accounting review.');
  if (fundingStatus(data, order) !== 'CREDIT_DUE_RECORDED')
    throw Error('Original credit order could not be verified.');
  const amount = Number(order.price);
  const refund = {id:'LED-YTI-REFUND-'+order.id,resellerId:id,orderId:order.id,
    type:'SALE_REFUND',debit:0,credit:amount,balanceDelta:-amount,createdAt:now,
    note:'Admin verified Individual activation failed without external completion',by:String(actor)};
  const prior = structuredClone(order);
  ledger.push(refund);
  updateYoutubeItemStatus(item,'Cancelled',actor,now);
  order.status='Cancelled';
  order.updatedAt=now;
  order.individualFailure={category:'VERIFIED_FAILURE',confirmedBy:String(actor),at:now,refundId:refund.id};
  return {refund, rollback(){
    const i=ledger.indexOf(refund);
    if(i>=0)ledger.splice(i,1);
    for(const k of Object.keys(order))delete order[k];
    Object.assign(order,prior);
  }};
}
module.exports={settleVerifiedFailure};
