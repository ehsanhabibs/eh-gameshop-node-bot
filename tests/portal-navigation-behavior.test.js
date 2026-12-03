'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'..','Public','portal.html'),'utf8');
test('Navigation replaces screens, preserves click handlers, scroll and tab, and avoids duplicate history on refresh',async()=>{
 const nav=html.slice(html.indexOf('let currentScreenRestore='),html.indexOf('function fileData(file)'));
 const els={},events={},classes=()=>{const x=new Set();return{contains:k=>x.has(k),toggle(k,v){if(v===undefined)v=!x.has(k);v?x.add(k):x.delete(k);return v},add:k=>x.add(k),remove:k=>x.delete(k)}};
 const el=()=>({classList:classes(),children:[],disabled:false,attrs:{},textContent:'',setAttribute(k,v){this.attrs[k]=v},append(x){this.children.push(x)},contains(){return false},closest(){return this},querySelectorAll(){return this.children},querySelector(q){return q==='.panel h2'||q==='.panel'?this.heading:null}});
 for(const k of ['navShell','screenMenu','screenBack','screenName','tabs','status','content'])els[k]=el();
 const content=els.content;content.nodes=[];Object.defineProperty(content,'childNodes',{get(){return this.nodes}});Object.defineProperty(content,'innerHTML',{get(){return this.nodes.map(n=>n.html||'').join('')},set(v){const title=v.match(/<h2>(.*?)<\/h2>/)?.[1]||'';this.heading={innerHTML:title,textContent:title};this.nodes=[{html:v,heading:this.heading,handler:()=>42}]}});
 content.replaceChildren=function(...n){this.nodes=n;this.heading=n[0]?.heading||null};
 const hist={state:null,stack:[],pushState(st){this.stack.push(this.state);this.state=st},replaceState(st){this.state=st},back(){this.state=this.stack.pop();events.popstate?.()}}, win={scrollY:0,scrollTo(o){this.scrollY=o.top},addEventListener(n,f){events[n]=f}},doc={addEventListener(){},createElement(){return el()}};
 const x=new Function('$','document','window','history','tg','esc','msg',nav+'\nreturn {tab,panel,goBack,state:()=>({depth:screenHistory.length,tabLoading})};')(id=>els[id],doc,win,hist,null,String,()=>{});
 const shop=x.tab('Shop',()=>x.panel('Shop','Products')),orders=x.tab('Orders',()=>x.panel('Orders','Order list'));
 await shop.onclick();assert.equal(content.heading.textContent,'Shop');assert.equal(x.state().depth,0);
 win.scrollY=200;const saved=content.nodes[0];await orders.onclick();assert.equal(content.heading.textContent,'Orders');assert.equal(win.scrollY,0);assert.equal(x.state().depth,1);
 x.panel('Order Details','One order');assert.equal(x.state().depth,2);x.panel('Order Details','Updated');assert.equal(x.state().depth,2);
 await x.goBack();assert.equal(content.heading.textContent,'Orders');await x.goBack();assert.equal(content.nodes[0],saved);assert.equal(content.nodes[0].handler(),42);assert.equal(win.scrollY,200);assert.equal(shop.attrs['aria-current'],'page');
});
