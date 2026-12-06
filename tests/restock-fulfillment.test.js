'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const q=require('../lib/restock-fulfillment');
const today=()=> '2026-12-06';
function setup(){
 const data={resellers:{'123456':{active:true}},orders:[],stocks:[],ledger:[{id:'sale'}]};
 const order=(id,createdAt,quantity=1,extra={})=>{const o={id,createdAt,resellerId:'123456',customerId:'123456',deliveryMode:'Auto',paymentStatus:'Due',status:'Awaiting Stock',items:Array.from({length:quantity},(_,i)=>({id:id+'-'+i,customerId:'123456',product:'Amazon Prime',durationDays:30,status:'Awaiting Stock'})),...extra};data.orders.push(o);return o;};
 const stock=(id,product='Prime',expiry='2027-01-06',profiles=1)=>{const st={id,product,originalExpiry:expiry,status:'Available',lifecycleStatus:'Active',email:'sample@example.com',password:'sample',profiles:Array.from({length:profiles},(_,i)=>({id:id+'-'+i,profile:'Profile '+i,active:true,status:'Available'}))};data.stocks.push(st);return st;};
 let sends=0;
 const deps={today,assign:async(o,i,s,p)=>{i.status='Processing';i.stockId=s.id;i.stockProfileId=p.id;p.reservedForItemId=i.id;},deliver:async(o,i)=>{sends++;i.status='Completed';i.deliveredAt='2026-12-06T00:00:00Z';}};
 return {data,order,stock,deps,sends:()=>sends};
}
test('restock fulfills oldest matching existing order, waits for real profile, then fills remaining without extra ledger entries',async()=>{
 const x=setup(),newer=x.order('new','2026-12-06T02:00:00Z'),older=x.order('old','2026-12-06T01:00:00Z',2);
 x.stock('empty','Prime','2027-01-06',0);x.stock('other','Crunchyroll');x.stock('expired','Prime','2026-12-05');
 assert.equal((await q.fulfill(x.data,older,x.deps)).length,0);
 x.stock('ready');for(const o of q.ordered(x.data))await q.fulfill(x.data,o,x.deps);
 assert.equal(older.items[0].status,'Completed');assert.equal(older.items[1].status,'Awaiting Stock');assert.equal(newer.items[0].status,'Awaiting Stock');
 x.stock('restock','Prime','2027-01-06',2);for(const o of q.ordered(x.data))await q.fulfill(x.data,o,x.deps);
 assert.equal(x.sends(),3);assert.equal(x.data.ledger.length,1);assert.equal(x.data.orders.length,2);
 for(const o of q.ordered(x.data))await q.fulfill(x.data,o,x.deps);assert.equal(x.sends(),3);
});
test('manual, cancelled, inactive and uncertain-delivery items are not eligible',()=>{
 const x=setup();x.stock('available');
 const manual=x.order('m','1',1,{deliveryMode:'Manual'}),cancel=x.order('c','1',1,{status:'Cancelled'}),old=x.order('a','1',4);
 old.items[0].deliveryAttempt={at:'earlier'};old.items[1].deliveryError='unknown';old.items[2].status='Cancelled';old.items[3].telegramMessages=[{kind:'delivery'}];
 for(const o of [manual,cancel,old])for(const i of o.items)assert.equal(q.choice(x.data,o,i,today()),null);
 const active=x.order('active','1');x.data.resellers['123456'].active=false;assert.equal(q.choice(x.data,active,active.items[0],today()),null);
});
test('serialized delivery jobs cannot overlap and failure does not block subsequent jobs',async()=>{
 const run=q.serial(),events=[];
 const a=run(async()=>{events.push('a-start');await Promise.resolve();events.push('a-end');throw Error('fail');});
 const b=run(async()=>{events.push('b');return 1;});
 await a.catch(()=>{});assert.equal(await b,1);assert.deepEqual(events,['a-start','a-end','b']);
});
test('uncertain send stays reserved and never gets a second automatic delivery',async()=>{
 const x=setup(),o=x.order('a','1');x.stock('first');x.stock('second');
 x.deps.deliver=async(o,i)=>{i.deliveryAttempt={at:'now'};throw Error('timeout');};
 const first=await q.fulfill(x.data,o,x.deps);assert.equal(first.length,1);assert.equal(first[0].delivered,false);
 assert.equal((await q.fulfill(x.data,o,x.deps)).length,0);assert.equal(o.items[0].stockId,'first');assert.equal(x.data.ledger.length,1);
});

test('reactivated expired Amazon Prime profile is immediately eligible for an existing waiting order',async()=>{
 const domain=require('../lib/domain'),customer=require('../lib/customer-delivery');
 const x=setup(),o=x.order('pending','2026-12-06T01:00:00Z');
 const st=x.stock('reactivated','Prime','2027-01-06'),p=st.profiles[0];
 Object.assign(p,{customerId:'654321',customerLinked:true,customerExpiry:'2026-12-05',resellerId:'654321',assignedOrderItemId:'old-item',status:'Expired'});
 st.status='Fully Allocated';
 assert.equal(q.choice(x.data,o,o.items[0],today()),null);
 domain.reactivateExpiredProfile(st,p.id,{by:'admin',now:'2026-12-06T12:00:00+06:00',data:x.data});
 assert.equal(p.status,'Available');assert.equal(p.history.length,1);
 assert.equal(q.choice(x.data,o,o.items[0],today()).profile,p);
 let sent=0;
 const results=await q.fulfill(x.data,o,{today,assign:async(o,i,s,p)=>customer.assign(o,i,s,p,today()),deliver:async(o,i)=>{assert.equal(customer.recipient(o,i),o.resellerId);assert.equal(customer.stockError(o,i,st,p,today()),'');sent++;domain.markResellerDeliverySuccess(o,i,p,st);}});
 assert.equal(results[0].delivered,true);assert.equal(sent,1);assert.equal(o.status,'Completed');assert.equal(o.items[0].stockProfileId,p.id);assert.equal(x.data.ledger.length,1);
 assert.equal((await q.fulfill(x.data,o,x.deps)).length,0);
});
test('reactivation and startup both invoke the pending delivery queue after persistence',()=>{
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','index.js'),'utf8');
 assert.match(source,/domain\.reactivateExpiredProfile\(st,ctx\.match\[2\],[^\n]*?await saveData\(\{strict:true\}\);await stockBecameAvailable\(\)/);
 assert.match(source,/domain\.reactivateExpiredProfile\(st,p\.id,[^\n]*?await saveData\(\{strict:true\}\);await stockBecameAvailable\(\)/);
 assert.match(source,/await stockBecameAvailable\(\);\s*setInterval\(\(\)=>stockBecameAvailable/);
});

test('background restock scan excludes old sandbox orders without disabling explicit tests',()=>{
 const x=setup(),o=x.order('live','1'),sb=require('../lib/sandbox-reseller');
 x.data.resellers[sb.UID]={active:true};
 const sandboxOrder=x.order('test','0',1,{resellerId:sb.UID,customerId:sb.UID,isTest:true,sandbox:true});
 sandboxOrder.items[0].customerId=sb.UID;
 assert.equal(q.eligible(x.data,sandboxOrder,sandboxOrder.items[0]),true);
 assert.deepEqual(q.ordered(x.data).map(o=>o.id),['live']);
});
