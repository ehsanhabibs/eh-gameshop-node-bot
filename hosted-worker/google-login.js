'use strict';
// Credentials are supplied by the operator through a private Runner environment
// variable. Never persist, log, send to Telegram, or pass the entire vault to a child.
function passwordForManager(raw,manager,defaultPassword=''){
 const validPassword=value=>typeof value==='string'&&value.length>0&&value.length<=1024;
 if(typeof manager!=='string'||manager.length>254||!/^\S+@\S+\.\S+$/.test(manager))return '';
 try{
  const vault=JSON.parse(raw||'{}');
  if(!vault||Array.isArray(vault)||typeof vault!=='object')return '';
  // An explicit override, even an invalid one, never silently uses the default.
  if(Object.hasOwn(vault,manager))return validPassword(vault[manager])?vault[manager]:'';
  return validPassword(defaultPassword)?defaultPassword:'';
 }catch{return '';}
}
const googleAuth=page=>{try{return new URL(page.url()).origin==='https://accounts.google.com'}catch{return false}};
// Accept exact visible identity evidence only, never infer the account from a URL
// hint or from the identifier we previously filled. Ignore empty attributes.
function verifiedPasswordIdentity(values,manager){
 const emails=values.map(v=>String(v||'').trim().toLowerCase()).filter(v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
 return emails.length>0&&emails.every(v=>v===manager.trim().toLowerCase());
}
async function attemptGoogleSignIn(page,manager,password,{trace=()=>{},sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 const emit=code=>trace('YOUTUBE_FAMILY_LOGIN_'+code);
 const stop=code=>{emit(code);return 'MANUAL_REQUIRED';};
 if(!password)return stop('PASSWORD_NOT_CONFIGURED');
 if(!googleAuth(page))return stop('UNTRUSTED_PAGE');
 // Only the official account chooser, identifier and password screens.
 // Never operate an OTP, CAPTCHA, recovery, consent or device challenge.
 const path=()=>new URL(page.url()).pathname;
 const identifier=()=>googleAuth(page)&&/^\/(?:v3\/signin\/identifier|signin\/v2\/identifier|signin\/identifier)\/?$/.test(path());
 const passwordStep=()=>googleAuth(page)&&/^\/(?:v3\/signin\/challenge\/pwd|signin\/v2\/challenge\/pwd|signin\/challenge\/pwd)\/?$/.test(path());
 const chooser=()=>googleAuth(page)&&/^\/(?:v3\/signin\/accountchooser|signin\/v2\/accountchooser|signin\/accountchooser|AccountChooser)\/?$/i.test(path());
 const ready=async(locator,step)=>step()&&await locator.count()===1&&await locator.isEnabled();
 const waitReady=async(locator,step)=>{
  for(let i=0;i<25;i++){
   if(!step())return false;
   if(await ready(locator,step))return true;
   await sleep(200);
  }
  return false;
 };
 const identityEvidence=()=>page.locator('[data-email], #profileIdentifier, [data-profile-identifier]').filter({visible:true}).evaluateAll(nodes=>nodes.flatMap(n=>[n.getAttribute('data-email'),n.textContent?.trim()]));
 try{
  emit('ATTEMPT_STARTED');
  if(chooser()){
   const candidates=page.locator('[data-email]').filter({visible:true});
   const identities=await candidates.evaluateAll(nodes=>nodes.map(n=>String(n.getAttribute('data-email')||'').trim().toLowerCase()));
   const matches=identities.map((email,i)=>email===manager.trim().toLowerCase()?i:-1).filter(i=>i>=0);
   if(matches.length>1)return stop('CHOOSER_AMBIGUOUS');
   if(matches.length===1){
    if(!chooser())return stop('PAGE_CHANGED');
    await candidates.nth(matches[0]).click({timeout:5000});
   }else{
    const another=page.getByRole('button',{name:/^use another account$/i}).or(page.getByRole('link',{name:/^use another account$/i})).filter({visible:true});
    if(await another.count()!==1||!chooser())return stop('CHOOSER_CONTROL_UNAVAILABLE');
    await another.click({timeout:5000});
   }
   await page.waitForURL(u=>u.origin==='https://accounts.google.com'&&/\/(?:identifier|challenge\/pwd)\/?$/.test(u.pathname),{timeout:12000}).catch(()=>{});
  }
  if(identifier()){
   const email=page.locator('input[type="email"][name="identifier"], input#identifierId').filter({visible:true});
   const next=page.locator('#identifierNext button, button#identifierNext').filter({visible:true});
   if(!await waitReady(email,identifier))return stop('EMAIL_FIELD_UNAVAILABLE');
   await email.fill(manager);
   if(!await waitReady(next,identifier))return stop('EMAIL_NEXT_UNAVAILABLE');
   await next.click({timeout:5000});
   emit('EMAIL_SUBMITTED');
   // Navigation can be asynchronous. Do not evaluate the password DOM until
   // the actual official password route has appeared.
   await page.waitForURL(u=>u.origin==='https://accounts.google.com'&&/^\/(?:v3\/signin\/challenge\/pwd|signin\/v2\/challenge\/pwd|signin\/challenge\/pwd)\/?$/.test(u.pathname),{timeout:12000}).catch(()=>{});
  }
  if(!passwordStep())return stop('MANUAL_STEP_OR_UNEXPECTED_PAGE');
  emit('PASSWORD_PAGE');
  const field=page.locator('input[type="password"][name="Passwd"]').filter({visible:true});
  if(!await waitReady(field,passwordStep))return stop('PASSWORD_FIELD_UNAVAILABLE');
  emit('PASSWORD_FIELD_READY');
  const submit=page.locator('#passwordNext button, button#passwordNext').filter({visible:true});
  if(!await waitReady(submit,passwordStep))return stop('PASSWORD_NEXT_UNAVAILABLE');
  // Account headers may appear after the password input. Require positive
  // visible exact-email evidence, and fail closed on conflicting identities.
  let verified=false;
  for(let i=0;i<25;i++){
   if(!passwordStep())return stop('PAGE_CHANGED');
   const values=await identityEvidence();
   const emails=values.map(v=>String(v||'').trim().toLowerCase()).filter(v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
   if(emails.some(v=>v!==manager.trim().toLowerCase()))return stop('ACCOUNT_IDENTITY_MISMATCH');
   if(verifiedPasswordIdentity(values,manager)){verified=true;break;}
   await sleep(200);
  }
  if(!verified)return stop('ACCOUNT_IDENTITY_UNAVAILABLE');
  emit('ACCOUNT_IDENTITY_VERIFIED');
  if(!await ready(field,passwordStep)||!await ready(submit,passwordStep)||!verifiedPasswordIdentity(await identityEvidence(),manager)||!passwordStep())return stop('PASSWORD_PAGE_CHANGED');
  await field.fill(password);
  if(!passwordStep()||!verifiedPasswordIdentity(await identityEvidence(),manager)||!await ready(submit,passwordStep))return stop('PASSWORD_PAGE_CHANGED');
  await submit.click({timeout:5000});
  emit('PASSWORD_SUBMITTED');
  return 'SUBMITTED';
 }catch{return stop('CONTROL_ERROR');}
}
// Use ordinary Google account entry in a separate tab. If ServiceLogin
// returns an already signed-in, different account, open Google's AddSession
// entry once. Never sign out, clear cookies, or retry a security challenge.
async function openGoogleAccountEntry(context,manager,returnUrl,verify,{trace=()=>{}}={}){
 const target=new URL(returnUrl);
 if(target.origin!=='https://myaccount.google.com'||target.pathname!=='/family/details'||target.searchParams.get('authuser')!==manager)return null;
 for(const entry of ['/ServiceLogin','/AddSession']){
  const url=new URL(entry,'https://accounts.google.com');
  url.searchParams.set('continue',target.href);
  url.searchParams.set('login_hint',manager);
  let page,keep=false,tryAnother=false;
  try{
   page=await context.newPage();
   trace(entry==='/AddSession'?'YOUTUBE_FAMILY_LOGIN_ADD_ACCOUNT_OPENING':'YOUTUBE_FAMILY_LOGIN_ENTRY_OPENING');
   await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:25000});
   const destination=new URL(page.url());
   if(destination.origin==='https://accounts.google.com'){
    keep=true;trace('YOUTUBE_FAMILY_LOGIN_PAGE_OPENED');return page;
   }
   if(['https://myaccount.google.com','https://families.google.com'].includes(destination.origin)){
    if(await verify(page,manager)){keep=true;trace('YOUTUBE_FAMILY_ACCOUNT_RESTORED');return page;}
    tryAnother=true;trace('YOUTUBE_FAMILY_LOGIN_RETURNED_OTHER_ACCOUNT');
   }else trace('YOUTUBE_FAMILY_LOGIN_ENTRY_UNEXPECTED_DESTINATION');
  }catch{trace('YOUTUBE_FAMILY_LOGIN_ENTRY_UNAVAILABLE');}
  finally{if(page&&!keep)await page.close().catch(()=>{});}
  if(!tryAnother)break;
 }
 return null;
}
module.exports={passwordForManager,attemptGoogleSignIn,verifiedPasswordIdentity,openGoogleAccountEntry};
