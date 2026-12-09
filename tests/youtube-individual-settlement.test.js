'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {settleVerifiedFailure}=require('../lib/youtube-individual-settlement');
function fixture(){
 const order={id:'YT1234',type:'individual',resellerId:'1',customerId:'1',source:'reseller_telegram',price:75,unitPrice:75,status:'Pending Review',items:[{id:'YTI-1',status:'Pending Review'}]};
 const data={resellers:{'1':{active:true,creditAuthorized:true}},ledger:[{orderId:order.id,resellerId:'1',type:'SALE_DUE',debit:75,credit:0}]};
 return {order,data};
}
test('refund reverses original due once at actual order price',()=>{
 const {order,data}=fixture();
 const result=settleVerifiedFailure(data,order,'admin');
 assert.equal(result.refund.credit,75);
 assert.equal(order.status,'Cancelled');
 assert.equal(data.ledger.reduce((sum,l)=>sum+l.debit-l.credit,0),0);
 assert.throws(()=>settleVerifiedFailure(data,order,'admin'),/already/);
});
test('rollback restores order and ledger',()=>{
 const {order,data}=fixture();
 const before=structuredClone({order,data});
 settleVerifiedFailure(data,order,'admin').rollback();
 assert.deepEqual({order,data},before);
});
test('completed or unverified orders cannot be automatically settled',()=>{
 const {order,data}=fixture();
 order.items[0].status='Completed';
 assert.throws(()=>settleVerifiedFailure(data,order,'admin'),/Terminal/);
 order.items[0].status='Hold';
 data.ledger=[];
 assert.throws(()=>settleVerifiedFailure(data,order,'admin'),/verified/);
});
