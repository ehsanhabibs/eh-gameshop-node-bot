'use strict';
const cash=x=>Number(x||0);
const orderKey=x=>String(x||'').trim().toUpperCase();
const live=x=>!x.isTest;
function resellerLedger(data,id,{effective=false}={}){
 const rid=String(id);let balance=0;
 const source=effective?require('./delivery-due').effectiveRows(data,rid):(data.ledger||[]).filter(x=>live(x)&&String(x.resellerId)===rid);
 const rows=source.map(x=>{
  const debit=cash(x.debit),credit=cash(x.credit);balance+=debit-credit;
  return {id:String(x.id||''),orderId:String(x.orderId||''),type:String(x.type||'Entry'),at:x.createdAt||null,debit,credit,balance};
 });
 return {rid,rows,due:balance,debit:rows.reduce((n,x)=>n+x.debit,0),credit:rows.reduce((n,x)=>n+x.credit,0)};
}
function orderLedger(data,input){
 const key=orderKey(input);if(!/^[A-Z0-9][A-Z0-9-]{0,63}$/.test(key))return null;
 const orders=[...(data.orders||[]),...(data.youtubeRequests||[])].filter(o=>orderKey(o.id)===key&&!o.isTest&&!o.sandbox);
 const owners=new Set(orders.map(o=>String(o.resellerId||'')).filter(Boolean));
 for(const row of data.ledger||[])if(live(row)&&orderKey(row.orderId)===key&&row.resellerId)owners.add(String(row.resellerId));
 if(owners.size!==1||orders.length>1)return null;
 const rid=[...owners][0],account=resellerLedger(data,rid),rows=account.rows.filter(x=>orderKey(x.orderId)===key),order=orders[0];
 const debit=rows.reduce((n,x)=>n+x.debit,0),credit=rows.reduce((n,x)=>n+x.credit,0);
 const cancellationCredit=rows.filter(x=>['ORDER_CANCELLATION','SALE_REFUND'].includes(x.type)).reduce((n,x)=>n+x.credit,0);
 const statuses=[...new Set((data.youtubeFamilyInvites||[]).filter(j=>orderKey(j.orderId)===key&&j.source!=='sandbox_live').map(j=>String(j.state||'unknown')))];
 return {id:key,rid,product:order?.product||order?.productName||'Not available',status:order?.status||'Order record unavailable',rows,debit,credit,net:debit-credit,cancellationCredit,due:account.due,invitationStatuses:statuses};
}
function statementPage(rows,filter='all',page=0,size=6){
 const matching=rows.filter(r=>filter==='debit'?r.debit>0:filter==='credit'?r.credit>0:true).slice().reverse();
 const pages=Math.max(1,Math.ceil(matching.length/size)),index=Math.min(pages-1,Math.max(0,Number.isSafeInteger(page)?page:0));
 return {page:index,pages,count:matching.length,rows:matching.slice(index*size,(index+1)*size)};
}
module.exports={resellerLedger,orderLedger,statementPage};
