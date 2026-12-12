'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http');
(async()=>{
 const cfg=JSON.parse(fs.readFileSync('/data/lab/config.json','utf8'));
 const base='http://127.0.0.1:8080';
 const ready=await fetch(base+'/ready');assert.equal(ready.status,200);assert.equal(await ready.text(),'DESKTOP_RUNNING');
 const chrome=await fetch('http://127.0.0.1:9222/json/version');assert.equal(chrome.status,200);assert.ok((await chrome.json()).Browser);
 const denied=await fetch(base+'/vnc.html');assert.equal(denied.status,401);
 // Simulate port forwarding rewriting the HTTP Host. The configured public
 // Origin remains authoritative for actions and WebSocket upgrades.
 const access=await new Promise((resolve,reject)=>{
  http.get(base+'/',{headers:{host:'localhost:8080'}},res=>{let html='';res.on('data',c=>html+=c);res.on('end',()=>resolve({status:res.statusCode,html,cookie:res.headers['set-cookie']?.[0]}));}).on('error',reject);
 });
 assert.equal(access.status,200);assert.ok(access.cookie);assert.match(access.html,/OPEN CRUNCHYROLL BROWSER/);
 assert.match(access.html,/SELECT ACCOUNT/);assert.match(access.html,/SCAN PROFILES/);assert.match(access.html,/UPDATE &amp; RESTART/);assert.match(access.html,/VIEW LOGS/);
 const cookie=access.cookie.split(';')[0];
 const dashboard=await fetch(base+'/',{headers:{cookie}});assert.equal(dashboard.status,200);assert.match(await dashboard.text(),/PRIVATE CODESPACES RUNNER/);
 const viewer=await fetch(base+'/viewer',{headers:{cookie},redirect:'manual'});assert.equal(viewer.status,303);assert.match(viewer.headers.get('location'),/autoconnect=1/);
 const vnc=await fetch(base+'/vnc.html',{headers:{cookie}});assert.equal(vnc.status,200);assert.match(await vnc.text(),/noVNC/i);
 const token=access.html.match(/name="lab_csrf" value="([a-f0-9]{64})"/)?.[1];assert.ok(token);
 const action=(fields,headers={})=>fetch(base+'/lab/select',{method:'POST',headers:{cookie,origin:'http://localhost:8080',...headers},body:new URLSearchParams(fields),redirect:'manual'});
 assert.equal((await action({base:'1'})).status,403);
 assert.equal((await action({base:'1',lab_csrf:'0'.repeat(64)})).status,403);
 assert.equal((await action({base:'1',lab_csrf:token},{'sec-fetch-site':'cross-site'})).status,403);
 assert.equal((await action({base:'1',lab_csrf:token})).status,303);
 const other=await fetch(base+'/',{redirect:'manual'});const otherCookie=other.headers.get('set-cookie').split(';')[0];
 assert.equal((await action({base:'1',lab_csrf:token},{cookie:otherCookie})).status,403);
 const viewerPath=new URL(viewer.headers.get('location'),base).searchParams.get('path');assert.match(viewerPath,/^websockify\/[a-f0-9]{64}$/);
 const live=await fetch(base+'/live-desktop',{headers:{cookie},redirect:'manual'});assert.match(new URL(live.headers.get('location'),base).searchParams.get('path'),/^websockify-live\/[a-f0-9]{64}$/);
 const upgrade=(path,extra={})=>new Promise((resolve,reject)=>{
  const request=http.request(base+'/'+path,{headers:{cookie,origin:'http://localhost:8080',connection:'Upgrade',upgrade:'websocket','sec-websocket-version':'13','sec-websocket-key':'dGhlIHNhbXBsZSBub25jZQ==','sec-websocket-protocol':'binary',...extra}});
  request.setTimeout(5000,()=>request.destroy(Error('upgrade timeout')));
  request.on('upgrade',(response,socket)=>{socket.destroy();resolve(response.statusCode);});
  request.on('response',response=>{response.resume();resolve(response.statusCode);});
  request.on('error',reject);request.end();
 });
 assert.equal(await upgrade('websockify/'+'0'.repeat(64)),401);
 assert.equal(await upgrade(viewerPath,{'sec-fetch-site':'cross-site'}),401);
 assert.equal(await upgrade(viewerPath),101);
 const logs=await fetch(base+'/lab/logs',{headers:{cookie}});assert.equal(logs.status,200);assert.match(await logs.text(),/Update: READY/);
 const badUpdate=await fetch(base+'/lab/update',{method:'POST',headers:{cookie,origin:'http://localhost:8080'},body:new URLSearchParams({lab_csrf:'0'.repeat(64)}),redirect:'manual'});assert.equal(badUpdate.status,403);
 const status=await fetch(base+'/lab/scan-status',{headers:{cookie}});assert.deepEqual(await status.json(),{state:'IDLE'});
 const call=(path,body)=>fetch('https://127.0.0.1:8443/api/cr-worker/'+path,{method:'POST',headers:{Authorization:'Bearer '+cfg.key,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const claim=await call('claim',{email:cfg.email});assert.deepEqual(await claim.json(),{job:null});
 const password=await call('session-login',{email:cfg.email});assert.equal(password.status,403);
 const mutation=await call('result',{});assert.equal(mutation.status,403);
 console.log('PASS: direct private dashboard, proxy-host rewrite, Chrome desktop link, noVNC and isolated queue');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
