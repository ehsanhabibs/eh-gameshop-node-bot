'use strict';
const reports=require('./reports');
const finance=require('./reseller-finance');
const ledger=require('./admin-ledger-view');
const paymentReceipt=require('./reseller-payment-receipt');
const {createHash}=require('node:crypto');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const small=v=>'<sup>'+esc(v)+'</sup>';
const money=v=>'৳'+(Math.round(Number(v||0)*100)/100).toLocaleString('en-BD',{maximumFractionDigits:2});
const cut=(v,n=64)=>Array.from(String(v??'')).slice(0,n).join('');
const plainTypes={ORDER_CANCELLATION:'Order cancelled',SALE_REFUND:'Refund',PRICE_ADJUSTMENT:'Price adjustment',DUE_ADJUSTMENT:'Balance adjustment',LATE_CHARGE:'Late fee',LATE_FEE:'Late fee'};
const paymentTypes=new Set(['FULL_SETTLEMENT','PARTIAL_SETTLEMENT','ADVANCE_PAYMENT','CUSTOMER_PAYMENT_TRANSFER']);
const dates=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',day:'2-digit',month:'short',year:'numeric'});
const times=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Dhaka',hour:'2-digit',minute:'2-digit',hour12:true});
const timeLink=(at,full=false)=>Number.isFinite(Date.parse(at))?'<sup><tg-time unix="'+Math.floor(Date.parse(at)/1000)+'" format="'+(full?'dt':'t')+'">'+esc((full?dates.format(new Date(at))+' · ':'')+times.format(new Date(at)))+'</tg-time></sup>':small('Date unavailable');
const serif=v=>String(v).replace(/[0-9]/g,c=>String.fromCodePoint(0x1D7CE+Number(c)));
const btn=(label,data,style='link')=>'<tg-button type="callback_data" style="'+style+'" data="'+esc(data)+'">'+esc(label)+'</tg-button>';
const cell=(v,align='left',tag='td')=>'<'+tag+' align="'+align+'" valign="middle">'+v+'</'+tag+'>';
const table=rows=>'<table compact>'+rows.join('')+'</table>';
const row=(...cells)=>'<tr>'+cells.join('')+'</tr>';
const title=v=>'<b>'+esc(v)+'</b>';
function account(data,id,now=new Date()){
 const rid=String(id),a=ledger.resellerLedger(data,rid,{effective:true}),summary=finance.financialSummary(data,rid,now);
 const orderMap=new Map([...data.orders||[],...data.youtubeRequests||[]].filter(o=>!o.isTest&&!o.sandbox&&String(o.resellerId||o.sellerId||'')===rid).map(o=>[String(o.id),o]));
 const rawRows=a.rows.map((r,index)=>{
  const key=createHash('sha256').update(JSON.stringify([rid,r.id,r.orderId,r.type,r.at,r.debit,r.credit,index])).digest('hex').slice(0,16);
  const order=orderMap.get(r.orderId),delta=r.debit-r.credit,payment=paymentTypes.has(r.type),purchase=r.type==='SALE_DUE';
  const items=order?.items||[],first=items[0]||{};
  const names=[...new Set(items.map(i=>i.product||order?.product).filter(Boolean))];
  const product=names.length>1?names[0]+' + '+(names.length-1)+' more':names[0]||order?.product||order?.productName||'Purchase';
  const name=purchase?product:payment?'Payment received':plainTypes[r.type]||'Balance adjustment';
  const original=(data.ledger||[]).find(x=>!x.isTest&&String(x.resellerId)===rid&&String(x.id||'')===r.id&&String(x.orderId||'')===r.orderId&&x.type===r.type&&x.createdAt===r.at);
  const reference=payment?'PAY-'+key.slice(0,8).toUpperCase():r.orderId||'REF-'+key.slice(0,8).toUpperCase();
  const requests=(data.dueClearanceRequests||[]).filter(x=>String(x.resellerId)===rid&&x.status==='Confirmed'&&Number(x.amount)===r.credit&&((original?.requestId&&x.id===original.requestId)||(x.ledgerId&&x.ledgerId===r.id&&original?.transactionId&&String(x.transactionId).toUpperCase()===String(original.transactionId).toUpperCase())));
  const receiptRequest=payment&&requests.length===1?requests[0]:null;
  return {...r,key,reference,receiptRequest,order,delta,payment,purchase,name,original,day:reports.dateKey(r.at)||'unknown',desc:purchase?[first.packageName||order?.packageName||'',items.length>1?items.length+' items':''].filter(Boolean).join(' · '):payment?[original?.paymentMethod||original?.method||'', r.balance<0?'Advance balance':'Due payment'].filter(Boolean).join(' · '):'Balance adjustment'};
 });
 const groups=new Map(),rows=[];
 const orderTypes=new Set(['SALE_DUE','ORDER_CANCELLATION','SALE_REFUND','PRICE_ADJUSTMENT']);
 for(const r of rawRows){
  if(!r.orderId||!orderTypes.has(r.type)){rows.push(r);continue;}
  if(!groups.has(r.orderId))groups.set(r.orderId,[]);
  groups.get(r.orderId).push(r);
 }
 for(const [id,entries] of groups){
  const purchase=entries.find(r=>r.purchase);
  if(!purchase){rows.push(...entries);continue;}
  const o=purchase.order,items=o?.items||[],closed=require('./order-cancellation-reconcile').closed;
  const cancelled=closed(o?.status)||(items.length>0&&items.every(i=>closed(i.status)));
  const delta=Math.round(entries.reduce((n,r)=>n+r.delta,0)*100)/100;
  const status=cancelled?'Cancelled':o?.status||'Status unavailable';
  rows.push({...purchase,delta,debit:Math.max(0,delta),credit:Math.max(0,-delta),desc:status+(cancelled&&delta!==0?' · Due review required':''),grouped:true,cancelled,entries});
 }
 const originalPosition=new Map(rawRows.map((r,index)=>[r.key,index]));
 rows.sort((a,b)=>originalPosition.get(a.key)-originalPosition.get(b.key));
 let running=0;for(const r of rows){running=Math.round((running+r.delta)*100)/100;r.balance=running;}
 return {...a,summary,rows,name:data.resellers?.[rid]?.name||data.customers?.[rid]?.name||rid};
}
function view(data,id,filter='a',page=0,query='',now=new Date()){
 const a=account(data,id,now),q=String(query||'').trim().toLowerCase();
 const matching=a.rows.filter(r=>(filter==='p'?r.purchase:filter==='m'?r.payment:true)&&(!q||[r.id,r.reference,r.orderId,r.name,r.desc,r.original?.transactionId].some(x=>String(x||'').toLowerCase().includes(q)))).slice().reverse();
 const pages=Math.max(1,Math.ceil(matching.length/6)),index=Math.min(pages-1,Math.max(0,Number.isSafeInteger(page)?page:0));
 return {...a,filter,page:index,pages,count:matching.length,visible:matching.slice(index*6,index*6+6),query:q};
}
function render(v,username='',{admin=false}={}){
 const rid=v.rid,f=v.filter,p=v.page,nav=(ff,pp)=>'st:v:'+rid+':'+ff+':'+pp,action=a=>'st:'+a+':'+rid+':'+f+':'+p,detail=r=>'st:d:'+rid+':'+f+':'+p+':'+r.key;
 const day=v.summary.today,groups=[];
 for(const r of v.visible){if(groups.at(-1)?.day!==r.day)groups.push({day:r.day,rows:[]});groups.at(-1).rows.push(r);}
 const count=d=>new Set(v.rows.filter(r=>r.purchase&&r.day===d).map(r=>r.orderId||r.key)).size;
 const summary=table([row(cell(small(v.due<0?'Advance Balance':'Current Due')+'<br>'+title(money(Math.abs(v.due)))),cell(small("Today’s Purchase")+'<br>'+title(money(v.summary.daily.sales)),'right')),row(cell(small('Monthly Purchase')+'<br>'+money(v.summary.monthly.sales)),cell(small('Monthly Payments')+'<br>'+money(v.summary.monthly.received),'right'))]);
 const tabs=[['a','ᴀʟʟ'],['p','ᴘᴜʀᴄʜᴀꜱᴇꜱ'],['m','ᴘᴀʏᴍᴇɴᴛꜱ']].map(([x,l])=>x===f?'<u><b>'+l+'</b></u>':btn(l,nav(x,0))).join('　');
 const ref=r=>{const label=cut(r.reference,28),payload='stl_'+rid+'_'+f+'_'+p+'_'+r.key;return /^[A-Za-z0-9_]{5,32}$/.test(username)&&payload.length<=64?'<sup><a href="https://t.me/'+username+'?start='+payload+'">'+esc(label)+'</a></sup>':small(label);};
 const tx=r=>row(cell(ref(r)+' '+timeLink(r.at)+'<br>'+title(cut(r.name))+(r.desc?'<br>'+small(cut(r.desc,80)):'')),cell(btn(serif((r.delta<0?'−':r.delta>0?'+':'')+Math.abs(r.purchase&&!r.cancelled&&r.delta===0?Number(r.order?.price||0):r.delta).toLocaleString('en-US',{maximumFractionDigits:2})),detail(r),r.delta<0?'success':r.delta>0?'danger':'primary')+('<br><b><sub>'+esc(r.balance<0?'Adv. '+money(-r.balance):money(r.balance))+'</sub></b>'),'center'));
 const header=g=>{const n=count(g.day),d=g.day==='unknown'?'DATE UNAVAILABLE':(g.day===day?'TODAY · ':'')+dates.format(new Date(g.day+'T12:00:00+06:00'));const styled=d.replace(/Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec/g,m=>({Jan:'Jᴀɴ',Feb:'Fᴇʙ',Mar:'Mᴀʀ',Apr:'Aᴘʀ',May:'Mᴀʏ',Jun:'Jᴜɴ',Jul:'Jᴜʟ',Aug:'Aᴜɢ',Sep:'Sᴇᴘ',Oct:'Oᴄᴛ',Nov:'Nᴏᴠ',Dec:'Dᴇᴄ'}[m]));return row(cell('<sup><b>'+esc(styled)+'</b></sup>','left','th'),cell(n||g.day===day?small(n+' '+(n===1?'ᴏʀᴅᴇʀ':'ᴏʀᴅᴇʀꜱ')):'','center','th'));};
 // Use matching native link controls for both boundaries, with no-op callbacks.
 const pageNo=String(p+1).padStart(2,'0')+' / '+String(v.pages).padStart(2,'0');
 const pager=table([row(cell(btn('‹ ᴘʀᴇᴠ',p>0?nav(f,p-1):action('noop')),'left'),cell(small(pageNo),'center'),cell(btn('ɴᴇxᴛ ›',p+1<v.pages?nav(f,p+1):action('noop')),'right'))]);
 const actions=table([row(cell(btn('⌕ ꜱᴇᴀʀᴄʜ',action('search'))),cell(btn('↻ ʀᴇꜰʀᴇꜱʜ',nav(f,p)),'center'),cell(btn('⋯ ᴍᴏʀᴇ',action('more')),'right'))]);
 return '<p>'+title('𝗔ᴄᴄᴏᴜɴᴛ 𝗦ᴛᴀᴛᴇᴍᴇɴᴛ')+'<br>'+small(cut(v.name)+' · R-'+rid)+'</p><hr>'+summary+'<hr><p align="center">'+tabs+'</p>'+(v.query?'<p>'+small('Search · '+cut(v.query,64))+'</p>':'')+'<table compact striped>'+row(cell(small('TRANSACTION')),cell(small('AMOUNT / DUE'),'center'))+groups.map(g=>header(g)+g.rows.map(tx).join('')).join('')+'</table>'+(!v.visible.length?'<p>No matching transactions.</p>':'')+pager+'<hr>'+actions+'<hr><p align="center">'+btn('‹ ᴀᴄᴄᴏᴜɴᴛ ᴅᴇᴛᴀɪʟꜱ',admin?'rs:detail:'+rid:'rs:menu')+'</p>'+table([row(cell(small('모 ᴘᴏᴡᴇʀᴇᴅ ʙʏ EH360BOT'),'center'))]);
}
function detail(v,key,data=null){
 const r=v.rows.find(x=>x.key===key);if(!r)return null;
 const back=btn('‹ ꜱᴛᴀᴛᴇᴍᴇɴᴛ','st:v:'+v.rid+':'+v.filter+':'+v.page);
 const field=(label,value,code=false)=>row(cell(esc(label)),cell(code?'<code>'+esc(value)+'</code>':esc(value),'right'));
 const o=r.order;
 let body='';
 if(r.cancelled){body=table([field('Status','Cancelled'),field('Order due',money(r.delta)),...(r.delta!==0?[field('Review','Ledger correction required')]:[])]);}
 else if(r.purchase&&o){
  for(const i of o.items||[]){
   body+='<p>'+title(cut(i.product||o.product||'Product'))+' · '+small(i.status||o.status||'Pending')+'</p>';
   const fields=[];
   // Never reveal reserved or unconfirmed credentials. Use saved delivered snapshot only.
   if(i.status==='Completed'&&i.deliveredAt){
    const snap=i.deliverySnapshot||i, d=i.directDelivery||{};
    for(const [label,value] of [['Account',d.email||snap.accountEmail],['Password',d.password||snap.accountPassword],['Profile',snap.profileName],['PIN',snap.pin],['Activation code',d.code],['Link',d.link],['Invitation email',i.email||i.serviceTarget],['Expiry',i.customerExpiry||snap.customerExpiry]])if(value&&String(value)!=='N/A')fields.push(field(label,cut(value,512),true));
   }
   if(i.packageName)fields.push(field('Package',cut(i.packageName)));
   body+=fields.length?table(fields):'<p>'+small('Delivery information not available yet.')+'</p>';
  }
  if(!body)body='<p>No delivered item details available.</p>';
 }else if(r.payment){
  const previous=Math.max(0,r.balance+r.credit-r.debit),remaining=Math.max(0,r.balance),advance=Math.max(0,-r.balance);
  if(data&&r.receiptRequest){body=paymentReceipt.receipt(data,{...r.receiptRequest,previousDue:previous,remainingDue:remaining,advanceBalance:advance,amount:r.credit},{statement:true});}
  else{body='<table compact><tr><th colspan="2" align="center"><b>✓ PAYMENT RECEIVED</b></th></tr>'+[field('Previous Due',money(previous)),field('Payment Received',money(r.credit)),field('Remaining Due',money(remaining)),...(advance>0?[field('Advance Balance',money(advance))]:[]),field('Method',r.original?.paymentMethod||r.original?.method||'Not recorded'),...(r.original?.transactionId?[field('Transaction ID',r.original.transactionId,true)]:[]),field('Recorded time',Number.isFinite(Date.parse(r.at))?dates.format(new Date(r.at))+' · '+times.format(new Date(r.at)):'Not recorded')].join('')+'</table>';}
  return '<p>'+title('𝗣ᴀʏᴍᴇɴᴛ 𝗥ᴇᴄᴇɪᴘᴛ')+'<br>'+small(r.reference)+'</p>'+body+'<hr><p align="center">'+back+'</p>'+table([row(cell(small('모 ᴘᴏᴡᴇʀᴇᴅ ʙʏ EH360BOT'),'center'))]);
 }else body=table([field('Type',r.name),field('Added to due',money(r.debit)),field('Reduced from due',money(r.credit)),field(r.balance<0?'Advance Balance':'Current Due',money(Math.abs(r.balance)))]);
 return '<p>'+title(cut(r.name))+'<br>'+small(r.orderId||r.id)+' '+timeLink(r.at,true)+'</p><hr>'+body+'<hr><p align="center">'+back+'</p>';
}
module.exports={view,render,detail};
