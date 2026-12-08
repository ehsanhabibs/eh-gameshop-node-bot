'use strict';
const {randomUUID,createHash}=require('node:crypto');
const domain=require('./domain');
const sandbox=require('./sandbox-reseller');
const access=require('./reseller-access');
const categories=['Diamonds','Coins','Membership','Other'];
const isTopup=name=>/free\s*fire/i.test(String(name||''));
const key=p=>'Free Fire · '+String(p.id);
const categoryRef=name=>createHash('sha256').update(String(name)).digest('hex').slice(0,12);
function categoryFor(name){return /diamond/i.test(name)?'Diamonds':/coin/i.test(name)?'Coins':/membership|weekly|monthly|pass/i.test(name)?'Membership':'Other';}
function normalize(p){return {...p,category:p.category||categoryFor(p.name||''),quantity:p.quantity??null,unit:p.unit||'',resellerPrice:p.resellerPrice??null,active:p.active!==false};}
function list(data,all=false){return (data.settings?.freeFirePackages||[]).map(normalize).filter(p=>all||(p.active&&Number(p.price)>0));}
function groupNames(data){return [...new Set([...categories,...list(data,true).map(p=>p.category)])];}
function validate(raw,old={}){
 const b={...normalize(old),...raw},name=String(b.name||'').trim(),category=String(b.category||categoryFor(name)).trim(),unit=String(b.unit||'').trim();
 const price=Number(b.price),resellerPrice=b.resellerPrice===''||b.resellerPrice==null?null:Number(b.resellerPrice);
 const quantity=b.quantity===''||b.quantity==null?null:Number(b.quantity);
 const validPrice=v=>Number.isFinite(v)&&v>0&&v<=1000000&&Math.abs(v*100-Math.round(v*100))<0.001;
 if(!name||name.length>80||!category||category.length>48||unit.length>24||/[\x00-\x1f\x7f]/.test(name+category+unit))throw Error('Enter a valid package name, category and unit.');
 if(!validPrice(price)||(resellerPrice!==null&&!validPrice(resellerPrice)))throw Error('Enter a positive price (maximum 2 decimal places).');
 if(quantity!==null&&(!Number.isSafeInteger(quantity)||quantity<1||quantity>10000000))throw Error('Delivery quantity must be a positive whole number.');
 if(/^(diamonds|coins)$/i.test(category)&&quantity===null)throw Error('Enter the exact diamond or coin quantity.');
 if(quantity!==null&&!unit&&!/^(diamonds|coins)$/i.test(category))throw Error('Enter the delivery unit.');
 return {name,category,quantity,unit:unit||(/^(diamonds|coins)$/i.test(category)?category:''),price,resellerPrice,active:b.active!==false};
}
function prepare(data,body,id){
 const rows=list(data,true),old=id?rows.find(p=>p.id===id):null;
 if(id&&!old)throw Error('Package not found.');
 const p=validate(body,old||{});
 if(rows.some(x=>x.id!==id&&x.name.toLowerCase()===p.name.toLowerCase()&&x.category.toLowerCase()===p.category.toLowerCase()))throw Error('A package with this name already exists in this category.');
 return {...old,...p,id:id||'ff-'+randomUUID().replace(/-/g,'').slice(0,18),updatedAt:new Date().toISOString()};
}
function delivery(p){return p.quantity==null?p.name:p.quantity+' '+(p.unit||p.category);}
function rates(data){return list(data).map(p=>({id:p.id,name:key(p),displayName:'Free Fire · '+p.name,category:'Gaming & Top-up',package:p.category+' · '+delivery(p),price:Number(p.resellerPrice??p.price),active:true,fulfillmentType:'uid_topup'}));}
function fingerprint(p){return JSON.stringify([p.name,p.category,p.quantity,p.unit]);}
function snapshot(o,p){const details={packageId:p.id,packageCategory:p.category,deliveryQuantity:p.quantity,deliveryUnit:p.unit,fulfillmentType:'uid_topup'};Object.assign(o,details);Object.assign(o.items[0],details);return o;}
function createReseller(data,{id,packageId,uid,quotedPrice,quotedPackage,tierPrice}){
 const r=data.resellers?.[String(id)];if(!access.enabled(r))throw Error('Reseller access disabled.');
 const p=list(data).find(x=>x.id===packageId);if(!p)throw Error('Package is no longer available.');
 const price=tierPrice(r,key(p),Number(p.resellerPrice??p.price));
 if(price!==quotedPrice||quotedPackage!==fingerprint(p))throw Error('Package or price changed. Select it again.');
 const o=snapshot(domain.createFreeFireOrder(data,{customerId:String(id),customerName:r.name||String(id),uid,packageId:p.id,packageName:p.name,price}),p);
 Object.assign(o,{resellerId:String(id),paymentStatus:'Due',deliveryMode:'Manual'});
 Object.assign(o.items[0],{resellerId:String(id),paymentStatus:'Due'});
 (data.ledger||=[]).push({id:'LED-'+randomUUID(),resellerId:String(id),orderId:o.id,type:'SALE_DUE',debit:price,credit:0,balanceDelta:price,createdAt:o.createdAt,note:'Free Fire · '+p.name});
 sandbox.mark(data,o);return o;
}
module.exports={categories,isTopup,key,categoryRef,list,groupNames,prepare,delivery,rates,fingerprint,snapshot,createReseller};
