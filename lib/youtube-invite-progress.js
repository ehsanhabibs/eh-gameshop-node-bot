'use strict';
const {LIVE_TYPE_STYLES,renderOuterBorder}=require('./loading-gallery');
const FLOW={name:'Google Family',task:'YouTube invitation',liveTest:true,steps:['Invitation request checked','Family worker connected','Invitation successfully sent'],runningLabels:['Checking invitation request','Waiting for family worker','Sending and verifying invitation']};
function renderInviteProgress(job,state,now=Date.now()){
 const created=job.createdAt||now,claim=job.claimedAt||created,end=job.resultAt||job.cancelledAt||now;
 if(['failed','review','cancelled'].includes(state))return {blocks:[{type:'paragraph',text:[{type:'bold',text:'Google Family · LIVE TEST'},'\n'+job.orderId+'\n'+(state==='review'?'Verification required':state==='cancelled'?'Invitation cancelled':'Invitation not confirmed')+(job.reason?' · '+job.reason:'')]}]};
 const done=state==='sent'?3:state==='sending'?2:1;
 const timing={total:Math.max(0,(state==='sent'?end:now)-created),steps:[0,Math.max(0,(state==='queued'?now:claim)-created),Math.max(0,(state==='sent'?end:now)-claim)]};
 const frame={done,running:done===3?null:done,arc:done,timing};
 const rich=renderOuterBorder(FLOW,LIVE_TYPE_STYLES.j,frame);
 return rich;
}
module.exports={renderInviteProgress};
