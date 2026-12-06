'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),v=require('../lib/reseller-finance-view');
const row=n=>({name:'A < B '+n,due:150,daily:{sales:70,products:[{product:'Prime',quantity:1,amount:70}]},monthly:{sales:200,orders:3}});
test('Three separate quote sections per page, compact product summary and accurate totals',()=>{
 const rows=Array.from({length:5},(_,i)=>row(i));const p=v.renderPage(rows,'04 Dec 2026',0);
 assert.equal(p.list.length,3);assert.equal(p.pages,2);assert.equal((p.html.match(/<blockquote>/g)||[]).length,3);assert.match(p.html,/A &lt; B/);assert.match(p.html,/৳750/);assert.match(p.html,/Prime ×1/);assert.equal(v.renderPage(rows,'04 Dec 2026',1).list.length,2);
});
test('Long product list is paginated without losing total',()=>{const r=row(1);r.daily.products=Array.from({length:20},(_,i)=>({product:'Product '+i,quantity:1,amount:10}));const html=v.resellerBlock(r);assert.match(html,/\+15 more products/);assert.equal(v.productLines(r.daily.products,5,12).length,12);});

test('daily due and receipts are displayed separately from lifetime balance',()=>{const r=row(1);r.daily.orders=2;r.daily.newDue=70;r.daily.received=20;const html=v.resellerBlock(r);assert.match(html,/Today · 2 orders/);assert.match(html,/New due today · <b>৳70/);assert.match(html,/Received today · ৳20/);assert.match(html,/Total outstanding · ৳150/);});
