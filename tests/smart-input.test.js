'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {extractField,extractAccount}=require('../lib/smart-input');
test('context-specific pasted labels yield only the expected value',()=>{
 const receipt='Payment completed\nAmount: ৳500.00\nTransaction ID: AbC123456\nBalance: 2000';
 assert.equal(extractField('transaction',receipt),'ABC123456');
 assert.equal(extractField('amount',receipt),'500.00');
 assert.equal(extractField('transaction','ABC123456'),'ABC123456');
 assert.equal(extractField('stock','STOCK CENTER\nStock ID: stk-0014\nOther details'),'STK-0014');
 assert.equal(extractField('order','Order ID: EHG-7K4P9Q2M\nStatus: Pending'),'EHG-7K4P9Q2M');
 assert.equal(extractField('email','Email: test@example.test\nProduct: Prime'),'test@example.test');
 assert.equal(extractField('date','Customer Expiry Date: 2027-01-01'),'2027-01-01');
});
test('ambiguous, malformed and unlabeled multiline inputs fail closed',()=>{
 assert.equal(extractField('transaction','TrxID: ABC123\nTransaction ID: XYZ456'),null);
 assert.equal(extractField('transaction','TrxID: ABC123\nTrxID: ABC123'), 'ABC123');
 assert.equal(extractField('transaction','Amount 123456\nBalance 456789'),null);
 assert.equal(extractField('transaction','TrxID: ABC123\nTrxID: bad value'),null);
 assert.equal(extractAccount('Stock ID: STK-0003\nEmail: x@example.test'),null);
 assert.equal(extractAccount('Stock ID: STK-0003\nStatus: Active'),'STK-0003');
 assert.equal(extractField('amount','Amount: 1,000\nAmount: 1000'),'1000');
});
