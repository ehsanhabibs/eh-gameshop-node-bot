'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('profile entry excludes pending mutation targets for the authorized stock and email',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../lib/crunchyroll-stock.js'),'utf8');
 const start=source.indexOf('response.avoidProfiles ='),end=source.indexOf('return res.json(response);',start);
 assert.ok(start>0&&end>start);
 const compute=new Function('jobs','stock','normalized','response',source.slice(start,end)+'\nreturn response.avoidProfiles;');
 const stock={id:'STK-0003',email:'sample@example.test'};
 const same={stockId:stock.id,email:stock.email,status:'queued',mode:'remove-live',targets:[{oldName:'Old',liveName:'Current'}]};
 const jobs=()=>({a:same,b:{...same,status:'cancelled',targets:[{oldName:'Canceled'}]},c:{...same,stockId:'STK-0004',targets:[{oldName:'Different'}]},d:{...same,email:'other@example.test',targets:[{oldName:'Other'}]},e:{...same,mode:'add-live',targets:[{oldName:'Add'}]}});
 assert.deepEqual(compute(jobs,stock,s=>s.toLowerCase(),{}),['Current','Old']);
});
