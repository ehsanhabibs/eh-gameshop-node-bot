'use strict';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function activationContact(env=process.env){
 const username=String(env.ACTIVATION_SUPPORT_USERNAME||'').trim().replace(/^@/,'');
 if(/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username))return 'https://t.me/'+username;
 const id=String(env.ADMIN_IDS||'').split(/[ ,]+/).find(x=>/^\d{5,20}$/.test(x));
 return id?'tg://user?id='+id:'';
}
function activationHandoffHtml(request,{heading=true,env=process.env}={}){
 const terminal=['Completed','Cancelled','Rejected'].includes(request.status);
 const contact=activationContact(env);
 const title=heading?'<h2>▶️ INDIVIDUAL PREMIUM ACTIVATION</h2>':'<h3>ACTIVATION</h3>';
 const status=escape(request.status||'Pending Review');
 return title+(heading?'<p>Request: <code>'+escape(request.id)+'</code></p><p>Status: <b>'+status+'</b></p>':'')+
 (terminal?'<p>This request is '+status+'. No activation details are needed.</p>':
 '<blockquote>Contact Admin with your Request ID to arrange activation. Never send your Google password, OTP or backup codes to this bot.</blockquote>'+
 (contact?'<tg-button-row><tg-button type="url" style="primary" url="'+escape(contact)+'">CONTACT ADMIN</tg-button></tg-button-row>':'<p>Contact EH Gameshop support with your Request ID.</p>')+
 '<p>For temporary information sharing, use an external secure service. This bot does not receive or store secure links or credentials.</p>');
}
module.exports={activationContact,activationHandoffHtml};
