'use strict';
// Display-only Unicode text icons. Never use decorated labels as product IDs.
const SYMBOLS=Object.freeze({youtube:'[▷]',spotify:'ᯤ',gemini:'✦',vpn:'⚿',prime:'🎬',crunchyroll:'֎',netflix:'🍿',disney:'ྀི',canva:'✧',duolingo:'◉',delivery:'⛟',stock:'▦',search:'⌕',copy:'▢',mail:'✉︎',edit:'✎',recycle:'♻︎',phone:'✆',pending:'○',cancel:'⛌',square:'□',socialX:'𝕏',socialFacebook:'ⓕ',attention:'ᵎᵎ',hourglass:'⧖',note:'ᝰ',separator:'•'});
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
 if(key.includes('canva'))return SYMBOLS.canva;
 if(key.includes('duolingo'))return SYMBOLS.duolingo;
 return '';
}
function productText(name,label=name){
 const text=String(label??'');
 const symbol=productSymbol(name);
 if(!symbol||!text||text.startsWith(symbol))return text;
 if(symbol===SYMBOLS.disney)return symbol+text;
 if(symbol===SYMBOLS.netflix)return symbol+' '+text.replace(/^n(?=etflix)/i,'𝐍');
 return symbol+' '+text;
}
function productStyle(name,fallback='primary'){
 const symbol=productSymbol(name);
 if([SYMBOLS.spotify,SYMBOLS.vpn,SYMBOLS.duolingo].includes(symbol))return 'success';
 if([SYMBOLS.youtube,SYMBOLS.netflix].includes(symbol))return 'danger';
 if(symbol===SYMBOLS.gemini)return 'link';
 if(symbol===SYMBOLS.crunchyroll)return '';
 if([SYMBOLS.prime,SYMBOLS.disney,SYMBOLS.canva].includes(symbol))return 'primary';
 return fallback;
}
module.exports={SYMBOLS,productSymbol,productText,productStyle};
