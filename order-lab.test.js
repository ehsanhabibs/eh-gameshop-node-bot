'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createFlow,CUSTOMER,ADMIN}=require('./order-lab');
const {validateWidget}=require('./lab');
test('connected widgets fit limits and compile',()=>{for(const html of [CUSTOMER,ADMIN]){validateWidget(html);new Function(html.split('<script>')[1].split('</script>')[0]);}});
test('customer authorization, validated totals, duplicate protection, admin transitions, isolation and synchronization',async()=>{
 const calls=[];let mid=0;const api=async(method,body)=>{calls.push({method,body});if(method==='sendWidget')return {message_id:++mid};return {};};
 const h=createFlow(api,new Set(['10001']),validateWidget);
 const msg=(id,text)=>h({message:{chat:{id:Number(id),type:'private'},from:{id:Number(id)},text}});
 const query=async(id,mid,data)=>{await h({widget_query:{id:'q',chat:{id:Number(id),type:'private'},from:{id:Number(id)},message_id:mid,data}});return JSON.parse(calls.filter(x=>x.method==='answerWidgetQuery').at(-1).body.data)};
 await msg('10002','/customerlab');assert.equal(mid,0);await msg('10002','/laballow 10002');assert.equal(mid,0);
 await msg('10001','/laballow 10002');await msg('10001','/laballow 10003');await msg('10002','/customerlab');await msg('10001','/adminlab');await msg('10003','/customerlab');assert.equal(mid,3);
 assert.equal((await query('10002',1,'buy:4:0:2:0:abc')).ok,false);
 let a=await query('10002',1,'buy:3:0:2:1:abc');assert.equal(a.ok,true);assert.equal(a.state.rows[0].t,300);const id=a.state.rows[0].id;
 a=await query('10002',1,'buy:3:0:2:1:abc');assert.equal(a.state.total,1);
 assert.equal((await query('10003',3,'refresh')).state.total,0);
 assert.equal((await query('10002',1,'verify:'+id)).ok,false);
 assert.equal((await query('10001',2,'deliver:'+id)).ok,false);
 assert.equal((await query('10001',2,'verify:'+id)).state.rows[0].s,'Verified');
 assert.equal((await query('10001',2,'deliver:'+id)).state.rows[0].s,'Delivered');
 assert.equal((await query('10002',1,'refresh')).state.rows[0].s,'Delivered');
 assert.ok(calls.some(x=>x.method==='editMessageWidgetData'&&x.body.chat_id===10002));
 assert.equal((await query('10002',2,'refresh')).ok,false);
 for(const l of [0,1]){const y=await query('10002',1,'buy:0:'+l+':2:0:yt'+l);assert.equal(y.ok,true);assert.equal(y.state.rows[0].t,100);assert.equal(y.state.rows[0].l,l);assert.match(y.state.h,l===0?/Family Invite/:/Individual/);}
 assert.equal((await query('10002',1,'buy:0:2:1:0:invalid')).ok,false);
 for(const {body} of calls){for(const key of ['chat_data','public_data','data'])if(typeof body[key]==='string')assert.ok(Buffer.byteLength(body[key])<=1024,key+' exceeds limit');}
});
