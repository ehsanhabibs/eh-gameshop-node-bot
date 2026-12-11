'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {SYMBOLS,productText}=require('../lib/telegram-text-symbols');
test('approved product symbols and delivery symbol use text glyphs',()=>{
 for(const [name,label] of [['Spotify','ᯤ Spotify'],['Gemini AI','✦ Gemini AI'],['YouTube','[▷] YouTube'],['VPN','⚿ VPN']])assert.equal(productText(name),label);
 assert.equal(SYMBOLS.delivery,'⛟');
 assert.ok(Object.values(SYMBOLS).every(s=>!s.includes('\uFE0F')));
 assert.equal(productText('YouTube','[▷] YouTube'),'[▷] YouTube');
 assert.equal(productText('Unknown Product'),'Unknown Product');
});
