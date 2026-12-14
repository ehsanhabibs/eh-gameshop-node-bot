'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const catalog=require('../lib/catalog-stock');
const fs=require('node:fs');
const path=require('node:path');
const products=[
 {id:'a',name:'Canva Pro',price:120,package:'30 Days'},
 {id:'b',name:'Spotify',price:100},
 {id:'c',name:'Amazon Prime',price:80},
 {id:'d',name:'Netflix',price:150},
 {id:'e',name:'NordVPN 7 Days',brandId:'nord',price:120},
 {id:'f',name:'Archived App',price:60,active:false},
 {id:'g',name:'YouTube Premium',price:120},
 {id:'h',name:'Free Fire Top-up',price:80}
];
test('active extra catalog products appear in stock and reseller selectors without mixing special services',()=>{
 assert.deepEqual(catalog.stockProducts(products).map(p=>p.id),['a','b']);
 assert.deepEqual(catalog.extraProducts(products).map(p=>p.id),['a','b']);
 assert.equal(catalog.shopKey(products[4]),3);
});
test('selection reference is stable after list changes and cannot select an archived product',()=>{
 const ref=catalog.token(products[0]);
 assert.match(ref,/^[a-f0-9]{24}$/);
 assert.equal(catalog.resolve(catalog.extraProducts([...products].reverse()),ref).id,'a');
 assert.equal(catalog.resolve(catalog.extraProducts(products.map(p=>p.id==='a'?{...p,active:false}:p)),ref),null);
 assert.equal(catalog.resolve([{...products[0]},{...products[0]}],ref),null);
 assert.equal(catalog.token({name:'বাংলা'.repeat(20)}).length,24);
});
test('additional products paginate and validate new catalog records',()=>{
 const rows=Array.from({length:19},(_,id)=>({id}));
 assert.equal(catalog.page(rows,0).rows.length,8);
 assert.equal(catalog.page(rows,9).rows.length,3);
 assert.equal(catalog.page(rows,9).current,2);
 assert.equal(catalog.page([],0).pages,1);
 assert.deepEqual(catalog.parseNewProduct('Canva Pro | 120 | 30'),{name:'Canva Pro',price:120,durationDays:30,category:'Other',package:'1 Month',fulfillmentType:'account',active:true,description:'',logo:''});
 for(const input of ['App | 0 | 30','App | 10 | 0','App | 10 | 1.5','VPN | 50 | 30','YouTube | 50 | 30','App | 10 | 30 | unexpected'])assert.throws(()=>catalog.parseNewProduct(input));
});
test('catalog actions are connected to stock save, price validation and reseller order confirmation',()=>{
 const index=fs.readFileSync(path.join(__dirname,'../index.js'),'utf8');
 const reseller=fs.readFileSync(path.join(__dirname,'../reseller-system.js'),'utf8');
 assert.ok(index.includes('stockcatalogpick:'));
 assert.ok(index.includes('catalogStock.stockProducts(data.products)'));
 assert.ok(index.includes('return startStockAddFlow(ctx,p.name,ctx.match[1])'));
 assert.ok(index.includes("bot.command('addproduct'"));
 assert.ok(index.includes('if((flow.catalogRef||flow.vpnPlanId)&&(!selectedPlan||selectedPlan.name!==flow.product))'));
 assert.ok(reseller.includes('rs:extrapick:'));
 assert.ok(reseller.includes('catalogStock.extraProducts(getCatalog())'));
 assert.ok(reseller.includes('quotedUnit:f.quotedUnit'));
 assert.ok(index.includes('if(catalogRef)'));
});
