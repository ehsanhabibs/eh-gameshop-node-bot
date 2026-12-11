'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {restoreIndexedFamilyTab,isFamilyTab,isFamilyOverview,familyOverviewUrl,findVerifiedFamilyTab,prepareCancellationPage}=require('../scripts/youtube-family-worker');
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

function indexedFixture(accounts){
 let url='about:blank',identity='',closed=false;const visited=[];
 const p={url:()=>url,close:async()=>{closed=true},goto:async address=>{
   visited.push(address);const index=Number(new URL(address).searchParams.get('authuser'));
   identity=accounts[index];url=identity?address:'https://accounts.google.com/v3/signin/identifier';
 },locator:()=>({filter(){return this},count:async()=>identity?1:0,getAttribute:async()=> 'Google Account: '+identity})};
 return {context:{newPage:async()=>p},page:p,visited,closed:()=>closed};
}
test('switches to exact third saved Google account without login or changing other tabs',async()=>{
 const f=indexedFixture(['first@example.test','second@example.test',manager,'fourth@example.test']);
 const traces=[];assert.equal(await restoreIndexedFamilyTab(f.context,manager,{sleep:async()=>{},trace:t=>traces.push(t)}),f.page);
 assert.equal(f.visited.length,3);assert.ok(f.visited[2].includes('/u/2/family/details'));assert.equal(f.closed(),false);
 assert.deepEqual(traces,['YOUTUBE_FAMILY_INDEXED_SWITCH_VERIFIED']);
});
test('missing exact Gmail stops at sign-in redirect and closes only probe',async()=>{
 const f=indexedFixture(['first@example.test','second@example.test']);
 assert.equal(await restoreIndexedFamilyTab(f.context,manager,{sleep:async()=>{}}),null);
 assert.equal(f.visited.length,3);assert.equal(f.closed(),true);
});
test('wrong identities never become verified and index search is bounded',async()=>{
 const f=indexedFixture(Array(10).fill('other@example.test'));
 assert.equal(await restoreIndexedFamilyTab(f.context,manager,{sleep:async()=>{},max:99}),null);
 assert.equal(f.visited.length,8);assert.equal(f.closed(),true);
});
