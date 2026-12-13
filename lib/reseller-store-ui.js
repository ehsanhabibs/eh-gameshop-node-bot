'use strict';
// Native Telegram Rich Message store layout. Default style is a neutral
// client-rendered button, not a custom color or fixed-width CSS element.
const {productSymbol}=require('./telegram-text-symbols');
const PRODUCTS=Object.freeze([
 ['Spotify','rs:spotify',8],['YouTube','rs:cat:2',4],
 ['Prime Video','rs:cat:0',3],['Crunchyroll','rs:cat:1',2],
 ['Netflix','rs:cat:4',7],['Disney+','rs:brand:disney:0',6],
 ['VPN','rs:cat:3',12],['Gemini AI','rs:brand:gemini:0',5],
 ['Canva Pro','rs:brand:canva:0',4],['Duolingo','rs:brand:duolingo:0',4]
]);
function storeLabel(name,spaces){
 const label=productSymbol(name)+' '+name;
 return '\u2060'+'\u00a0'.repeat(Math.floor(spaces/2))+label+'\u00a0'.repeat(Math.ceil(spaces/2))+'\u2060';
}
function storeHtml(){
 const rows=Array.from({length:5},(_,i)=>'<tr>'+PRODUCTS.slice(i*2,i*2+2).map(([name,callback,padding])=>'<td align="center" valign="middle"><tg-button type="callback_data" data="'+callback+'">'+storeLabel(name,padding)+'</tg-button></td>').join('')+'</tr>').join('');
 return '<h2>𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ</h2><p><small>ꜱᴇʟᴇᴄᴛ ᴀ ᴘʀᴏᴅᴜᴄᴛ ᴛᴏ ᴄᴏɴᴛɪɴᴜᴇ</small></p><table compact>'+rows+'</table><tg-button-row><tg-button type="callback_data" style="primary" data="rs:extra:0">📦 OTHER PRODUCTS</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" data="rq:open">➕ REQUEST A PRODUCT</tg-button></tg-button-row><p><tg-button type="callback_data" style="link" data="rs:menu">‹ ʙᴀᴄᴋ ᴛᴏ ᴍᴇɴᴜ</tg-button></p><p align="center"><small>ᴘᴏᴡᴇʀᴇᴅ ʙʏ <b>EH360BOT</b></small></p>';
}
function homeKeyboardRows(){
 return [[{text:'🛒 ORDER NOW',style:'success'},{text:'📦 MY ORDERS',style:'primary'}],[{text:'📊 PURCHASE REPORT'},{text:'💳 ACCOUNT STATEMENT'}],[{text:'🆘 SUPPORT'}]];
}
module.exports={PRODUCTS,storeHtml,homeKeyboardRows};
