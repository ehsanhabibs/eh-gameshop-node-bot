'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createStarter}=require('../lib/codespaces-test-start');
const name='solid-guide-x5w7q4wgpxx6cx7q',env={EH_CODESPACES_TEST_TOKEN:'fixture-only'};
const response=(state,ref='codespaces-railway-runner-copy')=>({ok:true,json:async()=>({name,state,repository:{full_name:'ehsanhabibs/eh-gameshop-node-bot'},git_status:{ref}})});
test('disabled without explicit lifecycle token',async()=>{assert.equal((await createStarter({env:{},fetcher:async()=>{throw Error('must not call')}})()).state,'NOT_CONFIGURED');});
test('only authorized named development workspace starts, with concurrent calls coalesced',async()=>{
 const calls=[];const start=createStarter({env,fetcher:async(url,options)=>{calls.push([url,options.method]);return options.method==='GET'?response('Shutdown'):{ok:true};}});
 const out=await Promise.all([start(),start()]);assert.equal(out[0].state,'START_ACCEPTED');assert.equal(out[1].state,'START_ACCEPTED');assert.equal(calls.length,2);assert.equal(calls[1][1],'POST');assert.ok(calls[1][0].endsWith('/start'));
});
test('available workspace not restarted, wrong branch and quota handled',async()=>{
 assert.equal((await createStarter({env,fetcher:async()=>response('Available')})()).state,'AVAILABLE');
 assert.equal((await createStarter({env,fetcher:async()=>response('Shutdown','main')})()).state,'DENIED');
 assert.equal((await createStarter({env,fetcher:async()=>({ok:false,status:402})})()).state,'BILLING');
});
