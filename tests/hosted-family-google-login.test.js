'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {passwordForManager,attemptGoogleSignIn}=require('../hosted-worker/google-login');
test('credential lookup returns only exact configured manager and fails closed',()=>{
 assert.equal(passwordForManager('{"manager@example.test":"fixture"}','manager@example.test'),'fixture');
 assert.equal(passwordForManager('{"manager@example.test":"fixture"}','other@example.test'),'');
 assert.equal(passwordForManager('{broken','manager@example.test'),'');
 assert.equal(passwordForManager('{"manager@example.test":42}','manager@example.test'),'');
 assert.equal(passwordForManager('{}','constructor'),'');
});
test('common password fallback is opt-in, exact override takes priority, malformed configuration fails closed',()=>{
 const raw='{"manager@example.test":"individual","disabled@example.test":""}';
 assert.equal(passwordForManager(raw,'manager@example.test','common'),'individual');
 assert.equal(passwordForManager(raw,'new@example.test','common'),'common');
 assert.equal(passwordForManager('', 'new@example.test','common'),'common');
 assert.equal(passwordForManager(raw,'disabled@example.test','common'),'');
 assert.equal(passwordForManager('{bad','new@example.test','common'),'');
 assert.equal(passwordForManager('[]','new@example.test','common'),'');
 assert.equal(passwordForManager('{}','constructor','common'),'');
 assert.equal(passwordForManager('{}','new@example.test',''),'');
 assert.equal(passwordForManager('{}','new@example.test','x'.repeat(1025)),'');
 assert.equal(passwordForManager('{}','new@example.test','  literal  '),'  literal  ');
});
function mockPage({initial='https://accounts.google.com/v3/signin/identifier',identity='manager@example.test',after='https://accounts.google.com/v3/signin/challenge/pwd'}={}){
 let url=initial;const events=[];
 const page={url:()=>url,locator(selector){
   const email=selector.startsWith('input[type="email"]'),pw=selector.startsWith('input[type="password"]'),identifier=selector.startsWith('#identifierNext'),identityField=selector==='[data-email]';
   return {filter(){return this},count:async()=>1,waitFor:async()=>{},evaluateAll:async()=>identityField?[identity]:[],fill:async v=>events.push(email?'email':'password'),click:async()=>{events.push(identifier?'identifier-next':'password-next');if(identifier)url=after;}};
 }};
 return {page,events};
}
test('official identifier and exact visible identity permit one password submission',async()=>{
 const {page,events}=mockPage();assert.equal(await attemptGoogleSignIn(page,'manager@example.test','fixture'),'SUBMITTED');
 assert.deepEqual(events,['email','identifier-next','password','password-next']);
});
test('wrong identity, challenge, foreign host and missing secret never fill password',async()=>{
 for(const cfg of [{identity:'other@example.test'},{after:'https://accounts.google.com/v3/signin/challenge/totp'},{initial:'https://example.test/v3/signin/identifier'},{initial:'https://accounts.google.com/v3/signin/challenge/pwd'}]){
  const {page,events}=mockPage(cfg);assert.equal(await attemptGoogleSignIn(page,'manager@example.test','fixture'),'MANUAL_REQUIRED');assert.ok(!events.includes('password'));
 }
 const {page,events}=mockPage();assert.equal(await attemptGoogleSignIn(page,'manager@example.test',''),'MANUAL_REQUIRED');assert.deepEqual(events,[]);
});
