'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {memoryPressure,createIdleMemoryGuard}=require('../hosted-worker/memory-guard');
test('reclaimable cache is not confused with active pressure',()=>{
 const values={'/sys/fs/cgroup/memory.current':'990','/sys/fs/cgroup/memory.max':'1000','/sys/fs/cgroup/memory.stat':'inactive_file 400\n'};
 const m=memoryPressure(p=>{if(!(p in values))throw Error('missing');return values[p]});
 assert.equal(m.workingSet,590);assert.equal(m.percent,59);
});
test('unknown cache information fails closed',()=>{
 const m=memoryPressure(p=>p.endsWith('memory.current')?'980':p.endsWith('memory.max')?'1000':(()=>{throw Error('missing')})());
 assert.equal(m.percent,null);
});
test('guard requires sustained idle, resets on activity, respects restart cooldown',()=>{
 const guard=createIdleMemoryGuard({idleMs:300,cooldownMs:1000});
 const sample=(now,idle=true,pressure=98,lastRestart=0)=>guard({now,idle,pressure,lastRestart});
 assert.equal(sample(1000),false);
 assert.equal(sample(1200,false),false);
 assert.equal(sample(1300),false);
 assert.equal(sample(1600),true);
 assert.equal(sample(1700,true,98,1600),false);
 assert.equal(sample(2000,true,98,1600),false);
 assert.equal(sample(2600,true,98,1600),true);
 assert.equal(sample(3000,true,80),false);
});
