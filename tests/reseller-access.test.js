'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),a=require('../lib/reseller-access');
test('effective reseller role requires both registration active and credit on',()=>{
 const data={resellers:{a:{active:true,creditAuthorized:true},b:{active:true,creditAuthorized:false},c:{active:false,creditAuthorized:true},d:{active:true}}};
 assert.equal(a.role(data,'a'),'reseller');for(const id of ['b','c','d','unknown'])assert.equal(a.role(data,id),'customer');
 assert.equal(a.role(data,'c',true),'admin');assert.equal(data.resellers.b.active,true);
});
