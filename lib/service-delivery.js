'use strict';
const TYPES={account:'Account Delivery',invite:'Email Invitation',activation:'Personal Account Activation',uid:'UID Top-up'};
function type(value){const v=String(value||'account').trim().toLowerCase();if(!Object.hasOwn(TYPES,v))throw Error('Delivery type must be account, invite, activation or uid.');return v;}
const manual=p=>['invite','activation','uid'].includes(p?.fulfillmentType);
const resellerManual=p=>['invite','activation'].includes(p?.fulfillmentType);
const resellerAllowed=p=>!manual(p)||resellerManual(p);
function days(value){
 const raw=String(value??'').trim(),m=raw.match(/^(\d+)\s*(days?|months?|years?)?$/i);
 if(!m)throw Error('Use duration in days, e.g. 90 or 3 Months.');
 const n=Number(m[1])*(/^month/i.test(m[2]||'')?30:/^year/i.test(m[2]||'')?365:1);
 if(!Number.isSafeInteger(n)||n<1||n>3650)throw Error('Duration must be 1–3650 days.');return n;
}
function label(n){n=Number(n);return n===365?'1 Year':n%365===0&&n>0?n/365+' Years':n%30===0&&n>0?n/30+(n===30?' Month':' Months'):n+' Days';}
function display(p){const n=Number(p.durationDays);const s=String(p.package||p.duration||'').trim();return Number.isSafeInteger(n)&&n>0&&(!s||/^\d+\s*(?:days?|months?|years?)$/i.test(s))?label(n):s||'Standard';}
// Generic YouTube Premium is the existing family offering; preserve explicit personal packages.
function customerProduct(p){
 if(!p||!/^youtube(?:\s+premium)?$/i.test(String(p.name||'').trim())||/individual|personal|activation/i.test(String(p.package||p.duration||''))||!['account','invite',undefined,null,''].includes(p.fulfillmentType))return p;
 return {...p,fulfillmentType:'invite'};
}
function target(p,raw,quantity){
 if(!manual(p))return '';
 if(Number(quantity)!==1)throw Error('Order one account or UID at a time.');
 const s=String(raw||'').trim();
 if(p.fulfillmentType==='invite'){if(s.length>200||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))throw Error('Enter a valid invitation email.');}
 else if(p.fulfillmentType==='uid'){if(!/^[0-9]{3,30}$/.test(s))throw Error('Enter a valid numeric Player UID.');}
 else if(!s||s.length>200||/[\s\x00-\x1f]/.test(s))throw Error('Enter only your account email or username, not your password or OTP.');
 return s;
}
function attach(order,p,value){
 if(!manual(p))return order;
 Object.assign(order,{fulfillmentType:p.fulfillmentType,serviceTarget:value,status:'Pending Purchase'});
 Object.assign(order.items[0],{fulfillmentType:p.fulfillmentType,serviceTarget:value,status:'Pending Purchase'});
 return order;
}
function attachReseller(order,p,value){
 if(!resellerManual(p)||!order.resellerId||order.paymentStatus!=='Due'||order.items?.length!==1)throw Error('Invalid reseller service order');
 const targetValue=target(p,value,1);attach(order,p,targetValue);order.packageName=order.items[0].packageName;order.deliveryMode='Manual';order.status='Manual Delivery';order.items[0].status='Manual Delivery';return order;
}
function paid(o){
 if(!manual(o))return false;
 o.status='Manual Delivery';for(const i of o.items||[])if(i.status!=='Completed'){i.status='Manual Delivery';i.paymentStatus='Verified';}return true;
}
function state(o){
 if(o?.adminHold)return 'blocked';
 if(require('./customer-payment-credit').isPending(o)||!manual(o)||o.isTest||o.sandbox||!o.items?.[0]||!o.serviceTarget||!(o.resellerId?resellerManual(o)&&o.paymentStatus==='Due'&&o.deliveryMode==='Manual'&&o.items.length===1:o.paymentStatus==='Verified')||['Rejected','Cancelled','Canceled','Refunded','Expired'].includes(o.status))return 'blocked';
 if(o.status==='Completed')return o.items[0].customerNotifiedAt?'done':'notify';
 return ['Manual Delivery','Processing','Accepted','Awaiting Stock'].includes(o.status)?'ready':'blocked';
}
function complete(o,today,actor){
 if(state(o)!=='ready')throw Error('Verified pending service order required.');
 const i=o.items[0],now=new Date().toISOString(),expiry=new Date(today+'T00:00:00Z');expiry.setUTCDate(expiry.getUTCDate()+Math.max(1,Number(i.durationDays)||1));
 Object.assign(i,{status:'Completed',deliveredAt:now,customerExpiry:expiry.toISOString().slice(0,10),deliveredBy:String(actor)});
 Object.assign(o,{status:'Completed',completedAt:now,updatedAt:now});
 return i;
}
module.exports={TYPES,type,manual,customerProduct,resellerManual,resellerAllowed,days,label,display,target,attach,attachReseller,paid,state,complete};
