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
// Keep the previously tested Prime pill exactly as rendered in the Android screenshot.
const REFINED_STYLES=Object.freeze({...PREVIEW_COLORS,'VPN':'success','Canva Pro':'','Crunchyroll':'link','Gemini AI':'link'});
// Screenshot-driven adjustments relative to the reference Prime pill.
// Figure spaces give coarse width, thin spaces give finer corrections.
const REFINED_PADDING=Object.freeze({
 'Spotify':[1,2],'YouTube':[0,3],'Prime Video':[0,2],'Crunchyroll':[0,2],
 'Netflix':[2,1],'Disney+':[1,2],'VPN':[2,3],'Gemini AI':[1,1],
 'Canva Pro':[0,2],'Duolingo':[1,0]
});
const REFINED_TITLE='𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ';
// A real heading allows a stronger native font size, unlike inline table text.
// Use a compact centered caption and title in the table version, and a native
// heading in the row-only version to compare what Telegram actually renders.
const REFINED_HEADER=headerCell('<u>ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ</u><br/><b>'+REFINED_TITLE+'</b><br/>──── ◇ ────<br/><br/>'+STORE_SUBTITLE);
const ROW_HEADER='<p><u>ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ</u></p><h2><b>'+REFINED_TITLE+'</b></h2><p>──── ◇ ────<br/>'+STORE_SUBTITLE+'</p>';
function refinedButton(index,label,style=''){
 return '<tg-button type="callback_data"'+(style?' style="'+style+'"':'')+' data="storetest:tap:'+index+'">'+esc(label)+'</tg-button>';
}
function refinedLabel(name){
 const [fig,thin]=REFINED_PADDING[name]||[0,0],pad='\u2007'.repeat(fig)+'\u2009'.repeat(thin);
 return '\u2060'+pad+storeLabel(name)+pad+'\u2060';
}
function refinedStoreHtml(mode='open'){
 const actions=PRODUCTS.map(([name],i)=>refinedButton(i,refinedLabel(name),REFINED_STYLES[name]||''));
 const cell=html=>'<td align="center" valign="middle">'+html+'</td>';
 const pairs=Array.from({length:5},(_,i)=>actions.slice(i*2,i*2+2));
 // Each pair occupies its own native row; mixed link/pill heights can never
 // accumulate into different row baselines as in the former column stacks.
 const grid=mode==='box'
  ?'<table bordered>'+pairs.map(pair=>'<tr>'+pair.map(cell).join('')+'</tr>').join('')+'</table>'
  :['rows','heading'].includes(mode)
   ?pairs.map(pair=>'<tg-button-row align="center">'+pair.join('')+'</tg-button-row>').join('')
   :'<table compact>'+pairs.map(pair=>'<tr>'+pair.map(cell).join('')+'</tr>').join('')+'</table>';
 return (mode==='heading'?ROW_HEADER:REFINED_HEADER)+grid+'<tg-button-row>'+refinedButton(10,'📦 ᴏᴛʜᴇʀ ᴘʀᴏᴅᴜᴄᴛꜱ')+'</tg-button-row><tg-button-row>'+refinedButton(11,'＋ ʀᴇǫᴜᴇꜱᴛ ᴀ ᴘʀᴏᴅᴜᴄᴛ')+'</tg-button-row><p>'+refinedButton(12,'‹ ʙᴀᴄᴋ ᴛᴏ ᴍᴇɴᴜ','link')+'</p>'+headerCell('⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ '+refinedButton(13,'EH360BOT','link'));
}
// Mathematical Bold Serif changes display text only. Existing product IDs,
// reference padding, and all previously available previews remain unchanged.
function serifText(value){
 return String(value).replace(/[A-Za-z]/g,c=>String.fromCodePoint(c<='Z'?0x1D400+c.charCodeAt(0)-65:0x1D41A+c.charCodeAt(0)-97));
}
function serifStoreLabel(name,capital='upper'){
 const word=name==='Prime Video'?SYMBOLS.primeWordmark:name;
 return (name==='Prime Video'?'':productSymbol(name)+' ')+serifText(capital==='upper'?word.toUpperCase():word);
}
// Optical padding estimated from the supplied Android compact screenshots.
// Units are thin spaces on each side, not CSS pixels. Never alter the Prime
// reference label. Long names may exceed its natural width.
const SERIF_COMPACT_PADDING=Object.freeze({
 title:Object.freeze({'Spotify':[2,4],'YouTube':[1,1],'Prime Video':[0,0],'Crunchyroll':[0,0],'Netflix':[4,4],'Disney+':[2,2],'VPN':[6,6],'Gemini AI':[1,1],'Canva Pro':[0,1],'Duolingo':[1,1]}),
 upper:Object.freeze({'Spotify':[3,5],'YouTube':[2,2],'Prime Video':[0,0],'Crunchyroll':[0,0],'Netflix':[4,4],'Disney+':[4,4],'VPN':[9,9],'Gemini AI':[2,2],'Canva Pro':[1,1],'Duolingo':[0,0]})
});
const SERIF_LARGE_PADDING=Object.freeze({
 title:Object.freeze({'Spotify':[0,1],'YouTube':[0,1],'Prime Video':[0,0],'Crunchyroll':[0,0],'Netflix':[0,1],'Disney+':[0,0],'VPN':[0,1],'Gemini AI':[1,0],'Canva Pro':[0,1],'Duolingo':[0,0]}),
 upper:Object.freeze({'Spotify':[0,1],'YouTube':[0,1],'Prime Video':[0,0],'Crunchyroll':[0,0],'Netflix':[0,1],'Disney+':[0,0],'VPN':[0,1],'Gemini AI':[1,0],'Canva Pro':[0,1],'Duolingo':[0,0]})
});
function alignedSerifLabel(name,capital='upper',size='large'){
 const label=serifStoreLabel(name,capital);
 const [left,right]=(size==='compact'?SERIF_COMPACT_PADDING:SERIF_LARGE_PADDING)[capital==='upper'?'upper':'title'][name]||[0,0];
 return left||right?'\u2060'+'\u2009'.repeat(left)+label+'\u2009'.repeat(right)+'\u2060':label;
}
const SERIF_HEADER=headerCell('<u>ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ</u><br/><b>'+REFINED_TITLE+'</b><br/>──── ◇ ────<br/>'+STORE_SUBTITLE);
function serifStorePreviewHtml(capital='upper',size='large',{legacy=false}={}){
 const compact=size==='compact';
 const actions=PRODUCTS.map(([name],i)=>{
  const label=legacy?serifStoreLabel(name,capital):alignedSerifLabel(name,capital,size);
  // Neutral brands remain neutral pills, rather than uncolored text links.
  const style=REFINED_STYLES[name]==='link'?'':REFINED_STYLES[name]||'';
  return refinedButton(i,label,style);
 });
 const pairs=Array.from({length:5},(_,i)=>actions.slice(i*2,i*2+2));
 const grid=compact
  ?'<table compact>'+pairs.map(pair=>'<tr>'+pair.map(button=>'<td align="center" valign="middle">'+button+'</td>').join('')+'</tr>').join('')+'</table>'
  :pairs.map(pair=>'<tg-button-row>'+pair.join('')+'</tg-button-row>').join('');
 return (legacy?REFINED_HEADER:SERIF_HEADER)+grid+'<tg-button-row>'+refinedButton(10,'📦 ᴏᴛʜᴇʀ ᴘʀᴏᴅᴜᴄᴛꜱ')+'</tg-button-row><tg-button-row>'+refinedButton(11,'＋ ʀᴇǫᴜᴇꜱᴛ ᴀ ᴘʀᴏᴅᴜᴄᴛ')+'</tg-button-row><p>'+refinedButton(12,'‹ ʙᴀᴄᴋ ᴛᴏ ᴍᴇɴᴜ','link')+'</p>'+headerCell('⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ '+refinedButton(13,'EH360BOT','link'));
}
// Second optical pass, calibrated against Android screenshots 01 and 04.
// Compact reference Prime pill ~=167 px; observed short pills ~=160-164 px.
// Each thin space contributed about 5 screenshot pixels; hair spaces provide
// smaller adjustments. No CSS sizing is assumed. Preserve exact Prime label.
const POLISHED_TITLE_PADDING=Object.freeze({
 large:Object.freeze({'Spotify':[0,3],'YouTube':[0,2],'Prime Video':[0,0],'Crunchyroll':[0,0],'Netflix':[0,2],'Disney+':[0,0],'VPN':[0,2],'Gemini AI':[0,2],'Canva Pro':[0,2],'Duolingo':[0,0]}),
 compact:Object.freeze({'Spotify':[4,9],'YouTube':[2,2],'Prime Video':[0,0],'Crunchyroll':[0,0],'Netflix':[9,9],'Disney+':[5,5],'VPN':[13,13],'Gemini AI':[1,1],'Canva Pro':[0,0],'Duolingo':[2,2]})
});
// Padding is in half-thin-space units. Use actual thin spaces for pairs of
// units and a hair space for the fine remainder; keep the text intact.
function opticalSpace(units){return '\u2009'.repeat(Math.floor(units/2))+'\u200a'.repeat(units%2);}
function polishedSerifLabel(name,size='large'){
 const raw=serifStoreLabel(name,'title');
 if(name==='Prime Video')return raw;
 const label=name==='Crunchyroll'?raw.replace(' ','\u200a'):size==='compact'&&name==='Canva Pro'?raw.replace(' ','\u2009'):raw;
 const [left,right]=POLISHED_TITLE_PADDING[size==='compact'?'compact':'large'][name]||[0,0];
 return left||right?'\u2060'+opticalSpace(left)+label+opticalSpace(right)+'\u2060':label;
}
function polishedSerifStorePreviewHtml(size='large'){
 const compact=size==='compact';
 const buttons=PRODUCTS.map(([name],i)=>refinedButton(i,polishedSerifLabel(name,size),REFINED_STYLES[name]==='link'?'':REFINED_STYLES[name]||''));
 const pairs=Array.from({length:5},(_,i)=>buttons.slice(i*2,i*2+2));
 // A spanning header cell keeps the compact prompt and grid in one block,
 // avoiding the large inter-table gap seen in screenshot 04.
 const header='<u>ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ</u><br/><b>'+REFINED_TITLE+'</b><br/>──── ◇ ────<br/>'+STORE_SUBTITLE;
 const grid=compact
  ?'<table compact><tr><td colspan="2" align="center" valign="middle">'+header+'</td></tr>'+pairs.map(pair=>'<tr>'+pair.map(button=>'<td align="center" valign="middle">'+button+'</td>').join('')+'</tr>').join('')+'</table>'
  :SERIF_HEADER+pairs.map(pair=>'<tg-button-row>'+pair.join('')+'</tg-button-row>').join('');
 return grid+'<tg-button-row>'+refinedButton(10,'📦 ᴏᴛʜᴇʀ ᴘʀᴏᴅᴜᴄᴛꜱ')+'</tg-button-row><tg-button-row>'+refinedButton(11,'＋ ʀᴇǫᴜᴇꜱᴛ ᴀ ᴘʀᴏᴅᴜᴄᴛ')+'</tg-button-row><p>'+refinedButton(12,'‹ ʙᴀᴄᴋ ᴛᴏ ᴍᴇɴᴜ','link')+'</p>'+headerCell('⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ '+refinedButton(13,'EH360BOT','link'));
}
// Final micro-polish is a separate preset; the screenshot-approved v3 remains
// available byte-for-byte. Never change Prime or existing product colors.
const FINAL_STORE_PROMPTS=Object.freeze({choose:'▾ ᴄʜᴏᴏꜱᴇ ᴀ ꜱᴇʀᴠɪᴄᴇ',original:STORE_SUBTITLE,none:''});
function finalSerifLabel(name,size='large'){
 const label=polishedSerifLabel(name,size);
 // The longest compact name is already unpadded. Only its icon gap can be
 // safely reduced further without altering the name, font, or Prime anchor.
 if(name==='Crunchyroll')return label.replace('\u200a','');
 return label;
}
function finalSerifStorePreviewHtml(size='large',{prompt='choose',botUsername=''}={}){
 const compact=size==='compact';
 const subtitle=Object.hasOwn(FINAL_STORE_PROMPTS,prompt)?FINAL_STORE_PROMPTS[prompt]:FINAL_STORE_PROMPTS.choose;
 const header='<a name="storetop"></a><u>ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ</u><br/><b>'+REFINED_TITLE+'</b><br/>──── ◇ ────'+(subtitle?'<br/>'+subtitle:'');
 const actions=PRODUCTS.map(([name],i)=>refinedButton(i,finalSerifLabel(name,size),REFINED_STYLES[name]==='link'?'':REFINED_STYLES[name]||''));
 const pairs=Array.from({length:5},(_,i)=>actions.slice(i*2,i*2+2));
 const grid=compact
  ?'<table compact><tr><td colspan="2" align="center" valign="middle">'+header+'</td></tr>'+pairs.map(pair=>'<tr>'+pair.map(button=>'<td align="center" valign="middle">'+button+'</td>').join('')+'</tr>').join('')+'</table>'
  :headerCell(header)+pairs.map(pair=>'<tg-button-row>'+pair.join('')+'</tg-button-row>').join('');
 // Inline text link uses the same table text metrics as the surrounding
 // small-cap caption, instead of a larger native link-button label.
 const href=/^[A-Za-z0-9_]{5,32}$/.test(botUsername)?'https://t.me/'+botUsername:'#storetop';
 const footer='<table compact><tr><td align="left">'+refinedButton(12,'‹ ʙᴀᴄᴋ ᴛᴏ ᴍᴇɴᴜ','link')+'</td></tr><tr><td align="center">⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ <a href="'+esc(href)+'">ᴇʜ360ʙᴏᴛ</a></td></tr></table>';
 return grid+'<tg-button-row>'+refinedButton(10,'📦 ᴏᴛʜᴇʀ ᴘʀᴏᴅᴜᴄᴛꜱ')+'</tg-button-row><tg-button-row>'+refinedButton(11,'＋ ʀᴇǫᴜᴇꜱᴛ ᴀ ᴘʀᴏᴅᴜᴄᴛ')+'</tg-button-row>'+footer;
}
// Selected compact preset keeps the exact v4 product grid. Only the large
// preset gets two small optical corrections. Retain v4 for comparison.
// Keep the previous final preset intact in Git history. The larger asymmetric
// padding is a measured optical adjustment, not a CSS alignment guarantee.
// A smaller circular glyph is optional: native buttons cannot scale an icon
// independently. Preserve the original swirl by default.
function selectedSerifLabel(name,size='compact',{smallIcon=false}={}){
 const label=finalSerifLabel(name,size);
 // Adjust the actual icon-to-word gap instead of outer padding, which
 // did not produce the intended optical movement on Android.
 if(size==='large'&&name==='Spotify')return serifStoreLabel(name,'title').replace(' ','\u200a');
 if(size==='large'&&name==='Crunchyroll')return serifStoreLabel(name,'title');
 if(size==='compact'&&name==='Crunchyroll'&&smallIcon)return label.replace(SYMBOLS.crunchyroll,'◌');
 return label;
}
function selectedSerifStorePreviewHtml(size='compact',{prompt=size==='compact'?'none':'choose',botUsername='',smallIcon=false,canvaLink=false}={}){
 let html=finalSerifStorePreviewHtml(size,{prompt,botUsername});
 // Reuse the tested layout rather than reimplementing the grid. Replace
 // only the two labels and the navigation/footer block.
 for(const name of ['Spotify','Crunchyroll']){
  const before=esc(finalSerifLabel(name,size)),after=esc(selectedSerifLabel(name,size,{smallIcon}));
  if(before!==after)html=html.replace('>'+before+'</tg-button>','>'+after+'</tg-button>');
 }
 // Link styling is a separate large-preview experiment. It may remove
 // the native neutral pill background; keep the regular preset intact.
 if(size==='large'&&canvaLink){
  const label=finalSerifLabel('Canva Pro',size);
  html=html.replace(refinedButton(8,label),refinedButton(8,label,'link'));
 }
 const oldNav='<table compact><tr><td align="left">'+refinedButton(12,'‹ ʙᴀᴄᴋ ᴛᴏ ᴍᴇɴᴜ','link')+'</td></tr><tr><td align="center">';
 const at=html.lastIndexOf(oldNav);
 if(at<0)throw Error('Missing navigation block');
 const oldEnd='</td></tr></table>';
 const caption=html.slice(at+oldNav.length,-oldEnd.length);
 // Use the previous on-device-tested paragraph navigation. A separate
 // compact footer cell provides separation and keeps the inline blue link.
 return html.slice(0,at)+'<p>'+refinedButton(12,'‹ ʙᴀᴄᴋ ᴛᴏ ᴍᴇɴᴜ','link')+'</p>'+headerCell('<b>'+caption+'</b>');
}
function stableStorePreviewHtml(){
 const callbacks=[...PRODUCTS.map(([,callback])=>callback),'rs:extra:0','rq:open','rs:menu'];
 return storeHtml().replace(/data="([^"]+)"/g,(all,callback)=>{
  const i=callbacks.indexOf(callback);
  if(i<0)throw Error('Unexpected stable store action');
  return 'data="storetest:tap:'+i+'"';
 });
}

