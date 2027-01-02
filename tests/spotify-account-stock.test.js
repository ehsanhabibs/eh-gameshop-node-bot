"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const spotify=require("../lib/spotify-account-stock");
const domain=require("../lib/domain");
const delivery=require("../lib/customer-delivery");
const today="2026-12-09";
const stock=(extra={})=>({id:"STK-1",product:"Spotify",status:"Available",lifecycleStatus:"Active",email:"sample@example.com",password:"sample&pass",originalExpiry:"2027-01-09",profiles:[],...extra});
test("Spotify requires no manual profile input and yields exactly one real available slot",()=>{
 const s=stock(),data={stocks:[s],orders:[]};
 assert.equal(spotify.ensureSlot(s,data,today),true);
 assert.equal(s.profiles.length,1);
 assert.equal(domain.isAvailableProfile(s.profiles[0]),true);
 assert.equal(spotify.ensureSlot(s,data,today),false);
 const o=domain.createCustomerSubscriptionOrder(data,{customerId:"123456",product:"Spotify",priceEach:100,durationDays:30});
 const i=o.items[0];assert.match(delivery.stockError(o,i,s,s.profiles[0],today),/verified/i);
 o.paymentStatus="Verified";delivery.assign(o,i,s,s.profiles[0],today);
 assert.equal(domain.isAvailableProfile(s.profiles[0]),false);
 assert.equal(spotify.ensureSlot(s,data,today),false);
});
test("backfill skips other products, expiry, allocation, removed slots, prior orders and duplicate logins",()=>{
 for(const s of [stock({product:"Amazon Prime"}),stock({originalExpiry:"2026-12-08"}),stock({status:"Fully Allocated"}),stock({profiles:[{id:"old",active:false}]}),stock({customerId:"123456"})])assert.equal(spotify.ensureSlot(s,{stocks:[s],orders:[]},today),false);
 const s=stock();assert.equal(spotify.ensureSlot(s,{stocks:[s],orders:[{items:[{stockId:s.id}]}]},today),false);
 assert.equal(spotify.ensureSlot(s,{stocks:[s,stock({id:"STK-2"})],orders:[]},today),false);
});
test("admin manual assignment accepts a valid Spotify account with less remaining validity while auto-selection stays strict",()=>{
 const s=stock({originalExpiry:"2026-12-11",durationDays:30,profiles:[{id:"P-1",profile:"Account",active:true,status:"Available"}]});
 const o={id:"EHG-SHORT",product:"Spotify",customerId:"123456",paymentStatus:"Verified",status:"Awaiting Stock",items:[]};
 const i={id:"EHG-SHORT-01",product:"Spotify",durationDays:30,status:"Awaiting Stock",customerId:"123456"};o.items=[i];
 const p=s.profiles[0];
 assert.equal(domain.stockPlanMatches(s,i,today),false);
 assert.match(delivery.stockError(o,i,s,p,today),/remaining validity/);
 delivery.assign(o,i,s,p,today);
 assert.equal(i.manualStockAssignment,true);
 assert.equal(delivery.stockError(o,i,s,p,today), "");
 assert.equal(i.stockId,s.id);
});
test("Spotify credential delivery and copy action exclude profile and PIN",()=>{
 const s=stock(),o={id:"EHG-1",product:"Spotify"},i={product:"Spotify",packageName:"1 Month",profileName:"SECRET_PROFILE",pin:"SECRET_PIN"};
 const h=spotify.render(o,i,s,"09 Jan 2027").rich_message.html;
 assert.match(h,/EMAIL \/ ID/);assert.match(h,/sample&amp;pass/);assert.match(h,/type="copy_text"/);assert.match(h,/VALIDITY: <b>1 Month<\/b>/);assert.doesNotMatch(h,/EXPIRY DATE|09 Jan 2027|PROFILE|PIN/i);
 assert.equal(spotify.isSpotify("Spotify Premium"),true);assert.equal(spotify.isSpotify("Crunchyroll"),false);
});

test("new Spotify 2 and 3 month plans are distinct pricing keys and still whole accounts",()=>{
 const catalogue=require("../lib/spotify-reseller-catalog"),{tierPrice}=require("../reseller-system");
 const short=spotify.packageStockName(30),long=spotify.packageStockName(90);
 assert.equal(short,"Spotify");assert.equal(long,"Spotify · 3 Months");assert.notEqual(short,long);
 assert.equal(spotify.isSpotify(long),true);assert.equal(spotify.isSpotify(spotify.packageStockName(60)),true);
 assert.throws(()=>spotify.packageStockName(120));
 const s=stock({product:long,originalExpiry:"2027-04-01",durationDays:90,price:250});
 assert.equal(spotify.ensureSlot(s,{stocks:[],orders:[]},today),true);
 assert.equal(s.profiles.length,1);assert.equal(s.profiles[0].accountOnly,true);
 assert.equal(domain.stockPlanMatches(s,{product:long,durationDays:90},today),true);
 assert.equal(domain.stockPlanMatches(s,{product:long,durationDays:30},today),false);
 const reseller={specialPrices:{Spotify:90}};
 assert.equal(tierPrice(reseller,long,250),250);
 const rows=catalogue.catalogue([{id:"spotify-90",name:long,durationDays:90,price:250,active:true,fulfillmentType:"account"}],[],{},[s],today);
 assert.equal(rows[0].price,250);
});
test("Telegram stock wizard opens Spotify package selection and VPN creation without commands, customer catalogue shares Spotify pricing",()=>{
 const fs=require("node:fs"),path=require("node:path"),source=fs.readFileSync(path.join(__dirname,"../index.js"),"utf8"),portal=fs.readFileSync(path.join(__dirname,"../Public/portal.html"),"utf8");
 assert.match(source,/stockprod:Spotify/);
 assert.match(source,/function spotifyStockPackageHtml\(\)/);
 assert.match(source,/stockspotify:new:/);
 assert.match(source,/spotifyStock\.packageStockName\(days\)/);
 assert.match(source,/stockvpn:newbrand/);
 assert.match(source,/stockvpn:newpackage:/);
 assert.match(source,/vpnPlanId:String\(p\.id\)/);
 const customer=source.slice(source.indexOf("function portalCatalog()"),source.indexOf("app.get('/api/portal/settings'"));
 assert.equal((customer.match(/spotify-reseller-catalog/g)||[]).length,2);
 assert.match(portal,/Whole account delivery\. No profile name or PIN needed/);
});
