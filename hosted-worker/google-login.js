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
async function attemptGoogleSignIn(page,manager,password){
 if(!password||!googleAuth(page))return 'MANUAL_REQUIRED';
 // Only the official account chooser, identifier and password screens.
 // Never operate an OTP, CAPTCHA, recovery, consent or device challenge.
 const path=()=>new URL(page.url()).pathname;
 const identifier=()=>googleAuth(page)&&/^\/(?:v3\/signin\/identifier|signin\/v2\/identifier|signin\/identifier)\/?$/.test(path());
 const passwordStep=()=>googleAuth(page)&&/^\/(?:v3\/signin\/challenge\/pwd|signin\/v2\/challenge\/pwd|signin\/challenge\/pwd)\/?$/.test(path());
 const chooser=()=>googleAuth(page)&&/^\/(?:v3\/signin\/accountchooser|signin\/v2\/accountchooser|signin\/accountchooser|AccountChooser)\/?$/i.test(path());
 try{
  if(chooser()){
   const candidates=page.locator('[data-email]').filter({visible:true});
   const identities=await candidates.evaluateAll(nodes=>nodes.map(n=>String(n.getAttribute('data-email')||'').trim().toLowerCase()));
   const matches=identities.map((email,i)=>email===manager?i:-1).filter(i=>i>=0);
   if(matches.length>1)return 'MANUAL_REQUIRED';
   if(matches.length===1){
    if(!chooser())return 'MANUAL_REQUIRED';
    await candidates.nth(matches[0]).click({timeout:5000});
   }else{
    const another=page.getByRole('button',{name:/^use another account$/i}).or(page.getByRole('link',{name:/^use another account$/i})).filter({visible:true});
    if(await another.count()!==1||!chooser())return 'MANUAL_REQUIRED';
    await another.click({timeout:5000});
   }
   await page.waitForURL(u=>u.origin==='https://accounts.google.com'&&/\/(?:identifier|challenge\/pwd)\/?$/.test(u.pathname),{timeout:12000}).catch(()=>{});
  }
  if(identifier()){
   const email=page.locator('input[type="email"][name="identifier"], input#identifierId').filter({visible:true});
   const next=page.locator('#identifierNext button, button#identifierNext').filter({visible:true});
   if(await email.count()!==1||await next.count()!==1||!identifier())return 'MANUAL_REQUIRED';
   await email.fill(manager);
   if(!identifier())return 'MANUAL_REQUIRED';
   await next.click({timeout:5000});
  }else if(!passwordStep())return 'MANUAL_REQUIRED';
  const field=page.locator('input[type="password"][name="Passwd"]').filter({visible:true});
  await field.waitFor({timeout:12000}).catch(()=>{});
  if(!passwordStep()||await field.count()!==1)return 'MANUAL_REQUIRED';
  // Google visibly identifies the exact account before we enter its secret.
  const identity=page.locator('[data-email]').filter({visible:true});
  const matching=await identity.evaluateAll(nodes=>nodes.map(n=>String(n.getAttribute('data-email')||'').trim().toLowerCase()));
  if(matching.length===0||matching.some(x=>x!==manager))return 'MANUAL_REQUIRED';
  const submit=page.locator('#passwordNext button, button#passwordNext').filter({visible:true});
  if(await submit.count()!==1||!passwordStep())return 'MANUAL_REQUIRED';
  await field.fill(password);
  if(!passwordStep())return 'MANUAL_REQUIRED';
  await submit.click({timeout:5000});
  return 'SUBMITTED';
 }catch{return 'MANUAL_REQUIRED';}
}
module.exports={passwordForManager,attemptGoogleSignIn};
