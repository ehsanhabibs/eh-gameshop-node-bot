'use strict';
const domain=require('./domain');
const {formatDhakaDateTime}=require('../Public/dhaka-time');
const esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const money=n=>'৳'+Number(n||0).toFixed(2);
const small=v=>'<sup>'+esc(v)+'</sup>';
const {POWERED_BY}=require('./telegram-text-symbols');
// Only format unambiguous source timestamps. Never substitute verification time.
function paymentStamp(value){
 const s=String(value??'').trim();
 if(!s)return '';
 let input;
 if(/^\d{10}$/.test(s))input=Number(s)*1000;
 else if(/^\d{13}$/.test(s))input=Number(s);
 else if(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(s))input=s;
 else return '';
 return formatDhakaDateTime(input,{year:false,separator:', ',missing:''});
}
function receipt(data,r){
 const balance=domain.resellerBalance(data,r.resellerId),confirmed=r.status==='Confirmed',rejected=r.status==='Rejected';
 const previous=r.previousDue==null?null:Math.max(0,Number(r.previousDue));
 const due=confirmed&&r.remainingDue!=null?Math.max(0,Number(r.remainingDue)):balance.due;
 const advance=confirmed&&r.advanceBalance!=null?Number(r.advanceBalance):confirmed&&r.remainingDue!=null?Math.max(0,-Number(r.remainingDue)):balance.advance;
 const row=(label,value)=>'<tr><td valign="middle">'+label+'</td><td align="right" valign="middle">'+value+'</td></tr>';
 const amount=r.amount==null?'Awaiting SMS':money(r.amount);
 const event=confirmed?(data.smsActivityEvents||[]).find(e=>e.linkedType==='reseller_due'&&e.linkedId===r.id&&String(e.transactionId||'').toUpperCase()===String(r.transactionId||'').toUpperCase()):null;
 const phone=String(event?.payerPhone||'').trim();
 const payer=/^(?:\+?88)?01[3-9]\d{8}$/.test(phone)?phone:'';
 const sent=paymentStamp(event?.sentStamp);
 const received=paymentStamp(event?.receivedStamp)||paymentStamp(event?.receivedAt);
 const headline=confirmed?'<tg-button type="disabled" style="success">PAYMENT VERIFIED</tg-button>':rejected?'<b>PAYMENT NOT VERIFIED</b>':'<b>PAYMENT UNDER REVIEW</b>';
 // One compact outer table: no extra identity block, duplicate status or divider.
 const body='<table bordered compact><tr><td colspan="2" align="center">'+headline+'</td></tr>'+
 (confirmed&&previous!==null?row('Previous Due',money(previous)):'')+
 row(confirmed?'Payment Received':'Amount','<b>'+amount+'</b>')+
 row('Remaining Due','<b>'+money(due)+'</b>')+
 (advance>0?row('Advance Balance','<b>+ '+money(advance)+'</b>'):'')+
 row('Method',esc(r.paymentMethod||'Auto detect'))+
 (payer?row('Paid from',small(payer)):'')+
 row('Transaction ID','<code>'+esc(r.transactionId)+'</code>')+
 (sent?row(small('SMS sent'),small(sent)):'')+
 (received?row(small('SMS received'),small(received)):'')+
 '</table>';
 return body+(confirmed&&advance>0?'<p>Advance will be used for future orders.</p>':confirmed?'':rejected?'<p>'+esc(r.adminNote||'Contact support.')+'</p>':'<p>Checking payment. Do not submit again.</p>')+POWERED_BY;
}
module.exports={receipt,paymentStamp};
