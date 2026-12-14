'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {refreshRenamedDelivery}=require('../lib/profile-rename-delivery');
function fixture(){
 const calls=[],item={id:'I1',status:'Completed',stockId:'S1',stockProfileId:'P1',profileName:'New',customerExpiry:'2027-01-01',telegramMessages:[{kind:'delivery',chatId:'12345',messageId:12},{kind:'delivery',chatId:'99999',messageId:13}]};
 return {calls,item,order:{id:'O1'},stock:{id:'S1'},profile:{id:'P1',profile:'New',customerId:'12345',assignedOrderItemId:'I1'},oldName:'Old',recipient:'12345',today:'2026-12-14',render:()=>({text:'New'}),save:async()=>{},telegram:{callApi:async(method,args)=>calls.push([method,args]),sendMessage:async(...args)=>calls.push(args)}};
}
test('edits only original recipient and tracked message',async()=>{const x=fixture();assert.equal(await refreshRenamedDelivery(x),'edited');assert.deepEqual(x.calls,[['editMessageText',{chat_id:12345,message_id:12,text:'New'}]]);});
test('failed edit sends only scoped correction, not credentials, and deduplicates',async()=>{const x=fixture();x.telegram.callApi=async()=>{throw Error('not editable')};assert.equal(await refreshRenamedDelivery(x),'notified');assert.equal(x.calls[0][0],12345);assert.match(x.calls[0][1],/Current: New/);await refreshRenamedDelivery(x);assert.equal(x.calls.length,1);});
test('released, expired, and reassigned profiles cannot notify',async()=>{for(const mutate of [x=>x.item.profileReleasedAt='yes',x=>x.item.customerExpiry='2026-12-01',x=>x.profile.assignedOrderItemId='I2',x=>x.profile.customerId='99999']){const x=fixture();mutate(x);assert.equal(await refreshRenamedDelivery(x),'skipped');assert.equal(x.calls.length,0);}});
test('missing message reference sends correction to verified recipient',async()=>{const x=fixture();x.item.telegramMessages=[];assert.equal(await refreshRenamedDelivery(x),'notified');assert.equal(x.calls[0][0],12345);});
