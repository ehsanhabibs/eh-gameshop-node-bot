'use strict';
const {syncTrackedMessages}=require('./telegram-message-sync');

function isMenuInput(input,...sets){
  const norm=x=>String(x||'').trim().toLocaleLowerCase('en-US');
  const value=norm(input);
  return value.startsWith('/') || sets.some(set=>set && [...set].some(label=>norm(label)===value));
}
function paymentNumbers(env=process.env){
  return {bKash:String(env.BKASH_NUMBER||'').trim(),Nagad:String(env.NAGAD_NUMBER||'').trim(),Rocket:String(env.ROCKET_NUMBER||'').trim()};
}
function paymentInstructions(method,number,amount){
  return '💳 PAYMENT INSTRUCTIONS\n\nPayment Method: '+method+'\nSend Money To: '+number+'\nAmount: ৳'+Number(amount).toFixed(2)+'\n\nCheck the number before sending your payment. Then send your Transaction ID.';
}
// Public receiving numbers only; never embed or log environment values.
function paymentCard(numbers=paymentNumbers()){
  const labels={bKash:'🩷',Nagad:'🟠',Rocket:'🟣'};
  const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const methods=Object.keys(labels).flatMap(method=>{
    const number=String(numbers[method]||'').trim();
    return number?[{method,number,label:labels[method]+' '+method}]:[];
  });
  const title='💳 PAYMENT INFORMATION';
  const empty='Payment numbers are not set. Please contact Admin.';
  const instructions='Account type: Personal Number. Use Send Money, not Payment or Cash Out. Verify the receiver number and copy your Transaction ID for payment verification.';
  if(!methods.length)return {html:'<h2>'+title+'</h2><p>'+empty+'</p>',fallback:empty,keyboard:[]};
  // Group methods by identical configured number; never merge different receivers.
  const grouped=new Map();
  for(const m of methods){const group=grouped.get(m.number)||[];group.push(m);grouped.set(m.number,group);}
  const groups=[...grouped.entries()];
  const sections=groups.map(([number,group])=>{
    const heading=group.length>1?'<table><tr>'+group.map((m,i)=>'<td align="'+(i===0?'left':i===group.length-1?'right':'center')+'"><b>'+esc(m.label)+'</b></td>').join('')+'</tr></table>':'<p><b>'+esc(group[0].label)+'</b></p>';
    return heading+'<tg-button-row><tg-button type="copy_text" text="'+esc(number)+'">'+esc(number)+'</tg-button></tg-button-row>';
  }).join('');
  const html='<h2>EH Gameshop</h2><h3>'+title+'</h3><blockquote>ᴀᴄᴄᴏᴜɴᴛ ᴛʏᴘᴇ<br/><br/><b>Personal Number</b></blockquote><blockquote>ᴛʀᴀɴꜱꜰᴇʀ ᴍᴇᴛʜᴏᴅ<br/><br/><b>Send Money</b></blockquote>'+sections+'<hr/><pre><code class="language-diff">- Before you pay\n+ Use Send Money to the personal number.\n+ Verify the receiver before sending.\n+ Copy your Transaction ID.</code></pre>';
  const fallback='<b>EH Gameshop · '+title+'</b>\n\n'+groups.map(([number,group])=>'<b>'+group.map(m=>esc(m.label)).join(' · ')+'</b>\n<code>'+esc(number)+'</code>').join('\n\n')+'\n\n'+esc(instructions);
  const keyboard=groups.map(([number,group])=>[{text:group.map(m=>m.method).join(' / ')+' · '+number,copy_text:{text:number}}]);
  return {html,fallback,keyboard};
}
async function sendPaymentCard(ctx,numbers=paymentNumbers()){
  const card=paymentCard(numbers);
  try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:card.html}});}
  catch(_){return ctx.reply(card.fallback,{parse_mode:'HTML',...(card.keyboard.length?{reply_markup:{inline_keyboard:card.keyboard}}:{})});}
}

