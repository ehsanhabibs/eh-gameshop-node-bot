'use strict';
function decideLogin(s){
 if(s.email>1||s.password>1)return 'AMBIGUOUS';
 if(s.password===1)return 'PASSWORD';
 if(s.email===1){
  if(!s.emailEntered)return 'EMAIL';
  if(s.passwordMode>1||s.continueCount>1)return 'AMBIGUOUS';
  if(s.passwordMode===1)return 'PASSWORD_MODE';
  return s.continueCount===1?'CONTINUE':'WAIT';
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
 const acted=new Set();let emailEntered=false,lastObservation='';
 const deadline=Date.now()+45000;
 while(Date.now()<deadline){
  await check();
  const controls={CONTINUE:role(page,/^continue$/i),LOGIN:role(page,/^(?:log|sign)\s*in$/i),PASSWORD_MODE:role(page,/^(?:log|sign)\s*in with (?:a |your )?password$/i)};
  const [email,password,continueCount,login,passwordMode]=await Promise.all([count(users),count(passwords),count(controls.CONTINUE),count(controls.LOGIN),count(controls.PASSWORD_MODE)]);
  const action=decideLogin({email,password,continueCount,login,passwordMode,emailEntered});
  if(action!==lastObservation){trace('CR_LOGIN_STATE_'+action);lastObservation=action;}
  if(action==='AMBIGUOUS')throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
  const actionKey=action==='CONTINUE'&&emailEntered?'EMAIL_CONTINUE':action;
  if(action==='WAIT'||acted.has(actionKey)){await delay(300);continue;}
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
   if(typeof passwords.inputValue==='function'&&await read(passwords.inputValue())!==credentials.password)throw Error('CRUNCHYROLL_LOGIN_PASSWORD_FIELD_MISMATCH');
   if(email===1&&typeof users.inputValue==='function'&&await read(users.inputValue())!==credentials.email)throw Error('CRUNCHYROLL_LOGIN_IDENTITY_UNCONFIRMED');
   if(typeof passwords.blur==='function')await passwords.blur();
   await check();trace('CR_LOGIN_STEP_PASSWORD_FILLED');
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
    else if(hasForm&&await count(native)===1){
      const namedAsLogin=await read(native.evaluate(el=>/^(?:log|sign)\s*in(?: with (?:a |your )?password)?$/i.test(String(el.innerText||el.value||el.getAttribute('aria-label')||'').trim())));
      if(namedAsLogin)submit=native;
    }
    if(submit&&await submit.isEnabled().catch(()=>false))break;
    submit=undefined;await delay(250);
   }
   if(!submit)throw Error('CRUNCHYROLL_LOGIN_SUBMIT_MISSING');
   if(!await safeControl(submit))throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
   await submit.click({trial:true,timeout:6000});await check();
   await beforeSubmit();await check();
   trace('CR_LOGIN_STEP_SUBMIT');
   await submit.click({timeout:5000});trace('CR_LOGIN_STEP_SUBMITTED');return;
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
  acted.add(actionKey);trace('CR_LOGIN_STEP_'+actionKey);
  await delay(300);
 }
 throw Error('CRUNCHYROLL_LOGIN_STEP_UNRESOLVED');
}
function hasLoginContext(url,knownLogin){
 return knownLogin(url)&&(url.origin==='https://www.crunchyroll.com'||Boolean(url.searchParams.get('return_url'))||Boolean(url.searchParams.get('returnUrl')));
}
function chooseHomeLogin(candidates){
 const trusted=candidates.filter(c=>c.safe===true);
 if(trusted.length===1)return trusted[0].index;
 const header=trusted.filter(c=>c.header===true);
 if(header.length===1)return header[0].index;
 const group=header.length?header:trusted;
 if(group.length>1&&group[0].href&&group.every(c=>c.href===group[0].href))return group[0].index;
 return -1;
}
// Reuse a recognized first-party screen, never manufacture SSO return context.
async function activeLoginForm(page,read){
 if(typeof page.locator!=='function')return false;
 const users=page.locator('input[type="email"], input[autocomplete="username"], input[name="email"]').filter({visible:true});
 const passwords=page.locator('input[type="password"]').filter({visible:true});
 const [email,password]=await Promise.all([read(users.count()),read(passwords.count())]);
 return email<=1&&password<=1&&(email===1||password===1);
}
async function enterLogin(page,{knownLogin,verification,read,delay,fresh=false,trace=()=>{}}){
 const check=async()=>{if(await verification())throw Error('VERIFICATION_REQUIRED');const url=new URL(page.url());if(!['https://www.crunchyroll.com','https://sso.crunchyroll.com'].includes(url.origin))throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');return url;};
 let url=await check();
 if(!fresh&&hasLoginContext(url,knownLogin)){trace('CR_LOGIN_STEP_CONTEXT_REUSED');return;}
 if(!fresh&&knownLogin(url)){
  // SSO may already have a usable form even when there is no query parameter.
  for(let i=0;i<8;i++){
   url=await check();
   if(hasLoginContext(url,knownLogin)){trace('CR_LOGIN_STEP_CONTEXT_REUSED');return;}
   if(!knownLogin(url))break;
   if(await activeLoginForm(page,read)){trace('CR_LOGIN_STEP_FORM_REUSED');return;}
   await delay(300);
  }
 }
 trace('CR_LOGIN_STEP_OPEN_HOME');
 await page.goto('https://www.crunchyroll.com/',{waitUntil:'domcontentloaded',timeout:20000});
 let dismissed=false,clicked=false,direct=false;
 let deadline=Date.now()+20000;
 while(Date.now()<deadline){
  url=await check();
  if(knownLogin(url)){
   if(hasLoginContext(url,knownLogin)||await activeLoginForm(page,read)){trace('CR_LOGIN_STEP_CONTEXT_READY');return;}
   await delay(300);continue;
  }
  if(url.origin!=='https://www.crunchyroll.com')throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
  const visible=l=>l.filter({visible:true});
  const notice=visible(page.getByText(/please be alert to potential phishing attempts/i));
  const noticeCount=await read(notice.count());
  if(noticeCount){
   const next=visible(page.getByRole('button',{name:/^continue$/i}));
   if(noticeCount===1&&!dismissed&&await read(next.count())===1){
    await check();await next.click({timeout:5000});dismissed=true;trace('CR_LOGIN_STEP_CONTINUE');
   }
  }else if(!clicked){
   const login=visible(page.getByRole('button',{name:/^(?:log|sign)\s*in$/i}).or(page.getByRole('link',{name:/^(?:log|sign)\s*in$/i})));
   const n=await read(login.count());
   if(n>0){
    let target=login;
    if(n>1){
     const choices=await read(login.evaluateAll(nodes=>nodes.map((el,index)=>{
      const href=el.getAttribute('href');
      let destination='';
      try{if(href){const url=new URL(href,location.href);
       if(['https://www.crunchyroll.com','https://sso.crunchyroll.com'].includes(url.origin)&&/\/(?:login|signin|authorize)(?:\/|$)/i.test(url.pathname))destination=url.href;
      }}catch{}
      return {index,header:Boolean(el.closest('header,[role="banner"],nav,[role="navigation"]')),href:destination,
       safe:!el.disabled&&el.getAttribute('aria-disabled')!=='true'&&(href?Boolean(destination):el.tagName==='BUTTON'&&(!el.form||el.type==='button'))};
     })));
     const selected=chooseHomeLogin(choices);
     if(selected<0)throw Error('CRUNCHYROLL_HOME_LOGIN_AMBIGUOUS');
     target=login.nth(selected);
     trace('CR_LOGIN_STEP_HOME_CONTROL_SELECTED');
    }
    const safe=await read(target.evaluate(el=>!el.href||['https://www.crunchyroll.com','https://sso.crunchyroll.com'].includes(new URL(el.href,location.href).origin)));
    if(!safe)throw Error('CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
    await check();await target.click({timeout:5000});clicked=true;trace('CR_LOGIN_STEP_HOME_LOGIN');
   }
  }
  await delay(300);
  // Only if the home page has no recognized action, try the official web login URL once.
  // The same first-party origin, form, identity and verification checks still apply.
  if(Date.now()>=deadline&&!direct&&!clicked&&!noticeCount){
   direct=true;trace('CR_LOGIN_STEP_OFFICIAL_LOGIN');
   await check();
   await page.goto('https://www.crunchyroll.com/login',{waitUntil:'domcontentloaded',timeout:20000});
   deadline=Date.now()+15000;
  }
 }
 throw Error(direct?'CRUNCHYROLL_LOGIN_FORM_MISSING':clicked?'CRUNCHYROLL_LOGIN_NAVIGATION_TIMEOUT':'CRUNCHYROLL_HOME_LOGIN_MISSING');
}
function classifyLoginFailure(text){
 const message=String(text||'');
 if(/\b(?:incorrect|invalid|wrong)\s+(?:email(?: address)?(?:\s+or\s+password)?|password|credentials)\b|(?:email|password|credentials)\s+(?:is|are)\s+(?:incorrect|invalid|wrong)|(?:email|password)\s+does not match/i.test(message))return 'CRUNCHYROLL_LOGIN_CREDENTIALS_REJECTED';
 if(/too many (?:login|sign.in|failed|attempts)|try again later|rate limit/i.test(message))return 'CRUNCHYROLL_LOGIN_RATE_LIMITED';
 if(/(?:account (?:is |has been )?(?:locked|suspended|disabled)|account not found)/i.test(message))return 'CRUNCHYROLL_LOGIN_ACCOUNT_UNAVAILABLE';
 if(/(?:something went wrong|unable to (?:log|sign) in|service unavailable|unexpected error)/i.test(message))return 'CRUNCHYROLL_LOGIN_SITE_ERROR';
 return '';
}
function watchAuthNetwork(page,trace=()=>{}){
 const seen=new Set(),statuses=[];let failed=false,armed=false,requests=0;
 const relevant=req=>{try{
  const u=new URL(req.url());
  return ['https://www.crunchyroll.com','https://sso.crunchyroll.com','https://api.crunchyroll.com','https://beta-api.crunchyroll.com'].includes(u.origin)
    && req.method()==='POST'&&/(?:^|\/)(?:login|signin|auth|oauth|token|authorize|session)(?:\/|$)/i.test(u.pathname);
 }catch{return false}};
 const onRequest=req=>{if(armed&&relevant(req)&&seen.size<20&&!seen.has(req)){seen.add(req);requests++;trace('CR_LOGIN_NETWORK_REQUEST');}};
 const onResponse=res=>{if(armed&&seen.has(res.request())){const n=res.status();if(Number.isInteger(n)&&n>=100&&n<=599){statuses.push(n);trace('CR_LOGIN_NETWORK_HTTP_'+n);}}};
 const onFailed=req=>{if(armed&&seen.has(req)){failed=true;trace('CR_LOGIN_NETWORK_FAILED');}};
 page.on('request',onRequest);page.on('response',onResponse);page.on('requestfailed',onFailed);
 return {arm(){armed=true;},finish(){page.off('request',onRequest);page.off('response',onResponse);page.off('requestfailed',onFailed);},
  failure(){if(statuses.includes(429))return 'CRUNCHYROLL_LOGIN_RATE_LIMITED';
   if(statuses.includes(403))return 'CRUNCHYROLL_LOGIN_ACCESS_DENIED';
   if(statuses.some(s=>s===400||s===401||s===422))return 'CRUNCHYROLL_LOGIN_HTTP_REJECTED';
   if(statuses.some(s=>s>=500))return 'CRUNCHYROLL_LOGIN_SITE_ERROR';
   if(failed)return 'CRUNCHYROLL_LOGIN_NETWORK_FAILED';
   if(!requests){trace('CR_LOGIN_NETWORK_NOT_OBSERVED');return 'CRUNCHYROLL_LOGIN_REQUEST_NOT_OBSERVED';}
   return 'CRUNCHYROLL_LOGIN_REDIRECT_TIMEOUT';
  }};
}
module.exports={decideLogin,adaptiveSignIn,hasLoginContext,enterLogin,classifyLoginFailure,watchAuthNetwork,chooseHomeLogin,activeLoginForm};
