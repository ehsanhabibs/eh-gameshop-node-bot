'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {classifyInviteSendProblem,runAdaptiveInvite}=require('../scripts/youtube-family-worker');
test('provider restriction and identity prompts take priority over generic retry wording',()=>{
 assert.equal(classifyInviteSendProblem("Couldn't send. Try again."),'GOOGLE_SEND_ERROR');
 assert.equal(classifyInviteSendProblem("Unable to send. Different country. Try again."),'GOOGLE_SEND_ELIGIBILITY_OR_CAPACITY');
 assert.equal(classifyInviteSendProblem("Try again. Confirm your identity."),'GOOGLE_SEND_IDENTITY_CHECK');
 assert.equal(classifyInviteSendProblem('','https://accounts.google.com/signin'),'GOOGLE_SEND_IDENTITY_CHECK');
 assert.equal(classifyInviteSendProblem('Recipient already invited'),'RECIPIENT_ALREADY_LISTED');
 assert.equal(classifyInviteSendProblem(''),'GOOGLE_SEND_CONFIRMATION_UNKNOWN');
});
test('a post-send uncertain result or Google restriction never initiates a second browser Send',async()=>{
 for(const reason of ['GOOGLE_SEND_ERROR','GOOGLE_SEND_CONFIRMATION_UNKNOWN','GOOGLE_SEND_IDENTITY_CHECK','GOOGLE_SEND_ELIGIBILITY_OR_CAPACITY']){
  let sends=0,resets=0;const result=await runAdaptiveInvite({prepare:async()=>true,send:async()=>{sends++;return {outcome:'review',reason}},canRecover:async()=>true,reset:async()=>{resets++;return true},sleep:async()=>{}});
  assert.equal(result.reason,reason);assert.equal(sends,1);assert.equal(resets,0);
 }
});
