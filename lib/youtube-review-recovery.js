'use strict';
// Read-only evidence; never infer an absent invite from a partial or stale scan.
const {createHash}=require('node:crypto');
const {VALID_EMAIL}=require('./youtube-requests');
const REVIEW_REASONS=new Set(['RESULT_UNKNOWN','RECIPIENT_ALREADY_LISTED','GOOGLE_SEND_ERROR','GOOGLE_SEND_ELIGIBILITY_OR_CAPACITY','GOOGLE_SEND_IDENTITY_CHECK','GOOGLE_SEND_CONFIRMATION_UNKNOWN']);
const AUTO_RETRY_REASONS=new Set(['RESULT_UNKNOWN','GOOGLE_SEND_ERROR','GOOGLE_SEND_CONFIRMATION_UNKNOWN']);
const normalize=v=>String(v||'').trim().toLowerCase();
const lastResult=j=>Number(j.resultAt||j.claimedAt||0);
const complete=s=>Boolean(s?.complete===true&&!s.stale&&Number.isInteger(s.free)&&s.free>=0&&s.free<=5&&Array.isArray(s.members)&&s.members.length===5-s.free&&s.members.every(m=>VALID_EMAIL.test(normalize(m.email))&&['joined','invited'].includes(m.state))&&new Set(s.members.map(m=>normalize(m.email))).size===s.members.length);
function eligible(job,now=Date.now()){
 return job?.state==='review'&&['auto','manual'].includes(job.source)&&REVIEW_REASONS.has(job.reason)&&lastResult(job)>0&&now-lastResult(job)>=60000;
}
function needsScan(job,now=Date.now()){
 const r=job.reviewRecovery||{};
 return eligible(job,now)&&now-lastResult(job)<=86400000&&!r.resolvedAt&&!r.blockedAt&&Number(r.requests||0)<4&&now-Number(r.lastRequestedAt||0)>=60000;
}
function assess(job,snapshot,now=Date.now()){
 if(!eligible(job,now)||!complete(snapshot)||!Number.isFinite(snapshot.at)||snapshot.at<=lastResult(job)||snapshot.at>now||now-snapshot.at>60000)return {state:'unverified'};
 const member=snapshot.members.find(m=>normalize(m.email)===normalize(job.email));
 if(member)return {state:'sent',memberState:member.state};
 const signature=createHash('sha256').update(JSON.stringify([snapshot.free,snapshot.members.map(m=>[normalize(m.email),m.state]).sort((a,b)=>a[0].localeCompare(b[0]))])).digest('hex');
 const previous=job.reviewRecovery||{};
 if(previous.absentSignature===signature&&Number.isFinite(previous.absentAt)&&snapshot.at-previous.absentAt>=30000)return {state:AUTO_RETRY_REASONS.has(job.reason)?'absent':'blocked',signature,at:snapshot.at};
 if(previous.absentSignature===signature&&Number.isFinite(previous.absentAt))return {state:'waiting',signature,at:previous.absentAt};
 return {state:'waiting',signature,at:snapshot.at};
}
module.exports={eligible,needsScan,assess,complete,REVIEW_REASONS};
