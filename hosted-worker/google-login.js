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
 // Only the official identifier and password steps. Never operate an OTP,
 // CAPTCHA, recovery, consent, device challenge or account chooser.
 const path=()=>new URL(page.url()).pathname;
 const identifier=()=>googleAuth(page)&&/^\/(?:v3\/signin\/identifier|signin\/v2\/identifier|signin\/identifier)\/?$/.test(path());
 const passwordStep=()=>googleAuth(page)&&/^\/(?:v3\/signin\/challenge\/pwd|signin\/v2\/challenge\/pwd|signin\/challenge\/pwd)\/?$/.test(path());
 if(!identifier())return 'MANUAL_REQUIRED';
 try{
  const email=page.locator('input[type="email"][name="identifier"], input#identifierId').filter({visible:true});
  const next=page.locator('#identifierNext button, button#identifierNext').filter({visible:true});
  if(await email.count()!==1||await next.count()!==1||!identifier())return 'MANUAL_REQUIRED';
  await email.fill(manager);
  if(!identifier())return 'MANUAL_REQUIRED';
  await next.click({timeout:5000});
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
