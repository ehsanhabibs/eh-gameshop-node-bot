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
function primeProfileListUrl(value) {
  if (!isPrimePage(value)) throw Error('PRIME_PROFILE_LIST_UNEXPECTED_ORIGIN');
  const url = new URL(value);
  if (url.port || !/^\/(?:region\/[a-z]+\/)?profiles\/?$/.test(url.pathname)) throw Error('PRIME_PROFILE_LIST_UNEXPECTED_ROUTE');
  const destination = new URL(url.pathname,url.origin);
  destination.searchParams.set('step','manage');
  const territory = url.searchParams.get('tr');
  if (/^[a-z]{2}$/i.test(territory || '')) destination.searchParams.set('tr',territory);
  return destination;
}

function controller(page,{verifyAccount,report=async()=>{},onPinFormHelp, accountPin='', accountPinPolicy, profilePin='', reauthenticate, onMutation=async()=>{}}={}){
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
 const exactName = value => new RegExp('^'+value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$','iu');
 const profileLabel = name => text(exactName(name));
 const profileGate = name => text(exactName('Enter '+name+' Profile PIN'));
 const chooser=()=>text('Choose a profile type');
 const newProfile=()=>text('New profile');
 const newProfileName=()=>visible(page.getByPlaceholder('Enter name',{exact:true}));
 const newProfileEditor=()=>newProfileName().locator('xpath=ancestor::*[.//*[normalize-space(text())="Save changes"]][1]');
 const existingProfileChoice=()=>text(/^Create an Amazon profile for Prime Video or add an existing one below\.?$/i);
 const picker=()=>text("Who's watching?");
 const manage=()=>text('Manage profiles');
 const checkName=async name=>await profileLabel(name).count();
 const saved=()=>visible(page.getByText(/^(?:(?:profile|pin|profile pin|settings|profile settings|changes)\s+)?successfully saved[.!]?$|^(?:your )?changes (?:have been |were )?saved(?: successfully)?[.!]?$/i));
 const avatarImage='img, [role="img"], [style*="background-image"]';
 const avatarButton=`button:has(${avatarImage}), a:has(${avatarImage}), [role="button"]:has(${avatarImage}), [role="radio"]:has(${avatarImage}), input[type="image"]`;

 async function pickAvatar(){
   const started=Date.now();
   const avatarControl=avatarButton+', button[aria-label*="profile image" i]';
   let opener=visible(newProfileEditor().locator(avatarControl));
   if (!await opener.count()) {
     const form=newProfile().locator('xpath=ancestor::*[.//input[@placeholder="Enter name"]][1]');
     opener=visible(form.locator(avatarControl));
   }
   if(await opener.count()!==1)throw Error('PRIME_AVATAR_CONTROL_UNAVAILABLE');
   const imageKey=target=>target.evaluate((el,selector)=>{
     const img=el.matches('input[type=image]')?el:el.querySelector(selector);
     if(!img)return '';
     const background=getComputedStyle(img).backgroundImage;
     return img.getAttribute('src')||(background!=='none'?background:'')||img.getAttribute('alt')||'';
   },avatarImage);
   const original=await imageKey(opener);
   await guard();
   await report('profile_avatar_opening');
   await opener.click({timeout:10000}).catch(error => {
     if (error?.name !== 'TimeoutError') throw error;
     throw Error('PRIME_AVATAR_CONTROL_NOT_CLICKABLE');
   });
   const heading=text('Change profile image');
   await heading.waitFor({timeout:10000}).catch(error => {
     if (error?.name !== 'TimeoutError') throw error;
     throw Error('PRIME_AVATAR_PICKER_NOT_OPENED');
   });
   await report('profile_avatar_picker_open');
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
   await newProfileName().waitFor({timeout:10000});
   const selected=await imageKey(opener);
   if(!selected||selected===original)throw Error('PRIME_AVATAR_NOT_VERIFIED');
   await report(`profile_avatar_selected ${preferred.length?'preferred':'random'} ${Date.now()-started}ms`);
 }

 function pinDialog(title, account=false) {
   const submit = account ? 'normalize-space(text())="Submit" or normalize-space(text())="Continue"' : 'normalize-space(text())="Submit"';
   return title.locator('xpath=ancestor::*[.//input[not(@type="hidden")] and .//*['+submit+']][1]');
 }

 function pinFields(dialog) {
   return visible(dialog.locator('input:not([type="hidden"]):not([readonly]):enabled'));
 }

 async function accountPinLength(title) {
   const dialog = pinDialog(title,true);
   const fields = pinFields(dialog);
   const count = await fields.count();
   const description = await dialog.innerText();
   const lengths = new Set(Array.from(description.matchAll(/\b([45])[-\s]+(?:digit|number)/gi), match => Number(match[1])));
   if (count === 1) {
     const max = Number(await fields.getAttribute('maxlength'));
     const min = Number(await fields.getAttribute('minlength'));
     if (min > max && max > 0) throw Error('PRIME_ACCOUNT_PIN_FORM_UNEXPECTED');
     if (max === 4 || (max === 5 && min !== 4)) lengths.add(max);
     const hint = [await fields.getAttribute('placeholder'),await fields.getAttribute('aria-label')].join(' ');
     for (const match of hint.matchAll(/\b([45])[-\s]+(?:digit|number)/gi)) lengths.add(Number(match[1]));
   } else if (count === 4 || count === 5) lengths.add(count);
   else throw Error('PRIME_ACCOUNT_PIN_FORM_UNEXPECTED');
   if (lengths.size > 1) throw Error('PRIME_ACCOUNT_PIN_FORM_UNEXPECTED');
   if (!lengths.size) throw Error('PRIME_ACCOUNT_PIN_LENGTH_UNDETECTED');
   return [...lengths][0];
 }

 const accountSubmit = /^(?:Submit|Continue)$/;
 async function enterPin(title, pin, {length=5,beforeSubmit,account=false}={}) {
   await guard();
   const dialog = pinDialog(title,account);
   const fields = pinFields(dialog);
   const count = await fields.count();
   if (typeof pin !== 'string' || !/^\d+$/.test(pin) || pin.length !== length ||
       (count !== 1 && count !== length)) throw Error('PRIME_PROFILE_PIN_FORM_UNEXPECTED');
   for (const [index, value] of (count === 1 ? [pin] : [...pin]).entries()) {
     const field = fields.nth(index);
     await field.fill(value);
     if (await field.inputValue() !== value) throw Error('PRIME_PROFILE_PIN_INPUT_INCOMPLETE');
   }
   const submit = await control(account ? accountSubmit : 'Submit', dialog);
   await beforeSubmit?.();
   await submit.click({ timeout: 8000 });
 }

 const accountPinReset = Symbol('account PIN reset');
 const accountPinRejected = /^(?:(?:(?:that|this|the) )?(?:(?:account )?PIN) (?:doesn['’]t match your account|is incorrect|is invalid)|incorrect (?:account )?PIN|invalid (?:account )?PIN)[.!]?(?: Please try again[.!]?)?$/i;

 async function tryAccountPin(title, pin, length, ready=chooser().or(newProfile()).or(picker()).or(manage())) {
   const rejection = visible(pinDialog(title,true).getByText(accountPinRejected)).first();
   let staleError;
   await enterPin(title, pin, {account:true,length,beforeSubmit:async () => {
     if (await rejection.count()) staleError = await rejection.elementHandle({timeout:1000});
   }});
   try {
     return await Promise.any([
       (async () => {
         await title.waitFor({state:'hidden',timeout:6500});
         await ready.first().waitFor({timeout:6500});
         if (await title.count()) throw Error('PRIME_ACCOUNT_PIN_GATE_STILL_VISIBLE');
         return 'accepted';
       })(),
       (async () => {
         try {
           if (staleError) await staleError.waitForElementState('hidden',{timeout:3000});
           await rejection.waitFor({timeout:6000});
           return 'rejected';
         } finally {
           await staleError?.dispose().catch(() => {});
         }
       })(),
     ]);
   } catch {
     throw Error('PRIME_ACCOUNT_PIN_OUTCOME_UNCONFIRMED');
   }
 }

 const accountSettings = () => text('Prime Video Account PIN');
 const createAccountPin = () => text(/^Create (?:Prime Video )?Account PIN$/i);

 async function saveAccountPin(create, defaultPin, length, trackMutation) {
   if (await accountPinLength(create) !== length) throw Error('PRIME_DEFAULT_ACCOUNT_PIN_LENGTH_MISMATCH');
   const notice = text(/^(?:(?:Prime Video )?Account PIN )?Successfully saved[.!]?$/i);
   if (await notice.count()) throw Error('PRIME_ACCOUNT_PIN_SAVE_UNCONFIRMED');
   await enterPin(create,defaultPin,{account:true,length,beforeSubmit:trackMutation ? onMutation : undefined});
   await Promise.all([
     create.waitFor({state:'hidden',timeout:8000}),
     notice.waitFor({timeout:8000}),
     accountSettings().waitFor({timeout:8000}),
   ]).catch(() => { throw Error('PRIME_ACCOUNT_PIN_SAVE_UNCONFIRMED'); });
   await guard();
   await accountPinPolicy.onReset(defaultPin);
   accountPinPolicy.accepted = defaultPin;
 }

 async function resetAccountPin(title, defaultPin, length, trackMutation) {
   if (typeof reauthenticate !== 'function') throw Error('PRIME_PROFILE_REAUTH_UNAVAILABLE');
   await guard();
   const forgotLabels = ['Forgot PIN','Forgot PIN?','Forgot Account PIN','Forgot Account PIN?'];
   const forgotText = forgotLabels.map(label => 'normalize-space(text())="'+label+'"').join(' or ');
   const resetScope = title.locator('xpath=ancestor::*[not(self::body or self::html) and .//input and .//*['+forgotText+']][1]');
   const forgot = await control(/^Forgot (?:Account )?PIN\??$/i,resetScope).catch(() => {
     throw Error('PRIME_ACCOUNT_FORGOT_PIN_UNAVAILABLE');
   });
   await report('account_pin_reset_opening');
   await forgot.click({timeout:6000});
   const reset = text(/^Reset (?:Prime Video )?Account PIN$/i);
   const create = createAccountPin();
   await reset.waitFor({timeout:8000});
   const confirm = reset.locator('xpath=ancestor::*[.//*[normalize-space(text())="Submit" or normalize-space(text())="Continue"] and .//*[normalize-space(text())="Cancel"]][1]');
   await guard();
   const proceed = await control(accountSubmit,confirm);
   if (trackMutation) await onMutation();
   await proceed.click({timeout:8000});
   await reauthenticate(page,create);
   await create.waitFor({timeout:8000});
   await saveAccountPin(create,defaultPin,length,trackMutation);
   await report('account_pin_reset_verified');
   return accountPinReset;
 }

 async function authorizeAccountPinPolicy(title, {readback,ready,trackMutation=false}={}) {
   const length = await accountPinLength(title);
   const {accepted,defaultPins,stockPin,onReset} = accountPinPolicy;
   const defaultPin = defaultPins?.[length];
   const fits = pin => typeof pin === 'string' && /^\d+$/.test(pin) && pin.length === length;
   // A successful candidate is shared across the batch so each profile need not retry the same rejected PIN.
   const first = fits(accountPin) ? accountPin : defaultPin;
   const candidates = fits(accepted) ? [accepted] : [...new Set([first,stockPin].filter(fits))];
   if (!candidates.length) throw Error(defaultPin ? 'PRIME_DEFAULT_ACCOUNT_PIN_LENGTH_MISMATCH' : 'PRIME_ACCOUNT_PIN_REQUIRED');
   for (const pin of candidates) {
     const status = await tryAccountPin(title,pin,length,ready);
     if (status === 'accepted') {
       await guard();
       accountPinPolicy.accepted = pin;
       await report('account_pin_accepted');
       return false;
     }
     await report('account_pin_rejected');
   }
   if (!readback || typeof onReset !== 'function' || accepted) {
     throw Error('PRIME_ACCOUNT_PIN_NOT_ACCEPTED');
   }
   if (!fits(defaultPin)) throw Error(defaultPin ? 'PRIME_DEFAULT_ACCOUNT_PIN_LENGTH_MISMATCH' : 'PRIME_ACCOUNT_PIN_NOT_ACCEPTED');
   if (!candidates.includes(defaultPin)) throw Error('PRIME_ACCOUNT_PIN_NOT_ACCEPTED');
   return resetAccountPin(title,defaultPin,length,trackMutation);
 }

 async function authorizePinGate(name, {
   allowReset = false, knownPin = profilePin, creation = false, resetReadback,
 } = {}) {
   const local = name ? profileGate(name) : null;
   if (local && await local.count()) {
     if (validPin(accountPin) && await pinDialog(local).getByText('Use Account PIN', { exact: true }).count() === 1) {
       await report('profile_authorizing_with_account_pin');
       await (await control('Use Account PIN', pinDialog(local))).click({ timeout: 6000 });
       await gate().waitFor({ timeout: 6000 });
     } else if (validPin(knownPin)) {
       await enterPin(local, knownPin);
       try {
         await local.waitFor({ state: 'hidden', timeout: 6000 });
         return false;
       } catch (error) {
         if (error?.name !== 'TimeoutError' || !allowReset) throw Error('PRIME_PROFILE_PIN_NOT_ACCEPTED');
       }
     }
     if (await local.count()) {
       if (!allowReset) throw Error('PRIME_PROFILE_PIN_REQUIRED');
       await report('profile_forgot_pin_opening');
       const forgot = await control(/^Forgot (?:Profile )?PIN\??$/i,pinDialog(local)).catch(() => {
         throw Error('PRIME_PROFILE_FORGOT_PIN_UNAVAILABLE');
       });
       await forgot.click({ timeout: 6000 });
       const reset = text(exactName('Reset '+name+' Profile PIN'));
       await reset.waitFor({ timeout: 8000 });
       const confirm = reset.locator('xpath=ancestor::*[.//*[normalize-space(text())="Submit"] and .//*[normalize-space(text())="Cancel"]][1]');
       await guard();
       if (typeof reauthenticate !== 'function') throw Error('PRIME_PROFILE_REAUTH_UNAVAILABLE');
       await report('profile_forgot_pin_submitting');
       await onMutation();
       await (await control('Submit', confirm)).click({ timeout: 8000 });
       const create = text(exactName('Create '+name+' profile PIN'));
       await reauthenticate(page, create);
       await create.waitFor({ timeout: 12000 });
       await guard();
       await report('profile_forgot_pin_verified');
       return true;
     }
   }
   if (await gate().count()) {
     if (creation && accountPinPolicy) return authorizeAccountPinPolicy(gate(),{readback:resetReadback});
     if (!validPin(accountPin)) throw Error('PRIME_ACCOUNT_PIN_REQUIRED');
     await enterPin(gate(), accountPin);
     try { await gate().waitFor({ state: 'hidden', timeout: 6000 }); }
     catch (error) {
       if (error?.name !== 'TimeoutError') throw error;
       throw Error('PRIME_ACCOUNT_PIN_NOT_ACCEPTED');
     }
   }
   return false;
 }

 async function openNamedProfileEditor(name){
   await report('profile_pin_edit_start');
   if(!await manage().count()){
     await (await control('Edit profile')).click({timeout:8000});
     await manage().waitFor({timeout:8000});
   }
   await guard();
   const label=profileLabel(name);
   if(await label.count()!==1)throw Error('PRIME_PIN_PROFILE_NOT_UNIQUE');
   const card=label.locator('xpath=ancestor-or-self::*[not(self::body or self::html or self::main) and (self::a[contains(@href,"step=editing")] or .//a[contains(@href,"step=editing")])][1]');
   const pencil=visible(card.locator('xpath=self::a[contains(@href,"step=editing")] | .//a[contains(@href,"step=editing")]'));
   const explicit=role(exactName('Edit '+name)).or(role(exactName('Edit '+name),'link'));
   const iconCard=label.locator(`xpath=ancestor-or-self::*[not(self::body or self::html or self::main) and (self::*[${profileEditIcon}] or .//*[${profileEditIcon}])][1]`);
   const icon=visible(iconCard.locator(`xpath=self::*[${profileEditIcon}] | .//*[${profileEditIcon}]`));
   const tile=role(exactName(name)).or(role(exactName(name),'link'));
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
 }

 async function verifyEditorName(name) {
   await guard();
   const editableNames=visible(page.locator('input:not([type]), input[type="text"]'));
   const values=await editableNames.evaluateAll(inputs=>inputs.map(input=>input.value));
   if(values.filter(value=>normalize(value)===normalize(name)).length!==1)throw Error('PRIME_PIN_PROFILE_EDITOR_MISMATCH');
 }

 async function editNamedProfile(name, options){
   await openNamedProfileEditor(name);
   const pinRowLabel=text('Profile PIN and locks');
   const primaryLabel=text('Account PIN and locks');
   await awaitAny([pinRowLabel,primaryLabel,profileGate(name),gate()]);
   if (await primaryLabel.count()) throw Error('PRIME_PRIMARY_PROFILE_PROTECTED');
   if (await authorizePinGate(name, options)) return null;
   await awaitAny([pinRowLabel,primaryLabel]);
   if (await primaryLabel.count()) throw Error('PRIME_PRIMARY_PROFILE_PROTECTED');
   await verifyEditorName(name);
   return pinRowLabel;
 }

 async function openProfilePinSettings(name, options){
   await guard();
   const pinRowLabel=await editNamedProfile(name, options);
   if (!pinRowLabel) return true;
   const pinRow=pinRowLabel.locator('xpath=ancestor::*[.//*[normalize-space(text())="Manage"]][1]');
   await guard();
   await report('profile_pin_settings_opening');
   await (await control('Manage',pinRow)).click({timeout:8000});
   await awaitAny([text('Prime Video Profile PIN'),profileGate(name),gate()]);
   return authorizePinGate(name, options);
 }

 function profilePinControl(label) {
   const setting = text('Prime Video Profile PIN');
   const row = setting.locator('xpath=ancestor::*[not(self::body or self::html or self::main) and .//*[(self::button or self::a or @role="button") and (normalize-space(.)="Create" or normalize-space(.)="Update")]][1]');
   return visible(row.getByRole('button',{name:label,exact:true}).or(row.getByRole('link',{name:label,exact:true})));
 }

 async function submitProfilePin(title, pin, {freshNotice=false} = {}) {
   await report('profile_pin_submitting');
   if (freshNotice) await saved().evaluateAll(nodes => nodes.forEach(node => node.setAttribute('data-prime-previous-notice','true')));
   await onMutation();
   await enterPin(title,pin);
   await title.waitFor({state:'hidden',timeout:10000});
   await saved().and(page.locator(':not([data-prime-previous-notice])')).first().waitFor({timeout:10000});
   await profilePinControl('Update').waitFor({timeout:10000});
   await report('profile_pin_saved');
 }

 async function completeTemporaryPinReset(name) {
   const temporaryPin = String(randomInt(100000)).padStart(5,'0');
   await submitProfilePin(text(exactName('Create '+name+' profile PIN')),temporaryPin);
   return temporaryPin;
 }

 async function visiblePinClickPoint(button) {
   await button.scrollIntoViewIfNeeded({timeout:1500});
   return button.evaluate(element => {
     if (element.closest(':disabled,[aria-disabled="true"],[aria-hidden="true"],[inert]')) return {reason:'DISABLED'};
     const modal = [...document.querySelectorAll('dialog[open],[aria-modal="true"],[role="dialog"],[role="alertdialog"]')]
       .find(node => !node.contains(element) && !node.closest('[aria-hidden="true"],[inert]') &&
         node.getClientRects().length && getComputedStyle(node).visibility === 'visible');
     if (modal) return {reason:'MODAL'};
     const rect = element.getBoundingClientRect();
     const fractions = [0.2,0.8,0.5];
     for (const across of fractions) for (const down of fractions) {
       const x = rect.left + rect.width * across;
       const y = rect.top + rect.height * down;
       if (element.contains(document.elementFromPoint(x,y))) {
         return {position:{x:x-rect.left-element.clientLeft,y:y-rect.top-element.clientTop}};
       }
     }
     return {reason:'COVERED'};
   });
 }

 async function openPinForm(name, {existing, title, create, update}) {
   const prompt = title.or(profileGate(name)).or(gate());
   if (await prompt.count()) return;
   let openingStep = 'CONTROL';
   try {
     await create.or(update).first().waitFor({timeout:5000});
     const alreadySet = await update.count() === 1;
     if (alreadySet && !existing) throw Error('PRIME_PROFILE_PIN_ALREADY_SET');
     const button = alreadySet ? update : create;
     if (await button.count() !== 1) throw Error('PRIME_PIN_FORM_CONTROL_AMBIGUOUS');
     await guard();
     await report('profile_pin_form_opening '+(alreadySet ? 'UPDATE' : 'CREATE'));
     openingStep = 'CLICK';
     let clickOptions = {};
     try {
       await button.click({trial:true,timeout:4000});
     } catch (error) {
       if (error?.name !== 'TimeoutError') throw error;
       if (await prompt.count()) return;
       await guard();
       const recovery = await visiblePinClickPoint(button);
       if (!recovery.position) {
         openingStep = recovery.reason;
         throw error;
       }
       clickOptions = {position:recovery.position};
       await button.click({...clickOptions,trial:true,timeout:2500});
       await report('profile_pin_click_recovery VISIBLE_POINT');
     }
     if (await prompt.count()) return;
     await guard();
     await button.click({...clickOptions,timeout:5000});
     openingStep = 'DIALOG';
     await prompt.first().waitFor({timeout:8000});
     return;
   } catch (error) {
     if (error?.name !== 'TimeoutError') throw error;
   }
   if (await prompt.count()) return;
   await report('profile_pin_open_unconfirmed '+openingStep);
   if (typeof onPinFormHelp !== 'function') throw Error('PRIME_PIN_FORM_NOT_OPENED');
   await guard();
   await onPinFormHelp(true);
   try { await prompt.first().waitFor({timeout:90000}); }
   catch (error) {
     if (error?.name === 'TimeoutError') throw Error('PRIME_PIN_FORM_NOT_OPENED');
     throw error;
   } finally { await onPinFormHelp(false); }
 }

 async function setNewProfilePin(name,pin,{existing=false} = {}) {
   const options = {allowReset:existing};
   const reset = await openProfilePinSettings(name,options);
   const createTitle = text(exactName('Create '+name+' profile PIN'));
   const updateTitle = text(exactName('Update '+name+' profile PIN')).or(text(exactName('Change '+name+' profile PIN')));
   const title = existing ? createTitle.or(updateTitle) : createTitle;
   const update = profilePinControl('Update');
   const create = profilePinControl('Create');
   if (!pin) {
     await update.waitFor({timeout:5000});
     await report('profile_pin_already_saved');
     await saveProfileLock(name,true);
     return;
   }
   if (!reset) {
     await openPinForm(name,{existing,title,create,update});
     await authorizePinGate(name,options);
     await title.waitFor({timeout:8000}).catch(error => {
       if (error?.name === 'TimeoutError') throw Error('PRIME_PIN_FORM_NOT_OPENED');
       throw error;
     });
   }
   await submitProfilePin(title,pin,{freshNotice:await createTitle.count() === 0});
   await saveProfileLock(name,true,{knownPin:pin});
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

 async function saveProfileLock(name, enabled, {knownPin=profilePin, allowReset=false, authorize, reopen} = {}) {
   await guard();
   const lock = await profileLockControl();
   const state = await lockState(lock);
   if (state !== 'true' && state !== 'false') throw Error('PRIME_PROFILE_LOCK_STATE_UNKNOWN');
   const expected = String(enabled);
   const save = role('Save').or(role('Save','link'));
   if (state === expected && (await save.count() === 0 || (await save.count() === 1 && !await save.isEnabled()))) {
     await report(enabled ? 'profile_lock_already_enabled' : 'profile_lock_already_disabled');
     return;
   }
   if (state !== expected) {
     let toggleTarget = lock;
     if (await lock.evaluate(el => el.matches('input[type=checkbox]'))) {
       const labelFor = await lock.evaluate(el => el.labels?.[0]?.htmlFor);
       const wrapped = visible(lock.locator('xpath=ancestor::label[1]'));
       const linked = labelFor ? visible(page.locator('label[for='+JSON.stringify(labelFor)+']')) : null;
       if (await wrapped.count() === 1) toggleTarget = wrapped;
       else if (linked && await linked.count() === 1) toggleTarget = linked;
     }
     await toggleTarget.click({ timeout: 6000 });
     const toggled = enabled ? 'input[type="checkbox"]:checked' : 'input[type="checkbox"]:not(:checked)';
     await lock.and(page.locator(toggled+',[aria-checked="'+expected+'"],[aria-pressed="'+expected+'"]'))
       .waitFor({ state: 'attached', timeout: 5000 });
   }
   await guard();
   await report('profile_lock_submitting');
   await saved().evaluateAll(nodes => nodes.forEach(node => node.setAttribute('data-prime-previous-notice','true')));
   const fresh = saved().and(page.locator(':not([data-prime-previous-notice])'));
   await onMutation();
   await (await control('Save')).click({ timeout: 8000 });
   await report('profile_lock_save_clicked');
   await awaitAny([picker(),manage(),profileGate(name),gate(),fresh]);
   if (authorize ? await authorize() : await authorizePinGate(name,{knownPin,allowReset})) {
     const recoveredPin = await completeTemporaryPinReset(name);
     await saveProfileLock(name,enabled,{knownPin:recoveredPin});
     return recoveredPin;
   }
   await awaitAny([picker(),manage(),fresh]);
   if (await picker().count() || await manage().count()) {
     await guard();
     if (await checkName(name) !== 1) throw Error('PRIME_PROFILE_LOCK_NOT_VERIFIED');
     const hasLockBadge = await profileLabel(name).evaluate(label => {
       const tile = label.closest('li,article,[role="listitem"],[data-profile-id],[data-testid*="profile-card"],button,a');
       return Boolean(tile?.querySelector('[aria-label="Profile locked" i],[aria-label="Locked" i],[title="Profile locked" i],[title="Locked" i],[data-testid="profile-lock-icon"],img[alt="Locked" i]'));
     });
     if (enabled && hasLockBadge) { await report('profile_lock_saved'); return; }
   }
   if (await picker().count() || await manage().count()) {
     if (reopen) await reopen();
     else await openProfilePinSettings(name,{knownPin});
   }
   await guard();
   if (await lockState(await profileLockControl()) !== expected) throw Error('PRIME_PROFILE_LOCK_SAVE_NOT_VERIFIED');
   await report('profile_lock_saved');
 }

 async function inspectNamedProfile({ name }) {
   if (!validName(name)) throw Error('PRIME_INVALID_PROFILE_ACTION');
   await guard();
   const profilePicker = text(/^who['’]s watching\??$/i);
   const profileManager = currentProfileListUrl() ? manage() : null;
   if (await profilePicker.count() !== 1 && await profileManager?.count() !== 1) {
     throw Error('PRIME_IMPORT_PROFILE_LIST_NOT_VERIFIED');
   }
   // Match the visible list without selecting an avatar or opening an editor.
   const controls = /^(?:add new|add profile|edit profile|manage profiles|who['’]s watching\??)$/i;
   const matches = controls.test(name) ? 0 : await checkName(name);
   if (matches === 0) throw Error('PRIME_IMPORT_PROFILE_NOT_FOUND');
   if (matches !== 1) throw Error('PRIME_IMPORT_PROFILE_NOT_UNIQUE');
   await report('profile_import_list_verified');
   return { outcome:'verified', access:'pending-pin', pin:'' };
 }

 async function preparePrimaryProfile({name}) {
   if (!validName(name) || typeof accountPinPolicy?.onReset !== 'function') throw Error('PRIME_PRIMARY_PIN_UNAVAILABLE');
   await guard();
   const readback = currentProfileListUrl();
   if (!readback) throw Error('PRIME_PROFILE_LIST_READBACK_UNAVAILABLE');
   const primary = text('Account PIN and locks');
   const secondary = text('Profile PIN and locks').or(profileGate(name));
   const settings = accountSettings();
   const returnToProfiles = async () => {
     await guard();
     const response = await page.goto(readback.href,{waitUntil:'domcontentloaded',timeout:12000});
     if (!response?.ok() || new URL(page.url()).origin !== readback.origin) throw Error('PRIME_PROFILE_LIST_READBACK_UNAVAILABLE');
     await awaitAny([picker(),manage()]);
   };
   const authorize = async (ready, allowReset=false) => {
     if (!await gate().count()) return false;
     const useProfilePin = text('Use Profile PIN');
     if (await secondary.count() || await useProfilePin.count()) throw Error('PRIME_PRIMARY_PROFILE_NOT_VERIFIED');
     return authorizeAccountPinPolicy(gate(),{ready,readback:allowReset ? readback : null,trackMutation:true});
   };
   const openSettings = async (allowReset=false) => {
     await openNamedProfileEditor(name);
     await awaitAny([primary,secondary,gate()]);
     if (await authorize(primary.or(secondary),allowReset) === accountPinReset) return accountPinReset;
     if (await primary.count() !== 1 || await secondary.count()) throw Error('PRIME_PRIMARY_PROFILE_NOT_VERIFIED');
     await verifyEditorName(name);
     const primaryRow = primary.locator('xpath=ancestor::*[.//*[normalize-space(text())="Manage"]][1]');
     await (await control('Manage',primaryRow)).click({timeout:8000});
     await reauthenticate(page,settings.or(gate()).first());
     if (await authorize(settings,allowReset) === accountPinReset) return accountPinReset;
     await settings.waitFor({timeout:8000});
     await guard();
     return false;
   };
   const reopen = async () => {
     await returnToProfiles();
     await openSettings();
   };
   if (await openSettings(true) === accountPinReset) await reopen();

   if (!accountPinPolicy.accepted) {
     const accountControl = /^(?:Create|Manage|Update)$/;
     const row = settings.locator('xpath=ancestor::*[.//*[normalize-space(text())="Create" or normalize-space(text())="Manage" or normalize-space(text())="Update"]][1]');
     await (await control(accountControl,row)).click({timeout:8000});
     const create = createAccountPin();
     const update = text(/^(?:Update|Change) (?:Prime Video )?Account PIN$/i);
     await reauthenticate(page,gate().or(create).or(update).first());
     if (await create.count()) {
       const length = await accountPinLength(create);
       const defaultPin = accountPinPolicy.defaultPins?.[length];
       if (typeof defaultPin !== 'string' || !/^\d+$/.test(defaultPin) || defaultPin.length !== length) {
         throw Error('PRIME_DEFAULT_ACCOUNT_PIN_LENGTH_MISMATCH');
       }
       await saveAccountPin(create,defaultPin,length,true);
     } else if (await gate().count()) {
       const result = await authorize(settings.or(update),true);
       if (result === accountPinReset || await update.count()) await reopen();
     }
   }
   if (!accountPinPolicy.accepted) throw Error('PRIME_PRIMARY_ACCOUNT_PIN_NOT_VERIFIED');
   await settings.waitFor({timeout:8000});
   if (await lockState(await profileLockControl()) !== 'true') {
     await saveProfileLock(name,true,{
       authorize:() => authorize(settings.or(picker()).or(manage())),
       reopen,
     });
   }
   await report('primary_profile_pin_verified');
   return {outcome:'verified',pin:accountPinPolicy.accepted};
 }

 function currentProfileListUrl() {
   try { return primeProfileListUrl(page.url()); }
   catch (error) {
     if (error.message !== 'PRIME_PROFILE_LIST_UNEXPECTED_ROUTE') throw error;
     return null;
   }
 }

 async function removeNamedProfile(name) {
   const readback = currentProfileListUrl();
   const listReady = role('Edit profile').or(role('Edit profile','link')).or(role('Add new')).or(role('Add new','link'));
   const editor = await editNamedProfile(name,{allowReset:Boolean(readback && reauthenticate)});
   let knownPin = profilePin;
   if (!editor) {
     knownPin = await completeTemporaryPinReset(name);
     const response = await page.goto(readback.href,{waitUntil:'domcontentloaded',timeout:12000});
     if (!response?.ok() || new URL(page.url()).origin !== readback.origin) throw Error('PRIME_PROFILE_REMOVE_READBACK_UNAVAILABLE');
     await picker().waitFor({timeout:8000});
     // Reopen the exact editor with the PIN issued by Prime after owner authentication.
     await editNamedProfile(name,{knownPin});
   }
   const row = text('Remove profile').locator('xpath=ancestor::*[not(self::body or self::html) and .//*[normalize-space(text())="Remove"]][1]');
   await (await control('Remove',row)).click({timeout:8000});
   const candidates = role('Remove profile').or(role('Remove profile','link'));
   await candidates.first().waitFor({timeout:8000}).catch(error => {
     if (error?.name === 'TimeoutError') throw Error('PRIME_PROFILE_REMOVE_CONFIRM_MISSING');
     throw error;
   });
   const modal = visible(page.getByRole('dialog')).or(visible(page.getByRole('alertdialog')));
   const scoped = candidates.and(modal.locator('button, a, [role="button"], [role="link"]'));
   const confirm = await scoped.count() === 1 ? scoped : candidates;
   if (await confirm.count() !== 1) throw Error('PRIME_PROFILE_REMOVE_CONFIRM_AMBIGUOUS');
   await guard();
   if (!await confirm.isEnabled()) throw Error('PRIME_PROFILE_REMOVE_CONFIRM_DISABLED');
   try { await confirm.click({trial:true,timeout:6000}); }
   catch (error) {
     if (error?.name === 'TimeoutError') throw Error('PRIME_PROFILE_REMOVE_CONFIRM_NOT_CLICKABLE');
     throw error;
   }

   await report('profile_remove_submitting');
   await onMutation();
   try {
     await confirm.click({timeout:8000});
     await report('profile_remove_clicked');
     const next = picker().or(manage()).or(gate()).or(profileGate(name));
     await next.first().waitFor({timeout:10000});
     await authorizePinGate(name,{knownPin});
     await confirm.first().waitFor({state:'hidden',timeout:8000});
     await guard();
     if (await picker().count()) await listReady.first().waitFor({timeout:8000});
     if (await picker().count() && await checkName(name) === 0) {
       await report('profile_removed');
       return;
     }
   } catch (error) {
     if (page.isClosed()) throw Error('PRIME_CHROME_TAB_CLOSED');
     if (error?.message === 'PRIME_ACCOUNT_PIN_REQUIRED' || error?.message === 'PRIME_ACCOUNT_PIN_NOT_ACCEPTED' ||
         error?.message === 'PRIME_PROFILE_PIN_REQUIRED' || error?.message === 'PRIME_PROFILE_PIN_NOT_ACCEPTED') throw error;
     await report(error?.name === 'TimeoutError' ? 'profile_remove_confirmation_timeout' : 'profile_remove_confirmation_unavailable');
   }

   if (!readback) throw Error('PRIME_PROFILE_REMOVAL_NOT_VERIFIED');
   await report('profile_remove_readback');
   await guard();
   const response = await page.goto(readback.href,{waitUntil:'domcontentloaded',timeout:12000}).catch(() => null);
   if (!response?.ok() || new URL(page.url()).origin !== readback.origin) throw Error('PRIME_PROFILE_REMOVE_READBACK_UNAVAILABLE');
   await picker().waitFor({timeout:8000}).catch(() => { throw Error('PRIME_PROFILE_REMOVE_READBACK_UNAVAILABLE'); });
   await listReady.first().waitFor({timeout:8000}).catch(() => { throw Error('PRIME_PROFILE_REMOVE_READBACK_UNAVAILABLE'); });
   await guard();
   if (await checkName(name) !== 0) throw Error('PRIME_PROFILE_REMOVAL_NOT_VERIFIED');
   await report('profile_removed_after_readback');
 }

 async function updateNamedProfile({ name, action, pin }) {
   if (!validName(name) || !['remove','pin','unpin'].includes(action) || (action === 'pin' && !validPin(pin))) {
     throw Error('PRIME_INVALID_PROFILE_ACTION');
   }
   await guard();
   if (action === 'pin') {
     await setNewProfilePin(name,pin,{existing:true});
   } else if (action === 'unpin') {
     const readback = currentProfileListUrl();
     const allowReset = Boolean(readback && reauthenticate);
     const reset = await openProfilePinSettings(name,{allowReset});
     const knownPin = reset ? await completeTemporaryPinReset(name) : profilePin;
     const recoveredPin = await saveProfileLock(name,false,{knownPin,allowReset:allowReset && !reset});
     if (reset || recoveredPin) {
       await report('profile_lock_off_readback');
       const response = await page.goto(readback.href,{waitUntil:'domcontentloaded',timeout:12000});
       if (!response?.ok() || new URL(page.url()).origin !== readback.origin) throw Error('PRIME_PROFILE_LOCK_SAVE_NOT_VERIFIED');
       await picker().waitFor({timeout:8000});
       await openProfilePinSettings(name,{knownPin:recoveredPin || knownPin});
       if (await lockState(await profileLockControl()) !== 'false') throw Error('PRIME_PROFILE_LOCK_SAVE_NOT_VERIFIED');
       await report('profile_lock_off_verified_after_reset');
     }
   } else {
     await removeNamedProfile(name);
   }
   return { outcome: 'verified', name };
 }

 async function renameNamedProfile({name,newName}) {
   if (!validName(name) || !validName(newName) || name === newName) throw Error('PRIME_INVALID_PROFILE_ACTION');
   await guard();
   const readback = currentProfileListUrl();
   if (!readback) throw Error('PRIME_PROFILE_LIST_READBACK_UNAVAILABLE');
   if (normalize(name) !== normalize(newName) && await checkName(newName)) throw Error('PRIME_NAME_ALREADY_EXISTS');
   await editNamedProfile(name);
   const fields = visible(page.locator('input:not([type]), input[type="text"]'));
   const matches = await fields.evaluateAll((inputs,old) => inputs.flatMap((input,index) =>
     input.value.trim().normalize('NFC').toLowerCase() === old ? [index] : []),normalize(name));
   if (matches.length !== 1) throw Error('PRIME_PIN_PROFILE_EDITOR_MISMATCH');
   const input = fields.nth(matches[0]);
   const save = await control(/^Save(?: changes)?$/i);
   await input.fill(newName);
   if (await input.inputValue() !== newName) throw Error('PRIME_NAME_INPUT_MISMATCH');
   await guard();
   await save.click({trial:true,timeout:8000});
   await onMutation();
   await save.click({timeout:8000});
   const matchesSavedName = async () => {
     await picker().or(manage()).first().waitFor({timeout:8000});
     await guard();
     return (await text(newName).count()) === 1 && (await checkName(newName)) === 1 &&
       (normalize(name) === normalize(newName) || (await checkName(name)) === 0);
   };
   const verified = await matchesSavedName().catch(error => {
     if (error?.name === 'TimeoutError' && !page.isClosed()) return false;
     throw error;
   });
   if (!verified) {
     await guard();
     const response = await page.goto(readback.href,{waitUntil:'domcontentloaded',timeout:12000});
     if (!response?.ok() || !await matchesSavedName()) throw Error('PRIME_PROFILE_RENAME_NOT_VERIFIED');
   }
   await report('profile_rename_verified');
   return {outcome:'verified',name:newName};
 }

 async function openNewProfile(name, resetReadback) {
   const authorize = () => authorizePinGate(undefined,{creation:true,resetReadback});
   if (await authorize() === accountPinReset) return accountPinReset;
   if(await picker().count()&&!await chooser().count()&&!await newProfile().count()){
    if(await checkName(name))throw Error('PRIME_NAME_ALREADY_EXISTS');
    if(await role('Add new').or(role('Add new','link')).or(text('Add new')).count()){
     await (await control('Add new')).click();
     await awaitAny([chooser(),newProfile(),gate()]);
    }else{
     await (await control('Edit profile')).click();
     await awaitAny([manage(),gate()]);
    }
   }
   if (await authorize() === accountPinReset) return accountPinReset;
   if(await manage().count()&&!await chooser().count()&&!await newProfile().count()){
    if(await checkName(name))throw Error('PRIME_NAME_ALREADY_EXISTS');
    await guard();await (await control('Add new')).click();
    await awaitAny([gate(),chooser(),newProfile()]);
   }
   const choice = existingProfileChoice();
   const profileType = chooser();
   const editor = newProfileEditor();
   let createClicked = false;
   let typeConfirmed = false;
   for (let step = 0; step < 5; step++) {
     // Prime may leave the previous panel mounted while rendering the next form.
     let stage = gate().or(editor);
     if (!createClicked) stage = stage.or(choice);
     if (!typeConfirmed) stage = stage.or(profileType);
     await stage.first().waitFor({timeout:15000}).catch(() => {
       throw Error(createClicked || typeConfirmed ? 'PRIME_NEW_PROFILE_FORM_NOT_OPENED' : 'PRIME_NEW_PROFILE_SCREEN_NOT_VERIFIED');
     });
     if (await gate().count()) {
       if (await authorize() === accountPinReset) return accountPinReset;
     } else if (await editor.count()) {
       if (!await newProfile().count() || await newProfileName().count() !== 1 || await editor.count() !== 1) {
         throw Error('PRIME_NEW_PROFILE_SCREEN_NOT_VERIFIED');
       }
       await report('profile_new_form_ready');
       return false;
     } else if (!createClicked && await choice.count()) {
       if (await choice.count() !== 1 || await newProfile().count() !== 1) {
         throw Error('PRIME_NEW_PROFILE_SCREEN_NOT_VERIFIED');
       }
       await guard();
       const screen = choice.locator('xpath=ancestor::*[.//*[normalize-space(text())="Create profile"]][1]');
       await report('profile_create_new_opening');
       await (await control('Create profile',screen)).click({timeout:8000}).catch(error => {
         if (error?.name !== 'TimeoutError') throw error;
         throw Error('PRIME_CREATE_PROFILE_NOT_CLICKABLE');
       });
       createClicked = true;
       await report('profile_create_new_selected');
     } else if (!typeConfirmed && await profileType.count()) {
       await guard();
       const adult = role(/^Adult\b/i,'radio');
       if (await adult.count() !== 1) throw Error('PRIME_PROFILE_TYPE_NOT_VERIFIED');
       if (!await adult.isChecked()) throw Error('PRIME_ADULT_PROFILE_NOT_SELECTED');
       await (await control('Continue')).click({timeout:8000});
       typeConfirmed = true;
       await report('profile_adult_type_confirmed');
     }
   }
   throw Error('PRIME_NEW_PROFILE_SCREEN_NOT_VERIFIED');
 }

 async function createNamedProfile({name,approved=false,avatar=false,pin='',resumePin=false}={}){
  if(!approved||!validName(name))throw Error('PRIME_INVALID_OR_UNAPPROVED_PROFILE_NAME');
  if(pin&&!validPin(pin))throw Error('PRIME_PROFILE_PIN_INVALID');
  let submitted=false;
  let profileCreated=false;
  try{
   await guard();
   if(resumePin){
    await authorizePinGate();
    if((!await picker().count()&&!await manage().count())||await checkName(name)!==1)
     return {outcome:'review',reason:'PRIME_EXISTING_PROFILE_NOT_VERIFIED'};
    profileCreated=true;
    await setNewProfilePin(name,pin);
    return {outcome:'verified',name};
   }
   const readback = accountPinPolicy ? currentProfileListUrl() : null;
   if (await openNewProfile(name,readback) === accountPinReset) {
     const response = await page.goto(readback.href,{waitUntil:'domcontentloaded',timeout:12000});
     if (!response?.ok() || new URL(page.url()).origin !== readback.origin) throw Error('PRIME_PROFILE_LIST_READBACK_UNAVAILABLE');
     await awaitAny([picker(),manage(),gate()]);
     await guard();
     await openNewProfile(name,null);
   }
   await guard();
   if(avatar)await pickAvatar();
   const input=newProfileName();
   if(await input.count()!==1)return {outcome:'review',reason:'PRIME_NAME_FIELD_NOT_VERIFIED'};
   await input.fill(name);
   if(normalize(await input.inputValue())!==normalize(name))throw Error('PRIME_NAME_INPUT_MISMATCH');
   const save=await control('Save changes',newProfileEditor());
   await report('profile_name_ready');
   await guard();
   submitted=true;
   await onMutation();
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
 return {createNamedProfile,updateNamedProfile,inspectNamedProfile,renameNamedProfile,preparePrimaryProfile};
}
module.exports={controller,validName,validPin,isPrimePage,primeOrigin,primeProfileListUrl};
