'use strict';
const esc=v=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const safe=v=>String(v??'').replace(/[\p{Cc}\p{Cf}]/gu,' ').trim();
const id=v=>String(v||'').split('/').at(-1)||'UNKNOWN';
const header=(stock,email,title)=>'<b>𝗖𝗥𝗨𝗡𝗖𝗛𝗬𝗥𝗢𝗟𝗟</b> · '+title+'\n<blockquote>'+esc(stock.id)+'\n'+esc(email)+'</blockquote>';
const diff=rows=>'<pre><code class="language-diff">'+esc(rows.join('\n'))+'</code></pre>';
// JSON-style highlighted key/value lines, without structural array/object
// delimiters. Keep quoted values escaped; Telegram supplies syntax colors.
const reviewFrame=rows=>'<pre><code class="language-json">'+esc(rows.map(row=>
 Object.entries(row).map(([key,value])=>JSON.stringify(key)+': '+JSON.stringify(value)).join('\n')
).join('\n\n'))+'</code></pre>';
const pad=v=>String(v).padStart(2,'0');
function loading(stock,email,kind,stage=0){
 const stages=['Connecting to Runner','Account verified','Reading live data','Matching stock records'];
 if(kind!=='profile-sync')stages[3]='Verifying membership';
 return header(stock,email,kind==='profile-sync'?'𝗣𝗥𝗢𝗙𝗜𝗟𝗘 𝗦𝗬𝗡𝗖':'𝗠𝗘𝗠𝗕𝗘𝗥𝗦𝗛𝗜𝗣 𝗖𝗛𝗘𝗖𝗞')+'\n\n<b>SYNC IN PROGRESS</b>\n'+
 stages.map((s,i)=>(i<stage?'✓ ':i===stage?'◉ ':'○ ')+(i===stage?'<b>'+s+'</b>':s)).join('\n')+'\n\n<i>Waiting for verified results.</i>';
}
function profileReport(stock,email,report,explanation,attempts){
 const head=header(stock,email,'𝗣𝗥𝗢𝗙𝗜𝗟𝗘 𝗦𝗬𝗡𝗖');
 if(!report)return head+'\n\n<b>SCAN INCOMPLETE</b>\n'+diff(['! '+safe(explanation),...(attempts?['  Attempts: '+attempts]:[])])+'\nStock unchanged. Scan again.';
 const issues=report.unmapped.length+report.missing.length+report.unresolved.length;
 const rows=['  VERIFIED IDENTITIES'];
 for(const p of (report.identities||[]).filter(p=>p.state!=='MISSING')){
  rows.push('+ '+safe(p.name)+(p.state==='LINKED_BY_NAME'?' [NAME LINKED]':''),'  ID: '+id(p.route),...(p.id?['  Stock: '+safe(p.id)+(p.assigned?' [ASSIGNED]':'')]:[]));
 }
 for(const p of report.changed)rows.push('~ '+safe(p.oldName)+' → '+safe(p.newName));
 const review=[];
 for(const p of report.unmapped)review.push({'UNMAPPED LIVE':safe(p.name),ID:id(p.route)});
 for(const p of report.missing){
  const match=(report.identities||[]).find(x=>x.state==='MISSING'&&x.name===p);
  review.push({MISSING:safe(p),ID:id(match?.route),...(match?.id?{Stock:safe(match.id)+(match.assigned?' [ASSIGNED]':'')}:{})});
 }
 for(const p of report.unresolved)review.push({UNCONFIRMED:safe(p),ID:'UNKNOWN'});

 return head+'\n\n<b>✓ SCAN COMPLETED</b>\n'+(issues?'<i>'+issues+' identity records require review.</i>\n':'')+
 '\n<b>LIVE</b> <code>'+pad(report.liveCount)+'/05</code>  ·  <b>STOCK</b> <code>'+pad(report.stockCount)+'</code>\n<b>FREE SLOT</b> <code>'+pad(report.freeSlots)+'</code>  '+('●'.repeat(report.liveCount)+'○'.repeat(5-report.liveCount))+
 '\n\n'+diff(rows)+(review.length?'\n<b>IDENTITY REVIEW</b>\n'+reviewFrame(review):'')+(report.readOnly?'\n<b>READ-ONLY SCAN</b>\nStock unchanged while an earlier job requires review.':'')+'\n<b>ASSIGNMENT PROTECTED</b>\nCustomer assignments and PINs unchanged.';
}
function membershipReport(stock,email,result){
 return header(stock,email,'𝗠𝗘𝗠𝗕𝗘𝗥𝗦𝗛𝗜𝗣 𝗖𝗛𝗘𝗖𝗞')+'\n\n<b>'+(result?'✓ CHECK COMPLETED':'CHECK INCOMPLETE')+'</b>\n'+diff([
 '  Login       : '+(result?'Verified':'Not confirmed'),
 '  Membership  : '+safe(result?.status||'Unavailable'),
 '  Plan        : '+safe(result?.plan||'Unavailable'),
 '  Stock expiry: '+safe(stock.originalExpiry||'Unavailable'),
 '  Live expiry : '+safe(result?.expiry||'Unavailable'),
 '  Next billing: '+safe(result?.billing||'Unavailable'),
 '  Auto renewal: '+safe(result?.renewal||'Unavailable')
 ])+'\n<i>Read-only check · Stock unchanged.</i>';
}
module.exports={loading,profileReport,membershipReport};