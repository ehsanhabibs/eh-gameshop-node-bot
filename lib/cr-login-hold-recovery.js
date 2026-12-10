'use strict';
// A missing worker cannot finish a transient login wait. A confirmed job
// may recover it once; never automatically repeat security/credential failures.
const retryable=new Set([
 'CRUNCHYROLL_LOGIN_REDIRECT_TIMEOUT','CRUNCHYROLL_SIGN_IN_NOT_COMPLETED',
 'CRUNCHYROLL_HOME_LOGIN_MISSING','CRUNCHYROLL_LOGIN_CONTEXT_MISSING',
 'CRUNCHYROLL_LOGIN_NAVIGATION_TIMEOUT','CRUNCHYROLL_LOGIN_STEP_UNRESOLVED',
 'CRUNCHYROLL_LOGIN_SUBMIT_MISSING','CRUNCHYROLL_LOGIN_FORM_MISSING',
 'CRUNCHYROLL_LOGIN_NETWORK_FAILED','CRUNCHYROLL_LOGIN_REQUEST_NOT_OBSERVED',
 'CRUNCHYROLL_LOGIN_SITE_ERROR'
]);
function recoveryToken({hold,stockId,email,jobs,after,workerPresent,consumed}){
 if(workerPresent!==false||!hold||hold.email!==email||hold.approval||!retryable.has(hold.code))return '';
 const candidates=jobs.filter(j=>j.stockId===stockId&&j.email===email&&j.status==='queued'&&
  Math.max(j.wakeAt||0,j.queuedAt||Date.parse(j.createdAt))>after)
  .sort((a,b)=>(a.queuedAt||Date.parse(a.createdAt))-(b.queuedAt||Date.parse(b.createdAt)));
 const j=candidates[0];if(!j)return '';
 const token=String(j.id)+':'+String(j.wakeAt||0);
 return consumed===token?'':token;
}
module.exports={recoveryToken};
