'use strict';
const {formatDhakaDateTime,formatDhakaTime}=require('../Public/dhaka-time');
const escape=v=>String(v??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const money=v=>'৳'+Number(v||0).toLocaleString('en-BD',{maximumFractionDigits:2});
const code=v=>'<code>'+escape(v)+'</code>';
function findOrder(data,id){
 const rows=[...(data.orders||[]),...(data.youtubeRequests||[])].filter(o=>String(o.id)===id&&o.resellerId&&!o.isTest&&!o.sandbox);
 return rows.length===1?rows[0]:null;
}
function deliveredFields(item,yt=false){
 if(item.status!=='Completed'||item.profileReleasedAt)return [];
 if(yt)return item.email?[['Recipient email',item.email]]:[];
 const d=item.directDelivery;
 if(d?.type==='link')return [['Link',d.link]];
 if(d?.type==='code')return [['Activation code',d.code]];
 if(d)return [['Email / ID',d.email],['Password',d.password]].filter(([,v])=>v!=null&&v!=='');
 const s=item.deliverySnapshot||item;
 return [['Email / ID',s.accountEmail],['Password',s.accountPassword],['Profile',s.profileName],['PIN',s.pin],['Expiry',s.customerExpiry||item.customerExpiry]].filter(([,v])=>v!=null&&v!=='');
}
function detailPage(order,page=0){
 const items=order.items||[],size=2,pages=Math.max(1,Math.ceil(items.length/size));
 page=Math.max(0,Math.min(page,pages-1));
 const yt=['family','individual'].includes(order.type);
 const sections=items.slice(page*size,(page+1)*size).map((item,n)=>{
  const fields=deliveredFields(item,yt);
  return '<b>'+String(page*size+n+1).padStart(2,'0')+' · '+escape(item.product||order.product||(yt?'YouTube Premium':'Product'))+'</b>\n'+escape(item.status||'Pending')+
    (item.deliveredAt?'\nDelivered: '+escape(formatDhakaDateTime(item.deliveredAt)):'')+'\n'+(fields.length?fields.map(([k,v])=>escape(k)+': '+code(String(v).slice(0,500))).join('\n'):'No retained delivery details available.');
 });
 return {text:'<b>DELIVERY DETAILS</b>\n'+code(order.id)+' · '+money(order.price)+'\n'+escape(formatDhakaDateTime(order.createdAt||order.date))+'\n\n'+(sections.join('\n\n')||'No item records.')+'\n\nPage '+(page+1)+' / '+pages,page,pages};
}
function salesPage(summary,page=0){
 const details=summary.daily.details||[],size=8,pages=Math.max(1,Math.ceil(details.length/size));
 page=Math.max(0,Math.min(page,pages-1));
 const rows=details.slice(page*size,(page+1)*size).map(x=>escape(formatDhakaTime(x.createdAt))+' · '+code(x.id)+'\n'+escape(x.product)+' ×'+x.quantity+' · '+money(x.amount));
 const products=summary.daily.products.slice(0,20).map(p=>escape(p.product)+' ×'+p.quantity+' · '+money(p.amount));
 return {text:'<b>'+escape(summary.name)+' · TODAY’S SALES</b>\n'+escape(summary.today)+' · Bangladesh time\n\n'+(products.join('\n')||'No sales today.')+'\n\n<b>TODAY’S TOTAL: '+money(summary.daily.sales)+'</b>\nOrders: '+summary.daily.orders+'\n\n<b>ORDER TIMELINE</b>\n'+(rows.join('\n\n')||'No orders today.')+'\n\nPage '+(page+1)+' / '+pages,page,pages};
}
function register(bot,{data,isAdmin,finance}){
 const allowed=ctx=>ctx.chat?.type==='private'&&String(ctx.chat.id)===String(ctx.from?.id)&&isAdmin(ctx);
 const nav=(type,id,v)=>{
  const row=[];
  if(v.page>0)row.push({text:'‹ Previous',callback_data:'rn:'+type+':'+id+':'+(v.page-1)});
  if(v.page+1<v.pages)row.push({text:'Next ›',callback_data:'rn:'+type+':'+id+':'+(v.page+1)});
  return {inline_keyboard:row.length?[row]:[]};
 };
 bot.action(/^rn:(detail|sales):([A-Za-z0-9_-]{1,45})(?::(\d{1,4}))?$/,async ctx=>{
  if(!allowed(ctx))return ctx.answerCbQuery('Private admin access required.',{show_alert:true});
  const [,type,id,p]=ctx.match;
  let v;
  if(type==='detail'){
   const order=findOrder(data,id);
   if(!order)return ctx.answerCbQuery('No unique live reseller order found.',{show_alert:true});
   v=detailPage(order,Number(p)||0);
  }else{
   if(!data.resellers?.[id])return ctx.answerCbQuery('Reseller not found.',{show_alert:true});
   v=salesPage(finance.financialSummary(data,id),Number(p)||0);
  }
  await ctx.answerCbQuery();
  const opts={parse_mode:'HTML',protect_content:true,reply_markup:nav(type,id,v)};
  if(p!==undefined)return ctx.editMessageText(v.text,opts).catch(()=>{});
  return ctx.reply(v.text,opts);
 });
}
module.exports={register,findOrder,deliveredFields,detailPage,salesPage};
