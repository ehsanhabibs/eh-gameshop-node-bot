'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../lib/crunchyroll-stock.js'),'utf8');
const chunk=src.slice(src.indexOf('  async function notifyApproval(stock)'),src.indexOf('  const accountForCommand'));
function fixture({membership=false,dashboard=false}={}){
 const sends=[],requests=new Map(),holds=new Map([['STK-0008','sample@example.test']]),prompts=new Map();
 const stock={id:'STK-0008',email:'sample@example.test',product:'Crunchyroll'};
 const build=new Function('sends','loginRequests','loginHolds','approvalPrompts','stock','membership','dashboard',`
 const normalized=s=>String(s).toLowerCase(),jobs=()=>membership||dashboard?{}:({job:{stockId:stock.id,email:stock.email,chatId:1234,status:'queued'}}),current=id=>id===stock.id?stock:null,isCrunchyrollStock=s=>s?.product==='Crunchyroll';
 const loginHoldMeta=new Map([[stock.id,{approval:true}]]),adminIds=['9123'];
 const membershipChecks=new Map(membership?[[stock.id,{email:stock.email,chatId:'1234',messageId:42,state:'queued',expires:Date.now()+10000}]]:[]);
 let n=0,callback;const randomUUID=()=>String(++n).padStart(36,'a');
 const bot={telegram:{sendMessage:async(id,msg,options)=>{sends.push({id,msg,options})},editMessageText:async(id,messageId,inline,msg,options)=>{sends.push({id,messageId,msg,options})}},action:(pattern,fn)=>{callback=fn}};
 const adminPrivate=async ctx=>ctx.admin===true&&ctx.chat.type==='private';
 ${chunk}
 return {notifyApproval,callback};`);
 return {sends,requests,holds,prompts,stock,...build(sends,requests,holds,prompts,stock,membership,dashboard)};
}
test('approval prompt goes once to requesting private admin and requires actual browser verification',async()=>{
 const f=fixture();await f.notifyApproval(f.stock);await f.notifyApproval(f.stock);
 assert.equal(f.sends.length,1);assert.equal(f.sends[0].id,1234);
 const prompt=f.prompts.get(f.stock.id);
 const call=(id,admin,action='crapprove')=>f.callback({admin,chat:{id,type:'private'},match:['',action,prompt.id],answerCbQuery:async()=>{}});
 await call(999,true);await call(1234,false);assert.equal(f.requests.size,0);
 await call(1234,true);assert.equal(f.requests.get(f.stock.id).action,'approved');
 f.holds.clear();f.requests.clear();await call(1234,true);assert.equal(f.requests.size,0);
});
test('membership requester still gets approval buttons after the prepare request was consumed',async()=>{
 const f=fixture({membership:true});await f.notifyApproval(f.stock);
 assert.equal(f.sends[0].messageId,42);assert.equal(f.sends[0].id,1234);
 assert.match(f.sends[0].options.reply_markup.inline_keyboard[0][0].callback_data,/^crapprove:/);
 const prompt=f.prompts.get(f.stock.id);
 await f.callback({admin:true,chat:{id:1234,type:'private'},match:['','crretry',prompt.id],answerCbQuery:async()=>{}});
 assert.equal(f.requests.get(f.stock.id).action,'retry');
});
test('dashboard-only sign-in approval goes to a configured private admin',async()=>{
 const f=fixture({dashboard:true});await f.notifyApproval(f.stock);
 assert.equal(f.sends[0].id,9123);
});
test('dispatch notification is scoped to actual verification challenge',()=>{
 assert.match(src,/req\.body\.waitingForLogin===true&&req\.body\.verificationRequired===true/);
 assert.match(src,/else approvalPrompts\.delete\(activeStock\.id\)/);
});
