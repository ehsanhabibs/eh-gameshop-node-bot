'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {waitForInviteSend}=require('../scripts/youtube-family-worker');
const recipient='recipient@example.test';
function fixture({counts=[1],enabled=[true],options=[0],value=recipient,origin='https://myaccount.google.com/family/details'}={}){
 let now=0,checks=0,optionChecks=0,trials=0,selected=0;
 const at=(a,i)=>a[Math.min(i,a.length-1)];
 const controls={filter(o){assert.equal(o.visible,true);return this},count:async()=>at(counts,checks),isEnabled:async()=>at(enabled,checks),click:async o=>{assert.equal(o.trial,true);trials++}};
 const page={url:()=>origin,getByRole:(role,o)=>{assert.equal(role,'button');assert.ok(o.name.test('Send invitation'));return controls}};
 const inputs={count:async()=>1,inputValue:async()=>value};
 const suggestion={count:async()=>at(options,optionChecks++),click:async()=>{selected++}};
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
test('never acts on ambiguous or disabled Send, changed email or untrusted origin',async()=>{
 for(const opts of [{counts:[2]},{enabled:[false]},{value:'other@example.test'},{origin:'https://example.com'},{options:[2]}]){
  const f=fixture(opts);assert.equal(await f.run(),null);assert.equal(f.stats().trials,0);
 }
});
