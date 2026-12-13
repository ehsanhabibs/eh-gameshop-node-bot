'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {storeHtml,homeKeyboardRows,paddedLabel,storeLabel,productGrid}=require('../lib/reseller-store-ui');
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
 assert.match(html,/<footer>ᴘᴏᴡᴇʀᴇᴅ ʙʏ <b>EH360BOT<\/b><\/footer>/);
});
test('persistent keyboard retains exact existing command text and neutral secondary actions',()=>{
 const rows=homeKeyboardRows();
 assert.deepEqual(rows.map(r=>r.length),[2,2,1]);
 assert.deepEqual(rows.flat().map(b=>b.text),['🛒 ORDER NOW','📦 MY ORDERS','📊 PURCHASE REPORT','💳 ACCOUNT STATEMENT','🆘 SUPPORT']);
 assert.deepEqual(rows.flat().map(b=>b.style),['success','primary',undefined,undefined,undefined]);
});

test('shared store uses normal Netflix and balanced fine spaces without mutating callbacks',()=>{
 assert.equal(storeLabel('Netflix'),'▥ Netflix');
 assert.equal(storeLabel('Prime Video'),'▸ Prime Video');
 assert.equal(storeLabel('YouTube'),'⎚ YouTube');
 assert.match(productGrid([['YouTube','cc:product:youtube']]),/⎚ YouTube/);
 assert.match(storeHtml(),/⎚ YouTube/);
 assert.equal((paddedLabel('VPN').match(/\u2007/g)||[]).length,6);
 assert.equal((paddedLabel('VPN').match(/\u2009/g)||[]).length,4);
 assert.match(productGrid([['Prime Video','cc:product:prime']]),/▸ Prime Video/);
 assert.match(storeHtml(),/▸ Prime Video/);
 for(const name of ['Spotify','YouTube','Prime Video','Crunchyroll','Netflix','Disney+','VPN','Gemini AI','Canva Pro','Duolingo']){
  const padded=paddedLabel(name),label=storeLabel(name),i=padded.indexOf(label);
  assert.ok(i>=0);assert.equal(padded.slice(1,i),padded.slice(i+label.length,-1));
  assert.equal(padded.replace(/[\u2060\u2007\u2009]/g,''),label);
 }
 assert.match(productGrid([['Netflix','cc:product:netflix']]),/data="cc:product:netflix"/);
 assert.doesNotMatch(productGrid([['Netflix','cc:product:netflix']]),/𝐍|style=/);
});
