'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {recoveryToken}=require('../lib/cr-login-hold-recovery');
const job={id:'job-1',stockId:'STK-0003',email:'example@example.test',status:'queued',queuedAt:100};
const base={hold:{email:job.email,code:'CRUNCHYROLL_LOGIN_REDIRECT_TIMEOUT',approval:false},stockId:job.stockId,email:job.email,jobs:[job],after:0,workerPresent:false,consumed:''};
test('detached transient hold can recover a confirmed queued command exactly once',()=>{
 assert.equal(recoveryToken(base),'job-1:0');
 assert.equal(recoveryToken({...base,consumed:'job-1:0'}),'');
 assert.equal(recoveryToken({...base,consumed:'job-1:0',jobs:[{...job,wakeAt:200}]}),'job-1:200');
});
test('preserve security, credentials, rate limit, ambiguous and live-worker holds',()=>{
 for(const hold of [{...base.hold,approval:true},...['VERIFICATION_REQUIRED','CRUNCHYROLL_LOGIN_CREDENTIALS_REJECTED','CRUNCHYROLL_LOGIN_HTTP_REJECTED','CRUNCHYROLL_LOGIN_ACCESS_DENIED','CRUNCHYROLL_LOGIN_RATE_LIMITED',''].map(code=>({...base.hold,code}))])assert.equal(recoveryToken({...base,hold}),'');
 assert.equal(recoveryToken({...base,workerPresent:true}),'');
 assert.equal(recoveryToken({...base,workerPresent:undefined}),'');
});
test('wrong account, canceled job, and paused job do not trigger recovery',()=>{
 assert.equal(recoveryToken({...base,jobs:[{...job,status:'cancelled'}]}),'');
 assert.equal(recoveryToken({...base,email:'other@example.test'}),'');
 assert.equal(recoveryToken({...base,after:101}),'');
 assert.equal(recoveryToken({...base,jobs:[{...job,stockId:'STK-0004'}]}),'');
});
test('dispatcher preserves existing profile holds, verification and busy-job protections',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../lib/crunchyroll-stock.js'),'utf8');
 assert.ok(source.includes("CR_STALE_PROFILE_HOLD_CLEARED"));
 assert.ok(source.includes("CR_STALE_LOGIN_HOLD_RECOVERED"));
 assert.ok(source.includes("req.body.workerPresent===false&&req.body.waitingForLogin!==true&&req.body.waitingForProfile!==true&&!hostedBusy"));
 assert.ok(source.includes("recoveredLoginJobs.set(id,token)"));
});
