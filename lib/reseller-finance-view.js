'use strict';
const esc=v=>String(v??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const short=(v,n)=>Array.from(String(v??'').replace(/[\r\n\t]+/g,' ')).slice(0,n).join('');
const money=v=>'৳'+(Math.round((Number(v)||0)*100)/100).toLocaleString('en-BD',{maximumFractionDigits:2});
function pageOf(rows,page=0){
 const size=3,pages=Math.max(1,Math.ceil(rows.length/size));
 page=Math.max(0,Math.min(Number(page)||0,pages-1));
 return {page,pages,list:rows.slice(page*size,(page+1)*size)};
}
function productLines(products,offset=0,limit=5){
 return products.slice(offset,offset+limit).map(p=>esc(short(p.product,72))+' ×'+Number(p.quantity||0)+' · <b>'+money(p.amount)+'</b>');
}
function resellerBlock(r,historical=false){
 const lines=['<b>'+esc(short(r.name,64))+'</b>','<b>'+(historical?'Selected day':'Today')+' · '+Number(r.daily.orders||0)+' orders · '+money(r.daily.sales)+'</b>'];
 if(r.daily.products.length)lines.push(...productLines(r.daily.products));
 else lines.push(historical?'No purchases on this date':'No purchases today');
 if(r.daily.products.length>5)lines.push('+'+(r.daily.products.length-5)+' more products · Open breakdown');
 lines.push('',(historical?'New due on date':'New due today')+' · <b>'+money(r.daily.newDue)+'</b>',(historical?'Received on date':'Received today')+' · '+money(r.daily.received),'<b>'+(r.due<0?'Advance balance · '+money(-r.due):(historical?'Current outstanding · ':'Total outstanding · ')+money(r.due))+'</b>');
 if(r.pendingPayment)lines.push('Payment verification pending');
 return '<blockquote>'+lines.join('\n')+'</blockquote>';
}
function renderPage(rows,date,page,{historical=false}={}){
 const result=pageOf(rows,page);
 const lines=['📊 <b>PURCHASE &amp; DUE</b>',esc(date),'',(historical?'Purchases on date':'Today’s purchases')+' · <b>'+money(rows.reduce((n,r)=>n+r.daily.sales,0))+'</b>',(historical?'New due on date':'New due today')+' · '+money(rows.reduce((n,r)=>n+(r.daily.newDue||0),0)),(historical?'Received on date':'Received today')+' · '+money(rows.reduce((n,r)=>n+(r.daily.received||0),0)),(historical?'Current outstanding':'Total outstanding')+' · <b>'+money(rows.reduce((n,r)=>n+Math.max(0,r.due),0))+'</b>',''];
 lines.push(...result.list.map(r=>resellerBlock(r,historical)));
 if(!result.list.length)lines.push('No resellers.');
 lines.push('','Page '+(result.page+1)+' / '+result.pages);
 return {...result,html:lines.join('\n\n')};
}

 // Native Rich Message layout, selected from /purchasedemo1.
 // Display only: financialSummary remains the sole source of ledger figures.
 const cents=v=>Math.round((Number(v)||0)*100);
 const distinctDue=(sales,newDue)=>cents(sales)!==cents(newDue);
 const small=v=>'<sup>'+esc(v)+'</sup>';
 const cell=(label,value)=>'<tr><td valign="middle">'+label+'</td><td align="right" valign="middle">'+value+'</td></tr>';
 const table=rows=>'<table compact>'+rows.join('')+'</table>';
 // Inline actions use the existing callback routes; only presentation changes.
 const attr=v=>esc(v).replace(/"/g,'&quot;').replace(/'/g,'&#39;');
 const link=(label,data,style='link')=>'<tg-button type="callback_data" style="'+attr(style)+'" data="'+attr(data)+'">'+esc(label)+'</tg-button>';
 const actionStrip=actions=>actions.length?'<table compact><tr>'+actions.map((a,i)=>'<td align="'+(i===0?'left':i===actions.length-1?'right':'center')+'" valign="middle">'+link(a.label,a.data,a.style)+'</td>').join('')+'</tr></table>':'';
 function richResellerBlock(r,actions=[],historical=false,profileLink=null){
   const d=r.daily,products=d.products||[],advance=r.due<0;
   const head='<tr><td valign="middle"><b>'+(profileLink||esc(short(r.name,64)))+'</b><br>'+small(Number(d.orders||0)+' orders · '+(historical?'Selected day':'Today'))+'</td><td align="right" valign="middle">'+small(advance?'ADVANCE BALANCE':historical?'CURRENT OUTSTANDING':'OUTSTANDING')+'<br><b>'+money(advance?-r.due:r.due)+'</b></td></tr>';
   const stats=[head,cell(small(historical?'Purchase on Date':'Today’s Purchase'),money(d.sales)),cell(small(historical?'Received on Date':'Received Today'),money(d.received))];
   if(distinctDue(d.sales,d.newDue))stats.splice(2,0,cell(small(historical?'New Due on Date':'New Due Today'),money(d.newDue)));
   const productTable=products.length?'<table bordered compact><tr><th align="left">'+small('PRODUCT')+'</th><th align="center">'+small('QTY')+'</th><th align="right">'+small('TOTAL')+'</th></tr>'+products.slice(0,5).map(p=>'<tr><td>'+small(short(p.product,72))+'</td><td align="center">'+small(Number(p.quantity||0))+'</td><td align="right">'+small(money(p.amount))+'</td></tr>').join('')+'</table>':'';
   const more=products.length>5?'<p>'+small('+'+(products.length-5)+' more products · Open breakdown')+'</p>':'';
   const pending=r.pendingPayment?'<p>'+small('Payment verification pending')+'</p>':'';
   return '<blockquote expandable>'+table(stats)+productTable+more+pending+actionStrip(actions)+'</blockquote>';
 }
 function renderRichPage(rows,date,page=0,{actionsById,footer,historical=false,profileLinks}={}){
   const result=pageOf(rows,page);
   const sum=fn=>rows.reduce((n,r)=>n+(Number(fn(r))||0),0);
   const sales=sum(r=>r.daily.sales),newDue=sum(r=>r.daily.newDue),received=sum(r=>r.daily.received),due=sum(r=>Math.max(0,r.due));
   const summary='<table compact><tr><td>'+small(historical?'Purchase on Date':'Today’s Purchase')+'<br><b>'+money(sales)+'</b></td><td align="right">'+small(historical?'Current Outstanding':'Total Outstanding')+'<br><b>'+money(due)+'</b></td></tr>'+
     '<tr><td>'+small(historical?'Received on Date':'Received Today')+'<br>'+money(received)+'</td><td align="right">'+(distinctDue(sales,newDue)?small(historical?'New Due on Date':'New Due Today')+'<br>'+money(newDue):'')+'</td></tr></table>';
   const title='<p><b>𝗣ᴜʀᴄʜᴀꜱᴇ &amp; 𝗗ᴜᴇ</b><br>'+small(date+' · DAILY REPORT')+'</p>';
   return {...result,html:title+summary+'<hr>'+ (result.list.length?result.list.map(r=>richResellerBlock(r,actionsById?.get(String(r.id))||[],historical,profileLinks?.get(String(r.id)))).join('<hr>'):'<p>No resellers.</p>')+'<p>'+small('Page '+(result.page+1)+' / '+result.pages+' · '+rows.length+' resellers')+'</p>'+(footer?'<hr>'+footer.map(actionStrip).join(''):'')};
 }

module.exports={renderPage,pageOf,resellerBlock,productLines,renderRichPage};
