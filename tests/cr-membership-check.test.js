'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseMembership}=require('../scripts/crunchyroll-worker');
test('explicit membership fields separate billing and expiry',()=>{
 assert.deepEqual(parseMembership('Membership status\nActive\nCurrent plan\nMega Fan\nNext billing date\nDec 15, 2026\nAuto renewal\nOff'),{status:'Active',plan:'Mega Fan',expiry:'Unavailable',billing:'Dec 15, 2026',renewal:'Off'});
});
test('marketing offers are not membership proof',()=>{
 assert.deepEqual(parseMembership('Upgrade to Mega Fan\nCancel Subscription'),{status:'Unavailable',plan:'Unavailable',expiry:'Unavailable',billing:'Unavailable',renewal:'Unavailable'});
});
test('explicit expired status and access end date',()=>{
 assert.equal(parseMembership('Subscription status: Expired\nMembership ends on: 2026-12-15').status,'Inactive');
 assert.equal(parseMembership('Membership ends on: 2026-12-15').expiry,'2026-12-15');
});
test('a verified Free plan has no active Premium membership',()=>{
 assert.equal(parseMembership('Current plan: Free').status,'Inactive');
});

const executablePath=process.env.CR_LOGIN_TEST_CHROME;
test('expired picker dismisses the offer and uses only the official primary-profile access dialog', {skip:!executablePath}, async()=>{
 const {chromium}=require(process.env.CR_LOGIN_TEST_PLAYWRIGHT||'playwright');
 const {controller}=require('../scripts/crunchyroll-worker');
 const browser=await chromium.launch({executablePath,args:['--no-sandbox']});
 try{
  for(const mode of ['pin','password','reject-reset']){
   const page=await browser.newPage();
   const notices=[];
   await page.exposeFunction('observe',event=>notices.push(event));
   const site='https://www.crunchyroll.com';
   await page.route(site+'/**',route=>{
    const pathname=new URL(route.request().url()).pathname;
    if(pathname==='/account/email')return route.fulfill({body:'<main>owner@example.test</main>',contentType:'text/html'});
    if(pathname==='/account/membership')return route.fulfill({body:'<main><h1>Membership info</h1><p>Auto renewal: Off</p></main>',contentType:'text/html'});
    return route.fulfill({contentType:'text/html; charset=utf-8',body:`
     <h1>Who's going on an adventure?</h1>
     <button id="primary" data-t="profile-button"><span data-t="profile-name">Primary</span></button>
     <button id="secondary" data-t="profile-button" class="erc-profile-item--is-premium-locked"><span data-t="profile-name">Other</span></button>
     <div id="offer" role="dialog">
       <h2>Continue Using All Your Profiles by Resubscribing</h2>
       <button id="purchase">Resubscribe</button>
       <button id="dismiss" data-t="premium-locked-modal-cancel-btn">Not Now</button>
     </div>
     <div id="pin" role="dialog" hidden>
       <h2>Enter your PIN</h2>
       <input inputmode="numeric">
       <button id="unlock">Unlock</button><button id="forgot">Forgot PIN?</button>
       <p hidden id="invalid">Incorrect PIN</p>
     </div>
     <div id="access" role="dialog" hidden>
       <h2>Enter account password</h2>
       <p>${mode==='reject-reset'?'Create a new PIN.':'Access your profile by entering the primary account password.'}</p>
       <input type="password"><button id="continue">Continue</button>
     </div>
     <script>
       const get=id=>document.getElementById(id);
       const go=async()=>{ await observe('accessed');location.href='/account/email'; };
       get('purchase').onclick=()=>observe('purchase');
       get('secondary').onclick=()=>observe('secondary');
       get('dismiss').onclick=async()=>{get('offer').hidden=true;await observe('dismiss');};
       get('primary').onclick=async()=>{get('pin').hidden=false;await observe('primary');};
       get('unlock').onclick=async()=>{await observe('pin');if(${mode==='pin'})await go();else get('invalid').hidden=false;};
       get('forgot').onclick=async()=>{get('pin').hidden=true;get('access').hidden=false;await observe('forgot');};
       get('continue').onclick=async()=>{await observe('password');await go();};
     </script>`});
   });
   await page.goto(site+'/discover');
   const session=controller(page);
   let passwordReads=0;
   const notice=await session.resubscribeNotice();
   assert.ok(notice);
   const selected=await session.enterPrimaryFromResubscribe(notice,'1234',[],()=>true,()=>true,async()=>{
    passwordReads++;return 'fixture-account-password';
   });
   if(mode==='reject-reset'){
    assert.equal(selected,'form');assert.equal(passwordReads,0);
    assert.deepEqual(notices,['dismiss','primary','pin','forgot']);
   }else{
    assert.equal(selected,'selected');
    assert.equal(await session.accountEmail(),'owner@example.test');
    assert.equal((await session.membershipInfo('owner@example.test')).status,'Inactive');
    assert.deepEqual(notices,mode==='pin'?['dismiss','primary','pin','accessed']:['dismiss','primary','pin','forgot','password','accessed']);
    assert.equal(passwordReads,mode==='pin'?0:1);
   }
   await page.close();
  }
 }finally{await browser.close();}
});
