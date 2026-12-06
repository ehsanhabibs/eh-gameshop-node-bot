'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {openCancellationTarget,prepareCancellationPage}=require('../scripts/youtube-family-worker');
const manager='manager@example.test',recipient='recipient@example.test';
function fixture({rowTimeout=false,emailCount=1,actualError=false,wrongManager=false,initial='https://myaccount.google.com/family/details?authuser=1',navFailures=0}={}){
 let url=initial,failures=navFailures;const calls=[],trace=[];
 const timeout=()=>Object.assign(Error('timeout'),{name:'TimeoutError'});
 const row={filter(){return this},count:async()=>1,isEnabled:async()=>true,click:async o=>{calls.push(['row',!!o.trial]);if(o.trial&&rowTimeout)throw timeout();if(!o.trial&&actualError)throw timeout();}};
 const email={filter(){return this},locator:()=>row,count:async()=>emailCount,isEnabled:async()=>true,click:async o=>{calls.push(['email',!!o.trial]);}};
 const account={filter(){return this},count:async()=>1,getAttribute:async()=> 'Google Account: '+(wrongManager?'other@example.test':manager)};
 const page={url:()=>url,locator:()=>account,getByText:()=>email,isClosed:()=>false,goto:async(next,opts)=>{calls.push(['goto',next,opts.timeout]);if(failures-->0)throw timeout();url=next;}};
 return {page,calls,trace,log:x=>trace.push(x)};
}
test('row trial timeout falls back to exact recipient text without force click',async()=>{
 const x=fixture({rowTimeout:true});assert.equal(await openCancellationTarget(x.page,manager,recipient,x.log),true);
 assert.deepEqual(x.calls,[['row',true],['email',true],['email',false]]);
});
test('no clicks when account or recipient is ambiguous',async()=>{
 for(const options of [{wrongManager:true},{emailCount:2}]){
 const x=fixture(options);assert.equal(await openCancellationTarget(x.page,manager,recipient,x.log),false);assert.deepEqual(x.calls,[]);
 }
});
test('actual click failure does not dispatch another click',async()=>{
 const x=fixture({actualError:true});await assert.rejects(openCancellationTarget(x.page,manager,recipient,x.log));
 assert.deepEqual(x.calls,[['row',true],['row',false]]);
});
test('reuse verified overview and retry pre-action navigation with preserved account',async()=>{
 const x=fixture();assert.equal(await prepareCancellationPage(x.page,manager,x.log),true);assert.deepEqual(x.calls,[]);
 const y=fixture({initial:'https://myaccount.google.com/family/member?authuser=1',navFailures:1});
 assert.equal(await prepareCancellationPage(y.page,manager,y.log),true);
 assert.equal(y.calls.length,2);assert.ok(y.calls.every(c=>c[1].includes('authuser=1')&&c[2]===25000));
});
