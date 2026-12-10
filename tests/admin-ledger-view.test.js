'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {resellerLedger,orderLedger,statementPage}=require('../lib/admin-ledger-view');
const sample=()=>({youtubeRequests:[{id:'YT-EXAMPLE',resellerId:'123',product:'YouTube Premium',status:'Cancelled'}],youtubeFamilyInvites:[{orderId:'YT-EXAMPLE',state:'cancelled'}],ledger:[
 {id:'L1',resellerId:'123',orderId:'OTHER',type:'SALE_DUE',debit:300},
 {id:'L2',resellerId:'123',orderId:'YT-EXAMPLE',type:'SALE_DUE',debit:50},
 {id:'L3',resellerId:'123',orderId:'YT-EXAMPLE',type:'ORDER_CANCELLATION',credit:50},
 {id:'L4',resellerId:'123',type:'SALE_DUE',debit:900,isTest:true},
 {id:'L5',resellerId:'999',type:'SALE_DUE',debit:700}
]});
test('order ledger shows recorded debit, credit, remaining balance and separate invitation status without writing',()=>{
 const data=sample(),before=JSON.stringify(data),v=orderLedger(data,'yt-example');
 assert.equal(v.debit,50);assert.equal(v.credit,50);assert.equal(v.cancellationCredit,50);assert.equal(v.net,0);assert.equal(v.due,300);
 assert.deepEqual(v.invitationStatuses,['cancelled']);assert.equal(JSON.stringify(data),before);
 assert.deepEqual(resellerLedger(data,'123').rows.map(r=>r.balance),[300,350,300]);
});
test('cancelled status alone is not a refund; account-wide payments do not become order credits',()=>{
 const data=sample();data.ledger.splice(2,1);data.ledger.push({resellerId:'123',type:'PAYMENT',credit:50});
 const v=orderLedger(data,'YT-EXAMPLE');assert.equal(v.credit,0);assert.equal(v.cancellationCredit,0);assert.equal(v.net,50);assert.equal(v.due,300);
});
test('filters retain full-ledger running balance and paginate newest first',()=>{
 const rows=resellerLedger(sample(),'123').rows;
 assert.deepEqual(statementPage(rows,'credit').rows.map(x=>x.balance),[300]);
 assert.deepEqual(statementPage(rows,'debit',1,1).rows.map(x=>x.id),['L1']);
 assert.equal(statementPage(rows,'all',100,1).page,2);
});
test('ambiguous ownership and test-only orders are not disclosed as a real order',()=>{
 const data=sample();data.ledger.push({resellerId:'999',orderId:'YT-EXAMPLE',debit:50});
 assert.equal(orderLedger(data,'YT-EXAMPLE'),null);
 assert.equal(orderLedger({youtubeRequests:[{id:'T1',resellerId:'123',isTest:true}],ledger:[{resellerId:'123',orderId:'T1',debit:1,isTest:true}]},'T1'),null);
});
test('both viewer entry points require private admin and do not invoke persistence',()=>{
 const s=fs.readFileSync(path.join(__dirname,'../reseller-system.js'),'utf8');
 const part=s.slice(s.indexOf('  function ledgerDate('),s.indexOf('  bot.action(/^rf:orders:'));
 assert.match(part,/bot\.action\(\/\^al:view:[\s\S]+?if\(!await financeAdmin\(ctx\)\)return/);
 assert.match(part,/bot\.command\('ledger',async ctx=>\{\s*if\(!await financeAdmin\(ctx\)\)return/);
 assert.match(s,/financeAdmin=async ctx=>ctx\.chat\?\.type==='private'&&await adminOnly\(ctx\)/);
 assert.doesNotMatch(part,/saveData\(|data\.ledger\s*=/);
});
