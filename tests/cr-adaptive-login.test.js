'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {decideLogin,adaptiveSignIn}=require('../hosted-worker/cr-adaptive-login');
test('recognizes staged login and legacy combined form',()=>{
 const base={email:0,password:0,login:0,continueCount:0,passwordMode:0,emailEntered:false};
 for(const [s,expected] of [
 [{continueCount:1},'CONTINUE'],[{login:1},'LOGIN'],[{email:1,passwordMode:1},'EMAIL'],
 [{email:1,passwordMode:1,emailEntered:true},'PASSWORD_MODE'],[{password:1,emailEntered:true},'PASSWORD'],
 [{email:1,password:1},'PASSWORD'],[{email:2},'AMBIGUOUS'],[{email:1,emailEntered:true},'WAIT']
 ])assert.equal(decideLogin({...base,...s}),expected);
});
function fixture({wrong=false,challenge=false,foreign=false}={}){
 let stage=0,filled=false;const events=[];
 const states=[['continue'],['login'],['email','passwordMode'],['password','submit']];
 const visible=key=>states[stage]?.includes(key);
 function locator(keys,kind=''){
  return {filter(){return this},or(other){return locator([...new Set([...keys,...other.keys])],kind)},keys,
   count:async()=>kind==='form'?+(stage===3):keys.filter(visible).length,
   evaluate:async(fn,arg)=>kind==='body'?(wrong?['wrong@example.test']:['owner@example.test']):true,
   fill:async value=>{events.push(keys[0]);if(keys[0]==='email')filled=true;},
   isEnabled:async()=>true,
   click:async options=>{if(options?.trial)return;const key=keys.find(visible);events.push(key);if(key==='passwordMode')assert.ok(filled);stage++},
   getByRole:(role,{name})=>locator(role==='link'?[]:roleKeys(name)),
   locator:selector=>locator(selector.includes('data-t')?['submit']:['submit'])
  };
 }
 const roleKeys=name=>['Continue','Log In','Log in with password'].flatMap((label,i)=>name.test(label)?[i===0?'continue':i===1?(stage===3?'submit':'login'):'passwordMode']:[]);
 const page={url:()=>foreign&&stage===2?'https://example.test/login':'https://sso.crunchyroll.com/login',
  locator:s=>s==='body'?locator([],'body'):s==='form'?locator([],'form'):s.includes('type="password"')?locator(['password']):locator(['email']),
  getByRole:(role,{name})=>locator(role==='link'?[]:roleKeys(name))};
 const options={allowed:u=>u.origin==='https://sso.crunchyroll.com',verification:async()=>challenge&&stage===3,read:x=>x,delay:async()=>{},beforeSubmit:async()=>events.push('authorized'),trace:()=>{}};
 return {page,options,events};
}
test('runs Continue, Log In, email, password mode, password and exactly one final submit',async()=>{
 const f=fixture();
 await adaptiveSignIn(f.page,{email:'owner@example.test',password:'fixture'},f.options);
 assert.deepEqual(f.events,['continue','login','email','passwordMode','password','authorized','submit']);
});
test('wrong identity, verification challenge and foreign navigation stop before password entry',async()=>{
 for(const [cfg,reason] of [[{wrong:true},/IDENTITY_UNCONFIRMED/],[{challenge:true},/VERIFICATION_REQUIRED/],[{foreign:true},/FORM_UNEXPECTED/]]){
  const f=fixture(cfg);
  await assert.rejects(adaptiveSignIn(f.page,{email:'owner@example.test',password:'fixture'},f.options),reason);
  assert.ok(!f.events.includes('password'));assert.ok(!f.events.includes('submit'));
 }
});
