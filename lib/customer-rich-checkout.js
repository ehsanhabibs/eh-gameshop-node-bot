"use strict";
const {randomBytes}=require("node:crypto");
const {extractField}=require("./smart-input");
const access=require("./reseller-access");
const topup=require("./topup-catalog");
const {productText,POWERED_BY}=require("./telegram-text-symbols");
const storeUI=require("./reseller-store-ui");
const service=require("./service-delivery");
const unpaidCheckout=require("./unpaid-checkout-expiry");
const customerCredit=require("./customer-payment-credit");
const {withLoading}=require("./live-operation-feedback");
const {paymentNumbers}=require("./v1216-corrections");
const products=[
 ["spotify","Spotify","Spotify","success"],["youtube","YouTube Premium","YouTube","danger"],
 ["prime","Amazon Prime","Prime Video","primary"],["crunchyroll","Crunchyroll","Crunchyroll",null],
 ["netflix","Netflix","Netflix","danger"],["disney","Disney Plus","Disney+","primary"],
 ["vpn","VPN","VPN","success"],["gemini","Gemini AI","Gemini AI","link"],
 ["canva","Canva Pro","Canva Pro","primary"],["duolingo","Duolingo","Duolingo","success"]
];
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=x=>"৳"+Number(x).toFixed(2);
const creditLine=q=>q.creditApplied>0?"<p>Previous payment credit: <b>"+money(q.creditApplied)+"</b><br/>Payable: <b>"+money(q.cashDue)+"</b></p>":"";
const key=x=>String(x||"").toLowerCase().replace(/[^a-z0-9]/g,"");
function group(p){const n=key(p.name);if(n.includes("youtube"))return "youtube";if(n.includes("spotify"))return "spotify";if(n.includes("crunchyroll"))return "crunchyroll";if(n.includes("amazonprime")||n.includes("primevideo")||n==="prime")return "prime";if(n.includes("gemini"))return "gemini";if(n.includes("disney"))return "disney";if(n==="netflix")return "netflix";if(require("./catalog-stock").shopKey(p)===3)return "vpn";if(n.includes("canva"))return "canva";if(n.includes("duolingo"))return "duolingo";return null;}
function catalogue(rows,category){return rows.filter(p=>p.active!==false&&group(p)===category&&Number.isFinite(Number(p.price))&&Number(p.price)>0&&p.id!=null);}
const btn=(text,callback_data)=>({text,callback_data});
const home=(ff=false)=>[btn(ff?"‹ FREE FIRE TOP-UP":"‹ MAIN MENU",ff?"cc:ff":"cc:home")];
const isFF=o=>o?.orderType==="Free Fire Top-up";
function richButton(b){const style=Object.hasOwn(b,"style")?b.style:"primary";return '<tg-button type="callback_data"'+(style?' style="'+esc(style)+'"':'')+' data="'+esc(b.callback_data)+'">'+esc(b.text)+'</tg-button>';}
function richRows(rows){return rows.map(row=>"<tg-button-row>"+row.map(richButton).join("")+"</tg-button-row>").join("");}
const homeRows=()=>Array.from({length:Math.ceil(products.length/2)},(_,i)=>products.slice(i*2,i*2+2).map(([id,n,label])=>({...btn(storeUI.storeLabel(label),"cc:product:"+id),style:null})));
function homeGrid(){return storeUI.productGrid(products.map(([id,n,label])=>[label,"cc:product:"+id]));}
function inlineRows(rows){return rows.map(row=>row.map(b=>{const {style,...rest}=b;return ["primary","success","danger"].includes(style)?{...rest,style}:rest;}));}
const quote=p=>JSON.stringify([String(p.id),p.name,p.package,p.durationDays,Number(p.price),p.fulfillmentType||"account"]);
function register(bot,{data,isAdmin,getCatalog,createOrder,createFreeFireOrder,submitFreeFireUid,submitPayment,now=Date.now}){
 const sessions=new Map(),busy=new Set();
 const catalog=()=>getCatalog().map(service.customerProduct);
 const extras=()=>catalog().filter(p=>p.active!==false&&!group(p)&&!topup.isTopup(p.name)&&Number(p.price)>0&&p.id!=null).sort((a,b)=>String(a.name).localeCompare(String(b.name)));
 const eligible=ctx=>ctx.chat?.type==="private"&&ctx.from&&!isAdmin(ctx)&&!access.panel(data.resellers?.[String(ctx.from.id)]);
 const uid=ctx=>String(ctx.from.id);
 const token=()=>randomBytes(12).toString("hex");
 function prune(){for(const [id,s] of sessions)if(s.expires<=now()&&!busy.has(id))sessions.delete(id);}
 const put=(id,s)=>{prune();sessions.set(id,{...s,expires:now()+15*60*1000});};
 async function show(ctx,title,body,rows,{grid=false}={}){
  const footer=grid?storeUI.STORE_FOOTER:POWERED_BY;
  const heading=grid?storeUI.STORE_HEADER+body+storeUI.STORE_PROMPT:"<h2>"+esc(title)+"</h2>"+body;
  const html=grid?storeUI.liveStoreHtml(storeUI.activeStorePreset(data),{customer:true,botUsername:ctx.botInfo?.username||"",customerEntries:products.map(([id,n,label])=>[label,"cc:product:"+id]),customerIntroHtml:body,customerExtraHtml:richRows(rows.slice(homeRows().length))}):heading+richRows(rows)+footer;
  try{return await ctx.telegram.callApi("sendRichMessage",{chat_id:ctx.chat.id,rich_message:{html}});}catch{
   if(grid){try{return await ctx.telegram.callApi("sendRichMessage",{chat_id:ctx.chat.id,rich_message:{html:heading+richRows(rows)+footer}});}catch{}}
   const text="<b>"+esc(title)+"</b>\n\n"+body.replace(/<br\s*\/?\s*>/gi,"\n").replace(/<\/?(?:p|blockquote|h[1-6])[^>]*>/g,"\n");
   try{return await ctx.reply(text,{parse_mode:"HTML",reply_markup:{inline_keyboard:inlineRows(rows)}});}catch{return ctx.reply(text,{parse_mode:"HTML",reply_markup:{inline_keyboard:rows.map(row=>row.map(({text,callback_data})=>({text,callback_data})))}});}
  }
 }
 async function sendHome(ctx){if(!eligible(ctx))return;return show(ctx,"𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ","<blockquote>শতভাগ বিশ্বস্ততার প্রতিশ্রুতি</blockquote>"+(customerCredit.available(data,uid(ctx))>0?"<p>Available Credit: <b>"+money(customerCredit.available(data,uid(ctx)))+"</b></p>":""),[...homeRows(),...(extras().length?[[btn("OTHER PRODUCTS","cc:extra:0")]]:[]),...(resumableOrders(uid(ctx),false).length?[[btn("RESUME PAYMENT","cc:resume")]]:[])],{grid:true});}
 async function ffHome(ctx,page=0){
  const list=topup.list(data).filter(p=>Number.isFinite(Number(p.price))),size=8;
  const pages=Math.max(1,Math.ceil(list.length/size));page=Math.max(0,Math.min(page,pages-1));
  const t=token(),items=list.slice(page*size,(page+1)*size).map(p=>({...p,quote:topup.fingerprint(p)}));
  put(uid(ctx),{token:t,step:"ffPackage",list:items,page,ff:true});
  const nav=[];if(page>0)nav.push(btn("‹ Previous","cc:ffpage:"+t+":"+(page-1)));if(page+1<pages)nav.push(btn("Next ›","cc:ffpage:"+t+":"+(page+1)));
  const rows=items.map((p,i)=>[btn(p.name+" · "+money(p.price),"cc:ffpick:"+t+":"+i)]);
  if(nav.length)rows.push(nav);
  if((data.orders||[]).some(o=>String(o.customerId)===uid(ctx)&&topup.awaitingUid(o)))rows.push([btn('SUBMIT PLAYER UID','cc:ffuids')]);
  if(resumableOrders(uid(ctx),true).length)rows.push([btn("RESUME PAYMENT","cc:ffresume")]);
  return show(ctx,"🎮 FREE FIRE TOP-UP",items.length?"<p>Select your package · Page "+(page+1)+"/"+pages+"</p>":"<p>No active packages. Contact support.</p>",rows);
 }
 function freshFF(p){return topup.list(data).find(x=>x.id===p?.id&&Number(x.price)===Number(p.price)&&topup.fingerprint(x)===p.quote);}
 function user(ctx){return {id:uid(ctx),first_name:ctx.from.first_name,last_name:ctx.from.last_name};}
 function methods(){return Object.entries(paymentNumbers()).filter(([,n])=>n);}
 async function paymentMenu(ctx,s){
  if(!methods().length){sessions.delete(uid(ctx));return show(ctx,"PAYMENT UNAVAILABLE","<p>Contact EH Gameshop support.</p>",[home()]);}
  const q=customerCredit.quote(data,uid(ctx),s.product.price);
  put(uid(ctx),{...s,step:"confirm",creditQuote:q});
  return show(ctx,"ORDER SUMMARY","<p><b>"+esc(productText(s.product.name))+"</b> · "+esc(s.product.package||"Standard")+"</p>"+(s.target?"<p><b>RECIPIENT</b><br/><code>"+esc(s.target)+"</code></p>":"")+"<p>Total: <b>"+money(s.product.price)+"</b></p>"+creditLine(q)+"<p>Confirm your order to see the receiving number.</p>",[[{...btn("CONTINUE TO PAYMENT","cc:confirm:"+s.token),style:"success"}],home()]);
 }
 function owned(id,orderId){return (data.orders||[]).find(o=>o.id===orderId&&!o.resellerId&&!o.isTest&&!o.sandbox&&String(o.customerId)===id);}
 function resumable(o){return unpaidCheckout.resumable(o,now());}
 function resumableOrders(id,ff=false){return (data.orders||[]).filter(o=>String(o.customerId)===id&&!o.resellerId&&!o.isTest&&!o.sandbox&&isFF(o)===ff&&resumable(o));}
 async function instructions(ctx,order){
  if(order.paymentStatus==="Verified"&&order.cashDue===0){sessions.delete(uid(ctx));return ctx.reply("Payment fully covered by available credit. Your order is verified: "+order.id);}
  if(customerCredit.isPending(order)||order.customerCreditReleasedAt)return ctx.reply("Credit checkout needs Admin review. Do not pay again.");
  const due=order.cashDue??customerCredit.payable(order),applied=order.creditApplied??(order.customerCredit?.appliedMinor||0)/100;
  const creditNote=applied>0?"<br/>Total: "+money(order.price)+"<br/>Credit applied: "+money(applied):"";
  const grouped=new Map();
  for(const [method,number] of methods()){const list=grouped.get(number)||[];list.push(method);grouped.set(number,list);}
  if(!grouped.size)return ctx.reply("Payment numbers unavailable. Contact support before paying.");
  put(uid(ctx),{token:token(),step:"trx",orderId:order.id,ff:isFF(order)});
  const body="<blockquote>Order · <code>"+esc(order.id)+"</code><br/><b>Amount: "+money(due)+"</b>"+creditNote+"</blockquote><p>ꜱᴇɴᴅ ᴍᴏɴᴇʏ · Personal Number</p>"+[...grouped].map(([number,list])=>"<p><b>"+esc(list.join(" · "))+"</b></p><tg-button-row><tg-button type=\"copy_text\" text=\""+esc(number)+"\">"+esc(number)+"</tg-button></tg-button-row>").join("")+"<p>Send the exact amount using any listed method. Then reply with your Transaction ID only.</p><blockquote>Pay within 30 minutes. If already paid, never pay again. Do not share your PIN or OTP.</blockquote>";
  try{return await ctx.telegram.callApi("sendRichMessage",{chat_id:ctx.chat.id,rich_message:{html:"<h2>💳 COMPLETE PAYMENT</h2>"+body+richRows([home(isFF(order))])+POWERED_BY}});}
  catch{return ctx.reply("COMPLETE PAYMENT\nOrder: "+order.id+"\nAmount: "+money(due)+(applied>0?"\nTotal: "+money(order.price)+"\nCredit applied: "+money(applied):"")+"\n"+[...grouped].map(([number,list])=>list.join(" · ")+": "+number).join("\n")+"\nUse Send Money. Reply with your Transaction ID only. Pay within 30 minutes. Never pay twice or share PIN/OTP.",{reply_markup:{inline_keyboard:[...Array.from(grouped,([number])=>[{text:number,copy_text:{text:number}}]),home(isFF(order))]}});}
 }
 async function middleware(ctx,next){
  const action=ctx.callbackQuery?.data,text=ctx.message?.text;
  const ours=typeof action==="string"&&action.startsWith("cc:");
  if(!eligible(ctx)){if(ours)await ctx.answerCbQuery("Customer account required",{show_alert:true});return ours?undefined:next();}
  const id=uid(ctx);prune();
  if(!ours&&typeof text==="string"&&/^\/(?:ff|freefire)(?:@[A-Za-z0-9_]+)?\s*$/i.test(text.trim())){
   if(busy.has(id))return ctx.reply("Checkout in progress.");
   busy.add(id);
   try{sessions.delete(id);await ctx.reply("Free Fire Top-up",{reply_markup:{remove_keyboard:true}});return await ffHome(ctx);}finally{busy.delete(id);}
  }
  if(!ours&&["🌐 OPEN EH GAMESHOP","🛒 SHOP PRODUCTS"].includes(String(text||"").trim().toUpperCase())){if(busy.has(id))return ctx.reply("Checkout in progress.");sessions.delete(id);return sendHome(ctx);}
  if(!ours&&typeof text==="string"&&text.startsWith("/")){if(!busy.has(id))sessions.delete(id);return next();}
  if(!ours&&access.customerRows().flat().some(b=>b.text.toUpperCase()===String(text||"").trim().toUpperCase())){if(!busy.has(id))sessions.delete(id);return next();}
  const initial=sessions.get(id);
  if(!ours&&(!initial||!["target","trx","ffPaidUid"].includes(initial.step)||typeof text!=="string"))return next();
  if(ours)await ctx.answerCbQuery();
  if(busy.has(id))return ctx.reply("Checkout in progress. Please check the order status.");
  const s=sessions.get(id);
  if(!ours&&s!==initial)return ctx.reply("Checkout changed. Check your current order.");
  busy.add(id);
  try{
   if(action==="cc:home"){sessions.delete(id);return sendHome(ctx);}
   if(action==="cc:ff")return ffHome(ctx);
   if(action==="cc:ffuids"){
    const list=(data.orders||[]).filter(o=>String(o.customerId)===id&&topup.awaitingUid(o)).slice(-20).reverse();sessions.delete(id);
    return show(ctx,"FREE FIRE · SUBMIT PLAYER UID",list.length?"<p>Choose your verified order.</p>":"<p>No verified order is waiting for UID.</p>",[...list.map(o=>[btn(o.packageName+" · "+o.id,"cc:ffuid:"+o.id)]),home(true)]);
   }
   const paidUid=/^cc:ffuid:([A-Za-z0-9-]{1,45})$/.exec(action||"");
   if(paidUid){
    const o=owned(id,paidUid[1]);if(!topup.awaitingUid(o))return ctx.reply("This order is not awaiting your Player UID. Payment must be verified first.");
    put(id,{token:token(),step:"ffPaidUid",orderId:o.id,ff:true});
    return show(ctx,"FREE FIRE · PLAYER UID","<p>Order: <code>"+esc(o.id)+"</code></p><p>Package: "+esc(o.packageName)+"</p><p>Send your Player UID (6–15 digits). Check it carefully before sending. Never send your password or OTP.</p>",[home(true)]);
   }
   if(!ours&&s?.step==="ffPaidUid"){
    const o=owned(id,s.orderId);if(!topup.awaitingUid(o)){sessions.delete(id);return ctx.reply("This order is no longer awaiting UID.");}
    const target=String(text).trim();if(!topup.validUid(target))return ctx.reply("Enter a valid Free Fire Player UID (6–15 digits).");
    if(typeof submitFreeFireUid!=="function")return ctx.reply("UID submission is unavailable. Contact support.");
    const result=await submitFreeFireUid(user(ctx),o.id,target);
    if(result.status!==200)return ctx.reply(result.body?.error||"UID submission failed. Try again.");
    sessions.delete(id);
    return show(ctx,"FREE FIRE · TOP-UP PROCESSING","<p>✓ Payment verified<br/>✓ Player UID submitted</p><p>Order: <code>"+esc(o.id)+"</code><br/>UID: <code>"+esc(target)+"</code></p><p>Your top-up is being prepared. You will be notified after delivery.</p>",[home(true)]);
   }
   if(action==="cc:ffresume"){
    const rows=resumableOrders(id,true).slice(-10).reverse();sessions.delete(id);
    return show(ctx,"FREE FIRE · RESUME PAYMENT",rows.length?"<p>Select an unpaid Free Fire order. If already paid, use the original Transaction ID.</p>":"<p>No unpaid Free Fire orders.</p>",[...rows.map(o=>[btn(o.packageName+" · "+money(o.price),"cc:resume:"+o.id)]),home(true)]);
   }
   let ff=/^cc:ffpage:([a-f0-9]{24}):(\d{1,6})$/.exec(action||"");
   if(ff&&s?.step==="ffPackage"&&ff[1]===s.token)return ffHome(ctx,Number(ff[2]));
   ff=/^cc:ffpick:([a-f0-9]{24}):(\d)$/.exec(action||"");
   if(ff&&s?.step==="ffPackage"&&ff[1]===s.token&&s.list[Number(ff[2])]){
    const p=s.list[Number(ff[2])];if(!freshFF(p))return ffHome(ctx);
    const q=customerCredit.quote(data,id,p.price);put(id,{token:s.token,step:"ffConfirm",ff:true,package:p,creditQuote:q});
    return show(ctx,"FREE FIRE · ORDER SUMMARY","<p>Package: <b>"+esc(p.name)+"</b></p><p>Total: <b>"+money(p.price)+"</b></p>"+creditLine(q)+"<p>Submit your Player UID after payment verification.</p>",[[{...btn("CONTINUE TO PAYMENT","cc:ffconfirm:"+s.token),style:"success"}],home(true)]);
   }
   ff=/^cc:ffconfirm:([a-f0-9]{24})$/.exec(action||"");
   if(ff&&s?.step==="ffConfirm"&&ff[1]===s.token){
    if(!methods().length)return ctx.reply("Payment numbers unavailable. Contact support.");
    if(!freshFF(s.package))return ffHome(ctx);
    if(typeof createFreeFireOrder!=="function")return ctx.reply("Free Fire checkout is unavailable.");
    const result=await createFreeFireOrder(user(ctx),{packageId:s.package.id,quotedPrice:Number(s.package.price),quotedPackage:s.package.quote,expectedCredit:s.creditQuote?.creditApplied??0});
    if(result.status!==201){sessions.delete(id);return ctx.reply(result.body?.error||"Order could not be confirmed. Check My Orders.");}
    sessions.delete(id);
    return instructions(ctx,{...result.body.order,orderType:"Free Fire Top-up"});
   }
   if(action==="cc:resume"){
    const rows=resumableOrders(id).slice(-10).reverse();
    sessions.delete(id);return show(ctx,"RESUME PAYMENT",rows.length?"<p>Select an unpaid order. If you already paid, submit the original Transaction ID rather than paying again.</p>":"<p>No unpaid checkout found. Use My Orders to check submitted payments.</p>",[...rows.map(o=>[btn(o.product+" · "+money(o.price),"cc:resume:"+o.id)]),home()]);
   }
   const resume=/^cc:resume:([A-Za-z0-9-]{1,45})$/.exec(action||"");
   if(resume){const o=owned(id,resume[1]);if(!resumable(o))return ctx.reply("Order no longer awaiting payment. If you already paid, use the existing payment option in your order update or contact support with the Order ID and original Transaction ID. Do not pay again.");return instructions(ctx,o);}
   const late=/^cc:late:([A-Za-z0-9-]{1,45})$/.exec(action||"");
   if(late){
    const o=owned(id,late[1]);
    if(!unpaidCheckout.lateClaimable(o))return ctx.reply("This order is not eligible for a late payment claim. Contact support if you already paid.");
    put(id,{token:token(),step:"trx",orderId:o.id,latePaymentClaim:true,ff:isFF(o)});
    return show(ctx,"ALREADY PAID?","<p>Order: <code>"+esc(o.id)+"</code></p><p>Send the original Transaction ID only if you already paid for this order. Do not send another payment. Your payment will be verified before delivery.</p>",[home(isFF(o))]);
   }

   const extra=/^cc:extra:(\d{1,6})$/.exec(action||"");
   if(extra){const page=require('./catalog-stock').page(extras(),Number(extra[1]),8),t=token();put(id,{token:t,step:"package",list:page.rows.map(p=>({...p,quote:quote(p)}))});const rows=page.rows.map((p,j)=>[btn(p.name+" · "+(p.package||"Standard")+" · "+money(p.price),"cc:pick:"+t+":"+j)]);const nav=[];if(page.current>0)nav.push(btn("‹ Previous","cc:extra:"+(page.current-1)));if(page.current+1<page.pages)nav.push(btn("Next ›","cc:extra:"+(page.current+1)));if(nav.length)rows.push(nav);return show(ctx,"OTHER PRODUCTS",page.rows.length?"<p>Choose your product and package.</p>":"<p>No additional products available.</p>",[...rows,home()]);}
   let m=/^cc:product:(youtube|spotify|crunchyroll|prime|gemini|disney|netflix|vpn|canva|duolingo)$/.exec(action||"");
   if(m){
    const list=catalogue(catalog(),m[1]).slice(0,20),t=token();
    put(id,{token:t,step:"package",list:list.map(p=>({...p,quote:quote(p)}))});
    const name=products.find(p=>p[0]===m[1])[1];
    return show(ctx,m[1]==="youtube"?productText("YouTube"):name.toUpperCase(),list.length?"<p>Choose your package.</p>":"<p>No purchasable package is configured. Contact support.</p>",[...list.map((p,i)=>[btn((p.package||"Standard")+" · "+money(p.price),"cc:pick:"+t+":"+i)]),home()]);
   }
   m=/^cc:pick:([a-f0-9]{24}):(\d{1,2})$/.exec(action||"");
   if(m&&s?.step==="package"&&m[1]===s.token&&s.list[Number(m[2])]){
    const p=s.list[Number(m[2])],fresh=catalog().find(x=>x.active!==false&&quote(x)===p.quote);
    if(!fresh){sessions.delete(id);return ctx.reply("Package or price changed. Open the product again.");}
    const v={token:s.token,product:p};
    if(service.manual(p)){put(id,{...v,step:"target"});return show(ctx,"SERVICE DETAILS","<p>"+(p.fulfillmentType==="uid"?"Send your Player UID.":p.fulfillmentType==="invite"?"Send the eligible recipient email.":"Send your account email or username.")+" Never send a password or OTP.</p>",[home()]);}
    return paymentMenu(ctx,v);
   }
   if(!ours&&s?.step==="target"){let target;try{target=service.target(s.product,text,1);}catch(e){return ctx.reply(e.message);}return paymentMenu(ctx,{...s,target});}
   m=/^cc:confirm:([a-f0-9]{24})$/.exec(action||"");
   if(m&&s?.step==="confirm"&&s.token===m[1]){
    if(!methods().length)return ctx.reply("Payment numbers unavailable.");
    if(!catalog().some(p=>p.active!==false&&quote(p)===s.product.quote)){sessions.delete(id);return ctx.reply("Package or price changed. Open the product again.");}
    const result=await withLoading(ctx,"PREPARING CHECKOUT",()=>createOrder(user(ctx),{productId:s.product.id,quantity:1,serviceTarget:s.target,expectedQuote:s.product.quote,expectedCredit:s.creditQuote?.creditApplied??0}));
    if(result.status!==201){sessions.delete(id);return ctx.reply(result.body?.error||"Order could not be confirmed. Check My Orders.");}
    return instructions(ctx,result.body.order);
   }
   if(!ours&&s?.step==="trx"){
    const order=owned(id,s.orderId);
    if(!order){sessions.delete(id);return ctx.reply("Order unavailable. Open My Orders.");}
    const trx=extractField("transaction",text);
    if(!trx||!/^[A-Z0-9]{5,80}$/.test(trx))return ctx.reply("Send one valid Transaction ID. If copying a receipt, include its Transaction ID label.");
    const result=await submitPayment(user(ctx),order.id,{transactionId:trx,...((s.latePaymentClaim||unpaidCheckout.lateClaimable(order))?{latePaymentClaim:true}:{})});
    if(result.status!==202){if(result.status===503)sessions.delete(id);return ctx.reply(result.body?.error||"Payment could not be confirmed. Check My Orders.");}
    sessions.delete(id);
    return; // Shared tracked order status and verified receipt are the only payment messages.
   }
   return ctx.reply("Checkout session expired. Open the product again.",{reply_markup:{inline_keyboard:[home(s?.ff)]}});
  }finally{busy.delete(id);}
 }
 bot.use(middleware);
 return {sendHome};
}
module.exports={products,homeRows,homeGrid,group,catalogue,quote,register};
