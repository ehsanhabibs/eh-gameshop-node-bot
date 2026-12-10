'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseMembership}=require('../scripts/crunchyroll-worker');
test('explicit membership fields separate billing and expiry',()=>{
 assert.deepEqual(parseMembership('Membership status\nActive\nCurrent plan\nMega Fan\nNext billing date\nDec 15, 2026\nAuto renewal\nOff'),{status:'Active',plan:'Mega Fan',expiry:'Unavailable',billing:'Dec 15, 2026',renewal:'Off'});
});
test('marketing offers are not membership proof',()=>{
 assert.deepEqual(parseMembership('Upgrade to Mega Fan\nCancel Subscription'),{status:'Unavailable',plan:'Unavailable',expiry:'Unavailable',billing:'Unavailable',renewal:'Unavailable'});
});
test('explicit expired status and access end date',()=>{
 assert.equal(parseMembership('Subscription status: Expired\nMembership ends on: 2026-12-15').status,'Inactive');
 assert.equal(parseMembership('Membership ends on: 2026-12-15').expiry,'2026-12-15');
});
