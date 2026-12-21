'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const h=require('../lib/gmail-metadata');
const email='demo@example.com',sender='notice@example.org',subject='New login',uid='1',today='2026-12-21',now=Date.parse('2026-12-21T10:00:00Z');
function fixture(){return {resellers:{'1':{id:'1',active:true,creditAuthorized:true},'2':{id:'2',active:true,creditAuthorized:true}},orders:[{id:'EHG-1',resellerId:uid,status:'Completed',items:[{id:'i1',accountEmail:email,stockId:'s1',stockProfileId:'p1',status:'Completed',customerExpiry:'2027-01-01'}]}],stocks:[{id:'s1',email,originalExpiry:'2027-01-01',profiles:[{id:'p1',active:true,resellerId:uid,customerId:uid,assignedOrderItemId:'i1',customerExpiry:'2027-01-01'}]}]};}
const config={email,sender,subject,clientId:'fake',clientSecret:'fake',refreshToken:'fake'};
function msg({from=sender,to=email,sub=subject,time=now-1000}={}){return {internalDate:String(time),payload:{headers:[{name:'From',value:from},{name:'To',value:to},{name:'Subject',value:sub}],body:{data:'not returned'}},snippet:'not returned'};}
test('metadata authorization requires current exclusive assigned profile',()=>{
 const d=fixture();assert.equal(h.permitted(d,uid,email,today),true);assert.equal(h.permitted(d,'2',email,today),false);
 d.stocks[0].profiles.push({id:'p2',customerId:'2',resellerId:'2',active:true});assert.equal(h.permitted(d,uid,email,today),false);d.stocks[0].profiles.pop();
 d.orders[0].items[0].profileReleasedAt='x';assert.equal(h.permitted(d,uid,email,today),false);
});
test('only exact safe metadata, never arbitrary subject, body or stale timestamp',()=>{
 assert.deepEqual(h.selectMetadata(msg(),config,now),{sender,subject,receivedAt:new Date(now-1000).toISOString()});
 for(const m of [msg({sub:'Your code is 123456'}),msg({from:'other@example.org'}),msg({to:'other@example.com'}),msg({to:email+', other@example.com'}),msg({time:now-90000000}),msg({time:now+1000})])assert.equal(h.selectMetadata(m,config,now),null);
});
test('disabled by default and only approved subject configuration',()=>{
 const env={GMAIL_METADATA_ENABLED:'1',GMAIL_OAUTH_CLIENT_ID:'fake',GMAIL_OAUTH_CLIENT_SECRET:'fake',GMAIL_METADATA_MAILBOXES_JSON:JSON.stringify({[email]:{sender,subject,refreshToken:'fake'}})};
 assert.equal(h.configuration({},email),null);assert.equal(h.configuration(env,email).subject,subject);
 assert.equal(h.configuration({...env,GMAIL_METADATA_MAILBOXES_JSON:JSON.stringify({[email]:{sender,subject:'Code 123456',refreshToken:'fake'}})},email),null);
});
test('Gmail API uses metadata-only response and checks actual mailbox',async()=>{
 const requests=[];const results=[{access_token:'fake'},{emailAddress:email},{messages:[{id:'abc'},{id:'def'}]},msg({time:now-5000}),msg()];
 const fetchImpl=async(url,options)=>{requests.push({url:String(url),options});return {ok:true,json:async()=>results.shift()};};
 assert.equal((await h.latestMetadata(config,{fetchImpl,now})).receivedAt,new Date(now-1000).toISOString());
 assert.equal(requests[0].url,'https://oauth2.googleapis.com/token');
 for(const r of requests.slice(3)){const p=new URL(r.url).searchParams;assert.equal(p.get('format'),'metadata');assert.deepEqual(p.getAll('metadataHeaders'),['From','To','Subject']);assert.equal(p.get('fields'),'internalDate,payload(headers(name,value))');}
 let calls=0;await assert.rejects(h.latestMetadata(config,{now,fetchImpl:async()=>({ok:true,json:async()=>++calls===1?{access_token:'fake'}:{emailAddress:'wrong@example.com'}})}),/MAILBOX_MISMATCH/);assert.equal(calls,2);
});
test('cooldown per user and mailbox; releases concurrency, not cooldown',()=>{
 let t=0;const take=h.createLimiter({now:()=>t});const release=take('1',email);assert.equal(typeof release,'function');assert.equal(take('2',email),null);assert.equal(take('1','other@example.com'),null);release();t=31000;assert.equal(typeof take('1',email),'function');
});
