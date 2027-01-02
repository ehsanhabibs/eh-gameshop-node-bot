"use strict";
const domain=require("./domain");
const sandbox=require("./sandbox-reseller");
const {validDate}=require("./expiry-maintenance");
const isSpotify=product=>/^spotify(?:\s+(?:premium|individual|account|pro))*(?:\s*·\s*[123]\s+months?)?$/i.test(String(product||"").trim().replace(/\s+/g," "));
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function ensureSlot(stock,data,today){
 if(!isSpotify(stock?.product)||!stock.id||!validDate(stock.originalExpiry)||stock.originalExpiry<today||!["Available","Active","Partially Allocated"].includes(stock.status)||["Archived","Expired","Inactive"].includes(stock.lifecycleStatus)||sandbox.isRestoreLocked(stock)||!String(stock.email||"").trim()||!String(stock.password||"").trim()||stock.vpnUnit||stock.reservedForItemId||stock.assignedOrderItemId||stock.customerId||stock.customerLinked||stock.resellerId||stock.testOrderId)return false;
 // Never recreate a previously removed/assigned slot or resurrect old sales.
 if(stock.profiles!=null&&(!Array.isArray(stock.profiles)||stock.profiles.length))return false;
 if((data.orders||[]).some(o=>String(o.stockId||"")===stock.id||(o.items||[]).some(i=>String(i.stockId||"")===stock.id||String(i.replacement?.stockId||"")===stock.id)))return false;
 if((data.stocks||[]).some(s=>s!==stock&&isSpotify(s.product)&&!["Archived","Expired"].includes(s.lifecycleStatus)&&!["Archived","Expired"].includes(s.status)&&String(s.email||"").trim().toLowerCase()===String(stock.email).trim().toLowerCase()))return false;
 stock.profiles=[{id:stock.id+"-P01",profile:"Account",pin:"",accountOnly:true,active:true,status:"Available",telegramMessages:[],createdAt:new Date().toISOString()}];
 return true;
}
function render(order,item,stock,expiry){
 const product=item.product||stock.product||order.product;
 const days=Number(item.durationDays||0);
 const packageLabel=days>0&&days%30===0?`${days/30} Month`:String(item.packageName||order.packageName||"Premium").replace(/\b(\d+)\s+Months?\b/i,'$1 Month');
 const html='<h2>EH GAMESHOP · '+esc(product)+'</h2><p>'+esc(item.packageName||order.packageName||"Premium")+'</p><table bordered compact><tr><th>EMAIL / ID</th><td><code>'+esc(stock.email)+'</code></td></tr><tr><th>PASSWORD</th><td><code>'+esc(stock.password)+'</code></td></tr></table><tg-button-row><tg-button type="copy_text" text="'+esc("Email / ID: "+stock.email+"\nPassword: "+stock.password)+'">COPY INFO</tg-button></tg-button-row><p>ORDER ID: <code>'+esc(order.id)+'</code></p><p>VALIDITY: <b>'+esc(packageLabel)+'</b></p>';
 return {rich:true,rich_message:{html},options:{}};
}
function packageStockName(days){if(![30,60,90].includes(days))throw Error("Choose 1, 2 or 3 months.");return days===30?"Spotify":"Spotify · "+(days/30)+" Months";}
module.exports={isSpotify,packageStockName,ensureSlot,render};
