'use strict';
const domain=require('./domain');
const {formatDhakaDateTime}=require('../Public/dhaka-time');
const esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const money=n=>'৳'+Number(n||0).toFixed(2);
const small=v=>'<sup>'+esc(v)+'</sup>';
// Transaction time from provider's receipt body, not SMS transport or verification time.
function paymentStamp(event){
 const tx=String(event?.transactionId||'').toUpperCase();
 if(!/^[A-Z0-9]{6,24}$/.test(tx))return '';
 const text=String(event?.text||'');
 const matches=[...text.matchAll(/\b(?:trx\s*id|txn\s*id|transaction\s*id)\s*[:#=-]?\s*([A-Z0-9]{6,24})\s*(?:at\s*|[.,;\s]*date\s*:\s*)(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?\b/gi)].filter(m=>m[1].toUpperCase()===tx);
 if(matches.length!==1)return '';
 const [, ,dd,mm,yy,hh,mi,ss,ap]=matches[0];
 const d=Number(dd),m=Number(mm),y=Number(yy),h=Number(hh),minute=Number(mi),sec=Number(ss||0);
 if(y<2000||m<1||m>12||d<1||d>new Date(Date.UTC(y,m,0)).getUTCDate()||minute>59||sec>59||(ap?(h<1||h>12):h>23))return '';
 const hour=ap?h%12+(ap.toUpperCase()==='PM'?12:0):h;
 return formatDhakaDateTime(Date.UTC(y,m-1,d,hour-6,minute,sec),{year:false,separator:', ',missing:''});
}
function receipt(data,r,options={}){
 const balance=domain.resellerBalance(data,r.resellerId),confirmed=r.status==='Confirmed',rejected=r.status==='Rejected';
 const previous=r.previousDue==null?null:Math.max(0,Number(r.previousDue));
 const due=confirmed&&r.remainingDue!=null?Math.max(0,Number(r.remainingDue)):balance.due;
 const advance=confirmed&&r.advanceBalance!=null?Number(r.advanceBalance):confirmed&&r.remainingDue!=null?Math.max(0,-Number(r.remainingDue)):balance.advance;
 const amount=r.amount==null?'Awaiting SMS':money(r.amount);
 const event=confirmed?(data.smsActivityEvents||[]).find(e=>e.linkedType==='reseller_due'&&e.linkedId===r.id&&String(e.transactionId||'').toUpperCase()===String(r.transactionId||'').toUpperCase()):null;
 const phone=String(event?.payerPhone||'').trim();
 const payer=/^(?:\+?88)?01[3-9]\d{8}$/.test(phone)?phone:'';
 const paid=paymentStamp(event);
 const headline=confirmed?'<tg-button type="disabled" style="success">'+(options.preview&&options.serif?'𝐏𝐀𝐘𝐌𝐄𝐍𝐓 𝐕𝐄𝐑𝐈𝐅𝐈𝐄𝐃':'PAYMENT VERIFIED')+'</tg-button>':rejected?'<b>PAYMENT NOT VERIFIED</b>':'<b>PAYMENT UNDER REVIEW</b>';
 // Real columns, never approximate alignment with whitespace.
 const row=(label,value)=>'<tr><td align="left" valign="middle">'+label+'</td><td align="right" valign="middle">'+value+'</td></tr>';
 const center=value=>'<tr><td colspan="2" align="center" valign="middle">'+value+'</td></tr>';
 let body;
 if(!options.preview){
 const styled=options.preview&&options.serif;
 const serifText=value=>String(value).replace(/[A-Za-z]/g,c=>String.fromCodePoint(c<='Z'?0x1D400+c.charCodeAt(0)-65:0x1D41A+c.charCodeAt(0)-97));
 const digits=value=>styled?String(value).replace(/[0-9]/g,c=>String.fromCodePoint(0x1D7CE+Number(c))):value;
 const emphLabel=value=>styled?esc(serifText(value)):value;
 const marked=value=>options.preview?'<mark>'+value+'</mark>':value;
 const lines=[center(headline)];
 if(confirmed&&previous!==null)lines.push(row('Previous Due',money(previous)));
 lines.push(row(emphLabel(confirmed?'Payment Received':'Amount'),'<b>'+digits(amount)+'</b>'),row(emphLabel('Remaining Due'),'<b>'+digits(money(due))+'</b>'));
 if(advance>0)lines.push(row('Advance Balance','<b>+ '+money(advance)+'</b>'));
 lines.push(row('Method',marked(esc(r.paymentMethod||'Auto detect'))));
 if(payer)lines.push(row('Paid from',small(payer)));
 lines.push(row(options.preview?'Transaction ID':small('ᴛʀᴀɴꜱᴀᴄᴛɪᴏɴ ɪᴅ'),marked('<code>'+esc(r.transactionId)+'</code>')));
 if(paid)lines.push(row(small('Payment time'),small(paid)));
 const footer=small('⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴇʜ360ʙᴏᴛ');
 if(options.preview){
   // Center payment time on its own line; keep footer outside the receipt table.
   if(paid)lines[lines.length-1]=center(small('Payment time · '+paid));
 }else lines.push(center(footer));
 body='<table compact'+(options.preview&&options.bordered?' bordered':'')+'>'+lines.join('')+'</table>'+
   (options.preview?'<table compact>'+center(footer)+'</table>':'');
 }else{
 const styled=options.preview&&options.serif;
 const serifText=value=>String(value).replace(/[A-Za-z]/g,c=>String.fromCodePoint(c<='Z'?0x1D400+c.charCodeAt(0)-65:0x1D41A+c.charCodeAt(0)-97));
 const digits=value=>styled?String(value).replace(/[0-9]/g,c=>String.fromCodePoint(0x1D7CE+Number(c))):value;
 const label=value=>options.preview?small(value.toUpperCase()):value;
 const emphLabel=value=>styled?small(serifText(value.toUpperCase())):label(value);
 const marked=value=>options.preview?'<mark>'+value+'</mark>':value;
 const lines=[center(headline)];
 if(confirmed&&previous!==null)lines.push(row(label('Previous Due'),money(previous)));
 lines.push(row(emphLabel(confirmed?'Payment Received':'Amount'),'<b>'+digits(amount)+'</b>'),row(emphLabel('Remaining Due'),'<b>'+digits(money(due))+'</b>'));
 if(advance>0)lines.push(row(label('Advance Balance'),'<b>+ '+money(advance)+'</b>'));
 lines.push(row(label('Method'),marked(esc(r.paymentMethod||'Auto detect'))));
 if(payer)lines.push(row(label('Paid from'),small(payer)));
 lines.push(row(options.preview?label('Transaction ID'):small('ᴛʀᴀɴꜱᴀᴄᴛɪᴏɴ ɪᴅ'),'<code>'+esc(r.transactionId)+'</code>'));
 if(paid)lines.push(row(label('Payment time'),small(paid)));
 const footer=options.preview?'⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴇʜ360ʙᴏᴛ':small('⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴇʜ360ʙᴏᴛ');
 lines.push(center(footer));
 body='<table compact'+(options.preview&&options.bordered?' bordered':'')+'>'+lines.join('')+'</table>';
 }
 return body+(confirmed&&advance>0?'<p>Advance will be used for future orders.</p>':confirmed?'':rejected?'<p>'+esc(r.adminNote||'Contact support.')+'</p>':'<p>Checking payment. Do not submit again.</p>');
}
module.exports={receipt,paymentStamp};
