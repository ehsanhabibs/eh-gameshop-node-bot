'use strict';
// Only remove unambiguous list formatting; never infer an arbitrary target.
const stripListPrefix=value=>String(value).trim().replace(/^(?:[1-5][.)·]|[-•])\s+/u,'').trim();
function extractProfileInput(input){
 let value=String(input||'').trim();
 // A full copied bot prompt has a dedicated, terminal example block.
 const marker=/^EXAMPLE \(edit before sending\)\s*$/m;
 if(/^(?:SET PROFILE NAME & PIN|MANAGE PROFILE PIN|REMOVE PROFILE PIN|CREATE PROFILES)\s*$/m.test(value)&&marker.test(value)){
  value=value.slice(value.search(marker)).replace(marker,'').trim();
 }
 // Accept a copied standalone code block and single explicit example label.
 value=value.replace(/^\x60{3}(?:text)?\s*\n([\s\S]*?)\n\x60{3}$/i,'$1').trim();
 return value.replace(/^(?:Example|উদাহরণ)\s*:\s*/i,'').trim();
}
function namePinRows(input){
 const rows=extractProfileInput(input).split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
 return rows.map(row=>{
  const numbered=row.match(/^([1-5])(?:[.)·])?\s+(.+?)\s+([0-9]{4})$/u);
  if(numbered)return {slot:Number(numbered[1]),name:numbered[2].trim(),pin:numbered[3]};
  const plain=stripListPrefix(row).match(/^(.+?)\s+([0-9]{4})$/);
  if(!plain)throw Error('প্রতি লাইনে শুধু নতুন Profile Name ও ৪ ডিজিটের PIN দাও।');
  return {name:plain[1].trim(),pin:plain[2]};
 });
}
module.exports={stripListPrefix,extractProfileInput,namePinRows};
