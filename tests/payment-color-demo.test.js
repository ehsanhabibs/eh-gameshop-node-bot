'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {paymentDiffCard,paymentWidgetHtml,sendPaymentWidget}=require('../lib/v1216-corrections');
const {validateWidget}=require('../lib/widget-demo');
const n={bKash:'01700000000',Nagad:'01800000000',Rocket:'019000000000'};
test('Diff test only copies the specific number and leaves numbers out of code blocks',()=>{
 const h=paymentDiffCard(n);
 assert.deepEqual([...h.matchAll(/type="copy_text" text="([^"]+)">([^<]+)</g)].map(x=>[x[1],x[2]]),Object.values(n).map(v=>[v,v]));
 for(const x of h.matchAll(/<pre>[\s\S]*?<\/pre>/g))for(const v of Object.values(n))assert.ok(!x[0].includes(v));
 assert.ok(h.includes('language-diff'));assert.ok(h.includes('language-json'));
});
test('Widget fits limits and number tap copies just that number without a server request',()=>{
 assert.ok(validateWidget(paymentWidgetHtml).compressed<=4096);
 const nodes=()=>({childNodes:[],appendChild(x){this.childNodes.push(x)},addEventListener(k,f){this[k]=f}});
 const root=nodes(),copied=[],T={publicData:JSON.stringify(n),copyText(v){copied.push(v)}};
 const js=paymentWidgetHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
 new Function('TelegramWidget','document',js)(T,{getElementById:()=>root,createElement:()=>nodes()});
 assert.equal(root.childNodes.length,3);
 for(const card of root.childNodes)card.childNodes[1].click();
 assert.deepEqual(copied,Object.values(n));
});
test('Widget sends only payment method data, no queries, and retains fallback',async()=>{
 const calls=[],ctx={chat:{id:42},telegram:{callApi:async(...a)=>{calls.push(a);return {message_id:1}}},reply:async(...a)=>{calls.push(a)}};
 await sendPaymentWidget(ctx,n);
 assert.equal(calls[0][0],'sendWidget');assert.deepEqual(JSON.parse(calls[0][1].public_data),n);assert.equal(calls[0][1].allow_queries,false);
 ctx.telegram.callApi=async(m)=>{if(m==='sendWidget')throw Error('unsupported');calls.push([m]);};
 await sendPaymentWidget(ctx,n);assert.equal(calls.at(-1)[0],'sendRichMessage');
});
