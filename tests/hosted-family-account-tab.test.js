'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {isFamilyTab,isFamilyOverview,familyOverviewUrl,findVerifiedFamilyTab,prepareCancellationPage}=require('../scripts/youtube-family-worker');
const manager='test@example.test';
function page(url,email,closed=false){
 const loc={filter(){return this},count:async()=>1,getAttribute:async()=> 'Google Account: '+email};
 const calls=[];
 return {url:()=>url,locator:()=>loc,isClosed:()=>closed,goto:async(next)=>{calls.push(next);url=next;},calls};
}
test('accept account-specific Family paths and preserve selected account URL',async()=>{
 const p=page('https://myaccount.google.com/u/1/family/details?authuser=1',manager);
 assert.equal(isFamilyTab(p),true);assert.equal(isFamilyOverview(p),true);
 assert.equal(await prepareCancellationPage(p,manager),true);assert.deepEqual(p.calls,[]);
 assert.equal(familyOverviewUrl(p),'https://myaccount.google.com/u/1/family/details?hl=en&authuser=1');
});
test('find exact verified family tab, never adopt a wrong account or unrelated page',async()=>{
 const wrong=page('https://myaccount.google.com/family/details','primary@example.test');
 const unrelated=page('https://myaccount.google.com/security',manager);
 const closed=page('https://myaccount.google.com/family/details',manager,true);
 const correct=page('https://myaccount.google.com/u/1/family/details',manager);
 assert.equal(await findVerifiedFamilyTab([wrong,unrelated,closed,correct],manager),correct);
 assert.equal(await findVerifiedFamilyTab([wrong,unrelated,closed],manager),null);
});
test('invite overview navigation retains verified account prefix from member details',async()=>{
 const p=page('https://myaccount.google.com/u/2/family/member?authuser=2',manager);
 assert.equal(await prepareCancellationPage(p,manager),true);
 assert.deepEqual(p.calls,['https://myaccount.google.com/u/2/family/details?hl=en&authuser=2']);
});
