'use strict';
// Profile actions inside a verified first-party Prime Video session.
const { randomInt } = require('node:crypto');
const primeOrigin='https://www.primevideo.com';
const normalize=s=>String(s??'').trim().normalize('NFC').toLowerCase();
const validName=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=60&&!/[\p{Cc}\p{Cf}]/u.test(s);
const validPin=pin=>typeof pin==='string'&&/^\d{5}$/.test(pin);
const isPrimePage=url=>{try{const u=new URL(url);return u.protocol==='https:'&&['www.primevideo.com','primevideo.com'].includes(u.hostname)&&!u.username&&!u.password;}catch{return false;}};
const maleAvatarLabel=/\b(?:male|boy|elrond|arondir|durin|elendil|isildur|gil-galad|the stranger|gandalf)\b/i;
const profileEditIcon='(self::button or self::a or @role="button") and (.//*[local-name()="svg"] or @aria-label="Edit profile")';
function controller(page,{verifyAccount,report=async()=>{},onPinFormHelp}={}){
 if(typeof verifyAccount!=='function')throw Error('PRIME_ACCOUNT_VERIFIER_REQUIRED');
 const visible=l=>l.filter({visible:true});
 const text=name=>visible(page.getByText(name,{exact:true}));
 const role=(name,type='button')=>visible(page.getByRole(type,{name,exact:true}));
 const control=async (name,scope=page)=>{
   const interactive=visible(scope.getByRole('button',{name,exact:true}).or(scope.getByRole('link',{name,exact:true})));
   const matches=await interactive.count();
   if(matches===1)return interactive;
   if(matches>1)throw Error('PRIME_AMBIGUOUS_CONTROL');
   const label=visible(scope.getByText(name,{exact:true}));
   if(await label.count()===1)return label;
   throw Error('PRIME_CONTROL_UNAVAILABLE');
 };
 const guard=async()=>{if(!isPrimePage(page.url()))throw Error('PRIME_UNEXPECTED_ORIGIN');if(await verifyAccount(page)!==true)throw Error('PRIME_ACCOUNT_NOT_VERIFIED');};
 const awaitAny=async(ls)=>Promise.any(ls.map(l=>l.first().waitFor({state:'visible',timeout:15000})));
 const gate=()=>text('Enter Account PIN');
 const chooser=()=>text('Choose a profile type');
 const newProfile=()=>text('New profile');
 const picker=()=>text("Who's watching?");
 const manage=()=>text('Manage profiles');
 const checkName=async name=>await text(name).count();
 const saved=()=>visible(page.getByText(/^(?:(?:profile|pin|profile pin|settings|profile settings|changes)\s+)?successfully saved[.!]?$|^(?:your )?changes (?:have been |were )?saved(?: successfully)?[.!]?$/i));
 const avatarImage='img, [role="img"], [style*="background-image"]';
 const avatarButton=`button:has(${avatarImage}), a:has(${avatarImage}), [role="button"]:has(${avatarImage}), [role="radio"]:has(${avatarImage}), input[type="image"]`;

 async function pickAvatar(){
   const started=Date.now();
   const form=newProfile().locator('xpath=ancestor::*[.//input[@placeholder="Enter name"]][1]');
   const opener=visible(form.locator(avatarButton+', button[aria-label*="profile image" i]'));
   if(await opener.count()!==1)throw Error('PRIME_AVATAR_CONTROL_UNAVAILABLE');
   const imageKey=target=>target.evaluate((el,selector)=>{
     const img=el.matches('input[type=image]')?el:el.querySelector(selector);
     if(!img)return '';
     const background=getComputedStyle(img).backgroundImage;
     return img.getAttribute('src')||(background!=='none'?background:'')||img.getAttribute('alt')||'';
   },avatarImage);
   const original=await imageKey(opener);
   await guard();
   await opener.click({timeout:10000});
   const heading=text('Change profile image');
   await heading.waitFor({timeout:10000});
   const choices=visible(heading.locator('xpath=ancestor::*[.//img or .//input[@type="image"] or .//*[@role="img" or contains(@style,"background-image")]][1]').locator(avatarButton));
   await choices.first().waitFor({timeout:5000});
   const available=await choices.evaluateAll((nodes,{original,avatarImage})=>nodes.flatMap((el,index)=>{
     if(el.closest(':disabled,[aria-disabled="true"],[aria-hidden="true"],[inert]'))return [];
     const img=el.matches('input[type=image]')?el:el.querySelector(avatarImage);
     if(!img)return [];
     const background=getComputedStyle(img).backgroundImage;
     const key=img.getAttribute('src')||(background!=='none'?background:'')||img.getAttribute('alt');
     if(!key||key===original)return [];
     const {x,y,width,height}=el.getBoundingClientRect();
     const hit=document.elementFromPoint(x+width/2,y+height/2);
     if(!hit||!el.contains(hit))return [];
     const labels=[el.getAttribute('aria-label'),el.getAttribute('title'),img.getAttribute('alt'),img.getAttribute('aria-label')];
     return [{index,label:labels.filter(Boolean).join(' ')}];
   }),{original,avatarImage});
   if(!available.length)throw Error('PRIME_AVATAR_CHOICES_UNAVAILABLE');
   const preferred=available.filter(choice=>maleAvatarLabel.test(choice.label));
   const pool=preferred.length?preferred:available;
   await guard();
   await choices.nth(pool[randomInt(pool.length)].index).click({timeout:5000});
   await heading.waitFor({state:'hidden',timeout:10000});
   await newProfile().waitFor({timeout:10000});
   const selected=await imageKey(opener);
   if(!selected||selected===original)throw Error('PRIME_AVATAR_NOT_VERIFIED');
   await report(`profile_avatar_selected ${preferred.length?'preferred':'random'} ${Date.now()-started}ms`);
 }

 async function editNamedProfile(name){
   await report('profile_pin_edit_start');
   if(!await manage().count()){
     await (await control('Edit profile')).click({timeout:8000});
     await manage().waitFor({timeout:8000});
   }
   await guard();
   const label=text(name);
   if(await label.count()!==1)throw Error('PRIME_PIN_PROFILE_NOT_UNIQUE');
   const card=label.locator('xpath=ancestor-or-self::*[not(self::body or self::html or self::main) and (self::a[contains(@href,"step=editing")] or .//a[contains(@href,"step=editing")])][1]');
   const pencil=visible(card.locator('xpath=self::a[contains(@href,"step=editing")] | .//a[contains(@href,"step=editing")]'));
   const explicit=role(`Edit ${name}`).or(role(`Edit ${name}`,'link'));
   const iconCard=label.locator(`xpath=ancestor-or-self::*[not(self::body or self::html or self::main) and (self::*[${profileEditIcon}] or .//*[${profileEditIcon}])][1]`);
   const icon=visible(iconCard.locator(`xpath=self::*[${profileEditIcon}] | .//*[${profileEditIcon}]`));
   const tile=role(name).or(role(name,'link'));
   let target;
   for(const option of [pencil,explicit,icon,tile]){
     if(await option.count()===1){target=option;break;}
   }
   if(!target){
     await report(`profile_pin_edit_controls ${await pencil.count()} ${await explicit.count()} ${await icon.count()} ${await tile.count()}`);
     throw Error('PRIME_PIN_PROFILE_EDIT_CONTROL_UNAVAILABLE');
   }
   if(await target.getAttribute('href')){
     const destination=await target.evaluate(el=>el.href);
     if(!isPrimePage(destination)||new URL(destination).origin!==new URL(page.url()).origin)throw Error('PRIME_PIN_PROFILE_EDIT_TARGET_UNSAFE');
   }
   await report('profile_pin_edit_opening');
   await target.click({timeout:8000});
   const pinRowLabel=text('Profile PIN and locks');
   await pinRowLabel.waitFor({timeout:8000});
   await guard();
   const editableNames=visible(page.locator('input:not([type]), input[type="text"]'));
   const values=await editableNames.evaluateAll(inputs=>inputs.map(input=>input.value));
   if(values.filter(value=>normalize(value)===normalize(name)).length!==1)throw Error('PRIME_PIN_PROFILE_EDITOR_MISMATCH');
   return pinRowLabel;
 }

 async function openProfilePinSettings(name){
   await guard();
   const pinRowLabel=await editNamedProfile(name);
   const pinRow=pinRowLabel.locator('xpath=ancestor::*[.//*[normalize-space(text())="Manage"]][1]');
   await guard();
   await report('profile_pin_settings_opening');
   await (await control('Manage',pinRow)).click({timeout:8000});
   await text('Profile PIN and locks').waitFor({timeout:10000});
 }

 async function setNewProfilePin(name,pin){
   await openProfilePinSettings(name);
   const title=text(`Create ${name} profile PIN`);
   const pinSetting=text('Prime Video Profile PIN');
   const rowAction='.//*[(self::button or self::a or @role="button") and (normalize-space(.)="Create" or normalize-space(.)="Update")]';
   const settingRow=pinSetting.locator(`xpath=ancestor::*[not(self::body or self::html or self::main) and ${rowAction}][1]`);
   const scope=await pinSetting.count()===1?settingRow:page;
   const controlInRow=label=>visible(scope.getByRole('button',{name:label,exact:true}).or(scope.getByRole('link',{name:label,exact:true})));
   const update=controlInRow('Update');
   const create=controlInRow('Create');
   if(!pin){
     await create.or(update).first().waitFor({timeout:5000});
     if(await update.count()!==1)throw Error('PRIME_PROFILE_PIN_NOT_SET');
     await report('profile_pin_already_saved');
     await saveProfileLock(name);
     return;
   }
   let openingStep='CONTROL';
   try{
     await create.or(update).first().waitFor({timeout:5000});
     if(await update.count())throw Error('PRIME_PROFILE_PIN_ALREADY_SET');
     if(await create.count()!==1)throw Error('PRIME_PIN_CREATE_CONTROL_UNAVAILABLE');
     await guard();
     await report('profile_pin_form_opening');
     openingStep='CLICK';
     await create.click({timeout:5000});
     openingStep='DIALOG';
     await title.waitFor({timeout:6000});
   }catch(error){
     if(error?.name!=='TimeoutError'&&error?.message!=='PRIME_PIN_CREATE_CONTROL_UNAVAILABLE')throw error;
     await report(`profile_pin_create_unconfirmed ${openingStep}`);
     if(typeof onPinFormHelp!=='function')throw Error('PRIME_PIN_FORM_NOT_OPENED');
     await guard();
     await onPinFormHelp(true);
     try{
       await title.waitFor({timeout:90000});
     }catch(error){
       if(error?.name!=='TimeoutError')throw error;
       throw Error('PRIME_PIN_FORM_NOT_OPENED');
     }finally{
       await onPinFormHelp(false);
     }
   }
   const dialog=title.locator('xpath=ancestor::*[.//input[not(@type="hidden")] and .//*[normalize-space(text())="Submit"]][1]');
   const fields=visible(dialog.locator('input:not([type="hidden"]):not([readonly]):enabled'));
   const count=await fields.count();
   if(count!==1&&count!==5)throw Error('PRIME_PROFILE_PIN_FORM_UNEXPECTED');
   await guard();
   await report('profile_pin_form_verified');
   for(const [index,value] of (count===1?[pin]:[...pin]).entries()){
     const field=fields.nth(index);
     await field.fill(value);
     if(await field.inputValue()!==value)throw Error('PRIME_PROFILE_PIN_INPUT_INCOMPLETE');
   }
   await report('profile_pin_submitting');
   await (await control('Submit',dialog)).click({timeout:8000});
   await title.waitFor({state:'hidden',timeout:10000});
   await saved().first().waitFor({timeout:10000});
   await update.waitFor({timeout:10000});
   await report('profile_pin_saved');
   await saveProfileLock(name);
 }

 async function profileLockControl(){
   const toggle='@role="switch" or @aria-checked or @aria-pressed or (self::input and @type="checkbox")';
   const row=text('Profile lock').locator('xpath=ancestor::*[not(self::body) and .//*['+toggle+']][1]');
   const accessible=page.getByRole('switch',{name:'Profile lock',exact:true}).or(page.getByRole('checkbox',{name:'Profile lock',exact:true}));
   const lock=await accessible.count()===1?accessible:row.locator('xpath=.//*['+toggle+']');
   if(await lock.count()!==1)throw Error('PRIME_PROFILE_LOCK_CONTROL_UNAVAILABLE');
   return lock;
 }

 const lockState=lock=>lock.evaluate(el=>el.matches('input[type=checkbox]')?String(el.checked):
     el.getAttribute('aria-checked')||el.getAttribute('aria-pressed'));

 async function saveProfileLock(name){
   await guard();
   const lock=await profileLockControl();
   const state=await lockState(lock);
   if(state!=='true'&&state!=='false')throw Error('PRIME_PROFILE_LOCK_STATE_UNKNOWN');
   const heading=text('Profile PIN and locks');
   const settings=heading.locator('xpath=ancestor::*[not(self::body or self::html) and .//*[normalize-space(text())="Save"]][1]');
   const settingsScope=await settings.count()===1?settings:page;
   if(state==='true'){
     const saveAction=visible(settingsScope.getByRole('button',{name:'Save',exact:true}).or(settingsScope.getByRole('link',{name:'Save',exact:true})));
     if(await saveAction.count()===0||(await saveAction.count()===1&&!await saveAction.isEnabled())){
       await report('profile_lock_already_enabled');
       return;
     }
   }else{
     let toggleTarget=lock;
     if(await lock.evaluate(el=>el.matches('input[type=checkbox]'))){
       const labelFor=await lock.evaluate(el=>el.labels?.[0]?.htmlFor);
       const wrapped=visible(lock.locator('xpath=ancestor::label[1]'));
       const linked=labelFor?visible(page.locator('label[for='+JSON.stringify(labelFor)+']')):null;
       if(await wrapped.count()===1)toggleTarget=wrapped;
       else if(linked&&await linked.count()===1)toggleTarget=linked;
     }
     await report('profile_lock_turning_on');
     const checked=lock.and(page.locator('input[type="checkbox"]:checked,[aria-checked="true"],[aria-pressed="true"]'));
     try{
       await toggleTarget.click({timeout:6000});
       await checked.waitFor({state:'attached',timeout:5000});
     }catch(error){
       if(error?.name!=='TimeoutError')throw error;
       throw Error('PRIME_PROFILE_LOCK_TOGGLE_UNCONFIRMED');
     }
     await report('profile_lock_enabled_in_form');
   }
   await guard();
   const save=await control('Save',settingsScope);
   await report('profile_lock_submitting');
   try{
     await save.click({timeout:8000});
   }catch(error){
     if(error?.name!=='TimeoutError')throw error;
     throw Error('PRIME_PROFILE_LOCK_SAVE_CLICK_UNCONFIRMED');
   }
   await report('profile_lock_save_clicked');
   try{
     await picker().or(manage()).first().waitFor({timeout:12000});
   }catch(error){
     if(error?.name!=='TimeoutError')throw error;
     throw Error('PRIME_PROFILE_LOCK_SAVE_NOT_VERIFIED');
   }
   await guard();
   if(await checkName(name)!==1)throw Error('PRIME_PROFILE_LOCK_NOT_VERIFIED');
   // Prime keeps the PIN success banner visible after Save. Verify the lock itself.
   const hasLockBadge=await text(name).evaluate(label=>{
     const tile=label.closest('li,article,[role="listitem"],[data-profile-id],[data-testid*="profile-card"],button,a');
     return Boolean(tile?.querySelector('[aria-label="Profile locked" i],[aria-label="Locked" i],[title="Profile locked" i],[title="Locked" i],[data-testid="profile-lock-icon"],img[alt="Locked" i]'));
   });
   if(!hasLockBadge){
     await report('profile_lock_readback');
     await openProfilePinSettings(name);
     if(await lockState(await profileLockControl())!=='true')throw Error('PRIME_PROFILE_LOCK_SAVE_NOT_VERIFIED');
   }
   await report('profile_lock_saved');
 }

 async function createNamedProfile({name,approved=false,avatar=false,pin='',resumePin=false}={}){
  if(!approved||!validName(name))throw Error('PRIME_INVALID_OR_UNAPPROVED_PROFILE_NAME');
  if(pin&&!validPin(pin))throw Error('PRIME_PROFILE_PIN_INVALID');
  let submitted=false;
  let profileCreated=false;
  try{
   await guard();
   if(await gate().count()){await report('account_pin_required');return {outcome:'review',reason:'PRIME_ACCOUNT_PIN_REQUIRED'};}
   if(resumePin){
    if((!await picker().count()&&!await manage().count())||await checkName(name)!==1)
     return {outcome:'review',reason:'PRIME_EXISTING_PROFILE_NOT_VERIFIED'};
    profileCreated=true;
    await setNewProfilePin(name,pin);
    return {outcome:'verified',name};
   }
   if(await picker().count()&&!await chooser().count()){
    if(await checkName(name))return {outcome:'review',reason:'PRIME_NAME_ALREADY_EXISTS'};
    if(await role('Add new').or(role('Add new','link')).or(text('Add new')).count()){
     await (await control('Add new')).click();
     await awaitAny([chooser(),newProfile(),gate()]);
    }else{
     await (await control('Edit profile')).click();
     await awaitAny([manage(),gate()]);
    }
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
    const adult=role(/^Adult\b/i,'radio');
    if(await adult.count()!==1)return {outcome:'review',reason:'PRIME_PROFILE_TYPE_NOT_VERIFIED'};
    if(!await adult.isChecked())return {outcome:'review',reason:'PRIME_ADULT_PROFILE_NOT_SELECTED'};
    await (await control('Continue')).click();
    await newProfile().first().waitFor({state:'visible',timeout:15000});
   }
   if(await newProfile().count()!==1)return {outcome:'review',reason:'PRIME_NEW_PROFILE_SCREEN_NOT_VERIFIED'};
   await guard();
   if(avatar)await pickAvatar();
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
   profileCreated=true;
   await report('profile_name_verified');
   if(pin)await setNewProfilePin(name,pin);
   return {outcome:'verified',name};
  }catch(e){
   const reason=/^PRIME_[A-Z_]+$/.test(e?.message||'')?e.message:profileCreated?'PRIME_PIN_SCREEN_OR_SAVE_UNCERTAIN':'PRIME_SCREEN_OR_SAVE_UNCERTAIN';
   await report(reason);
   return {outcome:'review',reason,submitted,...(profileCreated?{profileCreated:true}:{})};
  }
 }
 return {createNamedProfile};
}
module.exports={controller,validName,validPin,isPrimePage,primeOrigin};
