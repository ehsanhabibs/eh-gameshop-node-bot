'use strict';
// An admin-only diagnostic. It never assigns stock, changes payment or sends
// account credentials. Existing fulfillment and receipt workers retain ownership.
const notice=require('./customer-payment-notice');
const paid=require('./customer-paid-delivery');
const restock=require('./restock-fulfillment');
const topup=require('./topup-catalog');
const direct=require('./direct-delivery');
const closed=new Set(['Cancelled','Canceled','Rejected','Refunded','Expired']);
const done=new Set(['Completed','Rejected','Cancelled','Canceled','Refunded','Expired','Replaced']);
const rank={review:0,stock:1,manual:2,queue:3};
const pageSize=8;
const validId=v=>/^[A-Za-z0-9_-]{1,42}$/.test(String(v||''));
const safe=(v,max=45)=>String(v||'').replace(/[\r\n\x00-\x1f]/g,' ').slice(0,max);
function classify(data,o,now,today){
 if(!o||o.isTest||o.testMode||o.sandbox||o.resellerId||o.paymentStatus!=='Verified'||closed.has(o.status))return null;
 const items=Array.isArray(o.items)?o.items:[];
 if(items.some(i=>i?.isTest||i?.sandbox||i?.testMode))return null;
 if(items.some(i=>!i))return ['review','Malformed order items'];
 if(items.some(i=>i?.deliveryAttempt||i?.deliveryError))return ['review','Delivery evidence requires review'];
 // Observe existing receipt state only. Never write a marker or call the sender.
 if(notice.required(o)){
  if(o.paymentNoticeSentAt)return ['queue','Receipt sent; confirmation save pending'];
  return ['review','Payment receipt pending; verify before resending'];
 }
 if(o.status==='Completed'||items.length&&items.every(i=>i&&done.has(i.status)))return null;
 if(!items.length)return ['review','Order items missing'];
 if(topup.awaitingUid(o))return ['manual','Waiting for player UID'];
 if(o.orderType==='Free Fire Top-up')return ['manual','Waiting for authorized top-up'];
 if(!paid.paid(data,o))return ['review','Payment or order evidence needs checking'];
 const open=items.filter(i=>!done.has(i.status));
 if(open.some(i=>i.stockId||i.stockProfileId||i.deliveredAt||i.customerNotifiedAt||(i.telegramMessages||[]).some(r=>r.kind==='delivery')))return ['review','Existing assignment or send evidence'];
 if(o.fulfillmentType==='invite'){
  const jobs=(data.youtubeFamilyInvites||[]).filter(j=>j.orderId===o.id);
  if(jobs.some(j=>['review','cancel_review','sent','failed'].includes(j.state)))return ['review','Invitation result needs reconciliation'];
  if(jobs.some(j=>['queued','claimed','running'].includes(j.state)))return ['queue','Invitation worker queue'];
  if(paid.familyEligible(data,o)||o.customerFamilyAuto)return ['queue','Waiting for invitation worker / verified capacity'];
  return ['manual','Invitation needs admin review'];
 }
 if(o.fulfillmentType==='activation'||o.fulfillmentType==='uid'||o.deliveryMode==='Manual'||open.some(i=>['activation','uid','invite'].includes(i.fulfillmentType)))return ['manual','Manual service or activation'];
 if(open.some(i=>i.status==='Awaiting Stock'&&paid.vpnItem(data,o,i)))return ['queue','VPN queue; check matching stock'];
 if(open.some(i=>restock.choice(data,o,i,today)))return ['queue','Matching stock exists; auto queue'];
 if(open.some(i=>restock.eligible(data,o,i)))return ['stock','No eligible matching stock'];
 if(open.some(i=>direct.kind(i.product||o.product,data)))return ['manual','Manual / direct fulfillment'];
 return ['review','Delivery state needs checking'];
}
function collect(data,{now=Date.now(),today,minAge=10*60000,maxAge=Infinity}={}){
 const rows=[],idCounts=new Map();
 for(const o of data.orders||[])if(o?.id)idCounts.set(String(o.id),(idCounts.get(String(o.id))||0)+1);
 if(!today)today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dhaka',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 for(const o of data.orders||[]){
  if(!o)continue;
  const verified=Date.parse(o.paymentVerifiedAt),age=Number.isFinite(verified)?Math.max(0,now-verified):null;
  if(age!==null&&(age<minAge||age>maxAge))continue;
  const reason=classify(data,o,now,today);if(!reason)continue;
  rows.push({id:safe(o.id),openId:validId(o.id)&&idCounts.get(String(o.id))===1?String(o.id):null,product:safe(o.product||o.packageName),kind:reason[0],reason:reason[1],ageMinutes:age===null?null:Math.floor(age/60000)});
 }
 return rows.sort((a,b)=>rank[a.kind]-rank[b.kind]||(b.ageMinutes??Infinity)-(a.ageMinutes??Infinity)||a.id.localeCompare(b.id));
}
function pageInfo(rows,page=0){
 const pages=Math.max(1,Math.ceil(rows.length/pageSize));
 page=Math.min(pages-1,Math.max(0,Number.isSafeInteger(page)?page:0));
 return {page,pages,rows:rows.slice(page*pageSize,(page+1)*pageSize)};
}
function counts(rows){
 const n={review:0,stock:0,manual:0,queue:0};
 for(const r of rows)n[r.kind]++;
 return 'Review: '+n.review+' | Stock: '+n.stock+' | Manual: '+n.manual+' | Queue: '+n.queue;
}
function line(r){return r.id+' · '+r.product+'\n'+r.reason+(r.ageMinutes===null?' (age unknown)':' ('+r.ageMinutes+'m)');}
function render(rows,page=0){
 const p=pageInfo(rows,page),list=p.rows.map(line);
 return ['🛠 ORDER RECOVERY','Verified customer orders waiting 10+ min or unknown age',
 counts(rows),'Page '+(p.page+1)+' / '+p.pages+' · '+rows.length+' order(s)',
 '',...(list.length?list:['No blocked orders found.']),'',
 'Read-only. Do not collect another payment or repeat uncertain delivery.'].join('\n');
}
const escape=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const callback=(text,data)=>({text,callback_data:data});
const richButton=b=>b.web_app?'<tg-button type="web_app" style="primary" url="'+escape(b.web_app.url)+'">'+escape(b.text)+'</tg-button>':'<tg-button type="callback_data" data="'+escape(b.callback_data)+'">'+escape(b.text)+'</tg-button>';
const richRow=buttons=>'<tg-button-row>'+buttons.map(richButton).join('')+'</tg-button-row>';
const openButton=(r,page)=>callback('OPEN · '+r.id,'recovery:open:'+r.openId+':'+page);
function navigation(p){
 const row=[];
 if(p.page>0)row.push(callback('‹ PREVIOUS','recovery:page:'+(p.page-1)));
 if(p.page+1<p.pages)row.push(callback('NEXT ›','recovery:page:'+(p.page+1)));
 const refresh=callback('REFRESH',p.page===0?'recovery:refresh':'recovery:page:'+p.page);
 return [...(row.length?[row]:[]),[refresh]];
}
function reportView(rows,page=0){
 const p=pageInfo(rows,page),buttons=p.rows.filter(r=>r.openId).map(r=>[openButton(r,p.page)]),nav=navigation(p);
 const html='<h2>🛠 ORDER RECOVERY</h2><p>Verified customer orders waiting 10+ min or unknown age</p><p>'+escape(counts(rows))+'</p><p>Page '+(p.page+1)+' / '+p.pages+' · '+rows.length+' order(s)</p>'+
 (p.rows.length?p.rows.map(r=>'<p><b>'+escape(r.id+' · '+r.product)+'</b></p><p>'+escape(line(r).split('\n')[1])+'</p>'+(r.openId?richRow([openButton(r,p.page)]):'')).join(''):'<p>No blocked orders found.</p>')+
 '<p>Read-only. Do not collect another payment or repeat uncertain delivery.</p>'+nav.map(richRow).join('');
 return {html,text:render(rows,p.page),keyboard:[...buttons,...nav]};
}
function rich(rows,page=0){return reportView(rows,page).html;}
function detailView(data,rows,id,page,orderUrl){
 const back=callback('‹ BACK','recovery:page:'+page);
 const r=rows.find(x=>x.openId===id),matches=(data.orders||[]).filter(o=>String(o?.id)===id);
 if(!r||matches.length!==1){
  const text='ORDER NO LONGER IN RECOVERY\nRefresh the report for the current status.';
  return {text,html:'<h2>ORDER NO LONGER IN RECOVERY</h2><p>Refresh the report for the current status.</p>'+richRow([back]),keyboard:[[back]]};
 }
 const o=matches[0],items=Array.isArray(o.items)?o.items:[],labels=[
 ['ORDER',r.id],['PRODUCT',r.product||'Order'],['PAYMENT','Verified'],
 ['AMOUNT',o.price!=null&&Number.isFinite(Number(o.price))?'৳'+Number(o.price).toFixed(2):'Unknown'],
 ['STATUS',safe(o.status,60)||'Unknown'],['RECEIPT',o.paymentNoticePending===true?'Pending':o.paymentNoticeSentAt?'Sent / recorded':'No pending receipt recorded'],
 ['CATEGORY',r.kind.toUpperCase()],['REASON',r.reason],['AGE',r.ageMinutes===null?'Unknown':r.ageMinutes+' min']
 ];
 const itemLines=items.slice(0,8).map((i,n)=>'Item '+(n+1)+' · '+safe(i?.product||o.product,50)+' · '+(safe(i?.status,40)||'Unknown'));
 if(items.length>8)itemLines.push('+'+(items.length-8)+' more item(s)');
 const notes={review:'Check the original payment, receipt or delivery evidence before repeating anything.',stock:'Review eligible inventory in the existing admin panel.',queue:'Check the latest worker or order status; avoid duplicate actions.',manual:'Review the outstanding input or manual step in the existing admin panel.'};
 const next=notes[r.kind],keyboard=[];
 try{
  const url=new URL(orderUrl(o));
  if(url.protocol==='https:'&&!url.username&&!url.password&&url.pathname==='/order-search.html'&&url.searchParams.get('order')===id)keyboard.push([{text:'OPEN ORDER MANAGEMENT',web_app:{url:url.href}}]);
 }catch{}
 keyboard.push([back,callback('REFRESH','recovery:open:'+id+':'+page)]);
 const text=['🛠 RECOVERY ORDER',...labels.map(([k,v])=>k+': '+v),'',...itemLines,'',next,'No payment or delivery changed.'].join('\n');
 const html='<h2>🛠 RECOVERY ORDER</h2><table compact>'+labels.map(([k,v])=>'<tr><th>'+escape(k)+'</th><td>'+escape(v)+'</td></tr>').join('')+'</table>'+itemLines.map(v=>'<p>'+escape(v)+'</p>').join('')+'<p>'+escape(next)+'</p><p>No payment or delivery changed.</p>'+keyboard.map(richRow).join('');
 return {text,html,keyboard};
}
// Fallback only when Telegram explicitly rejected the rich request.
function formatRejected(error){
 const r=error?.response;
 if(!r||r.ok!==false)return false;
 const d=String(r.description||'').toLowerCase();
 return Number(r.error_code)===404&&/not found|unknown method/.test(d)||
 Number(r.error_code)===400&&/rich.message|rich_message|can't parse|cannot parse|unsupported.*(html|format|method)|invalid.*(html|format)|message text is empty/.test(d);
}
function register({bot,isAdmin,getData,orderUrl=()=>''}){
 const allowed=ctx=>ctx.chat?.type==='private'&&String(ctx.chat.id)===String(ctx.from?.id)&&isAdmin(ctx);
 async function show(ctx,{edit=false,page=0,id=null}={}){
  if(!allowed(ctx))return;
  const data=getData(),chat_id=ctx.chat.id,message_id=ctx.callbackQuery?.message?.message_id;
  if(edit&&!Number.isInteger(message_id))return;
  let view;
  if(!data||!Array.isArray(data.orders)){
   const retry=callback('REFRESH','recovery:refresh');
   view={text:'Order data is not ready. Try again shortly.',html:'<p>Order data is not ready. Try again shortly.</p>'+richRow([retry]),keyboard:[[retry]]};
  }else{
   const rows=collect(data);
   view=id?detailView(data,rows,id,page,orderUrl):reportView(rows,page);
  }
  const markup={inline_keyboard:view.keyboard},message=ctx.callbackQuery?.message;
  async function basicEdit(){
   try{return await ctx.telegram.callApi('editMessageText',{chat_id,message_id,text:view.text,reply_markup:markup});}
   catch(error){if(/message is not modified/i.test(String(error?.response?.description||'')))return;throw error;}
  }
  if(edit&&typeof message?.text==='string'&&!message.rich_message)return basicEdit();
  const method=edit?'editMessageText':'sendRichMessage',ids=edit?{chat_id,message_id}:{chat_id};
  try{return await ctx.telegram.callApi(method,{...ids,rich_message:{html:view.html},...(edit?{}:{protect_content:true})});}
  catch(error){
   if(edit&&/message is not modified/i.test(String(error?.response?.description||'')))return;
   if(!formatRejected(error))throw error;
   if(edit)return basicEdit();
   return ctx.reply(view.text,{reply_markup:markup,protect_content:true});
  }
 }
 async function navigate(ctx,options){
  if(!allowed(ctx))return;
  await ctx.answerCbQuery();
  return show(ctx,{edit:true,...options});
 }
 bot.command('recovery',ctx=>show(ctx));
 bot.action('recovery:refresh',ctx=>navigate(ctx,{page:0}));
 bot.action(/^recovery:page:(\d{1,6})$/,ctx=>navigate(ctx,{page:Number(ctx.match[1])}));
 bot.action(/^recovery:open:([A-Za-z0-9_-]{1,42}):(\d{1,6})$/,ctx=>navigate(ctx,{id:ctx.match[1],page:Number(ctx.match[2])}));
}
module.exports={classify,collect,render,rich,register,reportView,detailView};
