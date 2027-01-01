'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {storeHtml,homeKeyboardRows,paddedLabel,storeLabel,productGrid}=require('../lib/reseller-store-ui');
test('reseller store keeps ten native centered equal-style product actions in original order',()=>{
 const html=storeHtml(),grid=productGrid();
 assert.equal((grid.match(/<tr>/g)||[]).length,5);
 assert.equal((grid.match(/<td align="center" valign="middle">/g)||[]).length,10);
 assert.deepEqual([...grid.matchAll(/data="([^"]+)"/g)].map(m=>m[1]),['rs:spotify','rs:cat:2','rs:cat:0','rs:cat:1','rs:cat:4','rs:brand:disney:0','rs:cat:3','rs:brand:gemini:0','rs:brand:canva:0','rs:brand:duolingo:0']);
 assert.doesNotMatch(grid,/style=|𝐍etflix/);
 assert.match(grid,/✦ Gemini AI/);
 assert.match(html,/<tg-button type="callback_data" data="rs:extra:0">/);
 assert.match(html,/data="rq:open"/);
 assert.match(html,/style="link" data="rs:menu"/);
 assert.match(html,/<table compact><tr><td align="center">ᴘᴏᴡᴇʀᴇᴅ ʙʏ <b>EH360BOT<\/b><\/td><\/tr><\/table>$/);
 assert.match(html,/<td align="center">√ ꜱᴇʟᴇᴄᴛ ᴀ ᴘʀᴏᴅᴜᴄᴛ ▾<\/td>/);
 assert.match(html,/<td align="center"><b>˗ˋˏ⛀⛁ 𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ ⛁⛀ˎˊ˗<\/b><\/td>/);
 assert.ok(html.includes(grid));
});
test('persistent keyboard retains exact existing command text and neutral secondary actions',()=>{
 const rows=homeKeyboardRows();
 assert.deepEqual(rows.map(r=>r.length),[2,2,1]);
 assert.deepEqual(rows.flat().map(b=>b.text),['🛒 ORDER NOW','📦 MY ORDERS','📊 PURCHASE REPORT','💳 ACCOUNT STATEMENT','🆘 SUPPORT']);
 assert.deepEqual(rows.flat().map(b=>b.style),['success','primary',undefined,undefined,undefined]);
});

test('shared store uses normal Netflix and balanced fine spaces without mutating callbacks',()=>{
 assert.equal(storeLabel('Netflix'),'▥ Netflix');
 assert.equal(storeLabel('Prime Video'),'Prime⤸Video');
 assert.equal(storeLabel('YouTube'),'⎚ YouTube');
 assert.match(productGrid([['YouTube','cc:product:youtube']]),/⎚ YouTube/);
 assert.match(storeHtml(),/⎚ YouTube/);
 assert.equal((paddedLabel('VPN').match(/\u2007/g)||[]).length,6);
 assert.equal((paddedLabel('VPN').match(/\u2009/g)||[]).length,4);
 assert.match(productGrid([['Prime Video','cc:product:prime']]),/Prime⤸Video/);
 assert.match(storeHtml(),/Prime⤸Video/);
 for(const name of ['Spotify','YouTube','Prime Video','Crunchyroll','Netflix','Disney+','VPN','Gemini AI','Canva Pro','Duolingo']){
  const padded=paddedLabel(name),label=storeLabel(name),i=padded.indexOf(label);
  assert.ok(i>=0);assert.equal(padded.slice(1,i),padded.slice(i+label.length,-1));
  assert.equal(padded.replace(/[\u2060\u2007\u2009]/g,''),label);
 }
 assert.match(productGrid([['Netflix','cc:product:netflix']]),/data="cc:product:netflix"/);
 assert.doesNotMatch(productGrid([['Netflix','cc:product:netflix']]),/𝐍|style=/);
});

test('approved Android product alignment padding remains exactly unchanged',()=>{
 const expected={'Spotify':[2,1],'YouTube':[1,2],'Prime Video':[0,2],'Crunchyroll':[0,2],'Netflix':[2,2],'Disney+':[2,1],'VPN':[3,2],'Gemini AI':[1,1],'Canva Pro':[1,0],'Duolingo':[1,1]};
 for(const [name,[fig,thin]] of Object.entries(expected)){
  const pad='\u2007'.repeat(fig)+'\u2009'.repeat(thin);
  assert.equal(paddedLabel(name),'\u2060'+pad+storeLabel(name)+pad+'\u2060');
 }
});

test('private store preview has no decorated heading, keeps callbacks isolated and preserves Prime symbol',()=>{
 const {previewStoreHtml,PREVIEW_ACTIONS}=require('../lib/reseller-store-ui');
 const links=previewStoreHtml(),colors=previewStoreHtml('colors');
 assert.equal(PREVIEW_ACTIONS.length,13);
 assert.equal((links.match(/<td align="center" valign="middle">/g)||[]).length,10);
 assert.equal((links.match(/style="link"/g)||[]).length,13);
 assert.doesNotMatch(links,/𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ|data="(?:rs:|rq:|cc:)/);
 assert.match(links,/\u2007\u2009\u2009Prime⤸Video\u2007\u2009\u2009/);
 assert.match(links,/⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ <b>EH360BOT<\/b> ⌕/);
 assert.deepEqual([...colors.matchAll(/style="([^"]+)" data="storetest:tap:(\d+)"/g)].map(m=>m[1]),['success','danger','primary','link','danger','primary','link','link','link','success','link','link','link']);
 assert.doesNotMatch(storeHtml(),/storetest:/);
});

test('header gallery offers eight centered underline variants without changing approved live header',()=>{
 const {HEADER_VARIANTS,headerGalleryHtml,previewStoreHtml}=require('../lib/reseller-store-ui');
 const gallery=headerGalleryHtml();
 assert.equal(HEADER_VARIANTS.length,8);
 assert.equal((gallery.match(/data="storetest:header:[1-8]"/g)||[]).length,8);
 assert.match(gallery,/<u><b>𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ<\/b><\/u>/);
 assert.match(gallery,/──── ◇ ────/);
 for(let i=1;i<=8;i++){
  assert.ok(previewStoreHtml('links',i).includes(HEADER_VARIANTS[i-1][1]));
  assert.ok(previewStoreHtml('colors',i).includes(HEADER_VARIANTS[i-1][1]));
  assert.ok(!storeHtml().includes(HEADER_VARIANTS[i-1][1]));
 }
 assert.equal(previewStoreHtml('links',0),previewStoreHtml());
 assert.equal(previewStoreHtml('links',9),previewStoreHtml());
});

test('refined paired rows preserve Prime reference, stable preset and requested colors',()=>{
 const {refinedStoreHtml,stableStorePreviewHtml,PRODUCTS}=require('../lib/reseller-store-ui');
 const callbacks=[...PRODUCTS.map(x=>x[1]),'rs:extra:0','rq:open','rs:menu'];
 assert.equal(stableStorePreviewHtml().replace(/data="storetest:tap:(\d+)"/g,(_,i)=>'data="'+callbacks[Number(i)]+'"'),storeHtml());
 const open=refinedStoreHtml(),box=refinedStoreHtml('box'),rows=refinedStoreHtml('rows'),heading=refinedStoreHtml('heading');
 assert.doesNotMatch(open,/<table bordered/);
 assert.match(open,/<u>ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ<\/u><br\/><b>𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ<\/b><br\/>──── ◇ ────<br\/><br\/>√ ꜱᴇʟᴇᴄᴛ ᴀ ᴘʀᴏᴅᴜᴄᴛ ▾/);
 const grid=box.match(/<table bordered>(.*?)<\/table>/)[1];
 assert.equal((grid.match(/<tr>/g)||[]).length,5);
 assert.equal((grid.match(/<td /g)||[]).length,10);
 assert.doesNotMatch(grid,/<br\/>/);
 const rowBlocks=[...rows.matchAll(/<tg-button-row align="center">(.*?)<\/tg-button-row>/g)].map(x=>x[1]);
 assert.equal(rowBlocks.length,5);
 assert.deepEqual(rowBlocks.map(b=>[...b.matchAll(/storetest:tap:(\d+)/g)].map(x=>Number(x[1]))),[[0,1],[2,3],[4,5],[6,7],[8,9]]);
 assert.match(heading,/<h2><b>𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ<\/b><\/h2>/);
 for(const html of [open,box,rows,heading]){
  assert.deepEqual([...html.matchAll(/data="storetest:tap:(\d+)"/g)].map(x=>Number(x[1])),Array.from({length:14},(_,i)=>i));
  assert.doesNotMatch(html,/data="(?:rs:|rq:|cc:)/);
  for(const [i,style] of [[0,'success'],[1,'danger'],[2,'primary'],[3,'link'],[4,'danger'],[5,'primary'],[6,'success'],[7,'link'],[9,'success'],[13,'link']])assert.ok(html.includes('style="'+style+'" data="storetest:tap:'+i+'"'));
  for(const i of [8,10,11])assert.ok(html.includes('<tg-button type="callback_data" data="storetest:tap:'+i+'"'));
  assert.ok(html.includes('style="primary" data="storetest:tap:2">\u2060\u2009\u2009Prime⤸Video\u2009\u2009\u2060</tg-button>'));
  assert.equal((html.match(/⌕/g)||[]).length,1);
 }
});

test('serif previews retain product symbols and exact case, all ten native color or neutral buttons, and preview isolation',()=>{
 const {serifStoreLabel,serifStorePreviewHtml}=require('../lib/reseller-store-ui');
 assert.equal(serifStoreLabel('Netflix'),'▥ 𝐍𝐄𝐓𝐅𝐋𝐈𝐗');
 assert.equal(serifStoreLabel('Netflix','title'),'▥ 𝐍𝐞𝐭𝐟𝐥𝐢𝐱');
 assert.equal(serifStoreLabel('Prime Video'),'𝐏𝐑𝐈𝐌𝐄⤸𝐕𝐈𝐃𝐄𝐎');
 assert.equal(serifStoreLabel('Prime Video','title'),'𝐏𝐫𝐢𝐦𝐞⤸𝐕𝐢𝐝𝐞𝐨');
 for(const capital of ['upper','title'])for(const size of ['large','compact']){
  const html=serifStorePreviewHtml(capital,size);
  assert.deepEqual([...html.matchAll(/data="storetest:tap:(\d+)"/g)].map(m=>Number(m[1])),Array.from({length:14},(_,i)=>i));
  assert.doesNotMatch(html,/data="(?:rs:|cc:|rq:)/);
  for(const [i,style] of [[0,'success'],[1,'danger'],[2,'primary'],[4,'danger'],[5,'primary'],[6,'success'],[9,'success']])assert.ok(html.includes('style="'+style+'" data="storetest:tap:'+i+'"'));
  for(const i of [3,7,8])assert.ok(html.includes('<tg-button type="callback_data" data="storetest:tap:'+i+'"'));
  assert.ok(html.includes(serifStoreLabel('Netflix',capital)));
  if(size==='large'){
   const rows=[...html.matchAll(/<tg-button-row>(.*?)<\/tg-button-row>/g)].slice(0,5);
   assert.equal(rows.length,5);
   assert.deepEqual(rows.map(r=>[...r[1].matchAll(/storetest:tap:(\d+)/g)].map(m=>Number(m[1]))),[[0,1],[2,3],[4,5],[6,7],[8,9]]);
  }else assert.equal((html.match(/<td align="center" valign="middle">/g)||[]).length,10);
 }
 assert.doesNotMatch(storeHtml(),/𝐍𝐄𝐓𝐅𝐋𝐈𝐗|𝐍𝐞𝐭𝐟𝐥𝐢𝐱/);
});

test('optical serif tuning preserves Prime, colors, symbols and the original four previews',()=>{
 const {PRODUCTS,serifStoreLabel,alignedSerifLabel,serifStorePreviewHtml}=require('../lib/reseller-store-ui');
 for(const capital of ['upper','title'])for(const size of ['large','compact']){
  const old=serifStorePreviewHtml(capital,size,{legacy:true}),current=serifStorePreviewHtml(capital,size);
  assert.notEqual(current,old);
  assert.equal(alignedSerifLabel('Prime Video',capital,size),serifStoreLabel('Prime Video',capital));
  assert.equal(current.replace(/[\u2060\u2009]/g,'').replace('──── ◇ ────<br/>√','──── ◇ ────<br/><br/>√'),old);
  assert.ok(!old.includes('\u2060'));
  for(const [name] of PRODUCTS)assert.equal(alignedSerifLabel(name,capital,size).replace(/[\u2060\u2009]/g,''),serifStoreLabel(name,capital));
  const spotify=alignedSerifLabel('Spotify',capital,size),plain=serifStoreLabel('Spotify',capital);
  const [left,right]=spotify.replace(/[\u2060]/g,'').split(plain);
  assert.ok(right.length>left.length);
  if(size==='compact'){
   assert.ok(alignedSerifLabel('VPN',capital,size).length>serifStoreLabel('VPN',capital).length);
   assert.ok(alignedSerifLabel('Netflix',capital,size).length>serifStoreLabel('Netflix',capital).length);
  }
 }
});

test('polished mixed-case variants preserve the Prime reference and native color palette while tightening optical spacing',()=>{
 const {PRODUCTS,serifStoreLabel,alignedSerifLabel,serifStorePreviewHtml,polishedSerifLabel,polishedSerifStorePreviewHtml}=require('../lib/reseller-store-ui');
 const normalize=s=>s.replace(/^[\u2060\u2009\u200a]+|[\u2060\u2009\u200a]+$/g,'').replace(/[\u2009\u200a]/g,' ');
 for(const size of ['large','compact']){
  const old=serifStorePreviewHtml('title',size),html=polishedSerifStorePreviewHtml(size);
  assert.notEqual(html,old);
  assert.equal(polishedSerifLabel('Prime Video',size),serifStoreLabel('Prime Video','title'));
  const styles=h=>[...h.matchAll(/<tg-button type="callback_data"(?: style="([^"]+)")? data="storetest:tap:(\d+)"/g)].map(m=>[Number(m[2]),m[1]||'']);
  assert.deepEqual(styles(html),styles(old));
  assert.equal(styles(html).length,14);
  assert.doesNotMatch(html,/data="(?:rs:|rq:|cc:)/);
  for(const [name] of PRODUCTS)assert.equal(normalize(polishedSerifLabel(name,size)),serifStoreLabel(name,'title'));
  assert.ok(polishedSerifLabel('Crunchyroll',size).includes('\u200a'));
  if(size==='compact'){
   assert.match(html,/<table compact><tr><td colspan="2" align="center" valign="middle">/);
   assert.equal((html.match(/<td align="center" valign="middle">/g)||[]).length,10);
   assert.ok(polishedSerifLabel('VPN',size).length>alignedSerifLabel('VPN','title',size).length);
   // A hair space is narrower than a thin space, not shorter in UTF-16.
   const paddingUnits=s=>[...s].reduce((n,c)=>n+(c==='\u2009'?2:c==='\u200a'?1:0),0);
   assert.ok(paddingUnits(polishedSerifLabel('Gemini AI',size))<paddingUnits(alignedSerifLabel('Gemini AI','title',size)));
  }else{
   const pairs=[...html.matchAll(/<tg-button-row>(.*?)<\/tg-button-row>/g)].slice(0,5);
   assert.deepEqual(pairs.map(r=>[...r[1].matchAll(/storetest:tap:(\d+)/g)].map(m=>Number(m[1]))),[[0,1],[2,3],[4,5],[6,7],[8,9]]);
  }
 }
});

test('final serif micro polish preserves prior variants and exact Prime and palette; footer is inline small caps',()=>{
 const {PRODUCTS,polishedSerifLabel,polishedSerifStorePreviewHtml,finalSerifLabel,finalSerifStorePreviewHtml}=require('../lib/reseller-store-ui');
 for(const size of ['large','compact']){
  const previous=polishedSerifStorePreviewHtml(size),html=finalSerifStorePreviewHtml(size,{botUsername:'ExampleTestBot'});
  const actions=h=>[...h.matchAll(/<tg-button type="callback_data"(?: style="([^"]+)")? data="storetest:tap:(\d+)"/g)].map(m=>[Number(m[2]),m[1]||'']);
  assert.deepEqual(actions(html),actions(previous).slice(0,13));
  assert.doesNotMatch(html,/data="(?:rs:|rq:|cc:)/);
  for(const [name] of PRODUCTS)assert.equal(finalSerifLabel(name,size),name==='Crunchyroll'?polishedSerifLabel(name,size).replace('\u200a',''):polishedSerifLabel(name,size));
  assert.match(html,/⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ <a href="https:\/\/t.me\/ExampleTestBot">ᴇʜ360ʙᴏᴛ<\/a>/);
  assert.equal((html.match(/⌕/g)||[]).length,1);
  assert.match(html,/▾ ᴄʜᴏᴏꜱᴇ ᴀ ꜱᴇʀᴠɪᴄᴇ/);
  assert.doesNotMatch(html,/storetest:tap:13/);
  const clean=finalSerifStorePreviewHtml(size,{prompt:'none'});
  assert.doesNotMatch(clean,/ᴄʜᴏᴏꜱᴇ|ꜱᴇʟᴇᴄᴛ/);
  assert.match(clean,/href="#storetop"/);
  assert.match(finalSerifStorePreviewHtml(size,{prompt:'original'}),/√ ꜱᴇʟᴇᴄᴛ ᴀ ᴘʀᴏᴅᴜᴄᴛ ▾/);
  assert.match(finalSerifStorePreviewHtml(size,{botUsername:'bad" input'}),/href="#storetop"/);
  assert.match(previous,/storetest:tap:13">EH360BOT/);
 }
});

test('selected compact grid is unchanged; only large Spotify and Crunchyroll shift, footer stays small-cap blue link',()=>{
 const {PRODUCTS,finalSerifLabel,finalSerifStorePreviewHtml,selectedSerifLabel,selectedSerifStorePreviewHtml}=require('../lib/reseller-store-ui');
 for(const size of ['compact','large']){
  const html=selectedSerifStorePreviewHtml(size,{botUsername:'ExampleTestBot'});
  const old=finalSerifStorePreviewHtml(size,{prompt:size==='compact'?'none':'choose',botUsername:'ExampleTestBot'});
  const buttons=h=>[...h.matchAll(/<tg-button type="callback_data"(?: style="([^"]+)")? data="storetest:tap:(\d+)">([^<]*)<\/tg-button>/g)].map(m=>[m[1]||'',Number(m[2]),m[3]]);
  const a=buttons(html),b=buttons(old);
  assert.equal(a.length,13);
  assert.deepEqual(a.map(x=>x.slice(0,2)),b.map(x=>x.slice(0,2)));
  for(const [i,[name]] of PRODUCTS.entries()){
   if(size==='large'&&['Spotify','Crunchyroll'].includes(name))assert.notEqual(a[i][2],b[i][2]);
   else assert.equal(a[i][2],b[i][2]);
   assert.equal(a[i][2],selectedSerifLabel(name,size));
  }
  assert.equal(selectedSerifLabel('Prime Video',size),finalSerifLabel('Prime Video',size));
  assert.match(html,/<\/tg-button-row><p><tg-button type="callback_data" style="link" data="storetest:tap:12">‹ ʙᴀᴄᴋ ᴛᴏ ᴍᴇɴᴜ<\/tg-button><\/p><table compact><tr><td align="center"><b>⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ <a href="https:\/\/t.me\/ExampleTestBot">ᴇʜ360ʙᴏᴛ<\/a><\/b><\/td><\/tr><\/table>$/);
  if(size==='compact')assert.doesNotMatch(html,/ᴄʜᴏᴏꜱᴇ|ꜱᴇʟᴇᴄᴛ/);
  else assert.match(html,/▾ ᴄʜᴏᴏꜱᴇ ᴀ ꜱᴇʀᴠɪᴄᴇ/);
  assert.doesNotMatch(html,/data="(?:rs:|rq:|cc:)/);
 }
});

test('large inner-gap tuning and optional Canva link preserve compact grid, identities and other styles',()=>{
 const {PRODUCTS,finalSerifLabel,selectedSerifLabel,selectedSerifStorePreviewHtml,serifStoreLabel}=require('../lib/reseller-store-ui');
 assert.equal(selectedSerifLabel('Spotify','large'),serifStoreLabel('Spotify','title').replace(' ','\u200a'));
 assert.equal(selectedSerifLabel('Crunchyroll','large'),serifStoreLabel('Crunchyroll','title'));
 assert.equal(selectedSerifLabel('Prime Video','large'),finalSerifLabel('Prime Video','large'));
 const normal=selectedSerifStorePreviewHtml('compact'),small=selectedSerifStorePreviewHtml('compact',{smallIcon:true});
 assert.equal(small,normal.replace('>'+finalSerifLabel('Crunchyroll','compact')+'</tg-button>','>'+finalSerifLabel('Crunchyroll','compact').replace('֎','◌')+'</tg-button>'));
 assert.notEqual(small,normal);
 assert.equal(selectedSerifStorePreviewHtml('compact',{canvaLink:true}),normal);
 const large=selectedSerifStorePreviewHtml('large'),blue=selectedSerifStorePreviewHtml('large',{canvaLink:true});
 assert.equal(blue,large.replace('<tg-button type="callback_data" data="storetest:tap:8">','<tg-button type="callback_data" style="link" data="storetest:tap:8">'));
 assert.notEqual(blue,large);
 for(const [name] of PRODUCTS){
  assert.equal(selectedSerifLabel(name,'compact'),finalSerifLabel(name,'compact'));
  if(!['Spotify','Crunchyroll'].includes(name))assert.equal(selectedSerifLabel(name,'large'),finalSerifLabel(name,'large'));
 }
});

test('live selected designs preserve preview appearance and real reseller callbacks; original stays intact',()=>{
 const ui=require('../lib/reseller-store-ui');
 assert.equal(ui.activeStorePreset({}),'compact');
 assert.equal(ui.activeStorePreset({productStorePreset:'large'}),'large');
 assert.equal(ui.activeStorePreset({productStorePreset:'neutral'}),'neutral');
 assert.equal(ui.activeStorePreset({productStorePreset:'bad'}),'compact');
 assert.equal(ui.liveStoreHtml('neutral'),ui.storeHtml());
 for(const preset of ['compact','large']){
  const callbacks=[...ui.PRODUCTS.map(x=>x[1]),'rs:extra:0','rq:open','rs:menu'];
  const html=ui.liveStoreHtml(preset,{botUsername:'ExampleTestBot'});
  assert.equal(html,ui.selectedSerifStorePreviewHtml(preset,{botUsername:'ExampleTestBot'}).replace(/data="storetest:tap:(\d+)"/g,(_,i)=>'data="'+callbacks[Number(i)]+'"'));
  assert.deepEqual([...html.matchAll(/data="([^"]+)"/g)].map(x=>x[1]),callbacks);
  assert.doesNotMatch(html,/storetest:/);
 }
});
test('customer live presets preserve all ten real product callbacks, resume and trust copy without reseller-only actions',()=>{
 const ui=require('../lib/reseller-store-ui');
 const ids=['spotify','youtube','prime','crunchyroll','netflix','disney','vpn','gemini','canva','duolingo'];
 const customerEntries=ui.PRODUCTS.map(([name],i)=>[name,'cc:product:'+ids[i]]);
 const intro='<blockquote>শতভাগ বিশ্বস্ততার প্রতিশ্রুতি</blockquote>',resume='<tg-button-row><tg-button type="callback_data" data="cc:resume">RESUME PAYMENT</tg-button></tg-button-row>';
 for(const preset of ui.STORE_PRESETS){
  const html=ui.liveStoreHtml(preset,{customer:true,customerEntries,customerIntroHtml:intro,customerExtraHtml:resume});
  assert.deepEqual([...html.matchAll(/data="([^"]+)"/g)].map(x=>x[1]),[...customerEntries.map(x=>x[1]),'cc:resume']);
  assert.ok(html.includes(intro));assert.ok(html.includes(resume));
  assert.doesNotMatch(html,/storetest:|data="rs:|data="rq:/);
  if(preset==='compact')assert.match(html,/<table compact><tr><td colspan="2"/);
  if(preset==='large')assert.match(html,/ᴄʜᴏᴏꜱᴇ ᴀ ꜱᴇʀᴠɪᴄᴇ/);
  if(preset==='neutral')assert.equal(html,ui.STORE_HEADER+intro+ui.STORE_PROMPT+ui.productGrid(customerEntries)+resume+ui.STORE_FOOTER);
 }
});

test('featured compact products extend the approved table with title-case padded buttons and unchanged callbacks',()=>{
 const ui=require('../lib/reseller-store-ui');
 const entries=[['APPLE TV','rs:featured:a:0'],['DEZEER','rs:featured:b:0'],['HBO MAX','rs:featured:c:0']];
 const html=ui.liveStoreHtml('compact',{featuredEntries:entries});
 const first=html.slice(0,html.indexOf('</table>'));
 assert.equal((first.match(/<tr>/g)||[]).length,8);
 assert.equal((first.match(/<td align="center" valign="middle">/g)||[]).length,13);
 assert.match(first,/<td><\/td><\/tr>$/);
 const buttons=[...first.matchAll(/data="(rs:featured:[^"]+)">([^<]+)<\/tg-button>/g)];
 assert.deepEqual(buttons.map(x=>x[1]),entries.map(x=>x[1]));
 assert.deepEqual(buttons.map(x=>x[2].replace(/[\u2060\u2009\u200a]/g,'')),['𝐀𝐩𝐩𝐥𝐞 𝐓𝐕','𝐃𝐞𝐳𝐞𝐞𝐫','𝐇𝐁𝐎 𝐌𝐚𝐱']);
 assert.ok(buttons.every(x=>/[\u2009\u200a]/.test(x[2])));
 const last=first.lastIndexOf('</tr>',first.indexOf('data="rs:featured:'));
 const base=ui.liveStoreHtml('compact');
 assert.equal(html,base.replace('</table>',first.slice(last+5)+'</table>'));
});
test('featured large store uses existing title-case labels and same paired rows',()=>{
 const ui=require('../lib/reseller-store-ui'),html=ui.liveStoreHtml('large',{featuredEntries:[['APPLE TV','rs:featured:a:0'],['HBO MAX','rs:featured:b:0']]});
 assert.match(html,/<tg-button-row><tg-button type="callback_data" style="primary" data="rs:featured:a:0">𝐀𝐩𝐩𝐥𝐞 𝐓𝐕<\/tg-button><tg-button type="callback_data" style="primary" data="rs:featured:b:0">𝐇𝐁𝐎 𝐌𝐚𝐱<\/tg-button><\/tg-button-row>/);
});
