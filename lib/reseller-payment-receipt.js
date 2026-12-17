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
 // Nagad puts the transaction time on the final line, after the balance.
 // Require the same unique transaction ID and an incoming receipt body.
 if(!matches.length&&String(event?.paymentMethod||event?.from||'').toLowerCase()==='nagad'&&/^Money Received\./i.test(text.trim())){
   const ids=[...text.matchAll(/\bTxnId\s*:\s*([A-Z0-9]{6,24})\b/gi)];
   const stamp=text.trim().match(/(?:^|\n)\s*(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?\s*$/i);
   if(ids.length===1&&ids[0][1].toUpperCase()===tx&&stamp)matches.push([stamp[0],tx,...stamp.slice(1)]);
 }
 if(matches.length!==1)return '';
 const [, ,dd,mm,yy,hh,mi,ss,ap]=matches[0];
 const d=Number(dd),m=Number(mm),y=Number(yy),h=Number(hh),minute=Number(mi),sec=Number(ss||0);
 if(y<2000||m<1||m>12||d<1||d>new Date(Date.UTC(y,m,0)).getUTCDate()||minute>59||sec>59||(ap?(h<1||h>12):h>23))return '';
 const hour=ap?h%12+(ap.toUpperCase()==='PM'?12:0):h;
 return formatDhakaDateTime(Date.UTC(y,m-1,d,hour-6,minute,sec),{year:false,separator:', ',missing:''});
}
function receipt(data,r,options={}){
 if(!options.preview&&!options.statement&&!options.legacy)options={...options,preview:true,symbol:'emoji'};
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
 // Isolated legacy-layout preview with a compact quote with native green confirmation label.
 if(confirmed&&options.preview&&options.symbol==='diff'){
   const rows=[];
   if(previous!==null)rows.push(row('Previous Due',money(previous)));
   rows.push(row('Payment Received','<b>'+amount+'</b>'),row('Remaining Due','<b>'+money(due)+'</b>'));
   if(advance>0)rows.push(row('Advance Balance','<b>+ '+money(advance)+'</b>'));
   rows.push(row('Method',esc(r.paymentMethod||'Auto detect')),row('Transaction ID','<code>'+esc(r.transactionId)+'</code>'));
   rows.push(row('Status','<tg-button type="disabled" style="success">✓ VERIFIED</tg-button>'));
   return '<h2>✓ PAYMENT VERIFIED</h2><blockquote><p><tg-button type="disabled" style="success">Payment received</tg-button></p></blockquote><table compact>'+rows.join('')+'</table><p><b>EH GAMESHOP</b></p>';
 }
 const title='𝐏𝐀𝐘𝐌𝐄𝐍𝐓 𝐕𝐄𝐑𝐈𝐅𝐈𝐄𝐃';
 // Preview only: try reducing the emoji with native inline superscript.
 const icon=options.symbol==='emoji'?'<sup>✅</sup>':'✓';
 // Same compact native layout for both previews and actual receipts.
 // Production retains its existing normal verified badge until a preview is selected.
 const statusText=confirmed&&options.preview?'<b>'+icon+' '+title+'</b>':headline;
 const lines=confirmed&&options.preview?['<tr><th colspan="2" align="center" valign="middle">'+statusText+'</th></tr>']:[center(headline)];
 if(confirmed&&previous!==null)lines.push(row('Previous Due',money(previous)));
 lines.push(row(confirmed?'Payment Received':'Amount','<b>'+amount+'</b>'),row('Remaining Due','<b>'+money(due)+'</b>'));
 if(advance>0)lines.push(row('Advance Balance','<b>+ '+money(advance)+'</b>'));
 lines.push(row('Method','<mark>'+esc(r.paymentMethod||'Auto detect')+'</mark>'));
 if(payer)lines.push(row('Paid from',small(payer)));
 lines.push(row('Transaction ID','<code>'+esc(r.transactionId)+'</code>'));
 if(paid)lines.push(row(small('Payment time'),small(paid)));
 const footer='⌕ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴇʜ360ʙᴏᴛ';
 // A/B preview only: one compact table avoids inter-block margins.
 // A text rule is an approximate width, not a native adjustable border.
 const compactFooter=confirmed&&options.preview&&['text','emoji'].includes(options.symbol);
 if(compactFooter)lines.push(center(small('─'.repeat(28))+'<br>'+footer));
 const body='<table compact>'+lines.join('')+'</table>'+(compactFooter||options.statement?'':'<hr/><table compact>'+center(footer)+'</table>');
 return body+(confirmed?'':rejected?'<p>'+esc(r.adminNote||'Contact support.')+'</p>':'<p>Checking payment. Do not submit again.</p>');
}
module.exports={receipt,paymentStamp};
