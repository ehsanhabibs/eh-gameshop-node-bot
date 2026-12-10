'use strict';
function decideLogin(s){
 if(s.email>1||s.password>1)return 'AMBIGUOUS';
 if(s.password===1)return 'PASSWORD';
 if(s.email===1){
  if(!s.emailEntered)return 'EMAIL';
  return s.passwordMode===1?'PASSWORD_MODE':s.passwordMode>1?'AMBIGUOUS':'WAIT';
 }
 if(s.passwordMode===1&&s.emailEntered)return 'PASSWORD_MODE';
 if(s.login===1)return 'LOGIN';
 if(s.login>1||s.continueCount>1)return 'AMBIGUOUS';
 return s.continueCount===1?'CONTINUE':'WAIT';
}
async function adaptiveSignIn(page,credentials,{allowed,verification,read,delay,beforeSubmit=()=>{},trace=()=>{}}){
 const check=async()=>{
  if(await verification())throw Error('VERIFICATION_REQUIRED');
  if(!allowed(new URL(page.url())))throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
 };
 const count=l=>read(l.count());
 const visible=l=>l.filter({visible:true});
 const role=(scope,name)=>visible(scope.getByRole('button',{name}).or(scope.getByRole('link',{name})));
 const userSelector='input[type="email"], input[autocomplete="username"], input[name="email"]';
 const users=visible(page.locator(userSelector)),passwords=visible(page.locator('input[type="password"]'));
 const safeField=field=>read(field.evaluate(el=>!el.form||['https://www.crunchyroll.com','https://sso.crunchyroll.com'].includes(new URL(el.form.action,location.href).origin)));
 const safeControl=control=>read(control.evaluate(el=>{
  const trusted=u=>['https://www.crunchyroll.com','https://sso.crunchyroll.com'].includes(new URL(u,location.href).origin);
  return (!el.href||trusted(el.href))&&(!el.form||trusted(el.form.action))&&(!el.hasAttribute('formaction')||trusted(el.getAttribute('formaction')));
 }));
 const acted=new Set();let emailEntered=false;
 const deadline=Date.now()+45000;
 while(Date.now()<deadline){
  await check();
  const controls={CONTINUE:role(page,/^continue$/i),LOGIN:role(page,/^(?:log|sign)\s*in$/i),PASSWORD_MODE:role(page,/^(?:log|sign)\s*in with (?:a |your )?password$/i)};
  const [email,password,continueCount,login,passwordMode]=await Promise.all([count(users),count(passwords),count(controls.CONTINUE),count(controls.LOGIN),count(controls.PASSWORD_MODE)]);
  const action=decideLogin({email,password,continueCount,login,passwordMode,emailEntered});
  if(action==='AMBIGUOUS')throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
  if(action==='WAIT'||acted.has(action)){await delay(300);continue;}
  if(action==='PASSWORD'){
   if(!await safeField(passwords))throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
   if(email===1){
    if(!await safeField(users))throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
    const paired=await read(passwords.evaluate((el,selector)=>{
     const matches=[...document.querySelectorAll(selector)].filter(x=>x.getClientRects().length>0&&getComputedStyle(x).visibility!=='hidden');
     return matches.length===1&&(!el.form||matches[0].form===el.form);
    },userSelector));
    if(!paired)throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
    await check();await users.fill(credentials.email);emailEntered=true;
   }else{
    const addresses=await read(page.locator('body').evaluate(el=>[...new Set((el.innerText||'').toLowerCase().match(/[a-z0-9.!#$%&'*+/=?^_~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g)||[])]));
    const expected=credentials.email.toLowerCase();
    if(addresses.length&&(!addresses.includes(expected)||addresses.some(x=>x!==expected)))throw Error('CRUNCHYROLL_LOGIN_IDENTITY_UNCONFIRMED');
    if(!emailEntered&&!addresses.includes(expected))throw Error('CRUNCHYROLL_LOGIN_IDENTITY_UNCONFIRMED');
   }
   await check();await passwords.fill(credentials.password);
   const form=page.locator('form').filter({has:passwords});
   const hasForm=await count(form)===1,scope=hasForm?form:page;
   const semantic=visible(scope.getByRole('button',{name:/^(?:log|sign)\s*in(?: with (?:a |your )?password)?$/i}).or(scope.locator('button[data-t="login-button"], button[data-testid="login-button"], button[data-t="signin-button"]')));
   const native=visible(form.locator('button[type="submit"], input[type="submit"], button:not([type])'));
   let submit;
   const waitUntil=Date.now()+10000;
   while(Date.now()<waitUntil){
    await check();
    const n=await count(semantic);
    if(n>1)throw Error('CRUNCHYROLL_LOGIN_SUBMIT_AMBIGUOUS');
    if(n===1)submit=semantic;
    else if(hasForm&&await count(native)===1)submit=native;
    if(submit&&await submit.isEnabled().catch(()=>false))break;
    submit=undefined;await delay(250);
   }
   if(!submit)throw Error('CRUNCHYROLL_LOGIN_SUBMIT_MISSING');
   if(!await safeControl(submit))throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
   await submit.click({trial:true,timeout:6000});await check();
   await beforeSubmit();await check();
   trace('CR_LOGIN_STEP_SUBMIT');
   await submit.click({timeout:5000});return;
  }
  await check();
  if(action==='EMAIL'){
   if(!await safeField(users))throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
   await users.fill(credentials.email);emailEntered=true;
  }else{
   const control=controls[action];
   if(!control||await count(control)!==1||!await safeControl(control))throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
   await control.click({timeout:5000});
  }
  acted.add(action);trace('CR_LOGIN_STEP_'+action);
  await delay(300);
 }
 throw Error('CRUNCHYROLL_LOGIN_STEP_UNRESOLVED');
}
module.exports={decideLogin,adaptiveSignIn};
