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
function resellerBlock(r){
 const lines=['<b>'+esc(short(r.name,64))+'</b>','<b>Today · '+Number(r.daily.orders||0)+' orders · '+money(r.daily.sales)+'</b>'];
 if(r.daily.products.length)lines.push(...productLines(r.daily.products));
 else lines.push('No purchases today');
 if(r.daily.products.length>5)lines.push('+'+(r.daily.products.length-5)+' more products · Open breakdown');
 lines.push('','New due today · <b>'+money(r.daily.newDue)+'</b>','Received today · '+money(r.daily.received),'<b>'+(r.due<0?'Advance balance · '+money(-r.due):'Total outstanding · '+money(r.due))+'</b>');
 if(r.pendingPayment)lines.push('Payment verification pending');
 return '<blockquote>'+lines.join('\n')+'</blockquote>';
}
function renderPage(rows,date,page){
 const result=pageOf(rows,page);
 const lines=['📊 <b>PURCHASE &amp; DUE</b>',esc(date),'','Today’s purchases · <b>'+money(rows.reduce((n,r)=>n+r.daily.sales,0))+'</b>','New due today · '+money(rows.reduce((n,r)=>n+(r.daily.newDue||0),0)),'Received today · '+money(rows.reduce((n,r)=>n+(r.daily.received||0),0)),'Total outstanding · <b>'+money(rows.reduce((n,r)=>n+Math.max(0,r.due),0))+'</b>',''];
 lines.push(...result.list.map(resellerBlock));
 if(!result.list.length)lines.push('No resellers.');
 lines.push('','Page '+(result.page+1)+' / '+result.pages);
 return {...result,html:lines.join('\n\n')};
}
module.exports={renderPage,pageOf,resellerBlock,productLines};
