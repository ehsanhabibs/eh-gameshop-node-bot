'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {controller,validName,isPrimePage}=require('../scripts/prime-profile-name-worker');
function mock(start='picker',opts={}){
 let state=start,value='',created=opts.existing||'',clicks=[],fills=[];
 const names=()=>({
 picker:["Who's watching?",'Edit profile',created],
 manage:['Manage profiles','Add new',created],
 gate:['Enter Account PIN'],
 chooser:['Choose a profile type','Adult','Continue'],
 form:['New profile','Enter name','Save changes']
 }[state]||[]).filter(Boolean);
 function locator(n){return {
 filter(){return this},first(){return this},async count(){return names().filter(x=>x===n).length},
 async waitFor(){if(!await this.count())throw Error('not visible')},
 async isChecked(){return opts.adult!==false},async inputValue(){return value},
 async fill(v){value=v;fills.push(v)},
 async click(){clicks.push(n);if(n==='Edit profile')state='manage';if(n==='Add new')state=opts.pin?'gate':'chooser';if(n==='Continue')state='form';if(n==='Save changes'){state='picker';if(!opts.unconfirmed)created=value}}
 };}
 return {page:{url:()=>opts.url||'https://www.primevideo.com/region/eu/profiles/',getByText:locator,getByRole:(_r,o)=>locator(o.name),getByPlaceholder:locator},clicks,fills};
}
test('valid name and first-party origin only',()=>{
 assert.equal(validName('Profile 3'),true);assert.equal(validName(' '),false);
 assert.equal(validName('x\n'),false);assert.equal(isPrimePage('https://www.primevideo.com/'),true);
 assert.equal(isPrimePage('https://primevideo.com.evil.example/'),false);
});
test('verified profile-name workflow, no PIN or avatar step',async()=>{
 const m=mock(),r=await controller(m.page,{verifyAccount:async()=>true}).createNamedProfile({name:'Profile 3',approved:true});
 assert.equal(r.outcome,'verified');assert.deepEqual(m.clicks,['Edit profile','Add new','Continue','Save changes']);assert.deepEqual(m.fills,['Profile 3']);
});
test('account PIN prompt stops without entry or bypass',async()=>{
 const m=mock('picker',{pin:true}),reports=[];
 const r=await controller(m.page,{verifyAccount:async()=>true,report:async x=>reports.push(x)}).createNamedProfile({name:'Profile 3',approved:true});
 assert.equal(r.reason,'PRIME_ACCOUNT_PIN_REQUIRED');assert.deepEqual(m.fills,[]);assert.ok(reports.includes('account_pin_required'));
});
test('unverified account or existing name cannot write',async()=>{
 const m=mock(),r=await controller(m.page,{verifyAccount:async()=>false}).createNamedProfile({name:'Profile 3',approved:true});
 assert.equal(r.reason,'PRIME_ACCOUNT_NOT_VERIFIED');assert.deepEqual(m.clicks,[]);
 const d=mock('picker',{existing:'Profile 3'}),s=await controller(d.page,{verifyAccount:async()=>true}).createNamedProfile({name:'Profile 3',approved:true});
 assert.equal(s.reason,'PRIME_NAME_ALREADY_EXISTS');assert.deepEqual(d.clicks,[]);
});
test('uncertain save is review, not completed',async()=>{
 const m=mock('picker',{unconfirmed:true}),r=await controller(m.page,{verifyAccount:async()=>true}).createNamedProfile({name:'Profile 3',approved:true});
 assert.equal(r.outcome,'review');assert.equal(r.reason,'PRIME_PROFILE_SAVE_NOT_VERIFIED');assert.equal(r.submitted,true);
});
