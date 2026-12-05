'use strict';
const {createHash}=require('node:crypto');
const normalize=value=>String(value||'').trim().toLowerCase().replace(/\s+/g,' ');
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
 return active(rows).filter(p=>!legacyStock.has(normalize(p.name))&&!p.brandId&&!normalize(p.name).includes('youtube')&&!normalize(p.name).includes('free fire'))
 .sort((a,b)=>String(a.name).localeCompare(String(b.name)));
}
function extraProducts(rows){return active(rows).filter(p=>shopKey(p)<0&&!normalize(p.name).includes('free fire')).sort((a,b)=>String(a.name).localeCompare(String(b.name)));}
function resolve(rows,ref){const matches=rows.filter(p=>token(p)===ref);return matches.length===1?matches[0]:null;}
function page(rows,number,size=8){const pages=Math.max(1,Math.ceil(rows.length/size));const current=Math.max(0,Math.min(pages-1,Number(number)||0));return {rows:rows.slice(current*size,(current+1)*size),current,pages};}
function parseNewProduct(raw){
 const [rawName,rawPrice,rawDays,...extra]=String(raw||'').split('|').map(x=>x.trim());
 const name=String(rawName||'').replace(/\s+/g,' '),price=Number(rawPrice),durationDays=Number(rawDays);
 if(extra.length||name.length<2||name.length>80||/[\x00-\x1f\x7f]/.test(name)||!Number.isFinite(price)||price<=0||price>1000000||!Number.isInteger(durationDays)||durationDays<1||durationDays>3650)throw Error('Use: /addproduct Product name | price | days');
 if(shopKey({name})>=0||normalize(name).includes('free fire'))throw Error('Use the existing specialized product / VPN catalogue for this product.');
 return {name,price,durationDays,category:'Other',package:durationDays+' Days',active:true,description:'',logo:''};
}
module.exports={shopKey,token,stockProducts,extraProducts,resolve,page,parseNewProduct};
