'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const paid=require('../lib/customer-paid-delivery');
const restock=require('../lib/restock-fulfillment');
const make=(extra={})=>({id:'EHG-C1',customerId:'123456',orderType:'Subscription',source:'customer_telegram',product:'YouTube Premium',packageName:'1 Month',price:120,quantity:1,fulfillmentType:'invite',serviceTarget:'buyer@example.test',paymentStatus:'Verified',paymentVerifiedAt:'2026-12-10T14:00:00Z',paymentVerifiedBy:'SMS Activity',transactionId:'TXN1234',status:'Manual Delivery',createdAt:'2026-12-10T13:59:00Z',items:[{id:'EHG-C1-01',customerId:'123456',product:'YouTube Premium',fulfillmentType:'invite',serviceTarget:'buyer@example.test',durationDays:30,status:'Manual Delivery'}],...extra});
test('verified payment only, no reused transaction or test orders',()=>{
 const o=make(),data={orders:[o],ledger:[]};
 assert.equal(paid.paid(data,o),true);
 for(const patch of [{paymentStatus:'Pending Verification'},{isTest:true},{sandbox:true},{resellerId:'123456'},{paymentTransfer:{}},{paymentVerifiedAt:null},{transactionId:''},{status:'Refunded'}])assert.equal(paid.paid(data,make(patch)),false);
 data.orders.push(make({id:'other'}));assert.equal(paid.paid(data,o),false);
});
test('family delivery reuses original paid order and preserves amount; one preparation only',()=>{
 const o=make(),data={orders:[o],youtubeRequests:[],youtubeFamilyInvites:[],ledger:[]};
 assert.equal(paid.prepareFamily(data,o),true);assert.equal(paid.prepareFamily(data,o),false);
 assert.equal(o.status,'Pending Review');assert.equal(o.items[0].email,'buyer@example.test');assert.equal(o.deliveryMode,'Auto');assert.equal(o.price,120);
 assert.equal(data.orders.length,1);assert.equal(data.youtubeRequests.length,0);assert.equal(data.ledger.length,0);
 assert.equal(paid.familyPolicy(data,o,'999999').enabled,true);
 o.paymentStatus='Rejected';assert.equal(paid.familyPolicy(data,o,'999999'),null);
});
test('do not convert activation or ambiguous or previously delivered order into family invitation',()=>{
 for(const o of [make({packageName:'Individual'}),make({fulfillmentType:'activation'}),make({serviceTarget:'other@example.test'}),make({status:'Completed'})]){
  assert.equal(paid.prepareFamily({orders:[o]},o),false);
 }
 const o=make();o.items[0].deliveryAttempt={at:'earlier'};assert.equal(paid.prepareFamily({orders:[o]},o),false);
});
test('verified regular customer uses existing free profile queue; unpaid, manual, expired and assigned do not',()=>{
 const o=make({product:'Amazon Prime',fulfillmentType:'account',deliveryMode:'Auto',status:'Awaiting Stock',items:[{id:'i',customerId:'123456',product:'Amazon Prime',durationDays:30,status:'Awaiting Stock'}]});
 const st={id:'s',product:'Prime',status:'Available',originalExpiry:'2027-01-10',email:'demo@example.test',password:'demo',profiles:[{id:'p',profile:'Profile 1',active:true,status:'Available'}]};
 const data={orders:[o],stocks:[st],ledger:[]};const i=o.items[0];
 assert.equal(restock.choice(data,o,i,'2026-12-10').profile,st.profiles[0]);
 o.paymentStatus='Pending Verification';assert.equal(restock.choice(data,o,i,'2026-12-10'),null);
 o.paymentStatus='Verified';o.deliveryMode='Manual';assert.equal(restock.choice(data,o,i,'2026-12-10'),null);
 delete o.deliveryMode;delete o.source;assert.equal(restock.choice(data,o,i,'2026-12-10').profile,st.profiles[0]);
 st.profiles[0].customerId='654321';assert.equal(restock.choice(data,o,i,'2026-12-10'),null);
 delete st.profiles[0].customerId;st.originalExpiry='2026-12-09';assert.equal(restock.choice(data,o,i,'2026-12-10'),null);
});
test('stock VPN only and prior attempts remain blocked',()=>{
 const o=make({product:'VPN',fulfillmentType:'account',deliveryMode:'Auto',status:'Awaiting Stock',items:[{id:'i',customerId:'123456',product:'VPN',durationDays:30,status:'Awaiting Stock'}]});
 const data={orders:[o],ledger:[]};assert.equal(paid.vpnItem(data,o,o.items[0]),true);
 o.items[0].deliveryAttempt={at:'now'};assert.equal(paid.vpnItem(data,o,o.items[0]),false);
});
test('actual family claim completes original customer order once, only with verified worker result',async()=>{
 const {mount}=require('../lib/youtube-family-invites');
 const token='test-family-worker-token-for-regression',before=process.env.YOUTUBE_FAMILY_WORKER_TOKEN,oldAdmin=process.env.ADMIN_IDS;
 process.env.YOUTUBE_FAMILY_WORKER_TOKEN=token;process.env.ADMIN_IDS='999999';
 const o=make(),data={orders:[o],youtubeRequests:[],youtubeFamilyManagers:[{email:'manager@example.test',initialUsed:0}],youtubeFamilyInvites:[],ledger:[]},routes=new Map();
 let api;try{api=mount({data,save:async()=>{},requireAdmin:async()=>true,updateParent:x=>{x.status='Completed'},notifyOwner:async()=>{},onCustomerResult:async()=>{},app:{post:(r,h)=>routes.set(r,h)},bot:{command(){},telegram:{sendMessage:async()=>{}}}});}
 finally{if(before===undefined)delete process.env.YOUTUBE_FAMILY_WORKER_TOKEN;else process.env.YOUTUBE_FAMILY_WORKER_TOKEN=before;if(oldAdmin===undefined)delete process.env.ADMIN_IDS;else process.env.ADMIN_IDS=oldAdmin;}
 const post=async(route,body={})=>{let result;await routes.get('/api/youtube-family/'+route)({body:{manager:'manager@example.test',...body},get:()=> 'Bearer '+token},{set(){},json(v){result=v},sendStatus(v){result=v}});return result;};
 await api.enqueueCustomerOrders();const {job}=await post('claim');assert.equal(job.email,'buyer@example.test');
 assert.equal(o.status,'Pending Review');assert.equal(data.youtubeFamilyInvites.length,1);
 assert.deepEqual(await post('result',{...job,outcome:'sent'}),{state:'sent'});assert.equal(o.status,'Completed');assert.equal(o.items[0].status,'Completed');assert.ok(o.items[0].customerExpiry);
 assert.deepEqual(await post('claim'),{job:null});assert.equal(data.youtubeFamilyInvites.length,1);assert.equal(data.ledger.length,0);
});
