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
 const page={url:()=>url,waitForURL:async predicate=>{if(!predicate(new URL(url)))throw Error('unexpected route');},locator(selector){
   const email=selector.startsWith('input[type="email"]'),pw=selector.startsWith('input[type="password"]'),identifier=selector.startsWith('#identifierNext'),identityField=selector.includes('[data-email]');
   return {filter(){return this},count:async()=>1,isEnabled:async()=>true,waitFor:async()=>{},evaluateAll:async()=>identityField?[identity]:[],fill:async v=>events.push(email?'email':'password'),click:async()=>{events.push(identifier?'identifier-next':'password-next');if(identifier)url=after;}};
 }};
 return {page,events};
}
test('official identifier and exact visible identity permit one password submission',async()=>{
 const {page,events}=mockPage();assert.equal(await attemptGoogleSignIn(page,'manager@example.test','fixture'),'SUBMITTED');
 assert.deepEqual(events,['email','identifier-next','password','password-next']);
});
test('wrong identity, challenge, foreign host and missing secret never fill password',async()=>{
 for(const cfg of [{identity:'other@example.test'},{after:'https://accounts.google.com/v3/signin/challenge/totp'},{initial:'https://example.test/v3/signin/identifier'},{initial:'https://accounts.google.com/v3/signin/challenge/pwd',identity:'other@example.test'}]){
  const {page,events}=mockPage(cfg);assert.equal(await attemptGoogleSignIn(page,'manager@example.test','fixture'),'MANUAL_REQUIRED');assert.ok(!events.includes('password'));
 }
 const {page,events}=mockPage();assert.equal(await attemptGoogleSignIn(page,'manager@example.test',''),'MANUAL_REQUIRED');assert.deepEqual(events,[]);
});

test('verified password-only session can re-login without submitting a different identity',async()=>{
 const {page,events}=mockPage({initial:'https://accounts.google.com/v3/signin/challenge/pwd'});
 assert.equal(await attemptGoogleSignIn(page,'manager@example.test','fixture'),'SUBMITTED');
 assert.deepEqual(events,['password','password-next']);
});
test('Google account chooser requires unique exact identity and verified password step',async()=>{
 let url='https://accounts.google.com/v3/signin/accountchooser';const events=[];
 const manager='manager@example.test';
 const page={url:()=>url,waitForURL:async()=>{},
 locator(selector){
  const identities=selector==='[data-email]';
  return {filter(){return this},count:async()=>1,isEnabled:async()=>true,waitFor:async()=>{},evaluateAll:async()=>url.includes('accountchooser')?['other@example.test',manager]:[manager],
    nth(i){return{click:async()=>{assert.equal(i,1);events.push('chooser');url='https://accounts.google.com/v3/signin/challenge/pwd'}}},
    fill:async()=>{assert.ok(!identities);events.push('password')},click:async()=>events.push('password-next')};
 }};
 assert.equal(await attemptGoogleSignIn(page,manager,'fixture'),'SUBMITTED');
 assert.deepEqual(events,['chooser','password','password-next']);
});

test('account entry uses AddSession only after ordinary sign-in returns another logged-in account',async()=>{
 const {openGoogleAccountEntry}=require('../hosted-worker/google-login');
 const manager='manager@example.test',returnUrl='https://myaccount.google.com/family/details?authuser='+encodeURIComponent(manager);
 function fixture(destinations){
  const opened=[],closed=[],logs=[];
  const context={newPage:async()=>{const id=opened.length;let destination;return {goto:async url=>{opened.push(new URL(url));destination=destinations[id];},url:()=>destination,close:async()=>closed.push(id)};}};
  return {opened,closed,logs,run:(verify=async()=>false)=>openGoogleAccountEntry(context,manager,returnUrl,verify,{trace:x=>logs.push(x)})};
 }
 const wrong='https://myaccount.google.com/u/0/family/details';
 const add='https://accounts.google.com/v3/signin/identifier';
 const next=fixture([wrong,add]);assert.equal((await next.run()).url(),add);
 assert.deepEqual(next.opened.map(u=>u.pathname),['/ServiceLogin','/AddSession']);
 assert.deepEqual(next.closed,[0]);
 for(const u of next.opened){assert.equal(u.origin,'https://accounts.google.com');assert.equal(u.searchParams.get('continue'),returnUrl);assert.equal(u.searchParams.get('login_hint'),manager);}
 const saved=fixture([wrong]);assert.equal((await saved.run(async()=>true)).url(),wrong);assert.equal(saved.opened.length,1);assert.deepEqual(saved.closed,[]);
 const challenge='https://accounts.google.com/v3/signin/challenge/totp';
 const security=fixture([challenge]);assert.equal((await security.run()).url(),challenge);assert.equal(security.opened.length,1);assert.deepEqual(security.closed,[]);
 const foreign=fixture(['https://example.test/']);assert.equal(await foreign.run(),null);assert.equal(foreign.opened.length,1);
 const bothWrong=fixture([wrong,wrong]);assert.equal(await bothWrong.run(),null);assert.deepEqual(bothWrong.closed,[0,1]);
});

// Run send-outcome safety regressions in the hosted runner CI suite.
require('./youtube-family-send-diagnostics.test');
