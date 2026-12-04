'use strict';
const reports=require('./reports');
const sandbox=require('./sandbox-reseller');
const vpn=(product,data={})=>/vpn/i.test(String(product||''))||(data.products||[]).some(p=>p.name===product&&Boolean(p.brandId||/vpn/i.test(p.category||'')));
const netflix=product=>/^netflix$/i.test(String(product||'').trim());
const kind=(product,data)=>netflix(product)?'link':vpn(product,data)?'vpn':null;
const e=v=>String(v??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
function datePlus(today,days){const d=new Date(today+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
function credentials(type,values){
 const clean=v=>String(v||'').trim();
 if(type==='link'){const link=clean(values.link);if(!/^https:\/\/[^\s]{1,2000}$/i.test(link))throw Error('Enter a valid HTTPS link.');return {type,link};}
 if(type==='code'){const code=clean(values.code);if(!code||code.length>1000)throw Error('Enter a valid activation code.');return {type,code};}
 if(type==='login'){const email=clean(values.email),password=clean(values.password);if(!email||!password||email.length>200||password.length>200)throw Error('Enter account ID and password.');return {type,email,password};}
 throw Error('Unknown delivery type.');
}
function legacyFree(st){return !st.vpnUnit&&(st.profiles||[]).length===1&&st.profiles[0].profile==='VPN'&&st.profiles[0].active!==false&&!st.profiles[0].customerId&&!st.profiles[0].customerLinked&&!st.profiles[0].assignedOrderItemId&&!st.profiles[0].reservedForItemId&&!(st.profiles[0].telegramMessages||[]).length;}
function eligible(st,item,today){
 return !sandbox.isRestoreLocked(st)&&(st.vpnUnit===true||legacyFree(st))&&st.product===item.product&&st.status==='Available'&&st.lifecycleStatus!=='Archived'&&!st.assignedOrderItemId&&!st.reservedForItemId&&!!st.originalExpiry&&st.originalExpiry>=datePlus(today,Math.max(1,Number(item.durationDays)||1));
}
function prepare(data,order,item,today){
 const st=(data.stocks||[]).filter(s=>eligible(s,item,today)).sort((a,b)=>a.originalExpiry.localeCompare(b.originalExpiry))[0];
 if(!st)return null;
 const payload=credentials(st.credentialType||'login',{email:st.email,password:st.password,code:st.activationCode});
 if(!st.vpnUnit){if((data.orders||[]).some(o=>(o.items||[]).some(i=>i.stockId===st.id)))return null;st.vpnUnit=true;st.credentialType='login';st.profiles=[];}
 st.reservedForItemId=item.id;st.status='Reserved';st.testOrderId=order.isTest?order.id:null;
 return {st,payload};
}
function complete(order,item,payload,today,st=null){
 const expiry=item.customerExpiry||datePlus(today,Math.max(1,Number(item.durationDays)||30));
 if(st?.originalExpiry&&st.originalExpiry<expiry)throw Error('Stock validity shorter than order duration.');
 item.directDelivery=payload;item.customerExpiry=expiry;
 if(st){item.vpnUnit=true;item.stockId=st.id;st.assignedOrderItemId=item.id;st.reservedForItemId=null;st.status='Sold';}
 item.status='Completed';item.deliveredAt=item.deliveredAt||new Date().toISOString();item.customerValidityPending=false;
}
function render(order,item,payload=item.directDelivery,expiry=item.customerExpiry){
 const fields=payload.type==='link'?[['Link',payload.link]]:payload.type==='code'?[['Activation code',payload.code]]:[['Account ID',payload.email],['Password',payload.password]];
 const rows=fields.filter(([,v])=>v.length<=256).map(([k,v])=>[{text:'COPY '+k.toUpperCase(),copy_text:{text:v}}]);
 const title=netflix(item.product)?'NETFLIX':'VPN DELIVERY';
 const text='✅ <b>'+title+'</b>\n'+e(item.product)+' · '+e(item.packageName||'Standard')+'\nOrder: <code>'+e(order.id)+'</code>\n\n'+fields.map(([k,v])=>'<b>'+k+'</b>\n<code>'+e(v)+'</code>'+(v.length>256?'\n(Long-press the text to copy.)':'')).join('\n\n')+'\n\nDuration: <b>'+e(netflix(item.product)?'1 Month':(item.durationDays||30)+' Days')+'</b>\nValid until: <b>'+e(expiry)+'</b>';
 return {rich:false,text,options:{parse_mode:'HTML',link_preview_options:{is_disabled:true},reply_markup:{inline_keyboard:rows}}};
}
module.exports={vpn,netflix,kind,datePlus,credentials,eligible,prepare,complete,render};
