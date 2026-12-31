'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),d=require('../lib/direct-delivery');
test('VPN uses exact whole stock unit with enough validity, no profile; code delivery has copy button',()=>{
 const item={id:'I1',product:'VPN · NordVPN · 7 Days',durationDays:7,packageName:'7 Days'},o={id:'EHG-1234',isTest:true};
 const st={id:'S1',product:item.product,vpnUnit:true,status:'Available',originalExpiry:'2026-12-15',credentialType:'code',activationCode:'TEST-CODE',profiles:[]};
 const short={...st,id:'S2',originalExpiry:'2026-12-05'};
 const p=d.prepare({stocks:[short,st]},o,item,'2026-12-04');assert.equal(p.st.id,'S1');d.complete(o,item,p.payload,'2026-12-04',st);
 assert.equal(st.status,'Sold');assert.equal(st.profiles.length,0);assert.equal(item.customerExpiry,'2026-12-11');assert.equal(item.status,'Completed');
 const view=d.render(o,item);assert.equal(view.options.reply_markup.inline_keyboard[0][0].copy_text.text,'TEST-CODE');assert.doesNotMatch(view.text,/Profile|PIN/);
});
test('Netflix link replacement preserves expiry and order price',()=>{
 const o={id:'EHG-1234',price:150},i={product:'Netflix',durationDays:30};d.complete(o,i,d.credentials('link',{link:'https://example.com/one'}),'2026-12-04');const expiry=i.customerExpiry;
 d.complete(o,i,d.credentials('link',{link:'https://example.com/two'}),'2026-12-10');assert.equal(i.customerExpiry,expiry);assert.equal(o.price,150);assert.equal(d.render(o,i).options.reply_markup.inline_keyboard[0][0].copy_text.text,'https://example.com/two');assert.throws(()=>d.credentials('link',{link:'http://example.com'}));
});

test('long Netflix link gets an exact link-only copy code block and day-first date',()=>{
 const link='https://example.com/demo?token='+'x'.repeat(300)+'&next=1';
 const o={id:'EHG-1368'},i={product:'Netflix',durationDays:30,customerExpiry:'2027-01-03',directDelivery:{type:'link',link}};
 const view=d.render(o,i);
 assert.ok(view.text.includes('Valid until:</b> 03 Jan 2027'));
 assert.equal(view.options.reply_markup.inline_keyboard.length,0);
 const body=view.text.match(/<pre><code class="language-text">([\s\S]*?)<\/code><\/pre>/)[1];
 assert.equal(body,link.replace('&','&amp;'));
 assert.doesNotMatch(view.text,/Long-press|2027-01-03/);
});

test('Manual delivery queue excludes closed, delivered, sandbox, held and uncertain orders',()=>{const order={id:'O1',resellerId:'123',status:'Awaiting Stock',paymentStatus:'Due'},item={product:'Surfshark VPN',status:'Manual Delivery',paymentStatus:'Due'};assert.equal(d.manualEligible({},order,item),true);for(const patch of [{status:'Cancelled'},{status:'Completed'},{adminHold:{}},{isTest:true},{sandbox:true}])assert.equal(d.manualEligible({},{...order,...patch},item),false);for(const patch of [{status:'Completed'},{status:'Refunded'},{deliveryAttempt:{}},{stockId:'STK-1'},{deliveredAt:'2026-12-31'}])assert.equal(d.manualEligible({},order,{...item,...patch}),false);const delivered={product:'Netflix',status:'Completed',directDelivery:{type:'link'}};assert.equal(d.manualEligible({},order,delivered),false);assert.equal(d.manualEligible({},{...order,status:'Completed'},delivered,{replacement:true}),true);});
