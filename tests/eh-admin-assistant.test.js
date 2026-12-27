'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {query,readStock,renderStock,publicHints,geminiClassifier,createAssistant}=require('../lib/eh-admin-assistant');
const stock={id:'STK-0014',product:'Crunchyroll',originalExpiry:'2099-01-01',email:'private@example.test',password:'SECRET_PASSWORD',profiles:[
 {id:'p1',profile:'Nova',pin:'7777',status:'Available'},
 {id:'p2',profile:'Mira',pin:'8888',status:'Running',customerId:'secret-customer',customerExpiry:'2026-12-01'},
 {id:'p3',profile:'Kenzo',customerId:'another-customer',status:'Running',customerExpiry:'2099-01-01'}]};
test('Bangla questions, context and ambiguous references',()=>{
 assert.deepEqual(query('স্টক ১৪ এর কয়টা প্রোফাইল আছে?'),{kind:'stock',id:'STK-0014',intent:'profiles'});
 assert.deepEqual(query('এর মধ্যে কয়টা এক্সপায়ার হয়েছে?','STK-0014'),{kind:'stock',id:'STK-0014',intent:'expired'});
 assert.equal(query('সব স্টকের মেয়াদ দেখাও').kind,'all');
 assert.equal(query('STK-0014 ও STK-0015 দেখাও').kind,'ambiguous');
 assert.equal(query('STK-0014 এর PIN পরিবর্তন করো').kind,'blocked');
 assert.equal(query('PROFILE_PIN_ENTRY_IDENTITY_REQUIRED কেন').kind,'error');
});
test('answers computed locally, no credentials or mutations',()=>{
 const before=structuredClone(stock),s=readStock(stock,'2026-12-26');
 assert.deepEqual([s.total,s.expired,s.available,s.assigned],[3,1,1,2]);
 const msg=renderStock(stock,'expired','2026-12-26');
 assert.match(msg,/Mira/);assert.doesNotMatch(msg,/SECRET_PASSWORD|7777|8888|private@example|secret-customer|Kenzo/);
 assert.deepEqual(stock,before);
});
test('optional model receives only public hint words and never raw text',async()=>{
 let calls=0,request,endpoint;
 const fetcher=async(url,options)=>{calls++;request=options;endpoint=url;return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:'{"intent":"summary"}'}]}}]})}};
 const off=geminiClassifier({env:{},fetcher});assert.equal(await off('কেমন'),null);assert.equal(calls,0);
 const on=geminiClassifier({env:{EH_AI_GEMINI_ENABLED:'true',EH_AI_GEMINI_FREE_KEY:'test-key'},fetcher,clock:()=>Date.parse('2026-12-26')});
 assert.equal(await on('STK-0014 private@example.test SECRET_PASSWORD কেমন'),'summary');
 assert.match(endpoint,/models\/gemini-3\.5-flash-lite:generateContent$/);
 assert.doesNotMatch(request.body,/STK-0014|private@example|SECRET_PASSWORD/);
 assert.deepEqual(publicHints('STK-0014 secret@example.test কেমন'),['summary']);
 assert.equal(await on('কেমন'),'summary');assert.equal(calls,2);
});
test('private admin only, followup context and ordinary flows preserved',async()=>{
 const replies=[];let next=0,flow=false;
 const run=createAssistant({getStocks:()=>[stock],isAdmin:c=>c.from.id===1,hasFlow:()=>flow,clock:()=>Date.parse('2026-12-26T12:00:00Z'),classifier:async()=>null});
 const call=(text,id=1,type='private')=>run({from:{id},chat:{type},message:{text},reply:async v=>replies.push(v)},async()=>next++);
 await call('/ai স্টক ১৪ কয়টা প্রোফাইল',2);await call('/ai স্টক ১৪ কয়টা প্রোফাইল',1,'group');assert.equal(replies.length,0);assert.equal(next,2);
 await call('/ai স্টক ১৪ কয়টা প্রোফাইল');assert.match(replies.at(-1),/মোট প্রোফাইল: 3/);
 await call('এর মধ্যে কয়টা এক্সপায়ার হয়েছে?');assert.match(replies.at(-1),/Mira/);
 flow=true;await call('Nova 0427');assert.equal(next,3);flow=false;
 await call('/aiexit');await call('এর কয়টা আছে?');assert.equal(next,4);
});

