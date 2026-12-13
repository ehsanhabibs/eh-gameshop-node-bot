'use strict';
const {productText}=require('./telegram-text-symbols');
const {STORE_FOOTER}=require('./reseller-store-ui');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=v=>'৳'+Number(v||0).toFixed(2);
const row=(k,v)=>'<tr><th>'+esc(k)+'</th><td>'+v+'</td></tr>';
const table=rows=>'<table bordered compact>'+rows.join('')+'</table>';
const code=v=>'<code>'+esc(v)+'</code>';
const badge=(label,style)=>'<tg-button-row><tg-button type="disabled"'+(style?' style="'+style+'"':'')+'>'+esc(label)+'</tg-button></tg-button-row>';
const action=(label,callback)=>'<tg-button-row><tg-button type="callback_data" data="'+esc(callback)+'">'+esc(label)+'</tg-button></tg-button-row>';
function normalizeTransaction(value){
 const text=String(value??'').trim().replace(/^(?:trx\s*id|txn\s*id|transaction\s*id)\s*[:#=-]?\s*/i,'').toUpperCase();
 return /^[A-Z0-9]{6,24}$/.test(text)?text:null;
}
function looksLikeTransaction(value){
 const tx=normalizeTransaction(value);
 return Boolean(tx&&(/^(?:trx\s*id|txn\s*id|transaction\s*id)\s*[:#=-]?/i.test(String(value).trim())||(/\d/.test(tx)&&/[A-Z]/.test(tx))||/^\d{8,24}$/.test(tx))&&!/^(?:EHG|EH|YT|YTP|ORDER|DCR|STK|TKT|LED)[A-Z]*\d+$/i.test(tx));
}
function methodsHtml(numbers){
 return table(Object.entries(numbers).filter(([,n])=>n).map(([m,n])=>row(m,code(n))));
}
function paymentLoadingHtml(transactionId){
 return '<h2>⧖ ᴠᴇʀɪꜰʏɪɴɢ ᴘᴀʏᴍᴇɴᴛ</h2>'+table([row('TRANSACTION ID',code(transactionId))])+'<blockquote>√ Transaction ID received<br/>⌕ Checking incoming payment record<br/>○ Confirming method and amount</blockquote><p>Do not submit the same payment again.</p>'+STORE_FOOTER;
}
function customerReceipt(order){
 const verified=order.paymentStatus==='Verified',pending=order.paymentStatus==='Pending Verification',auto=verified&&order.paymentVerifiedBy==='SMS Activity';
 const title=verified?'√ 𝗣ᴀʏᴍᴇɴᴛ 𝗩ᴇʀɪꜰɪᴇᴅ':pending?'⧖ 𝗣ᴀʏᴍᴇɴᴛ 𝗩ᴇʀɪꜰɪᴄᴀᴛɪᴏɴ':'𝗣ᴀʏᴍᴇɴᴛ 𝗨ᴘᴅᴀᴛᴇ';
 const rows=[row('ORDER ID',code(order.id)),row('PRODUCT',esc(productText(order.product||'Order'))),row('PACKAGE',esc(order.packageName||'Standard')),row('PRODUCT PRICE',esc(money(order.price))),row('PAYMENT RECEIVED',verified?'<b>'+esc(money(order.price))+'</b>':'Awaiting verification'),row('METHOD',esc(order.paymentMethod||'Detecting…')),row('TRANSACTION ID',code(order.transactionId))];
 return '<h2>'+title+'</h2>'+(verified?'<blockquote>Your payment has been received successfully.</blockquote>':pending?'<blockquote>√ Transaction ID submitted<br/>⌕ Checking payment record<br/>○ Awaiting verified receipt</blockquote>':'<p>Contact support if you already paid.</p>')+table(rows)+badge(verified?(auto?'√ AUTO VERIFIED':'√ VERIFIED'):pending?'⧖ AWAITING VERIFICATION':String(order.paymentStatus||'Pending').toUpperCase(),verified?'success':pending?'primary':'danger')+(verified?'<p>'+((order.status==='Completed')?'√ Order completed.':'Delivery status: '+esc(order.status||'Awaiting processing'))+'</p>':'<p>Do not pay again or submit a duplicate Transaction ID.</p>')+STORE_FOOTER;
}
function dueReceipt(request,due,{verifying=false}={}){
 const confirmed=request.status==='Confirmed',pending=request.status==='Pending',auto=confirmed&&request.confirmedBy==='SMS Activity';
 const remaining=confirmed?request.remainingDue??due:due;
 const rows=[row('REQUEST',code(request.id)),row('PREVIOUS DUE',esc(money(request.previousDue??due))),row('PAYMENT RECEIVED',confirmed?'<b>'+esc(money(request.amount))+'</b>':request.amount==null?'Detecting…':esc(money(request.amount))+' · unverified'),row('METHOD',esc(request.paymentMethod||'Detecting…')),row('TRANSACTION ID',code(request.transactionId))];
 return '<h2>'+(confirmed?'√ 𝗗ᴜᴇ 𝗣ᴀʏᴍᴇɴᴛ 𝗥ᴇᴄᴇɪᴠᴇᴅ':pending&&verifying?'⧖ 𝗩ᴇʀɪꜰʏɪɴɢ 𝗣ᴀʏᴍᴇɴᴛ':pending?'𝗣ᴀʏᴍᴇɴᴛ 𝗨ɴᴅᴇʀ 𝗥ᴇᴠɪᴇᴡ':'𝗗ᴜᴇ 𝗣ᴀʏᴍᴇɴᴛ 𝗨ᴘᴅᴀᴛᴇ')+'</h2>'+(confirmed?'<blockquote>Your payment has been verified and your due updated.</blockquote>':pending?'<blockquote>√ Transaction ID submitted<br/>⌕ Checking incoming receipt<br/>○ Awaiting verification</blockquote>':'')+table(rows)+'<table compact><tr><td align="center">ʀᴇᴍᴀɪɴɪɴɢ ᴅᴜᴇ<br/><b>'+esc(money(remaining))+'</b></td></tr></table>'+badge(confirmed?(auto?'√ AUTO VERIFIED':'√ VERIFIED'):pending?(verifying?'⧖ VERIFYING PAYMENT':'PENDING REVIEW'):'⦸ REJECTED',confirmed?'success':pending?'primary':'danger')+(confirmed?'':pending?'<p>No due is reduced before verification. Do not submit the same payment again.</p>':'<p>'+esc(request.adminNote||'Contact support if you already paid.')+'</p>')+action('ACCOUNT STATEMENT','rs:statement')+STORE_FOOTER;
}
module.exports={normalizeTransaction,looksLikeTransaction,methodsHtml,paymentLoadingHtml,customerReceipt,dueReceipt};
