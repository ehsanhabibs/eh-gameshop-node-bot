'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),guide=require('../lib/admin-command-center');
test('command center exposes only safe category navigation and literal copy commands',()=>{
 const h=guide.view();assert.equal(h.keyboard.length,8);
 assert.ok(h.keyboard.every(r=>r.every(b=>b.callback_data.startsWith('cmdhelp:'))));
 const inv=guide.view('invite',0);
 assert.match(inv.html,/শুধু Invite/);
 assert.match(inv.html,/type="copy_text" text="\/inv customer@example.com"/);
 assert.ok(inv.keyboard.some(r=>r[0].copy_text?.text==='/can customer@example.com'));
 assert.ok(!inv.keyboard.some(r=>r.some(b=>b.callback_data?.startsWith('/'))));
 const cr=guide.view('profiles',0);
 assert.ok(cr.keyboard.some(r=>r[0].copy_text?.text==='/pradd account@example.com\nNova\nMira'));
 assert.match(cr.html,/&#10;Nova&#10;Mira/);
 assert.match(guide.view('design').html,/\/storepreview designs/);
});
test('admin guide rejects non-admin callbacks and sends native fallback with full copy data',async()=>{
 const commands={},actions=[];
 guide.register({command:(name,handler)=>commands[name]=handler,action:(re,handler)=>actions.push([re,handler])},{isAdmin:ctx=>ctx.admin});
 const replies=[];const ctx={admin:false,chat:{type:'private',id:1},reply:async(...x)=>replies.push(x),telegram:{callApi:async()=>{throw Error('not supported')}},answerCbQuery:async x=>replies.push([x])};
 await commands.help(ctx);assert.equal(replies[0][0],'মূল মেনু: /start');
 ctx.match=['cmdhelp:invite:0','invite','0'];await actions[0][1](ctx);assert.equal(replies[1][0],'Admin only');
 ctx.admin=true;await commands.help(ctx);assert.equal(replies[2][1].reply_markup.inline_keyboard.length,8);
 await guide.send(ctx,'invite');assert.ok(replies[3][1].reply_markup.inline_keyboard.some(r=>r[0].copy_text?.text==='/inv customer@example.com'));
});
