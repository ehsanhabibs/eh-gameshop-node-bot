'use strict';
const {formatDhakaDateTime}=require('../Public/dhaka-time');
const {isYoutubeRequestId}=require('./short-ids');
const clean=(v,n=80)=>Array.from(String(v??'').replace(/[\r\n\t]+/g,' ').trim()).slice(0,n).join('');
const esc=v=>String(v??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const val=(v,n)=>esc(clean(v,n));
const money=v=>'৳'+(Number.isFinite(Number(v))?Number(v).toLocaleString('en-BD',{maximumFractionDigits:2}):'—');
const stamp=v=>formatDhakaDateTime(v);
const code=v=>'<code>'+val(v,100)+'</code>';
function resellerOrderNotice(order,reseller={},delivery=[]){
 const yt=Boolean(order.type==='family'||order.type==='individual')&&isYoutubeRequestId(order.id);
 const items=Array.isArray(order.items)?order.items:[];
 const done=items.filter(i=>i.status==='Completed').length;
 const failed=new Set(delivery.filter(i=>i.delivered===false).map(i=>String(i.itemId)));
 const pending=items.filter(i=>!['Completed','Rejected','Cancelled'].includes(i.status)).length;
 const stopped=items.length-done-pending;
 const name=val(reseller.name||order.customerName||order.resellerId||'Reseller',100);
 const username=clean(reseller.username,48).replace(/^@/,'');
 const uid=String(order.resellerId||reseller.id||'');
 const product=yt?'YouTube Premium':val(order.product||items[0]?.product||'Order',36);
 const lines=['🛒 <b>'+product+'</b> — <b>'+name+'</b>'+(order.sandbox?' · TEST':''),code(order.id)+' · '+esc(stamp(order.createdAt)),''];
 const details=[];
 if(yt){
  details.push((order.type==='family'?'Family Invite':'Individual')+' ×'+items.length+' · '+money(order.unitPrice)+' each');
 }else{
  const groups=new Map();
  for(const i of items){const product=clean(i.product||order.product||'Product',48),pkg=clean(i.packageName||order.packageName||'Standard',32),price=Number(i.price),key=JSON.stringify([product,pkg,price]);const g=groups.get(key)||{product,pkg,price,n:0};g.n++;groups.set(key,g);}
  for(const g of groups.values())details.push((groups.size>1?esc(g.product)+' · ':'')+esc(g.pkg)+' ×'+g.n+' · '+money(g.price)+' each');
  if(!groups.size)details.push('Quantity: '+(Number(order.quantity)||0));
 }
 details.push('Total: '+money(order.price)+' · '+val(order.paymentStatus||'Due',24));
 const mode=yt?(order.deliveryMode==='Auto'?'AUTO':done===items.length&&done?'Manual':'Manual review'):val(order.deliveryMode||'Auto',16);
 const complete=items.length&&done===items.length;
 // Keep mode, progress, and exceptional counts on distinct short lines.
 const status=complete?'+ DELIVERY COMPLETED · '+done+'/'+items.length:stopped===items.length&&items.length?'- '+val(order.status||'Not completed',26):'  '+done+'/'+items.length+' delivered';
 const extra=(pending&&done?'\n  Pending: '+pending:'')+(failed.size?'\n  Failed attempts: '+failed.size:'')+(stopped?'\n  Closed: '+stopped:'');
 lines.push('<pre><code class="language-diff">'+details.join('\n')+'\n\n'+(complete||yt&&mode==='AUTO'?'+ ':'  ')+'Mode: '+mode+'\n'+status+extra+'</code></pre>');
 // YouTube is email-based delivery: show each recipient in its own inline
 // code span outside the diff block, so the address is individually copyable.
 // Do not include stock/account credentials for ordinary product orders.
 if(yt){
  const emails=items.map(i=>String(i.email??'').trim()).filter(Boolean);
  if(emails.length){
   lines.push('', '<b>'+(emails.length===1?'CUSTOMER EMAIL':'CUSTOMER EMAILS · '+emails.length)+'</b>');
   for(const email of emails)lines.push('<code>'+esc(email)+'</code>');
  }
 }
 return lines.join('\n');
}

const attr=v=>esc(v).replace(/"/g,'&quot;');
const safeId=v=>/^[A-Za-z0-9_-]{1,45}$/.test(String(v||''))?String(v):'';
function noticeKeyboard(order,keyboard,legacy=false){
 const items=order.items||[],complete=items.length>0&&items.every(i=>i.status==='Completed');
 const terminal=items.length>0&&items.every(i=>['Completed','Cancelled','Rejected','Canceled','Refunded'].includes(i.status));
 const rows=(keyboard||[]).map(row=>row.map(b=>{
  if(!/^(?:ytadm:notice:|dd:open:)/.test(b.callback_data||''))return b;
  if(complete)return {text:'✓ DELIVERED',style:'success',disabled:{}};
  if(terminal)return {text:'— CLOSED',disabled:{}};
  return b;
 }));
 if(legacy){
  const oid=safeId(order.id),rid=safeId(order.resellerId);
  const actions=[];
  if(oid)actions.push({text:'Details',callback_data:'rn:detail:'+oid});
  if(rid)actions.push({text:"Today's Sales",callback_data:'rn:sales:'+rid});
  if(actions.length)rows.unshift(actions);
 }
 return rows.filter(row=>row.length);
}
function renderNotice(order,reseller={},delivery=[],keyboard,rich=true){
 const text=resellerOrderNotice(order,reseller,delivery);
 const kb=noticeKeyboard(order,keyboard,!rich);
 const options={reply_markup:{inline_keyboard:kb}};
 if(!rich)return {rich:false,text,options:{parse_mode:'HTML',...options}};
 const lines=text.split('\n'),name=val(reseller.name||order.customerName||order.resellerId||'Reseller',100),rid=safeId(order.resellerId),oid=safeId(order.id);
 const link=(data,label)=>'<tg-button type="callback_data" style="link" data="'+attr(data)+'">'+label+'</tg-button>';
 const heading=rid?lines[0].replace(' — <b>'+name+'</b>',' — '+link('rn:sales:'+rid,name)):lines[0];
 const html='<p>'+heading+'</p><p>'+code(order.id)+(oid?' · '+link('rn:detail:'+oid,'Details'):'')+'</p><footer>'+esc(stamp(order.createdAt))+'</footer>'+lines.slice(3).join('\n').replace(/\n<b>(CUSTOMER EMAILS?[^<]*)<\/b>\n([\s\S]*)$/,'<p><b>$1</b></p><p>$2</p>').replace(/<\/code>\n<code>/g,'</code><br/><code>');
 return {rich:true,rich_message:{html},options};
}
function rejectedRich(error){
 return Number(error?.response?.error_code||error?.code)===400&&/rich|parse|unsupported|button|disabled|entity|block/i.test(String(error?.response?.description||error?.description||error?.message||''));
}
async function sendResellerOrderNotice(telegram,adminId,order,reseller,delivery=[],keyboard){
 if(typeof telegram.callApi==='function'){
  const rendered=renderNotice(order,reseller,delivery,keyboard,true);
  try{
   const sent=await telegram.callApi('sendRichMessage',{chat_id:Number(adminId),rich_message:rendered.rich_message,...rendered.options});
   return {...sent,noticeFormat:'rich'};
  }catch(e){if(!rejectedRich(e))throw e;}
  const fallback=renderNotice(order,reseller,delivery,keyboard,false);
  const sent=await telegram.sendMessage(Number(adminId),fallback.text,fallback.options);
  return {...sent,noticeFormat:'regular'};
 }
 // Compatibility for lightweight transports and the legacy notification path.
 return telegram.sendMessage(Number(adminId),resellerOrderNotice(order,reseller,delivery),{parse_mode:'HTML',...(keyboard?{reply_markup:{inline_keyboard:noticeKeyboard(order,keyboard)}}:{})});
}
function requestKeyboard(order){return [[{text:'OPEN REQUEST',callback_data:'ytadm:notice:'+order.id,style:'primary'}]];}
async function refreshNotice(telegram,order,reseller,delivery=[],{kind='reseller_admin_order',keyboardFor=ref=>ref.noticeKeyboard,save=async()=>{}}={}){
 let edited=0,failed=0;
 for(const ref of (order.telegramMessages||[]).filter(x=>x.kind===kind)){
  const keyboard=keyboardFor(ref);
  const rendered=renderNotice(order,reseller,delivery,keyboard,ref.noticeFormat==='rich');
  try{
   if(typeof telegram.callApi==='function')await telegram.callApi('editMessageText',{chat_id:Number(ref.chatId),message_id:Number(ref.messageId),...(rendered.rich?{rich_message:rendered.rich_message}:{text:rendered.text}),...rendered.options});
   else await telegram.editMessageText(Number(ref.chatId),Number(ref.messageId),undefined,rendered.rich?resellerOrderNotice(order,reseller,delivery):rendered.text,rendered.options);
   edited++;
  }catch(e){if(/message is not modified/i.test(String(e?.description||e?.message)))edited++;else failed++;}
 }
 if(failed)console.warn('RESELLER_ORDER_NOTICE_SYNC_FAILED',String(order.id),failed);
 return {edited,failed};
}
module.exports={resellerOrderNotice,sendResellerOrderNotice,renderNotice,noticeKeyboard,requestKeyboard,refreshNotice};
