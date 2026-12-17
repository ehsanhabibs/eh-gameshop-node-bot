'use strict';
const zlib=require('node:zlib');
const html=`<style>
body{margin:0;padding:12px;color:var(--tg-theme-text-color)}
.header{background:linear-gradient(115deg,#b91c1c,#ef4444);color:white;border-radius:12px;padding:14px}
.title{font-size:20px;font-weight:bold;margin:4px 0}
.small{font-size:12px;color:var(--tg-theme-hint-color)}
.track{height:7px;border-radius:8px;background:var(--tg-theme-secondary-bg-color);overflow:hidden;margin:8px 0 14px}
.fill{height:7px;width:100%;background:#16a34a;border-radius:8px;animation:grow .8s ease-out}
@keyframes grow{from{width:0}to{width:100%}}
@media(prefers-reduced-motion:reduce){.fill{animation:none}}
.step{display:flex;align-items:center;gap:10px;padding:8px 0}
.dot{width:28px;height:28px;border-radius:50%;background:#16a34a;color:white;text-align:center;line-height:28px;font-weight:bold}
.good{color:light-dark(#15803d,#4ade80);font-weight:bold}
.warn{color:light-dark(#c2410c,#fb923c)}
.bad{color:light-dark(#b91c1c,#f87171)}
.info{color:light-dark(#1d4ed8,#60a5fa)}
</style>
<div class="header"><small>EH GAMESHOP · UI LAB</small><div class="title">▶ YouTube Premium</div>Individual Plan · Design Demo</div>
<p><b>Activation Progress</b> <span class="good">100%</span></p><div class="track"><div class="fill"></div></div>
<div class="step"><div class="dot">✓</div><div><div class="good">Order Submitted</div><small class="small">Sample order received.</small></div></div>
<div class="step"><div class="dot">✓</div><div><div class="good">Activation Completed</div><small class="small">Sample activation status.</small></div></div>
<div class="step"><svg width="28" height="28" viewBox="0 0 28 28"><path d="M14 2L25 6V14Q25 21 14 26Q3 21 3 14V6Z" fill="#16a34a"/><path d="M8 14L12 18L20 10" fill="none" stroke="white" stroke-width="2.5"/></svg><div><div class="good">Sensitive Data Cleanup</div><small class="small">Illustration only.</small></div></div>
<hr><p class="good">● Confirmed</p><p class="warn">● Pending</p><p class="bad">● Rejected</p><p class="info">● Information</p><small class="small">Experimental design · Sample data only</small>`;
function validateWidget(source){const bytes=Buffer.byteLength(source,'utf8'),compressed=zlib.deflateSync(source,{level:9}).length;if(source.includes('\0')||bytes>32768||compressed>4096)throw Error('Widget exceeds Telegram HTML limits');return{bytes,compressed};}
// Never expose a token, request URL, payload or stack trace in diagnostic replies.
function widgetError(e){
 const code=e?.response?.error_code;
 const description=typeof e?.response?.description==='string'?e.response.description:'';
 if(!description)return 'No Telegram API error response (transport or client error).';
 const safe=description.replace(/\b\d{5,}:\S+/g,'[redacted]').replace(/https?:\/\/\S+/gi,'[redacted URL]').replace(/[\r\n]+/g,' ').slice(0,240);
 return (Number.isInteger(code)?code+' — ':'')+safe;
}
function registerStatementDemo(bot, {isAdmin}) {
  const catalog = [
    ['Netflix Premium','Private Profile','1 Month','N',120],
    ['YouTube Premium','Family Invitation','1 Month','▶',50],
    ['Crunchyroll Premium','Mega Fan Profile','1 Month','◉',50],
    ['ChatGPT Plus','Subscription','1 Month','✳',450],
    ['Spotify Premium','Individual','1 Month','♫',90],
    ['Prime Video','Shared Profile','1 Month','▣',70],
    ['Canva Pro','Team Invitation','1 Month','C',80],
    ['VPN Premium','Shared Subscription','1 Month','◆',60]
  ];
  const money = n => '৳'+Number(n).toLocaleString('en-US');
  const rows = [];
  let balance=0;
  for(let i=0;i<29;i++){
    const payment=[4,9,14,19,24].includes(i);
    const [name,pack,duration,logo,price]=catalog[i%catalog.length];
    const amount=payment?Math.min(balance,100+i*5):price;
    const before=balance; balance+=payment?-amount:amount;
    const day=String(1+Math.floor(i/2)).padStart(2,'0');
    rows.push({id:'EHG-T'+String(i+1).padStart(3,'0'),name:payment?'Payment received':name,pack:payment?'bKash · Due settlement':pack,duration:payment?'':duration,logo:payment?'✓':logo,payment,amount,before,balance,day:day+' Dec 2026',time:i%2?'08:58 PM':'12:42 PM'});
  }
  const debit=rows.reduce((s,r)=>s+(r.payment?0:r.amount),0);
  const credit=rows.reduce((s,r)=>s+(r.payment?r.amount:0),0);
  const privateAdmin=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
  const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const button=(label,data,style='link')=>'<tg-button type="callback_data" style="'+style+'" data="'+esc(data)+'">'+esc(label)+'</tg-button>';
  const row=(...b)=>'<tg-button-row align="center">'+b.join('')+'</tg-button-row>';
  const key=(ctx,id)=>String(ctx.chat.id)+':'+id;
  const screens=new Map(), prompts=new Map();
  function remember(map,k,v){map.set(k,v);if(map.size>200)map.delete(map.keys().next().value);}
  const callback=(design,filter,page,op='page',arg='')=>'stdemo:'+design+':'+filter+':'+page+':'+op+(arg?':'+arg:'');
  const dailyView=d=>d===8||d===9;
  const dayKey=at=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dhaka',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at));
  function dayRows(now=Date.now()){
    const today=dayKey(now),midnight=Date.parse(today+'T00:00:00+06:00');
    const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',day:'2-digit',month:'short',year:'numeric'});
    const sample=rows.map(r=>{
      const offset=15-Number(r.day.slice(0,2));
      const minute=r.time==='08:58 PM'?1258:762;
      const at=midnight-offset*86400000+Math.min(minute*60000,offset===0?Math.max(0,now-midnight-120000):86400000-1);
      return {...r,at,day:fmt.format(new Date(at))};
    });
    const at=Math.max(midnight,now-60000),last=sample.at(-1);
    const purchase={id:'EHG-T030',name:'Netflix Premium',pack:'Private Profile',duration:'1 Month',payment:false,cancelled:true,amount:120,before:last.balance,balance:last.balance+120,at,day:fmt.format(new Date(at))};
    const reversal={...purchase,id:'EHG-T031',orderRef:purchase.id,name:'Order cancelled',pack:'Netflix Premium · Due reversed',duration:'',cancelled:false,reversal:true,before:purchase.balance,balance:last.balance,at:now,day:fmt.format(new Date(now))};
    return [...sample,purchase,reversal];
  }
  const dataset=(d,now=Date.now())=>d===3?dayRows(now).slice(0,-2):dailyView(d)?dayRows(now):rows;
  const filtered=(f,d,source=dataset(d))=>source.filter(r=>f==='all'||(f==='payments'?r.payment:!r.payment)).slice().reverse();
  const signed=r=>(r.payment||r.reversal?'−':'+')+money(r.amount);
  const purchaseTotal=(source,key)=>source.filter(r=>!r.payment&&!r.reversal&&!r.cancelled&&dayKey(r.at)===key).reduce((sum,r)=>sum+r.amount,0);
  // Match the YouTube invite renderer: Telegram native superscript, not footer.
  const small=text=>'<sup>'+esc(text)+'</sup>';
  const epoch=r=>r.at!=null?Math.floor(r.at/1000):Math.floor(Date.UTC(2026,11,Number(r.day.slice(0,2)),r.time==='08:58 PM'?14:6,r.time==='08:58 PM'?58:42)/1000);
  const clock=r=>r.at!=null?require('../Public/dhaka-time').formatDhakaDateTime(r.at,{year:false,separator:', '}):r.day.slice(0,6)+', '+r.time;
  const dateLink=r=>'<sup><tg-time unix="'+epoch(r)+'" format="dt">'+esc(clock(r))+'</tg-time></sup>';
  function detail(r,design,filter,page,withBack=false){
    if(design===3){
      const field=(label,value)=>'<tr><td valign="middle">'+esc(label)+'</td><td align="right" valign="middle">'+value+'</td></tr>';
      const copyable=value=>'<code>'+esc(value)+'</code>';
      const demoEmail=copyable('demo@example.test');
      const delivery=[];
      if(r.payment){
        delivery.push(field('Method',esc(r.pack.split(' · ')[0])),field('Payment received','<b>'+money(r.amount)+'</b>'),field('Status','<b>Verified · Demo</b>'));
      }else if(r.pack==='Family Invitation'||r.pack==='Team Invitation'){
        delivery.push(field('Invitation email',demoEmail),field('Delivery','Invitation sent · Demo'));
      }else{
        delivery.push(field('Account',demoEmail),field('Password',copyable('DEMO-ONLY')));
        if(/Profile/i.test(r.pack))delivery.push(field('Profile',copyable('DEMO PROFILE')),field('Profile PIN',copyable('0000')));
      }
      const info='<p><b>'+(r.payment?'ᴘᴀʏᴍᴇɴᴛ ᴅᴇᴛᴀɪʟꜱ':'ᴅᴇʟɪᴠᴇʀʏ ᴅᴇᴛᴀɪʟꜱ')+'</b></p><table compact>'+delivery.join('')+'</table>';
      const metadata=r.payment?'':'<hr><table compact>'+field('Package',esc(r.pack))+(r.duration?field('Duration',esc(r.duration)):'')+'</table>';
      return '<p><b>'+esc(r.name)+'</b><br>'+small(r.id)+' '+dateLink(r)+'</p><hr>'+info+metadata+
        '<p><sup>Sample data only · EH GAMESHOP</sup></p>'+
        (withBack?row(button('‹ ꜱᴛᴀᴛᴇᴍᴇɴᴛ',callback(design,filter,page),'link')):'');
    }

    return '<p><b>'+esc(r.name)+'</b><br>'+small(clock(r))+'<br>'+esc(r.id)+(r.cancelled?'<br>Cancelled · Due reversed':r.reversal?'<br>Original order: '+esc(r.orderRef):'')+'</p>'+
      '<table compact><tr><td>'+ (r.payment?'Method':'Package')+'</td><td>'+esc(r.pack)+'</td></tr>'+
      (r.duration?'<tr><td>Duration</td><td>'+esc(r.duration)+'</td></tr>':'')+
      '<tr><td>Previous due</td><td align="right">'+money(r.before)+'</td></tr><tr><td>Amount</td><td align="right">'+signed(r)+'</td></tr><tr><td><b>Balance</b></td><td align="right"><b>'+money(r.balance)+'</b></td></tr></table>'+
      (design>=7?row('<tg-button type="copy_text" text="'+esc(r.id)+'">Copy ID</tg-button>'):'')+
      (withBack?row(button('‹ Statement',callback(design,filter,page))):'');
  }
  function render(design,filter,page,botUsername=''){
    const source=dataset(design),all=filtered(filter,design,source),pages=Math.max(1,Math.ceil(all.length/6));
    page=Math.min(Math.max(0,page),pages-1);
    const current=all.slice(page*6,page*6+6),cb=(op,arg)=>callback(design,filter,page,op,arg);
    const order=r=>button(r.id,cb('order',r.id));
    const desc=r=>small(r.pack+(r.duration?' · '+r.duration:''));
    let html='<p><b>ACCOUNT STATEMENT</b><br>'+small('Arif Store · R-7248103265')+'</p>'+
      '<p>'+small('OUTSTANDING DUE')+'<br><b>'+money(balance)+'</b><br>'+small('Purchases '+money(debit)+'  ·  Payments '+money(credit))+'</p>'+
      row(...[['all','All'],['purchases','Purchases'],['payments','Payments']].map(([f,l])=>button((f===filter?'✓ ':'')+l,callback(design,f,0))));
    if(design===7){
      const tabs=[['all','ᴀʟʟ'],['purchases','ᴘᴜʀᴄʜᴀꜱᴇꜱ'],['payments','ᴘᴀʏᴍᴇɴᴛꜱ']].map(([f,l])=>f===filter?'<u><b>'+l+'</b></u>':button(l,callback(7,f,0))).join('　');
      const last=rows.slice().reverse().find(r=>r.payment);
      const nav=[page>0?button('‹ Prev',callback(7,filter,page-1)):'',small((page+1)+' / '+pages+' · '+all.length+' entries'),page+1<pages?button('Next ›',callback(7,filter,page+1)):''].filter(Boolean).join('　');
      const orderLink=r=>button(r.id,cb('order',r.id));
      return '<p><b>ACCOUNT STATEMENT</b><br>'+small('Arif Store · R-7248103265')+'</p>'+
        '<table compact><tr><td>'+small('Current Due')+'<br><b>'+money(balance)+'</b></td><td align="right">'+small('Last payment')+'<br><b>'+money(last.amount)+'</b><br>'+small(clock(last))+'</td></tr></table><hr><p>'+tabs+'</p>'+
        '<table bordered compact striped>'+current.map(r=>{
          const id=orderLink(r),date=dateLink(r);
          const label=r.payment?'ᴘᴀʏᴍᴇɴᴛ ʀᴇᴄᴇɪᴠᴇᴅ':r.name;
          const amount=r.payment?'<mark>'+small(signed(r))+'</mark>':small(signed(r));
          return '<tr><td valign="top">'+id+'<br><b>'+esc(label)+'</b><br>'+desc(r)+'</td>'+
          '<td align="right" valign="top">'+date+'<br>'+amount+'<br>'+small('Due '+money(r.balance))+'</td></tr>';
        }).join('')+'</table>'+
        '<p>'+nav+'</p><p>'+[button('Search',cb('search')),button('Refresh',cb('refresh')),button('More',cb('more'))].join('　')+'</p><p>'+button('‹ Account details',cb('home'))+'</p>';
    }
    if(design===8||design===9){
      const tabs=[['all','ᴀʟʟ'],['purchases','ᴘᴜʀᴄʜᴀꜱᴇꜱ'],['payments','ᴘᴀʏᴍᴇɴᴛꜱ']].map(([f,l])=>f===filter?'<u><b>'+l+'</b></u>':button(l,callback(design,f,0))).join('　');
      const today=dayKey(Date.now()),todayPurchase=purchaseTotal(source,today);
      const nav=[page>0?button('‹ Prev',callback(design,filter,page-1)):'',small((page+1)+' / '+pages+' · '+all.length+' entries'),page+1<pages?button('Next ›',callback(design,filter,page+1)):''].filter(Boolean).join('　');
      const serif=design===9;
      // Same Unicode Mathematical Bold Serif transformation as reseller-store-ui.
      const styleText=value=>String(value).replace(/[A-Za-z]/g,c=>String.fromCodePoint(c<='Z'?0x1D400+c.charCodeAt(0)-65:0x1D41A+c.charCodeAt(0)-97));
      const orderLink=r=>{
        const id=esc(r.orderRef||r.id);
        // Keep superscript restricted to the copyable ASCII reference.
        // A taller chevron glyph is a visual trial; client controls button baseline.
        const arrow=serif?' '+button('˃',cb('order',r.id)):'';
        return '<sup><code>'+id+'</code></sup>'+arrow;
      };
      const groups=[];
      for(const r of current){const day=dayKey(r.at);if(groups.at(-1)?.day!==day)groups.push({day,entries:[]});groups.at(-1).entries.push(r);}
      return '<p><b>'+(serif?'𝗔ᴄᴄᴏᴜɴᴛ 𝗦ᴛᴀᴛᴇᴍᴇɴᴛ':'ACCOUNT STATEMENT')+'</b><br>'+small('Arif Store · R-7248103265')+'</p>'+
        '<table compact><tr><td>'+small('Current Due')+'<br><b>'+money(balance)+'</b></td><td align="right">'+small("Today's Purchase")+'<br><b>'+money(todayPurchase)+'</b></td></tr></table><hr><p>'+tabs+'</p>'+
        groups.map(({day,entries})=>'<table bordered compact striped><tr><th align="left" valign="middle">'+small(day===today?'TODAY · '+entries[0].day:entries[0].day)+'</th><th align="right" valign="middle">'+'<sup>PURCHASES <b>'+esc(money(purchaseTotal(source,day)))+'</b></sup></th></tr>'+entries.map(r=>{
          const id=orderLink(r),date=dateLink(r);
          const name=r.reversal?'Order cancelled':r.payment?'Payment received':r.name;
          const label=serif?styleText(name):name;
          const amount=r.payment?(serif?'<tg-button type="disabled" style="success"><sup>'+esc(signed(r))+'</sup></tg-button>':'<mark>'+small(signed(r))+'</mark>'):r.reversal?'<mark>'+small(signed(r))+'</mark>':small(signed(r));
          const extra=r.cancelled?'<br>'+small('Cancelled · Reversed'):r.reversal?'<br>'+small('Cancellation credit · Not a payment'):'';
          return '<tr><td valign="top">'+id+'<br><b>'+esc(label)+'</b><br>'+desc(r)+extra+'</td>'+
          '<td align="right" valign="top">'+date+'<br>'+amount+'<br>'+small((serif?'ᴅᴜᴇ ':'Due ')+money(r.balance))+'</td></tr>';
        }).join('')+'</table>').join('')+
        '<p>'+nav+'</p><p>'+[button('Search',cb('search')),button('Refresh',cb('refresh')),button('More',cb('more'))].join('　')+'</p><p>'+button('‹ Account details',cb('home'))+'</p>';
    }
    if(design===5){
      const tabs=[['all','ᴀʟʟ'],['purchases','ᴘᴜʀᴄʜᴀꜱᴇꜱ'],['payments','ᴘᴀʏᴍᴇɴᴛꜱ']].map(([f,l])=>f===filter?'<u><b>'+l+'</b></u>':button(l,callback(5,f,0))).join('　');
      const last=rows.slice().reverse().find(r=>r.payment);
      const nav=[page>0?button('‹ Prev',callback(5,filter,page-1)):'',small((page+1)+' / '+pages+' · '+all.length+' entries'),page+1<pages?button('Next ›',callback(5,filter,page+1)):''].filter(Boolean).join('　');
      return '<p><b>ACCOUNT STATEMENT</b><br>'+small('Arif Store · R-7248103265')+'</p>'+
        '<table compact><tr><td>'+small('Current Due')+'<br><b>'+money(balance)+'</b></td><td align="right" valign="middle">'+small('Last payment')+'<br>'+'<b>'+money(last.amount)+'</b><br>'+small(clock(last))+'</td></tr></table><hr>'+
        '<p>'+tabs+'</p>'+
        '<table compact bordered striped><tr><td>'+small('TRANSACTION')+'</td><td align="center">'+small('AMOUNT / DUE')+'</td></tr>'+
        current.map(r=>'<tr><td valign="middle">'+(r.payment?'<b>Payment received</b>':'<b>'+esc(r.name)+'</b>')+'<br>'+desc(r)+'<br>'+dateLink(r)+'<br><sup>'+button(r.id,cb('order',r.id))+'</sup></td>'+
          '<td align="center" valign="middle">'+(r.payment?'<tg-button type="disabled" style="success">'+signed(r)+'</tg-button>':small(signed(r)))+'<br>'+small(money(r.balance))+'</td></tr>').join('')+'</table>'+
        '<p align="center">'+nav+'</p>'+
        '<p>'+[button('Search',cb('search')),button('Refresh',cb('refresh')),button('More',cb('more'))].join('　')+'</p>'+
        '<p>'+button('‹ Account details',cb('home'))+'</p>';
    }
    if(design===4){
      const filters=[['all','ᴀʟʟ'],['purchases','ᴘᴜʀᴄʜᴀꜱᴇꜱ'],['payments','ᴘᴀʏᴍᴇɴᴛꜱ']];
      const tabs=filters.map(([f,l])=>f===filter?'<u><b>'+l+'</b></u>':button(l,callback(4,f,0))).join('　');
      const nav=[page>0?button('‹ Prev',callback(4,filter,page-1)):'',small((page+1)+' / '+pages+' · '+all.length+' entries'),page+1<pages?button('Next ›',callback(4,filter,page+1)):''].filter(Boolean).join('　');
      return '<p><b>ACCOUNT STATEMENT</b><br>'+small('Arif Store · R-7248103265')+'</p><hr>'+
        '<table compact><tr><td>'+small('Current Due')+'<br><b>'+money(balance)+'</b></td><td align="right" valign="middle">'+small('Purchases '+money(debit))+'<br>'+small('Payments '+money(credit))+'</td></tr></table><hr>'+
        '<p align="center">'+tabs+'</p>'+
        '<table compact striped><tr><td>'+small('TRANSACTION')+'</td><td align="right">'+small('AMOUNT / DUE')+'</td></tr>'+
        current.map(r=>'<tr><td valign="middle"><b>'+esc(r.name)+'</b><br>'+desc(r)+'<br>'+dateLink(r)+'<br>'+small('Order ID: '+r.id)+'</td>'+
          '<td align="right" valign="middle">'+small(signed(r))+'<br>'+small(money(r.balance))+'</td></tr>').join('')+'</table>'+
        '<p align="center">'+nav+'</p><hr>'+
        '<p align="center">'+[button('Search',cb('search')),button('Refresh',cb('refresh')),button('More',cb('more'))].join('　')+'</p>'+
        '<p align="center">'+button('‹ Account details',cb('home'))+'</p>';
    }
    if(design===3){
      const filters=[['all','ᴀʟʟ'],['purchases','ᴘᴜʀᴄʜᴀꜱᴇꜱ'],['payments','ᴘᴀʏᴍᴇɴᴛꜱ']];
      const tabs=filters.map(([f,l])=>f===filter?'<u><b>'+l+'</b></u>':button(l,callback(3,f,0))).join('　');
      const today=dayKey(Date.now()),month=today.slice(0,7);
      const thisMonth=source.filter(r=>dayKey(r.at).slice(0,7)===month);
      const monthlyPurchase=thisMonth.filter(r=>!r.payment).reduce((n,r)=>n+r.amount,0);
      const monthlyPayment=thisMonth.filter(r=>r.payment).reduce((n,r)=>n+r.amount,0);
      const username=String(botUsername||'').replace(/^@/,'');
      const orderLink=r=>/^[A-Za-z0-9_]{5,32}$/.test(username)?
        '<sup><a href="https://t.me/'+username+'?start=std3_'+filter+'_'+page+'_'+r.id+'">'+esc(r.id)+'</a></sup>':
        '<sup>'+button(r.id,cb('order',r.id))+'</sup>';
      const timeLabel=r=>new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Dhaka',hour:'2-digit',minute:'2-digit',hour12:true}).format(new Date(r.at));
      const timeLink=r=>'<sup><tg-time unix="'+epoch(r)+'" format="t">'+esc(timeLabel(r))+'</tg-time></sup>';
      // Store-style full-height serif glyphs: no invisible padding and no superscript.
      const serifDigits=value=>String(value).replace(/[0-9]/g,c=>String.fromCodePoint(0x1D7CE+Number(c)));
      const groups=[];
      for(const r of current){const day=dayKey(r.at);if(groups.at(-1)?.day!==day)groups.push({day,entries:[]});groups.at(-1).entries.push(r);}
      const summary='<table compact><tr><td>'+small('Current Due')+'<br><b>'+money(balance)+'</b></td><td align="right">'+small("Today’s Purchase")+'<br><b>'+money(purchaseTotal(source,today))+'</b></td></tr>'+
        '<tr><td>'+small('Monthly Purchase')+'<br>'+money(monthlyPurchase)+'</td><td align="right">'+small('Monthly Payments')+'<br>'+money(monthlyPayment)+'</td></tr></table>';
      const tx=r=>{
        const label=serifDigits((r.payment?'−':'+')+Number(r.amount).toLocaleString('en-US'));
        const pill=button(label,cb('order',r.id),r.payment?'success':'danger');
        return '<tr><td valign="middle">'+orderLink(r)+' '+timeLink(r)+'<br><b>'+esc(r.name)+'</b><br>'+desc(r)+'</td>'+
          '<td align="center" valign="middle">'+pill+'<br><b><sub>'+esc(money(r.balance))+'</sub></b></td></tr>';
      };
      // Count the whole day's orders, even when filtering payments or splitting pages.
      const dayOrders=day=>source.filter(r=>!r.payment&&!r.reversal&&!r.cancelled&&dayKey(r.at)===day).length;
      const dateHeader=g=>{
        const count=dayOrders(g.day);
        return '<tr><th align="left" valign="middle"><b>'+esc(g.day===today?'TODAY · '+g.entries[0].day:g.entries[0].day)+'</b></th><th align="right" valign="middle">'+small(count+' '+(count===1?'ᴏʀᴅᴇʀ':'ᴏʀᴅᴇʀꜱ'))+'</th></tr>';
      };
      const navCell=(value,align)=>'<td align="'+align+'" valign="middle">'+value+'</td>';
      const number=n=>String(n).padStart(2,'0');
      // Single baseline and both edge labels present: native tables size to content.
      // Unavailable navigation is plain text rather than a callback.
      const nav='<table compact><tr>'+navCell(page>0?button('‹ ᴘʀᴇᴠ',callback(3,filter,page-1)):small('‹ ᴘʀᴇᴠ'),'left')+
        navCell('<b>'+number(page+1)+' / '+number(pages)+'</b>','center')+
        navCell(page+1<pages?button('ɴᴇxᴛ ›',callback(3,filter,page+1)):small('ɴᴇxᴛ ›'),'right')+'</tr></table>';
      const actions='<table compact><tr>'+navCell(button('⌕ ꜱᴇᴀʀᴄʜ',cb('search')),'left')+
        navCell(button('↻ ʀᴇꜰʀᴇꜱʜ',cb('refresh')),'center')+navCell(button('⋯ ᴍᴏʀᴇ',cb('more')),'right')+'</tr></table>';
      return '<p><b>𝗔ᴄᴄᴏᴜɴᴛ 𝗦ᴛᴀᴛᴇᴍᴇɴᴛ</b><br>'+small('Arif Store · R-7248103265')+'</p><hr>'+summary+'<hr>'+
        '<p align="center">'+tabs+'</p><table compact striped><tr><td>'+small('TRANSACTION')+'</td><td align="center">'+small('AMOUNT / DUE')+'</td></tr>'+
        groups.map(g=>dateHeader(g)+g.entries.map(tx).join('')).join('')+'</table>'+nav+'<hr>'+actions+'<hr>'+
        '<table compact><tr><td align="center">'+button('‹ ᴀᴄᴄᴏᴜɴᴛ ᴅᴇᴛᴀɪʟꜱ',cb('home'))+'</td></tr><tr><td align="center">'+small('⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ EH360BOT')+'</td></tr></table>';
    }
    if(design===1){
      html+='<table compact><tr><td>'+small('TRANSACTION')+'</td><td align="right">'+small('AMOUNT / DUE')+'</td></tr>'+
        current.map(r=>'<tr><td><b>'+esc(r.name)+'</b><br>'+desc(r)+'<br>'+small(clock(r))+'<br>'+order(r)+'</td><td align="right"><b>'+signed(r)+'</b><br>'+small(money(r.balance))+'</td></tr>').join('')+'</table>';
    }else{
      // Date-link variation: one clean border, no per-transaction quote or big heading.
      html+='<table bordered compact><tr><td>'+small('TRANSACTION')+'</td><td align="center" valign="middle">'+small('AMOUNT / DUE')+'</td></tr>'+
        current.map(r=>'<tr><td><b>'+esc(r.name)+'</b><br>'+desc(r)+'<br>'+dateLink(r)+'<br>'+order(r)+'</td><td align="center" valign="middle"><b>'+signed(r)+'</b><br>'+small(money(r.balance))+'</td></tr>').join('')+'</table>';
    }
    html+='<p align="center">'+small((page+1)+' / '+pages+' · '+all.length+' transactions')+'</p>'+
      row(...[page>0?button('‹ Previous',callback(design,filter,page-1)):'',page+1<pages?button('Next ›',callback(design,filter,page+1)):''].filter(Boolean),button('Refresh',cb('refresh')))+
      row(button('Search',cb('search')),button('Export',cb('export')),button('Change view',callback(design===1?2:1,filter,page)))+
      row(button('‹ Account details',cb('home')));
    return html;
  }
  function home(){return '<p><b>ACCOUNT DETAILS</b><br>'+small('Arif Store · R-7248103265')+'</p><p>Outstanding due: <b>'+money(balance)+'</b></p>'+row(button('Account statement',callback(1,'all',0),'primary'))+row(button('Activity',callback(2,'all',0),'link'))+row(button('Statement',callback(4,'all',0),'link'));}
  async function fail(ctx,e){
    const description=String(e?.response?.description||'Telegram API or client error').replace(/\b\d{5,}:\S+/g,'[redacted]').replace(/https?:\/\/\S+/gi,'[redacted URL]').slice(0,220);
    return ctx.reply('Statement demo could not be rendered. '+description+'\nNo business records changed.');
  }
  async function send(ctx,html){
    const msg=await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html},protect_content:false,...(ctx.message?.message_thread_id?{message_thread_id:ctx.message.message_thread_id}:{})});
    if(msg?.message_id)remember(screens,key(ctx,msg.message_id),true);
    return msg;
  }
  async function edit(ctx,html){
    try{return await ctx.telegram.callApi('editMessageText',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html}});}
    catch(e){if(/message is not modified/i.test(String(e?.response?.description||e?.message||'')))return;throw e;}
  }
  async function runDeliveryPreview(ctx,{renderOrderInviteProgress,wait,base}){
    const chat_id=ctx.chat.id;
    const params={chat_id,protect_content:false,...(ctx.message?.message_thread_id?{message_thread_id:ctx.message.message_thread_id}:{})};
    const sample={id:'YT7824',createdAt:new Date(base).toISOString()};
    const job={orderId:sample.id,createdAt:base,claimedAt:base+1000,preparedAt:base+2200,resultAt:base+3400};
    const render=(state,now)=>renderOrderInviteProgress(sample,[{email:'customer@example.com',state,job:{...job,state}}],job,now);
    const api=(method,payload)=>ctx.telegram.callApi(method,payload);
    const first=await api('sendRichMessage',{...params,rich_message:render('waiting',base)});
    if(!Number.isInteger(first?.message_id))throw Error('Progress message was not confirmed');
    const edit=async (state,now)=>api('editMessageText',{chat_id,message_id:first.message_id,rich_message:render(state,now)});
    try{
      for(const [state,offset] of [['sending',1000],['prepared',2200]]){
        await wait(1100);
        await edit(state,base+offset);
      }
    }catch(e){
      // The sample final state may still be sent even if a progress edit fails.
    }
    await wait(1100);
    const final=render('sent',base+3400);
    let sent;
    try{
      sent=await api('sendRichMessage',{...params,rich_message:final,message_effect_id:'5046509860389126442'});
    }catch(e){
      // For a rejected or uncertain new send, keep the existing message and edit
      // it to completed, rather than risking another duplicate final send.
      try{await edit('sent',base+3400);}catch{}
      return;
    }
    if(!Number.isInteger(sent?.message_id)||sent.message_id===first.message_id){
      try{await edit('sent',base+3400);}catch{}
      return;
    }
    // Never delete the progress card before Telegram confirms the new final card.
    try{await api('deleteMessage',{chat_id,message_id:first.message_id});}
    catch(e){try{await edit('sent',base+3400);}catch{}}
  }
  const streaming=new Set();
  bot.command('deliverydemo',async ctx=>{
    if(!privateAdmin(ctx))return;
    const owner=String(ctx.from.id);if(streaming.has(owner))return;
    streaming.add(owner);
    try{
      const {renderOrderInviteProgress}=require('./youtube-invite-progress');
      await runDeliveryPreview(ctx,{renderOrderInviteProgress,wait:ms=>new Promise(resolve=>setTimeout(resolve,ms)),base:Date.now()});
    }catch(e){return fail(ctx,e);}finally{streaming.delete(owner);}
  });
  function statementWidget(){
    const data=rows.slice().reverse().map(r=>[r.id,r.name,r.pack+(r.duration?' · '+r.duration:''),clock(r),r.payment?-r.amount:r.amount,r.balance]);
    const last=data.find(r=>r[4]<0);
    const markup=(r,i)=>'<div class="tx '+(i%2?'alt':'')+'"><div class="left"><b>'+esc(r[1])+'</b><div class="meta">'+esc(r[2])+'</div><div class="date">'+esc(r[3])+'</div><button class="id" data-id="'+esc(r[0])+'">'+esc(r[0])+'</button></div><div class="right"><span class="amount '+(r[4]<0?'green':'red')+'">'+(r[4]<0?'−':'+')+money(Math.abs(r[4]))+'</span><div class="meta">'+money(r[5])+'</div></div></div>';
    return `<style>
    body{margin:0;padding:10px;color:var(--tg-theme-text-color);font-size:13px}
    .title{font-size:16px;font-weight:600}.meta{font-size:11px;color:var(--tg-theme-hint-color);line-height:1.35}.date{font-size:10px;color:var(--tg-theme-link-color);margin-top:2px}
    .summary{display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--tg-theme-hint-color)}.due{font-size:20px;font-weight:600}.right{text-align:right;flex-shrink:0;align-self:center;min-width:65px}
    .tabs,.nav{display:flex;justify-content:space-between;align-items:center;gap:5px;margin:8px 0}
    button{font:inherit;background:transparent;border:0;color:var(--tg-theme-link-color);padding:5px 2px}
    .tabs button{flex:1;font-size:12px}.tabs .active{font-weight:600;border-bottom:2px solid var(--tg-theme-link-color)}
    .head{display:flex;justify-content:space-between;font-size:10px;padding:4px 7px;color:var(--tg-theme-hint-color)}
    .tx{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 8px;background:light-dark(#f5f7fa,#202b36)}
    .tx.alt{background:light-dark(#e0e7ef,#354656)}.left{flex:1;min-width:0}.left b{font-size:13px;font-weight:600}
    .id{font-size:10px;padding:1px 0}.amount{display:inline-block;min-width:57px;text-align:center;border-radius:5px;padding:2px 3px;font-size:11px;font-weight:500;line-height:1.25}
    .red{color:light-dark(#ad252d,#ffaaaa);background:light-dark(#ffe2e2,#55323d)}.green{color:light-dark(#147744,#91e7b7);background:light-dark(#d5f3df,#244c3d)}
    .nav button{font-size:12px}.nav button:disabled{color:var(--tg-theme-hint-color)}.list{border-radius:7px;overflow:hidden}
    </style><div class="title">ACCOUNT STATEMENT</div><div class="meta">Arif Store · R-7248103265</div>
    <div class="summary"><div><div class="meta">Current Due</div><div class="due">${money(balance)}</div></div><div class="right"><div class="meta">Last payment</div>${money(-last[4])}<div class="date">${esc(last[3])}</div></div></div>
    <div class="tabs"><button id="all" class="active">All</button><button id="purchases">Purchases</button><button id="payments">Payments</button></div>
    <div class="head"><span>TRANSACTION</span><span>AMOUNT / DUE</span></div>
    <div class="list" id="list">${data.slice(0,6).map(markup).join('')}</div>
    <div class="nav"><button id="prev" disabled>‹ Prev</button><span class="meta" id="page">1 / 5 · 29 entries</span><button id="next">Next ›</button></div>
    <script>
    const data=${JSON.stringify(data).replace(/</g,'\\u003c')};
    let filter='all',page=0;const $=id=>document.getElementById(id),money=n=>'৳'+Number(n).toLocaleString('en-US');
    function bindIds(){document.querySelectorAll('.id').forEach(el=>el.addEventListener('click',()=>{if(window.TelegramWidget)window.TelegramWidget.copyText(el.dataset.id)}))}
    function draw(){const all=data.filter(r=>filter==='all'||(filter==='payments'?r[4]<0:r[4]>0)),pages=Math.max(1,Math.ceil(all.length/6));page=Math.min(Math.max(0,page),pages-1);
    $('list').innerHTML=all.slice(page*6,page*6+6).map((r,i)=>'<div class="tx '+(i%2?'alt':'')+'"><div class="left"><b>'+r[1]+'</b><div class="meta">'+r[2]+'</div><div class="date">'+r[3]+'</div><button class="id" data-id="'+r[0]+'">'+r[0]+'</button></div><div class="right"><span class="amount '+(r[4]<0?'green':'red')+'">'+(r[4]<0?'−':'+')+money(Math.abs(r[4]))+'</span><div class="meta">'+money(r[5])+'</div></div></div>').join('');
    $('page').textContent=(page+1)+' / '+pages+' · '+all.length+' entries';$('prev').disabled=page===0;$('next').disabled=page+1>=pages;
    ['all','purchases','payments'].forEach(k=>{$(k).className=k===filter?'active':''});bindIds()}
    ['all','purchases','payments'].forEach(k=>$(k).addEventListener('click',()=>{filter=k;page=0;draw()}));
    $('prev').addEventListener('click',()=>{page--;draw()});$('next').addEventListener('click',()=>{page++;draw()});bindIds();
    </script>`;
  }
  bot.command('statement6',async ctx=>{
    if(!privateAdmin(ctx))return;
    try{
      const source=statementWidget();validateWidget(source);
      await ctx.telegram.callApi('sendWidget',{chat_id:ctx.chat.id,html:source,...(ctx.message?.message_thread_id?{message_thread_id:ctx.message.message_thread_id}:{})});
    }catch(e){return ctx.reply('Widget preview unavailable: '+widgetError(e)+'\nUse /statement5 for the native table.');}
  });
  for(const design of [1,2,3,4,5,7,8,9])bot.command('statement'+design,async ctx=>{
    if(!privateAdmin(ctx))return;
    try{return await send(ctx,render(design,'all',0,ctx.botInfo?.username));}catch(e){return fail(ctx,e);}
  });
  // A real text hyperlink can use superscript; native callback button labels cannot.
  // Only synthetic order IDs, only in an authorized private admin chat.
  bot.command('start',async(ctx,next)=>{
    const payload=String(ctx.message?.text||'').trim().match(/^\/start(?:@\w+)?\s+std3_(all|purchases|payments)_(\d{1,2})_(EHG-T\d{3})$/i);
    if(!payload)return next();
    if(!privateAdmin(ctx))return;
    const [,filter,page,id]=payload;
    const r=dataset(3).find(x=>x.id===id.toUpperCase());
    if(!r)return ctx.reply('Demo transaction not found.');
    try{return await send(ctx,'<p><b>TRANSACTION DETAILS</b></p>'+detail(r,3,filter.toLowerCase(),Number(page),true));}catch(e){return fail(ctx,e);}
  });
  bot.action(/^stdemo:([12345789]):(all|purchases|payments):(\d{1,2}):(page|refresh|order|search|export|home|more)(?::(EHG-T\d{3}))?$/,async ctx=>{
    if(!privateAdmin(ctx)){try{await ctx.answerCbQuery('Admin private chat only.');}catch{}return;}
    const [_,d,f,p,op,id]=ctx.match, design=Number(d),page=Number(p);
    if(!screens.has(key(ctx,ctx.callbackQuery?.message?.message_id)))return ctx.answerCbQuery('Demo expired. Open /statement'+design+' again.');
    try{
      await ctx.answerCbQuery();
      if(op==='home')return edit(ctx,home());
      if(op==='more')return edit(ctx,'<p><b>STATEMENT OPTIONS</b></p>'+row(button('Export statement',callback(design,f,page,'export')))+row(button('Borderless view',callback(1,f,page)),button('Bordered view',callback(2,f,page)))+row(button('Normal type',callback(8,f,page)),button('Serif type',callback(9,f,page)))+row(button('‹ Statement',callback(design,f,page))));
      if(op==='order'){
        const r=dataset(design).find(x=>x.id===id);if(!r)return;
        return edit(ctx,(design>=3?'<p><b>TRANSACTION DETAILS</b></p>':'<h2>TRANSACTION DETAILS</h2>')+detail(r,design,f,page,true));
      }
      if(op==='search'){
        const prompt=await ctx.reply('Reply with an order ID.',{reply_markup:{force_reply:true,input_field_placeholder:'EHG-T029'}});
        remember(prompts,key(ctx,prompt.message_id),{design,filter:f,page,expires:Date.now()+300000});return;
      }
      if(op==='export'){
        const csv=['ID,Type,Product,Package,Duration,Date,Time,Debit,Credit,Running due',...filtered(f,design).map(r=>[r.id,r.reversal?'Cancellation credit':r.payment?'Payment credit':r.cancelled?'Cancelled purchase':'Debit',r.name,r.pack,r.duration,r.day,r.at!=null?clock(r):r.time,r.payment||r.reversal?0:r.amount,r.payment||r.reversal?r.amount:0,r.balance].map(x=>'"'+String(x).replace(/"/g,'""')+'"').join(','))].join('\n');
        return ctx.replyWithDocument({source:Buffer.from('\uFEFF'+csv,'utf8'),filename:'EH-statement-DEMO-'+f+'.csv'},{caption:'Demo only · fictional transactions'});
      }
      return edit(ctx,render(design,f,page,ctx.botInfo?.username));
    }catch(e){return fail(ctx,e);}
  });
  // Reserved synthetic IDs are consumed here before any real due-payment handler.
  const payPreviewIds=['EHTEST01','EHTEST02','EHTEST03','EHTEST04','EHTEST05'];
  const payPreviewBusy=new Set();
  bot.command('paymentdemo',async ctx=>{
    if(!privateAdmin(ctx))return;
    return ctx.reply('Payment verification preview — fictional data only.\n\nEHTEST01 — Rotating search\nEHTEST02 — Green check emoji + native searching\nEHTEST03 — Text check + native searching\nEHTEST04 — Classic receipt + green confirmation\nEHTEST05 — Current production receipt (sample data)\n\nSend one of these IDs as a normal message. No real payment or balance will change.');
  });
  async function paymentPreview(ctx,id){
    const owner=String(ctx.from.id);if(payPreviewBusy.has(owner))return;
    payPreviewBusy.add(owner);
    const api=(m,p)=>ctx.telegram.callApi(m,p);
    const chat_id=ctx.chat.id,thread=ctx.message?.message_thread_id?{message_thread_id:ctx.message.message_thread_id}:{};
    const sendPreview=html=>api('sendRichMessage',{chat_id,...thread,protect_content:false,rich_message:{html}});
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const labels=['⌕ Searching payment receipt…','≋ Matching transaction…','✓ Verifying payment…'];
    const spin=['◜','◝','◞','◟'];
    const frame=(stage,mode)=>'<p>'+esc(mode===1?spin[stage%spin.length]+' ⌕ Searching payment receipt…':labels[stage%3])+'</p>';
    let progress;
    try{
      const mode=Number(id.slice(-1));
      if(mode===5){
        // Receipt-only comparison: no live verification or simulated progress.
      }else if(mode===2||mode===3||mode===4){
        const draft_id=require('node:crypto').randomInt(1,2147483647);
        try{
          for(let i=0;i<3;i++){
            const result=await api('sendRichMessageDraft',{chat_id,...thread,draft_id,rich_message:{blocks:[{type:'thinking',text:labels[i]}]}});
            if(result!==true)throw Error('Native draft unavailable');
            await wait(1000);
          }
        }catch{
          progress=await sendPreview(frame(0,mode));await wait(1000);
          if(Number.isInteger(progress?.message_id)){for(let stage=1;stage<=2;stage++){try{await api('editMessageText',{chat_id,message_id:progress.message_id,rich_message:{html:frame(stage,mode)}});}catch{}await wait(800);}}
        }
      }else{
        progress=await sendPreview(frame(0,mode));await wait(850);
        if(Number.isInteger(progress?.message_id)){
          for(let stage=1;stage<=2;stage++){
            try{await api('editMessageText',{chat_id,message_id:progress.message_id,rich_message:{html:frame(stage,mode)}});}catch{}
            await wait(850);
          }
        }
      }
      const request={id:'TEST-'+id,resellerId:'test-only',resellerName:'Arif Store',status:'Confirmed',amount:320,previousDue:410,remainingDue:90,advanceBalance:0,transactionId:id,paymentMethod:'bKash'};
      const sample={ledger:[],resellers:{},smsActivityEvents:[{linkedType:'reseller_due',linkedId:request.id,transactionId:id,payerPhone:'01700001234',text:'You have received Tk 320.00 from 01700001234. TrxID '+id+' at 15/12/2026 20:35'}]};
      const receipt=require('./reseller-payment-receipt').receipt(sample,request,mode===5?{legacy:true}:{preview:true,symbol:id==='EHTEST04'?'diff':id==='EHTEST02'?'emoji':'text'});
      const final=await sendPreview(receipt);
      if(Number.isInteger(final?.message_id)&&Number.isInteger(progress?.message_id)){
        try{await api('deleteMessage',{chat_id,message_id:progress.message_id});}
        catch{try{await api('editMessageText',{chat_id,message_id:progress.message_id,rich_message:{html:'<p>Preview finished. See the receipt below.</p>'}});}catch{}}
      }
    }catch(e){return fail(ctx,e);}
    finally{payPreviewBusy.delete(owner);}
  }
  bot.on('text',async(ctx,next)=>{
    const testId=String(ctx.message?.text||'').trim().toUpperCase();
    if(payPreviewIds.includes(testId)){if(!privateAdmin(ctx))return;return paymentPreview(ctx,testId);}
    if(!privateAdmin(ctx))return next();
    const k=key(ctx,ctx.message?.reply_to_message?.message_id), prompt=prompts.get(k);
    if(!prompt)return next();
    prompts.delete(k);
    if(prompt.expires<Date.now())return ctx.reply('Demo search expired. Tap Search again.');
    const id=String(ctx.message.text||'').trim().toUpperCase();
    const r=dataset(prompt.design).find(x=>x.id===id);
    if(!r)return ctx.reply('Order not found. Tap Search to try again.');
    try{return await send(ctx,'<h2>SEARCH RESULT</h2>'+detail(r,prompt.design,prompt.filter,prompt.page,true));}catch(e){return fail(ctx,e);}
  });
}
function registerWidgetDemo(bot,{isAdmin}){validateWidget(html);
 registerStatementDemo(bot,{isAdmin});
 bot.command('widgetdemo',async ctx=>{
   if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;
   try{await ctx.telegram.callApi('sendWidget',{chat_id:ctx.chat.id,html,caption:'EH Gameshop · UI experiment · Sample data only.'});return;}
   catch(e){
     const fullError=widgetError(e);
     try{
       await ctx.telegram.callApi('sendWidget',{chat_id:ctx.chat.id,html:'<p>EH Gameshop — Widget API test ✓</p>'});
       return ctx.reply('Basic widget sent successfully. Full design was refused.\nFull widget: '+fullError);
     }catch(probeError){
       return ctx.reply('Widget API test failed.\nFull widget: '+fullError+'\nBasic widget: '+widgetError(probeError)+'\nNo order or payment was changed.');
     }
   }
 });
 // Admin-only feature lab. All amounts and products are synthetic; never touch order/stock/ledger.
 const privateAdmin=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
 const topicDemos=new Map(),topicLocks=new Set();
 const reportError=(ctx,label,e)=>ctx.reply(label+' failed.\n'+widgetError(e)+'\nNo business records were changed.');
 const quoteDemo=async ctx=>{
   try{
     return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:
       '<h2>📊 PURCHASE &amp; DUE</h2><p>UI LAB · Sample data only</p>'+
       '<blockquote expandable><h3>Reseller A</h3><p>Today: <b>৳1,250</b><br>Outstanding due: <b>৳750</b></p>'+
       '<table bordered compact><tr><th>PRODUCT</th><th>QTY</th><th>TOTAL</th></tr><tr><td>Amazon Prime</td><td>5</td><td>৳350</td></tr><tr><td>Crunchyroll</td><td>4</td><td>৳400</td></tr><tr><td>YouTube Premium</td><td>2</td><td>৳500</td></tr></table>'+
       '<p>Purchase total: <b>৳1,250</b><br>Previous payment: ৳500<br>Remaining due: <b>৳750</b></p></blockquote>'+
       '<blockquote expandable><h3>Reseller B</h3><p>Today: <b>৳420</b><br>Outstanding due: <b>৳120</b></p>'+
       '<table bordered compact><tr><th>PRODUCT</th><th>QTY</th><th>TOTAL</th></tr><tr><td>Spotify</td><td>3</td><td>৳300</td></tr><tr><td>VPN</td><td>2</td><td>৳120</td></tr></table><p>Previous payment: ৳300<br>Remaining due: <b>৳120</b></p></blockquote>'+
       '<p>Tap the quote expansion control to view the nested table. This is a real Rich Message, not a widget.</p>'}});
   }catch(e){return reportError(ctx,'Expandable Rich Quote',e);}
 };
 const detailsDemo=async ctx=>{
   try{
     const sent=await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:
       '<h2>📊 PURCHASE &amp; DUE · UI LAB</h2><p>Sample data only. Tap each summary to open or close the report.</p>'+
       '<details><summary><b>Reseller A · Due ৳750</b></summary><p>Today’s purchase: <b>৳1,250</b><br>Paid: ৳500</p><table bordered compact><tr><th>PRODUCT</th><th>QTY</th><th>AMOUNT</th></tr><tr><td>Amazon Prime</td><td>5</td><td>৳350</td></tr><tr><td>Crunchyroll</td><td>4</td><td>৳400</td></tr><tr><td>YouTube Premium</td><td>2</td><td>৳500</td></tr></table></details>'+
       '<details><summary><b>Reseller B · Due ৳120</b></summary><p>Today’s purchase: <b>৳420</b><br>Paid: ৳300</p><table bordered compact><tr><th>PRODUCT</th><th>QTY</th><th>AMOUNT</th></tr><tr><td>Spotify</td><td>3</td><td>৳300</td></tr><tr><td>VPN</td><td>2</td><td>৳120</td></tr></table></details>'+
       '<hr><h3>Expandable Quote comparison</h3><blockquote expandable><p>Demo account · Prime Video</p><p>Order: EH-DEMO-01</p><p>Package: 1 Month</p><p>Payment: Verified</p><p>Delivery: Completed</p><p>Sample account expires: 31 Dec</p><p>Sample delivery date: 1 Dec</p><p>End of sample quote</p></blockquote><p>Try expanding and collapsing the quote separately from the two Details blocks above.</p>'}});
     const types=sent?.rich_message?.blocks?.map(b=>String(b.type||'unknown')).join(', ');
     return ctx.reply('Rich Message API accepted.\nReturned block types: '+(types||'Not reported')+'\nCheck whether the two reseller summaries open and close in your Telegram app. Server acceptance alone does not prove client rendering.');
   }catch(e){return reportError(ctx,'Collapsible details',e);}
 };

 // Fictional read-only finance previews, independent of live ledger.

 function purchaseDuePreview(mode){
   // Synthetic balances only. Use the same rich quote structure as /quotedemo.
   const entries=[
     {name:'Demo Store A',orders:0,received:0,due:2015,products:[]},
     {name:'Demo Store B',orders:3,received:500,due:750,products:[['Amazon Prime',5,350],['Crunchyroll',4,400],['YouTube Premium',2,500]]},
     {name:'Demo Store C',orders:2,received:300,due:120,products:[['Spotify Premium',3,300],['VPN Premium',2,120]]}
   ].map(r=>({...r,sales:r.products.reduce((n,p)=>n+p[2],0),newDue:r.products.reduce((n,p)=>n+p[2],0)}));
   const esc=v=>String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
   const money=v=>'৳'+Number(v).toLocaleString('en-US');
   const sum=k=>entries.reduce((n,r)=>n+r[k],0);
   const small=v=>'<sup>'+esc(v)+'</sup>';
   const cell=(a,b)=>'<tr><td valign="middle">'+a+'</td><td align="right" valign="middle">'+b+'</td></tr>';
   const table=rows=>'<table compact>'+rows.join('')+'</table>';
   const title='<p><b>𝗣ᴜʀᴄʜᴀꜱᴇ &amp; 𝗗ᴜᴇ</b><br>'+small(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',day:'numeric',month:'short',year:'numeric'}).format(new Date())+' · DAILY REPORT')+'</p>';
   const summary='<table compact><tr><td>'+small('Today’s Purchase')+'<br><b>'+money(sum('sales'))+'</b></td><td align="right">'+small('Total Outstanding')+'<br><b>'+money(sum('due'))+'</b></td></tr><tr><td>'+small('New Due')+'<br>'+money(sum('newDue'))+'</td><td align="right">'+small('Received Today')+'<br>'+money(sum('received'))+'</td></tr></table><hr>';
   const products=r=>r.products.length?'<table bordered compact><tr><th align="left">'+small('PRODUCT')+'</th><th align="center">'+small('QTY')+'</th><th align="right">'+small('TOTAL')+'</th></tr>'+r.products.map(p=>'<tr><td>'+small(p[0])+'</td><td align="center">'+small(p[1])+'</td><td align="right">'+small(money(p[2]))+'</td></tr>').join('')+'</table>':'<p>'+small('No purchases today')+'</p>';
   const heading=r=>'<p><b>'+esc(r.name)+'</b><br>'+small(r.orders+' orders today')+'</p>';
   const quote=body=>'<blockquote expandable>'+body+'</blockquote>';
   const breakdown=r=>table([cell(small('New due today'),money(r.newDue)),cell(small('Received today'),money(r.received)),cell('<b>Outstanding</b>','<b>'+money(r.due)+'</b>')]);
   const compact=r=>quote('<table compact><tr><td><b>'+esc(r.name)+'</b><br>'+small(r.orders+' orders · Today')+'</td><td align="right">'+small('OUTSTANDING')+'<br><b>'+money(r.due)+'</b></td></tr>'+cell(small('Purchased'),money(r.sales))+cell(small('New due'),money(r.newDue))+cell(small('Received'),money(r.received))+'</table>'+(r.products.length?products(r):''));
   const detailed=r=>quote(heading(r)+products(r)+breakdown(r)+table([cell(small('Today’s purchase'),'<b>'+money(r.sales)+'</b>')]));
   const ledger=r=>quote('<table compact><tr><td><b>'+esc(r.name)+'</b><br>'+small(r.orders+' orders')+'</td><td align="right"><b>'+money(r.due)+'</b><br>'+small('Outstanding')+'</td></tr><tr><td>'+small('Today')+'<br>'+money(r.sales)+'</td><td align="right">'+small('Received')+'<br>'+money(r.received)+'</td></tr></table>'+ (r.products.length?'<details><summary>'+small('Product breakdown · '+r.products.length+' items')+'</summary>'+products(r)+table([cell(small('New due'),money(r.newDue))])+'</details>':table([cell(small('New due'),money(r.newDue))])));
   const renderer=mode===1?compact:mode===2?detailed:ledger;
   return title+summary+entries.map(renderer).join('')+'<p>'+small('ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ · ꜱᴀᴍᴘʟᴇ ᴏɴʟʏ')+'</p>';
 }
 for(const mode of [1,2,3])bot.command('purchasedemo'+mode,async ctx=>{
   if(!privateAdmin(ctx))return;
   try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,protect_content:false,rich_message:{html:purchaseDuePreview(mode)}});}
   catch(e){return reportError(ctx,'Purchase & Due demo '+mode,e);}
 });
 bot.command('detailsdemo',async ctx=>{if(!privateAdmin(ctx))return;return detailsDemo(ctx);});
 const topicStatus=async ctx=>{
   try{
     const me=await ctx.telegram.callApi('getMe',{});
     const label=k=>me[k]===true?'ON':me[k]===false?'OFF':'Not reported';
     const status='PRIVATE CHAT TOPICS · UI LAB\n\nTopic mode: '+label('has_topics_enabled')+'\nTopic sidebar: '+label('has_topic_sidebar')+'\nUser-created topics: '+label('allows_users_to_create_topics')+'\n\nRead-only check. No bot-wide settings changed.';
     return ctx.reply(status,me.has_topics_enabled===true?{reply_markup:{inline_keyboard:[[{text:'CREATE ONE DEMO TOPIC',callback_data:'uilab:topic:create'}]]}}:{});
   }catch(e){return reportError(ctx,'Topic settings check',e);}
 };
 bot.command('apidemo',async ctx=>{if(!privateAdmin(ctx))return;return ctx.reply('EH GAMESHOP · API FEATURE LAB\n\nChoose a real Telegram API test. All data is fictional.',{reply_markup:{inline_keyboard:[[{text:'COLLAPSIBLE DETAILS',callback_data:'uilab:details'}],[{text:'EXPANDABLE RICH QUOTE',callback_data:'uilab:quote'}],[{text:'EPHEMERAL REPLY',callback_data:'uilab:ephemeral'}],[{text:'TOPIC / SIDEBAR STATUS',callback_data:'uilab:topics'}]]}});});
 bot.command('quotedemo',async ctx=>{if(!privateAdmin(ctx))return;return quoteDemo(ctx);});
 bot.command('ephemeraldemo',async ctx=>{if(!privateAdmin(ctx))return;return ctx.reply('EPHEMERAL REPLY · UI LAB\n\nTap below to request a private temporary response. Sample balance only.',{reply_markup:{inline_keyboard:[[{text:'CHECK DEMO DUE',callback_data:'uilab:ephemeral'}]]}});});
 bot.command('topicdemo',async ctx=>{if(!privateAdmin(ctx))return;return topicStatus(ctx);});
 bot.action(/^uilab:(details|quote|ephemeral|topics|topic:create|topic:cleanup)$/,async ctx=>{
   if(!privateAdmin(ctx)){try{await ctx.answerCbQuery('Admin private chat only.');}catch{}return;}
   const action=ctx.match[1],chatId=ctx.chat.id,owner=String(ctx.from.id);
   if(action==='ephemeral'){
     // The eligible callback ID must be used promptly; do not wait on other API calls.
     try{
       const m=await ctx.telegram.callApi('sendMessage',{chat_id:chatId,text:'🧪 EPHEMERAL DEMO\n\nSample outstanding due: ৳750\nOnly the person who tapped the button should see this temporary message.\nNo payment or order was changed.',ephemeral_message_parameters:{callback_query_id:ctx.callbackQuery.id}});
       try{await ctx.answerCbQuery(m?.ephemeral_message_id!=null?'Ephemeral API accepted.':'API accepted; check temporary reply.');}catch{}
       // A non-ephemeral reply is not a passing test, even if the API ignored the new parameter.
       if(m?.ephemeral_message_id==null&&m?.message_id!==0)await ctx.reply('API returned a normal message instead of an identifiable ephemeral message. Test NOT confirmed.');
     }catch(e){try{await ctx.answerCbQuery();}catch{}return reportError(ctx,'Ephemeral reply',e);}return;
   }
   try{await ctx.answerCbQuery();}catch{}
   if(action==='details')return detailsDemo(ctx);
   if(action==='quote')return quoteDemo(ctx);
   if(action==='topics')return topicStatus(ctx);
   if(topicLocks.has(owner))return ctx.reply('Demo topic operation is already running.');
   topicLocks.add(owner);
   try{
     if(action==='topic:create'){
       if(topicDemos.has(owner))return ctx.reply('A demo topic is already recorded in this session.',{reply_markup:{inline_keyboard:[[{text:'REMOVE DEMO TOPIC',callback_data:'uilab:topic:cleanup'}]]}});
       const me=await ctx.telegram.callApi('getMe',{});
       if(me.has_topics_enabled!==true)return ctx.reply('Private-chat topic mode is not enabled. No settings were changed.');
       const topic=await ctx.telegram.callApi('createForumTopic',{chat_id:chatId,name:'EH UI LAB · Demo',icon_color:7322096});
       if(!Number.isInteger(topic?.message_thread_id)||topic.message_thread_id<=0)throw Error('Invalid topic response');
       topicDemos.set(owner,{chatId,threadId:topic.message_thread_id});
       await ctx.telegram.callApi('sendMessage',{chat_id:chatId,message_thread_id:topic.message_thread_id,text:'🧪 UI LAB · Test topic\n\nSample order: EH-DEMO-01\nPayment: Verified\nDelivery: Completed\nNo business records changed.'});
       return ctx.reply('Demo topic created. Open EH UI LAB · Demo in your topic list.',{reply_markup:{inline_keyboard:[[{text:'REMOVE DEMO TOPIC',callback_data:'uilab:topic:cleanup'}]]}});
     }
     const saved=topicDemos.get(owner);
     if(!saved||saved.chatId!==chatId)return ctx.reply('No demo topic recorded in this session. Remove the demo manually if it exists. No other topic will be deleted.');
     await ctx.telegram.callApi('deleteForumTopic',{chat_id:chatId,message_thread_id:saved.threadId});
     topicDemos.delete(owner);return ctx.reply('Only the recorded demo topic was removed.');
   }catch(e){return reportError(ctx,'Demo topic operation',e);}
   finally{topicLocks.delete(owner);}
 });
 bot.command('diffdemo',async ctx=>{if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;await ctx.reply('<pre><code class="language-diff">+ Payment Confirmed\n- Payment Rejected\n  Pending Verification</code></pre>',{parse_mode:'HTML'});});
}
module.exports={html,validateWidget,registerWidgetDemo,widgetError};
