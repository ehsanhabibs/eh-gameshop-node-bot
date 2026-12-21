'use strict';
const {randomUUID}=require('node:crypto');
const domain=require('./domain');
const sandbox=require('./sandbox-reseller');
const closed=new Set(['Rejected','Cancelled','Canceled','Refunded','Expired','Replaced']);
const cents=v=>{const n=Number(v);if(!Number.isFinite(n)||n<0||Math.abs(n*100-Math.round(n*100))>1e-5||n>1e9)throw Error('Invalid amount');return Math.round(n*100);};
const refsFor=(owner,rid)=>(owner.telegramMessages||[]).filter(r=>String(r.chatId)===rid&&r.kind==='delivery'&&Number.isSafeInteger(Number(r.messageId))&&Number(r.messageId)>0);
function quote(data,id,today){
 const orders=(data.orders||[]).filter(o=>String(o.id)===String(id));const o=orders[0];
 if(orders.length!==1||!o?.resellerId||o.isTest||o.sandbox||sandbox.isOwner(o.resellerId))throw Error('Real reseller order not found. YouTube requests and Sandbox use separate flows.');
 const rid=String(o.resellerId),items=o.items||[];
 if(o.cancellation||closed.has(o.status)||o.paymentStatus!=='Due'||!items.length||items.some(i=>closed.has(i.status)||i.paymentStatus!=='Due'||i.deliveryAttempt||i.deliveryError||['Processing','Accepted'].includes(i.status)))throw Error('Order closed, paid, or delivery in progress/uncertain. Review manually.');
 if(new Set(items.map(i=>i.id)).size!==items.length||items.reduce((n,i)=>n+cents(i.price),0)!==cents(o.price))throw Error('Item totals do not match order.');
 const rows=(data.ledger||[]).filter(l=>String(l.orderId)===String(o.id)&&String(l.resellerId)===rid&&!l.isTest);
 if(rows.filter(l=>l.type==='SALE_DUE').length!==1||rows.some(l=>!['SALE_DUE','PRICE_ADJUSTMENT'].includes(l.type))||rows.reduce((n,l)=>n+cents(l.debit||0)-cents(l.credit||0),0)!==cents(o.price))throw Error('Ledger does not match order. Review manually.');
 const amount=cents(o.price),due=Math.round(domain.dueForReseller(data,rid)*100);
 const recognized=require('./delivery-due').effectiveRows(data,rid).filter(l=>String(l.orderId)===String(o.id)).reduce((n,l)=>n+cents(l.debit||0)-cents(l.credit||0),0);
 if(amount<=0||recognized>Math.max(0,due))throw Error('Cancellation exceeds outstanding due. Paid balance requires manual reconciliation.');
 if((data.dueClearanceRequests||[]).some(r=>String(r.resellerId)===rid&&r.status==='Pending'))throw Error('Resolve pending due payment before cancellation.');
 let secured=false;const assignments=[],refs=new Map(),seen=new Set();
 for(const i of items){
  const delivered=i.status==='Completed'||!!i.deliveredAt||!!i.directDelivery||!!i.manualDelivery||refsFor(i,rid).length>0;
  if(delivered)secured=true;
  if(i.customerId&&String(i.customerId)!==rid)throw Error('Different recipient. Review manually.');
  for(const r of refsFor(i,rid))refs.set(String(r.messageId),{chatId:rid,messageId:Number(r.messageId)});
  if(!i.stockId&&!i.stockProfileId){
   if((data.stocks||[]).some(s=>s.assignedOrderItemId===i.id||s.reservedForItemId===i.id||(s.profiles||[]).some(p=>p.assignedOrderItemId===i.id||p.reservedForItemId===i.id)))throw Error('Untracked stock assignment. Review manually.');
   continue;
  }
  const st=(data.stocks||[]).find(s=>String(s.id)===String(i.stockId));if(!st||sandbox.isRestoreLocked(st)||i.profileReleasedAt)throw Error('Stock changed. Review manually.');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(st.originalExpiry||'')))throw Error('Stock expiry unknown. Review manually.');
  if(st.lifecycleStatus==='Archived'||st.status==='Archived')throw Error('Archived stock requires manual review.');
  if(Boolean(i.vpnUnit)!==Boolean(st.vpnUnit))throw Error('Stock type changed. Review manually.');
  const p=i.vpnUnit?st:(st.profiles||[]).find(p=>String(p.id)===String(i.stockProfileId));
  if(!p||p.active===false||['Deleted','Inactive','Replaced'].includes(p.status)||p.testOrderId||p.assignedOrderItemId!==i.id||p.reservedForItemId&&p.reservedForItemId!==i.id||(!i.vpnUnit&&(String(p.customerId)!==rid||p.resellerId&&String(p.resellerId)!==rid)))throw Error('Stock ownership changed. Review manually.');
  const key=String(st.id)+'/'+String(p.id);if(seen.has(key))throw Error('Duplicate stock assignment.');seen.add(key);
  for(const r of refsFor(p,rid))refs.set(String(r.messageId),{chatId:rid,messageId:Number(r.messageId)});
  if(refsFor(p,rid).length)secured=true;
  assignments.push({itemId:i.id,stockId:st.id,profileId:i.vpnUnit?null:p.id,expired:st.originalExpiry<today||st.status==='Expired'||st.lifecycleStatus==='Expired'});
 }
 for(const r of refsFor(o,rid))refs.set(String(r.messageId),{chatId:rid,messageId:Number(r.messageId)});
 if(refs.size)secured=true;
 return {id:o.id,rid,product:o.product,amount:amount/100,dueBefore:due/100,dueAfter:(due-recognized)/100,secured,assignments,refs:[...refs.values()],items:items.map(i=>({id:i.id,status:i.status,price:i.price,deliveredAt:i.deliveredAt||null}))};
}
function apply(data,q,actor,today,accessRevoked){
 const current=quote(data,q.id,today);if(JSON.stringify(current)!==JSON.stringify(q))throw Error('Order or balance changed. Reopen and confirm again.');
 if(q.secured&&accessRevoked!==true)throw Error('Revoke prior access or reverse the external service first.');
 const o=data.orders.find(x=>x.id===q.id),now=new Date().toISOString(),snap=new Map();
 const remember=obj=>{if(!snap.has(obj))snap.set(obj,structuredClone(obj));};
 remember(o);
 // Keep the purchase record and its original price; a separate ledger credit reverses the debt.
 const entry={id:'CAN-'+randomUUID(),orderId:o.id,resellerId:q.rid,type:'ORDER_CANCELLATION',debit:0,credit:q.amount,balanceDelta:-q.amount,amount:q.amount,confirmedBy:String(actor),createdAt:now,note:'Admin cancel and restock'};
 const stocks=[];
 for(const a of q.assignments){
  const st=data.stocks.find(s=>s.id===a.stockId);remember(st);if(!stocks.includes(st))stocks.push(st);
  if(a.profileId===null){Object.assign(st,{assignedOrderItemId:null,reservedForItemId:null,testOrderId:null,status:a.expired?'Expired':'Available'});}
  else{const p=st.profiles.find(p=>p.id===a.profileId);p.history||=[];p.history.push({type:'ORDER_CANCELLED',orderId:o.id,endedAt:now});Object.assign(p,{customerId:null,customerLinked:false,customerName:'',resellerId:null,customerExpiry:null,extraDaysRequired:0,reservedForItemId:null,assignedOrderItemId:null,testOrderId:null,customerExpiryReminderSent:{},status:a.expired?'Expired':'Available',telegramMessages:[],linkedAt:null});const occupied=st.profiles.filter(p=>p.active!==false&&(p.customerId||p.customerLinked||p.assignedOrderItemId||p.reservedForItemId)).length;st.status=a.expired?'Expired':occupied>=domain.slotLimit(st.product)?'Fully Allocated':occupied?'Partially Allocated':'Available';}
  st.updatedAt=now;
 }
 for(const i of o.items){i.status='Cancelled';i.paymentStatus='Cancelled';i.profileReleasedAt=now;i.cancelledAt=now;i.telegramMessages=(i.telegramMessages||[]).filter(r=>r.kind!=='delivery');for(const k of ['accountEmail','accountPassword','profileName','pin','deliverySnapshot','directDelivery'])delete i[k];}
 o.telegramMessages=(o.telegramMessages||[]).filter(r=>r.kind!=='delivery');o.status='Cancelled';o.paymentStatus='Cancelled';o.updatedAt=now;o.cancellation={by:String(actor),at:now,amount:q.amount,ledgerId:entry.id,accessRevoked:!!accessRevoked,deliveryMessages:q.refs.map(r=>({...r,status:'Pending'}))};
 (data.ledger||=[]).push(entry);
 return {order:o,stocks,entry,rollback(){for(const [obj,old] of snap){for(const k of Object.keys(obj))delete obj[k];Object.assign(obj,old);}const n=data.ledger.indexOf(entry);if(n>=0)data.ledger.splice(n,1);}};
}
async function cleanMessages(order,telegram){
 const refs=order.cancellation?.deliveryMessages||[];
 for(const ref of refs){if(ref.status==='Deleted'||ref.status==='Redacted')continue;try{await telegram.deleteMessage(Number(ref.chatId),ref.messageId);ref.status='Deleted';continue;}catch(e){if(/message to delete not found/i.test(String(e.message))){ref.status='Deleted';continue;}}
  try{await telegram.callApi('editMessageText',{chat_id:Number(ref.chatId),message_id:ref.messageId,text:'ORDER CANCELLED · Account details removed.',reply_markup:{inline_keyboard:[]}});ref.status='Redacted';}catch(e){ref.status=/message is not modified/i.test(String(e.message))?'Redacted':'Failed';}
 }
 return {deleted:refs.filter(r=>r.status==='Deleted').length,redacted:refs.filter(r=>r.status==='Redacted').length,failed:refs.filter(r=>r.status==='Failed').length};
}
module.exports={quote,apply,cleanMessages};
