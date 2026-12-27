'use strict';
// Model selects typed, allowlisted read functions. Identifiers, actual amounts and results stay local.
const reports=require('./reports'),domain=require('./domain'),business=require('./eh-ai-business-tools');
const fields=['summary','count','profiles','available','assigned','expired','expiry','remaining','start'];
const metrics=['summary','count','amount','highest','lowest','pending','verified','completed','failed','available','expiry'];
const domains=business.tools;
const periods=['all','today','yesterday','month'];
const strEnum=values=>({type:'STRING',enum:values});
const declarations=[
 {name:'read_stock',description:'Read stock account or a named profile. Use expiry for exact end date, remaining for days left, start for recorded subscription start, count for number, summary for full details. Select a scope based on the question and context.',parameters:{type:'OBJECT',properties:{scope:strEnum(['stock','profile','product','all']),field:strEnum(fields)},required:['scope','field']}},
 {name:'read_business',description:'Read the selected business area with requested metric and period. Due is reseller outstanding balance, payments is verification records, sales is order-date revenue, youtube is stored family invite status. Use named reference only when user refers to a specific local entity.',parameters:{type:'OBJECT',properties:{area:strEnum(domains),metric:strEnum(metrics),period:strEnum(periods),reference:strEnum(['all','selected'])},required:['area','metric','period','reference']}},
 {name:'calculate',description:'Calculate arithmetic using number aliases in the question (numone, numtwo, etc). Expression may contain only these aliases and + - * / % parentheses. For percentage discount use numone*(1-numtwo/100). Never use for stock IDs.',parameters:{type:'OBJECT',properties:{expression:{type:'STRING'}},required:['expression']}},
 {name:'clarify',description:'Ask for missing information rather than inventing facts.',parameters:{type:'OBJECT',properties:{missing:strEnum(['stock','profile','product','reseller','metric','operation','unsupported'])},required:['missing']}}
];
const aliases=['numone','numtwo','numthree','numfour','numfive','numsix','numseven','numeight'];
const arr=x=>Array.isArray(x)?x:[];
const esc=x=>String(x??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const normal=x=>String(x??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim();
const live=x=>!x.isTest&&!x.sandbox&&!x.testOnly&&x.source!=='sandbox_live';
const amount=x=>Number(x||0);
const fmt=x=>Number.isFinite(x)?x.toLocaleString('en-US',{maximumFractionDigits:2}):'Unknown';
function named(input,rows,key){
 const t=' '+normal(input)+' ';
 const found=rows.filter(r=>{const n=normal(key(r));return n.length>=3&&t.includes(' '+n+' ');}).sort((a,b)=>normal(key(b)).length-normal(key(a)).length);
 return found.length&&(!found[1]||normal(key(found[0])).length>normal(key(found[1])).length)?found[0]:null;
}
function prepare(input,{stocks,data,session,query,profileMatch,safeQuestion}){
 // Check the original text before masking. No arbitrary unknown words or raw values leave server.
 if(!safeQuestion(input))return null;
 const explicit=query(input,null);
 const prior=stocks.find(s=>s.id===session?.stockId);
 const chosen=explicit.id?stocks.find(s=>s.id===explicit.id):prior;
 const profile=profileMatch(input,stocks,explicit.id||session?.stockId,Boolean(explicit.id));
 const previousProfile=prior&&session?.profileId!=null?arr(prior.profiles).find(p=>p.id===session.profileId&&p.active!==false):null;
 const selectedProfile=profile&&!profile.ambiguous?profile:!profile&&previousProfile&&!explicit.id?{s:prior,p:previousProfile}:null;
 const product=named(input,[...new Set([...stocks.map(s=>s.product),...arr(data?.products).map(p=>p.name)].filter(Boolean))],x=>x)||session?.product||null;
 const reseller=named(input,Object.entries(data?.resellers||{}),x=>x[1].name);
 const refs={stock:chosen,profile:selectedProfile,product,reseller,explicitStock:Boolean(explicit.id),ambiguousProfile:Boolean(profile?.ambiguous),numbers:[]};
 let masked=input.normalize('NFKC');
 // Replace known reference strings before sanitizing public language, including multi-word names.
 for(const [name,alias] of [[selectedProfile?.p.profile,'refprofile'],[product,'refproduct'],[reseller?.[1].name,'refreseller']]){
  if(name){const e=String(name).replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');masked=masked.replace(new RegExp(e,'gi'),alias);}
 }
 masked=masked.replace(/[০-৯]/g,d=>String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/\d+(?:\.\d+)?/g,n=>{const i=refs.numbers.length;refs.numbers.push(n);return aliases[i]||'number';});
 const question=safeQuestion(masked);if(!question)return null;
 const context=['stock','profile','product','reseller'].filter(k=>refs[k]).map(k=>'local '+k+' reference available').join('; ');
 return {question,context,refs};
}
function calcExpression(expression,numbers){
 if(typeof expression!=='string'||expression.length>120||!numbers.length)return null;
 const text=expression.toLowerCase().replace(/\s+/g,'');
 const tokens=text.match(/num(?:one|two|three|four|five|six|seven|eight)|100|1|[+*/%()-]/g)||[];
 if(tokens.join('')!==text||!tokens.some(t=>aliases.includes(t)))return null;
 const expr=tokens.map(t=>aliases.includes(t)?numbers[aliases.indexOf(t)]??'INVALID':t).join('');
 return business.calculator(expr);
}
function resolve(call,env){
 const {refs,stocks,data,now,today,readStock,renderStock,renderAll,renderProfile,fmtDate}=env;
 const a=call?.args;if(!a||typeof a!=='object'||Array.isArray(a))return null;
 const result=(text,context={},html=false)=>({text,context,html});
 if(call.name==='clarify')return null;
 if(call.name==='calculate'){
  if(refs.explicitStock||refs.profile||refs.reseller)return null;
  const answer=calcExpression(a.expression,refs.numbers);return answer?result(answer):null;
 }
 if(call.name==='read_stock'){
  if(!fields.includes(a.field))return null;
  if(a.scope==='profile'){
   if(refs.ambiguousProfile||!refs.profile)return null;
   const {s,p}=refs.profile;
   if(a.field==='start'||a.field==='remaining'||a.field==='expiry')return result(renderProfile(s,p,today,a.field,data),{stockId:s.id,profileId:p.id},true);
   return null;
  }
  if(a.scope==='stock'){
   const s=refs.stock;if(!s)return null;
   const v=readStock(s,today),map={count:v.total,profiles:v.total,available:v.available,assigned:v.assigned,expired:v.expired};
   if(Object.hasOwn(map,a.field))return result('◈ '+s.product+' · '+s.id+'\n\n'+({count:'মোট প্রোফাইল',profiles:'মোট প্রোফাইল',available:'Available',assigned:'Assigned',expired:'Expired profiles'}[a.field])+': '+map[a.field],{stockId:s.id});
   if(['expiry','remaining'].includes(a.field)){
    const d=v.accountExpiry,days=d?Math.round((Date.parse(d)-Date.parse(today))/86400000):null;
    return result('◈ ACCOUNT VALIDITY\n'+s.product+' · '+s.id+'\n\nExpiry Date: '+fmtDate(d)+'\n'+(days===null?'মেয়াদ জানা নেই':days===0?'আজ মেয়াদ শেষ':days<0?Math.abs(days)+' দিন আগে মেয়াদ শেষ':days+' দিন বাকি'),{stockId:s.id});
   }
   if(a.field==='summary')return result(renderStock(s,'summary',today),{stockId:s.id,accountButton:true});
   return null;
  }
  if(a.scope==='product'||a.scope==='all'){
   if(a.scope==='product'&&!refs.product)return null;
   const selected=stocks.filter(s=>live(s)&&s.status!=='Archived'&&s.lifecycleStatus!=='Archived'&&(a.scope==='all'||String(s.product).toLowerCase()===String(refs.product).toLowerCase()));
   const v=selected.map(s=>readStock(s,today)),sum=k=>v.reduce((n,x)=>n+x[k],0);
   const map={count:selected.length,profiles:sum('total'),available:sum('available'),assigned:sum('assigned'),expired:sum('expired')};
   if(Object.hasOwn(map,a.field))return result('◈ '+(a.scope==='all'?'ALL STOCKS':refs.product)+'\n\n'+({count:'মোট Stock',profiles:'মোট Profile',available:'Available profiles',assigned:'Assigned profiles',expired:'Expired profiles'}[a.field])+': '+map[a.field],{tool:'product_stock',product:a.scope==='product'?refs.product:null});
   if(a.field==='summary'||a.field==='expiry')return result(renderAll(selected,a.field,today),{tool:'product_stock',product:a.scope==='product'?refs.product:null});
  }
  return null;
 }
 if(call.name!=='read_business'||!data||!domains.includes(a.area)||!metrics.includes(a.metric)||!periods.includes(a.period)||!['all','selected'].includes(a.reference))return null;
 const orders=arr(data.orders).filter(live);
 const dayFilter=d=>{const k=reports.dateKey(d);if(a.period==='all')return true;if(a.period==='today')return k===today;if(a.period==='month')return k.startsWith(today.slice(0,7));return k===new Date(Date.parse(today)-86400000).toISOString().slice(0,10);};
 const ctx={tool:a.area,product:refs.product};
 if(a.area==='due'){
  if(a.period!=='all')return null;
  const rs=Object.entries(data.resellers||{}).filter(([id])=>a.reference==='all'||refs.reseller?.[0]===id).map(([id,r])=>({name:r.name||'Unnamed reseller',due:domain.resellerBalance(data,id).due})).filter(r=>r.due>0).sort((x,y)=>y.due-x.due);
  if(a.reference==='selected'&&!refs.reseller)return null;
  if(['highest','lowest'].includes(a.metric)){const r=a.metric==='highest'?rs[0]:rs.at(-1);return result('◈ DUE MANAGEMENT\n\n'+(r?r.name+' · ৳'+fmt(r.due):'কোনো বকেয়া নেই।'),ctx);}
  if(a.metric==='amount'||a.metric==='count'||a.reference==='selected')return result('◈ DUE MANAGEMENT\n\n'+(a.reference==='selected'?refs.reseller[1].name+'\n':'')+(a.metric==='count'?'বকেয়া আছে: '+rs.length+' জন':'মোট বকেয়া: ৳'+fmt(rs.reduce((n,r)=>n+r.due,0))),ctx);
 }
 if(a.area==='orders'||a.area==='sales'){
  if(a.reference==='selected'&&!refs.product&&!refs.reseller)return null;
  const selected=orders.filter(o=>dayFilter(o.createdAt||o.date)&&(a.reference==='all'||(refs.reseller?String(o.resellerId)===String(refs.reseller[0]):o.product===refs.product)));
  if(a.area==='orders'&&a.metric==='count')return result('◈ ORDER COUNT\n\n'+selected.length+'টি অর্ডার · '+a.period,ctx);
  if(a.area==='sales'&&a.metric==='amount')return result('◈ SALES VALUE\n\n৳'+fmt(reports.sums(selected).sales)+' · '+a.period+'\nOrder-date sales; cash received নয়।',ctx);
 }
 if(a.area==='youtube'&&a.metric==='pending'&&a.period==='all'&&a.reference==='all'){
  const jobs=arr(data.youtubeFamilyInvites).filter(live);
  return result('◈ YOUTUBE FAMILY\n\nQueued / sending: '+jobs.filter(j=>['queued','sending'].includes(j.state)).length+'\nReview: '+jobs.filter(j=>j.state==='review').length+'\nSent records: '+jobs.filter(j=>j.state==='sent').length+'\nGoogle acceptance pending: Live Scan ছাড়া নিশ্চিত নয়।',ctx);
 }
 if(a.metric==='summary'&&a.period==='all'&&a.reference==='all'){
  if(a.area==='product_stock')return null;
  const text=business.render({tool:a.area},data,now,readStock);return text?result(text,ctx):null;
 }
 return null;
}
module.exports={declarations,prepare,resolve,calcExpression};