test('Banglish status is read-only, not a mutation',()=>{
 assert.deepEqual(query('stock 9 er update deo'),{kind:'stock',id:'STK-0009',intent:'summary'});
 assert.deepEqual(query('stock 14 er obostha ki'),{kind:'stock',id:'STK-0014',intent:'summary'});
 assert.equal(query('stock 9 update password').kind,'blocked');
 assert.equal(query('stock 9 er update deo delete').kind,'blocked');
});
test('Gemini diagnostics report HTTP failures without exposing key',async()=>{
 const c=geminiClassifier({env:{EH_AI_GEMINI_ENABLED:'true',EH_AI_GEMINI_FREE_KEY:'secret'},fetcher:async()=>({ok:false,status:429})});
 assert.equal(await c('inventory report'),null);
 assert.deepEqual(c.status(),{enabled:true,configured:true,used:1,lastStatus:'HTTP 429'});
});

test('reverse stock reference and safe natural question',()=>{
 const {safeQuestion}=require('../lib/eh-admin-assistant');
 assert.deepEqual(query('5 no. Stock er details deo'),{kind:'stock',id:'STK-0005',intent:'summary'});
 assert.equal(safeQuestion('stock 5 password'),null);
 assert.equal(safeQuestion('stock 5 private@example.test'),null);
 assert.doesNotMatch(safeQuestion('stock 5 SecretName details'),/SecretName|5/);
});

test('business tools route product and family questions and calculate safely',()=>{
 const b=require('../lib/eh-ai-business-tools');
 const data={stocks:[{product:'Crunchyroll'}],products:[],youtubeFamilyInvites:[{state:'queued'},{state:'sent'},{state:'queued',sandbox:true}]};
 assert.deepEqual(b.route('Crunchyroll e koyta stock ache',data),{tool:'product_stock',product:'Crunchyroll'});
 assert.deepEqual(b.route('YouTube family invite koyta pending ache',data),{tool:'youtube'});
 assert.match(b.render({tool:'youtube'},data),/Queued\/sending jobs: 1/);
 assert.match(b.calculator('780 × 12'),/9,360/);
 assert.match(b.calculator('8500 এর 15% কত'),/1,275/);
 assert.match(b.calculator('5000 থেকে 1250 বাদ দাও'),/3,750/);
 assert.match(b.calculator('2+3*4'),/14$/);
 assert.match(b.calculator('1/0'),/বৈধ নয়/);
 assert.equal(b.calculator('process.exit()'),null);
});

test('status update phrasing is read-only and protected from model overrides',async()=>{
 for(const phrase of ['stock 2 er update janao','stock 2 er update ki','stock 2 er update bolo','স্টক ২ এর আপডেট জানাও']){
  assert.deepEqual(query(phrase),{kind:'stock',id:'STK-0002',intent:'summary'});
 }
 for(const phrase of ['stock 2 update password','stock 2 update price to 100','stock 2 update koro','stock 2 er update janao delete']){
  assert.equal(query(phrase).kind,'blocked');
 }
 const replies=[];
 const run=createAssistant({getStocks:()=>[stock],isAdmin:()=>true,classifier:async()=> 'expired'});
 await run({from:{id:1},chat:{type:'private'},message:{text:'/ai stock 14 er update janao'},reply:async x=>replies.push(x)},async()=>{});
 assert.match(replies[0],/Nova/);
 assert.match(replies[0],/Mira/);
 assert.doesNotMatch(replies[0],/SECRET_PASSWORD/);
});
test('Bangla payment report is not a write request',()=>{
 assert.notEqual(query('আজকে কয়টা পেমেন্ট হয়েছে').kind,'blocked');
});

test('named profile validity answers only the requested profile with admin date format',async()=>{
 const {profileMatch,renderProfile}=require('../lib/eh-admin-assistant');
 const sample={id:'STK-0002',product:'Prime',originalExpiry:'2027-01-02',email:'private@example.test',password:'SECRET_PASSWORD',profiles:[{profile:'Mr. Beast',customerExpiry:'2027-01-02',status:'Running'},{profile:'Other',customerExpiry:'2027-01-08',status:'Running'}]};
 const match=profileMatch('Mr. Beast profile er meyad koto din baki',[sample],'STK-0002');
 const msg=renderProfile(match.s,match.p,'2026-12-27');
 assert.match(msg,/6 দিন বাকি/);assert.match(msg,/02 Jan 2027/);assert.doesNotMatch(msg,/Other|SECRET_PASSWORD|private@example/);
 const replies=[];
 const run=createAssistant({getStocks:()=>[sample],isAdmin:()=>true,clock:()=>Date.parse('2026-12-27T08:00:00Z'),classifier:async()=>null});
 const call=text=>run({from:{id:1},chat:{type:'private'},message:{text},reply:async(...v)=>replies.push(v)},async()=>{});
 await call('/ai stock 2 er details deo');assert.equal(replies.at(-1)[1].reply_markup.inline_keyboard[0][0].callback_data,'stock_account:STK-0002');
 await call('Mr. Beast profile er meyad koto din baki');assert.match(replies.at(-1)[0],/6 দিন বাকি/);assert.equal(replies.at(-1)[1].parse_mode,'HTML');
});

