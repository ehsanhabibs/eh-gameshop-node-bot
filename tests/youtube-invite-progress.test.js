'use strict';const test=require('node:test'),assert=require('node:assert/strict');const {renderInviteProgress}=require('../lib/youtube-invite-progress');
test('real invite progress shows only confirmed stages and never claims Premium delivery',()=>{
 const job={createdAt:1000,claimedAt:2000,resultAt:4000,orderId:'YT1'};
 for(const [state,percent] of [['queued','33%'],['sending','67%'],['sent','100%']]){
  const rich=renderInviteProgress(job,state,4000),parts=rich.blocks[0].cells.flatMap(row=>row[0].text);
  assert.ok(parts.some(x=>x.type==='bold'&&x.text===percent));
  assert.equal(parts.some(x=>x.type==='button'),state==='sent');
  assert.ok(!JSON.stringify(rich).includes('Simulated only'));
  assert.ok(!JSON.stringify(rich).includes('YouTube Premium'));
  assert.ok(parts.some(x=>x.type==='superscript'&&x.text==='◷ 3.0s'));
 }
 assert.match(JSON.stringify(renderInviteProgress(job,'review')),/Verification required/);
});
