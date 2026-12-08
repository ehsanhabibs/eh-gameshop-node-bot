'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runAdaptiveInvite}=require('../scripts/youtube-family-worker');
const fail=reason=>({outcome:'failed',reason});
function fixture({outcomes=[{outcome:'sent'}],ready=[true],allowed=[true],reset=true,throwSend=false}={}){
 let p=0,s=0,c=0,r=0;const traces=[];
 const at=(a,i)=>a[Math.min(i,a.length-1)];
 return {run:()=>runAdaptiveInvite({prepare:async()=>at(ready,p++),send:async()=>{s++;if(throwSend)throw Error('unknown');return at(outcomes,s-1);},canRecover:async()=>at(allowed,c++),reset:async()=>{r++;return reset;},sleep:async()=>{},trace:x=>traces.push(x)}),stats:()=>({p,s,c,r,traces})};
}
test('known pre-send browser failure is retried once after verified reset',async()=>{
 const f=fixture({outcomes:[fail('GOOGLE_PAGE_UNAVAILABLE'),{outcome:'sent'}]});
 assert.deepEqual(await f.run(),{outcome:'sent'});assert.equal(f.stats().s,2);assert.equal(f.stats().r,1);
});
test('preparation failure is recoverable without an initial send',async()=>{
 const f=fixture({ready:[false,true]});assert.equal((await f.run()).outcome,'sent');assert.equal(f.stats().s,1);
});
test('persistent transient failure never loops or claims new work',async()=>{
 const f=fixture({outcomes:[fail('GOOGLE_PAGE_UNAVAILABLE')]});assert.equal((await f.run()).reason,'GOOGLE_PAGE_UNAVAILABLE');assert.equal(f.stats().s,2);assert.equal(f.stats().r,1);
});
test('manual hold, unverified account or missing capacity blocks retry',async()=>{
 for(const opts of [{allowed:[false]},{allowed:[true,false]},{reset:false},{allowed:[true,true,false]}]){
  const f=fixture({...opts,outcomes:[fail('GOOGLE_PAGE_UNAVAILABLE')]});assert.equal((await f.run()).outcome,'failed');assert.equal(f.stats().s,1);
 }
});
test('success, uncertain send, duplicate and ambiguous/security failures are never retried',async()=>{
 for(const value of [{outcome:'sent'},{outcome:'review',reason:'RESULT_UNKNOWN'},fail('RECIPIENT_ALREADY_LISTED'),fail('GOOGLE_EMAIL_FIELD_AMBIGUOUS'),fail('GOOGLE_SEND_NOT_READY'),fail('GOOGLE_APPROVAL_REQUIRED'),fail('MANAGER_NOT_VERIFIED'),fail('GOOGLE_INVITE_UNAVAILABLE')]){
  const f=fixture({outcomes:[value]});assert.deepEqual(await f.run(),value);assert.equal(f.stats().r,0);assert.equal(f.stats().s,1);
 }
});
test('unexpected send exception goes to review and cannot resend',async()=>{
 const f=fixture({throwSend:true});assert.deepEqual(await f.run(),{outcome:'review',reason:'RESULT_UNKNOWN'});assert.equal(f.stats().s,1);assert.equal(f.stats().r,0);
});
