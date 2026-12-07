'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {deflateRawSync}=require('node:zlib');
const {archiveRows,boundedDownload,createPlayHistoryAuto}=require('../lib/play-purchase-history-auto');
const json=JSON.stringify([{doc:{title:'Test Game'},invoicePrice:'$1.99',purchaseState:'PURCHASED',purchaseTime:'2026-01-01T00:00:00Z',purchaserName:'PRIVATE'}]);
function zip(name,raw){
 const f=Buffer.from(name),d=Buffer.from(raw),c=deflateRawSync(d),local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22);
 local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt32LE(c.length,18);local.writeUInt32LE(d.length,22);local.writeUInt16LE(f.length,26);
 central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,6);central.writeUInt16LE(8,10);central.writeUInt32LE(c.length,20);central.writeUInt32LE(d.length,24);central.writeUInt16LE(f.length,28);
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(46+f.length,12);end.writeUInt32LE(30+f.length+c.length,16);
 return Buffer.concat([local,f,c,central,f,end]);
}
test('reads JSON and compressed purchase archive without unrelated private fields',()=>{
 for(const input of [Buffer.from(json),zip('Takeout/Google Play Store/Purchase History.json',json)]){
 const rows=archiveRows(input);assert.equal(rows.length,1);assert.equal(rows[0].title,'Test Game');assert.doesNotMatch(JSON.stringify(rows),/PRIVATE/);
 }
});
test('rejects non-purchase and malformed archive',()=>{
 assert.throws(()=>archiveRows(zip('Other.json',json)));
 assert.throws(()=>archiveRows(Buffer.from('broken')));
});
test('archive download rejects untrusted URLs before network access',async()=>{
 for(const u of ['http://storage.googleapis.com/file','https://evil.example/file','https://storage.googleapis.com.evil.example/file']){
 await assert.rejects(boundedDownload(u,()=>{throw Error('network must not be called');}),/Unexpected Google archive host/);
 }
});
test('auto command is off by default and private admin only',async()=>{
 const commands={};const bot={command:(key,fn)=>commands[key]=fn};
 createPlayHistoryAuto({bot,isAdmin:ctx=>ctx.from.id===1,env:{}});
 let replies=[];const ctx=(id,type)=>({from:{id},chat:{type},reply:async x=>replies.push(x)});
 await commands.playhistory_auto(ctx(2,'private'));await commands.playhistory_auto(ctx(1,'group'));assert.equal(replies.length,0);
 await commands.playhistory_auto(ctx(1,'private'));assert.match(replies[0],/Not configured/);
});
