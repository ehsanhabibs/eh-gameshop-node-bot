'use strict';
// Read actual profile data from the operator's own authenticated Chrome.
// No bot API, credentials, PIN guessing or profile mutations.
const { chromium }=require('playwright');
const {controller}=require('../scripts/crunchyroll-worker');
const {recycledSnapshot}=require('./cr-scan-memory');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const origin='https://www.crunchyroll.com';
const expected=(process.argv[2]||'').trim().toLowerCase();
const unlocked=(process.argv[3]||'').trim();
(async()=>{
 if(!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(expected)||expected.length>254||unlocked.length>60)throw Error('INVALID_ACCOUNT');
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9222',{timeout:15000});
 const contexts=browser.contexts();
 if(contexts.length!==1)throw Error('CHROME_CONTEXT_AMBIGUOUS');
 const context=contexts[0];
 let page;
 try{
  const snapshot=await recycledSnapshot(expected,async(kind,name,index)=>{
   if(page&&!page.isClosed())await page.close({runBeforeUnload:false});
   page=await context.newPage();
   page.setDefaultTimeout(12000);
   await wait(900);
   const session=controller(page);
   return session.scanRead(kind,name,index,async()=>{
    if(!unlocked||!await session.selectUnlockedProfile([unlocked]))throw Error('SELECT_UNLOCKED_PROFILE_MANUALLY');
    return session.accountEmail();
   });
  });
  process.stdout.write('\nLAB_SCAN_RESULT '+JSON.stringify({email:snapshot.email,profiles:snapshot.profiles.map(({name,primary})=>({name,primary}))})+'\n');
 }finally{if(page&&!page.isClosed())await page.close().catch(()=>{});}
})().then(()=>process.exit(0),error=>{
 const code=/^[A-Z][A-Z0-9_]{1,60}$/.test(error?.message||'')?error.message:'SCAN_BROWSER_UNAVAILABLE';
 process.stdout.write('\nLAB_SCAN_ERROR '+code+'\n');process.exit(1);
});
