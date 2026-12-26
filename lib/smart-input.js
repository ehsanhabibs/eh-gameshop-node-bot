'use strict';
// Context determines the expected field. Do not scan arbitrary prose for digits
// or rewrite passwords, PINs, activation codes, or other free-form secrets.
const labels={
 transaction:/^(?:transaction\s*(?:id|number)|trx\s*id|trxid|ট্রানজেকশন\s*(?:আইডি|আইডি নম্বর))\s*[:：=]\s*(.+)$/iu,
 stock:/^(?:stock\s*id|স্টক\s*আইডি)\s*[:：=]\s*(.+)$/iu,
 order:/^(?:order\s*id|অর্ডার\s*আইডি)\s*[:：=]\s*(.+)$/iu,
 email:/^(?:account\s*email(?:\s*\/\s*id)?|email(?:\s*\/\s*id)?|e-mail|ইমেইল)\s*[:：=]\s*(.+)$/iu,
 date:/^(?:(?:original\s+account|customer|account|original|new|live)?\s*expiry(?:\s*date)?|date|মেয়াদ|মেয়াদ|তারিখ)\s*[:：=]\s*(.+)$/iu,
 amount:/^(?:amount|(?:selling|default|custom|new|base)\s+price|price|দাম|টাকা|পরিমাণ)\s*[:：=]\s*(.+)$/iu
};
const rules={
 transaction:/^[a-z0-9]{4,100}$/i,stock:/^STK-\d{4,}$/i,order:/^EHG-[a-z0-9-]{4,80}$/i,
 email:/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/,date:/^(?:\d{1,4}[-/.]\d{1,2}(?:[-/.]\d{1,4})?|\d{1,2}\s+[a-z]{3,9}(?:\s+\d{4})?)$/i,
 amount:/^(?:৳\s*|BDT\s*)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?:\s*(?:৳|BDT))?$/i
};
function unwrap(v){return String(v??'').trim().replace(/^\x60([^\x60]+)\x60$/,'$1').trim();}
function normalize(kind,v){
 v=unwrap(v);
 if(!rules[kind]?.test(v))return null;
 if(kind==='transaction'||kind==='stock'||kind==='order')return v.toUpperCase();
 if(kind==='amount')return v.replace(/BDT|[৳,\s]/gi,'');
 return v;
}
function extractField(kind,input){
 if(!Object.hasOwn(labels,kind))throw Error('Unknown input field');
 const raw=String(input??'').trim();
 if(raw.length>4096)return null;
 const text=raw.replace(/^\x60{3}(?:text)?\s*\n([\s\S]*?)\n\x60{3}$/i,'$1').trim();
 const bare=normalize(kind,text);
 if(bare!==null)return bare;
 const values=[];
 for(const line of text.split(/\r?\n/)){
  const m=line.trim().replace(/^(?:[•*-]|\d+[.)])\s+/,'').match(labels[kind]);
  if(m){const v=normalize(kind,m[1]);if(v===null)return null;values.push(v);}
 }
 const unique=[...new Set(values)];
 // If copied labels disagree, never choose a value or perform an action.
 return unique.length===1?unique[0]:null;
}
function extractAccount(input){
 const stock=extractField('stock',input),email=extractField('email',input);
 // A message may have either account locator; do not choose between two.
 return stock&&email?null:stock||email||null;
}
module.exports={extractField,extractAccount};
