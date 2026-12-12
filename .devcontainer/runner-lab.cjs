'use strict';
const http=require('node:http'),{spawn}=require('node:child_process'),path=require('node:path');
const root=path.resolve(__dirname,'..');
let state={status:'READY',output:'Waiting for a test command.'};
const dashboard=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>EH Runner Lab</title><style>body{font:16px system-ui;background:#10141c;color:#e9eef8;max-width:720px;margin:40px auto;padding:16px}section{border:1px solid #344053;padding:20px;border-radius:16px}button{background:#b7e5cf;color:#10271c;border:0;border-radius:10px;padding:14px;font:inherit;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}small{color:#adb9cf}</style></head><body><small>EH GAMESHOP / DEVELOPMENT ONLY</small><h1>Profile Runner Lab</h1><section><h2 id="status">READY</h2><p>Local fixture only · no live accounts or stock</p><button id="run">RUN /crsync TEST</button><pre id="output"></pre></section><script>const s=document.getElementById('status'),o=document.getElementById('output'),b=document.getElementById('run');async function update(){try{const r=await fetch('/status',{cache:'no-store'});const x=await r.json();s.textContent=x.status;o.textContent=x.output;b.disabled=x.status==='RUNNING';}catch{s.textContent='OFFLINE';}}b.onclick=async()=>{b.disabled=true;try{await fetch('/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command:'/crsync TEST'})});}finally{await update();}};update();setInterval(update,1200);</script></body></html>`;
const fixture='<!doctype html><title>Local profile picker fixture</title><h1>Choose a test profile</h1><button id="pick" onclick="document.getElementById(\'email\').hidden=false;this.hidden=true">Test Profile</button><p id="email" hidden>fixture@example.test</p>';
function run(){
 state={status:'RUNNING',output:'Starting isolated tests...\n'};
 const env={PATH:process.env.PATH,HOME:process.env.HOME,DISPLAY:process.env.DISPLAY||':1',LANG:process.env.LANG||'C.UTF-8'};
 const child=spawn(process.execPath,['--test','hosted-worker/session-hygiene.test.js','.devcontainer/browser-fixture.test.cjs'],{cwd:root,env,stdio:['ignore','pipe','pipe']});
 const append=b=>{state.output=(state.output+b.toString()).slice(-24000);};
 child.stdout.on('data',append);child.stderr.on('data',append);
 const timeout=setTimeout(()=>{child.kill('SIGTERM');},120000);
 child.on('error',e=>{clearTimeout(timeout);state.status='FAILED';append(e.message);});
 child.on('close',code=>{clearTimeout(timeout);state.status=code===0?'PASSED':'FAILED';});
}
http.createServer(async(req,res)=>{
 const send=(status,type,body)=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(body);};
 const json=(status,data)=>send(status,'application/json',JSON.stringify(data));
 if(req.method==='GET'){
  if(req.url==='/')return send(200,'text/html; charset=utf-8',dashboard);
  if(req.url==='/fixture')return send(200,'text/html; charset=utf-8',fixture);
  if(req.url==='/health')return json(200,{ok:true});
  if(req.url==='/status')return json(200,state);
 }
 if(req.method==='POST'&&req.url==='/run'){
  if(req.headers['content-type']!=='application/json')return json(415,{error:'JSON required'});
  let body='';try{for await(const chunk of req){body+=chunk;if(body.length>256)return json(413,{error:'Too large'});}if(JSON.parse(body).command!=='/crsync TEST')return json(400,{error:'Only /crsync TEST is allowed'});}catch{return json(400,{error:'Invalid command'});}
  if(state.status==='RUNNING')return json(409,{error:'Test already running'});
  run();return json(202,{status:'RUNNING'});
 }
 return json(404,{error:'Not found'});
}).listen(8080,'127.0.0.1',()=>console.log('EH Runner Lab listening on port 8080'));
