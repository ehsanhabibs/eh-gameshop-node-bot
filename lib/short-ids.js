'use strict';
const crypto=require('node:crypto');
// IDs are assigned only to NEW records; legacy identifiers are never rewritten.
function usedIds(data){
 const out=new Set();
 for(const row of [...(data.orders||[]),...(data.youtubeRequests||[]),...(data.tickets||[]),...(data.ledger||[])]){
  for(const value of [row.id,row.orderCode,row.orderId,row.requestId])if(value)out.add(String(value));
 }
 return out;
}
function shortId(data,prefix,alphabet,initialLength=4,randomInt=crypto.randomInt){
 const used=usedIds(data);
 // Expand if the short namespace is busy rather than reusing an ID or looping indefinitely.
 for(let length=initialLength;length<=10;length++){
  for(let attempt=0;attempt<128;attempt++){
   let code='';for(let i=0;i<length;i++)code+=alphabet[randomInt(0,alphabet.length)];
   const id=prefix+(prefix==='YT'?'':'-')+code;
   if(!used.has(id))return id;
  }
 }
 throw Error('Could not allocate a unique identifier.');
}
const newOrderId=data=>shortId(data,'EHG','0123456789');
const newYoutubeRequestId=data=>shortId(data,'YT','0123456789');
const isYoutubeRequestId=value=>/^(?:YT\d{4,10}|(?:YT|YTP)-[A-Za-z0-9-]+)$/.test(String(value||''));
module.exports={shortId,newOrderId,newYoutubeRequestId,isYoutubeRequestId};
