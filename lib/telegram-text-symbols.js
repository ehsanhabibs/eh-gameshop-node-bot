'use strict';
// Display-only Unicode text icons. Never use decorated labels as product IDs.
const SYMBOLS=Object.freeze({youtube:'[▷]',spotify:'ᯤ',gemini:'✦',vpn:'⚿',prime:'▸',crunchyroll:'◔',netflix:'▥',disney:'✧',delivery:'⛟',stock:'▦',search:'⌕',copy:'▢',mail:'✉︎'});
function productSymbol(name){
 const key=String(name??'').toLowerCase().replace(/[^a-z0-9]/g,'');
 if(key.includes('youtube'))return SYMBOLS.youtube;
 if(key.includes('spotify'))return SYMBOLS.spotify;
 if(key.includes('gemini'))return SYMBOLS.gemini;
 if(key.includes('vpn'))return SYMBOLS.vpn;
 if(key==='prime'||key.includes('amazonprime')||key.includes('primevideo')||key==='amazon')return SYMBOLS.prime;
 if(key.includes('crunchyroll'))return SYMBOLS.crunchyroll;
 if(key.includes('netflix'))return SYMBOLS.netflix;
 if(key.includes('disney'))return SYMBOLS.disney;
 return '';
}
function productText(name,label=name){
 const text=String(label??'');
 const symbol=productSymbol(name);
 return symbol&&text&&!text.startsWith(symbol+' ')?symbol+' '+text:text;
}
module.exports={SYMBOLS,productSymbol,productText};
