'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {mount}=require('../lib/youtube-family-invites');
const token='test-family-worker-token-for-regression',manager='oldmanager@example.test',primary='primary@example.test';
function fixture(){
 const item={id:'I1',email:'old@example.test',status:'Completed',customerExpiry:'2099-12-31',history:[]};
 const order={id:'YT1234',type:'family',status:'Completed',customerId:'12345',resellerId:'12345',price:80,items:[item]};
 const original={id:'old-job',orderId:order.id,itemId:item.id,email:item.email,manager,state:'sent',source:'manual',adminChatId:1};
 const data={youtubeRequests:[order],youtubeFamilyManagers:[{email:primary,initialUsed:0},{email:manager,initialUsed:0}],youtubeFamilyInvites:[original],ledger:[{type:'SALE_DUE',orderId:order.id,debit:80,resellerId:'12345'}]};
 const commands=new Map(),routes=new Map(),notices=[];
 const previous=process.env.YOUTUBE_FAMILY_WORKER_TOKEN;process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;
 let api;
 try{api=mount({data,requireAdmin:async c=>c.from.id===1,save:async()=>{},updateParent:o=>{o.status=o.items.every(i=>i.status==='Completed')?'Completed':'In Progress'},notifyOwner:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command:(n,h)=>commands.set(n,h),telegram:{sendMessage:async(...v)=>notices.push(v)}}});}
 finally{if(previous===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=previous;}
 const cmd=async(text,id=1)=>{let result;await commands.get(text.split(' ')[0].slice(1))({from:{id},chat:{id,type:'private'},message:{text},reply:async x=>{result=x}});return result;};
 const post=async(route,email,body={})=>{let result;await routes.get('/api/youtube-family/'+route)({body:{manager:email,...body},get:()=> 'Bearer '+token},{set(){},json(x){result=x},sendStatus(x){result=x}});return result;};
 return {item,order,original,data,api,cmd,post,notices};
}
test('owner replacement preserves original order and expiry and waits for confirmed cancellation',async()=>{
 const f=fixture(),ledger=JSON.stringify(f.data.ledger);
 await f.api.requestReplacement(f.order.id,f.item.id,'new@example.test',12345);
 assert.equal(f.original.state,'cancel_queued');assert.equal(f.item.email,'old@example.test');assert.equal(f.data.youtubeFamilyInvites.length,1);
 assert.deepEqual((await f.post('routing',primary,{boundManagers:[primary]})).restoreManagers,[manager]);
 const cancel=(await f.post('claim',manager,{supportsCancel:true})).job;
 assert.equal(cancel.action,'cancel');assert.equal(cancel.email,'old@example.test');
 assert.equal((await f.post('result',manager,{...cancel,outcome:'cancelled'})).state,'cancelled');
 assert.equal(f.item.email,'new@example.test');assert.equal(f.data.youtubeFamilyInvites.length,2);
 const next=(await f.post('claim',manager)).job;assert.equal(next.email,'new@example.test');
 await f.post('result',manager,{...next,outcome:'sent'});
 assert.equal(f.item.status,'Completed');assert.equal(f.item.customerExpiry,'2099-12-31');
 assert.equal(f.original.replacement.state,'completed');assert.equal(JSON.stringify(f.data.ledger),ledger);
 await assert.rejects(f.api.requestReplacement(f.order.id,f.item.id,'another@example.test',12345),/eligible/);
});
test('uncertain cancellation never sends a replacement or changes original order email',async()=>{
 const f=fixture();await f.api.requestReplacement(f.order.id,f.item.id,'new@example.test',12345);
 const cancel=(await f.post('claim',manager,{supportsCancel:true})).job;
 await f.post('result',manager,{...cancel,outcome:'review',reason:'CANCEL_RESULT_UNKNOWN'});
 assert.equal(f.original.state,'cancel_review');assert.equal(f.item.email,'old@example.test');assert.equal(f.data.youtubeFamilyInvites.length,1);
 assert.equal((await f.post('claim',manager,{supportsCancel:true})).job,null);
});
test('only authorized admin may queue manager login; result is scoped to exact request',async()=>{
 const f=fixture();await f.cmd('/ytlink '+manager,9);assert.equal(f.data.youtubeFamilyManagers[1].loginRequest,undefined);
 await f.cmd('/ytlink '+manager);const route=await f.post('routing',primary,{boundManagers:[primary]});const request=route.loginManagers[0];assert.equal(request.email,manager);
 assert.deepEqual(await f.post('login-result',primary,{id:request.id,state:'verified'}),{ok:false});
 assert.deepEqual(await f.post('login-result',manager,{id:request.id,state:'verified'}),{ok:true});
 assert.equal(f.data.youtubeFamilyManagers[1].loginRequest.state,'verified');
});
