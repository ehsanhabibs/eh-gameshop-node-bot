'use strict';
const {isSpotify}=require('./spotify-account-stock');
const service=require('./service-delivery');
const key=s=>String(s||'').trim().toLowerCase().replace(/\s+/g,' ');
const positive=n=>Number.isFinite(Number(n))&&Number(n)>0;
function defaultPrice(name,prices){
 const entries=Object.entries(prices||{}).filter(([k,v])=>key(k)===key(name)&&positive(v)).map(([,v])=>Number(v));
 return new Set(entries).size===1?entries[0]:0;
}
function stockPrice(name,stocks,today,durationDays){
 const matching=(stocks||[]).filter(s=>key(s.product)===key(name)&&(!durationDays||Number(s.durationDays)===Number(durationDays))&&!['Archived','Expired','Inactive'].includes(s.lifecycleStatus)&&!['Archived','Expired','Inactive'].includes(s.status)&&String(s.originalExpiry||'')>=today);
 if(!matching.length||matching.some(s=>!positive(s.price)))return 0;
 const values=new Set(matching.map(s=>Number(s.price)));return values.size===1?[...values][0]:0;
}
function withSpotifyPrices(rows,prices,stocks=[],today='9999-12-31'){
 return rows.map(p=>{
  if(!isSpotify(p.name)||p.active===false||service.manual(p)||positive(p.price))return p;
  const price=defaultPrice(p.name,prices)||stockPrice(p.name,stocks,today,(stocks||[]).some(s=>key(s.product)===key(p.name)&&Number(s.durationDays)>0)?p.durationDays:undefined);
  return price?{...p,price}:p;
 });
}
function catalogue(rows,allProducts,prices,stocks,today){
 const result=withSpotifyPrices(rows,prices,stocks,today);
 // No stock-derived package if an admin explicitly archived or configured a Spotify product.
 if((allProducts||[]).some(p=>isSpotify(p.name))||result.some(p=>isSpotify(p.name)))return result;
 const plans=new Map();
 for(const s of stocks||[]){
  const days=Number(s.durationDays);
  if(!isSpotify(s.product)||!Number.isSafeInteger(days)||days<=0||String(s.originalExpiry||'')<today||['Archived','Expired','Inactive'].includes(s.status)||['Archived','Expired','Inactive'].includes(s.lifecycleStatus))continue;
  plans.set(key(s.product)+':'+days,{name:s.product,days});
 }
 for(const {name,days} of plans.values()){
  const price=stockPrice(name,stocks,today,days);
  if(price)result.push({id:'stock-spotify-'+key(name).replace(/[^a-z0-9]+/g,'-')+'-'+days,name,category:'Music',package:service.label(days),durationDays:days,price,fulfillmentType:'account',active:true});
 }
 return result;
}
module.exports={withSpotifyPrices,defaultPrice,stockPrice,catalogue};
