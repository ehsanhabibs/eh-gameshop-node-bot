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

test('unified progress shows a single full order reference with extra quantity and verified email list only',()=>{
 const {renderOrderInviteProgress,displayOrderRef}=require('../lib/youtube-invite-progress');
 const order={id:'YT0872',createdAt:new Date(1000).toISOString()};
 const one={email:'one@example.test',state:'sent',job:{createdAt:1000,claimedAt:2000,preparedAt:3000,resultAt:4000}};
 const two={email:'two@example.test',state:'waiting'};
 const partial=renderOrderInviteProgress(order,[one,two],{},5000),json=JSON.stringify(partial);
 assert.equal(displayOrderRef(order.id,2),'YT0872-1');
 assert.match(json,/YT0872-1/);assert.doesNotMatch(json,/✓ COMPLETED|100%|two@example.test/);
 assert.match(json,/one@example.test/);assert.match(json,/Invited emails · 1\/2/);
 const final=renderOrderInviteProgress(order,[one,{...two,state:'sent',job:{...one.job,resultAt:6000}}],{},6000);
 const data=JSON.stringify(final);assert.match(data,/100%/);assert.match(data,/✓ COMPLETED/);assert.match(data,/Invited emails · 2\/2/);
 assert.match(data,/one@example.test/);assert.match(data,/two@example.test/);assert.equal(final.blocks.length,2);
 const failure=JSON.stringify(renderOrderInviteProgress(order,[one,{...two,state:'failed'}],{},5000));
 assert.doesNotMatch(failure,/✓ COMPLETED|100%/);assert.match(failure,/Not sent/);
});

test('order copy button copies canonical ID, compact count follows confirmed recipients, and marks only sent emails',()=>{
 const {renderOrderInviteProgress}=require('../lib/youtube-invite-progress');
 const order={id:'YT0872',createdAt:new Date(1000).toISOString()};
 const items=['a','b','c'].map(x=>({email:x+'@example.test',state:'waiting'}));
 for(let n=0;n<=3;n++){
  const entries=items.map((e,k)=>k<n?{...e,state:'sent',job:{createdAt:1000,claimedAt:2000,preparedAt:3000,resultAt:4000+k*1000}}:e);
  const rich=renderOrderInviteProgress(order,entries,{},7000);
  const header=rich.blocks[0].cells[0][0].text,actions=rich.blocks[0].cells[1][0].text;
  const copy=header.find(x=>x?.type==='button'&&x.button.copy_text);
  assert.deepEqual(copy.button,{text:'YT0872-2',style:'primary',copy_text:{text:'YT0872'}});
  assert.ok(header.some(x=>x?.type==='superscript'&&x.text==='1 Jan, 06:00 AM'));
  assert.ok(header.indexOf(copy)>header.findIndex(x=>x?.type==='superscript'&&x.text==='1 Jan, 06:00 AM'));
  assert.ok(actions.some(x=>x?.type==='superscript'&&x.text==='Invited emails · '+n+'/3'));
  if(n>1)assert.ok(actions.filter(x=>x==='\n\n').length>=n);
  assert.equal(actions.filter(x=>x?.type==='button'&&x.button.text==='✓'&&x.button.style==='success').length,n);
  assert.deepEqual(actions.filter(x=>x?.type==='code').map(x=>x.text),items.slice(0,n).map(x=>x.email));
  assert.equal(header.some(x=>x?.type==='button'&&x.button.text==='✓ COMPLETED'),n===3);
 }
});

test('elapsed times use minutes and hours and long copy labels keep canonical ID',()=>{
 const {renderOrderInviteProgress}=require('../lib/youtube-invite-progress');
 const id='YT-LONG-1234567890',start=Date.parse('2026-12-07T06:10:00Z');
 const order={id,createdAt:new Date(start).toISOString()};
 const rich=renderOrderInviteProgress(order,[{email:'a@example.test',state:'sent',job:{createdAt:start,claimedAt:start+2455800,preparedAt:start+2457800,resultAt:start+2466200}}],{},start+2466200);
 const header=rich.blocks[0].cells[0][0].text,actions=rich.blocks[0].cells[1][0].text;
 assert.ok(header.some(x=>x?.type==='superscript'&&x.text==='◷ 41m 6s'));
 assert.deepEqual(actions.filter(x=>x?.type==='superscript').slice(0,3).map(x=>x.text),['40m 55s','2.0s','8.4s']);
 const copy=header.find(x=>x?.type==='button'&&x.button.copy_text);
 assert.equal(copy.button.copy_text.text,id);assert.ok(Array.from(copy.button.text).length<=10);
 const long=renderInviteProgress({createdAt:1000,claimedAt:3601000,preparedAt:3661000,resultAt:3662000},'sent',3662000);
 assert.ok(long.blocks[0].cells[0][0].text.some(x=>x?.text==='◷ 1h 1m'));
});
