'use strict';
// Native Telegram Rich Message store layout. Default style is a neutral
// client-rendered button, not a custom color or fixed-width CSS element.
const {productSymbol,SYMBOLS}=require('./telegram-text-symbols');
const PRODUCTS=Object.freeze([
 ['Spotify','rs:spotify'],['YouTube','rs:cat:2'],
 ['Prime Video','rs:cat:0'],['Crunchyroll','rs:cat:1'],
 ['Netflix','rs:cat:4'],['Disney+','rs:brand:disney:0'],
 ['VPN','rs:cat:3'],['Gemini AI','rs:brand:gemini:0'],
 ['Canva Pro','rs:brand:canva:0'],['Duolingo','rs:brand:duolingo:0']
]);
// Approximate proportional glyph widths with restrained, symmetric invisible
// padding. Thin spaces fine-tune, figure spaces add stable nonbreaking width.
// Tuned against the Android store screenshot: reduce VPN, widen Netflix,
// Crunchyroll and Gemini; compensate for the swapped YouTube/Prime glyphs.
// Keep word joiners around padding so it is less likely to be trimmed.
const PADDING=Object.freeze({
 'Spotify':[2,1],'YouTube':[1,2],'Prime Video':[0,2],'Crunchyroll':[0,2],
 'Netflix':[2,2],'Disney+':[2,1],'VPN':[3,2],'Gemini AI':[1,1],
 'Canva Pro':[1,0],'Duolingo':[1,1]
});
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function storeLabel(name){return name==='Prime Video'?SYMBOLS.primeWordmark:productSymbol(name)+' '+name;}
function paddedLabel(name){
 const [fig,thin]=PADDING[name]||[0,0],pad='\u2007'.repeat(fig)+'\u2009'.repeat(thin);
 return '\u2060'+pad+storeLabel(name)+pad+'\u2060';
}
function productGrid(entries=PRODUCTS){
 const rows=Array.from({length:Math.ceil(entries.length/2)},(_,i)=>'<tr>'+entries.slice(i*2,i*2+2).map(([name,callback])=>'<td align="center" valign="middle"><tg-button type="callback_data" data="'+esc(callback)+'">'+esc(paddedLabel(name))+'</tg-button></td>').join('')+'</tr>').join('');
 return '<table compact>'+rows+'</table>';
}
// RichBlockFooter has no alignment field; use a separate borderless centered cell.
const STORE_TITLE=SYMBOLS.ornamentLeft+' 𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ '+SYMBOLS.ornamentRight;
const STORE_SUBTITLE=SYMBOLS.selection+' ꜱᴇʟᴇᴄᴛ ᴀ ᴘʀᴏᴅᴜᴄᴛ '+SYMBOLS.down;
const STORE_HEADER='<table compact><tr><td align="center"><b>'+STORE_TITLE+'</b></td></tr></table>';
const STORE_PROMPT='<table compact><tr><td align="center">'+STORE_SUBTITLE+'</td></tr></table>';
const STORE_FOOTER='<table compact><tr><td align="center">ᴘᴏᴡᴇʀᴇᴅ ʙʏ <b>EH360BOT</b></td></tr></table>';
function storeHtml(){
 return STORE_HEADER+STORE_PROMPT+productGrid()+'<tg-button-row><tg-button type="callback_data" data="rs:extra:0">📦 OTHER PRODUCTS</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" data="rq:open">➕ REQUEST A PRODUCT</tg-button></tg-button-row><p><tg-button type="callback_data" style="link" data="rs:menu">‹ ʙᴀᴄᴋ ᴛᴏ ᴍᴇɴᴜ</tg-button></p>'+STORE_FOOTER;
}
// Private design experiment: keep the live customer/reseller store untouched.
// Native RichMessageButton supports exactly one style; colored links are not
// available. Compare a borderless link grid with supported colored pills.
const PREVIEW_COLORS=Object.freeze({'Spotify':'success','YouTube':'danger','Prime Video':'primary','Netflix':'danger','Disney+':'primary','Duolingo':'success'});
const PREVIEW_ACTIONS=Object.freeze([...PRODUCTS.map(([name])=>name),'OTHER PRODUCTS','REQUEST A PRODUCT','BACK TO MENU']);
function previewLabel(name){
 const [fig,thin]=name==='Prime Video'?[1,2]:PADDING[name]||[0,0];
 const pad='\u2007'.repeat(fig)+'\u2009'.repeat(thin);
 return '\u2060'+pad+storeLabel(name)+pad+'\u2060';
}
// Header gallery is experimental; no selected variant replaces STORE_HEADER.
const HEADER_VARIANTS=Object.freeze([
 ['Underlined','<u><b>𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ</b></u>'],
 ['Underline Accent','<b>⌕ <u>𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ</u> ▾</b>'],
 ['Thin Underline','<b>𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ</b><br/>────────────'],
 ['Broken Underline','<b>𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ</b><br/>──── ◇ ────'],
 ['Bracket Underline','<b>⌜ <u>𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ</u> ⌟</b>'],
 ['Double Underline','<b>𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ</b><br/>════════════'],
 ['Short Accent Line','<b>𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ</b><br/>━━━━'],
 ['Editorial Underline','<u>ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ</u><br/><b>𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ</b>']
].map(Object.freeze));
const headerCell=html=>'<table compact><tr><td align="center">'+html+'</td></tr></table>';
function previewHeaderHtml(index){
 const variant=HEADER_VARIANTS[index-1];
 return variant?headerCell(variant[1]):'';
}
function headerGalleryHtml(){
 return '<h2>⌕ HEADER GALLERY</h2>'+HEADER_VARIANTS.map(([name,html],i)=>'<p>'+String(i+1).padStart(2,'0')+' · '+esc(name)+'</p>'+headerCell(html)+'<p><tg-button type="callback_data" style="link" data="storetest:header:'+(i+1)+'">VIEW IN STORE ›</tg-button></p>').join('')+'<p>Design preview only · No live store change</p>';
}
function previewStoreHtml(mode='links',header=0){
 const colors=mode==='colors';
 const button=(index,label,style='link')=>'<tg-button type="callback_data" style="'+style+'" data="storetest:tap:'+index+'">'+esc(label)+'</tg-button>';
 const grid='<table compact>'+Array.from({length:5},(_,r)=>'<tr>'+PRODUCTS.slice(r*2,r*2+2).map(([name],c)=>'<td align="center" valign="middle">'+button(r*2+c,previewLabel(name),colors?(PREVIEW_COLORS[name]||'link'):'link')+'</td>').join('')+'</tr>').join('')+'</table>';
 const centered=(i,label)=>'<table compact><tr><td align="center">'+button(i,label)+'</td></tr></table>';
 const footer='<table compact><tr><td align="center">⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ <b>EH360BOT</b> ⌕</td></tr></table>';
 return previewHeaderHtml(header)+STORE_PROMPT+grid+centered(10,'📦 OTHER PRODUCTS')+centered(11,'＋ REQUEST A PRODUCT')+'<p>'+button(12,'‹ ʙᴀᴄᴋ ᴛᴏ ᴍᴇɴᴜ')+'</p>'+footer;
}
// Keep the original live preset and earlier gallery exactly as they were.
// New variants are admin-only test renders, never live order callbacks.
const REFINED_STYLES=Object.freeze({...PREVIEW_COLORS,'VPN':'success','Canva Pro':'','Crunchyroll':'link','Gemini AI':'link'});
const REFINED_PADDING=Object.freeze({...PADDING,'Spotify':[2,3],'YouTube':[1,4],'Prime Video':[0,2]});
const REFINED_TITLE='𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ';
const REFINED_HEADER=headerCell('<u>ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ</u><br/><b>'+REFINED_TITLE+'</b><br/>──── ◇ ────<br/>'+STORE_SUBTITLE);
function refinedButton(index,label,style=''){
 return '<tg-button type="callback_data"'+(style?' style="'+style+'"':'')+' data="storetest:tap:'+index+'">'+esc(label)+'</tg-button>';
}
function refinedLabel(name){
 const [fig,thin]=REFINED_PADDING[name]||[0,0],pad='\u2007'.repeat(fig)+'\u2009'.repeat(thin);
 return '\u2060'+pad+storeLabel(name)+pad+'\u2060';
}
function refinedStoreHtml(mode='open'){
 const actions=PRODUCTS.map(([name],i)=>refinedButton(i,refinedLabel(name),REFINED_STYLES[name]||''));
 const cell=(html)=>'<td align="center" valign="middle">'+html+'</td>';
 // A single row with two multiline cells gives the outer border and middle
 // divider, without horizontal row dividers. The open layout uses paired rows.
 const grid=mode==='box'
  ?'<table bordered compact><tr>'+[0,1].map(c=>cell(actions.filter((_,i)=>i%2===c).join('<br/>'))).join('')+'</tr></table>'
  :'<table compact>'+Array.from({length:5},(_,i)=>'<tr>'+cell(actions[2*i])+cell(actions[2*i+1])+'</tr>').join('')+'</table>';
 return REFINED_HEADER+grid+'<tg-button-row>'+refinedButton(10,'📦 ᴏᴛʜᴇʀ ᴘʀᴏᴅᴜᴄᴛꜱ')+'</tg-button-row><tg-button-row>'+refinedButton(11,'＋ ʀᴇǫᴜᴇꜱᴛ ᴀ ᴘʀᴏᴅᴜᴄᴛ')+'</tg-button-row><p>'+refinedButton(12,'‹ ʙᴀᴄᴋ ᴛᴏ ᴍᴇɴᴜ','link')+'</p>'+headerCell('⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ '+refinedButton(13,'EH360BOT','link'));
}
function stableStorePreviewHtml(){
 const callbacks=[...PRODUCTS.map(([,callback])=>callback),'rs:extra:0','rq:open','rs:menu'];
 return storeHtml().replace(/data="([^"]+)"/g,(all,callback)=>{
  const i=callbacks.indexOf(callback);
  if(i<0)throw Error('Unexpected stable store action');
  return 'data="storetest:tap:'+i+'"';
 });
}
function homeKeyboardRows(){
 return [[{text:'🛒 ORDER NOW',style:'success'},{text:'📦 MY ORDERS',style:'primary'}],[{text:'📊 PURCHASE REPORT'},{text:'💳 ACCOUNT STATEMENT'}],[{text:'🆘 SUPPORT'}]];
}
module.exports={PRODUCTS,storeHtml,homeKeyboardRows,productGrid,storeLabel,paddedLabel,STORE_FOOTER,STORE_TITLE,STORE_SUBTITLE,STORE_HEADER,STORE_PROMPT,PREVIEW_ACTIONS,previewStoreHtml,HEADER_VARIANTS,headerGalleryHtml,refinedStoreHtml,stableStorePreviewHtml};
