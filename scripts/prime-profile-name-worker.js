'use strict';
// Stage 1: create and verify a named profile in a first-party Prime Video session.
// This adapter deliberately does not authenticate, handle PINs/OTPs, or mutate stock.
const primeOrigin='https://www.primevideo.com';
const normalize=s=>String(s??'').trim().normalize('NFC').toLowerCase();
const validName=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=60&&!/[\p{Cc}\p{Cf}]/u.test(s);
const isPrimePage=url=>{try{const u=new URL(url);return u.protocol==='https:'&&['www.primevideo.com','primevideo.com'].includes(u.hostname)&&!u.username&&!u.password;}catch{return false;}};
function controller(page,{verifyAccount,report=async()=>{}}={}){
 if(typeof verifyAccount!=='function')throw Error('PRIME_ACCOUNT_VERIFIER_REQUIRED');
 const visible=l=>l.filter({visible:true});
 const text=name=>visible(page.getByText(name,{exact:true}));
 const role=(name,type='button')=>visible(page.getByRole(type,{name,exact:true}));
 const control=async name=>{const b=role(name);if(await b.count()===1)return b;if(await b.count()>1)throw Error('PRIME_AMBIGUOUS_CONTROL');const t=text(name);if(await t.count()===1)return t;throw Error('PRIME_CONTROL_UNAVAILABLE');};
 const guard=async()=>{if(!isPrimePage(page.url()))throw Error('PRIME_UNEXPECTED_ORIGIN');if(await verifyAccount(page)!==true)throw Error('PRIME_ACCOUNT_NOT_VERIFIED');};
 const awaitAny=async(ls)=>Promise.any(ls.map(l=>l.first().waitFor({state:'visible',timeout:15000})));
 const gate=()=>text('Enter Account PIN');
 const chooser=()=>text('Choose a profile type');
 const newProfile=()=>text('New profile');
 const picker=()=>text("Who's watching?");
 const manage=()=>text('Manage profiles');
 const checkName=async name=>await text(name).count();
 async function createNamedProfile({name,approved=false}={}){
  if(!approved||!validName(name))throw Error('PRIME_INVALID_OR_UNAPPROVED_PROFILE_NAME');
  let submitted=false;
  try{
   await guard();
   if(await gate().count()){await report('account_pin_required');return {outcome:'review',reason:'PRIME_ACCOUNT_PIN_REQUIRED'};}
   if(await picker().count()){
    if(await checkName(name))return {outcome:'review',reason:'PRIME_NAME_ALREADY_EXISTS'};
    await (await control('Edit profile')).click();
    await awaitAny([manage(),gate()]);
   }
   if(await gate().count()){await report('account_pin_required');return {outcome:'review',reason:'PRIME_ACCOUNT_PIN_REQUIRED'};}
   if(await manage().count()&&!await chooser().count()&&!await newProfile().count()){
    if(await checkName(name))return {outcome:'review',reason:'PRIME_NAME_ALREADY_EXISTS'};
    await guard();await (await control('Add new')).click();
    await awaitAny([gate(),chooser(),newProfile()]);
   }
   if(await gate().count()){await report('account_pin_required');return {outcome:'review',reason:'PRIME_ACCOUNT_PIN_REQUIRED'};}
   if(await chooser().count()){
    await guard();
    const adult=role('Adult','radio');
    if(await adult.count()!==1)return {outcome:'review',reason:'PRIME_PROFILE_TYPE_NOT_VERIFIED'};
    if(!await adult.isChecked())return {outcome:'review',reason:'PRIME_ADULT_PROFILE_NOT_SELECTED'};
    await (await control('Continue')).click();
    await newProfile().first().waitFor({state:'visible',timeout:15000});
   }
   if(await newProfile().count()!==1)return {outcome:'review',reason:'PRIME_NEW_PROFILE_SCREEN_NOT_VERIFIED'};
   await guard();
   const input=visible(page.getByPlaceholder('Enter name',{exact:true}));
   if(await input.count()!==1)return {outcome:'review',reason:'PRIME_NAME_FIELD_NOT_VERIFIED'};
   await input.fill(name);
   if(normalize(await input.inputValue())!==normalize(name))throw Error('PRIME_NAME_INPUT_MISMATCH');
   const save=await control('Save changes');
   await report('profile_name_ready');
   await guard();
   submitted=true;
   await save.click();
   await awaitAny([picker(),manage()]);
   await guard();
   if(await checkName(name)!==1)return {outcome:'review',reason:'PRIME_PROFILE_SAVE_NOT_VERIFIED',submitted:true};
   await report('profile_name_verified');
   return {outcome:'verified',name};
  }catch(e){
   const reason=/^PRIME_[A-Z_]+$/.test(e?.message||'')?e.message:'PRIME_SCREEN_OR_SAVE_UNCERTAIN';
   await report(reason);
   return {outcome:'review',reason,submitted};
  }
 }
 return {createNamedProfile};
}
module.exports={controller,validName,isPrimePage,primeOrigin};
