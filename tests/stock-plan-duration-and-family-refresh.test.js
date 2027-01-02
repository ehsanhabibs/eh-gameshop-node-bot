'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const domain=require('../lib/domain');
const fs=require('node:fs'),path=require('node:path');
test('Spotify and Gemini stock need matching package duration but not remaining validity covering the full package',()=>{
 const today='2026-12-11';
 const s={product:'Spotify',originalExpiry:'2027-03-11',durationDays:90};
 assert.equal(domain.stockPlanMatches(s,{product:'Spotify',durationDays:90},today),true);
 assert.equal(domain.stockPlanMatches(s,{product:'Spotify',durationDays:30},today),false);
 assert.equal(domain.stockPlanMatches({...s,originalExpiry:'2027-01-11'},{product:'Spotify',durationDays:90},today),true);
 assert.equal(domain.stockPlanMatches({product:'Gemini AI Pro',originalExpiry:'2027-01-11'},{product:'Gemini AI Pro',durationDays:90},today),true);
});
test('family group refresh uses edit-only mode and skips unchanged worker state',()=>{
 const s=fs.readFileSync(path.join(__dirname,'../lib/youtube-family-invites.js'),'utf8');
 const watcher=s.slice(s.indexOf('function watchGroupView'),s.indexOf('function watchGroupView')+3000);
 assert.ok(watcher.includes('if(current!==previous||!active)'));
 assert.ok(watcher.includes('showGroup(ctx,email,filter,true)'));
 assert.ok(watcher.includes('showGroups(ctx,true)'));
 assert.ok(s.includes('return panelReply(ctx,fallback,rows,editOnly)'));
 assert.ok(s.includes("if(editOnly)throw Error('Panel edit unavailable')"));
});
