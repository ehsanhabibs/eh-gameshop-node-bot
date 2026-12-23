'use strict';

const {createHash,randomBytes}=require('node:crypto');
const sms=require('./sms-activity');
const domain=require('./domain');
const {HEARTBEAT_STALE}=require('./sms-recovery');
const providers=['bKash','Nagad','Rocket'];
const prefix='/api/sms-autoverify/admin';
const tokenPattern=/^av_[A-Za-z0-9_-]{43}$/;
const eventKey=/^(?:SMS-\d{1,16}-[a-f0-9]{6}|[a-f0-9]{64})$/;
const receiptKey=/^[a-f0-9]{64}$/;
const verified=event=>['Auto Verified','Manually Verified'].includes(event.status);
const label=value=>typeof value==='string'&&value.trim()?value.trim().slice(0,120):null;
const number=value=>typeof value==='number'&&Number.isFinite(value)?value:null;
const date=value=>{
  const stamp=typeof value==='string'?Date.parse(value):value;
  return Number.isSafeInteger(stamp)&&stamp>0&&stamp<=8640000000000000?new Date(stamp).toISOString():null;
};
const digest=token=>createHash('sha256').update(token).digest('hex');
const tokenFrom=req=>String(req.get('authorization')||'').match(/^Bearer (av_[A-Za-z0-9_-]{43})$/)?.[1];
const states={verified:'Verified',review:'Manual Review',duplicate:'Duplicate'};
const state=e=>verified(e)?'verified':e.status==='Duplicate'?'duplicate':e.status==='Manual Review'?'review':null;
const eventFields={id:1,receiptId:1,paymentMethod:1,status:1,receivedAt:1,receivedStamp:1,amountMinor:1,isTest:1,sandbox:1};

function listRow(event) {
  const receiptId=receiptKey.test(event.receiptId||'')?event.receiptId:null;
  return {
    id:event.id,receiptId,
    provider:event.paymentMethod,status:state(event),amountMinor:number(event.amountMinor),
    receivedAt:receiptId?date(event.receivedStamp):null,
    ingestedAt:date(event.receivedAt)
  };
}

function paymentDate(event,parsed) {
  if(!parsed.sourceMatch||!parsed.received||parsed.sensitive||parsed.outgoing||!parsed.transactionId)return null;
  const day='\\d{1,2}[/.-](?:\\d{1,2}|[a-z]{3})[/.-]\\d{2,4}';
  const time='\\d{1,2}:\\d{2}(?::\\d{2})?(?: *[ap]m)?';
  const match=String(event.text).match(new RegExp('(?:\\b(?:at|date) *:? *('+time+' +'+day+'|'+day+'[, ]+'+time+')| ('+day+' +'+time+')\\.?$)','i'));
  return match?.[1]||match?.[2]||null;
}

function accountDetails(data,event) {
  if(!verified(event)||!event.linkedId)return {};
  if(event.linkedType==='customer_order'){
    const order=(data.orders||[]).find(x=>x.id===event.linkedId&&x.paymentVerificationEventId===event.id&&!x.isTest&&!x.sandbox);
    if(!order)return {};
    const id=order.resellerId||order.customerId;
    const profile=order.resellerId?data.resellers?.[String(id)]:data.customers?.[String(id)];
    const products=(order.items||[]).slice(0,20).map(item=>({
      name:label(item.product||item.productName||item.name),
      status:label(item.deliveryStatus||item.status),
      deliveredAt:date(item.deliveredAt)
    }));
    return {
      account:id?{kind:order.resellerId?'Reseller':'Customer',id:String(id),name:label(profile?.name||order.resellerName||order.customerName)}:null,
      order:{id:order.id,status:label(order.status),products,product:label(order.product),
        deliveryStatus:label(order.deliveryStatus),deliveredAt:date(order.deliveredAt)},
      verifiedAt:date(order.paymentVerifiedAt),submittedAt:date(order.paymentSubmittedAt)
    };
  }
  if(event.linkedType==='reseller_due'){
    const request=(data.dueClearanceRequests||[]).find(x=>x.id===event.linkedId&&x.status==='Confirmed'&&!x.isTest&&!x.sandbox&&x.resellerId&&
      event.transactionId&&String(x.transactionId).toUpperCase()===event.transactionId.toUpperCase());
    if(!request)return {};
    const id=String(request.resellerId);
    const last=(data.ledger||[]).filter(row=>!row.isTest&&!row.sandbox&&String(row.resellerId)===id&&
      ['ADVANCE_PAYMENT','FULL_SETTLEMENT','PARTIAL_SETTLEMENT'].includes(row.type)&&
      number(row.credit)>0&&date(row.createdAt)).reduce((latest,row)=>
      !latest||Date.parse(row.createdAt)>Date.parse(latest.createdAt)?row:latest,null);
    return {
      account:{kind:'Reseller',id,name:label(data.resellers?.[id]?.name||request.resellerName)},
      settlement:{id:request.id,previousDue:number(request.previousDue),paid:number(request.amount),
        dueAfterPayment:number(request.remainingDue),currentDue:number(domain.resellerBalance(data,id).due),
        lastPayment:last?{at:date(last.createdAt),amount:last.credit}:null},
      verifiedAt:date(request.autoVerifiedAt||request.confirmedAt),submittedAt:date(request.createdAt)
    };
  }
  return {};
}

