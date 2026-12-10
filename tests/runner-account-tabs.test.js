'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../hosted-worker/gateway.js'),'utf8');
test('old robotic engine is rendered before one equal-width branded account panel',()=>{
 const engine=source.indexOf("engineHeading()+Object.keys(services).map");
 const panel=source.indexOf('class="panel account-control-panel"');
 assert.ok(engine>=0&&panel>engine);
 assert.match(source,/grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
 assert.match(source,/--account-accent:#f47521/);
 assert.match(source,/--account-accent:#c72d3b/);
 assert.match(source,/--account-accent:#176fae/);
 for(const key of ['crunchyroll','youtube','prime']){
  assert.ok(source.includes('data-account-select="'+key+'"'));
  assert.ok(source.includes('data-account-pane="'+key+'"'));
 }
 for(const route of ['/switch','/youtube-family/select','/service/login','/service/run','/service/resume','/browser/reset-all'])assert.ok(source.includes(route));
});
test('account tabs show only one panel, apply the matching theme, retain UI choice and support keyboard and hash navigation without backend actions',()=>{
 const line=source.match(/^const accountTabsScript=(.*);$/m);
 assert.ok(line);const script=JSON.parse(line[1]);
 const keys=['crunchyroll','youtube','prime'],ids=['browser-controls','family-controls','prime-controls'];
 const tabs=keys.map(key=>({dataset:{accountSelect:key},listeners:{},attributes:{},setAttribute(k,v){this.attributes[k]=v},addEventListener(k,v){this.listeners[k]=v},focus(){this.focused=true}}));
 const panes=keys.map((key,i)=>({dataset:{accountPane:key},id:ids[i],hidden:false}));
 const root={dataset:{},querySelectorAll:s=>s==='[data-account-select]'?tabs:panes};
 const store={},handlers={},location={hash:''};
 const sandbox={document:{getElementById:()=>root},sessionStorage:{setItem(k,v){store[k]=v},getItem:k=>store[k]},location,addEventListener(k,v){handlers[k]=v}};
 vm.runInNewContext(script,sandbox);
 const check=key=>{assert.equal(root.dataset.accountTab,key);for(const t of tabs)assert.equal(t.attributes['aria-selected'],String(t.dataset.accountSelect===key));for(const p of panes)assert.equal(p.hidden,p.dataset.accountPane!==key)};
 check('crunchyroll');tabs[1].listeners.click();check('youtube');tabs[2].listeners.click();check('prime');
 vm.runInNewContext(script,sandbox);check('prime');
 tabs[2].listeners.keydown({key:'ArrowRight',preventDefault(){}});check('crunchyroll');assert.equal(tabs[0].focused,true);
 location.hash='#family-controls';handlers.hashchange();check('youtube');
});
