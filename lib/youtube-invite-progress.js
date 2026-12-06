'use strict';
const {LIVE_TYPE_STYLES,renderOuterBorder}=require('./loading-gallery');
const FLOW={name:'YouTube Premium',task:'Family invitation',liveTest:true,steps:['Invitation request checked','Family manager verified','Invitation successfully sent'],runningLabels:['Waiting for family worker','Preparing family invitation','Sending family invitation']};
function renderInviteProgress(job,state,now=Date.now()){
 const created=job.createdAt||now,claim=job.claimedAt||created,prepared=job.preparedAt||claim,end=job.resultAt||job.cancelledAt||now;
 if(['failed','review','cancelled'].includes(state))return {blocks:[{type:'paragraph',text:[{type:'bold',text:'YouTube Premium'},'\nFamily invitation\n'+job.orderId+(job.showOrderRef?'\n'+String(job.email||''):'')+'\n'+(state==='review'?'Verification required':state==='cancelled'?'Invitation cancelled':'Invitation not confirmed')+(job.reason?' · '+job.reason:'')]}]};
 const done=state==='sent'?3:state==='prepared'?2:state==='sending'?1:0;
 const timing={total:Math.max(0,(state==='sent'?end:now)-created),steps:[Math.max(0,(done===0?now:claim)-created),Math.max(0,(done===1?now:prepared)-claim),Math.max(0,(state==='sent'?end:now)-prepared)]};
 const flow=state==='waiting'&&job.waiting==='slot'?{...FLOW,runningLabels:['Waiting for available slot',...FLOW.runningLabels.slice(1)]}:FLOW;
 const rich=renderOuterBorder(flow,LIVE_TYPE_STYLES.j,{done,running:done===3?null:done,arc:done,timing});
 if(job.showOrderRef)rich.blocks.push({type:'paragraph',text:[{type:'code',text:String(job.orderId||'')},'\n',{type:'code',text:String(job.email||'')}]});
 return rich;
}
module.exports={renderInviteProgress};
