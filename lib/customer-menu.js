'use strict';
const access=require('./reseller-access');
const routes=new Map([
 ['🌐 OPEN EH GAMESHOP',{open:'shop',label:'OPEN SHOP',title:'🌐 EH Gameshop'}],
 ['📦 MY ORDERS',{open:'orders',label:'OPEN MY ORDERS',title:'📦 My Orders'}],
 ['⌕ ORDER SEARCH',{open:'search',label:'OPEN ORDER SEARCH',title:'⌕ Order Search'}],
 ['🔎 ORDER SEARCH',{open:'search',label:'OPEN ORDER SEARCH',title:'⌕ Order Search'}],
 ['🆘 SUPPORT',{open:'support',label:'OPEN SUPPORT',title:'🆘 Support Center'}]
]);
function routeFor(text){return routes.get(String(text||'').trim().toUpperCase())||null;}
function buildUrl(base,open){
 const u=new URL(base);if(u.protocol!=='https:')throw Error('Storefront requires HTTPS');
 u.hash='';u.searchParams.set('open',open);u.searchParams.set('ui',process.env.RAILWAY_GIT_COMMIT_SHA||'customer-topup-4');return u.href;
}
function middleware({data,isAdmin,baseUrl,clearFlow=()=>{}}){
 return async(ctx,next)=>{
  const route=routeFor(ctx.message?.text);
  if(!route||ctx.chat?.type!=='private'||!ctx.from||isAdmin(ctx)||access.panel(data.resellers?.[String(ctx.from.id)]))return next();
  clearFlow(ctx.from.id);
  let url;try{url=buildUrl(baseUrl(),route.open);}catch(e){return ctx.reply('Storefront is temporarily unavailable. Please contact EH Gameshop Admin.');}
  // Inline Web App buttons provide authenticated Telegram init data.
  return ctx.reply(route.title,{reply_markup:{inline_keyboard:[[{text:route.label,web_app:{url}}]]}});
 };
}
function inlineHome(base){
 const rows=access.customerRows().map(row=>row.map(button=>({text:button.text,web_app:{url:buildUrl(base,routeFor(button.text).open)}})));
 rows.splice(1,0,[{text:'🎮 FREE FIRE TOP-UP',web_app:{url:buildUrl(base,'freefire')}}]);return rows;
}
async function sendHome(send,{formerReseller=false,logger=console,baseUrl=process.env.WEB_APP_URL}={}){
 const title='<b>EH Gameshop · CUSTOMER MENU</b>\n'+(formerReseller?'Reseller access is disabled. You can continue as a Customer.':'শতভাগ বিশ্বস্ততার প্রতিশ্রুতি')+'\n\nChoose an option below.';
 try{await send('Refreshing EH Gameshop menu…',{reply_markup:{remove_keyboard:true}});}catch(e){logger.warn('CUSTOMER_KEYBOARD_REMOVE_FAILED',e.message);}
 const markup={keyboard:access.customerRows(),resize_keyboard:true,is_persistent:true,one_time_keyboard:false};
 let keyboardMessage;
 // Reply keyboards are optional UI: some clients or chat modes do not display them.
 try{keyboardMessage=await send('Customer shortcuts',{reply_markup:markup});}
 catch(e){
  logger.warn('CUSTOMER_KEYBOARD_STYLED_FAILED',e.message);
  try{keyboardMessage=await send('Customer shortcuts',{reply_markup:{...markup,keyboard:access.customerRows().map(row=>row.map(b=>({text:b.text})))}});}
  catch(error){logger.warn('CUSTOMER_KEYBOARD_PLAIN_FAILED',error.message);}
 }
 // Keep the actual menu attached to its welcome message independently of the reply keyboard.
 let rows;try{rows=inlineHome(baseUrl);}catch(e){
  logger.warn('CUSTOMER_INLINE_MENU_CONFIG_FAILED',e.message);
  return send(title+'\nStorefront is temporarily unavailable. Contact EH Gameshop Admin.',{parse_mode:'HTML'});
 }
 try{
  const sent=await send(title,{parse_mode:'HTML',reply_markup:{inline_keyboard:rows}});
  logger.info?.('CUSTOMER_INLINE_MENU_SENT',JSON.stringify({buttons:rows.flat().length,replyKeyboardAccepted:!!keyboardMessage}));
  return sent;
 }catch(e){
  logger.warn('CUSTOMER_INLINE_MENU_FAILED',e.message);
  return send(title+'\nUnable to attach store buttons. Use /portal to open the shop.',{parse_mode:'HTML'});
 }
}
module.exports={routeFor,buildUrl,middleware,sendHome,inlineHome};
