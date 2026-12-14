'use strict';
const domain=require('./domain');
const esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const money=n=>'৳'+Number(n||0).toFixed(2);
function receipt(data,r){
 const balance=domain.resellerBalance(data,r.resellerId),confirmed=r.status==='Confirmed';
 const previous=r.previousDue==null?null:Math.max(0,Number(r.previousDue));
 const due=confirmed&&r.remainingDue!=null?Math.max(0,Number(r.remainingDue)):balance.due;
 const advance=confirmed&&r.advanceBalance!=null?Number(r.advanceBalance):confirmed&&r.remainingDue!=null?Math.max(0,-Number(r.remainingDue)):balance.advance;
 const row=(label,value)=>'<tr><td>'+label+'</td><td align="right">'+value+'</td></tr>';
 const amount=r.amount==null?'Awaiting SMS':money(r.amount);
 return '<h2>'+(confirmed?'✓ PAYMENT VERIFIED':r.status==='Rejected'?'PAYMENT NOT VERIFIED':'PAYMENT UNDER REVIEW')+'</h2><blockquote>ʀᴇꜱᴇʟʟᴇʀ · <code>R-'+esc(r.resellerId)+'</code></blockquote><table compact>'+ (confirmed&&previous!==null?row('Previous Due',money(previous)):'')+row(confirmed?'Payment Received':'Amount', '<b>'+amount+'</b>')+row('Remaining Due','<b>'+money(due)+'</b>')+(advance>0?row('Advance Balance','<b>+ '+money(advance)+'</b>'):'')+row('Method',esc(r.paymentMethod||'Auto detect'))+row('Transaction ID','<code>'+esc(r.transactionId)+'</code>')+row('Status','<tg-button type="disabled" style="'+(confirmed?'success':r.status==='Rejected'?'danger':'primary')+'">'+(confirmed?'✓ VERIFIED':r.status==='Rejected'?'REJECTED':'REVIEW')+'</tg-button>')+'</table>'+(confirmed&&advance>0?'<p>Advance will be used for future orders.</p>':confirmed?'':r.status==='Rejected'?'<p>'+esc(r.adminNote||'Contact support.')+'</p>':'<p>Checking payment. Do not submit again.</p>')+'<p>ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ</p>';
}
module.exports={receipt};