function reviewReason(event) {
  if(event.waitingForSubmission)return 'Waiting for a matching payment submission';
  const reason=String(event.reason||'');
  if(reason.startsWith('SMS amount does not match'))return 'Receipt amount differs from the submitted amount';
  if(reason.startsWith('Could not reliably extract'))return 'Amount or reference could not be read';
  if(reason.includes('older than'))return 'Original receipt falls outside automatic matching time';
  return 'Administrator review required';
}

function detail(data,event,sender) {
  const row=listRow(event);
  const association=accountDetails(data,event);
  const parsed=sms.parsePaymentSms(event,{sender});
  const elapsed=Date.parse(association.verifiedAt)-Date.parse(row.ingestedAt);
  const deliveries=association.order?.products.filter(product=>product.deliveredAt)
    .map(product=>[product.name?'Delivered · '+product.name:'Item delivered',product.deliveredAt])||[];
  const timeline=[
    ['SMS received',row.receivedAt],['Server received',row.ingestedAt],
    ['Reference submitted',association.submittedAt],['Server verified',association.verifiedAt],
    ['Order delivered',association.order?.deliveredAt],...deliveries
  ].filter(([,at])=>at).sort((a,b)=>a[1].localeCompare(b[1])).map(([label,at])=>({label,at}));
  return {
    ...row, ...association, timeline, paymentDateText:paymentDate(event,parsed),
    reviewReason:event.status==='Manual Review'?reviewReason(event):null,
    smsSentAt:row.receiptId?date(event.sentStamp):null,
    transactionId:/^[A-Z0-9]{6,24}$/i.test(event.transactionId||'')?event.transactionId:null,
    sender:parsed.sourceMatch?label(event.from):null,
    verificationDelayMs:Number.isFinite(elapsed)&&elapsed>=0?elapsed:null
  };
}

function reduceHistory(rows,{days=7,provider,status,offset=0,now=Date.now(),complete=true}={}) {
  const end=new Date(now).toISOString();
  const start=new Date(now-days*86400000).toISOString();
  const usable=rows.filter(e=>providers.includes(e.paymentMethod)&&state(e)&&
    !e.isTest&&!e.sandbox&&typeof e.receivedAt==='string'&&e.receivedAt>=start&&e.receivedAt<=end);
  const ids=new Set();
  const unique=usable.filter(e=>e.id&&!ids.has(e.id)&&ids.add(e.id));
  unique.sort((a,b)=>b.receivedAt.localeCompare(a.receivedAt)||b.id.localeCompare(a.id));
  const totals=providers.map(provider=>{
    const receipts=unique.filter(e=>e.paymentMethod===provider);
    const sum=items=>items.reduce((n,e)=>n+(number(e.amountMinor)>0?e.amountMinor:0),0);
    return {provider,receivedCount:receipts.filter(e=>state(e)!=='duplicate').length,
      receivedMinor:sum(receipts.filter(e=>state(e)!=='duplicate')),
      verifiedCount:receipts.filter(verified).length,verifiedMinor:sum(receipts.filter(verified))};
  });
  const matching=unique.filter(e=>(!provider||provider===e.paymentMethod)&&(!status||status===state(e)));
  return {items:matching.slice(offset,offset+30).map(listRow),totals,days,complete,
    nextOffset:offset+30<matching.length?offset+30:null};
}

function diagnostics(bridge, now=Date.now()) {
  const lastHeartbeatAt=date(bridge?.lastSeen);
  const boolean=value=>typeof value==='boolean'?value:null;
  return {
    lastHeartbeatAt,state:label(bridge?.state),
    connectivity:!lastHeartbeatAt?'unreported':now-Date.parse(lastHeartbeatAt)>HEARTBEAT_STALE?'stale':'recent',
    pending:Number.isSafeInteger(bridge?.pending)&&bridge.pending>=0?bridge.pending:null,
    pendingSinceAt:bridge?.pending>0?date(bridge.pendingSince):null,
    lastScanAt:date(bridge?.lastScan),
    formatMask:Number.isInteger(bridge?.formatMask)&&bridge.formatMask>=0&&bridge.formatMask<=7?bridge.formatMask:null,
    build:Number.isSafeInteger(bridge?.build)&&bridge.build>0?bridge.build:null,
    smsPermission:boolean(bridge?.smsPermission),
    backgroundRestricted:boolean(bridge?.backgroundRestricted),
    batteryOptimized:boolean(bridge?.batteryOptimized)
  };
}

