'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {SYMBOLS,productText,productStyle}=require('../lib/telegram-text-symbols');
test('approved product symbols and delivery symbol use text glyphs',()=>{
 for(const [name,label] of [['Spotify','ᯤ Spotify'],['Gemini AI','✦ Gemini AI'],['YouTube','[▷] YouTube'],['VPN','⚿ VPN']])assert.equal(productText(name),label);
 assert.equal(SYMBOLS.delivery,'⛟');
 assert.ok(Object.values(SYMBOLS).every(s=>!s.includes('\uFE0F')));
 assert.equal(productText('YouTube','[▷] YouTube'),'[▷] YouTube');
 assert.equal(productText('Unknown Product'),'Unknown Product');
});

test('requested product colors, symbols and display-only font choices',()=>{
 for(const [name,label,style] of [['Spotify','ᯤ Spotify','success'],['Gemini AI','✦ Gemini AI','link'],['YouTube','[▷] YouTube','danger'],['VPN','⚿ VPN','success'],['Netflix','🍿 𝐍etflix','danger'],['Prime Video','🎬 Prime Video','primary'],['Disney+','ྀིDisney+','primary'],['Crunchyroll','֎ Crunchyroll',''],['Canva Pro','Ⓒ Canva Pro','primary'],['Duolingo','◈ Duolingo','success']]){
 assert.equal(productText(name),label);assert.equal(productStyle(name),style);
 }
});
