'use strict';
const {detailPage,deliveredFields}=require('./admin-reseller-notice-actions');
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
const productName=o=>o.product||o.productName||o.items?.[0]?.product||(o.type?'YouTube Premium':'Order');
const row=(k,v)=>'<tr><th>'+safe(k)+'</th><td>'+v+'</td></tr>';
const table=rows=>'<table bordered compact>'+rows.join('')+'</table>';
const quote=(label,body)=>'<p><b>'+safe(label)+'</b></p><blockquote>'+safe(body)+'</blockquote>';
const btn=(text,data,style='primary')=>({text,callback_data:data,style});
const status=v=>'● '+String(v||'Pending');
function preview(order,mode='order',ticket){
 const id=String(order.id),title=mode==='issue'?'DESCRIBE YOUR ISSUE':mode==='sent'?'SUPPORT REQUEST SUBMITTED':'ORDER SUPPORT';
 const fields=[row('ORDER ID','<code>'+safe(id)+'</code>'),row('PRODUCT',safe(productName(order))),row('STATUS','<b>'+safe(status(order.status))+'</b>')];
 const intro='<h2>🛟 '+title+'</h2><p><i>ᴇʜ ɢᴀᴍᴇsʜᴏᴘ · sᴜᴘᴘᴏʀᴛ ᴄᴇɴᴛᴇʀ</i></p>'+table(fields);
 const base='🛟 <b>'+title+'</b>\n<i>ᴇʜ ɢᴀᴍᴇsʜᴏᴘ · sᴜᴘᴘᴏʀᴛ ᴄᴇɴᴛᴇʀ</i>\n\n<b>ORDER ID</b>\n<code>'+safe(id)+'</code>\n<b>PRODUCT</b>  '+safe(productName(order))+'\n<b>STATUS</b>  '+safe(status(order.status))+'\n\n';
 const prompt=mode==='issue'?'সমস্যাটি লিখে Telegram Send চাপুন।':mode==='sent'?'Your request is recorded for Admin review.':'Select the assistance you need for this order.';
 const kb=mode==='order'?[[btn('🔑 REQUEST OTP','rs:otp:'+id),btn('CONTACT ADMIN','rs:ticket:'+id)]]:mode==='issue'?[[btn('‹ BACK','rs:supportback:'+id)]]:[];
 const ref=ticket?'Ticket: '+String(ticket.id):'';
 return {html:intro+quote(mode==='sent'?'REQUEST STATUS':mode==='issue'?'ISSUE DESCRIPTION':'HOW CAN WE HELP?',prompt)+(ticket?'<p><b>'+safe(ref)+'</b> · Awaiting Admin</p>':''),text:base+'<blockquote>'+safe(prompt)+'</blockquote>'+(ref?'\n<b>'+safe(ref)+'</b> · Awaiting Admin':''),kb};
}
function unavailable(){
 return {html:'<h2>⚠️ ORDER UNAVAILABLE</h2>'+quote('CHECK ORDER ID','Send a valid Order ID from your own order history.'),text:'⚠️ <b>ORDER UNAVAILABLE</b>\n\n<blockquote>Send a valid Order ID from your own order history.</blockquote>',kb:[]};
}
function summary(order,page=0){
 const items=order.items||[],pages=Math.max(1,items.length);
 page=Math.min(pages-1,Math.max(0,Number(page)||0));
 const item=items[page]||{},fields=deliveredFields(item,['family','individual'].includes(order.type)).filter(([k])=>['Email / ID','Recipient email','Profile','Expiry'].includes(k));
 const entries=[['Product',item.product||productName(order)],['Status',item.status||order.status||'Pending'],...(item.stockId?[['Stock ID',item.stockId]]:[]),...fields];
 return {page,pages,html:'<h3>DELIVERY DETAILS · '+(page+1)+' / '+pages+'</h3>'+table(entries.map(([k,v])=>row(k,'<code>'+safe(String(v).slice(0,300))+'</code>'))),text:'<b>DELIVERY DETAILS · '+(page+1)+' / '+pages+'</b>\n'+entries.map(([k,v])=>'<b>'+safe(k)+'</b>\n<code>'+safe(String(v).slice(0,300))+'</code>').join('\n')};
}
function ticketView(data,ticket,{message,heading,page=null}={}){
 const order=ticketOrder(data,ticket),id=String(ticket.id);
 const issue=String(message??ticket.issue??'').slice(0,1600);
 const h=heading||(ticket.kind==='otp'?'OTP REQUEST':'SUPPORT TICKET');
 const show=order&&page!==null,detail=show?summary(order,page):null;
 const callback='ts:order:'+id+(show?':close':'');
 const link=order?'<tg-button type="callback_data" style="link" data="'+safe(callback)+'">'+safe(order.id)+(show?' ▴':' ▾')+'</tg-button>':safe(ticket.orderId||'Not specified');
 const kb=actions(ticket,order);
 if(order)kb[0]=[btn(show?'▴ COLLAPSE DETAILS':'▾ ORDER · '+order.id,callback)];
 if(detail&&detail.pages>1){const nav=[];if(detail.page>0)nav.push(btn('‹ PREVIOUS','ts:order:'+id+':'+(detail.page-1)));if(detail.page+1<detail.pages)nav.push(btn('NEXT ›','ts:order:'+id+':'+(detail.page+1)));kb.splice(1,0,nav);}
 const html='<h2>🛟 '+safe(h)+'</h2><p><i>ᴛɪᴄᴋᴇᴛ ʀᴇғᴇʀᴇɴᴄᴇ · '+safe(id)+'</i></p>'+table([row('ORDER',link),row('CUSTOMER',safe(ticket.customerName||'Customer')),row('STATUS','<b>'+safe(status(ticket.status||'Open'))+'</b>')])+(detail?detail.html:'')+quote(ticket.subject||'ISSUE DESCRIPTION',issue);
 const text='🛟 <b>'+safe(h)+'</b>\n<i>ᴛɪᴄᴋᴇᴛ ʀᴇғᴇʀᴇɴᴄᴇ · '+safe(id)+'</i>\n\n<b>ORDER</b>  <code>'+safe(order?.id||ticket.orderId||'Not specified')+'</code>\n<b>CUSTOMER</b>  '+safe(ticket.customerName||'Customer')+'\n<b>STATUS</b>  '+safe(status(ticket.status||'Open'))+'\n\n'+(detail?detail.text+'\n\n':'')+'<b>'+safe(ticket.subject||'ISSUE DESCRIPTION')+'</b>\n<blockquote>'+safe(issue)+'</blockquote>';
 return {html,text,kb};
}
async function sendView(tg,chatId,view,{messageId,protect=false}={}){
 const args={chat_id:Number(chatId),reply_markup:{inline_keyboard:view.kb}};
 if(messageId)args.message_id=Number(messageId);else if(protect)args.protect_content=true;
 const method=messageId?'editMessageText':'sendRichMessage';
 try{return await tg.callApi(method,{...args,rich_message:{html:view.html}});}
 catch(e){if(/message is not modified/i.test(e?.description||e?.message||''))return true;if(Number(e?.response?.error_code||e?.code)!==400)throw e;}
 if(messageId)return tg.callApi('editMessageText',{...args,text:view.text,parse_mode:'HTML'});
 return tg.sendMessage(Number(chatId),view.text,{parse_mode:'HTML',reply_markup:args.reply_markup,...(protect?{protect_content:true}:{})});
}
async function sendTicketNotice(tg,adminId,data,ticket,options={}){
 return sendView(tg,adminId,ticketView(data,ticket,options),{protect:true});
}
function orderDetail(order,page=0){
 const v=detailPage(order,page),item=(order.items||[])[v.page];
 const meta='<b>ORDER SUPPORT DETAILS</b>\nProduct: '+safe(order.product||item?.product||(order.type?'YouTube Premium':'Order'))+'\nStatus: '+safe(order.status||'Pending')+'\n'+(item?.stockId?'Stock ID: <code>'+safe(item.stockId)+'</code>\n':'')+(item?.customerExpiry?'Expiry: '+safe(item.customerExpiry)+'\n':'');
 return {...v,text:meta+'\n'+v.text};
}
function registerAdmin(bot,{data,isAdmin}){
 bot.action(/^ts:order:(EH-\d+)(?::(\d{1,4}|close))?$/,async ctx=>{
  if(ctx.chat?.type!=='private'||String(ctx.chat.id)!==String(ctx.from?.id)||!isAdmin(ctx))return ctx.answerCbQuery('Private admin access required.',{show_alert:true});
  const ticket=(data.tickets||[]).find(t=>String(t.id)===ctx.match[1]),order=ticketOrder(data,ticket);
  if(!order)return ctx.answerCbQuery('No verified order linked to this ticket.',{show_alert:true});
  const messageId=ctx.callbackQuery?.message?.message_id;
  if(!messageId)return ctx.answerCbQuery('Open this ticket in your private chat.',{show_alert:true});
  try{await sendView(ctx.telegram,ctx.chat.id,ticketView(data,ticket,{page:ctx.match[2]==='close'?null:Number(ctx.match[2])||0}),{messageId});return ctx.answerCbQuery();}
  catch(e){console.warn('SUPPORT_INLINE_EDIT_FAILED',ticket.id);return ctx.answerCbQuery('Unable to update this ticket. Please retry.',{show_alert:true});}
 });
}
module.exports={ownedOrder,ticketOrder,actions,sendTicketNotice,orderDetail,registerAdmin,preview,unavailable,ticketView,sendView,summary};
