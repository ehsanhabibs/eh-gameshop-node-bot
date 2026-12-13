"use strict";
const {randomBytes}=require("node:crypto");
const access=require("./reseller-access");
const {productText,POWERED_BY}=require("./telegram-text-symbols");
const storeUI=require("./reseller-store-ui");
const service=require("./service-delivery");
const unpaidCheckout=require("./unpaid-checkout-expiry");
const {withLoading}=require("./live-operation-feedback");
const paymentUI=require("./transaction-payment-ui");
const {paymentNumbers,paymentInstructions}=require("./v1216-corrections");
const products=[
 ["spotify","Spotify","Spotify","success"],["youtube","YouTube Premium","YouTube","danger"],
 ["prime","Amazon Prime","Prime Video","primary"],["crunchyroll","Crunchyroll","Crunchyroll",null],
 ["netflix","Netflix","Netflix","danger"],["disney","Disney Plus","Disney+","primary"],
 ["vpn","VPN","VPN","success"],["gemini","Gemini AI","Gemini AI","link"],
 ["canva","Canva Pro","Canva Pro","primary"],["duolingo","Duolingo","Duolingo","success"]
];
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=x=>"৳"+Number(x).toFixed(2);
const key=x=>String(x||"").toLowerCase().replace(/[^a-z0-9]/g,"");
function group(p){const n=key(p.name);if(n.includes("youtube"))return "youtube";if(n.includes("spotify"))return "spotify";if(n.includes("crunchyroll"))return "crunchyroll";if(n.includes("amazonprime")||n.includes("primevideo")||n==="prime")return "prime";if(n.includes("gemini"))return "gemini";if(n.includes("disney"))return "disney";if(n==="netflix")return "netflix";if(require("./catalog-stock").shopKey(p)===3)return "vpn";if(n.includes("canva"))return "canva";if(n.includes("duolingo"))return "duolingo";return null;}
function catalogue(rows,category){return rows.filter(p=>p.active!==false&&group(p)===category&&Number.isFinite(Number(p.price))&&Number(p.price)>0&&p.id!=null);}
const btn=(text,callback_data)=>({text,callback_data});
const home=()=>[btn("‹ MAIN MENU","cc:home")];
function richButton(b){const style=Object.hasOwn(b,"style")?b.style:"primary";return '<tg-button type="callback_data"'+(style?' style="'+esc(style)+'"':'')+' data="'+esc(b.callback_data)+'">'+esc(b.text)+'</tg-button>';}
function richRows(rows){return rows.map(row=>"<tg-button-row>"+row.map(richButton).join("")+"</tg-button-row>").join("");}
const homeRows=()=>Array.from({length:Math.ceil(products.length/2)},(_,i)=>products.slice(i*2,i*2+2).map(([id,n,label])=>({...btn(storeUI.storeLabel(label),"cc:product:"+id),style:null})));
function homeGrid(){return storeUI.productGrid(products.map(([id,n,label])=>[label,"cc:product:"+id]));}
function inlineRows(rows){return rows.map(row=>row.map(b=>{const {style,...rest}=b;return ["primary","success","danger"].includes(style)?{...rest,style}:rest;}));}
const quote=p=>JSON.stringify([String(p.id),p.name,p.package,p.durationDays,Number(p.price),p.fulfillmentType||"account"]);
function register(bot,{data,isAdmin,getCatalog,createOrder,submitPayment,now=Date.now}){
 const sessions=new Map(),busy=new Set();
 const catalog=()=>getCatalog().map(service.customerProduct);
 const eligible=ctx=>ctx.chat?.type==="private"&&ctx.from&&!isAdmin(ctx)&&!access.panel(data.resellers?.[String(ctx.from.id)]);
 const uid=ctx=>String(ctx.from.id);
 const token=()=>randomBytes(12).toString("hex");
 function prune(){for(const [id,s] of sessions)if(s.expires<=now()&&!busy.has(id))sessions.delete(id);}
 const put=(id,s)=>{prune();sessions.set(id,{...s,expires:now()+15*60*1000});};
 async function show(ctx,title,body,rows,{grid=false}={}){
  const footer=grid?storeUI.STORE_FOOTER:POWERED_BY;
  const heading=grid?storeUI.STORE_HEADER+body+storeUI.STORE_PROMPT:"<h2>"+esc(title)+"</h2>"+body;
  const html=heading+(grid?homeGrid()+richRows(rows.slice(homeRows().length)):richRows(rows))+footer;
  try{return await ctx.telegram.callApi("sendRichMessage",{chat_id:ctx.chat.id,rich_message:{html}});}catch{
   if(grid){try{return await ctx.telegram.callApi("sendRichMessage",{chat_id:ctx.chat.id,rich_message:{html:heading+richRows(rows)+footer}});}catch{}}
   const text="<b>"+esc(title)+"</b>\n\n"+body.replace(/<br\s*\/?\s*>/gi,"\n").replace(/<\/?(?:p|blockquote|h[1-6])[^>]*>/g,"\n");
   try{return await ctx.reply(text,{parse_mode:"HTML",reply_markup:{inline_keyboard:inlineRows(rows)}});}catch{return ctx.reply(text,{parse_mode:"HTML",reply_markup:{inline_keyboard:rows.map(row=>row.map(({text,callback_data})=>({text,callback_data})))}});}
  }
 }
 async function sendHome(ctx){if(!eligible(ctx))return;return show(ctx,"𝗣ʀᴏᴅᴜᴄᴛ 𝗦ᴛᴏʀᴇ","<blockquote>শতভাগ বিশ্বস্ততার প্রতিশ্রুতি</blockquote>",[...homeRows(),...(resumableOrders(uid(ctx)).length?[[btn("RESUME PAYMENT","cc:resume")]]:[])],{grid:true});}
 function user(ctx){return {id:uid(ctx),first_name:ctx.from.first_name,last_name:ctx.from.last_name};}
 function methods(){return Object.entries(paymentNumbers()).filter(([,n])=>n);}
 async function paymentMenu(ctx,s){
  if(!methods().length){sessions.delete(uid(ctx));return show(ctx,"PAYMENT UNAVAILABLE","<p>Contact EH Gameshop support.</p>",[home()]);}
  put(uid(ctx),{...s,step:"method"});
  return show(ctx,"ORDER SUMMARY","<p><b>"+esc(productText(s.product.name))+"</b> · "+esc(s.product.package||"Standard")+"</p>"+(s.target?"<p><b>RECIPIENT</b><br/><code>"+esc(s.target)+"</code></p>":"")+"<p>Total: <b>"+money(s.product.price)+"</b></p><p>Continue to view all available payment numbers. Only your Transaction ID is needed for verification.</p>",[[btn("CONTINUE TO PAYMENT","cc:checkout:"+s.token)],home()]);
 }
 function owned(id,orderId){return (data.orders||[]).find(o=>o.id===orderId&&!o.resellerId&&!o.isTest&&!o.sandbox&&String(o.customerId)===id);}
 function resumable(o){return unpaidCheckout.resumable(o,now());}
 function resumableOrders(id){return (data.orders||[]).filter(o=>String(o.customerId)===id&&!o.resellerId&&!o.isTest&&!o.sandbox&&resumable(o));}
 async function instructions(ctx,order,method){
  const numbers=methods();if(!numbers.length)return ctx.reply("Payment numbers are not available. Contact support before paying.");
  put(uid(ctx),{token:token(),step:"trx",orderId:order.id,method});
  const info=numbers.map(([m,n])=>"<p><b>"+esc(m)+"</b> · <code>"+esc(n)+"</code></p>").join("");
  return show(ctx,"PAYMENT INSTRUCTIONS","<p>Order: <code>"+esc(order.id)+"</code></p><p>Send Money · Amount: <b>"+money(order.price)+"</b></p>"+info+"<blockquote>After payment, send only your Transaction ID. Method and amount are detected from the incoming receipt.</blockquote><p>Payment window: 30 minutes from order creation. Do not pay after expiry. If already paid, submit the original Transaction ID; never pay twice.</p><p>Never send your PIN or OTP.</p>",[home()]);
 }
 async function submitTransaction(ctx,order,trx,late=false){
  if(!order)return ctx.reply("Order unavailable. Open My Orders.");
  const result=await withLoading(ctx,"VERIFYING PAYMENT",()=>submitPayment(user(ctx),order.id,{autoDetectPayment:true,transactionId:trx,...((late||unpaidCheckout.lateClaimable(order))?{latePaymentClaim:true}:{})}),{html:paymentUI.paymentLoadingHtml(trx),delayMs:0});
  if(result.status!==202){if(result.status===503)sessions.delete(uid(ctx));return ctx.reply(result.body?.error||"Payment could not be confirmed. Check My Orders.");}
  sessions.delete(uid(ctx));
  if(result.body.receiptSent)return;
  const receipt=paymentUI.customerReceipt({...order,...result.body.order,transactionId:trx});
  try{return await ctx.telegram.callApi("sendRichMessage",{chat_id:ctx.chat.id,rich_message:{html:receipt}});}catch{return ctx.reply("Payment status: "+result.body.order.paymentStatus+" · Order "+order.id+". Do not pay again. Check My Orders.");}
 }
 async function middleware(ctx,next){
  const action=ctx.callbackQuery?.data,text=ctx.message?.text;
  const ours=typeof action==="string"&&action.startsWith("cc:");
  if(!eligible(ctx)){if(ours)await ctx.answerCbQuery("Customer account required",{show_alert:true});return ours?undefined:next();}
  const id=uid(ctx);prune();
  if(!ours&&["🌐 OPEN EH GAMESHOP","🛒 SHOP PRODUCTS"].includes(String(text||"").trim().toUpperCase())){if(busy.has(id))return ctx.reply("Checkout in progress.");sessions.delete(id);return sendHome(ctx);}
  if(!ours&&typeof text==="string"&&text.startsWith("/")){if(!busy.has(id))sessions.delete(id);return next();}
  if(!ours&&access.customerRows().flat().some(b=>b.text.toUpperCase()===String(text||"").trim().toUpperCase())){if(!busy.has(id))sessions.delete(id);return next();}
  const initial=sessions.get(id);
  const directTx=!ours&&!initial&&typeof text==="string"&&paymentUI.looksLikeTransaction(text)?paymentUI.normalizeTransaction(text):null;
  const openOrders=directTx?resumableOrders(id):[];
  if(!ours&&(!initial||!["target","trx"].includes(initial.step)||typeof text!=="string")&&!openOrders.length)return next();
  if(ours)await ctx.answerCbQuery();
  if(busy.has(id))return ctx.reply("Checkout in progress. Please check the order status.");
  const s=sessions.get(id);
  if(!ours&&s!==initial)return ctx.reply("Checkout changed. Check your current order.");
  busy.add(id);
  try{
   if(action==="cc:home"){sessions.delete(id);return sendHome(ctx);}
   if(directTx&&openOrders.length){
    if(openOrders.length===1)return submitTransaction(ctx,openOrders[0],directTx);
    const t=token(),rows=openOrders.slice(-10).reverse();put(id,{token:t,step:"choosePaymentOrder",transactionId:directTx,orderIds:rows.map(o=>o.id)});
    return show(ctx,"SELECT PAYMENT ORDER","<p>Choose the order that this Transaction ID belongs to. Never pay again.</p>",[...rows.map((o,i)=>[btn(o.product+" · "+money(o.price)+" · "+o.id,"cc:claim:"+t+":"+i)]),home()]);
   }
   const claim=/^cc:claim:([a-f0-9]{24}):(\d{1,2})$/.exec(action||"");
   if(claim&&s?.step==="choosePaymentOrder"&&s.token===claim[1]){
    const o=owned(id,s.orderIds[Number(claim[2])]);if(!resumable(o))return ctx.reply("Order is no longer awaiting payment. Contact support if already paid.");
    return submitTransaction(ctx,o,s.transactionId);
   }
   if(action==="cc:resume"){
    const rows=resumableOrders(id).slice(-10).reverse();
    sessions.delete(id);return show(ctx,"RESUME PAYMENT",rows.length?"<p>Select an unpaid order. If you already paid, submit the original Transaction ID rather than paying again.</p>":"<p>No unpaid checkout found. Use My Orders to check submitted payments.</p>",[...rows.map(o=>[btn(o.product+" · "+money(o.price),"cc:resume:"+o.id)]),home()]);
   }
   const resume=/^cc:resume:([A-Za-z0-9-]{1,45})$/.exec(action||"");
   if(resume){const o=owned(id,resume[1]);if(!resumable(o))return ctx.reply("Order no longer awaiting payment. If you already paid, use the existing payment option in your order update or contact support with the Order ID and original Transaction ID. Do not pay again.");return instructions(ctx,o,o.nativePaymentMethod);}
   const late=/^cc:late:([A-Za-z0-9-]{1,45})$/.exec(action||"");
   if(late){
    const o=owned(id,late[1]);
    if(!unpaidCheckout.lateClaimable(o))return ctx.reply("This order is not eligible for a late payment claim. Contact support if you already paid.");
    put(id,{token:token(),step:"trx",orderId:o.id,method:o.nativePaymentMethod,latePaymentClaim:true});
    return show(ctx,"ALREADY PAID?","<p>Order: <code>"+esc(o.id)+"</code></p><p>Send the original Transaction ID only if you already paid for this order. Do not send another payment. Your payment will be verified before delivery.</p>",[home()]);
   }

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
   m=/^cc:checkout:([a-f0-9]{24})$/.exec(action||"")||/^cc:method:([a-f0-9]{24}):(bKash|Nagad|Rocket)$/.exec(action||"");
   if(m&&s?.step==="method"&&s.token===m[1]){
    if(!methods().length)return ctx.reply("Payment numbers no longer available.");
    if(!catalog().some(p=>p.active!==false&&quote(p)===s.product.quote)){sessions.delete(id);return ctx.reply("Package or price changed. Open the product again.");}
    const result=await withLoading(ctx,"PREPARING CHECKOUT",()=>createOrder(user(ctx),{productId:s.product.id,quantity:1,serviceTarget:s.target,expectedQuote:s.product.quote,method:"Auto"}));
    if(result.status!==201){sessions.delete(id);return ctx.reply(result.body?.error||"Order could not be confirmed. Check My Orders.");}
    return instructions(ctx,result.body.order,"Auto");
   }
   if(!ours&&s?.step==="trx"){
    const order=owned(id,s.orderId);
    if(!order){sessions.delete(id);return ctx.reply("Order unavailable. Open My Orders.");}
    const trx=paymentUI.normalizeTransaction(text);
    if(!trx)return ctx.reply("Enter the Transaction ID only (6–24 letters or digits).");
    return submitTransaction(ctx,order,trx,s.latePaymentClaim);
   }
   return ctx.reply("Checkout session expired. Open the product again.",{reply_markup:{inline_keyboard:[home()]}});
  }finally{busy.delete(id);}
 }
 bot.use(middleware);
 return {sendHome};
}
module.exports={products,homeRows,homeGrid,group,catalogue,quote,register};
