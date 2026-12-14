'use strict';
const domain=require('./domain');
const spotify=require('./spotify-account-stock');
const service=require('./service-delivery');
const {validDate}=require('./expiry-maintenance');
const positive=x=>Number.isFinite(Number(x))&&Number(x)>0&&Number(x)<=1000000;
const sameProduct=(p,s)=>domain.normalizeProductKey(p.name)===domain.normalizeProductKey(s.product);
function updatePlan(rows,selected,price,now=new Date().toISOString()){
 if(!positive(price))throw Error('Enter a positive selling price.');
 if(!selected)return rows;
 const hits=rows.filter(p=>p.active!==false&&String(p.id||p.name)===String(selected.id||selected.name)&&!service.manual(p));
 if(hits.length!==1)throw Error('Select one active account package.');
 return rows.map(p=>p===hits[0]?{...p,price:Number(price),telegramStockPriceAt:now,updatedAt:now}:p);
}
// Only reconcile an existing Spotify package if all eligible, explicitly
// linked unsold stock agrees. Never guess duration or rewrite special rates.
function reconcileSpotify(rows,stocks,today,now=new Date().toISOString()){
 let count=0;
 const result=rows.map(p=>{
  if(!spotify.isSpotify(p.name)||p.active===false||service.manual(p)||p.telegramStockPriceAt||!(Number(p.durationDays)>0))return p;
  const candidates=stocks.filter(s=>sameProduct(p,s)&&String(s.catalogProductId||'')===String(p.id||p.name)&&Number(s.durationDays)===Number(p.durationDays)&&validDate(s.originalExpiry)&&s.originalExpiry>=today&&s.status==='Available'&&!['Archived','Expired','Inactive'].includes(s.lifecycleStatus)&&(s.profiles||[]).some(domain.isAvailableProfile));
  if(!candidates.length||candidates.some(s=>!positive(s.price)))return p;
  const prices=new Set(candidates.map(s=>Number(s.price)));if(prices.size!==1)return p;
  const price=[...prices][0];if(Number(p.price)===price)return p;
  count++;return {...p,price,telegramStockPriceAt:now,updatedAt:now};
 });
 return {rows:count?result:rows,count};
}
module.exports={positive,updatePlan,reconcileSpotify};
