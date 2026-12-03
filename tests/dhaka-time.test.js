'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const time=require('../Public/dhaka-time');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
test('Dhaka clock displays 12 AM and 12 PM for all 24 hours',()=>{
 for(let hour=0;hour<24;hour++){
  const stamp=new Date(Date.UTC(2026,11,4,hour-6,42,7));
  const expected=String(hour%12||12).padStart(2,'0')+':42'+(hour<12?' AM':' PM');
  assert.equal(time.formatDhakaTime(stamp),expected);
  assert.ok(time.formatDhakaDateTime(stamp).endsWith(expected));
  assert.ok(time.formatDhakaDateTime(stamp,{month:'2-digit'}).endsWith(expected));
 }
 assert.equal(time.formatDhakaTime('2026-12-03T18:42:00Z'),'12:42 AM');
 assert.equal(time.formatDhakaTime('2026-12-04T00:42:00+06:00'),'12:42 AM');
 assert.equal(time.formatDhakaTime('2026-12-04T06:00:00Z'),'12:00 PM');
 assert.equal(time.formatDhakaTime('2026-12-04T17:59:59Z',{seconds:true}),'11:59:59 PM');
 assert.equal(time.formatDhakaDateTime('2026-12-04',{month:'2-digit'}),'04/12/2026');
 assert.equal(time.formatDhakaDateTime(null),'—');assert.equal(time.formatDhakaTime('invalid'),'—');
});
test('Browser and server use identical formatters and delivery history handles midnight',()=>{
 const ctx={window:{}};vm.runInNewContext(read('Public/dhaka-time.js'),ctx);
 const browser=ctx.window.EHTime,v='2026-12-03T18:42:00Z';
 assert.equal(browser.formatDhakaTime(v),time.formatDhakaTime(v));
 assert.equal(browser.formatDhakaDateTime(v),time.formatDhakaDateTime(v));
 const index=read('index.js'),reseller=read('reseller-system.js'),notice=read('lib/reseller-order-notice.js');
 const history=index.slice(index.indexOf('function orderHistoryTableHtml'),index.indexOf('function deliveryTemplateValues'));
 const render=new Function('fmtDate','formatDhakaTime',history+';return orderHistoryTableHtml')(()=> '04 Dec 2026',time.formatDhakaTime);
 const html=render({createdAt:v,completedAt:v},{status:'Completed',deliveredAt:v});
 assert.match(html,/Order Completed<\/b><br\/>04 Dec 2026 · 12:42 AM/);
 assert.match(index,/function timelineTime\(value\)\{return formatDhakaDateTime/);
 assert.match(reseller,/return formatDhakaDateTime\(value/);
 assert.match(notice,/const stamp=v=>formatDhakaDateTime\(v\)/);
});
test('Both Mini App pages use shared clock instead of raw timestamps',()=>{
 for(const p of ['Public/portal.html','Public/order-search.html']){
  const s=read(p);
  assert.match(s,/<script src="\/dhaka-time\.js\?v=1"><\/script>/);
  assert.doesNotMatch(s,/hour12\s*:\s*true/);
  assert.match(s,/EHTime\.formatDhakaDateTime/);
 }
 const s=read('Public/portal.html');
 for(const v of ['t.createdAt',"o.createdAt||''",'x.createdAt',"x.confirmedAt||''","h.at||h.endedAt||''"])assert.ok(!s.includes('$'+'{esc('+v+')}'),v);
 assert.ok(s.includes('displayDhakaDateTime(h.at)'));
 assert.match(s,/EHTime\.formatDhakaTime/);
});