// Admin-only experiments; customer /payment stays unchanged.
const paymentWidgetHtml = '<style>body{margin:0;padding:12px;font-family:system-ui,sans-serif;color:var(--tg-theme-text-color)}h2{font-size:1.25em;margin:0 0 4px}p{margin:6px 0;font-size:.85em}.hint{color:var(--tg-theme-hint-color)}.card{padding:11px;margin:9px 0;border:1px solid;border-radius:12px;background:var(--tg-theme-secondary-bg-color)}.bkash{border-color:#e2136e}.nagad{border-color:#f37021}.rocket{border-color:#8c3494}.name{font-size:1em;font-weight:700;margin-bottom:7px}.bkash .name{color:light-dark(#e2136e,#ff76ad)}.nagad .name{color:light-dark(#b95000,#ffae70)}.rocket .name{color:light-dark(#8c3494,#dba1f4)}button{display:flex;align-items:center;justify-content:space-between;width:100%;min-height:44px;padding:9px 11px;box-sizing:border-box;border:1px solid var(--tg-theme-hint-color);background:var(--tg-theme-bg-color);color:var(--tg-theme-text-color);border-radius:8px;font:inherit;font-weight:700;cursor:pointer}button:active{opacity:.72}.copy{font-size:.8em;font-weight:400;color:var(--tg-theme-hint-color)}.good{color:light-dark(#15803d,#86efac)}.warn{color:light-dark(#b91c1c,#fca5a5)}</style><h2>EH Gameshop</h2><p class="hint">PAYMENT INFORMATION · DESIGN DEMO</p><div id="methods"></div><p class="good">Tap the number to copy it.</p><p class="warn">Verify the receiver before sending money.</p><script>const T=TelegramWidget,root=document.getElementById("methods");let d={};try{d=JSON.parse(T.publicData||"{}")}catch(e){};for(const name of ["bKash","Nagad","Rocket"]){const n=d[name];if(typeof n!=="string"||!n)continue;const card=document.createElement("div");card.className="card "+name.toLowerCase();const label=document.createElement("div");label.className="name";label.textContent=name;const b=document.createElement("button");b.type="button";const number=document.createElement("span");number.textContent=n;const copy=document.createElement("span");copy.className="copy";copy.textContent="Copy";b.appendChild(number);b.appendChild(copy);b.addEventListener("click",()=>T.copyText(n));card.appendChild(label);card.appendChild(b);root.appendChild(card)}if(!root.childNodes.length)root.textContent="No payment methods configured.";T.ready?.();</script>';
function paymentDiffCard(numbers=paymentNumbers()){
 const labels={bKash:'- bKash',Nagad:'! Nagad',Rocket:'@@ Rocket @@'};
 const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
 let html='<h2>PAYMENT · DIFF COLOR TEST</h2><p>Experimental labels. Symbols are syntax markers, not payment status.</p>';
 for(const method of Object.keys(labels)){
  const n=String(numbers[method]||'').trim();if(!n)continue;
  html+='<pre><code class="language-diff">'+esc(labels[method])+'</code></pre><tg-button-row><tg-button type="copy_text" text="'+esc(n)+'">'+esc(n)+'</tg-button></tg-button-row>';
 }
 html+='<h3>Other syntax samples</h3><pre><code class="language-diff">+ bKash\n- Nagad\n! Rocket\n@@ Header @@</code></pre><pre><code class="language-json">"bKash": "Nagad", "Rocket": true</code></pre><p>Colors depend on your Telegram app and theme. Verify receiver numbers before paying.</p>';
 return html;
}
async function sendPaymentDiff(ctx,numbers=paymentNumbers()){
 try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:paymentDiffCard(numbers)}});}
 catch(_){return sendPaymentCard(ctx,numbers);}
}
async function sendPaymentWidget(ctx,numbers=paymentNumbers()){
 const {validateWidget}=require('./widget-demo');
 const data=Object.fromEntries(Object.entries(numbers).filter(([k,v])=>['bKash','Nagad','Rocket'].includes(k)&&typeof v==='string'&&v.trim()).map(([k,v])=>[k,v.trim()]));
 const public_data=JSON.stringify(data);
 if(Buffer.byteLength(public_data,'utf8')>1024||Object.values(data).some(n=>n.length>256))return sendPaymentCard(ctx,numbers);
 validateWidget(paymentWidgetHtml);
 const caption='EH Gameshop · Payment design demo\n'+Object.entries(data).map(([k,v])=>k+': '+v).join('\n')+'\nUse /payment for the regular copyable payment message.';
 try{return await ctx.telegram.callApi('sendWidget',{chat_id:ctx.chat.id,html:paymentWidgetHtml,public_data,caption,allow_queries:false});}
 catch(_){await ctx.reply('Widget unavailable. Showing regular payment information instead.');return sendPaymentCard(ctx,numbers);}
}

const inFlight=new WeakMap();
async function syncDueMessages(args){
  const {request,telegram,save,renderReseller,render,sendFallback}=args;
  if(request.status!=='Confirmed')return syncTrackedMessages({targets:[request],telegram,save,render,sendFallback});
  if(inFlight.has(request))return inFlight.get(request);
  const run=async()=>{
    let refs=request.telegramMessages||=[];
    if(!refs.some(ref=>ref.kind==='reseller_due_confirmed')){
      const old=refs.filter(ref=>ref.kind==='reseller_due_status');
      let sent;
      try{sent=await telegram.callApi('sendRichMessage',{chat_id:Number(request.resellerId),rich_message:{html:renderReseller(request)}});}
      catch(e){console.warn('Due confirmation send failed:',request.id,e.message);}
      if(sent?.message_id){
        const newRef={chatId:String(sent.chat?.id||request.resellerId),messageId:Number(sent.message_id),kind:'reseller_due_confirmed',sentAt:new Date().toISOString()};
        request.telegramMessages=[...refs.filter(ref=>ref.kind!=='reseller_due_status'),newRef];
        await save();
        for(const ref of old){
          try{await telegram.callApi('deleteMessage',{chat_id:Number(ref.chatId),message_id:Number(ref.messageId)});}
          catch(e){
            // If the old message is too old to delete, avoid leaving a misleading Pending receipt.
            try{await telegram.callApi('editMessageText',{chat_id:Number(ref.chatId),message_id:Number(ref.messageId),rich_message:{html:'<p>Payment confirmed. See the latest payment receipt below.</p>'}});}catch(_){}
          }
        }
      }
    }
    const adminOnly={telegramMessages:(request.telegramMessages||[]).filter(ref=>ref.kind==='admin_due_review')};
    const result=await syncTrackedMessages({targets:[adminOnly],telegram,render:(_owner,ref)=>render(request,ref),sendFallback,save:async()=>{request.telegramMessages=[...(request.telegramMessages||[]).filter(ref=>ref.kind!=='admin_due_review'),...adminOnly.telegramMessages];await save();}});
    return result;
  };
  const task=run();inFlight.set(request,task);
  try{return await task;}finally{inFlight.delete(request);}
}
module.exports={isMenuInput,paymentNumbers,paymentInstructions,paymentCard,sendPaymentCard,paymentDiffCard,sendPaymentDiff,paymentWidgetHtml,sendPaymentWidget,syncDueMessages};
