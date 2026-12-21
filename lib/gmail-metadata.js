'use strict';
// Metadata only. Never request message bodies, snippets, attachments or raw messages.
const {todayKey}=require('./domain');
const {findOrders}=require('./reseller-login-support');
const access=require('./reseller-access');
const norm=v=>String(v||'').trim().toLowerCase();
const address=v=>/^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9][a-z0-9.-]{0,189}\.[a-z]{2,24}$/.test(v);
const SUBJECTS=Object.freeze(['New login','New sign-in','New login detected','New sign-in detected','Login notification','Sign-in notification','New device login','Login verification','Login verification code','Your login code','Your verification code','New device sign-in']);
const DAY=86400000, COOLDOWN=30000;
function permitted(data,uid,email,today=todayKey()){
 uid=String(uid||'');email=norm(email);
 if(!address(email)||!access.panel(data.resellers?.[uid]))return false;
 const orders=findOrders(data,uid,email,today);
 if(!orders.length)return false;
 // Fail closed if stock ownership cannot be proven, including shared mailboxes.
 const stocks=(data.stocks||[]).filter(s=>norm(s.email)===email&&s.status!=='Archived'&&s.lifecycleStatus!=='Archived'&&String(s.originalExpiry||'')>=today);
 if(stocks.length!==1)return false;
 const st=stocks[0], profiles=(st.profiles||[]).filter(p=>p.active!==false&&p.status!=='Deleted');
 const occupied=p=>p.customerId||p.customerLinked||p.assignedOrderItemId||p.reservedForItemId||p.resellerId;
 if(profiles.some(p=>occupied(p)&&(!p.resellerId||String(p.resellerId)!==uid||p.customerLinked)))return false;
 // Also reject other live order references to the same mailbox, even if the profile data disagrees.
 if((data.orders||[]).some(o=>!o.isTest&&!o.sandbox&&String(o.resellerId||o.customerId||'')!==uid&&!/^(cancelled|canceled|rejected|refunded|void|expired)$/i.test(o.status||'')&&(o.items||[]).some(i=>norm(i.accountEmail)===email&&!i.profileReleasedAt&&!/^(cancelled|canceled|rejected|refunded|void|expired)$/i.test(i.status||'')&&(!i.customerExpiry||String(i.customerExpiry)>=today))))return false;
 return orders.some(o=>(o.items||[]).some(i=>norm(i.accountEmail)===email&&String(i.stockId)===String(st.id)&&/^(completed|delivered)$/i.test(i.status||'')&&!i.profileReleasedAt&&String(i.customerExpiry||'')>=today&&profiles.some(p=>String(p.id)===String(i.stockProfileId)&&String(p.assignedOrderItemId)===String(i.id)&&String(p.resellerId)===uid&&String(p.customerExpiry||'')>=today)));
}
function configuration(env,email){
 if(env.GMAIL_METADATA_ENABLED!=='1')return null;
 if(!env.GMAIL_OAUTH_CLIENT_ID||!env.GMAIL_OAUTH_CLIENT_SECRET)return null;
 let entries;try{entries=JSON.parse(env.GMAIL_METADATA_MAILBOXES_JSON||'{}');}catch{return null;}
 if(!entries||typeof entries!=='object'||Array.isArray(entries)||!Object.hasOwn(entries,email))return null;
 const entry=entries[email],sender=norm(entry?.sender);
 if(!entry||!address(sender)||!SUBJECTS.includes(entry.subject)||typeof entry.refreshToken!=='string'||!entry.refreshToken)return null;
 return {email,sender,subject:entry.subject,refreshToken:entry.refreshToken,clientId:env.GMAIL_OAUTH_CLIENT_ID,clientSecret:env.GMAIL_OAUTH_CLIENT_SECRET};
}
function header(headers,name){
 const matches=(headers||[]).filter(h=>norm(h.name)===name);
 return matches.length===1?String(matches[0].value||'').trim():'';
}
function singleAddress(value){
 // Only a single exact mailbox; reject lists, encoded display names with delimiters, and comments.
 const v=String(value||'').trim();
 if(address(norm(v)))return norm(v);
 const m=v.match(/^[^<>,;\r\n]*<([^<>,;\r\n]+)>$/);
 return m&&address(norm(m[1]))?norm(m[1]):'';
}
function selectMetadata(message,config,now){
 if(!message||!Array.isArray(message.payload?.headers))return null;
 const h=message.payload.headers,from=singleAddress(header(h,'from')),to=singleAddress(header(h,'to')),subject=header(h,'subject');
 const ms=Number(message.internalDate);
 if(from!==config.sender||to!==config.email||subject!==config.subject||!SUBJECTS.includes(subject)||!Number.isSafeInteger(ms)||ms<now-DAY||ms>now)return null;
 // Return only static approved sender/subject values and Google's received timestamp.
 return {sender:config.sender,subject:config.subject,receivedAt:new Date(ms).toISOString()};
}
async function latestMetadata(config,{fetchImpl=fetch,now=Date.now()}={}){
 async function json(url,options={}){
  const response=await fetchImpl(url,{...options,redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('MAIL_PROVIDER_UNAVAILABLE');
  return response.json();
 }
 const token=await json('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,refresh_token:config.refreshToken,grant_type:'refresh_token'})});
 if(typeof token.access_token!=='string'||!token.access_token)throw Error('MAIL_PROVIDER_UNAVAILABLE');
 const auth={headers:{Authorization:'Bearer '+token.access_token}};
 const base='https://gmail.googleapis.com/gmail/v1/users/me/';
 const profile=await json(base+'profile?fields=emailAddress',auth);
 if(norm(profile.emailAddress)!==config.email)throw Error('MAILBOX_MISMATCH');
 const query=new URLSearchParams({q:'in:inbox from:'+config.sender+' to:'+config.email+' subject:"'+config.subject+'" after:'+Math.floor((now-DAY)/1000),maxResults:'20',fields:'messages(id),nextPageToken'});
 const result=await json(base+'messages?'+query,auth);
 if(result.nextPageToken)throw Error('MAIL_RESULT_LIMIT');
 const ids=(result.messages||[]).map(m=>m.id);
 if(ids.length>20||ids.some(id=>typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(id)))throw Error('MAIL_RESULT_LIMIT');
 const params=new URLSearchParams({format:'metadata',fields:'internalDate,payload(headers(name,value))'});
 for(const h of ['From','To','Subject'])params.append('metadataHeaders',h);
 let latest=null;
 for(const id of ids){
  const m=selectMetadata(await json(base+'messages/'+encodeURIComponent(id)+'?'+params,auth),config,now);
  if(m&&(!latest||m.receivedAt>latest.receivedAt))latest=m;
 }
 return latest;
}
function createLimiter({now=Date.now}={}){
 const users=new Map(),mailboxes=new Map();let running=0;
 return function acquire(uid,email){
  const t=now();
  for(const map of [users,mailboxes])for(const [key,until] of map)if(until<=t)map.delete(key);
  if(running>=2||users.size>=5000||mailboxes.size>=5000||users.has(uid)||mailboxes.has(email))return null;
  users.set(uid,t+COOLDOWN);mailboxes.set(email,t+COOLDOWN);running++;
  let done=false;return ()=>{if(!done){done=true;running--;}};
 };
}
module.exports={permitted,configuration,selectMetadata,latestMetadata,createLimiter,SUBJECTS};