test('provider controls quota rather than a local 20 request cap',async()=>{
 let calls=0,now=Date.parse('2026-12-27T08:00:00Z'),limited=false;
 const c=geminiClassifier({env:{EH_AI_GEMINI_ENABLED:'true',EH_AI_GEMINI_FREE_KEY:'mock'},clock:()=>now,fetcher:async()=>{calls++;return limited?{ok:false,status:429,headers:{get:()=> '2'}}:{ok:true,json:async()=>({candidates:[{content:{parts:[{text:'{"intent":"summary"}'}]}}]})};}});
 for(let i=0;i<25;i++)assert.equal(await c('inventory report'),'summary');
 assert.equal(c.status().used,25);
 limited=true;assert.equal(await c('inventory report'),null);assert.equal(c.status().lastStatus,'HTTP 429');
 assert.equal(await c('inventory report'),null);assert.equal(calls,26);
 limited=false;now+=2000;assert.equal(await c('inventory report'),'summary');assert.equal(calls,27);
});
test('minor profile typo resolves locally but ambiguous names never guess',()=>{
 const {profileMatch}=require('../lib/eh-admin-assistant');
 const a={id:'STK-0002',product:'Prime',profiles:[{profile:'Mr. Beast'}]};
 assert.equal(profileMatch('Mr Beest profile er meyad koto din',[a],null).p.profile,'Mr. Beast');
 const b={...a,id:'STK-0003'};
 assert.equal(profileMatch('Mr Beast profile er meyad',[a,b],null).ambiguous,true);
 assert.equal(profileMatch('Mr Beast profile er meyad',[a,b],'STK-0003',true).s.id,'STK-0003');
});

test('conversational arithmetic and targeted subscription dates',async()=>{
 const b=require('../lib/eh-ai-business-tools');
 assert.match(b.calculator('250 r 130 koto'),/380$/);
 const sample={id:'STK-0012',product:'Crunchyroll',originalExpiry:'2026-12-27',profiles:[{id:'p1',profile:'Oboro',status:'Running',customerExpiry:'2027-01-20',linkedAt:'2026-12-20T12:00:00Z'},{id:'p2',profile:'Hozuki',customerExpiry:'2027-01-21'}]};
 const replies=[];
 const run=createAssistant({getStocks:()=>[sample],isAdmin:()=>true,clock:()=>Date.parse('2026-12-27T08:00:00Z'),classifier:async()=>null});
 const call=text=>run({from:{id:1},chat:{type:'private'},message:{text},reply:async x=>replies.push(x)},async()=>{});
 await call('/ai 12 stock expire date kobe');
 assert.match(replies.at(-1),/আজ মেয়াদ শেষ/);assert.doesNotMatch(replies.at(-1),/Hozuki/);
 await call('Oboro kobe theke subscription start hoise');
 assert.match(replies.at(-1),/Profile Linked Date: 20 Dec 2026/);assert.doesNotMatch(replies.at(-1),/Hozuki/);
});

