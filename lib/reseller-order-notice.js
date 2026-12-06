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
 const lines=['🔔 <b>'+product+'</b> — <b>'+name+'</b>'+(order.sandbox?' · TEST':''),code(order.id)+' · '+esc(stamp(order.createdAt)),''];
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
 const mode=yt?(order.deliveryMode==='Auto'?'AUTO':'Manual review'):val(order.deliveryMode||'Auto',16);
 const complete=items.length&&done===items.length;
 // Keep mode, progress, and exceptional counts on distinct short lines.
 const status=complete?'+ DELIVERY COMPLETED · '+done+'/'+items.length:stopped===items.length&&items.length?'- '+val(order.status||'Not completed',26):'  '+done+'/'+items.length+' delivered';
 const extra=(pending&&done?'\n  Pending: '+pending:'')+(failed.size?'\n  Failed attempts: '+failed.size:'')+(stopped?'\n  Closed: '+stopped:'');
 lines.push('<pre><code class="language-diff">'+details.join('\n')+'\n\n'+(yt&&mode==='AUTO'?'+ ':'  ')+'Mode: '+mode+'\n'+status+extra+'</code></pre>');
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
async function sendResellerOrderNotice(telegram,adminId,order,reseller,delivery=[],keyboard){
 const text=resellerOrderNotice(order,reseller,delivery);
 return telegram.sendMessage(Number(adminId),text,{parse_mode:'HTML',...(keyboard?{reply_markup:{inline_keyboard:keyboard}}:{})});
}
module.exports={resellerOrderNotice,sendResellerOrderNotice};