// Saved designs: neutral preserves the previous production HTML byte-for-byte.
// The selected preview is the source of truth for the live colored layouts.
const STORE_PRESETS=Object.freeze(['compact','large','neutral']);
function activeStorePreset(data){return STORE_PRESETS.includes(data?.productStorePreset)?data.productStorePreset:'compact';}
// New products use the same title-case serif treatment as the approved grid.
function featuredDisplayName(name){
 return String(name).trim().replace(/\s+/g,' ').split(' ').map(word=>{
  if(/^(TV|HBO|AI|VPN|IPTV|HD|4K)$/i.test(word))return word.toUpperCase();
  if(word===word.toUpperCase()||word===word.toLowerCase())return word.charAt(0).toUpperCase()+word.slice(1).toLowerCase();
  return word;
 }).join(' ');
}
// Optical width estimate in em units; Telegram does not expose a fixed pill width.
// Fit short labels toward the Prime reference without modifying product IDs.
function featuredSerifLabel(name,size){
 const display=featuredDisplayName(name),label=serifStoreLabel(display,'title').trim();
 if(size!=='compact')return label;
 const width=text=>[...text].reduce((n,c)=>n+(/[MW]/.test(c) ? .95:/[ilIjtfr]/.test(c) ? .35:/[A-Z]/.test(c) ? .72:/[mw]/.test(c) ? .8:/\s/.test(c) ? .28:.55),0);
 const target=width('Prime Video')+.35,actual=width(display)+(productSymbol(display) ? .7:0);
 const units=Math.max(0,Math.min(26,Math.round((target-actual)/.2)));
 const left=opticalSpace(Math.floor(units/2)),right=opticalSpace(Math.ceil(units/2));
 return units?'\u2060'+left+label+right+'\u2060':label;
}
function liveStoreHtml(preset='compact',{botUsername='',customer=false,customerEntries=[],customerExtraHtml='',customerIntroHtml='',featuredEntries=[]}={}){
 if(!STORE_PRESETS.includes(preset))throw Error('Unknown store design');
 if(customer&&(customerEntries.length!==PRODUCTS.length||customerEntries.some(([name,callback],i)=>name!==PRODUCTS[i][0]||!/^cc:product:[a-z]+$/.test(callback))))throw Error('Invalid customer product mapping');
 if(preset==='neutral'){if(customer)return STORE_HEADER+customerIntroHtml+STORE_PROMPT+productGrid(customerEntries)+customerExtraHtml+STORE_FOOTER;const base=storeHtml();return featuredEntries.length?base.replace('<tg-button-row><tg-button type="callback_data" data="rs:extra:0">',productGrid(featuredEntries)+'<tg-button-row><tg-button type="callback_data" data="rs:extra:0">'):base;}
 const preview=selectedSerifStorePreviewHtml(preset,{botUsername});
 const callbacks=customer?customerEntries.map(([,callback])=>callback):[...PRODUCTS.map(([,callback])=>callback),'rs:extra:0','rq:open','rs:menu'];
 let html=preview;
 if(!customer&&featuredEntries.length){
  const marker='<tg-button-row><tg-button type="callback_data" data="storetest:tap:10">',at=html.indexOf(marker);
  if(at<0)throw Error('Missing other products anchor');
  const button=([name,ref])=>'<tg-button type="callback_data" style="primary" data="'+esc(ref)+'">'+esc(featuredSerifLabel(name,preset))+'</tg-button>';
  const pairs=Array.from({length:Math.ceil(featuredEntries.length/2)},(_,i)=>featuredEntries.slice(i*2,i*2+2).map(button));
  const extra=preset==='compact'?pairs.map(row=>'<tr>'+row.map(x=>'<td align="center" valign="middle">'+x+'</td>').join('')+(row.length===1?'<td></td>':'')+'</tr>').join(''):pairs.map(row=>'<tg-button-row>'+row.join('')+'</tg-button-row>').join('');
  if(preset==='compact'){
   const close=at-'</table>'.length;
   if(html.slice(close,at)!=='</table>')throw Error('Missing compact store grid end');
   html=html.slice(0,close)+extra+html.slice(close);
  }else html=html.slice(0,at)+extra+html.slice(at);
 }
 if(customer){
  // Existing customer flow has no reseller-only Other Products, Request,
  // or menu callbacks. Preserve the customer resume-payment action.
  html=html.replace(/<tg-button-row><tg-button type="callback_data" data="storetest:tap:(?:10|11)">[^<]*<\/tg-button><\/tg-button-row>/g,'').replace(/<p><tg-button type="callback_data" style="link" data="storetest:tap:12">[^<]*<\/tg-button><\/p>/,'');
  const footerAt=html.lastIndexOf('<table compact><tr><td align="center"><b>⌕ ᴘᴏᴡᴇʀᴇᴅ');
  if(footerAt<0)throw Error('Missing store footer');
  html=html.slice(0,footerAt)+customerIntroHtml+customerExtraHtml+html.slice(footerAt);
 }
 return html.replace(/data="storetest:tap:(\d+)"/g,(_,i)=>{const callback=callbacks[Number(i)];if(!callback)throw Error('Unknown store action');return 'data="'+esc(callback)+'"';});
}

function homeKeyboardRows(){
 return [[{text:'🛒 ORDER NOW',style:'success'},{text:'📦 MY ORDERS',style:'primary'}],[{text:'📊 PURCHASE REPORT'},{text:'💳 ACCOUNT STATEMENT'}],[{text:'🆘 SUPPORT'}]];
}
module.exports={PRODUCTS,storeHtml,homeKeyboardRows,productGrid,storeLabel,paddedLabel,STORE_FOOTER,STORE_TITLE,STORE_SUBTITLE,STORE_HEADER,STORE_PROMPT,PREVIEW_ACTIONS,previewStoreHtml,HEADER_VARIANTS,headerGalleryHtml,refinedStoreHtml,stableStorePreviewHtml,serifStoreLabel,serifStorePreviewHtml,alignedSerifLabel,polishedSerifLabel,polishedSerifStorePreviewHtml,finalSerifLabel,finalSerifStorePreviewHtml,selectedSerifLabel,selectedSerifStorePreviewHtml,STORE_PRESETS,activeStorePreset,liveStoreHtml};
