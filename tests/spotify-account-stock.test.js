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
test("Spotify credential delivery and copy action exclude profile and PIN",()=>{
 const s=stock(),o={id:"EHG-1",product:"Spotify"},i={product:"Spotify",packageName:"1 Month",profileName:"SECRET_PROFILE",pin:"SECRET_PIN"};
 const h=spotify.render(o,i,s,"09 Jan 2027").rich_message.html;
 assert.match(h,/EMAIL \/ ID/);assert.match(h,/sample&amp;pass/);assert.match(h,/type="copy_text"/);assert.doesNotMatch(h,/PROFILE|PIN/i);
 assert.equal(spotify.isSpotify("Spotify Premium"),true);assert.equal(spotify.isSpotify("Crunchyroll"),false);
});
