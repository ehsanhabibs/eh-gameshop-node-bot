'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const recovery=require('../lib/youtube-review-recovery'),{mount}=require('../lib/youtube-family-invites');
const t=Date.parse('2026-12-13T09:00:00Z'),manager='manager@example.test',other='other@example.test',recipient='recipient@example.test';
function fixture(reason='RESULT_UNKNOWN'){
 const order={id:'YT1234',type:'family',source:'reseller_telegram',deliveryMode:'Auto',resellerId:'12345',customerId:'12345',price:100,status:'Pending Review',createdAt:new Date(t-180000).toISOString(),items:[{id:'item1',email:recipient,status:'Pending Review'}]};
 const job={id:'old-job',orderId:order.id,itemId:'item1',email:recipient,manager,source:'auto',adminChatId:1,state:'review',reason,resultAt:t-90000};
 const data={youtubeRequests:[order],youtubeFamilyManagers:[{email:manager,initialUsed:0},{email:other,initialUsed:0}],youtubeFamilyInvites:[job],ledger:[{orderId:order.id,resellerId:'12345',type:'SALE_DUE',debit:100}],resellers:{'12345':{active:true,creditAuthorized:true,youtubeFamilyAuto:{enabled:true,since:t-240000,adminChatId:1}}}};
 const routes=new Map(),commands=new Map(),token='test-family-worker-token-for-regression',old=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 try{mount({data,requireAdmin:async ctx=>ctx.from.id===1,save:async()=>{},updateParent:o=>{o.status=o.items.every(i=>i.status==='Completed')?'Completed':'In Progress'},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),telegram:{sendMessage:async()=>{}}}});}
 finally{if(old===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=old;}
 const post=async(route,m=manager,body={})=>{let out;await routes.get('/api/youtube-family/'+route)({body:{manager:m,...body},get:()=> 'Bearer '+token},{set(){},json(v){out=v},sendStatus(v){out=v}});return out;};
 const cmd=async(text,id=1)=>{let out;await commands.get(text.split(' ')[0].slice(1))({from:{id},chat:{id,type:'private'},message:{text},reply:async(message,opts)=>{out={message,opts};}});return out;};
 return {data,order,job,post,cmd};
}
const capacity={free:5,emails:[]},absent={free:5,members:[]};
test('fresh complete same-manager scan is required, distinct spaced absence snapshots and provider restriction safeguards',()=>{
 const j={state:'review',source:'auto',reason:'RESULT_UNKNOWN',resultAt:t-90000,email:recipient};
 const snap={...absent,complete:true,at:t};assert.equal(recovery.assess(j,{...snap,complete:false},t).state,'unverified');
 assert.equal(recovery.assess(j,{...snap,at:t-100000},t).state,'unverified');
 const first=recovery.assess(j,snap,t);assert.equal(first.state,'waiting');
 j.reviewRecovery={absentAt:first.at,absentSignature:first.signature};assert.equal(recovery.assess(j,{...snap,at:t+1000},t+1000).state,'waiting');
 assert.equal(recovery.assess(j,{...snap,at:t+60000},t+60000).state,'absent');
 assert.equal(recovery.assess({...j,reason:'GOOGLE_SEND_IDENTITY_CHECK'},{...snap,at:t+60000},t+60000).state,'blocked');
 assert.equal(recovery.assess({...j,reason:'GOOGLE_SEND_ELIGIBILITY_OR_CAPACITY'},{...snap,at:t+60000},t+60000).state,'blocked');
 assert.equal(recovery.assess(j,{complete:true,at:t,free:4,members:[{email:recipient,state:'invited'}]},t).state,'sent');
 assert.equal(recovery.needsScan({...j,reviewRecovery:{requests:4}},t),false);
});
test('production review auto-scans only assigned manager and positive evidence completes without another send',async()=>{
 let now=t;const mock=test.mock.method(Date,'now',()=>now);
 try{const {data,order,job,post,cmd}=fixture();
 const reply=await cmd('/invitecheck '+recipient+' '+order.id);assert.match(reply.message,/manager@example.test/);assert.doesNotMatch(reply.message,/other@example.test/);
 // Manual targeted check is read-only. After that scan, automatic reconciliation is separately routed.
 const first=(await post('claim',manager,{supportsInspect:true,capacity})).job;assert.equal(first.action,'inspect');
 await post('result',manager,{...first,outcome:'inspected',snapshot:{free:4,members:[{email:recipient,state:'invited'}]}});assert.equal(job.state,'review');
 const route=await post('routing',manager,{boundManagers:[manager,other]});assert.deepEqual(route.inspectManagers,[manager]);
 const scan=(await post('claim',manager,{supportsInspect:true,capacity})).job;assert.equal(scan.action,'inspect');
 assert.equal(await post('result',other,{...scan,outcome:'inspected',snapshot:absent}),409);
 assert.deepEqual(await post('result',manager,{...scan,outcome:'inspected',snapshot:{free:4,members:[{email:recipient,state:'invited'}]}}),{state:'inspected'});
 assert.equal(job.state,'sent');assert.equal(order.items[0].status,'Completed');assert.equal(data.youtubeFamilyInvites.length,1);assert.equal(data.ledger.length,1);
 }finally{mock.mock.restore();}
});
test('two separated complete absence scans queue at most one verified retry on original manager; no new ledger',async()=>{
 let now=t;const mock=test.mock.method(Date,'now',()=>now);
 try{const {data,job,post}=fixture();
 const scan1=(await post('claim',manager,{supportsInspect:true,capacity})).job;assert.equal(scan1.action,'inspect');
 await post('result',manager,{...scan1,outcome:'inspected',snapshot:absent});assert.equal(job.state,'review');assert.equal(data.youtubeFamilyInvites.length,1);
 now+=60001;
 const scan2=(await post('claim',manager,{supportsInspect:true,capacity})).job;assert.equal(scan2.action,'inspect');
 await post('result',manager,{...scan2,outcome:'inspected',snapshot:absent});assert.equal(job.state,'failed');assert.equal(job.reason,'GOOGLE_RECHECK_UNSENT');assert.equal(data.youtubeFamilyInvites.length,2);
 const next=data.youtubeFamilyInvites[1];assert.equal(next.manager,manager);assert.equal(next.state,'queued');assert.equal(next.retryOf,job.id);
 const send=(await post('claim',manager,{supportsInspect:true,capacity})).job;assert.equal(send.email,recipient);
 await post('result',manager,{...send,outcome:'review',reason:'GOOGLE_SEND_ERROR'});now+=60001;
 for(let n=0;n<2;n++){const scan=(await post('claim',manager,{supportsInspect:true,capacity})).job;assert.equal(scan.action,'inspect');await post('result',manager,{...scan,outcome:'inspected',snapshot:absent});now+=60001;}
 assert.equal(data.youtubeFamilyInvites.length,2);assert.equal(data.ledger.length,1);
 }finally{mock.mock.restore();}
});
test('undelivered email correction is order scoped, blocks unresolved old invite and preserves price and ledger',async()=>{
 const {data,order,job,cmd,post}=fixture();
 const command='/invreplace '+order.id+' '+recipient+' corrected@example.test';
 assert.equal(await cmd(command,2),undefined);assert.match((await cmd(command)).message,/not confirmed unsent/);assert.equal(order.items[0].email,recipient);
 job.state='failed';job.reason='CONFIRMED_UNSENT';
 assert.match((await cmd(command)).message,/EMAIL CORRECTED/);
 assert.equal(order.items[0].email,'corrected@example.test');assert.equal(order.items[0].emailCorrectionCount,1);assert.ok(job.emailCorrectionSupersededAt);assert.equal(data.ledger.length,1);assert.equal(order.price,100);
 assert.match((await cmd('/invreplace '+order.id+' corrected@example.test another@example.test')).message,/already used/);
});
