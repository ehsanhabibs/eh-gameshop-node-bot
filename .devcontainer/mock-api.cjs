'use strict';
const https=require('node:https'),fs=require('node:fs'),{timingSafeEqual}=require('node:crypto');
const dir='/data/lab',cfg=JSON.parse(fs.readFileSync(dir+'/config.json','utf8'));
const {email,stockId,key,bridge,ticket,admin}=cfg;
const eq=(a,b)=>typeof a==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
let ticketUsed=false;
const server=https.createServer({key:fs.readFileSync(dir+'/tls.key'),cert:fs.readFileSync(dir+'/tls.crt')},async(req,res)=>{
 const reply=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
 if(req.method==='GET'&&req.url==='/health')return reply(200,{ok:true});
 if(req.method!=='POST')return reply(404,{});
 let body='';try{for await(const chunk of req){body+=chunk;if(body.length>65536)return reply(413,{});}body=JSON.parse(body||'{}');}catch{return reply(400,{});}
 if(!body||typeof body!=='object'||Array.isArray(body))return reply(400,{});
 const path=req.url;
 const bridgeOk=eq(req.headers['x-cr-profile-bridge'],bridge);
 const workerOk=eq(req.headers.authorization,'Bearer '+key);
 if(path==='/api/cr-worker/desktop-access'){
  if(!bridgeOk)return reply(403,{});
  if(body.action==='open'&&eq(body.ticket,ticket)&&body.stockId===stockId&&!ticketUsed){ticketUsed=true;return reply(200,{admin,stockId,key});}
  if(!eq(body.ticket,admin))return reply(401,{});
  if(body.action==='inventory')return reply(200,{accounts:[{stockId,email}]});
  if(body.action==='select'&&body.email===email)return reply(200,{stockId,key});
  return reply(404,{});
 }
 if(path==='/api/cr-worker/dispatch'&&bridgeOk)return reply(200,{});
 if(!workerOk)return reply(401,{});
 if(path==='/api/cr-worker/claim')return reply(200,{job:null});
 if(path==='/api/cr-worker/queue')return reply(200,{pending:false});
 if(path==='/api/cr-worker/profile-options')return reply(200,{profiles:[]});
 if(path==='/api/cr-worker/membership-claim')return reply(200,{check:null});
 if(path==='/api/cr-worker/login-state')return reply(200,{ok:true});
 return reply(403,{error:'LAB_ENDPOINT_DISABLED'});
});
server.listen(8443,'127.0.0.1',()=>console.log('Local isolated API ready'));
