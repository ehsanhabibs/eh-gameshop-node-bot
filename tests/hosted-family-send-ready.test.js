'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {waitForInviteSend}=require('../scripts/youtube-family-worker');
const recipient='recipient@example.test';
function fixture({counts=[1],enabled=[true],options=[0],values=[recipient],inputCounts=[1],chips=[0],chipInOption=false,checked=false,keepOpen=false,origin='https://myaccount.google.com/family/details'}={}){
 let now=0,checks=0,trials=0,selected=0;
 const at=(a,i)=>a[Math.min(i,a.length-1)];
 const controls={filter(o){assert.equal(o.visible,true);return this},count:async()=>at(counts,checks),isEnabled:async()=>at(enabled,checks),click:async o=>{assert.equal(o.trial,true);trials++}};
 const chip={filter(){return this},count:async()=>at(chips,checks),locator:selector=>({count:async()=>{assert.ok(selector.includes('not(ancestor-or-self'));return chipInOption?0:at(chips,checks)}})};
 const page={url:()=>origin,getByRole:(role,o)=>{assert.equal(role,'button');assert.ok(o.name.test('Send invitation'));return controls},getByText:(value,o)=>{assert.equal(value,recipient);assert.equal(o.exact,true);return chip}};
 const inputs={count:async()=>at(inputCounts,checks),inputValue:async()=>at(values,checks)};
 const suggestion={count:async()=>selected&&!keepOpen?0:at(options,checks),getAttribute:async name=>name==='aria-selected'&&(checked||selected>0)?'true':null,click:async()=>{selected++}};
 const config={timeout:1000,clock:()=>now,sleep:async n=>{now+=n;checks++}};
 return {run:()=>waitForInviteSend(page,recipient,inputs,suggestion,false,config),controls,stats:()=>({trials,selected,checks})};
}
test('waits for the visible Send control to become enabled',async()=>{
 const f=fixture({counts:[0,1,1],enabled:[false,false,true]});
 assert.equal(await f.run(),f.controls);assert.deepEqual(f.stats(),{trials:1,selected:0,checks:2});
});
test('selects a late exact email suggestion only once',async()=>{
 const f=fixture({options:[0,1,1],enabled:[false,true]});assert.equal(await f.run(),f.controls);assert.equal(f.stats().selected,1);
});
test('waits through disappearing input and accepts an exact recipient chip',async()=>{
 const f=fixture({inputCounts:[1,0,0],values:[''],chips:[0,0,1]});
 assert.equal(await f.run(),f.controls);assert.equal(f.stats().checks,2);
});
test('never acts on ambiguous or disabled Send, changed email, untrusted origin or suggestion-only text',async()=>{
 for(const opts of [{counts:[2]},{enabled:[false]},{values:['other@example.test']},{origin:'https://example.com'},{options:[2]},{inputCounts:[0],chips:[1],chipInOption:true}]){
  const f=fixture(opts);assert.equal(await f.run(),null);assert.equal(f.stats().trials,0);
 }
});

test('observed Google screen: selected recipient chip and same dropdown row remain visible',async()=>{
 const f=fixture({options:[1],chips:[1],keepOpen:true});
 assert.equal(await f.run(),f.controls);assert.equal(f.stats().selected,0);assert.equal(f.stats().trials,1);
});
test('already checked option is never clicked again',async()=>{
 const f=fixture({options:[1],checked:true,keepOpen:true});
 assert.equal(await f.run(),f.controls);assert.equal(f.stats().selected,0);
});
test('clicked exact option can remain checked and open without blocking Send',async()=>{
 const f=fixture({options:[1],keepOpen:true});
 assert.equal(await f.run(),f.controls);assert.equal(f.stats().selected,1);
});

test('observed duplicate option rows do not block an independently selected exact recipient chip',async()=>{
 const f=fixture({options:[2],chips:[1],keepOpen:true});
 assert.equal(await f.run(),f.controls);assert.equal(f.stats().selected,0);assert.equal(f.stats().trials,1);
});
test('duplicate options without chip remain blocked',async()=>{
 const f=fixture({options:[2],chips:[0]});assert.equal(await f.run(),null);assert.equal(f.stats().trials,0);
});

test('scoped send uses one unique email rather than counting duplicate option nodes',async()=>{
 const {waitForScopedInviteSend}=require('../scripts/youtube-family-worker');
 let selected=0,trials=0;
 const state={scope:true,inputCount:1,inputSafe:true,typed:true,checked:true,independent:false,target:true,otherAddresses:0,optionCount:2};
 const controls={filter(){return this},count:async()=>1,evaluate:async()=>state,isEnabled:async()=>true,click:async o=>{assert.equal(o.trial,true);trials++}};
 const page={url:()=> 'https://myaccount.google.com/u/2/family/invitemembers',getByRole:()=>controls};
 const suggestion={count:async()=>2,click:async()=>{selected++}};
 assert.equal(await waitForScopedInviteSend(page,recipient,suggestion),controls);
 assert.equal(selected,0);assert.equal(trials,1);
});
test('scoped send blocks any other email or suggestion-only evidence',async()=>{
 const {safeInviteForm,waitForScopedInviteSend}=require('../scripts/youtube-family-worker');
 const base={scope:true,inputSafe:true,target:true,otherAddresses:0,typed:true};
 assert.equal(safeInviteForm(base),true);
 for(const state of [{...base,otherAddresses:1},{...base,typed:false},{...base,inputSafe:false}]){
  assert.equal(safeInviteForm(state),false);
  let now=0,clicks=0;
  const controls={filter(){return this},count:async()=>1,evaluate:async()=>state,isEnabled:async()=>true,click:async()=>{clicks++}};
  const page={url:()=> 'https://myaccount.google.com/u/2/family/invitemembers',getByRole:()=>controls};
  assert.equal(await waitForScopedInviteSend(page,recipient,{count:async()=>2,click:async()=>{clicks++}},{timeout:1000,clock:()=>now,sleep:async n=>{now+=n}}),null);
  assert.equal(clicks,0);
 }
});
test('scoped send selects one unselected option only when disabled',async()=>{
 const {waitForScopedInviteSend}=require('../scripts/youtube-family-worker');
 let selected=0,now=0;
 const controls={filter(){return this},count:async()=>1,evaluate:async()=>({scope:true,inputSafe:true,target:true,otherAddresses:0,typed:true,checked:selected>0}),isEnabled:async()=>selected>0,click:async o=>assert.equal(o.trial,true)};
 const page={url:()=> 'https://myaccount.google.com/u/2/family/invitemembers',getByRole:()=>controls};
 assert.equal(await waitForScopedInviteSend(page,recipient,{count:async()=>1,click:async()=>{selected++}},{timeout:1000,clock:()=>now,sleep:async n=>{now+=n}}),controls);
 assert.equal(selected,1);
});
