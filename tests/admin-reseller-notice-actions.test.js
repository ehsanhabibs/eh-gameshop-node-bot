'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {findOrder,deliveredFields,detailPage,salesPage,register}=require('../lib/admin-reseller-notice-actions');
const finance=require('../lib/reseller-finance'),reports=require('../lib/reports');
const data={resellers:{'12345':{name:'Test',active:true}},orders:[{id:'EH-001',resellerId:'12345',price:50,createdAt:'2026-12-10T17:59:59Z',status:'Completed',items:[{product:'Prime',price:50,status:'Completed',accountPassword:'updated',deliverySnapshot:{accountEmail:'sample@example.test',accountPassword:'original',profileName:'Sample',pin:'1234'}}]}],youtubeRequests:[{id:'YT1000',resellerId:'12345',price:50,unitPrice:50,type:'individual',createdAt:'2026-12-10T18:00:00Z',items:[{status:'Completed',email:'recipient@example.test'}]}],ledger:[{type:'SALE_DUE',resellerId:'12345',orderId:'EH-001',debit:50},{type:'SALE_DUE',resellerId:'12345',orderId:'YT1000',debit:50}]};
test('details read only stored delivered snapshot and never current stock or incomplete credentials',()=>{
 const o=findOrder(data,'EH-001');const v=detailPage(o);
 assert.match(v.text,/original/);assert.doesNotMatch(v.text,/updated/);
 assert.equal(deliveredFields({...o.items[0],status:'Awaiting Stock'}).length,0);
 assert.equal(deliveredFields({...o.items[0],profileReleasedAt:'now'}).length,0);
 assert.equal(findOrder({...data,orders:[...data.orders,...data.orders]},'EH-001'),null);
});
test('sales rolls over exactly at midnight Bangladesh time and includes charged Youtube once',()=>{
 const prev=finance.financialSummary(data,'12345',new Date('2026-12-10T17:59:59Z'));
 const next=finance.financialSummary(data,'12345',new Date('2026-12-10T18:00:00Z'));
 assert.equal(prev.today,'2026-12-10');assert.equal(next.today,'2026-12-11');
 assert.equal(prev.daily.sales,50);assert.equal(next.daily.sales,50);
 assert.equal(prev.daily.details[0].id,'EH-001');assert.equal(next.daily.details[0].id,'YT1000');
 assert.equal(prev.due,next.due);assert.match(salesPage(next).text,/12:00 AM/);
 assert.equal(reports.dateKey('2026-12-10 23:59:59'),'2026-12-10');
 assert.equal(reports.dateKey('2026-12-11 00:00:00'),'2026-12-11');
});
test('detail action rejects non-admin and group before exposing credentials',async()=>{
 let handler;register({action:(_re,fn)=>handler=fn},{data,finance,isAdmin:c=>c.from.id===1});
 let replies=0;const ctx={match:['','detail','EH-001'],from:{id:2},chat:{id:2,type:'private'},answerCbQuery:async()=>{},reply:async()=>{replies++;}};
 await handler(ctx);assert.equal(replies,0);
 ctx.from.id=1;ctx.chat={id:-10,type:'group'};await handler(ctx);assert.equal(replies,0);
 ctx.chat={id:1,type:'private'};ctx.reply=async(text,opts)=>{assert.match(text,/original/);assert.equal(opts.protect_content,true);replies++;};
 await handler(ctx);assert.equal(replies,1);
});
