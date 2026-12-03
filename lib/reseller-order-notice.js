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
 const lines=['🔔 <b>NEW RESELLER '+(yt?'REQUEST':'ORDER')+'</b>','<i>EH Gameshop · Admin notification</i>','','👤 <b>'+name+'</b>','Reseller ID: '+code(uid.startsWith('R-')?uid:'R-'+uid)];
 if(username)lines.push('Username: @'+esc(username));
 lines.push('',(yt?'Request ID: ':'Order ID: ')+code(order.id),'🕒 '+esc(stamp(order.createdAt))+' · Dhaka','','📦 <b>ORDER DETAILS</b>');
 if(yt){
  lines.push('<b>YouTube Premium</b> · '+(order.type==='family'?'Family Invite':'Individual'), 'Quantity: <b>'+items.length+'</b> · Unit price: '+money(order.unitPrice));
  if(items.length){lines.push('','<b>Email items</b>');for(const [n,item] of items.entries())lines.push(String(n+1).padStart(2,'0')+'. '+(String(item.email||'').length<=254?'<code>'+esc(item.email)+'</code>':'Email: open request for full address')+' · '+val(item.status||'Pending Review',25));}
 }else{
  const groups=new Map();
  for(const i of items){const status=clean(i.status||'Pending',30),product=clean(i.product||order.product||'Product',48),pkg=clean(i.packageName||order.packageName||'Standard',32),price=Number(i.price),days=Number(i.durationDays||0),key=JSON.stringify([product,pkg,price,days,status]);const g=groups.get(key)||{product,pkg,price,days,status,n:0};g.n++;groups.set(key,g);}
  for(const [n,g] of [...groups.values()].entries()){lines.push('<b>'+String(n+1).padStart(2,'0')+'. '+esc(g.product)+'</b>','   '+esc(g.pkg)+(g.days>0?' · '+g.days+' days':'')+' · ×'+g.n,'   '+money(g.price)+' each · '+esc(g.status));}
  if(!groups.size)lines.push(val(order.product||'Product',48),'Quantity: '+(Number(order.quantity)||0));
 }
 lines.push('','💳 <b>ORDER TOTAL · '+money(order.price)+'</b>','Payment: <b>'+val(order.paymentStatus||'Due',30)+'</b>','','🚚 <b>DELIVERY STATUS</b>','Mode: '+(yt?'Request processing':val(order.deliveryMode||'Auto',20)),'Status: <b>'+val(order.status||'Pending',30)+'</b>');
 if(items.length&&done===items.length)lines.push('<pre><code class="language-diff">+ DELIVERY COMPLETED · '+done+'/'+items.length+'</code></pre>');
 else{lines.push('Delivered: <b>'+done+'/'+items.length+'</b>');if(pending)lines.push('⏳ Pending: <b>'+pending+'</b>');if(stopped)lines.push('Not completed (closed): '+stopped);if(failed.size)lines.push('⚠️ Failed attempts: '+failed.size);}
 if(!yt&&order.deliveryDueAt&&pending)lines.push('Target: '+esc(stamp(order.deliveryDueAt))+' · Dhaka');
 if(yt)lines.push('Open Request to manage individual email items.');
 return lines.join('\n');
}
async function sendResellerOrderNotice(telegram,adminId,order,reseller,delivery=[],keyboard){
 const text=resellerOrderNotice(order,reseller,delivery);
 return telegram.sendMessage(Number(adminId),text,{parse_mode:'HTML',...(keyboard?{reply_markup:{inline_keyboard:keyboard}}:{})});
}
module.exports={resellerOrderNotice,sendResellerOrderNotice};
