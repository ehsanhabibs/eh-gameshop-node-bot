'use strict';
const {LIVE_TYPE_STYLES,renderOuterBorder}=require('./loading-gallery');
const orderTimestamp=at=>{
 const date=new Date(at);
 const day=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',day:'numeric',month:'short'}).format(date);
 const time=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Dhaka',hour:'2-digit',minute:'2-digit',hour12:true}).format(date);
 return day+', '+time;
};
const displayOrderRef=(id,quantity=1)=>String(id||'')+(quantity>1?'-'+(quantity-1):'');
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
// One message per order. Count only independently verified sent invitations.
function renderOrderInviteProgress(order,entries,event,now=Date.now()){
 const n=entries.length,quantity=n||1;
 const sent=entries.filter(e=>e.state==='sent'),active=entries.filter(e=>['sending','prepared'].includes(e.state));
 const waiting=entries.filter(e=>['waiting','queued'].includes(e.state));
 const issues=entries.filter(e=>['failed','review','cancelled','cancel_review'].includes(e.state));
 const allSent=n>0&&sent.length===n;
 const stage=allSent?'sent':active.some(e=>e.state==='prepared')||sent.length?'prepared':active.length?'sending':'waiting';
 const timestamps=entries.filter(e=>e.job).map(e=>e.job);
 const created=Date.parse(order.createdAt)||Math.min(now,...timestamps.map(j=>j.createdAt||now));
 const claimed=Math.min(now,...timestamps.filter(j=>j.claimedAt).map(j=>j.claimedAt));
 const prepared=Math.min(now,...timestamps.filter(j=>j.preparedAt).map(j=>j.preparedAt));
 const ended=allSent?Math.max(created,...timestamps.map(j=>j.resultAt||created)):now;
 const done=allSent?3:stage==='prepared'?2:stage==='sending'?1:0;
 const stopped=!allSent&&!active.length&&!waiting.length;
 const label=issues.length&&!active.length&&!waiting.length?'Invitation needs attention':sent.length&&!active.length?'Waiting for remaining invitations':event.waiting==='slot'&&!active.length?'Waiting for available slot':FLOW.runningLabels[done===3?2:done];
 const flow={...FLOW,orderTimestamp:orderTimestamp(created),orderRef:displayOrderRef(order.id,quantity),orderCopy:String(order.id||''),runningLabels:FLOW.runningLabels.map((x,i)=>i===done?label:x)};
 const rich=renderOuterBorder(flow,LIVE_TYPE_STYLES.j,{done,running:allSent?null:done,arc:done,timing:{total:Math.max(0,ended-created),steps:[Math.max(0,(done===0?now:claimed)-created),Math.max(0,(done===1?now:Math.max(claimed,prepared))-claimed),Math.max(0,ended-Math.max(claimed,prepared))]}});
 const header=rich.blocks[0].cells[0][0].text,actions=rich.blocks[0].cells[1][0].text;
 // A final failure/review is not a running action or successful delivery.
 if(stopped){
  const status=header.find(x=>x?.type==='superscript'&&/Running step/.test(x.text));
  if(status)status.text=issues.every(e=>e.state==='cancelled')?'Invitation cancelled':'Verification / action required';
  const running=actions.findIndex(x=>x?.type==='url');
  if(running>=0){actions[running-1]='';actions[running]={type:'bold',text:label};}
 }
 if(sent.length||issues.length||quantity>1){
  actions.push('\n\n');
  actions.push({type:'superscript',text:'Invited emails · '+sent.length+'/'+quantity},...(sent.length||issues.length?['\n']:[]));
  const maxEmail=Math.max(0,...sent.map(e=>Array.from(e.email).length));
  sent.forEach((e,k)=>{
   if(k)actions.push('\n\n');
   const gap=Math.min(12,Math.max(2,maxEmail-Array.from(e.email).length+2));
   actions.push({type:'code',text:e.email},'\u2002'.repeat(gap),{type:'button',button:{text:'✓',style:'success',callback_data:'ytf:completed'}});
  });
  if(issues.length){
   if(sent.length)actions.push('\n\n');
   issues.forEach((e,k)=>{if(k)actions.push('\n');actions.push({type:'code',text:e.email},' · '+(e.state==='cancelled'?'Cancelled':e.state==='failed'?'Not sent':'Review required'));});
  }
 }
 rich.blocks[1].text=allSent?'3/3 steps':stopped?'Invitation status · '+sent.length+'/'+quantity:done+'/3 steps';
 return rich;
}
module.exports={renderInviteProgress,renderOrderInviteProgress,displayOrderRef};
