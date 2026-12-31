'use strict';
const {randomBytes}=require('node:crypto');
const direct=require('./direct-delivery');
const norm=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
function create(data,uid,raw){
 const name=String(raw||'').replace(/\s+/g,' ').trim();
 if(name.length<2||name.length>80||!norm(name))throw Error('Enter a product name, 2–80 characters.');
 const id=String(uid),r=data.resellers?.[id];
 if(!r?.active)throw Error('Active reseller access required.');
 const rows=data.productRequests||=[];
 const existing=rows.find(q=>q.resellerId===id&&norm(q.name)===norm(name)&&q.status==='Pending');
 if(existing)return {request:existing,created:false};
 const request={id:'PR-'+randomBytes(6).toString('hex'),resellerId:id,name,status:'Pending',createdAt:new Date().toISOString()};
 rows.push(request);return {request,created:true};
}
function match(data,request,catalog,today,isAvailableProfile){
 const target=norm(request.name);
 return (catalog||[]).find(p=>{
  if(p.active===false||!(Number(p.price)>0)||![norm(p.name),norm(p.brand)].filter(Boolean).includes(target))return false;
  if(direct.netflix(p.name))return false;
  if(direct.vpn(p.name,data))return (data.stocks||[]).some(st=>direct.eligible(st,{product:p.name,durationDays:p.durationDays},today));
  return (data.stocks||[]).some(st=>st.deliveryPaused!==true&&!st.deliveryPauseSaving&&st.product===p.name&&st.lifecycleStatus!=='Archived'&&st.status!=='Archived'&&st.originalExpiry>=today&&(st.profiles||[]).some(isAvailableProfile));
 });
}
module.exports={create,match,norm};
