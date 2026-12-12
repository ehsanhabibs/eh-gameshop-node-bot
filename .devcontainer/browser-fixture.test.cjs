'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require('../hosted-worker/node_modules/playwright');
const {readScanEmail}=require('../hosted-worker/cr-scan-memory');
test('headed Chromium local profile selection recovery',async()=>{
 const browser=await chromium.launch({headless:false});
 try{
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:8080/fixture');
  const read=async()=>{
   if(await page.locator('#pick').isVisible())throw Error('CRUNCHYROLL_PROFILE_SELECTION_REQUIRED');
   return await page.locator('#email').innerText();
  };
  const email=await readScanEmail(read,async()=>{await page.locator('#pick').click();return await read();});
  assert.equal(email,'fixture@example.test');
 }finally{await browser.close();}
});
