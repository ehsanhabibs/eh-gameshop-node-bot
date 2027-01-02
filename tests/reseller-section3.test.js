'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const domain=require('../lib/domain');

test('reseller multi-product cart creates parent and item IDs with one ledger debit and 30-minute SLA',()=>{
 const data={nextOrderId:12,resellers:{'12345':{id:'12345',active:true,creditAuthorized:true}},orders:[],ledger:[]};
 const order=domain.createResellerCartOrder(data,{resellerId:'12345',customerId:'67890',customerName:'Test Customer',lines:[{product:'Amazon Prime',quantity:2,priceEach:80,packageName:'1 Month',durationDays:30},{product:'VPN',quantity:1,priceEach:10,packageName:'7 Days',durationDays:7}]});
 assert.match(order.id,/^EHG-\d{4}$/);assert.equal(order.items.length,3);assert.equal(new Set(order.items.map(x=>x.id)).size,3);assert.equal(order.price,170);assert.equal(data.ledger.length,1);assert.equal(data.ledger[0].debit,170);assert.equal(order.slaMinutes,30);assert.ok(new Date(order.deliveryDueAt).getTime()-new Date(order.createdAt).getTime()>=29*60*1000);
});

test('reseller multi-product cart blocks credit unless Admin authorized',()=>{
 const data={nextOrderId:1,resellers:{'12345':{id:'12345',active:true}},orders:[],ledger:[]};
 assert.throws(()=>domain.createResellerCartOrder(data,{resellerId:'12345',lines:[{product:'VPN',quantity:1,priceEach:10}]}),/not authorized/);
 assert.equal(data.orders.length,0);assert.equal(data.ledger.length,0);
});

test('reseller multi-product cart rejects invalid quantities and excessive total item count',()=>{
 const data={nextOrderId:1,resellers:{'12345':{id:'12345',active:true,creditAuthorized:true}},orders:[],ledger:[]};
 assert.throws(()=>domain.createResellerCartOrder(data,{resellerId:'12345',lines:[{product:'VPN',quantity:21,priceEach:10}]}),/Invalid cart/);
 assert.equal(data.orders.length,0);
});

test('retry preparation skips completed items and only prepares undelivered items',()=>{
 const data={};const order={id:'EHG-1',resellerId:'12345',customerId:'67890',items:[{id:'EHG-1-01',product:'VPN',status:'Completed',customerId:'67890'},{id:'EHG-1-02',product:'VPN',status:'Awaiting Stock',customerId:'67890'}]};
 const stock={id:'STK-1',product:'VPN',originalExpiry:'2099-12-31',profiles:[{id:'p1',profile:'Main',active:true}]};
 const prepared=domain.prepareResellerAutoDelivery(data,order,[stock]);
 assert.equal(prepared.length,1);assert.equal(prepared[0].item.id,'EHG-1-02');assert.equal(order.items[0].status,'Completed');
});

test('reseller allocation uses FEFO and preserves requested duration on successful delivery',()=>{
 const order={id:'EHG-2',resellerId:'12345',customerId:'67890',items:[{id:'EHG-2-01',product:'VPN',durationDays:7,status:'Awaiting Stock',customerId:'67890'}]};
 const later={id:'STK-LATE',product:'VPN',originalExpiry:'2099-12-31',profiles:[{id:'late-p1',profile:'Main',active:true}]};
 const today=domain.todayKey();const soonerExpiry=new Date(Date.parse(today+'T00:00:00Z')+10*86400000).toISOString().slice(0,10);const sooner={id:'STK-SOON',product:'VPN',originalExpiry:soonerExpiry,profiles:[{id:'soon-p1',profile:'Main',active:true}]};
 const [prepared]=domain.prepareResellerAutoDelivery({},order,[later,sooner]);
 assert.equal(prepared.stock.id,'STK-SOON');
 const expiry=domain.markResellerDeliverySuccess(order,prepared.item,prepared.profile,prepared.stock);
 const expected=new Date(`${domain.todayKey()}T00:00:00+06:00`);expected.setDate(expected.getDate()+7);
 const expectedDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dhaka',year:'numeric',month:'2-digit',day:'2-digit'}).format(expected);
 assert.equal(expiry,expectedDay);assert.equal(prepared.item.status,'Completed');
});

