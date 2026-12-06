'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readFamilyCapacity}=require('../scripts/youtube-family-worker');
const manager='test@example.test';
function fixture({label='Send invitations (1 left)',email=manager,dialog=0}={}){
 const simple={filter(){return this},count:async()=>1};
 const main={...simple,getByText(pattern){return {...simple,allInnerTexts:async()=>pattern.test(label)?[label]:[]};},innerText:async()=>manager+'\nrecipient@example.test'};
 const account={...simple,getAttribute:async()=> 'Google Account: '+email};
 const modal={filter(){return this},or(){return this},count:async()=>dialog};
 return {url:()=> 'https://myaccount.google.com/u/1/family/details',locator:selector=>selector.startsWith('main')?main:account,getByRole:()=>modal};
}
test('capacity reads only an explicitly verified family overview',async()=>{
 assert.deepEqual(await readFamilyCapacity(fixture(),manager),{free:1,emails:[manager,'recipient@example.test']});
 assert.equal(await readFamilyCapacity(fixture({email:'other@example.test'}),manager),null);
 assert.equal(await readFamilyCapacity(fixture({label:'Send invitations'}),manager),null);
 assert.equal(await readFamilyCapacity(fixture({dialog:1}),manager),null);
 assert.equal((await readFamilyCapacity(fixture({label:'Send invitations (0 left)'}),manager)).free,0);
});
