'use strict';
const {randomUUID,createHash}=require('node:crypto');
const categories=['Diamonds','Coins','Membership','Other'];
const isTopup=name=>/free\s*fire/i.test(String(name||''));
const categoryRef=name=>createHash('sha256').update(String(name)).digest('hex').slice(0,12);
function categoryFor(name){return /diamond/i.test(name)?'Diamonds':/coin/i.test(name)?'Coins':/membership|weekly|monthly|pass/i.test(name)?'Membership':'Other';}
function normalize(p){return {...p,category:p.category||categoryFor(p.name||''),quantity:p.quantity??null,unit:p.unit||'',resellerPrice:p.resellerPrice??null,active:p.active!==false};}
function list(data,all=false){return (data.settings?.freeFirePackages||[]).map(normalize).filter(p=>all||(p.active&&Number(p.price)>0));}
function seedMembershipOffer(data){
 const settings=data.settings||=( {});
 if(settings.ffMembershipOffer20261223)return false;
 const rows=Array.isArray(settings.freeFirePackages)?settings.freeFirePackages:[];
 for(const [period,price] of [['Weekly',160],['Monthly',780]]){
  const id='ff-'+period.toLowerCase(),name=period+' Membership';
  const matches=rows.filter(p=>p.id===id||[period.toLowerCase(),name.toLowerCase()].includes(String(p.name||'').trim().toLowerCase()));
  const p=matches.find(p=>p.id===id)||matches.find(p=>p.active!==false)||matches[0];
  if(p){Object.assign(p,{price,active:true});for(const duplicate of matches)if(duplicate!==p)duplicate.active=false;}
  else rows.push({id,name,category:'Membership',price,active:true});
 }
 settings.freeFirePackages=rows;settings.ffMembershipOffer20261223=true;return true;
}
function groups(data){
 const grouped=new Map();
 for(const p of list(data)){
  const key=String(p.category).trim().toLowerCase();
  if(!grouped.has(key))grouped.set(key,{name:p.category,items:[]});
  grouped.get(key).items.push(p);
 }
 return [...grouped.values()];
}
function customerGroups(data){
 return groups(data).map(g=>({name:g.name,items:g.items.map(p=>({id:p.id,name:p.name,category:p.category,quantity:p.quantity,unit:p.unit,price:Number(p.price),active:true}))}));
}
function storefrontProduct(data){
 const packages=list(data);
 if(!packages.length)return null;
 return {id:'free-fire-topup',name:'Free Fire Top-up',category:'Gaming & Top-up',package:packages.length+' packages',durationDays:0,price:Math.min(...packages.map(p=>Number(p.price))),logo:'/assets/freefire.svg',description:'UID-based top-up · diamonds, coins and memberships',active:true,fulfillmentType:'uid_topup',packageCount:packages.length};
}
const validUid=value=>/^\d{6,15}$/.test(String(value||''));
const closed=o=>['Rejected','Cancelled','Canceled','Refunded','Expired','Completed'].includes(o?.status);
function awaitingUid(o){return !!(o?.orderType==='Free Fire Top-up'&&o.uidAfterPayment===true&&o.paymentStatus==='Verified'&&!o.resellerId&&!o.isTest&&!o.sandbox&&!closed(o)&&o.purchaseStatus!=='Completed'&&o.items?.length===1&&!o.uid&&!o.items[0].uid);}
function markAwaitingUid(o){if(!awaitingUid(o))return false;o.status='Awaiting UID';o.items[0].status='Awaiting UID';o.items[0].paymentStatus='Verified';return true;}
function attachPaidUid(o,customerId,value){
 const uid=String(value||'').trim();
 if(!awaitingUid(o)||String(o.customerId)!==String(customerId))throw Error('Order is not awaiting your Player UID.');
 if(!validUid(uid))throw Error('Enter a valid Free Fire Player UID (6–15 digits).');
 const item=o.items[0];o.uid=item.uid=uid;o.uidSubmittedAt=new Date().toISOString();o.status=item.status='Pending Purchase';item.paymentStatus='Verified';return o;
}
function deliveryState(o){
 if(o?.orderType!=='Free Fire Top-up'||!o.items?.[0])return 'invalid';
 if(['Rejected','Cancelled','Canceled','Refunded'].includes(o.status))return 'closed';
 if(o.purchaseStatus==='Completed'||o.status==='Completed')return o.items[0].customerNotifiedAt?'completed':'notify';
 if(o.isTest||o.sandbox||o.resellerId||o.paymentStatus!=='Verified')return 'blocked';
 if(o.uidAfterPayment&&(!validUid(o.uid)||o.items[0].uid!==o.uid))return 'awaiting_uid';
 return 'ready';
}
function deliveryQueue(data){return (data.orders||[]).filter(o=>['ready','notify'].includes(deliveryState(o))&&!o.resellerId&&!o.isTest).sort((a,b)=>String(a.paymentVerifiedAt||a.createdAt).localeCompare(String(b.paymentVerifiedAt||b.createdAt)));}
function groupNames(data){return [...new Set([...categories,...list(data,true).map(p=>p.category)])];}
function validate(raw,old={}){
 const b={...normalize(old),...raw},name=String(b.name||'').trim(),category=String(b.category||categoryFor(name)).trim(),unit=String(b.unit||'').trim();
 const price=Number(b.price);
 const quantity=b.quantity===''||b.quantity==null?null:Number(b.quantity);
 const validPrice=v=>Number.isFinite(v)&&v>0&&v<=1000000&&Math.abs(v*100-Math.round(v*100))<0.001;
 if(!name||name.length>80||!category||category.length>48||unit.length>24||/[\x00-\x1f\x7f]/.test(name+category+unit))throw Error('Enter a valid package name, category and unit.');
 if(!validPrice(price))throw Error('Enter a positive price (maximum 2 decimal places).');
 if(quantity!==null&&(!Number.isSafeInteger(quantity)||quantity<1||quantity>10000000))throw Error('Delivery quantity must be a positive whole number.');
 if(/^(diamonds|coins)$/i.test(category)&&quantity===null)throw Error('Enter the exact diamond or coin quantity.');
 if(quantity!==null&&!unit&&!/^(diamonds|coins)$/i.test(category))throw Error('Enter the delivery unit.');
 return {name,category,quantity,unit:unit||(/^(diamonds|coins)$/i.test(category)?category:''),price,active:b.active!==false};
}
function prepare(data,body,id){
 const rows=list(data,true),old=id?rows.find(p=>p.id===id):null;
 if(id&&!old)throw Error('Package not found.');
 const p=validate(body,old||{});
 if(rows.some(x=>x.id!==id&&x.name.toLowerCase()===p.name.toLowerCase()&&x.category.toLowerCase()===p.category.toLowerCase()))throw Error('A package with this name already exists in this category.');
 return {...old,...p,id:id||'ff-'+randomUUID().replace(/-/g,'').slice(0,18),updatedAt:new Date().toISOString()};
}
function delivery(p){return p.quantity==null?p.name:p.quantity+' '+(p.unit||p.category);}
function fingerprint(p){return JSON.stringify([p.name,p.category,p.quantity,p.unit]);}
function snapshot(o,p){const details={packageId:p.id,packageCategory:p.category,deliveryQuantity:p.quantity,deliveryUnit:p.unit,fulfillmentType:'uid_topup'};Object.assign(o,details);Object.assign(o.items[0],details);return o;}
module.exports={seedMembershipOffer,validUid,awaitingUid,markAwaitingUid,attachPaidUid,categories,isTopup,categoryRef,list,groups,customerGroups,storefrontProduct,deliveryState,deliveryQueue,groupNames,prepare,delivery,fingerprint,snapshot};