function snapshotProjection(view) {
  if(view==='bridge')return {'payload.smsBridge':1};
  const projection={'payload.smsActivityEvents':1};
  if(view!=='details')return projection;
  for(const field of ['orders','customers','resellers','dueClearanceRequests','ledger'])projection['payload.'+field]=1;
  // The effective balance also reflects delivery status from YouTube orders.
  for(const field of ['id','orderCode','resellerId','sellerId','isTest','sandbox','status','price','unitPrice','items.status','items.price'])
    projection['payload.youtubeRequests.'+field]=1;
  return projection;
}

function mount({app,bot,adminIds,getSessions,getSnapshot,getArchive,getSender}) {
  const isPrivateAdmin=ctx=>ctx.chat?.type==='private'&&String(ctx.chat.id)===String(ctx.from?.id)&&adminIds.has(String(ctx.from.id));
  bot.command('smsadmin',async ctx=>{
    if(!isPrivateAdmin(ctx))return;
    const token='av_'+randomBytes(32).toString('base64url'),adminId=String(ctx.from.id);
    // One token per administrator. Issuing a replacement invalidates their old token.
    try {
      await getSessions().replaceOne({_id:adminId},{_id:adminId,tokenHash:digest(token),expiresAt:new Date(Date.now()+8*3600000)},{upsert:true});
      await ctx.reply('EH SMS AutoVerify read-only access · expires in 8 hours\n\nCopy this code into Admin access in the app. Keep it in this private chat.\n'+token);
    } catch {
      // Never let bot exception logging include a token or send an ambiguous success.
      await ctx.reply('Could not issue the read-only access code. Please retry.').catch(()=>{});
    }
  });
  bot.command('smsadmin_revoke',async ctx=>{
    if(!isPrivateAdmin(ctx))return;
    try { await getSessions().deleteOne({_id:String(ctx.from.id)});await ctx.reply('AutoVerify access revoked.'); }
    catch { await ctx.reply('Could not revoke access. Please retry.').catch(()=>{}); }
  });

  const preflight=async(req,res,next)=>{
    res.set('Cache-Control','no-store, private');
    res.set('Referrer-Policy','no-referrer');
    const token=tokenFrom(req);
    if(!token||!tokenPattern.test(token))return res.status(401).json({error:'ADMIN_SESSION_REQUIRED'});
    try {
      const session=await getSessions().findOne({tokenHash:digest(token),expiresAt:{$gt:new Date()}},{projection:{_id:1,expiresAt:1}});
      if(!session||!adminIds.has(session._id))return res.status(401).json({error:'ADMIN_SESSION_REQUIRED'});
      req.smsAdminExpiresAt=session.expiresAt;
      return next();
    } catch { return res.status(503).json({error:'ADMIN_READ_UNAVAILABLE'}); }
  };
  const route=(path,work)=>app.get(prefix+path,preflight,async(req,res)=>{
    try { return res.json(await work(req)); }
    catch(error){return res.status(error.status||503).json({error:error.publicCode||'ADMIN_READ_UNAVAILABLE'});}
  });
  const reject=(status,publicCode)=>Object.assign(new Error(publicCode),{status,publicCode});
  route('/session',req=>({expiresAt:date(req.smsAdminExpiresAt.getTime())}));
  route('/payments',async req=>{
    const days=Number(req.query.days??7),offset=Number(req.query.offset??0);
    const {provider,status}=req.query;
    if(![1,7,30].includes(days)||!Number.isInteger(offset)||offset<0||offset>10000||
      (provider!==undefined&&!providers.includes(provider))||(status!==undefined&&(typeof status!=='string'||!Object.hasOwn(states,status))))
      throw reject(400,'INVALID_FILTER');
    const now=Date.now(),start=new Date(now-days*86400000).toISOString();
    const db=await getSnapshot('activity');
    const archive=await getArchive().find({receivedAt:{$gte:start}},{projection:eventFields}).sort({receivedAt:-1,_id:-1}).limit(10001).toArray();
    return reduceHistory([...(db.smsActivityEvents||[]),...archive.slice(0,10000)],
      {provider,status,days,offset,now,complete:archive.length<=10000});
  });
  route('/payments/:id',async req=>{
    const {id}=req.params;
    if(!eventKey.test(id))throw reject(404,'RECEIPT_NOT_FOUND');
    const data=await getSnapshot('details');
    const event=(data.smsActivityEvents||[]).find(x=>x.id===id||x.receiptId===id)||
      await getArchive().findOne({[id.startsWith('SMS-')?'id':'receiptId']:id});
    if(!event||event.isTest||event.sandbox||!state(event)||!providers.includes(event.paymentMethod))throw reject(404,'RECEIPT_NOT_FOUND');
    return detail(data,event,getSender());
  });
  route('/diagnostics',async()=>{
    const {smsBridge:bridge}=await getSnapshot('bridge');
    return diagnostics(bridge);
  });
}

module.exports={mount,detail,reduceHistory,diagnostics,snapshotProjection};
