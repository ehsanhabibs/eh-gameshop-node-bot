'use strict';
const {isSpotify}=require('./spotify-account-stock');
const service=require('./service-delivery');
const key=s=>String(s||'').trim().toLowerCase().replace(/\s+/g,' ');
const positive=n=>Number.isFinite(Number(n))&&Number(n)>0;
function defaultPrice(name,prices){
 const entries=Object.entries(prices||{}).filter(([k,v])=>key(k)===key(name)&&positive(v)).map(([,v])=>Number(v));
 return new Set(entries).size===1?entries[0]:0;
}
function stockPrice(name,stocks,today){
 const matching=(stocks||[]).filter(s=>key(s.product)===key(name)&&!['Archived','Expired','Inactive'].includes(s.lifecycleStatus)&&!['Archived','Expired','Inactive'].includes(s.status)&&String(s.originalExpiry||'')>=today);
 if(!matching.length||matching.some(s=>!positive(s.price)))return 0;
 const values=new Set(matching.map(s=>Number(s.price)));return values.size===1?[...values][0]:0;
}
function withSpotifyPrices(rows,prices,stocks=[],today='9999-12-31'){
 return rows.map(p=>{
  if(!isSpotify(p.name)||p.active===false||service.manual(p)||positive(p.price))return p;
  const price=defaultPrice(p.name,prices)||stockPrice(p.name,stocks,today);
  return price?{...p,price}:p;
 });
}
function catalogue(rows,allProducts,prices,stocks,today){
 const result=withSpotifyPrices(rows,prices,stocks,today);
 // No stock-derived package if an admin explicitly archived or configured a Spotify product.
 if((allProducts||[]).some(p=>isSpotify(p.name))||result.some(p=>isSpotify(p.name)))return result;
 const names=[...new Set((stocks||[]).filter(s=>isSpotify(s.product)).map(s=>s.product))];
 if(names.length!==1)return result;
 const name=names[0],price=defaultPrice(name,prices)||stockPrice(name,stocks,today);
 if(!price)return result;
 return [...result,{id:'stock-spotify-'+key(name).replace(/[^a-z0-9]+/g,'-'),name,category:'Music',package:'1 Month',durationDays:30,price,fulfillmentType:'account',active:true}];
}
module.exports={withSpotifyPrices,defaultPrice,stockPrice,catalogue};
