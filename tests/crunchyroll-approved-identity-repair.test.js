'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {applyApprovedIdentityRepair}=require('../lib/crunchyroll-approved-identity-repair');

const now=Date.parse('2026-12-18T12:15:00Z');
const email='identity-fixture@example.test';
const key='8'.repeat(64);
const route=n=>'/profiles/manage/fixture-route-'+n;

function scenario() {
  const profiles=Array.from({length:5},(_,index)=>({
    id:'STK-0900-P0'+(index+1),profile:'Legacy '+(index+1),pin:'0042',
    primary:false,status:'Available'
  }));
  profiles[0].crSyncUnconfirmed=true;
  Object.assign(profiles[3],{
    status:'Running',customerLinked:true,customerExpiry:'2027-01-10',
    assignedOrderItemId:'fixture-order-item',crSyncUnconfirmed:true,history:[{type:'CUSTOMER_LINKED'}]
  });
  for(const n of [2,3,5])Object.assign(profiles[n-1],{crProfileRoute:route(n),crIdentityEmail:email});
  const scan={
    at:'2026-12-18T12:05:00Z', liveCount:5, stockCount:5, missing:[],
    unresolved:[profiles[0].profile,profiles[3].profile],
    unmapped:[{name:'Profile Alpha',route:route(1),primary:false},{name:'Profile Beta',route:route(4),primary:true}],
    identities:[2,3,5].map(n=>({id:profiles[n-1].id,name:profiles[n-1].profile,route:route(n),state:'MATCHED'}))
  };
  const stock={id:'STK-0900',product:'Crunchyroll',email,profiles,crProfileSync:scan};
  const data={
    stocks:[stock,{id:'STK-0901',email,profiles:[{id:'STK-0901-P01',profile:'Different legacy slot'}]}],
    customers:{fixture:{id:'fixture',currentStockId:stock.id}},
    orders:[{id:'order-fixture',items:[{id:'fixture-order-item',stockId:stock.id,stockProfileId:profiles[3].id,profileName:profiles[3].profile}]}]
  };
  const approval={
    id:'crid-dddddddd-dddd-dddd-dddd-dddddddddddd',stockId:stock.id,accountWitnessKey:key,
    accountFingerprint:createHmac('sha256',key).update(email).digest('hex'),
    persistedScanAt:scan.at,liveVerifiedAt:'2026-12-18T12:14:00Z',expiresAt:'2026-12-18T12:40:00Z',
    mappings:scan.unmapped.map((slot,index)=>({...slot,profileId:profiles[index?3:0].id,
      customerLinked:index===1,customerExpiry:index?'2027-01-10':null}))
  };
  return {data,approval,stock};
}

test('approved identities are saved together with audit, leaving the linked profile and order data intact',async()=>{
  const {data,approval,stock}=scenario();
  const before=structuredClone(data);
  let calls=0;
  const save=async opts=>{
    assert.equal(opts.strict,true);
    calls++;
    assert.equal(stock.profiles[0].crProfileRoute,route(1));
    assert.equal(stock.profiles[3].crProfileRoute,route(4));
  };
  assert.deepEqual(await applyApprovedIdentityRepair(data,approval,save,now),{repaired:2,already:false});
  assert.equal(stock.profiles[3].profile,before.stocks[0].profiles[3].profile);
  assert.equal(stock.profiles[3].pin,before.stocks[0].profiles[3].pin);
  assert.equal(stock.profiles[3].customerLinked,true);
  assert.equal(stock.profiles[3].customerExpiry,'2027-01-10');
  assert.equal(stock.profiles[3].assignedOrderItemId,'fixture-order-item');
  assert.equal(stock.profiles[3].primary,true);
  assert.equal(stock.profiles[3].history[0].type,'CUSTOMER_LINKED');
  assert.equal(stock.profiles[3].history[1].approvalId,approval.id);
  assert.equal(stock.profiles[0].history[0].source,'explicit-administrator-approval');
  assert.deepEqual(data.orders,before.orders);
  assert.deepEqual(data.customers,before.customers);
  assert.deepEqual(data.stocks[1],before.stocks[1]);
  assert.deepEqual(stock.crProfileSync,before.stocks[0].crProfileSync);
  assert.deepEqual(await applyApprovedIdentityRepair(data,approval,save,now),{repaired:0,already:true});
  assert.equal(calls,1);
});

test('a duplicate live route, competing account claim, changed caregiver link or stale scan blocks both mappings',async()=>{
  const cases=[
    [x=>{x.approval.mappings[1].route=x.approval.mappings[0].route;},'APPROVAL_DUPLICATE_OR_INVALID'],
    [x=>{x.data.stocks[1].profiles[0].profile=x.approval.mappings[1].name;},'IDENTITY_ALREADY_CLAIMED'],
    [x=>{x.stock.profiles[3].customerExpiry='2027-01-11';},'CUSTOMER_LINK_CHANGED'],
    [x=>{x.stock.crProfileSync.at='2026-12-18T12:10:00Z';},'VERIFIED_SCAN_CHANGED'],
    [x=>{x.stock.email='other-fixture@example.test';},'ACCOUNT_PROOF_MISMATCH']
  ];
  for (const [mutate,reason] of cases) {
    const x=scenario();
    mutate(x);
    const before=structuredClone(x.data);
    await assert.rejects(applyApprovedIdentityRepair(x.data,x.approval,()=>assert.fail('unsafe write'),now),
      error=>error.message===reason);
    assert.deepEqual(x.data,before);
  }
});

test('a rejected durable save restores both stock identities and audit arrays',async()=>{
  const {data,approval}=scenario();
  const before=structuredClone(data);
  await assert.rejects(applyApprovedIdentityRepair(data,approval,async()=>{throw Error('isolated database rejection');},now));
  assert.deepEqual(data,before);
});
