'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parsePurchaseHistory,summarize,registerPlayPurchaseHistory}=require('../lib/play-purchase-history');
const row={doc:{title:'Game pass'},invoicePrice:'$1.99',purchaseState:'PURCHASED',purchaseTime:'2026-01-01T00:00:00Z',paymentMethodTitle:'PRIVATE_CARD',purchaserName:'PRIVATE_NAME'};
test('parses wrapped and flat records, sorts newest first, strips private fields',()=>{
 const out=parsePurchaseHistory(JSON.stringify([{purchaseHistory:row},{...row,purchaseTime:'2026-02-01T00:00:00Z'}]));
 assert.equal(out.length,2);assert.equal(out[0].date,'2026-02-01T00:00:00.000Z');
 assert.equal(out[0].price,'$1.99');assert.doesNotMatch(JSON.stringify(out),/PRIVATE_/);
 assert.match(summarize(out),/PURCHASED: 2/);
});
test('accepts root purchaseHistory array and empty export',()=>{
 assert.equal(parsePurchaseHistory(JSON.stringify({purchaseHistory:[row]})).length,1);
 assert.deepEqual(parsePurchaseHistory('[]'),[]);
});
test('rejects malformed, unrelated and oversized data',()=>{
 for(const raw of ['{','{}','[{}]',' '.repeat(2*1024*1024+1)])assert.throws(()=>parsePurchaseHistory(raw));
});
test('only private admin command arms document import',async()=>{
 const commands={},handlers={};const bot={command:(k,f)=>commands[k]=f,on:(k,f)=>handlers[k]=f};
 registerPlayPurchaseHistory(bot,{isAdmin:c=>c.from.id===1});
 let replies=0,delegated=0;
 const ctx=(id,type='private')=>({from:{id},chat:{type},reply:async()=>{replies++;},message:{document:{file_name:'Purchase History.json',file_size:4}}});
 await commands.playhistory(ctx(2));await commands.playhistory(ctx(1,'group'));
 await handlers.document(ctx(1),()=>{delegated++;});assert.equal(replies,0);assert.equal(delegated,1);
 await commands.playhistory(ctx(1));assert.equal(replies,1);
 await commands.playhistory_cancel(ctx(1));
 await handlers.document(ctx(1),()=>{delegated++;});assert.equal(delegated,2);
});
