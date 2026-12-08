'use strict';
const access=require('./reseller-access');
const routes=new Map([
 ['🌐 OPEN EH GAMESHOP',{open:'shop',label:'OPEN SHOP',title:'🌐 EH Gameshop'}],
 ['📦 MY ORDERS',{open:'orders',label:'OPEN MY ORDERS',title:'📦 My Orders'}],
 ['🔎 ORDER SEARCH',{open:'search',label:'OPEN ORDER SEARCH',title:'🔎 Order Search'}],
 ['🆘 SUPPORT',{open:'support',label:'OPEN SUPPORT',title:'🆘 Support Center'}]
]);
function routeFor(text){return routes.get(String(text||'').trim().toUpperCase())||null;}
function buildUrl(base,open){
 const u=new URL(base);if(u.protocol!=='https:')throw Error('Storefront requires HTTPS');
 u.hash='';u.searchParams.set('open',open);u.searchParams.set('ui','customer-menu-2');return u.href;
}
function middleware({data,isAdmin,baseUrl,clearFlow=()=>{}}){
 return async(ctx,next)=>{
  const route=routeFor(ctx.message?.text);
  if(!route||ctx.chat?.type!=='private'||!ctx.from||isAdmin(ctx)||access.enabled(data.resellers?.[String(ctx.from.id)]))return next();
  clearFlow(ctx.from.id);
  let url;try{url=buildUrl(baseUrl(),route.open);}catch(e){return ctx.reply('Storefront is temporarily unavailable. Please contact EH Gameshop Admin.');}
  // Inline Web App buttons provide authenticated Telegram init data.
  return ctx.reply(route.title,{reply_markup:{inline_keyboard:[[{text:route.label,web_app:{url}}]]}});
 };
}
async function sendHome(send,{formerReseller=false,logger=console}={}){
 const title='<b>EH Gameshop · CUSTOMER MENU</b>\n'+(formerReseller?'Reseller access is disabled. You can continue as a Customer.':'শতভাগ বিশ্বস্ততার প্রতিশ্রুতি')+'\n\nChoose an option below.';
 try{await send('Refreshing EH Gameshop menu…',{reply_markup:{remove_keyboard:true}});}catch(e){logger.warn('CUSTOMER_KEYBOARD_REMOVE_FAILED',e.message);}
 const markup={keyboard:access.customerRows(),resize_keyboard:true,is_persistent:true,one_time_keyboard:false};
 try{return await send(title,{parse_mode:'HTML',reply_markup:markup});}
 catch(e){
  logger.warn('CUSTOMER_KEYBOARD_STYLED_FAILED',e.message);
  return send(title,{parse_mode:'HTML',reply_markup:{...markup,keyboard:access.customerRows().map(row=>row.map(b=>({text:b.text})))}});
 }
}
module.exports={routeFor,buildUrl,middleware,sendHome};
