'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {findOrders}=require('../lib/reseller-login-support');
test('login support lookup requires an active reseller, exact account email and delivered unexpired item',()=>{
 const item={accountEmail:'demo@example.com',status:'Completed',customerExpiry:'2027-01-01'};
 const own={id:'EHG-1',resellerId:'1',status:'Completed',items:[item]};
 const data={resellers:{'1':{active:true},'2':{active:true}},orders:[own,{...own,id:'EHG-2',resellerId:'2'},{...own,id:'EHG-3',isTest:true},{...own,id:'EHG-4',status:'Cancelled'},{...own,id:'EHG-5',items:[{...item,profileReleasedAt:'2026-01-01'}]},{...own,id:'EHG-6',items:[{...item,customerExpiry:'2026-01-01'}]}]};
 const find=(id,email)=>findOrders(data,id,email,'2026-12-21').map(o=>o.id);
 assert.deepEqual(find('1',' DEMO@example.com '),['EHG-1']);
 assert.deepEqual(find('1','demo'),[]);
 assert.deepEqual(find('2','demo@example.com'),['EHG-2']);
 data.resellers['1'].active=false;assert.deepEqual(find('1','demo@example.com'),[]);
});
