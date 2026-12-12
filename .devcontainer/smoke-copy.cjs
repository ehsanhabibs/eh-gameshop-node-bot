'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const cfg=JSON.parse(fs.readFileSync('/data/lab/config.json','utf8'));
 const base='http://127.0.0.1:8080';
 const ready=await fetch(base+'/ready');assert.equal(ready.status,200);assert.equal(await ready.text(),'DESKTOP_RUNNING');
 const chrome=await fetch('http://127.0.0.1:9222/json/version');assert.equal(chrome.status,200);assert.ok((await chrome.json()).Browser);
 const denied=await fetch(base+'/vnc.html');assert.equal(denied.status,401);
 const access=await fetch(base+'/access',{method:'POST',body:new URLSearchParams({ticket:cfg.ticket})});
 assert.equal(access.status,204);
 const cookie=access.headers.get('set-cookie').split(';')[0];
 const dashboard=await fetch(base+'/',{headers:{cookie}});assert.equal(dashboard.status,200);assert.match(await dashboard.text(),/ISOLATED CODESPACES TEST COPY/);
 const vnc=await fetch(base+'/vnc.html',{headers:{cookie}});assert.equal(vnc.status,200);assert.match(await vnc.text(),/noVNC/i);
 const call=(path,body)=>fetch('https://127.0.0.1:8443/api/cr-worker/'+path,{method:'POST',headers:{Authorization:'Bearer '+cfg.key,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const claim=await call('claim',{email:cfg.email});assert.deepEqual(await claim.json(),{job:null});
 const password=await call('session-login',{email:cfg.email});assert.equal(password.status,403);
 const mutation=await call('result',{});assert.equal(mutation.status,403);
 console.log('PASS: Chrome runtime, dashboard session, noVNC assets, isolated empty queue and denied production-style writes');
})().catch(e=>{console.error(e.name+': '+e.message);process.exitCode=1;});
