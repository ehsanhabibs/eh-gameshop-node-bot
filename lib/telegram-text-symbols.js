'use strict';
// Display-only Unicode text icons. Never use decorated labels as product IDs.
const SYMBOLS=Object.freeze({youtube:'⎚',spotify:'ᯤ',gemini:'✦',vpn:'⚿',prime:'▸',crunchyroll:'֎',netflix:'▥',disney:'✧',canva:'Ⓒ',duolingo:'𓅓',delivery:'⛟',stock:'▦',search:'⌕',profile:'모',pin:'⚲',password:'⚿',disable:'⦸',more:'⫶',menu:'☰',send:'⌲',store:'⊞',selection:'√',down:'▾',ornamentLeft:'˗ˋˏ⛀⛁',ornamentRight:'⛁⛀ˎˊ˗',primeWordmark:'Prime⤸Video',copy:'▢',mail:'✉︎',edit:'✎',recycle:'♻︎',phone:'✆',pending:'○',cancel:'⛌',square:'□',socialX:'𝕏',socialFacebook:'ⓕ',attention:'ᵎᵎ',hourglass:'⧖',note:'ᝰ',separator:'•'});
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
 if(symbol===SYMBOLS.youtube&&text.startsWith('[▷]'))return SYMBOLS.youtube+text.slice(3);
 if(symbol===SYMBOLS.disney)return symbol+' '+text;
 if(symbol===SYMBOLS.netflix)return symbol+' '+text.replace(/^n(?=etflix)/i,'𝐍');
 return symbol+' '+text;
}
// Admin notices use the same parcel icon across products; recipient labels keep brand identity.
function deliveryDisplay(name,audience='customer'){
 const text=String(name??'');
 if(!text)return text;
 if(audience==='admin')return text.startsWith('📦 ')?text:'📦 '+text;
 return audience==='reseller'?productText(text):text;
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
// Native Rich Message buttons have no width property. Balance short labels
// using non-breaking spaces, only in the display grid, not product identities.
const pillSpacing=Object.freeze({'ᯤ Spotify':8,'[▷] YouTube':4,'⎚ YouTube':4,'▸ Prime Video':3,'֎ Crunchyroll':3,'▥ 𝐍etflix':8,'✧ Disney+':6,'⚿ VPN':12,'Ⓒ Canva Pro':4,'𓅓 Duolingo':4});
function padProductPill(text){
 const count=pillSpacing[text]??0;
 return count?'\u2060'+'\u00a0'.repeat(Math.floor(count/2))+text+'\u00a0'.repeat(Math.ceil(count/2))+'\u2060':text;
}
function padProductGrid(html){
 return html.replace(/(<tg-button\b[^>]*>)([^<]+)(<\/tg-button>)/g,(all,open,label,close)=>open+padProductPill(label)+close);
}
const POWERED_BY='<table compact><tr><td align="center"><u>모 ᴘᴏᴡᴇʀᴇᴅ ʙʏ <b>𝗘𝗛𝟯𝟲𝟬𝗕𝗢𝗧</b> ⌕</u></td></tr></table>';
module.exports={SYMBOLS,productSymbol,productText,deliveryDisplay,productStyle,padProductPill,padProductGrid,POWERED_BY};
