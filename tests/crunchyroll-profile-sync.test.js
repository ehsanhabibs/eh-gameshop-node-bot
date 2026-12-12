const test=require('node:test');const assert=require('node:assert/strict');
const {reconcileProfiles}=require('../lib/crunchyroll-profile-sync');
const {isAvailableProfile,findAvailableProfile}=require('../lib/domain');
const email='account@example.test';
const p=(name,id,primary=false)=>({name,route:'/profiles/manage/'+id,primary});
test('initial mapping reports external profiles, real capacity and preserves original assignment',()=>{
 const stock={email,profiles:[{id:'local1',profile:'Kenzo',customerId:'customerA',assignedOrderItemId:'itemA',pin:'1234'}]};
 const result=reconcileProfiles(stock,[p('Kenzo','abc',true),p('Farian Ahmed','xyz')],email);
 assert.equal(result.report.freeSlots,3);assert.equal(result.report.unmapped[0].name,'Farian Ahmed');
 assert.equal(result.profiles[0].crProfileRoute,'/profiles/manage/abc');assert.equal(result.profiles[0].customerId,'customerA');
 assert.equal(result.profiles[0].pin,'1234');assert.equal(result.profiles.length,1);assert.equal(stock.profiles[0].crProfileRoute,undefined);
 const renamed=reconcileProfiles({...stock,profiles:result.profiles},[p('Nova','abc',true),p('Farian Ahmed','xyz')],email);
 assert.equal(renamed.profiles[0].profile,'Nova');assert.equal(renamed.profiles[0].assignedOrderItemId,'itemA');assert.equal(renamed.profiles[0].history.find(h=>h.type==='CR_PROFILE_NAME_SYNC').oldName,'Kenzo');assert.equal(renamed.profiles[0].history.find(h=>h.type==='CR_PROFILE_IDENTITY_LINKED').route,'/profiles/manage/abc');
 assert.equal(renamed.report.changed.length,1);
});
test('same name with a new identity is not silently reassigned or sold',()=>{
 const stock={email,profiles:[{id:'local1',profile:'Kenzo',crProfileRoute:'/profiles/manage/abc',crIdentityEmail:email,status:'Available'}]};
 const result=reconcileProfiles(stock,[p('Kenzo','newid',true)],email);
 assert.equal(result.profiles[0].crSyncMissing,true);assert.equal(result.report.unmapped.length,1);
 assert.equal(isAvailableProfile(result.profiles[0]),false);
 assert.equal(findAvailableProfile({profiles:result.profiles},{id:'order'}),null);
});
test('unknown legacy mapping stays unconfirmed and invalid snapshots cannot change stock',()=>{
 const stock={email,profiles:[{id:'local1',profile:'Kenzo'}]};
 const result=reconcileProfiles(stock,[p('Nova','abc',true)],email);
 assert.equal(result.profiles[0].crSyncUnconfirmed,true);assert.equal(isAvailableProfile(result.profiles[0]),false);
 assert.throws(()=>reconcileProfiles(stock,[p('Nova','abc',true)],'wrong@example.test'),/INCOMPLETE/);
 assert.throws(()=>reconcileProfiles(stock,[p('Nova','abc',true),p('Other','abc')],email),/INCOMPLETE/);
 assert.equal(stock.profiles[0].profile,'Kenzo');
});

test('report exposes stable site IDs without linking unknown owners',()=>{
 const stock={email,profiles:[{id:'original',profile:'Gold Fish',crProfileRoute:'/profiles/manage/old',crIdentityEmail:email,assignedOrderItemId:'order-1'}]};
 const renamed=reconcileProfiles(stock,[p('Joy','old',true)],email);
 assert.equal(renamed.report.identities[0].state,'RENAMED');
 assert.equal(renamed.profiles[0].assignedOrderItemId,'order-1');
 const replaced=reconcileProfiles({...stock,profiles:renamed.profiles},[p('Joy','new',true)],email);
 assert.equal(replaced.report.identities[0].state,'MISSING');
 assert.equal(replaced.report.unmapped[0].route,'/profiles/manage/new');
 assert.equal(replaced.profiles[0].assignedOrderItemId,'order-1');
});
