'use strict';
const domain=require('./domain'),reports=require('./reports'),access=require('./reseller-access');
const tools=['product_stock','due','resellers','payments','orders','youtube','products','sales','system'];
const rows=v=>Array.isArray(v)?v:[];
const live=o=>!o.isTest&&!o.sandbox&&!o.testOnly&&o.source!=='sandbox_live';
const fmt=n=>Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:2}):'Unknown';
const sum=(a,f)=>a.reduce((n,x)=>n+Number(f(x)||0),0);
const clean=s=>String(s||'').replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,70);
const norm=s=>String(s||'').toLowerCase().replace(/[০-৯]/g,d=>String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
function calculator(input){
 let t=norm(input).trim().replace(/^calc(?:ulate)?\s+/,'').replace(/[×x]/g,'*').replace(/÷/g,'/').replace(/−/g,'-');
 const add=t.match(/^(\d+(?:\.\d+)?)\s*(?:r|ar|and|আর|ও|এবং)\s*(\d+(?:\.\d+)?)\s*(?:koto|koy|কত|মোট কত|total)\??$/u);
 if(add)t=add[1]+'+'+add[2];
 let m=t.match(/^(\d+(?:\.\d+)?)\s*(?:এর|er|of)\s*(\d+(?:\.\d+)?)\s*%\s*(?:কত|koto)?\??$/u);
 if(m)t=m[1]+'*'+m[2]+'/100';
 else if((m=t.match(/^(\d+(?:\.\d+)?)\s*(?:থেকে|theke)\s*(\d+(?:\.\d+)?)\s*(?:বাদ দাও|bad dao|বাদ)\??$/u)))t=m[1]+'-'+m[2];
 else if((m=t.match(/^(\d+(?:\.\d+)?)\s*টাকায় কিনে\s*(\d+(?:\.\d+)?)\s*টাকায় বিক্রি করলে লাভ কত\??$/u)))t=m[2]+'-'+m[1];
 if(t.length>120||! /^[\d.+*/()%\s-]+$/.test(t)||!/[+*/%()-]/.test(t))return null;
 const tokens=t.match(/\d+(?:\.\d+)?|[()+*/%-]/g)||[];
 if(tokens.join('')!==t.replace(/\s/g,''))return null;
 let i=0;
 function atom(){let x=tokens[i++];if(x==='('){let v=expr();if(tokens[i++]!==')')throw Error();return v;}if(x==='-')return -atom();if(!/^\d+(?:\.\d+)?$/.test(x||''))throw Error();let v=Number(x);if(tokens[i]==='%'){i++;v/=100;}return v;}
 function term(){let v=atom();while(['*','/'].includes(tokens[i])){const op=tokens[i++],r=atom();v=op==='*'?v*r:v/r;}return v;}
 function expr(){let v=term();while(['+','-'].includes(tokens[i])){const op=tokens[i++],r=term();v=op==='+'?v+r:v-r;}return v;}
 try{const v=expr();return i===tokens.length&&Number.isFinite(v)&&Math.abs(v)<=1e15?'EH AI · CALCULATOR\n'+t+' = '+Number(v.toPrecision(14)).toLocaleString('en-US',{maximumFractionDigits:10}):'হিসাবটি বৈধ নয়।';}catch{return 'হিসাবটি বৈধ নয়।';}
}
function route(input,data){
 const t=norm(input);
 const names=[...new Set([...rows(data.stocks).map(s=>s.product),...rows(data.products).map(p=>p.name)].filter(x=>typeof x==='string'&&x.length>=3))].sort((a,b)=>b.length-a.length);
 const product=names.find(n=>t.includes(n.toLowerCase()));
 if(/youtube|ইউটিউব|\byt\b/i.test(t)&&/family|invite|invitation|manager|ফ্যামিলি|ইনভাইট|ম্যানেজার/i.test(t))return {tool:'youtube'};
 if(/\bdue\b|বকেয়া|বকেয়া|বাকি টাকা|পাব|dena|bokea/i.test(t))return {tool:'due'};
 if(/payment|পেমেন্ট|টাকা পেয়েছি|টাকা পেয়েছি/i.test(t))return {tool:'payments'};
 if(/sales|report|বিক্রি|রিপোর্ট|sell/i.test(t))return {tool:'sales'};
 if(/reseller|রিসেলার/i.test(t))return {tool:'resellers'};
 if(/order|অর্ডার/i.test(t))return {tool:'orders'};
 if(/price|product|পণ্য|মূল্য|দাম/i.test(t))return {tool:'products',product};
 if(/system|uptime|database|deployment|runner|সিস্টেম/i.test(t))return {tool:'system'};
 if(product&&/stock|স্টক|profile|প্রোফাইল|slot/i.test(t))return {tool:'product_stock',product};
 return null;
}
function render(q,data,now=Date.now(),readStock){
 const orders=rows(data.orders).filter(live),resellers=Object.entries(data.resellers||{}),today=reports.dateKey(now);
 const head='EH AI · '+q.tool.toUpperCase().replace(/_/g,' ')+'\n';
 const statusList=a=>Object.entries(a.reduce((o,x)=>{const k=clean(x.status||'Unknown');o[k]=(o[k]||0)+1;return o;},Object.create(null))).map(([k,v])=>k+': '+v).join('\n');
 switch(q.tool){
 case 'product_stock':{const a=rows(data.stocks).filter(s=>live(s)&&s.status!=='Archived'&&s.lifecycleStatus!=='Archived'&&(!q.product||String(s.product).toLowerCase()===q.product.toLowerCase()));const p=a.map(s=>readStock(s,today));return head+(q.product||'All products')+'\nStock: '+a.length+'\nProfiles: '+sum(p,x=>x.total)+'\nAvailable: '+sum(p,x=>x.available)+'\nExpired profiles: '+sum(p,x=>x.expired);}
 case 'due':{const a=resellers.map(([id,r])=>({name:clean(r.name)||'Unnamed reseller',...domain.resellerBalance(data,id)})).filter(x=>x.due>0).sort((a,b)=>b.due-a.due);return head+'মোট রিসেলার বকেয়া: ৳'+fmt(sum(a,x=>x.due))+'\nবকেয়া আছে: '+a.length+'\n'+a.slice(0,15).map(x=>x.name+' · ৳'+fmt(x.due)).join('\n')+(a.length>15?'\nশীর্ষ ১৫ জন দেখানো হয়েছে।':'');}
 case 'resellers':return head+'Registered records: '+resellers.length+'\nPanel access: '+resellers.filter(([,r])=>access.panel(r)).length+'\nCredit access: '+resellers.filter(([,r])=>access.enabled(r)).length;
 case 'payments':{const a=rows(data.dueClearanceRequests).filter(live),b=orders.filter(o=>o.paymentStatus==='Verified');return head+'Verified order payments: '+b.length+'\nVerified order value: ৳'+fmt(sum(b,o=>o.price))+'\nPending due requests: '+a.filter(x=>x.status==='Pending').length+'\nConfirmed due requests: '+a.filter(x=>x.status==='Confirmed').length+'\nAll-time records; cash received নয়।';}
 case 'orders':return head+'Total orders: '+orders.length+'\n'+statusList(orders)+'\nআজকের অর্ডার: '+orders.filter(o=>reports.dateKey(o.createdAt)===today).length;
 case 'youtube':{const a=rows(data.youtubeFamilyInvites).filter(live),b=rows(data.youtubeFamilyManagers).filter(live),requests=[...rows(data.youtubeRequests),...orders.filter(o=>o.customerFamilyAuto===true)].filter(o=>live(o)&&o.type==='family');return head+'Managers (stored): '+b.length+'\nPending review items: '+requests.flatMap(o=>rows(o.items)).filter(i=>i.status==='Pending Review').length+'\nQueued/sending jobs: '+a.filter(j=>['queued','sending'].includes(j.state)).length+'\nSent invitation records: '+a.filter(j=>j.state==='sent').length+'\nReview jobs: '+a.filter(j=>j.state==='review').length+'\nGoogle-এ বর্তমানে কতটি invite গ্রহণ বাকি, Live Scan ছাড়া নিশ্চিত নয়।';}
 case 'products':{const a=rows(data.products).filter(p=>p.active!==false&&(!q.product||String(p.name).toLowerCase()===q.product.toLowerCase()));return head+'Active configured plans: '+a.length+'\n'+a.slice(0,25).map(p=>clean(p.name)+' · ৳'+fmt(Number(p.price))).join('\n');}
 case 'sales':{const r=reports.dailyReport(orders,today);return head+today+'\nOrders: '+r.orders+'\nSales value: ৳'+fmt(r.sales)+'\nApplied/paid order value: ৳'+fmt(r.received)+'\nOrder balance: ৳'+fmt(r.due)+'\nOrder-date report; cash flow নয়।';}
 case 'system':return head+'Bot process: ONLINE\nUptime seconds: '+Math.floor(process.uptime())+'\nRunner/Deployment status: not connected to this tool.';
 default:return null;
 }
}
module.exports={tools,calculator,route,render};
