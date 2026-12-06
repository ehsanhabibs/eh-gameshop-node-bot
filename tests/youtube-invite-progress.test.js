'use strict';const test=require('node:test'),assert=require('node:assert/strict');const {renderInviteProgress}=require('../lib/youtube-invite-progress');
test('customer-facing invitation progress reveals only the active and finished stages',()=>{
 const job={createdAt:1000,claimedAt:2000,preparedAt:2500,resultAt:4000,orderId:'YT1'};
 for(const [state,percent,count] of [['queued','0%',1],['sending','33%',2],['prepared','67%',3],['sent','100%',3]]){
  const rich=renderInviteProgress(job,state,4000),parts=rich.blocks[0].cells.flatMap(row=>row[0].text),actions=rich.blocks[0].cells[1][0].text;
  assert.ok(parts.some(x=>x.type==='bold'&&x.text===percent));
  assert.equal(parts.some(x=>x.type==='button'),state==='sent');
  assert.ok(!/Simulated only|Sandbox|LIVE TEST|UI LAB/.test(JSON.stringify(rich)));
  assert.ok(parts.some(x=>x.type==='bold'&&x.text==='YouTube Premium'));
  assert.ok(parts.some(x=>typeof x==='string'&&x.includes('Family invitation')));
  assert.equal(actions.filter(x=>x.type==='superscript').length,count);
  assert.ok(parts.some(x=>x.type==='superscript'&&x.text==='◷ 3.0s'));
  assert.equal(actions.some(x=>x.type==='url'&&x.text==='Sending family invitation'),state==='prepared');
 }
 const rich=renderInviteProgress(job,'sent',4000),actions=rich.blocks[0].cells[1][0].text;
 assert.deepEqual(actions.filter(x=>x.type==='superscript').map(x=>x.text),['1.0s','0.5s','1.5s']);
 assert.match(JSON.stringify(renderInviteProgress(job,'review')),/Verification required/);
 assert.doesNotMatch(JSON.stringify(renderInviteProgress(job,'cancelled')),/LIVE TEST|Sandbox/);
});

test('full-slot waiting screen is honest and starts at zero percent',()=>{const rich=renderInviteProgress({createdAt:1000,waiting:'slot'},'waiting',2000);const json=JSON.stringify(rich);assert.match(json,/Waiting for available slot/);assert.match(json,/"text":"0%"/);assert.doesNotMatch(json,/Sending family invitation|Invitation successfully sent/);});

test('live running indicator and small status text share one inline superscript',()=>{
 for(const state of ['queued','sending','prepared']){
  const header=renderInviteProgress({createdAt:1000},state,4000).blocks[0].cells[0][0].text;
  assert.ok(header.some(x=>x.type==='superscript'&&/^[⠋⠙⠹] Running step [1-3]\/3$/.test(x.text)));
 }
});
