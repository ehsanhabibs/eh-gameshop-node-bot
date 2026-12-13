'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {SYMBOLS,productText,deliveryDisplay,productStyle,padProductPill,padProductGrid}=require('../lib/telegram-text-symbols');
test('approved product symbols and delivery symbol use text glyphs',()=>{
 for(const [name,label] of [['Spotify','ᯤ Spotify'],['Gemini AI','✦ Gemini AI'],['YouTube','⎚ YouTube'],['VPN','⚿ VPN']])assert.equal(productText(name),label);
 assert.equal(SYMBOLS.delivery,'⛟');
 assert.ok(Object.values(SYMBOLS).every(s=>!s.includes('\uFE0F')));
 assert.equal(productText('YouTube','[▷] YouTube'),'⎚ YouTube');
 assert.equal(productText('Unknown Product'),'Unknown Product');
});

test('requested product colors, symbols and display-only font choices',()=>{
 for(const [name,label,style] of [['Spotify','ᯤ Spotify','success'],['Gemini AI','✦ Gemini AI','link'],['YouTube','⎚ YouTube','danger'],['VPN','⚿ VPN','success'],['Netflix','▥ 𝐍etflix','danger'],['Prime Video','▸ Prime Video','primary'],['Disney+','✧ Disney+','primary'],['Crunchyroll','֎ Crunchyroll',''],['Canva Pro','Ⓒ Canva Pro','primary'],['Duolingo','𓅓 Duolingo','success']]){
 assert.equal(productText(name),label);assert.equal(productStyle(name),style);
 }
});

test('pill spacing is display-only and keeps callback untouched',()=>{assert.equal(padProductPill('⚿ VPN').replace(/\u2060/g,'').trim(),'⚿ VPN');assert.ok(padProductPill('⚿ VPN').length>'⚿ VPN'.length);assert.match(padProductGrid('<tg-button data="rs:cat:3">⚿ VPN</tg-button>'),/data="rs:cat:3"/);});

test('requested icon collection separates profile, PIN, password, search and admin parcel from brand labels',()=>{
 assert.equal(SYMBOLS.profile,'모');assert.equal(SYMBOLS.pin,'⚲');assert.equal(SYMBOLS.password,'⚿');assert.equal(SYMBOLS.search,'⌕');assert.equal(SYMBOLS.more,'⫶');assert.equal(SYMBOLS.disable,'⦸');
 assert.equal(deliveryDisplay('YouTube Premium','admin'),'📦 YouTube Premium');assert.equal(deliveryDisplay('YouTube Premium','reseller'),'⎚ YouTube Premium');assert.equal(deliveryDisplay('Spotify','customer'),'Spotify');
});