test('native Gemini plans exact fields and keeps all business references local',async()=>{
 const sample={id:'STK-0012',product:'Crunchyroll',originalExpiry:'2026-12-27',email:'private@example.test',password:'PRIVATE_PASSWORD_VALUE',profiles:[{id:'p1',profile:'Oboro',status:'Running',customerExpiry:'2027-01-20',linkedAt:'2026-12-20T12:00:00Z'},{id:'p2',profile:'Hozuki',customerExpiry:'2027-01-21'}]};
 const planned=[
  [{name:'read_stock',args:{scope:'stock',field:'expiry',number_ref:'numone'}}],
  [{name:'read_stock',args:{scope:'profile',field:'start'}}],
  [{name:'read_stock',args:{scope:'profile',field:'remaining'}}]
 ];
 const requests=[],replies=[];
 const classifier=geminiClassifier({env:{EH_AI_GEMINI_ENABLED:'true',EH_AI_GEMINI_FREE_KEY:'mock-key'},fetcher:async(url,opt)=>{
  requests.push(JSON.parse(opt.body));return {ok:true,json:async()=>({candidates:[{content:{parts:planned.shift().map(functionCall=>({functionCall}))}}]})};
 }});
 const run=createAssistant({getStocks:()=>[sample],isAdmin:()=>true,classifier,clock:()=>Date.parse('2026-12-27T08:00:00Z')});
 const call=text=>run({from:{id:1},chat:{type:'private'},message:{text},reply:async x=>replies.push(x)},async()=>{});
 await call('/ai 12 stock expire date kobe');
 assert.match(replies.at(-1),/আজ মেয়াদ শেষ/);assert.doesNotMatch(replies.at(-1),/Hozuki/);
 await call('Oboro kobe theke subscription start hoise');
 assert.match(replies.at(-1),/Profile Linked Date: 20 Dec 2026/);
 await call('ar meyad koto din baki');
 assert.match(replies.at(-1),/24 দিন বাকি/);
 assert.equal(requests.length,3);
 for(const req of requests){
  assert.ok(req.tools[0].functionDeclarations.some(x=>x.name==='read_stock'));
  assert.equal(req.toolConfig.functionCallingConfig.mode,'ANY');
  assert.doesNotMatch(JSON.stringify(req),/STK-0012|Oboro|Hozuki|PRIVATE_PASSWORD_VALUE|private@example|2027-01-20|2026-12-20/);
 }
 assert.match(requests[0].contents[0].parts[0].text,/numone/);
 assert.match(requests[1].contents[0].parts[0].text,/refprofile/);
});
test('native plan handles a compound question using local read results in arithmetic',async()=>{
 const a={id:'STK-0012',product:'Crunchyroll',originalExpiry:'2027-01-01',profiles:[{profile:'A',status:'Running'},{profile:'B',status:'Running'}]};
 const b={id:'STK-0014',product:'Prime',originalExpiry:'2027-01-01',profiles:[{profile:'C',status:'Running'}]};
 let requests=0;const replies=[];
 const classifier=geminiClassifier({env:{EH_AI_GEMINI_ENABLED:'true',EH_AI_GEMINI_FREE_KEY:'mock'},fetcher:async()=>{
  requests++;return {ok:true,json:async()=>({candidates:[{content:{parts:[
   {functionCall:{name:'read_stock',args:{scope:'stock',field:'count',number_ref:'numone'}}},
   {functionCall:{name:'read_stock',args:{scope:'stock',field:'count',number_ref:'numtwo'}}},
   {functionCall:{name:'calculate',args:{expression:'valueone+valuetwo'}}}
  ]}}]})};
 }});
 const run=createAssistant({getStocks:()=>[a,b],isAdmin:()=>true,classifier,clock:()=>Date.parse('2026-12-27T08:00:00Z')});
 await run({from:{id:1},chat:{type:'private'},message:{text:'/ai 12 stock ar 14 stock total profile jog kore bolo'},reply:async x=>replies.push(x)},async()=>{});
 assert.equal(requests,1);
 assert.match(replies[0],/STK-0012/);assert.match(replies[0],/STK-0014/);assert.match(replies[0],/2\+1 = 3/);
});
test('planner only uses typed read operations and masks private text',async()=>{
 const {safeQuestion,profileMatch}=require('../lib/eh-admin-assistant'),agent=require('../lib/eh-ai-agent');
 const raw=agent.prepare('stock 12 secretname details',{stocks:[],data:null,session:null,query,profileMatch,safeQuestion:x=>safeQuestion(x,{planning:true})});
 assert.doesNotMatch(raw.question,/secretname|12/i);
 assert.equal(agent.prepare('stock 12 password',{stocks:[],data:null,session:null,query,profileMatch,safeQuestion:x=>safeQuestion(x,{planning:true})}),null);
 assert.equal(agent.calcExpression('process.exit()', ['250','130']),null);
 assert.equal(agent.calcExpression('numone+numtwo', ['250','130']).endsWith('380'),true);
 assert.equal(agent.calcExpression('valueone-numone',['100'],[500]).endsWith('400'),true);
 const c=geminiClassifier({env:{EH_AI_GEMINI_ENABLED:'true',EH_AI_GEMINI_FREE_KEY:'mock'},fetcher:async()=>({ok:true,json:async()=>({candidates:[{content:{parts:[{functionCall:{name:'delete_stock',args:{}}}]}}]})})});
 assert.equal(await c.plan({question:'delete stock',context:'none'}),null);
});
