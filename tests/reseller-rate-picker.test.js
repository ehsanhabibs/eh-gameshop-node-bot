'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {tierPrice}=require('../reseller-system');
test('special rates override tier and base only for the selected reseller and exact catalogue key',()=>{
 const a={tier:'Rate 1',tierPrices:{'Rate 1':{'Amazon Prime':70}},specialPrices:{'Amazon Prime':50}},b={tier:'Rate 1'};
 assert.equal(tierPrice(a,'Amazon Prime',80),50);assert.equal(tierPrice(b,'Amazon Prime',70),70);assert.equal(tierPrice(a,'Crunchyroll',70),70);
 delete a.specialPrices['Amazon Prime'];assert.equal(tierPrice(a,'Amazon Prime',80),70);
});
test('registration and reseller profile expose rate picker with exact product key and admin guard',()=>{
 const s=fs.readFileSync(path.join(__dirname,'..','reseller-system.js'),'utf8');
 assert.ok(s.includes('creditAuthorized:false'));assert.ok(s.includes('SET SPECIAL RATES'));assert.ok(s.includes('function rateProducts()'));
 assert.ok(s.includes('f.product=p.name'));assert.ok(s.includes('Object.defineProperty(updated,p.name'));
 assert.ok(s.includes('await saveData({strict:true})'));assert.ok(s.includes('Future orders only. Existing orders and due unchanged.'));
 assert.ok(s.includes("if(!await adminOnly(ctx)||ctx.chat?.type!=='private')"));
});
