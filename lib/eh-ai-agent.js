'use strict';
// Model selects typed, allowlisted read functions. Identifiers, actual amounts and results stay local.
const reports=require('./reports'),domain=require('./domain'),business=require('./eh-ai-business-tools');
const fields=['summary','count','profiles','available','assigned','expired','expiry','remaining','start'];
const metrics=['summary','count','amount','highest','lowest','pending','verified','completed','failed','available','expiry','active','credit','cancelled','rejected','sent','review','price','uptime'];
const domains=business.tools;
const periods=['all','today','yesterday','month'];
const aliases=['numone','numtwo','numthree','numfour','numfive','numsix','numseven','numeight'];
const valueAliases=['valueone','valuetwo','valuethree'];
const strEnum=values=>({type:'STRING',enum:values});
const declarations=[
 {name:'read_stock',description:'Read stock account or a named profile. Use expiry for exact end date, remaining for days left, start for recorded subscription start, count for number, summary for full details. Select a scope based on the question and context.',parameters:{type:'OBJECT',properties:{scope:strEnum(['stock','profile','product','all']),field:strEnum(fields),number_ref:{...strEnum(['none',...aliases]),description:'Select the number alias that is the stock ID when a stock number is mentioned. Otherwise none.'}},required:['scope','field']}},
 {name:'read_business',description:'Read the selected business area with requested metric and period. Due is reseller outstanding balance, payments is verification records, sales is order-date revenue, youtube is stored family invite status. Use named reference only when user refers to a specific local entity.',parameters:{type:'OBJECT',properties:{area:strEnum(domains),metric:strEnum(metrics),period:strEnum(periods),reference:strEnum(['all','selected'])},required:['area','metric','period','reference']}},
 {name:'calculate',description:'Calculate arithmetic using number aliases in the question (numone, numtwo, etc), or numeric results of earlier read tools (valueone, valuetwo, valuethree in call order). Use only aliases, constants 1 and 100, and arithmetic operators + - * / % parentheses. For percentage discount use numone*(1-numtwo/100). Never calculate with an identifier as a number.',parameters:{type:'OBJECT',properties:{expression:{type:'STRING'}},required:['expression']}},
 {name:'clarify',description:'Ask for missing information rather than inventing facts.',parameters:{type:'OBJECT',properties:{missing:strEnum(['stock','profile','product','reseller','metric','operation','unsupported'])},required:['missing']}}
];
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
 if(!safeQuestion(input.replace(/[০-৯0-9]+/g,' number ')))return null;
 const explicit=query(input,null);
 const prior=stocks.find(s=>s.id===session?.stockId);
 const chosen=explicit.id?stocks.find(s=>s.id===explicit.id):prior;
 const profile=profileMatch(input,stocks,explicit.id||session?.stockId,Boolean(explicit.id));
 const previousProfile=prior&&session?.profileId!=null?arr(prior.profiles).find(p=>p.id===session.profileId&&p.active!==false):null;
 const selectedProfile=profile&&!profile.ambiguous?profile:!profile&&previousProfile&&!explicit.id?{s:prior,p:previousProfile}:null;
 const product=named(input,[...new Set([...stocks.map(s=>s.product),...arr(data?.products).map(p=>p.name)].filter(Boolean))],x=>x)||session?.product||null;
 const reseller=named(input,Object.entries(data?.resellers||{}),x=>x[1].name);
 const refs={stock:chosen,profile:selectedProfile,product,reseller,explicitStock:Boolean(explicit.id),ambiguousStock:explicit.kind==='ambiguous',ambiguousProfile:Boolean(profile?.ambiguous),numbers:[]};
 let masked=input.normalize('NFKC');
 // Replace known reference strings before sanitizing public language, including multi-word names.
 for(const [name,alias] of [[selectedProfile?.p.profile,'refprofile'],[product,'refproduct'],[reseller?.[1].name,'refreseller']]){
  if(name){const e=String(name).replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');masked=masked.replace(new RegExp(e,'gi'),alias);}
 }
 masked=masked.replace(/[০-৯]/g,d=>String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/\d+(?:\.\d+)?/g,n=>{const i=refs.numbers.length;refs.numbers.push(n);return aliases[i]||'number';});
 const question=safeQuestion(masked);if(!question)return null;
 const context=[...['stock','profile','product','reseller'].filter(k=>refs[k]).map(k=>'local '+k+' reference available'),refs.ambiguousStock?'multiple stock references; use number_ref explicitly':'',refs.ambiguousProfile?'ambiguous profile reference':'',domains.includes(session?.tool)?'previous business area: '+session.tool:''].filter(Boolean).join('; ');
 return {question,context,refs};
}
function calcExpression(expression,numbers,values=[]){
 if(typeof expression!=='string'||expression.length>120||(!numbers.length&&!values.length))return null;
 const text=expression.toLowerCase().replace(/\s+/g,'');
 const tokens=text.match(/num(?:one|two|three|four|five|six|seven|eight)|value(?:one|two|three)|100|1|[+*/%()-]/g)||[];
 if(tokens.join('')!==text||!tokens.some(t=>aliases.includes(t)||valueAliases.includes(t)))return null;
 const expr=tokens.map(t=>aliases.includes(t)?numbers[aliases.indexOf(t)]??'INVALID':valueAliases.includes(t)?(Number.isFinite(values[valueAliases.indexOf(t)])?String(values[valueAliases.indexOf(t)]):'INVALID'):t).join('');
 return business.calculator(expr);
}
function resolve(call,env){
 const {refs,stocks,data,now,today,readStock,renderStock,renderAll,renderProfile,fmtDate,priorValues=[]}=env;
 const a=call?.args;if(!a||typeof a!=='object'||Array.isArray(a))return null;
 const result=(text,context={},html=false,value=null)=>({text,context,html,value});
 if(call.name==='clarify')return null;
 if(call.name==='calculate'){
  if((refs.explicitStock||refs.ambiguousStock||refs.profile||refs.reseller)&&!valueAliases.some(v=>String(a.expression).includes(v)))return null;
  const answer=calcExpression(a.expression,refs.numbers,priorValues);return answer?result(answer):null;
 }
 if(call.name==='read_stock'){
  if(!fields.includes(a.field))return null;
  const numberRef=a.number_ref&&a.number_ref!=='none'?aliases.indexOf(a.number_ref):-1;
  if(a.number_ref&&a.number_ref!=='none'&&numberRef<0)return null;
  const n=numberRef>=0?refs.numbers[numberRef]:null;
  if(numberRef>=0&&!/^\d{1,9}$/.test(n||''))return null;
  const stockId=n?'STK-'+String(Number(n)).padStart(4,'0'):null;
  const selectedStock=stockId?stocks.find(s=>String(s.id).toUpperCase()===stockId):refs.stock;
  if(a.scope==='profile'){
   if(refs.ambiguousProfile||!refs.profile)return null;
   const {s,p}=refs.profile;
   if(stockId&&s.id!==stockId)return null;
   if(a.field==='start'||a.field==='remaining'||a.field==='expiry')return result(renderProfile(s,p,today,a.field,data),{stockId:s.id,profileId:p.id},true);
   return null;
  }
  if(a.scope==='stock'){
   if(refs.ambiguousStock&&!stockId)return null;
   const s=selectedStock;if(!s)return stockId?result('Stock '+stockId+' পাওয়া যায়নি।'):null;
   const v=readStock(s,today),map={count:v.total,profiles:v.total,available:v.available,assigned:v.assigned,expired:v.expired};
   if(Object.hasOwn(map,a.field))return result('◈ '+s.product+' · '+s.id+'\n\n'+({count:'মোট প্রোফাইল',profiles:'মোট প্রোফাইল',available:'Available',assigned:'Assigned',expired:'Expired profiles'}[a.field])+': '+map[a.field],{stockId:s.id},false,map[a.field]);
   if(['expiry','remaining'].includes(a.field)){
    const d=v.accountExpiry,days=d?Math.round((Date.parse(d)-Date.parse(today))/86400000):null;
    return result('◈ ACCOUNT VALIDITY\n'+s.product+' · '+s.id+'\n\nExpiry Date: '+fmtDate(d)+'\n'+(days===null?'মেয়াদ জানা নেই':days===0?'আজ মেয়াদ শেষ':days<0?Math.abs(days)+' দিন আগে মেয়াদ শেষ':days+' দিন বাকি'),{stockId:s.id},false,days);
   }
   if(a.field==='summary')return result(renderStock(s,'summary',today),{stockId:s.id,accountButton:true});
   return null;
  }
  if(a.scope==='product'||a.scope==='all'){
   if(a.scope==='product'&&!refs.product)return null;
   const selected=stocks.filter(s=>live(s)&&s.status!=='Archived'&&s.lifecycleStatus!=='Archived'&&(a.scope==='all'||String(s.product).toLowerCase()===String(refs.product).toLowerCase()));
   const v=selected.map(s=>readStock(s,today)),sum=k=>v.reduce((n,x)=>n+x[k],0);
   const map={count:selected.length,profiles:sum('total'),available:sum('available'),assigned:sum('assigned'),expired:sum('expired')};
   if(Object.hasOwn(map,a.field))return result('◈ '+(a.scope==='all'?'ALL STOCKS':refs.product)+'\n\n'+({count:'মোট Stock',profiles:'মোট Profile',available:'Available profiles',assigned:'Assigned profiles',expired:'Expired profiles'}[a.field])+': '+map[a.field],{tool:'product_stock',product:a.scope==='product'?refs.product:null},false,map[a.field]);
   if(a.field==='summary'||a.field==='expiry')return result(renderAll(selected,a.field,today),{tool:'product_stock',product:a.scope==='product'?refs.product:null});
  }
  return null;
 }
 if(call.name!=='read_business'||!data||!domains.includes(a.area)||!metrics.includes(a.metric)||!periods.includes(a.period)||!['all','selected'].includes(a.reference))return null;
 const orders=arr(data.orders).filter(live);
 const dayFilter=d=>{const k=reports.dateKey(d);if(a.period==='all')return true;if(a.period==='today')return k===today;if(a.period==='month')return k.startsWith(today.slice(0,7));return k===new Date(Date.parse(today)-86400000).toISOString().slice(0,10);};
 const ctx={tool:a.area,product:refs.product};
 const head=(title,value,note='',numeric=null)=>result('◈ '+title+'\n\n'+value+(note?'\n'+note:''),ctx,false,numeric);
 if(a.area==='due'){
  if(a.period!=='all')return null;
  const rs=Object.entries(data.resellers||{}).filter(([id])=>a.reference==='all'||refs.reseller?.[0]===id).map(([id,r])=>({name:r.name||'Unnamed reseller',due:domain.resellerBalance(data,id).due})).filter(r=>r.due>0).sort((x,y)=>y.due-x.due);
  if(a.reference==='selected'&&!refs.reseller)return null;
  if(['highest','lowest'].includes(a.metric)){const r=a.metric==='highest'?rs[0]:rs.at(-1);return result('◈ DUE MANAGEMENT\n\n'+(r?r.name+' · ৳'+fmt(r.due):'কোনো বকেয়া নেই।'),ctx);}
  if(a.metric==='amount'||a.metric==='count'||a.reference==='selected'){const v=a.metric==='count'?rs.length:rs.reduce((n,r)=>n+r.due,0);return result('◈ DUE MANAGEMENT\n\n'+(a.reference==='selected'?refs.reseller[1].name+'\n':'')+(a.metric==='count'?'বকেয়া আছে: '+v+' জন':'মোট বকেয়া: ৳'+fmt(v)),ctx,false,v);}
 }
 if(a.area==='orders'||a.area==='sales'){
  if(a.reference==='selected'&&!refs.product&&!refs.reseller)return null;
  const selected=orders.filter(o=>dayFilter(o.createdAt||o.date)&&(a.reference==='all'||(refs.reseller?String(o.resellerId)===String(refs.reseller[0]):o.product===refs.product)));
  if(a.area==='orders'){
   const sets={pending:['Pending','Pending Purchase','Accepted','Processing','Awaiting Stock','Manual Delivery','Pending Review','In Progress'],completed:['Completed'],failed:['Failed'],cancelled:['Cancelled','Canceled'],rejected:['Rejected']};
   if(a.metric==='count'||Object.hasOwn(sets,a.metric)){const v=a.metric==='count'?selected.length:selected.filter(o=>sets[a.metric].includes(o.status)).length;return head('ORDER '+a.metric.toUpperCase(),v+'টি অর্ডার · '+a.period,'Stored order status',v);}
   if(a.metric==='summary'){const statuses=Object.entries(selected.reduce((m,o)=>{const k=String(o.status||'Unknown');m[k]=(m[k]||0)+1;return m;},Object.create(null))).map(([k,v])=>k+': '+v).join('\n');return head('ORDERS',selected.length+'টি অর্ডার · '+a.period,statuses,selected.length);}
  }
  if(a.area==='sales'&&['amount','summary','count'].includes(a.metric)){const r=reports.sums(selected);const v=a.metric==='count'?r.orders:r.sales;return head('SALES',a.metric==='count'?v+'টি অর্ডার':'৳'+fmt(v),'Order-date sales · '+a.period+'; cash received নয়।',v);}
 }
 if(a.area==='resellers'&&a.period==='all'&&a.reference==='all'&&['count','active','credit'].includes(a.metric)){
  const access=require('./reseller-access'),rs=Object.values(data.resellers||{}),v=a.metric==='count'?rs.length:a.metric==='active'?rs.filter(access.panel).length:rs.filter(access.enabled).length;
  return head('RESELLER '+a.metric.toUpperCase(),v+' জন','Stored reseller records',v);
 }
 if(a.area==='payments'&&a.period==='all'&&a.reference==='all'&&['count','verified','pending','amount'].includes(a.metric)){
  const due=arr(data.dueClearanceRequests).filter(live),verified=orders.filter(o=>o.paymentStatus==='Verified');
  if(a.metric==='pending'){const v=due.filter(r=>r.status==='Pending').length;return head('PAYMENT REVIEW',v+'টি pending due request','Stored verification state',v);}
  if(a.metric==='amount'){const v=verified.reduce((n,o)=>n+amount(o.price),0);return head('VERIFIED ORDER VALUE','৳'+fmt(v),'All-time verified order value; cash received নয়।',v);}
  const v=verified.length;return head('VERIFIED PAYMENTS',v+'টি verified order','All-time stored records',v);
 }
 if(a.area==='products'&&a.period==='all'&&['count','price','summary','available'].includes(a.metric)){
  if(a.reference==='selected'&&!refs.product)return null;
  const ps=arr(data.products).filter(p=>p.active!==false&&(a.reference==='all'||String(p.name).toLowerCase()===String(refs.product).toLowerCase()));
  if(a.metric==='count'||a.metric==='available')return head('ACTIVE PRODUCT PLANS',ps.length+'টি','Configured active plans, stock availability নয়।',ps.length);
  return head('PRODUCT PRICE',ps.slice(0,25).map(p=>String(p.name||'Unknown')+' · ৳'+fmt(Number(p.price))).join('\n')||'কোনো configured plan নেই।');
 }
 if(a.area==='system'&&a.period==='all'&&a.reference==='all'&&a.metric==='uptime'){const v=Math.floor(process.uptime());return head('BOT UPTIME',v+' seconds','Running process only; Railway/Runner live status নয়।',v);}
 if(a.area==='youtube'&&['sent','review'].includes(a.metric)&&a.period==='all'&&a.reference==='all'){
  const v=arr(data.youtubeFamilyInvites).filter(live).filter(j=>j.state===a.metric).length;return head('YOUTUBE '+a.metric.toUpperCase(),v+'টি stored job','Google live state নয়।',v);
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
