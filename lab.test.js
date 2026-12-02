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

test('six new UI interaction demos route and remain admin only',async()=>{const calls=[];const h=createHandler(async(method,body)=>calls.push({method,body}),adminSet('42'));for(const name of ["glassdemo","expanddemo","accordiondemo","tabsdemo","toggledemo","deliverydemo"]){await h({message:{text:'/'+name,chat:{type:'private',id:5},from:{id:5}}});assert.match(calls.at(-1).body.text,/Admin only/);await h({message:{text:'/'+name,chat:{type:'private',id:42},from:{id:42}}});assert.equal(calls.at(-1).method,'sendWidget');assert.equal(calls.at(-1).body.allow_queries,false);assert.equal(calls.at(-1).body.html,widgetHTML[name]);}assert.match(widgetHTML.glassdemo,/backdrop-filter/);assert.match(widgetHTML.expanddemo,/<details>/);assert.match(widgetHTML.accordiondemo,/name="faq"/);assert.match(widgetHTML.tabsdemo,/role="tablist"/);assert.match(widgetHTML.toggledemo,/role="switch"/);assert.match(widgetHTML.deliverydemo,/TelegramWidget.copyText/);});

test('active tabs have their own brand color and switching updates selected tab and panel',()=>{const html=widgetHTML.tabsdemo;for(const [id,color] of [['cr','#FF640A'],['prime','#00A8E1'],['yt','#E11D28']])assert.ok(html.includes('data-panel="'+id+'"][aria-selected=true]{background:'+color+'}'));const buttons=['cr','prime','yt'].map((id,i)=>({dataset:{panel:id},selected:String(i===0),setAttribute(k,v){this.selected=v;},addEventListener(k,fn){this.click=fn;}}));const panels=buttons.map(b=>({id:b.dataset.panel,hidden:b.dataset.panel!=='cr'}));new Function('document',html.split('<script>')[1].split('</script>')[0])({querySelectorAll:q=>q==='[role=tab]'?buttons:panels});for(const b of buttons){b.click();assert.equal(buttons.filter(x=>x.selected==='true').length,1);assert.equal(b.selected,'true');assert.equal(panels.filter(p=>!p.hidden)[0].id,b.dataset.panel);}});
test('button-based toggle flips independently and updates labels in both directions',()=>{const html=widgetHTML.toggledemo;assert.ok(!html.includes('type="checkbox"'));const states=Object.fromEntries(['a','b','c'].map((id,i)=>[id+'-state',{textContent:i===0?'ON':'OFF',className:i===0?'state green':'state'}]));const buttons=['a','b','c'].map((id,i)=>({dataset:{state:id+'-state'},checked:String(i===0),getAttribute(){return this.checked;},setAttribute(k,v){this.checked=v;},addEventListener(k,fn){this.click=fn;}}));new Function('document',html.split('<script>')[1].split('</script>')[0])({querySelectorAll:()=>buttons,getElementById:id=>states[id]});buttons[1].click();assert.equal(buttons[1].checked,'true');assert.equal(states['b-state'].textContent,'ON');assert.equal(buttons[2].checked,'false');buttons[1].click();assert.equal(states['b-state'].textContent,'OFF');buttons[0].click();assert.equal(states['a-state'].textContent,'OFF');buttons[0].click();assert.equal(states['a-state'].textContent,'ON');});

test('new dashboard and vector logo demos remain admin only',async()=>{const calls=[];const h=createHandler(async(method,body)=>calls.push({method,body}),adminSet('42'));for(const name of ["counterdemo","circulardemo","chartdemo","countdowndemo","markerdemo","logodemo"]){await h({message:{text:'/'+name,chat:{type:'private',id:5},from:{id:5}}});assert.match(calls.at(-1).body.text,/Admin only/);await h({message:{text:'/'+name,chat:{type:'private',id:42},from:{id:42}}});assert.equal(calls.at(-1).method,'sendWidget');assert.equal(calls.at(-1).body.allow_queries,false);assert.equal(calls.at(-1).body.html,widgetHTML[name]);}assert.equal((widgetHTML.logodemo.match(/<svg /g)||[]).length,3);});

test('compact status rows use one circular icon and consistent columns',()=>{const html=widgetHTML.markerdemo;const rows=[...html.matchAll(/<div class="item">([\s\S]*?)<\/div>/g)];assert.equal(rows.length,5);for(const row of rows){assert.equal((row[1].match(/class="mark"/g)||[]).length,1);assert.equal((row[1].match(/class="pill"/g)||[]).length,1);assert.ok(!row[1].includes('class="dot"'));assert.ok(row[1].includes('class="label"'));}assert.ok(html.includes('grid-template-columns:18px minmax(0,1fr) auto'));});

test('status pills fit text with equal padding and right alignment',()=>{const html=widgetHTML.markerdemo;const css=html.match(/\.pill\{([^}]+)\}/)[1];assert.match(css,/justify-self:end/);assert.match(css,/padding:3px 9px/);assert.match(css,/font-size:12px/);assert.match(css,/line-height:1.25/);assert.ok(!/(?:^|;)\s*(?:width|height):/.test(css));});

test('complete Prime Video logo demo validates and routes to widget',async()=>{const html=widgetHTML.primelogodemo;validateWidget(html);assert.ok((html.match(/<path /g)||[]).length>8);const calls=[];const h=createHandler(async(method,body)=>calls.push({method,body}),adminSet('42'));await h({message:{text:'/primelogodemo',chat:{type:'private',id:42},from:{id:42}}});assert.equal(calls.at(-1).method,'sendWidget');assert.equal(calls.at(-1).body.html,html);});
