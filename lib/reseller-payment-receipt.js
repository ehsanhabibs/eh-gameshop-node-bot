'use strict';
const domain=require('./domain');
const esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const money=n=>'৳'+Number(n||0).toFixed(2);
const {POWERED_BY}=require('./telegram-text-symbols');
function receipt(data,r){
 const balance=domain.resellerBalance(data,r.resellerId),confirmed=r.status==='Confirmed',rejected=r.status==='Rejected';
 const previous=r.previousDue==null?null:Math.max(0,Number(r.previousDue));
 const due=confirmed&&r.remainingDue!=null?Math.max(0,Number(r.remainingDue)):balance.due;
 const advance=confirmed&&r.advanceBalance!=null?Number(r.advanceBalance):confirmed&&r.remainingDue!=null?Math.max(0,-Number(r.remainingDue)):balance.advance;
 const row=(label,value)=>'<tr><td>'+label+'</td><td align="right">'+value+'</td></tr>';
 const amount=r.amount==null?'Awaiting SMS':money(r.amount);
 const name=String(r.resellerName||data.resellers?.[String(r.resellerId)]?.name||'').trim();
 const identity=name&&name!==String(r.resellerId)?'<p><sup>'+esc(name)+'</sup></p>':'';
 const verifiedEvent=confirmed?(data.smsActivityEvents||[]).find(e=>e.linkedType==='reseller_due'&&e.linkedId===r.id&&String(e.transactionId||'').toUpperCase()===String(r.transactionId||'').toUpperCase()):null;
 const phone=String(verifiedEvent?.payerPhone||'').replace(/\D/g,'');
 const masked=phone.length>=7?'••••••'+phone.slice(-4):'';
 const headline=confirmed?'<tg-button type="disabled" style="success">✓ PAYMENT VERIFIED</tg-button>':rejected?'<b>PAYMENT NOT VERIFIED</b>':'<b>PAYMENT UNDER REVIEW</b>';
 return '<table bordered compact><tr><td align="center">'+headline+'</td></tr></table>'+identity+
  '<table compact>'+(confirmed&&previous!==null?row('Previous Due',money(previous)):'')+
  row(confirmed?'Payment Received':'Amount','<b>'+amount+'</b>')+
  row('Remaining Due','<b>'+money(due)+'</b>')+(advance>0?row('Advance Balance','<b>+ '+money(advance)+'</b>'):'')+'</table><hr>'+
  '<table compact>'+row('Method',esc(r.paymentMethod||'Auto detect'))+(masked?row('Paid from','<sup>'+esc(masked)+'</sup>'):'')+
  row('Transaction ID','<code>'+esc(r.transactionId)+'</code>')+
  row('Status','<tg-button type="disabled" style="'+(confirmed?'success':rejected?'danger':'primary')+'">'+(confirmed?'✓ VERIFIED':rejected?'REJECTED':'REVIEW')+'</tg-button>')+'</table>'+
  (confirmed&&advance>0?'<p>Advance will be used for future orders.</p>':confirmed?'':rejected?'<p>'+esc(r.adminNote||'Contact support.')+'</p>':'<p>Checking payment. Do not submit again.</p>')+POWERED_BY;
}
module.exports={receipt};
