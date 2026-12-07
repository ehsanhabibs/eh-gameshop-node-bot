'use strict';
const crypto=require('node:crypto');
const {inflateRawSync}=require('node:zlib');
const {parsePurchaseHistory}=require('./play-purchase-history');
const SCOPE='https://www.googleapis.com/auth/dataportability.play.purchases';
const API='https://dataportability.googleapis.com/v1';
const MAX_ARCHIVE=16*1024*1024, MAX_JSON=2*1024*1024, SESSION_MS=50*60*1000;
const random=()=>crypto.randomBytes(32).toString('base64url');
const hash=s=>crypto.createHash('sha256').update(s).digest('base64url');
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const isPurchaseFile=name=>/(?:^|\/)(?:purchases|purchase history)\.json$/i.test(name);
function archiveRows(b) {
  if(!Buffer.isBuffer(b)||b.length>MAX_ARCHIVE)throw Error('Archive size');
  if(/^[\s\uFEFF]*[\[{]/.test(b.subarray(0,64).toString('utf8')))return parsePurchaseHistory(b.toString('utf8'));
  // Read ZIP central directory, never extract to disk; enforce decompression limits.
  let end=-1;
  for(let p=b.length-22;p>=Math.max(0,b.length-65557);p--)if(b.readUInt32LE(p)===0x06054b50&&p+22+b.readUInt16LE(p+20)===b.length){end=p;break;}
  if(end<0||b.readUInt16LE(end+4)||b.readUInt16LE(end+6))throw Error('Unsupported ZIP');
  const count=b.readUInt16LE(end+10),size=b.readUInt32LE(end+12),offset=b.readUInt32LE(end+16);
  if(count>500||offset+size>end)throw Error('ZIP directory limit');
  let p=offset,total=0,found=0;const rows=[];
  for(let i=0;i<count;i++){
    if(p+46>offset+size||b.readUInt32LE(p)!==0x02014b50)throw Error('ZIP directory');
    const flags=b.readUInt16LE(p+8),method=b.readUInt16LE(p+10),compressed=b.readUInt32LE(p+20),plain=b.readUInt32LE(p+24);
    const n=b.readUInt16LE(p+28),extra=b.readUInt16LE(p+30),comment=b.readUInt16LE(p+32),local=b.readUInt32LE(p+42);
    if(p+46+n+extra+comment>offset+size)throw Error('ZIP entry');
    const name=b.subarray(p+46,p+46+n).toString('utf8');p+=46+n+extra+comment;
    if(!isPurchaseFile(name))continue;
    if(++found>16||(flags&1)||![0,8].includes(method)||plain>MAX_JSON||total+plain>MAX_JSON)throw Error('Purchase file limit');
    if(local+30>offset||b.readUInt32LE(local)!==0x04034b50)throw Error('ZIP local entry');
    const start=local+30+b.readUInt16LE(local+26)+b.readUInt16LE(local+28);
    if(start+compressed>offset)throw Error('ZIP entry bounds');
    const bytes=b.subarray(start,start+compressed);
    const out=method===0?bytes:inflateRawSync(bytes,{maxOutputLength:MAX_JSON});
    if(out.length!==plain)throw Error('ZIP length mismatch');
    total+=out.length;rows.push(...parsePurchaseHistory(out.toString('utf8')));
    if(rows.length>5000)throw Error('Record limit');
  }
  if(!found)throw Error('Purchase JSON not found');
  return rows;
}
async function boundedDownload(url,fetcher=fetch){
  const u=new URL(url);
  if(u.protocol!=='https:'||u.username||u.password||u.port||!(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com')))throw Error('Unexpected Google archive host');
  const response=await fetcher(u,{redirect:'error',signal:AbortSignal.timeout(30000)});
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))>MAX_ARCHIVE)throw Error('Archive download failed');
  const reader=response.body.getReader();const parts=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_ARCHIVE)throw Error('Archive limit');parts.push(Buffer.from(value));}}
  finally{await reader.cancel().catch(()=>{});}
  return Buffer.concat(parts);
}
function createPlayHistoryAuto({bot,isAdmin,env=process.env,fetcher=fetch,now=Date.now}){
  const sessions=new Map(),states=new Map(),links=new Map(),byUser=new Map();
  const enabled=()=>env.PLAY_HISTORY_AUTO==='1'&&env.PLAY_HISTORY_CLIENT_ID&&env.PLAY_HISTORY_CLIENT_SECRET&&env.PLAY_HISTORY_REDIRECT_URI;
  function config(){
    if(!enabled())return null;
    try{const u=new URL(env.PLAY_HISTORY_REDIRECT_URI);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/playhistory/oauth/callback')return null;return {redirect:u.href,origin:u.origin};}catch{return null;}
  }
  async function request(url,options={}){
    const res=await fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!res.ok)throw Error('Google request failed');
    return res.json();
  }
  async function revoke(token){if(!token)return;try{await fetcher('https://oauth2.googleapis.com/revoke',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token}),redirect:'error',signal:AbortSignal.timeout(10000)});}catch{}}
  async function dispose(s){
    if(!s)return;s.cancelled=true;clearTimeout(s.timer);
    sessions.delete(s.sid);states.delete(s.state);links.delete(s.link);
    if(byUser.get(s.uid)===s)byUser.delete(s.uid);
    const token=s.token;s.token=null;s.rows=null;await revoke(token);
  }
  function live(s){return s&&!s.cancelled&&s.expires>now();}
  function getSession(req){const m=String(req.headers.cookie||'').match(/(?:^|;\s*)eh_playhistory=([A-Za-z0-9_-]{43})(?:;|$)/);const s=m&&sessions.get(m[1]);return live(s)?s:null;}
  const headers=res=>res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
  function page(res,title,body,refresh=false,status=200){
    headers(res);return res.status(status).type('html').send('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+(refresh?'<meta http-equiv="refresh" content="15">':'')+'<title>'+esc(title)+'</title><style>body{font:16px system-ui;background:#101318;color:#e7eaf0;margin:24px auto;padding:16px;max-width:760px}button,input{font:inherit;padding:10px}table{border-collapse:collapse;width:100%;overflow-wrap:anywhere}td,th{border-bottom:1px solid #414650;padding:8px;text-align:left}a{color:#9bc5ff}</style></head><body><h1>'+esc(title)+'</h1>'+body+'</body></html>');
  }
  function setCookie(res,s){res.cookie('eh_playhistory',s.sid,{httpOnly:true,secure:true,sameSite:'lax',path:'/playhistory',maxAge:SESSION_MS});}
  function tokenHeaders(s){return {Authorization:'Bearer '+s.token,'Content-Type':'application/json'};}
  function schedule(s){if(live(s)){s.timer=setTimeout(()=>void poll(s),20000);s.timer.unref?.();}}
  async function poll(s){
    if(!live(s))return dispose(s);
    try{
      const result=await request(API+'/archiveJobs/'+encodeURIComponent(s.job)+'/portabilityArchiveState',{headers:tokenHeaders(s)});
      if(!live(s))return;
      if(result.state==='IN_PROGRESS'){schedule(s);return;}
      if(result.state!=='COMPLETE'||!Array.isArray(result.urls)||!result.urls.length||result.urls.length>4)throw Error('Archive unavailable');
      const rows=[];
      for(const url of result.urls){if(!live(s))return;rows.push(...archiveRows(await boundedDownload(url,fetcher)));if(rows.length>5000)throw Error('Record limit');}
      if(!live(s))return;
      s.rows=rows.sort((a,b)=>(b.date||'').localeCompare(a.date||''));s.status='COMPLETE';
    }catch{if(live(s))s.status='FAILED';}
    finally{if(s.status==='COMPLETE'||s.status==='FAILED'){const token=s.token;s.token=null;await revoke(token);}}
  }
  const purge=setInterval(()=>{for(const s of byUser.values())if(!live(s))void dispose(s);},30000);purge.unref?.();
  bot.command('playhistory_auto',async ctx=>{
    if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;
    const c=config();if(!c)return ctx.reply('GOOGLE PLAY • AUTO CHECK\nNot configured. Requires an approved Google Data Portability app and supported account region. Use /playhistory for export import.');
    const uid=String(ctx.from.id);await dispose(byUser.get(uid));
    const s={uid,sid:random(),link:random(),expires:now()+SESSION_MS,status:'WAITING',cancelled:false};byUser.set(uid,s);links.set(s.link,s);
    await ctx.reply('GOOGLE PLAY • AUTO CHECK\nOpen the link for your own Google account. Choose one-time access to purchase history only. Your report stays in the browser that approves access; no password or OTP goes to the bot. Session expires after 50 minutes.',{protect_content:true,reply_markup:{inline_keyboard:[[{text:'CONNECT GOOGLE • ONE TIME',url:c.origin+'/playhistory/start/'+s.link}]]}});
  });
  bot.command('playhistory_auto_cancel',async ctx=>{if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;await dispose(byUser.get(String(ctx.from.id)));return ctx.reply('Automatic purchase check cancelled.');});
  function mount(app){
    app.get('/playhistory/start/:link',(req,res)=>{
      const s=links.get(req.params.link);if(!config()||!live(s))return page(res,'Link unavailable','<p>Open a new link in the bot.</p>',false,410);
      return page(res,'Google Play purchase history','<p>Transfer a one-time copy of your own purchases to this private browser report. Only item, price, date and status are displayed. No raw export is stored. Close or cancel to clear the session; Google access is revoked on completion where possible.</p><form method="post" action="/playhistory/start/'+esc(s.link)+'"><button>Continue to Google</button></form>');
    });
    app.post('/playhistory/start/:link',(req,res)=>{
      const c=config(),s=links.get(req.params.link);if(!c||!live(s))return page(res,'Link unavailable','<p>Request a new link.</p>',false,410);
      links.delete(s.link);sessions.set(s.sid,s);setCookie(res,s);s.state=random();s.verifier=random();states.set(s.state,s);
      const auth=new URL('https://accounts.google.com/o/oauth2/v2/auth');
      auth.search=new URLSearchParams({client_id:env.PLAY_HISTORY_CLIENT_ID,redirect_uri:c.redirect,response_type:'code',scope:SCOPE,include_granted_scopes:'false',prompt:'consent',state:s.state,code_challenge:hash(s.verifier),code_challenge_method:'S256'}).toString();
      headers(res);return res.redirect(303,auth.href);
    });
    app.get('/playhistory/oauth/callback',async(req,res)=>{
      const c=config(),s=getSession(req),state=typeof req.query.state==='string'?req.query.state:'';
      if(!c||!s||states.get(state)!==s)return page(res,'Invalid session','<p>Open a fresh link from the bot.</p>',false,400);
      states.delete(state);s.state=null;
      if(typeof req.query.code!=='string'||req.query.error){await dispose(s);return page(res,'Google access not granted','<p>No purchase report was created.</p>',false,400);}
      try{
        const token=await request('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code:req.query.code,client_id:env.PLAY_HISTORY_CLIENT_ID,client_secret:env.PLAY_HISTORY_CLIENT_SECRET,redirect_uri:c.redirect,grant_type:'authorization_code',code_verifier:s.verifier})});
        s.verifier=null;if(!live(s)){await revoke(token.access_token);return page(res,'Session expired','<p>Request a new link.</p>',false,410);}
        if(typeof token.access_token!=='string')throw Error('Missing token');s.token=token.access_token;
        if(!String(token.scope||'').split(/\s+/).includes(SCOPE))throw Error('Missing permission');
        const job=await request(API+'/portabilityArchive:initiate',{method:'POST',headers:tokenHeaders(s),body:JSON.stringify({resources:['play.purchases']})});
        if(!live(s))throw Error('Cancelled');
        if(typeof job.archiveJobId!=='string'||!job.archiveJobId)throw Error('Missing job');
        s.job=job.archiveJobId;s.status='IN_PROGRESS';schedule(s);
        headers(res);return res.redirect(303,'/playhistory/report');
      }catch{await dispose(s);return page(res,'Google check could not start','<p>Check region eligibility, app approval and purchase permission. No data was stored.</p>',false,502);}
    });
    app.get('/playhistory/report',(req,res)=>{
      const s=getSession(req);if(!s)return page(res,'Session expired','<p>Request a new link from the bot.</p>',false,410);
      const cancel='<form method="post" action="/playhistory/clear"><input type="hidden" name="csrf" value="'+esc(s.sid)+'"><button>Clear report / cancel</button></form>';
      if(s.status==='IN_PROGRESS')return page(res,'Checking purchases','<p>Google export is processing. This page refreshes automatically.</p>'+cancel,true);
      if(s.status!=='COMPLETE')return page(res,'No report available','<p>Google did not return a usable export within this session. Try again or use the import option.</p>'+cancel);
      const rows=s.rows;
      return page(res,'Purchase history • '+rows.length+' records','<p>Google export snapshot, not real-time payment verification. Dates are UTC.</p>'+cancel+'<table><thead><tr><th>Item</th><th>Price</th><th>Status</th><th>Date</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.title)+'</td><td>'+esc(r.price)+'</td><td>'+esc(r.state)+'</td><td>'+esc(r.date||'Unknown')+'</td></tr>').join('')+'</tbody></table>');
    });
    app.post('/playhistory/clear',require('express').urlencoded({extended:false,limit:'1kb'}),async(req,res)=>{
      const s=getSession(req);if(!s||req.body?.csrf!==s.sid)return page(res,'Invalid session','',false,403);
      await dispose(s);res.clearCookie('eh_playhistory',{path:'/playhistory',secure:true,httpOnly:true,sameSite:'lax'});return page(res,'Report cleared','<p>The temporary report is removed.</p>');
    });
  }
  return {mount};
}
module.exports={createPlayHistoryAuto,archiveRows,boundedDownload};
