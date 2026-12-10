'use strict';
const {detailPage}=require('./admin-reseller-notice-actions');
const safe=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const normalize=v=>String(v||'').trim().toUpperCase();
const validId=v=>/^[A-Za-z0-9_-]{1,60}$/.test(String(v||''));
function ownedOrder(data,input,userId){
 const key=normalize(input),uid=String(userId||'');
 if(!uid||!validId(key))return null;
 const matches=[...(data.orders||[]),...(data.youtubeRequests||[])].filter(o=>!o.isTest&&!o.sandbox&&[o.id,o.orderCode].some(v=>normalize(v)===key));
 if(matches.length!==1)return null;
 const order=matches[0];
 // A reseller order belongs to the reseller, not an arbitrary delivery recipient.
 return String(order.resellerId||order.customerId||'')===uid?order:null;
}
function ticketOrder(data,ticket){return ticket&&ownedOrder(data,ticket.orderId,ticket.customerId);}
function actions(ticket,order){
 const id=String(ticket.id);
 if(!/^EH-\d+$/.test(id))return [];
 const rows=[];
 if(order)rows.push([{text:'ORDER · '+String(order.id),callback_data:'ts:order:'+id,style:'primary'}]);
 rows.push([{text:'💬 Reply',callback_data:'ticket:reply:'+id},{text:'⏸ Hold',callback_data:'ticket:hold:'+id}],[{text:'✓ Resolve',callback_data:'ticket:resolve:'+id},{text:'Reopen',callback_data:'ticket:reopen:'+id}]);
 return rows;
}
async function sendTicketNotice(tg,adminId,data,ticket,{message,heading='SUPPORT TICKET'}={}){
 const order=ticketOrder(data,ticket),id=String(ticket.id);
 const issue=String(message??ticket.issue??'').slice(0,2000);
 const link=order&&/^EH-\d+$/.test(id)?'<tg-button type="callback_data" style="link" data="ts:order:'+safe(id)+'">'+safe(order.id)+'</tg-button>':safe(ticket.orderId||'Not specified');
 const html='<h2>🛟 '+safe(heading)+' '+safe(id)+'</h2><p>Order: '+link+'</p><p>Customer: '+safe(ticket.customerName||'Customer')+' · <code>'+safe(ticket.customerId)+'</code></p><p>Status: <b>'+safe(ticket.status||'Open')+'</b></p>'+(ticket.subject?'<p><b>'+safe(String(ticket.subject).slice(0,120))+'</b></p>':'')+'<blockquote>'+safe(issue)+'</blockquote>';
 const kb=actions(ticket,order);
 if(typeof tg.callApi==='function'){
  try{return await tg.callApi('sendRichMessage',{chat_id:Number(adminId),rich_message:{html},reply_markup:{inline_keyboard:order?kb.slice(1):kb}});}
  catch(e){const n=Number(e?.response?.error_code||e?.code);if(n!==400)throw e;console.warn('SUPPORT_RICH_NOTICE_FALLBACK',id);}
 }
 const text='🛟 <b>'+safe(heading)+' '+safe(id)+'</b>\nOrder: '+safe(order?.id||ticket.orderId||'Not specified')+'\nCustomer: '+safe(ticket.customerName||'Customer')+' · <code>'+safe(ticket.customerId)+'</code>\nStatus: '+safe(ticket.status||'Open')+'\n\n'+safe(issue);
 return tg.sendMessage(Number(adminId),text,{parse_mode:'HTML',reply_markup:{inline_keyboard:kb}});
}
function orderDetail(order,page=0){
 const v=detailPage(order,page),item=(order.items||[])[v.page];
 const meta='<b>ORDER SUPPORT DETAILS</b>\nProduct: '+safe(order.product||item?.product||(order.type?'YouTube Premium':'Order'))+'\nStatus: '+safe(order.status||'Pending')+'\n'+(item?.stockId?'Stock ID: <code>'+safe(item.stockId)+'</code>\n':'')+(item?.customerExpiry?'Expiry: '+safe(item.customerExpiry)+'\n':'');
 return {...v,text:meta+'\n'+v.text};
}
function registerAdmin(bot,{data,isAdmin}){
 bot.action(/^ts:order:(EH-\d+)(?::(\d{1,4}))?$/,async ctx=>{
  if(ctx.chat?.type!=='private'||String(ctx.chat.id)!==String(ctx.from?.id)||!isAdmin(ctx))return ctx.answerCbQuery('Private admin access required.',{show_alert:true});
  const ticket=(data.tickets||[]).find(t=>String(t.id)===ctx.match[1]),order=ticketOrder(data,ticket);
  if(!order)return ctx.answerCbQuery('No verified order linked to this ticket.',{show_alert:true});
  const v=orderDetail(order,Number(ctx.match[2])||0),row=[];
  if(v.page>0)row.push({text:'‹ Previous',callback_data:'ts:order:'+ticket.id+':'+(v.page-1)});
  if(v.page+1<v.pages)row.push({text:'Next ›',callback_data:'ts:order:'+ticket.id+':'+(v.page+1)});
  await ctx.answerCbQuery();
  const opts={parse_mode:'HTML',protect_content:true,reply_markup:{inline_keyboard:row.length?[row]:[]}};
  return ctx.match[2]===undefined?ctx.reply(v.text,opts):ctx.editMessageText(v.text,opts);
 });
}
module.exports={ownedOrder,ticketOrder,actions,sendTicketNotice,orderDetail,registerAdmin};
