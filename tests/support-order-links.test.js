'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const support=require('../lib/support-order-links');
const order={id:'EHG-7836',orderCode:'EH-LEGACY',resellerId:'12345',customerId:'99999',product:'Prime',status:'Completed',items:[{status:'Completed',stockId:'STK-0027',deliverySnapshot:{accountEmail:'demo@example.test',accountPassword:'sample-secret',profileName:'Sample',pin:'1234'}}]};
const yt={id:'YT4858',customerId:'12345',type:'individual',status:'Completed',items:[{email:'example@example.test',status:'Completed'}]};
const data={orders:[order,{...order,id:'EHG-TEST',orderCode:'',isTest:true}],youtubeRequests:[yt],tickets:[{id:'EH-1001',customerId:'12345',orderId:order.id,issue:'Cannot sign in'}]};
test('exact owned order resolution, alias normalization, direct customer and YouTube support',()=>{
 assert.equal(support.ownedOrder(data,' ehg-7836 ','12345'),order);
 assert.equal(support.ownedOrder(data,'EH-LEGACY','12345'),order);
 assert.equal(support.ownedOrder(data,'YT4858','12345'),yt);
 assert.equal(support.ownedOrder(data,'EHG-7836','99999'),null);
 assert.equal(support.ownedOrder(data,'EHG-TEST','12345'),null);
 assert.equal(support.ownedOrder(data,'EHG-783','12345'),null);
 assert.equal(support.ownedOrder({...data,orders:[order,order]},order.id,'12345'),null);
 assert.equal(support.ticketOrder(data,{...data.tickets[0],customerId:'99999'}),null);
});
test('admin ticket protects notice, link toggles in-place, fallback retains controls',async()=>{
 const calls=[],tg={callApi:async(m,p)=>calls.push({m,p}),sendMessage:async(...x)=>calls.push(x)};
 await support.sendTicketNotice(tg,42,data,data.tickets[0]);
 assert.match(calls[0].p.rich_message.html,/style="link".*EHG-7836/);
 assert.equal(calls[0].p.protect_content,true);
 assert.doesNotMatch(JSON.stringify(calls),/sample-secret/);
 tg.callApi=async()=>{throw {response:{error_code:400}}};
 await support.sendTicketNotice(tg,42,data,data.tickets[0]);
 assert.equal(calls[1][2].reply_markup.inline_keyboard[0][0].callback_data,'ts:order:EH-1001');
});
test('admin-only private callback edits original message and omits reusable secrets',async()=>{
 let handle;support.registerAdmin({action:(_re,h)=>handle=h},{data,isAdmin:c=>c.from.id===42});
 const calls=[],ctx={chat:{id:7,type:'private'},from:{id:7},match:['','EH-1001'],callbackQuery:{message:{message_id:12}},answerCbQuery:async()=>{},telegram:{callApi:async(m,p)=>calls.push({m,p})}};
 await handle(ctx);assert.equal(calls.length,0);
 ctx.from.id=42;ctx.chat={id:-10,type:'group'};await handle(ctx);assert.equal(calls.length,0);
 ctx.chat={id:42,type:'private'};await handle(ctx);assert.equal(calls.length,1);
 assert.equal(calls[0].m,'editMessageText');assert.equal(calls[0].p.message_id,12);
 assert.match(calls[0].p.rich_message.html,/STK-0027/);assert.doesNotMatch(calls[0].p.rich_message.html,/sample-secret/);
 ctx.match=['','EH-1001','close'];await handle(ctx);assert.doesNotMatch(calls[1].p.rich_message.html,/STK-0027/);
 ctx.match=['','EH-999'];await handle(ctx);assert.equal(calls.length,2);
});
test('support chooser and confirmation format; OTP action contains no verification code',()=>{
 const v=support.preview(order);
 assert.deepEqual(v.kb[0].map(b=>b.callback_data),['rs:otp:EHG-7836','rs:ticket:EHG-7836']);
 assert.match(v.html,/<table bordered compact>/);assert.match(v.text,/<blockquote>/);
 assert.doesNotMatch(v.html,/sample-secret/);
 assert.match(support.preview(order,'sent',data.tickets[0]).html,/EH-1001/);
});
test('shortcut respects existing text flow and uses own order on callback and issue submission',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const src=fs.readFileSync(path.join(__dirname,'../reseller-system.js'),'utf8');
 assert.ok(src.includes("if (!f) {"));
 assert.ok(src.includes("submitSupport(ctx,order,'Login verification assistance requested.','otp',messageId)"));
 assert.ok(src.includes("mode:'ticket',step:'issue',orderId:order.id,messageId"));
 assert.ok(src.includes("supportLinks.ownedOrder(data,f.orderId,ctx.from.id)"));
 assert.ok(src.includes("await supportLinks.sendTicketNotice"));
 const index=fs.readFileSync(path.join(__dirname,'../index.js'),'utf8');
 assert.ok(index.includes("linkedOrder=suppliedOrder?supportLinks.ownedOrder(data,suppliedOrder,u.id):null"));
 assert.ok(index.includes("heading:\"CUSTOMER REPLIED\""));
});
