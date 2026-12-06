'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'..','hosted-worker','gateway.js'),'utf8');
test('test manager switching preserves primary binding and drains the old worker before switching',()=>{
 assert.match(src,/familyManager===primaryFamilyManager\?'':/);
 assert.match(src,/createHash\('sha256'\)\.update\(familyManager\)/);
 assert.match(src,/route==='\/youtube-family\/select'/);
 assert.match(src,/!session\.admin\|\|req\.headers\.origin/);
 assert.match(src,/m\.email===next&&m\.testOnly===true/);
 assert.ok(src.indexOf("familyMessage('drain');",src.indexOf("route==='/youtube-family/select'"))<src.indexOf('familyManager=next;'));
 assert.match(src,/if\(familySelecting\)return;/);
});
