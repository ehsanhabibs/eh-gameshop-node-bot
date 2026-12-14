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
 assert.match(html,/language-diff/);assert.match(html,/A &lt; B/);assert.match(html,/ID: abc/);assert.match(html,/language-json/);assert.match(html,/"UNMAPPED LIVE": "Joy"\n"ID": "xyz"/);assert.match(html,/"UNCONFIRMED": "Gold Fish"\n"ID": "UNKNOWN"/);
 assert.match(membershipReport(stock,'a@example.test',{status:'Active'}),/CHECK COMPLETED/);
});

test('review preserves JSON-style highlighting without structural delimiters, green verified identities and safe escaping',()=>{
 const stock={id:'STK-0008'},report={liveCount:2,stockCount:2,freeSlots:3,changed:[],identities:[{name:'Verified',route:'/profiles/manage/yes',state:'MATCHED'},{name:'Linked',route:'/profiles/manage/linked',state:'LINKED_BY_NAME',id:'P-002',assigned:true},{name:'Missing',route:'/profiles/manage/old',state:'MISSING',id:'P-001',assigned:true}],missing:['Missing'],unresolved:['Unknown'],unmapped:[{name:'<b>Unmapped "A"</b>',route:'/profiles/manage/new'}]};
 const html=profileReport(stock,'a@example.test',report);
 assert.match(html,/language-diff">  VERIFIED IDENTITIES\n\+ Verified/);
 assert.match(html,/\n\+ Linked \[NAME LINKED\]\n  ID: linked\n  Stock: P-002 \[ASSIGNED\]/);
 const review=html.match(/<pre><code class="language-json">([\s\S]*?)<\/code><\/pre>/)[1];
 assert.equal(review,[
  '"UNMAPPED LIVE": "&lt;b&gt;Unmapped \\"A\\"&lt;/b&gt;"\n"ID": "new"',
  '"MISSING": "Missing"\n"ID": "old"\n"Stock": "P-001 [ASSIGNED]"',
  '"UNCONFIRMED": "Unknown"\n"ID": "UNKNOWN"'
 ].join('\n\n'));
 assert.doesNotMatch(review,/^[\s]*[\[\]{}]/m);
 assert.match(html,/ASSIGNMENT PROTECTED/);
 assert.doesNotMatch(profileReport(stock,'a@example.test',{...report,unmapped:[],missing:[],unresolved:[]}),/language-json|IDENTITY REVIEW/);
});
