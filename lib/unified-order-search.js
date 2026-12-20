'use strict';
const norm=v=>String(v||'').trim().toLowerCase();
function youtubeOrders(data,id,admin=false){
 return (data.youtubeRequests||[]).filter(o=>!o.isTest&&!o.sandbox&&(admin||String(o.resellerId||o.customerId||'')===String(id))).map(o=>{
 const packageName=o.packageName||(o.type==='family'?'Family Invite':'Individual');
 return {id:o.id,orderCode:o.id,orderType:'YouTube Request',product:'YouTube Premium',packageName,status:o.status,price:o.price,customerId:o.customerId,customerName:o.customerName,resellerId:o.resellerId,paymentStatus:o.paymentStatus||(o.resellerId&&Number(o.price)>0?'Due':'Not recorded'),createdAt:o.createdAt,items:(o.items||[]).map(i=>({id:i.id,product:'YouTube Premium',packageName,status:i.status,email:i.email,price:i.price??o.unitPrice,createdAt:i.createdAt,updatedAt:i.updatedAt,history:(i.history||[]).map(h=>({action:h.action,status:h.status,at:h.at}))}))};
 });
}
function search(regular,youtube,q){
 const query=norm(q),seen=new Set();
 return [...regular,...youtube].filter(o=>{const key=norm(o.id||o.orderCode);if(key&&seen.has(key))return false;if(key)seen.add(key);return !query||[o.id,o.orderCode,o.customerName,o.customerId,o.userId,o.accountEmail,o.product,o.productName,o.packageName,o.status,o.paymentStatus,...(o.items||[]).flatMap(i=>[i.id,i.product,i.packageName,i.status,i.email])].some(v=>norm(v).includes(query));});
}
module.exports={youtubeOrders,search};
