'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),t=require('../lib/topup-catalog');
const html=fs.readFileSync(path.join(__dirname,'..','Public','portal.html'),'utf8');
const data={settings:{freeFirePackages:[{id:'w',name:'Weekly Membership',price:160,active:true},{id:'m',name:'Monthly Membership',price:770,active:true},{id:'d',name:'480',category:'Diamond',quantity:480,unit:'Diamond',price:320,active:true}]}};
test('actual shop renderer shows all live package names/prices and direct checkout buttons',()=>{
 const src=html.slice(html.indexOf('function topupShopHtml('),html.indexOf('async function freeFireBuy('));
 const render=new Function('esc',src+';return topupShopHtml;')(String);
 const output=render(t.customerGroups(data));
 for(const [id,name,price] of [['w','Weekly Membership',160],['m','Monthly Membership',770],['d','480',320]]){assert.ok(output.includes(name));assert.ok(output.includes('৳'+price));assert.ok(output.includes('data-ff-package="'+id+'"'));}
 assert.match(html,/data-ff-package.*freeFireBuy\(b\.dataset\.ffPackage\)/);
});
test('actual checkout renderer selects the package clicked in shop',async()=>{
 const src=html.slice(html.indexOf('async function freeFireBuy('),html.indexOf('async function topupStudio('));
 let output='',selected='m',requested='',called=0;
 const button={disabled:true},form={querySelector:()=>button},selection={textContent:''};
 const el={ffBuy:form,ffRefresh:{},ffSelection:selection};
 const mockApi=async(url)=>{requested=url;called++;return {items:t.customerGroups(data).flatMap(g=>g.items),groups:t.customerGroups(data)}};
 const run=new Function('api','panel','$','esc','FormData','msg','orders',src+';return freeFireBuy;')(mockApi,(_,body)=>{output=body},id=>el[id],String,class{get(k){return k==='packageId'?selected:'123456789'}},()=>{},()=>{});
 await run('m');assert.equal(requested,'/api/freefire/packages');assert.equal(called,1);assert.match(output,/value="m" checked required/);assert.equal(button.disabled,false);assert.equal(selection.textContent,'Monthly Membership · ৳770');
});