test('retry preparation never reprocesses rejected or completed items',()=>{
 const order={id:'EHG-3',resellerId:'12345',customerId:'67890',items:[{id:'EHG-3-01',product:'VPN',status:'Completed'},{id:'EHG-3-02',product:'VPN',status:'Rejected'},{id:'EHG-3-03',product:'VPN',status:'Awaiting Stock'}]};
 const stock={id:'STK-3',product:'VPN',originalExpiry:'2099-12-31',profiles:[{id:'p1',profile:'Main',active:true}]};
 const prepared=domain.prepareResellerAutoDelivery({},order,[stock]);
 assert.deepEqual(prepared.map(x=>x.item.id),['EHG-3-03']);
});


test('reseller stock allocation recognizes an existing available profile even when all profile slots are created',()=>{
 const order={id:'EHG-AVAILABLE',resellerId:'12345',customerId:'99999',customerName:'Wrong External Recipient',items:[{id:'EHG-AVAILABLE-01',product:'Crunchyroll',durationDays:30,status:'Awaiting Stock',customerId:'99999',customerName:'Wrong External Recipient'}]};
 const stock={id:'CR-1',product:'Crunchyroll',originalExpiry:'2099-12-31',status:'Fully Allocated',profiles:[
  {id:'p1',profile:'P1',active:true,customerId:'11111',customerExpiry:'2099-01-01'},
  {id:'p2',profile:'P2',active:true,customerId:'11112',customerExpiry:'2099-01-01'},
  {id:'p3',profile:'P3',active:true,customerId:'11113',customerExpiry:'2099-01-01'},
  {id:'p4',profile:'P4',active:true,customerId:'11114',customerExpiry:'2099-01-01'},
  {id:'p5',profile:'P5',active:true,customerId:null,customerExpiry:null,status:'Available'}
 ]};
 const [prepared]=domain.prepareResellerAutoDelivery({resellers:{'12345':{name:'My Reseller'}}},order,[stock]);
 assert.ok(prepared);
 assert.equal(prepared.profile.id,'p5');
 assert.equal(prepared.recipient,'12345');
 assert.equal(prepared.profile.customerId,'12345');
 assert.equal(prepared.profile.customerName,'My Reseller');
 assert.equal(prepared.item.customerId,'12345');
});

test('reseller cart recipient is always the reseller, never a supplied end-customer UID',()=>{
 const data={resellers:{'12345':{id:'12345',name:'Reseller Name',active:true,creditAuthorized:true}},orders:[],ledger:[]};
 const order=domain.createResellerCartOrder(data,{resellerId:'12345',customerId:'67890',customerName:'End Customer',lines:[{product:'Crunchyroll',quantity:1,priceEach:50,durationDays:30}]});
 assert.equal(order.customerId,'12345');
 assert.equal(order.customerName,'Reseller Name');
 assert.equal(order.items[0].customerId,'12345');
 assert.equal(order.items[0].customerName,'Reseller Name');
});


test('Telegram reseller auto delivery sends the Rich Message to the prepared reseller recipient',()=>{
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','index.js'),'utf8');
 assert.match(source,/sendPreviewMessage\(recipient,rendered\)/);
 assert.doesNotMatch(source,/sendPreviewMessage\(resellerRecipient,rendered\)/);
 assert.match(source,/assign:\(o,i,st,p\)=>assignFulfillment\(o,i,st,p,'auto-restock'\)/);
 assert.match(source,/deliver:\(o,i\)=>deliverFulfillment\(o,i,'auto-restock'\)/);
 assert.match(source,/recipient=customerDelivery\.recipient\(o,item\)/);
 const queue=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','lib','restock-fulfillment.js'),'utf8');
 assert.match(queue,/delivery\.recipient\(order,item\)===String\(order\.resellerId\)/);
});

