'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {apiUrl,adminSet,createHandler,validateWidget,widgetHTML}=require('./lab');
test('only Test API endpoint',()=>assert.equal(apiUrl('123:dummy','getMe'),'https://api.telegram.org/bot123:dummy/test/getMe'));
test('all widget demos fit limits',()=>{for(const html of Object.values(widgetHTML))validateWidget(html);});
test('UID works without admin; demos require admin; all seven commands route',async()=>{
 const calls=[],api=async(method,body)=>calls.push({method,body});
 const h=createHandler(api,adminSet('42'));
 const msg=(text,id)=>({message:{text,chat:{type:'private',id},from:{id}}});
 await h(msg('/myid',5));assert.match(calls.at(-1).body.text,/User ID: 5/);
 await h(msg('/widgetdemo',5));assert.match(calls.at(-1).body.text,/Admin only/);
 for(const command of ['widgetdemo','colordemo','gradientdemo','animationdemo','richdemo','keyboarddemo','diffdemo'])await h(msg('/'+command,42));
 assert.equal(calls.filter(x=>x.method==='sendWidget').length,4);
 assert.equal(calls.filter(x=>x.method==='sendRichMessage').length,1);
 assert.ok(calls.some(x=>x.body.reply_markup?.keyboard));
});
test('basic widget diagnostic after full refusal',async()=>{
 const calls=[];let sends=0;
 const h=createHandler(async(method,body)=>{calls.push({method,body});if(method==='sendWidget'&&++sends===1)throw Error('400 — TEST');},adminSet('42'));
 await h({message:{text:'/widgetdemo',chat:{type:'private',id:42},from:{id:42}}});
 assert.equal(sends,2);assert.match(calls.at(-1).body.text,/Basic Widget sent/);
});

test('loading and timeline demos are admin-only, static sample orders',async()=>{const calls=[];const h=createHandler(async(method,body)=>calls.push({method,body}),adminSet('42'));for(const command of ['loadingdemo','timelinedemo']){await h({message:{text:'/'+command,chat:{type:'private',id:5},from:{id:5}}});assert.match(calls.at(-1).body.text,/Admin only/);await h({message:{text:'/'+command,chat:{type:'private',id:42},from:{id:42}}});assert.equal(calls.at(-1).method,'sendWidget');assert.match(calls.at(-1).body.html,/demo only|Sample order only/);assert.equal(calls.at(-1).body.allow_queries,false);}assert.match(widgetHTML.loadingdemo,/@keyframes shimmer/);assert.match(widgetHTML.timelinedemo,/2 \/ 4/);});

test('six new UI interaction demos route and remain admin only',async()=>{const calls=[];const h=createHandler(async(method,body)=>calls.push({method,body}),adminSet('42'));for(const name of ["glassdemo","expanddemo","accordiondemo","tabsdemo","toggledemo","deliverydemo"]){await h({message:{text:'/'+name,chat:{type:'private',id:5},from:{id:5}}});assert.match(calls.at(-1).body.text,/Admin only/);await h({message:{text:'/'+name,chat:{type:'private',id:42},from:{id:42}}});assert.equal(calls.at(-1).method,'sendWidget');assert.equal(calls.at(-1).body.allow_queries,false);assert.equal(calls.at(-1).body.html,widgetHTML[name]);}assert.match(widgetHTML.glassdemo,/backdrop-filter/);assert.match(widgetHTML.expanddemo,/<details>/);assert.match(widgetHTML.accordiondemo,/name="faq"/);assert.match(widgetHTML.tabsdemo,/role="tablist"/);assert.match(widgetHTML.toggledemo,/type="checkbox"/);assert.match(widgetHTML.deliverydemo,/TelegramWidget.copyText/);});
