'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {storeHtml,homeKeyboardRows}=require('../lib/reseller-store-ui');
test('reseller store keeps ten native centered equal-style product actions in original order',()=>{
 const html=storeHtml(),grid=html.match(/<table compact>(.*?)<\/table>/)[1];
 assert.equal((grid.match(/<tr>/g)||[]).length,5);
 assert.equal((grid.match(/<td align="center" valign="middle">/g)||[]).length,10);
 assert.deepEqual([...grid.matchAll(/data="([^"]+)"/g)].map(m=>m[1]),['rs:spotify','rs:cat:2','rs:cat:0','rs:cat:1','rs:cat:4','rs:brand:disney:0','rs:cat:3','rs:brand:gemini:0','rs:brand:canva:0','rs:brand:duolingo:0']);
 assert.doesNotMatch(grid,/style=|𝐍etflix/);
 assert.match(grid,/✦ Gemini AI/);
 assert.match(html,/style="primary" data="rs:extra:0"/);
 assert.match(html,/data="rq:open"/);
 assert.match(html,/style="link" data="rs:menu"/);
 assert.match(html,/<small>ᴘᴏᴡᴇʀᴇᴅ ʙʏ <b>EH360BOT<\/b><\/small>/);
});
test('persistent keyboard retains exact existing command text and neutral secondary actions',()=>{
 const rows=homeKeyboardRows();
 assert.deepEqual(rows.map(r=>r.length),[2,2,1]);
 assert.deepEqual(rows.flat().map(b=>b.text),['🛒 ORDER NOW','📦 MY ORDERS','📊 PURCHASE REPORT','💳 ACCOUNT STATEMENT','🆘 SUPPORT']);
 assert.deepEqual(rows.flat().map(b=>b.style),['success','primary',undefined,undefined,undefined]);
});
