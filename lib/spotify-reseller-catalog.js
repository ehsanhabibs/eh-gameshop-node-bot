'use strict';
const {isSpotify}=require('./spotify-account-stock');
const service=require('./service-delivery');
const key=s=>String(s||'').trim().toLowerCase().replace(/\s+/g,' ');
const positive=n=>Number.isFinite(Number(n))&&Number(n)>0;
function defaultPrice(name,prices){
 const entries=Object.entries(prices||{}).filter(([k,v])=>key(k)===key(name)&&positive(v)).map(([,v])=>Number(v));
 return new Set(entries).size===1?entries[0]:0;
}
function withSpotifyPrices(rows,prices){
 return rows.map(p=>{
  if(!isSpotify(p.name)||p.active===false||service.manual(p)||positive(p.price))return p;
  const price=defaultPrice(p.name,prices);
  return price?{...p,price}:p;
 });
}
module.exports={withSpotifyPrices,defaultPrice};
