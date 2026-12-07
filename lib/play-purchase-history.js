'use strict';
// Explicit admin import of the account owner's Google Play Takeout JSON.
// No Google credentials, background account access, database writes or raw-data logs.
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 5000;
const TTL = 5 * 60 * 1000;
const clean = (v, max=120) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,max) : '';
function parsePurchaseHistory(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > MAX_BYTES) throw Error('File exceeds 2 MB.');
  let root;
  try { root = JSON.parse(raw.replace(/^\uFEFF/,'')); } catch { throw Error('Invalid JSON file.'); }
  const rows = Array.isArray(root) ? root : root?.purchaseHistory;
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw Error('Unsupported purchase file or more than 5,000 entries.');
  const result = rows.map(entry => {
    const p = entry?.purchaseHistory ?? entry;
    if (!p || typeof p !== 'object' || Array.isArray(p) ||
        !(p.doc || p.purchaseTime || p.invoicePrice || p.purchaseState)) throw Error('Unexpected purchase record.');
    const stamp = typeof p.purchaseTime === 'string' ? Date.parse(p.purchaseTime) : NaN;
    return { title:clean(p.doc?.title)||'Unknown item', price:clean(p.invoicePrice,60)||'Not provided',
      state:clean(p.purchaseState,60)||'Unknown', date:Number.isFinite(stamp)?new Date(stamp).toISOString():null };
  });
  return result.sort((a,b)=>(b.date||'').localeCompare(a.date||''));
}
function summarize(rows) {
  const counts = new Map();
  for (const row of rows) counts.set(row.state,(counts.get(row.state)||0)+1);
  const states = [...counts].sort((a,b)=>b[1]-a[1]).slice(0,12).map(([s,n])=>s+': '+n);
  return ['GOOGLE PLAY • PURCHASE HISTORY','Source: user-provided export (not live verification)',
    'Records: '+rows.length,...states,'','LATEST '+Math.min(8,rows.length)+' RECORDS',
    ...rows.slice(0,8).map(r=>[r.title,r.price+' | '+r.state,r.date ? r.date.slice(0,10)+' (UTC)' : 'Date unavailable'].join('\n')),
    ...(rows.length>8?['','Full sanitized report attached.']:[])].join('\n');
}
async function download(ctx, fileId) {
  const link = new URL(String(await ctx.telegram.getFileLink(fileId)));
  if (link.protocol!=='https:' || link.hostname!=='api.telegram.org' || link.port || link.username || link.password) throw Error('Unexpected file host.');
  const response = await fetch(link,{redirect:'error',signal:AbortSignal.timeout(15000)});
  if (!response.ok || !response.body || Number(response.headers.get('content-length'))>MAX_BYTES) throw Error('File download failed.');
  const reader = response.body.getReader();
  const parts=[]; let size=0;
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done) break;
      size+=value.byteLength;
      if(size>MAX_BYTES) throw Error('File exceeds 2 MB.');
      parts.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(()=>{}); }
  return Buffer.concat(parts).toString('utf8');
}
function registerPlayPurchaseHistory(bot,{isAdmin}) {
  const pending=new Map(), busy=new Set();
  const allowed=ctx=>ctx.chat?.type==='private' && isAdmin(ctx);
  bot.command('playhistory',async ctx=>{
    if(!allowed(ctx)) return;
    if(busy.has(ctx.from.id)) return ctx.reply('A report is already processing.');
    pending.set(ctx.from.id,Date.now()+TTL);
    return ctx.reply('GOOGLE PLAY • PURCHASE HISTORY\n\nশুধু নিজের বা স্পষ্ট অনুমতি পাওয়া অ্যাকাউন্টের export ব্যবহার করুন। Google Takeout থেকে Google Play Store নির্বাচন করে export করুন। ZIP খুলে শুধু Purchase History.json পাঠান (২ MB পর্যন্ত)। পুরো ZIP, password বা OTP পাঠাবেন না।\n\nফাইলের রিপোর্ট স্বয়ংক্রিয়ভাবে তৈরি হবে; বট ডাটাবেসে ফাইল রাখবে না। Telegram-এ পাঠানো ফাইলের কপি থাকতে পারে। ৫ মিনিটের মধ্যে পাঠান।\nCancel: /playhistory_cancel',
      {reply_markup:{inline_keyboard:[[{text:'OPEN GOOGLE TAKEOUT',url:'https://takeout.google.com/'}],[{text:'VIEW GOOGLE PLAY HISTORY',url:'https://play.google.com/store/account/orderhistory'}]]}});
  });
  bot.command('playhistory_cancel',async ctx=>{
    if(!allowed(ctx)) return;
    pending.delete(ctx.from.id);
    return ctx.reply('Purchase history import cancelled.');
  });
  bot.on('document',async(ctx,next)=>{
    if(!allowed(ctx)) return next();
    const id=ctx.from.id, expiry=pending.get(id);
    if(!expiry || expiry<Date.now()){pending.delete(id);return next();}
    const doc=ctx.message.document;
    if(!/^purchase history\.json$/i.test(doc.file_name||'')) return next();
    if(busy.has(id)) return ctx.reply('A report is already processing.');
    if(!Number.isSafeInteger(doc.file_size)||doc.file_size<1||doc.file_size>MAX_BYTES) return ctx.reply('Please send a Purchase History.json file up to 2 MB.');
    pending.delete(id);busy.add(id);
    try {
      let rows;
      try{rows=parsePurchaseHistory(await download(ctx,doc.file_id));}
      catch {return await ctx.reply('Could not read the purchase export. Check the file format/size and retry /playhistory.');}
      // Best-effort removal of the incoming attachment; this is not Telegram data erasure.
      try {await ctx.deleteMessage();} catch {}
      await ctx.reply(summarize(rows),{protect_content:true});
      if(rows.length>8){
        const report=['GOOGLE PLAY • USER-PROVIDED EXPORT (not live verification)',...rows.map(r=>[r.date||'Date unavailable',r.title,r.price,r.state].join(' | '))].join('\n');
        await ctx.replyWithDocument({source:Buffer.from(report,'utf8'),filename:'play-purchase-report.txt'},{protect_content:true});
      }
    } finally {busy.delete(id);}
  });
}
module.exports={parsePurchaseHistory,summarize,registerPlayPurchaseHistory};
