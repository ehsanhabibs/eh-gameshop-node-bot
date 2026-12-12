'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {loading,profileReport,membershipReport}=require('../lib/cr-scan-report-ui');
const {keyForText}=require('../lib/screen-cleanup');
test('scan history is excluded from preview cleanup, ordinary menu remains tracked',()=>{
 assert.equal(keyForText('/crsync STK-0008'),null);assert.equal(keyForText('/crcheck@examplebot STK-0008'),null);assert.equal(keyForText('/stock'),'📦 STOCK CENTER');
});
test('actual stage, identity report, safe HTML and copyable diff',()=>{
 const stock={id:'STK-0008',originalExpiry:'2027-01-01'};
 const queued=loading(stock,'a@example.test','profile-sync',0),running=loading(stock,'a@example.test','profile-sync',2);
 assert.match(queued,/<b>Connecting to Runner<\/b>/);assert.match(running,/✓ Account verified/);assert.match(running,/<b>Reading live data<\/b>/);
 const report={liveCount:2,stockCount:2,freeSlots:3,changed:[],mapped:[],identities:[{name:'A < B',route:'/profiles/manage/abc',state:'MATCHED'}],missing:[],unresolved:['Gold Fish'],unmapped:[{name:'Joy',route:'/profiles/manage/xyz'}]};
 const html=profileReport(stock,'a@example.test',report);
 assert.match(html,/language-diff/);assert.match(html,/A &lt; B/);assert.match(html,/ID: abc/);assert.match(html,/Joy \[UNMAPPED LIVE\]/);assert.match(html,/ID: UNKNOWN/);
 assert.match(membershipReport(stock,'a@example.test',{status:'Active'}),/CHECK COMPLETED/);
});
