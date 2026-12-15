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
function receipt(data,r){
 const balance=domain.resellerBalance(data,r.resellerId),confirmed=r.status==='Confirmed',rejected=r.status==='Rejected';
 const previous=r.previousDue==null?null:Math.max(0,Number(r.previousDue));
 const due=confirmed&&r.remainingDue!=null?Math.max(0,Number(r.remainingDue)):balance.due;
 const advance=confirmed&&r.advanceBalance!=null?Number(r.advanceBalance):confirmed&&r.remainingDue!=null?Math.max(0,-Number(r.remainingDue)):balance.advance;
 const amount=r.amount==null?'Awaiting SMS':money(r.amount);
 const event=confirmed?(data.smsActivityEvents||[]).find(e=>e.linkedType==='reseller_due'&&e.linkedId===r.id&&String(e.transactionId||'').toUpperCase()===String(r.transactionId||'').toUpperCase()):null;
 const phone=String(event?.payerPhone||'').trim();
 const payer=/^(?:\+?88)?01[3-9]\d{8}$/.test(phone)?phone:'';
 const paid=paymentStamp(event);
 const headline=confirmed?'<tg-button type="disabled" style="success">PAYMENT VERIFIED</tg-button>':rejected?'<b>PAYMENT NOT VERIFIED</b>':'<b>PAYMENT UNDER REVIEW</b>';
 // Single-cell outer frame. Rich tables cannot independently suppress internal gridlines.
 // En-space padding is approximate, so keep each line readable even on narrow clients.
 const line=(label,value,plain=value)=>esc(label)+' '.repeat(Math.max(2,Math.min(13,30-label.length-String(plain).length)))+value;
 const lines=[headline,''];
 if(confirmed&&previous!==null)lines.push(line('Previous Due',money(previous)));
 lines.push(line(confirmed?'Payment Received':'Amount','<b>'+amount+'</b>',amount),line('Remaining Due','<b>'+money(due)+'</b>',money(due)));
 if(advance>0)lines.push(line('Advance Balance','<b>+ '+money(advance)+'</b>',money(advance)));
 lines.push('',line('Method',esc(r.paymentMethod||'Auto detect'),r.paymentMethod||'Auto detect'));
 if(payer)lines.push(line('Paid from',small(payer),payer));
 lines.push(small('ᴛʀᴀɴꜱᴀᴄᴛɪᴏɴ ɪᴅ')+'  <code>'+esc(r.transactionId)+'</code>');
 if(paid)lines.push(small('Payment time · '+paid));
 const body='<table bordered compact><tr><td>'+lines.join('<br>')+'</td></tr></table>';
 const footer='<table compact><tr><td align="center"><sup>⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴇʜ360ʙᴏᴛ</sup></td></tr></table>';
 return body+(confirmed&&advance>0?'<p>Advance will be used for future orders.</p>':confirmed?'':rejected?'<p>'+esc(r.adminNote||'Contact support.')+'</p>':'<p>Checking payment. Do not submit again.</p>')+footer;
}
module.exports={receipt,paymentStamp};
