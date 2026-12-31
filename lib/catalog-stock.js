'use strict';
const {createHash}=require('node:crypto');
const service=require('./service-delivery');
const normalize=value=>String(value||'').trim().toLowerCase().replace(/\s+/g,' ');
const topupName=name=>/free\s*fire/i.test(String(name||''));
const legacyStock=new Set(['prime','amazon prime','prime video','youtube','youtube premium','vpn','vpn subscription','free fire','crunchyroll','netflix']);
function shopKey(p){
 const n=normalize(p.name);
 if(n.includes('prime')||n.includes('amazon'))return 0;
 if(n.includes('crunchy'))return 1;
 if(n.includes('youtube'))return 2;
 if(n.includes('vpn')||p.brandId||/vpn/i.test(p.category||''))return 3;
 if(n==='netflix')return 4;
 return -1;
}
function token(p){return createHash('sha256').update(String(p.id||p.name)).digest('hex').slice(0,24);}
function active(rows){return (rows||[]).filter(p=>p&&p.active!==false&&String(p.name||'').trim());}
function stockProducts(rows){
 return active(rows).filter(p=>!service.manual(p)&&!legacyStock.has(normalize(p.name))&&!p.brandId&&!normalize(p.name).includes('youtube')&&!topupName(p.name))
 .sort((a,b)=>String(a.name).localeCompare(String(b.name)));
}
function extraProducts(rows){return active(rows).filter(p=>service.resellerAllowed(p)&&shopKey(p)<0&&!topupName(p.name)).sort((a,b)=>String(a.name).localeCompare(String(b.name)));}
const dedicated=p=>/^(spotify|disney|gemini|canva|duolingo)/i.test(String(p.name||''));
function featuredGroups(rows){const groups=new Map();for(const p of extraProducts(rows)){if(p.storePlacement!=='featured'||dedicated(p)||!(Number(p.price)>0))continue;const name=normalize(p.name);if(!groups.has(name))groups.set(name,{name:p.name,ref:token({name}),packages:[]});groups.get(name).packages.push(p);}return [...groups.values()];}
function resolve(rows,ref){const matches=rows.filter(p=>token(p)===ref);return matches.length===1?matches[0]:null;}
function page(rows,number,size=8){const pages=Math.max(1,Math.ceil(rows.length/size));const current=Math.max(0,Math.min(pages-1,Number(number)||0));return {rows:rows.slice(current*size,(current+1)*size),current,pages};}
function parseNewProduct(raw,old=null){
 const [rawName,rawPrice,rawDays,rawType,rawLabel,...extra]=String(raw||'').split('|').map(x=>x.trim());
 const name=String(rawName||'').replace(/\s+/g,' '),price=Number(rawPrice),durationDays=service.days(rawDays);
 if(extra.length||name.length<2||name.length>80||/[\x00-\x1f\x7f]/.test(name)||!Number.isFinite(price)||price<=0||price>1000000)throw Error('Use: Product name | price | days | account/invite/activation/uid | optional label');
 if(shopKey({name})>=0||topupName(name))throw Error('Use the existing specialized product / VPN catalogue for this product.');
 const fulfillmentType=service.type(rawType||old?.fulfillmentType||'account'),pkg=rawLabel||service.label(durationDays);
 if(pkg.length>80||/[\x00-\x1f\x7f]/.test(pkg))throw Error('Invalid package label.');
 return {name,price,durationDays,category:old?.category||'Other',package:pkg,fulfillmentType,active:old?.active!==false,description:old?.description||'',logo:old?.logo||''};
}
module.exports={featuredGroups,shopKey,token,stockProducts,extraProducts,resolve,page,parseNewProduct};
