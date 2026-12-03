'use strict';
const clean=(v,n=80)=>Array.from(String(v??'').replace(/[\r\n\t]+/g,' ').trim()).slice(0,n).join('');
const esc=v=>String(v??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const val=(v,n)=>esc(clean(v,n));
const money=v=>'৳'+(Number.isFinite(Number(v))?Number(v).toLocaleString('en-BD',{maximumFractionDigits:2}):'—');
const stamp=v=>{const d=new Date(v);if(!v||!Number.isFinite(d.getTime()))return '—';return new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:true}).format(d).replace(/\b(am|pm)\b/gi,x=>x.toUpperCase());};
const code=v=>'<code>'+val(v,100)+'</code>';
function resellerOrderNotice(order,reseller={},delivery=[]){
 const yt=Boolean(order.type==='family'||order.type==='individual')&&String(order.id||'').startsWith('YT-');
 const items=Array.isArray(order.items)?order.items:[];
 const done=items.filter(i=>i.status==='Completed').length;
 const failed=new Set(delivery.filter(i=>i.delivered===false).map(i=>String(i.itemId)));
 const pending=items.filter(i=>!['Completed','Rejected','Cancelled'].includes(i.status)).length;
 const stopped=items.length-done-pending;
 const name=val(reseller.name||order.customerName||order.resellerId||'Reseller',100);
 const username=clean(reseller.username,48).replace(/^@/,'');
 const uid=String(order.resellerId||reseller.id||'');
 const lines=['🔔 <b>NEW RESELLER '+(yt?'REQUEST':'ORDER')+'</b>','','👤 <b>'+name+'</b> · '+code(uid.startsWith('R-')?uid:'R-'+uid),code(order.id)+' · '+esc(stamp(order.createdAt)),''];
 if(yt){
  lines.push('<b>YouTube Premium · '+(order.type==='family'?'Family Invite':'Individual')+'</b>','×'+items.length+' · Unit price: '+money(order.unitPrice));
 }else{
  const groups=new Map();
  for(const i of items){const product=clean(i.product||order.product||'Product',48),pkg=clean(i.packageName||order.packageName||'Standard',32),price=Number(i.price),key=JSON.stringify([product,pkg,price]);const g=groups.get(key)||{product,pkg,price,n:0};g.n++;groups.set(key,g);}
  for(const g of groups.values())lines.push('<b>'+esc(g.product)+'</b> · '+esc(g.pkg)+' ×'+g.n+' · '+money(g.price)+' each');
  if(!groups.size)lines.push(val(order.product||'Product',48)+' ×'+(Number(order.quantity)||0));
 }
 lines.push('💳 <b>ORDER TOTAL · '+money(order.price)+'</b> · '+val(order.paymentStatus||'Due',24));
 const mode=yt?'Manual review':val(order.deliveryMode||'Auto',20);
 const complete=items.length&&done===items.length;
 const status=complete?'+ DELIVERY COMPLETED · '+done+'/'+items.length:(stopped===items.length&&items.length?'- '+val(order.status||'Not completed',30):'  '+val(order.status||'Pending',30)+' · '+done+'/'+items.length+' delivered');
 const extra=(pending?'\n  Pending: '+pending:'')+(failed.size?'\n  Failed attempts: '+failed.size:'')+(stopped?'\n  Closed: '+stopped:'');
 lines.push('<pre><code class="language-diff">'+status+'\n  '+mode+extra+'</code></pre>');
 return lines.join('\n');
}
async function sendResellerOrderNotice(telegram,adminId,order,reseller,delivery=[],keyboard){
 const text=resellerOrderNotice(order,reseller,delivery);
 return telegram.sendMessage(Number(adminId),text,{parse_mode:'HTML',...(keyboard?{reply_markup:{inline_keyboard:keyboard}}:{})});
}
module.exports={resellerOrderNotice,sendResellerOrderNotice};
