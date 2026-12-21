'use strict';
const {todayKey}=require('./domain');
const {ownedOrder}=require('./support-order-links');
const norm=v=>String(v||'').trim().toLowerCase();
function findOrders(data,userId,email,today=todayKey()){
 const uid=String(userId||''),key=norm(email);
 if(!uid||data.resellers?.[uid]?.active!==true||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)||key.length>254)return [];
 return (data.orders||[]).filter(o=>{
  if(o.isTest||o.sandbox||String(o.resellerId||'')!==uid||/^(cancelled|canceled|rejected|refunded|void|expired)$/i.test(o.status||'')||!o.id||ownedOrder(data,o.id,uid)!==o)return false;
  return (o.items||[]).some(i=>norm(i.accountEmail)===key&&/^(completed|delivered)$/i.test(i.status||'')&&!i.profileReleasedAt&&/^\d{4}-\d{2}-\d{2}$/.test(String(i.customerExpiry||''))&&i.customerExpiry>=today);
 });
}
module.exports={findOrders};
