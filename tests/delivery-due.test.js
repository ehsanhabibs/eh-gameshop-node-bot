'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),due=require('../lib/delivery-due');
test('pending and partial delivery recognize only delivered value without mutating authorization ledger',()=>{
 const d={orders:[{id:'A',resellerId:'1',status:'Pending',price:100,items:[{status:'Pending',price:100}]},{id:'B',resellerId:'1',status:'Partial',price:100,items:[{status:'Completed',price:50},{status:'Pending',price:50}]}],ledger:[{resellerId:'1',orderId:'A',type:'SALE_DUE',debit:100},{resellerId:'1',orderId:'B',type:'SALE_DUE',debit:100},{resellerId:'1',type:'PARTIAL_SETTLEMENT',credit:20}]};
 const before=JSON.stringify(d);assert.equal(due.balance(d,'1'),30);assert.equal(JSON.stringify(d),before);
 d.orders[0].items[0].status='Completed';d.orders[0].status='Completed';assert.equal(due.balance(d,'1'),130);
 d.orders[0].status='Cancelled';d.ledger.push({resellerId:'1',orderId:'A',type:'ORDER_CANCELLATION',credit:100});assert.equal(due.balance(d,'1'),30);
});
