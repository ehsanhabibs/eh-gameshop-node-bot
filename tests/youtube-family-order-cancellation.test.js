'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{mount}=require('../lib/youtube-family-invites');
function setup(state){
 const token='test-family-worker-token-for-regression',old=process.env.YOUTUBE_FAMILY_WORKER_TOKEN,manager='manager@example.test',now=Date.now();
 const order={id:'YT8524',type:'family',source:'reseller_telegram',resellerId:'123456',customerId:'123456',price:100,status:'Pending Review',deliveryMode:'Auto',createdAt:new Date(now).toISOString(),items:[{id:'one',email:'buyer@example.test',status:'Pending Review'}]};
 const job={id:'job1',manager,orderId:order.id,itemId:'one',email:order.items[0].email,state,source:'auto',resultAt:now-2000,createdAt:now-3000};
 const data={youtubeRequests:[order],youtubeFamilyInvites:state?[job]:[],youtubeFamilyManagers:[{email:manager,initialUsed:0}],ledger:[{id:'sale',resellerId:'123456',orderId:order.id,type:'SALE_DUE',debit:100,credit:0}]};
 const commands=new Map(),actions=new Map(),routes=new Map();let out,fail=false;
 process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 try{mount({data,save:async()=>{if(fail)throw Error('save failed')},requireAdmin:async ctx=>ctx.from.id===1,updateParent:()=>{},notifyOwner:async()=>{},app:{post:(k,h)=>routes.set(k,h)},bot:{command:(k,h)=>commands.set(k,h),action:(k,h)=>actions.set(k,h),telegram:{sendMessage:async()=>{}}}});}
 finally{if(old===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=old;}
 const ctx=id=>({from:{id},chat:{id,type:'private'},reply:async(message,opts)=>{out={message,opts}},answerCbQuery:async()=>{}});
 const command=async(id=1)=>{out=undefined;await commands.get('ytcancel')({...ctx(id),message:{text:'/ytcancel YT8524'}});return out};
 const click=async(key,id=1)=>{out=undefined;const [pattern,handler]=[...actions].find(([p])=>p instanceof RegExp&&p.test(key));await handler({...ctx(id),match:key.match(pattern)});return out};
 const post=async(route,body={})=>{let result;await routes.get('/api/youtube-family/'+route)({body:{manager,...body},get:()=> 'Bearer '+token},{set(){},json(v){result=v},sendStatus(v){result=v}});return result;};
 return {data,job,order,command,click,post,failSave:()=>fail=true};
}
const key=p=>p.opts.reply_markup.inline_keyboard[0][0].callback_data;
test('pending order cancellation credits due once and requires admin confirmation',async()=>{
 const t=setup('queued');assert.equal(await t.command(2),undefined);
 const preview=await t.command();assert.match(preview.message,/Due credit: ৳100.00/);
 assert.equal(t.job.state,'queued');assert.equal(t.data.ledger.length,1);
 await t.click(key(preview),2);assert.equal(t.order.status,'Pending Review');
 await t.click(key(preview));assert.equal(t.order.status,'Cancelled');assert.equal(t.job.state,'cancelled');assert.equal(t.data.ledger[1].credit,100);
 await t.click(key(preview));assert.equal(t.data.ledger.length,2);
});
test('review cancellation requires fresh complete Google verification and refuses visible recipient',async()=>{
 const t=setup('review');assert.match((await t.command()).message,/verification requested/);
 assert.equal(t.job.state,'review');
 const scan=(await t.post('claim',{supportsInspect:true})).job;assert.equal(scan.action,'inspect');
 await t.post('result',{...scan,outcome:'inspected',snapshot:{free:4,members:[{email:'buyer@example.test',state:'invited'}]}});
 assert.match((await t.command()).message,/Recipient is present/);assert.equal(t.data.ledger.length,1);
 const u=setup('review');await u.command();const next=(await u.post('claim',{supportsInspect:true})).job;
 await u.post('result',{...next,outcome:'inspected',snapshot:{free:5,members:[]}});
 const p=await u.command();await u.click(key(p));assert.equal(u.job.state,'cancelled');assert.equal(u.order.status,'Cancelled');
});
test('failed save rolls back job order and ledger',async()=>{
 const t=setup('queued'),p=await t.command();t.failSave();await t.click(key(p));
 assert.equal(t.order.status,'Pending Review');assert.equal(t.order.items[0].status,'Pending Review');assert.equal(t.job.state,'queued');assert.equal(t.data.ledger.length,1);
});
test('no-job pending order can cancel, but active sends and completed recipients cannot',async()=>{
 const t=setup();await t.click(key(await t.command()));assert.equal(t.order.status,'Cancelled');
 const u=setup('sending');assert.match((await u.command()).message,/Active send/);
 const v=setup('queued');v.order.items[0].status='Completed';assert.match((await v.command()).message,/undelivered/);
});
test('order lookup explains why a cancellation cannot proceed without altering records',async()=>{
 const missing=setup();missing.data.youtubeRequests.length=0;assert.match((await missing.command()).message,/ORDER NOT FOUND/);
 const duplicate=setup();duplicate.data.orders=[{...duplicate.order}];assert.match((await duplicate.command()).message,/DUPLICATE ORDER ID/);
 const individual=setup();individual.order.type='individual';assert.match((await individual.command()).message,/INDIVIDUAL ORDER/);
 const testOrder=setup();testOrder.order.isTest=true;assert.match((await testOrder.command()).message,/TEST ORDER/);
 const sandboxOrder=setup();Object.assign(sandboxOrder.order,{sandbox:true,isTest:true,resellerId:require('../lib/sandbox-reseller').UID});assert.match((await sandboxOrder.command()).message,/SANDBOX ORDER/);
 for(const t of [duplicate,individual,testOrder,sandboxOrder]){assert.equal(t.order.status,'Pending Review');assert.equal(t.data.ledger.length,1);}
});
