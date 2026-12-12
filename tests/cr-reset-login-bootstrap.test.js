'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../lib/crunchyroll-stock.js'),'utf8');
const start=src.indexOf('    if(req.body?.resetLoginOnly===true){'),end=src.indexOf('    const oldAfter = dispatchAfter;',start);
const block=src.slice(start,end);
test('reset dispatch accepts only fresh explicit login, not old work or inspection',()=>{
 const now=Date.now(),after=now-60000,stock={id:'STK-0003',email:'fixture@example.test'};
 const run=(login,busy=false)=>new Function('req','res','after','hostedBusy','jobs','loginRequests','current','isCrunchyrollStock','normalized','workerKey','deploymentCutoff',block)({body:{resetLoginOnly:true}},{json:x=>x},after,()=>busy,()=>({}),new Map([[stock.id,login]]),()=>stock,()=>true,s=>s.toLowerCase(),()=> 'scoped-fixture-key',0);
 const fresh={id:'fixture',email:stock.email,action:'prepare',at:now-1000,explicitLogin:true};
 assert.equal(run(fresh).login.explicit,true);
 for(const entry of [{...fresh,explicitLogin:false},{...fresh,at:after-1},{...fresh,action:'retry'},{...fresh,email:'wrong@example.test'}])assert.equal(run(entry).stockId,null);
 assert.equal(run(fresh,true).stockId,null);
});