test('Telegram reseller shop contains four equal-style product choices and YouTube Family quantity/email flow',()=>{
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','reseller-system.js'),'utf8');
 const grid=require('../lib/reseller-store-ui').productGrid();
 for(const [id,label] of [['0','Prime⤸Video'],['1','֎ Crunchyroll'],['2','⎚ YouTube'],['3','⚿ VPN']]){
  assert.ok(grid.includes('data="rs:cat:'+id+'"'));assert.ok(grid.includes(label));
 }
 assert.doesNotMatch(grid,/style=/);
 assert.match(source,/rs:youtube:family/);
 assert.match(source,/rs:youtube:individual/);
 assert.match(source,/ytqty:\(\?:plus\|minus\)/);
 assert.match(source,/f\.quantity=Math\.max\(1,Math\.min\(10/);
 assert.match(source,/youtubeFamilyEmails/);
 assert.match(source,/submitYoutubeRequest/);
});


test('YouTube reseller requests have Telegram Admin review and reseller status history paths',()=>{
 const server=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','index.js'),'utf8');
 const reseller=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','reseller-system.js'),'utf8');
 assert.match(server,/bot\.command\('youtube'/);
 assert.match(server,/ytadm:item:/);
 assert.match(server,/ya:s:/);
 assert.match(server,/notifyYoutubeRequestOwner\(parent\)/);
 assert.match(reseller,/rs:ytrequests/);
 assert.match(reseller,/STATUS TIMELINE/);
});

test('YouTube type chooser keeps Individual on the left and Family on the right with compact email submission',()=>{
 const source=require('node:fs').readFileSync(require.resolve('../reseller-system'),'utf8');
 const rows=source.match(/<tg-button-row><tg-button[^>]+data="rs:youtube:individual"[^>]*>[^<]+<\/tg-button><tg-button[^>]+data="rs:youtube:family"[^>]*>[^<]+<\/tg-button><\/tg-button-row>/g);
 assert.equal(rows?.length,2);
 assert.match(source,/<b>✉️ SUBMIT EMAILS<\/b>/);
 assert.match(source,/↓ Press Telegram’s Send button/);
 assert.match(source,/Press Telegram’s Send button to place your order/);
 assert.match(source,/if\(action==='youtube:family'\)\{f\.mode='youtubeFamilyEmails'/);
 assert.match(source,/youtubeFamilyEntryHtml\(f\)/);
 assert.doesNotMatch(source,/data="rs:yt:emails">/);
 assert.ok((source.match(/<p><tg-button type="callback_data" data="rs:shop" style="link">← BACK TO PRODUCTS<\/tg-button><\/p>/g)||[]).length>=2);
 assert.doesNotMatch(source,/CONTINUE · ENTER EMAILS/);
});

test('YouTube price is compact text and standalone reseller back navigation is inline',()=>{
 const source=require('node:fs').readFileSync(require.resolve('../reseller-system'),'utf8');
 const chooser=source.match(/Choose the service type\.<\/p><p>Unit price · <b>[^<]+<\/b><\/p>/g);
 assert.equal(chooser?.length,2);
 assert.match(source,/<p><tg-button[^>]+style="link"[^>]*>← BACK TO DIRECTORY<\/tg-button><\/p>/);
 assert.match(source,/<tg-button-row><tg-button[^>]+style="success"[^>]*>CONFIRM ORDER<\/tg-button><\/tg-button-row>/);
});

test('YouTube request list and details offer compact refresh using existing authorized routes',()=>{
 const source=require('node:fs').readFileSync(require.resolve('../reseller-system'),'utf8');
 assert.match(source,/data="rs:ytrequests" style="link">↻ Refresh<\/tg-button>/);
 assert.match(source,/data="rs:ytrequest:\$\{safe\(request\.id\)\}" style="link">↻ Refresh<\/tg-button>/);
 assert.match(source,/data="rs:ytrequests" style="link">← Back<\/tg-button>/);
});

test('financial reports preserve anchors, live statement pagination and authorized stock navigation',()=>{
 const source=require('node:fs').readFileSync(require.resolve('../reseller-system'),'utf8');
 const server=require('node:fs').readFileSync(require.resolve('../index'),'utf8');
 // Purchase report and order history still use native anchors.
 for(const name of ['purchase-top','purchase-today','purchase-month','orders-top']){assert.ok(source.includes('name="'+name+'"'));assert.ok(source.includes('href="#'+name+'"'));}
 // Account statement now uses authorized, paginated Rich Message navigation.
 const statementSource=require('node:fs').readFileSync(require.resolve('../lib/live-account-statement'),'utf8');
 assert.ok(source.includes("return showLiveStatement(ctx,rid);"));
 assert.ok(source.includes("if(!statementAllowed(ctx,rid))"));
 assert.ok(source.includes("liveStatement.render(view"));
 assert.ok(statementSource.includes("st:v:"));
 assert.ok(statementSource.includes("action('noop')"));
 const statement=require('../lib/live-account-statement');
 const rid='123456789', other='987654321', at='2026-12-17T03:00:00Z';
 const data={resellers:{[rid]:{name:'Test Store',active:true}},orders:[{id:'EHG-TEST1',resellerId:rid,product:'Amazon Prime',price:80,status:'Completed',createdAt:at,items:[{product:'Amazon Prime',packageName:'1 Month',status:'Completed',deliveredAt:at,deliverySnapshot:{accountEmail:'demo@example.test',accountPassword:'DEMO-ONLY'}}]},{id:'EHG-TEST2',resellerId:rid,product:'Crunchyroll',price:50,status:'Processing',createdAt:at,items:[{product:'Crunchyroll',status:'Processing',accountPassword:'NOT-DELIVERED'}]}],ledger:[{id:'L1',resellerId:rid,orderId:'EHG-TEST1',type:'SALE_DUE',debit:80,createdAt:at},{id:'L2',resellerId:rid,orderId:'EHG-TEST2',type:'SALE_DUE',debit:50,createdAt:at},{id:'L3',resellerId:rid,type:'FULL_SETTLEMENT',credit:150,createdAt:at},{id:'L4',resellerId:other,type:'SALE_DUE',debit:999,createdAt:at}]};
 const before=JSON.stringify(data), view=statement.view(data,rid,'a',0,'',new Date(at)), html=statement.render(view,'DemoBot');
 assert.equal(view.due,-70);
 assert.equal(view.rows.length,3);
 assert.equal(view.summary.daily.sales,130);
 assert.ok(html.includes('Advance Balance'));
 assert.ok(html.includes('Amazon Prime'));
 assert.ok(html.includes('Crunchyroll'));
 assert.ok(html.includes('<sup><b>TODAY · 17 Dᴇᴄ 2026</b></sup>'));
 assert.ok(html.includes('align="center" valign="middle"><sup>2 ᴏʀᴅᴇʀꜱ</sup>'));
 assert.ok(html.includes('<sup>01 / 01</sup>'));
 assert.ok(html.includes('style="success"'));
 assert.ok(html.includes('st:noop:'));
 assert.equal(statement.view(data,rid,'p',0,'',new Date(at)).count,2);
 assert.equal(statement.view(data,rid,'m',0,'',new Date(at)).count,1);
 assert.equal(statement.view(data,rid,'a',0,'EHG-TEST2',new Date(at)).count,1);
 assert.ok(statement.detail(view,view.rows[0].key).includes('DEMO-ONLY'));
 assert.ok(!statement.detail(view,view.rows[1].key).includes('NOT-DELIVERED'));
 assert.equal(JSON.stringify(data),before);

 assert.ok(source.includes('resellerOrdersHtml(id,Number(ctx.match[1]))'));
 assert.ok(source.includes('<blockquote expandable><table compact>'));
 assert.ok(source.includes('resellerPurchaseReportHtml(id)'));
 assert.ok(source.includes('모 ᴘᴏᴡᴇʀᴇᴅ ʙʏ EH360BOT'));
 assert.ok(html.includes('모 ᴘᴏᴡᴇʀᴇᴅ ʙʏ EH360BOT'));
 assert.match(view.rows[2].reference,/^PAY-[A-F0-9]{8}$/);
 const receipt=statement.detail(view,view.rows[2].key);
 for(const label of ['Previous Due','Payment Received','Remaining Due','Advance Balance'])assert.ok(receipt.includes(label));
 assert.ok(!html.includes('Due settlement'));
 const oldPayment={...data.ledger[2],createdAt:'2026-12-16T03:00:00Z'};
 const historic=statement.render(statement.view({...data,ledger:[oldPayment]},rid,'a',0,'',new Date(at)),'DemoBot');
 assert.ok(!historic.includes('0 ᴏʀᴅᴇʀꜱ'));
 assert.match(source,/data="rs:sales">↻ Refresh/);
 const block=server.slice(server.indexOf('function stockCompactPreviewHtml'),server.indexOf('async function editStockRichScreen'));
 assert.ok(block.includes('data="stock_jump:'));
 assert.ok(block.includes("jump('available','Available ↓')"));
 assert.ok(block.includes("jump('expired','Expired ↓')"));
 assert.ok(block.includes("jump('bottom','↓ Bottom')"));
 assert.ok(block.includes("jump('top','↑ Top')"));
 assert.ok(block.includes('all.slice(-8)'));assert.ok(block.includes('all.slice(0,8)'));assert.ok(block.includes("jump('all','All accounts')"));
 assert.doesNotMatch(block,/Full accounts|href="#stock-/);
 assert.ok(server.includes('stock_jump:(all|top|bottom|available|expired)'));
 assert.ok(server.includes('stockCompactPreviewHtml(product,null,section)'));
});
