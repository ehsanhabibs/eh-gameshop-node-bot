'use strict';

const { randomUUID, timingSafeEqual, createHash } = require('node:crypto');
const { VALID_EMAIL, updateYoutubeItemStatus, replaceYoutubeItem } = require('./youtube-requests');
const sandbox = require('./sandbox-reseller');
const customerPaid = require('./customer-paid-delivery');
const reviewRecovery=require('./youtube-review-recovery');
const {whatsappPolicy,managerAllowed,waSource,settleConfirmedFailure}=require('./shared-youtube-invite-engine');

const limit = 5;
const emailOf = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const isEmail = value => value.length <= 254 && VALID_EMAIL.test(value);
const terminal = item => ['Completed', 'Cancelled', 'Rejected'].includes(item.status);
const reserved = job => ['queued', 'sending', 'review', 'sent', 'cancel_queued', 'cancelling', 'cancel_review'].includes(job.state);

function mount({ app, bot, data, save, requireAdmin, retireSandboxTests=false, updateParent, notifyOwner, notifyWhatsapp=async()=>{}, notifyWhatsappProgress=async()=>{}, onCustomerResult=async()=>{} }) {
  const token = Buffer.from(process.env.YOUTUBE_FAMILY_WORKER_TOKEN || '');
  const managers = () => data.youtubeFamilyManagers ||= [];
  const jobs = () => data.youtubeFamilyInvites ||= [];
  const privateAdmin = ctx => ctx.chat?.type === 'private' && requireAdmin(ctx);
  const pendingOrders = () => [...(data.youtubeRequests || []), ...(data.orders || []).filter(o=>o.customerFamilyAuto===true)].filter(order => order.type === 'family' && (sandbox.isOrder(order) || (!order.sandbox && !order.isTest)));
  const orderTime=o=>Date.parse(o.createdAt)||0;
  const fifoOrders=()=>pendingOrders().slice().sort((a,b)=>Number(Boolean(a.sandbox))-Number(Boolean(b.sandbox))||orderTime(a)-orderTime(b));
  const fifoJobs=list=>list.slice().sort((a,b)=>(a.createdAt||0)-(b.createdAt||0));
  // Keep duplicate protection for uncertain jobs even if a verified test-only
  // scan proves the old reservation no longer occupies a physical slot.
  const capacityReserved=(job,manager)=>reserved(job)&&!(manager.testOnly&&job.source==='sandbox_live'&&job.state==='review'&&job.reason==='RESULT_UNKNOWN'&&job.reviewCapacityReleasedAt)&&!(!manager.testOnly&&job.state==='sent'&&job.googleCapacityReleasedAt);
  const occupied = manager => manager.initialUsed + jobs().filter(job => job.manager === manager.email && capacityReserved(job,manager)).length;
  // Reconcile only the baseline of a dedicated test manager, using a verified
  // overview from its authenticated worker. Never discard a tracked reservation.
  async function reconcileTestCapacity(manager, snapshot){
    if(!manager?.testOnly||!snapshot||!Number.isInteger(snapshot.free)||snapshot.free<0||snapshot.free>limit||
      !Array.isArray(snapshot.emails)||snapshot.emails.length>12||snapshot.emails.some(e=>typeof e!=='string'||!isEmail(emailOf(e))))return;
    const tracked=jobs().filter(j=>j.manager===manager.email&&capacityReserved(j,manager));
    if(tracked.some(j=>!['queued','sent','cancel_queued'].includes(j.state)))return;
    const physical=tracked.filter(j=>['sent','cancel_queued'].includes(j.state));
    const visible=new Set(snapshot.emails.map(emailOf));
    const googleUsed=limit-snapshot.free;
    // If a tracked invitation is missing, require explicit review/cancellation
    // instead of treating its absence as proof of release.
    if(physical.some(j=>!visible.has(j.email))||physical.length>googleUsed)return;
    const baseline=googleUsed-physical.length;
    if(baseline===manager.initialUsed)return;
    const previous=manager.initialUsed;
    manager.initialUsed=baseline;
    try{await save();}catch(error){manager.initialUsed=previous;throw error;}
    console.log('YOUTUBE_FAMILY_TEST_CAPACITY_SYNC',JSON.stringify({previousBaseline:previous,baseline,googleUsed,localUsed:occupied(manager)}));
  }
  // Only a complete scan of the dedicated sandbox manager can reconcile an
  // uncertain test invitation. Never infer absence from an overview email list.
  async function reconcileVerifiedTestScan(manager,snapshot){
    if(!manager?.testOnly||!snapshot?.complete)return;
    const tracked=jobs().filter(j=>j.manager===manager.email&&reserved(j));
    if(tracked.some(j=>['sending','cancelling','cancel_review','cancel_queued'].includes(j.state)))return;
    const visible=new Map(snapshot.members.map(m=>[m.email,m.state]));
    const uncertain=tracked.filter(j=>j.source==='sandbox_live'&&j.state==='review'&&j.reason==='RESULT_UNKNOWN');
    if(!uncertain.length)return;
    // Positive evidence of the exact recipient resolves an old test review.
    for(const j of uncertain){
      if(['invited','joined'].includes(visible.get(j.email))){
        await recordResult(j,'sent','GOOGLE_VERIFIED');
      }
    }
    const physical=tracked.filter(j=>j.state==='sent');
    if(physical.some(j=>!visible.has(j.email)))return;
    const baseline=limit-snapshot.free-physical.length;
    if(baseline<0)return;
    const signature=createHash('sha256').update(JSON.stringify([snapshot.free,[...visible].sort((a,b)=>a[0].localeCompare(b[0]))])).digest('hex');
    const now=Date.now(),before=manager.initialUsed,changes=[];
    for(const j of uncertain){
      if(j.state!=='review'||visible.has(j.email)||now-(j.resultAt||j.claimedAt||now)<60000)continue;
      if(j.reviewCapacityReleasedAt)continue;
      changes.push([j,{...j}]);
      if(j.reviewAbsentSignature===signature&&now-j.reviewAbsentAt>=15000){
        j.reviewCapacityReleasedAt=now;
        console.log('YOUTUBE_FAMILY_TEST_REVIEW_SLOT_RELEASED '+j.orderId);
      }else if(j.reviewAbsentSignature!==signature||!j.reviewAbsentAt){
        j.reviewAbsentSignature=signature;j.reviewAbsentAt=now;
      }
    }
    // Rebase only once all uncertain reservations have been accounted for.
    if(tracked.every(j=>['queued','sent'].includes(j.state)||!capacityReserved(j,manager)))manager.initialUsed=baseline;
    if(changes.length||before!==manager.initialUsed){
      try{await save();}catch(error){manager.initialUsed=before;for(const [j,old] of changes){for(const k of Object.keys(j))if(!(k in old))delete j[k];Object.assign(j,old);}throw error;}
    }
  }
  async function reconcileProductionCapacity(manager,snapshot,complete=false){
    if(!manager||manager.testOnly||!snapshot||!Number.isInteger(snapshot.free)||snapshot.free<0||snapshot.free>limit)return;
    const tracked=jobs().filter(j=>j.manager===manager.email&&reserved(j));
    if(tracked.some(j=>['sending','cancelling','review','cancel_review'].includes(j.state)))return;
    const physical=tracked.filter(j=>['sent','cancel_queued'].includes(j.state)&&capacityReserved(j,manager));
    const visible=new Set((snapshot.emails||snapshot.members?.map(m=>m.email)||[]).map(emailOf));
    const baseline=limit-snapshot.free-physical.length;
    if(baseline<0)return;
    if(baseline<manager.initialUsed&&((!complete&&!manager.autoCapacity)||physical.some(j=>!visible.has(j.email))))return;
    if(baseline===manager.initialUsed)return;
    const before=manager.initialUsed;manager.initialUsed=baseline;
    try{await save();}catch(error){manager.initialUsed=before;throw error;}
    console.log('YOUTUBE_FAMILY_PRODUCTION_CAPACITY_SYNC '+JSON.stringify({before,baseline,free:snapshot.free}));
  }

  // A full authenticated inspection enumerates every joined/pending member.
  // Release only physical capacity, never erase sent history or its duplicate
  // protection. A later full scan restores the reservation if it reappears.
  async function reconcileVerifiedProductionSlots(manager,snapshot){
    if(!manager||manager.testOnly||manager.personalOwnerId||!snapshot?.complete||
       !Number.isInteger(snapshot.free)||snapshot.free<0||snapshot.free>limit||
       !Array.isArray(snapshot.members)||snapshot.members.length!==limit-snapshot.free||
       snapshot.members.some(m=>!isEmail(emailOf(m.email))||!['joined','invited'].includes(m.state)))return false;
    const visible=new Set(snapshot.members.map(m=>emailOf(m.email)));
    if(visible.size!==snapshot.members.length)return false;
    const tracked=jobs().filter(j=>j.manager===manager.email&&reserved(j));
    if(tracked.some(j=>!['queued','sent'].includes(j.state)||replacementPending(j)))return false;
    const sent=tracked.filter(j=>j.state==='sent');
    // Ambiguous history is not safe to reconcile by recipient.
    if(new Set(sent.map(j=>emailOf(j.email))).size!==sent.length||sent.some(j=>!isEmail(emailOf(j.email))))return false;
    const matched=sent.filter(j=>visible.has(emailOf(j.email)));
    const baseline=limit-snapshot.free-matched.length;
    if(baseline<0)return false;
    const previous=manager.initialUsed,changed=[],now=Date.now();
    for(const j of sent){
      const present=visible.has(emailOf(j.email));
      if(present&&j.googleCapacityReleasedAt){changed.push([j,{...j}]);delete j.googleCapacityReleasedAt;}
      else if(!present&&!j.googleCapacityReleasedAt){
        changed.push([j,{...j}]);j.googleCapacityReleasedAt=now;
      }
    }
    if(!changed.length&&previous===baseline)return false;
    manager.initialUsed=baseline;
    try{await save();}catch(error){
      manager.initialUsed=previous;
      for(const [j,old] of changed){delete j.googleCapacityReleasedAt;Object.assign(j,old);}
      throw error;
    }
    console.info('YOUTUBE_FAMILY_PRODUCTION_SLOT_RECONCILED '+JSON.stringify({released:changed.filter(([j])=>j.googleCapacityReleasedAt).length,restored:changed.filter(([j])=>!j.googleCapacityReleasedAt).length,baseline,localUsed:occupied(manager),googleFree:snapshot.free}));
    return true;
  }
  const lastSlotInspection=new Map();
  const capacityDemandAt=new Map();
  function awaitingAutoFor(manager){
    return fifoOrders().some(o=>!sandbox.isOrder(o)&&o.deliveryMode==='Auto'&&autoPolicy(o)&&managerAllowed(o,manager,autoPolicy(o))&&['Pending Review','In Progress'].includes(o.status)&&(o.items||[]).some(i=>i.status==='Pending Review'&&!Number(i.replacementCount||0)&&isEmail(emailOf(i.email))&&!jobs().some(j=>j.orderId===o.id&&j.itemId===i.id)));
  }
  async function queueCapacityDemandScans(production){
    const now=Date.now();
    const candidates=production.filter(m=>!m.testOnly&&!m.personalOwnerId&&!held(m));
    for(const m of candidates){
      if((!knownFull(m)&&occupied(m)<limit)||pendingCheck(m.email)||now-(capacityDemandAt.get(m.email)||0)<300000)continue;
      const local=jobs().some(j=>j.manager===m.email&&j.state==='queued'&&j.source!=='sandbox_live');
      if(!local)continue;
      if(jobs().some(j=>j.manager===m.email&&['sending','cancelling','review','cancel_review'].includes(j.state)))continue;
      const q={id:randomUUID(),until:now+300000,stage:'queued',slotReconcile:true,explicit:true};
      const before=m.groupInspection;m.groupInspection={id:q.id,until:q.until,slotReconcile:true,explicit:true};
      try{await save();}catch(e){if(before)m.groupInspection=before;else delete m.groupInspection;throw e;}
      groupChecks.set(m.email,q);capacityDemandAt.set(m.email,now);
      console.info('YOUTUBE_FAMILY_ASSIGNED_ORDER_CAPACITY_CHECK');
    }
  }
  function needsSlotReconciliation(manager,capacity){
    if(!manager||manager.testOnly||manager.personalOwnerId||!Number.isInteger(capacity?.free)||capacity.free<0||capacity.free>limit)return false;
    const tracked=jobs().filter(j=>j.manager===manager.email&&reserved(j));
    if(tracked.some(j=>!['queued','sent'].includes(j.state)||replacementPending(j)))return false;
    const physical=tracked.filter(j=>j.state==='sent'&&capacityReserved(j,manager));
    const discrepancy=physical.length+manager.initialUsed!==limit-capacity.free||Array.isArray(capacity.emails)&&capacity.emails.length===limit-capacity.free&&physical.some(j=>!capacity.emails.map(emailOf).includes(j.email));
    const reappeared=Array.isArray(capacity.emails)&&tracked.some(j=>j.state==='sent'&&j.googleCapacityReleasedAt&&capacity.emails.map(emailOf).includes(j.email));
    if(!discrepancy&&!reappeared)return false;
    // Only inspect on demand for authorized waiting work, not on a timer.
    return awaitingAutoFor(manager)||tracked.some(j=>j.state==='queued'&&j.source!=='sandbox_live');
  }
  const lastAutoInspection=new Map();
  const lastSeen = new Map();
  const routeFeedback=new Map();
  const routeLogAt=new Map();
  const ready = manager => Date.now() - (lastSeen.get(manager.email) || 0) < 45000;
  let writes = Promise.resolve();
  const held=m=>Boolean(m?.deliveryHold);
  const knownFull=m=>!m?.testOnly&&Boolean(m?.verifiedFullAt);
  const autoBlocked=m=>held(m)||knownFull(m);
  const pendingCancellation=m=>Boolean(m&&!held(m)&&jobs().some(j=>j.manager===m.email&&['cancel_queued','cancelling'].includes(j.state)));
  const verificationHolds=new Set(['GOOGLE_VERIFICATION_REQUIRED','GOOGLE_LOGIN_REVIEW','GOOGLE_SEND_IDENTITY_CHECK','GOOGLE_APPROVAL_REQUIRED']);
  const managerState=m=>held(m)?(verificationHolds.has(holdReason(m))?'VERIFICATION REQUIRED':'INVITE RESTRICTED'):knownFull(m)?'FULL':ready(m)?'READY':'OFFLINE';
  async function rememberCapacity(m,snap,{explicit=false}={}){
    if(!m||m.testOnly||!snap?.complete||!Number.isInteger(snap.free)||snap.free<0||snap.free>limit)return;
    const previous=m.verifiedFullAt;
    if(snap.free===0){if(previous)return;m.verifiedFullAt=Date.now();}
    else if(previous&&explicit)delete m.verifiedFullAt;
    else return;
    try{await save();}catch(e){if(previous)m.verifiedFullAt=previous;else delete m.verifiedFullAt;throw e;}
    console.info('YOUTUBE_FAMILY_CAPACITY_STATE',m.email,m.verifiedFullAt?'FULL':'AVAILABLE');
  }

  const holdReason=m=>m?.deliveryHold?.reason||'';
  const restrictionReasons=new Set(['GOOGLE_SEND_IDENTITY_CHECK','GOOGLE_SEND_ELIGIBILITY_OR_CAPACITY','GOOGLE_APPROVAL_REQUIRED']);
  async function holdDelivery(m,reason){
    if(!m||m.testOnly||held(m))return false;
    m.deliveryHold={reason,at:Date.now()};
    try{await save();}catch(e){delete m.deliveryHold;throw e;}
    console.info('YOUTUBE_FAMILY_DELIVERY_HOLD',m.email,reason);
    return true;
  }
  const mayInspectHeld=(m,q)=>!autoBlocked(m)||Boolean(q&&q.explicit===true);


  const testAccount = () => data.resellers?.[sandbox.UID];
  const testJobs = () => jobs().filter(job => job.source === 'sandbox_live');
  const testOutstanding = () => testJobs().some(job => reserved(job));
  const testPolicy = () => retireSandboxTests?null:testAccount()?.youtubeFamilyLiveTest;
  const testArmed = policy => Boolean(policy?.enabled &&
    (policy.repeat ? managers().some(m=>m.testOnly&&m.email===policy.manager&&occupied(m)<limit) :
      !testOutstanding()&&!testJobs().some(job=>job.testRun===policy.run)));
  // Only new explicitly tagged repeat orders can enter the multi-slot queue.
  // Previously submitted manual requests never become live tests on upgrade.
  function classifyOrder(order){
    if(order.type!=='family')return 'Manual';
    const policy=autoPolicy(order);
    if(!policy)return 'Manual';
    if(sandbox.isOrder(order)){
      if(policy.repeat){
        if(!managers().some(m=>m.testOnly&&m.email===policy.manager))return 'Manual';
        order.autoFamilyRun=policy.run;
      }else if(!testArmed(policy))return 'Manual';
    }
    return 'Auto';
  }

  async function configureLiveTest(enabled, adminChatId, bootstrap, targetOrder, repeatManager) {
    if(retireSandboxTests&&enabled)return false;
    const account = testAccount();
    if (!account || (enabled && (!account.active || !account.creditAuthorized || testOutstanding()))) return false;
    const before = account.youtubeFamilyLiveTest;
    account.youtubeFamilyLiveTest = { enabled, since: Date.now(), run: randomUUID(), adminChatId,
      bootstrap: bootstrap || before?.bootstrap, ...(targetOrder ? { targetOrder } : {}), ...(repeatManager ? { repeat:true, manager:repeatManager } : {}) };
    try { await save(); }
    catch (error) { account.youtubeFamilyLiveTest = before; throw error; }
    console.log('YOUTUBE_FAMILY_SANDBOX_MODE', enabled ? (repeatManager?'REPEAT_CAPACITY':'ARMED_ONE_INVITE') : 'OFF');
    return true;
  }

  function autoPolicy(order, overridePolicy) {
    if(order?.adminHold)return null;
    if(retireSandboxTests&&(order?.sandbox||order?.isTest))return null;
    if(order.customerFamilyAuto)return token.length>=32?customerPaid.familyPolicy(data,order,String(process.env.ADMIN_IDS||'').split(/[ ,]+/).find(id=>/^\d+$/.test(id))):null;
    if(waSource(order))return token.length>=32?whatsappPolicy(data,order):null;
    const reseller = data.resellers?.[String(order.resellerId)];
    const liveTest = sandbox.isOrder(order);
    const policy = liveTest ? (overridePolicy || reseller?.youtubeFamilyLiveTest) : reseller?.youtubeFamilyAuto;
    if (liveTest && (!policy?.run || (!policy.repeat&&order.items?.length!==1))) return null;
    if (order.source !== 'reseller_telegram' || !reseller?.active || !reseller.creditAuthorized || !policy?.enabled ||
        !['Pending Review', 'In Progress'].includes(order.status) ||
        !(liveTest && policy.targetOrder ? order.id === policy.targetOrder : Date.parse(order.createdAt) >= policy.since) || String(order.customerId) !== String(order.resellerId)) return null;
    const ledger = (data.ledger || []).find(entry => entry.orderId === order.id &&
      String(entry.resellerId) === String(order.resellerId) && entry.type === 'SALE_DUE' &&
      Number(entry.debit) === Number(order.price) && Number(entry.debit) > 0 &&
      (liveTest ? entry.sandbox === true && entry.isTest === true : !entry.sandbox && !entry.isTest));
    return ledger ? policy : null;
  }

  function testOrderBlock(order, policy) {
    if (!sandbox.isOrder(order) || order.type !== 'family') return 'NOT_SANDBOX_FAMILY';
    if (!policy?.repeat&&order.items?.length !== 1) return 'ONE_EMAIL_REQUIRED';
    if (!autoPolicy(order, policy)) return 'ORDER_OR_CREDIT_NOT_ELIGIBLE';
    if(policy?.repeat){
      if(order.autoFamilyRun!==policy.run)return 'MANUAL_OR_OLD_TEST_ORDER';
      return order.items.some(item=>item.status==='Pending Review'&&!Number(item.replacementCount||0)&&isEmail(emailOf(item.email))&&!jobs().some(job=>(job.orderId===order.id&&job.itemId===item.id)||(job.email===emailOf(item.email)&&reserved(job))))?'':'NO_ELIGIBLE_ITEMS';
    }
    const item = order.items[0], email = emailOf(item.email);
    if (item.status !== 'Pending Review' || Number(item.replacementCount || 0) || !isEmail(email)) return 'ITEM_NOT_ELIGIBLE';
    if (jobs().some(job => (job.orderId === order.id && job.itemId === item.id&&!job.emailCorrectionSupersededAt) || (job.email === email && reserved(job)))) return 'EXISTING_INVITE_JOB';
    if (pendingOrders().flatMap(o => o.items || []).filter(i=>!terminal(i)&&emailOf(i.email)===email).length!==1) return 'DUPLICATE_OPEN_EMAIL';
    return '';
  }

  // Only a confirmed pre-Send failure (or confirmed cancellation) is safe
  // to ignore as historical for a NEW repeat sandbox order. Never ignore
  // unknown outcomes, active reservations, production orders or other managers.
  function historicalTestItem(order,item,manager){
    if(!sandbox.isOrder(order))return false;
    const related=jobs().filter(j=>j.orderId===order.id&&j.itemId===item.id&&j.email===emailOf(item.email));
    return related.length>0&&!related.some(reserved)&&related.every(j=>j.source==='sandbox_live'&&j.manager===manager.email&&
      (j.state==='cancelled'||(j.state==='failed'&&j.reason==='GOOGLE_SEND_NOT_READY')));
  }
  const lastQueueReason=new Map();
  function logTestQueueReason(order,item,manager,reason){
    const key=order.id+':'+item.id,signature=reason+':'+occupied(manager);
    if(lastQueueReason.get(key)===signature)return;
    if(lastQueueReason.size>=500)lastQueueReason.delete(lastQueueReason.keys().next().value);
    lastQueueReason.set(key,signature);
    console.log('YOUTUBE_FAMILY_TEST_QUEUE_STATUS '+JSON.stringify({orderId:order.id,itemId:item.id,reason,used:occupied(manager),limit}));
  }
  function logRepeatBlockers(manager){
    const policy=testPolicy();
    if(!policy?.enabled||!policy.repeat||policy.manager!==manager.email||!manager.testOnly)return;
    for(const order of pendingOrders().filter(o=>sandbox.isOrder(o)&&o.autoFamilyRun===policy.run&&autoPolicy(o))){
      for(const item of order.items||[]){
        if(item.status!=='Pending Review'||jobs().some(j=>j.orderId===order.id&&j.itemId===item.id))continue;
        const email=emailOf(item.email);
        const reason=occupied(manager)>=limit?'WAITING_FOR_FREE_SLOT':
          jobs().some(j=>j.email===email&&reserved(j))?'EMAIL_ALREADY_RESERVED':
          pendingOrders().flatMap(o=>(o.items||[]).filter(i=>!historicalTestItem(o,i,manager))).filter(i=>!terminal(i)&&emailOf(i.email)===email).length!==1?'DUPLICATE_OPEN_EMAIL':
          !isEmail(email)||Number(item.replacementCount||0)?'ITEM_NOT_ELIGIBLE':'ELIGIBLE';
        logTestQueueReason(order,item,manager,reason);
      }
    }
  }
  // Recover only explicitly approved production attempts that failed BEFORE
  // Send. Keep prior attempts, ledger, and uncertain/sent reservations intact.
  const retryableReasons=new Set(['GOOGLE_SEND_NOT_READY','GOOGLE_PAGE_UNAVAILABLE','GOOGLE_RECHECK_UNSENT']);
  const currentHistory=(order,item)=>jobs().filter(j=>j.orderId===order.id&&j.itemId===item.id&&!j.emailCorrectionSupersededAt);
  async function queueSafeRetries(manager){
    if(!manager||manager.testOnly||autoBlocked(manager)||occupied(manager)>=limit)return;
    const added=[];
    const now=Date.now();
    for(const order of fifoOrders()){
      if(sandbox.isOrder(order)||!['Pending Review','In Progress'].includes(order.status)||!managerAllowed(order,manager,autoPolicy(order)))continue;
      for(const item of order.items||[]){
        if(occupied(manager)>=limit)break;
        const email=emailOf(item.email);
        if(item.status!=='Pending Review'||!isEmail(email)||Number(item.replacementCount||0))continue;
        const history=currentHistory(order,item);
        if(!history.length||history.some(j=>j.state!=='failed'||j.email!==email||!retryableReasons.has(j.reason)))continue;
        const last=history[history.length-1];
        // One bounded retry after complete absence evidence, on the same manager.
        // Never switch accounts to evade provider restrictions.
        if(history.some(j=>j.reason==='GOOGLE_RECHECK_UNSENT')){
          const snap=groupSnapshots.get(manager.email);
          if(last.reason!=='GOOGLE_RECHECK_UNSENT'||history.filter(j=>j.reason==='GOOGLE_RECHECK_UNSENT').length!==1||last.manager!==manager.email||
            !ready(manager)||!reviewRecovery.complete(snap)||!last.reviewRecovery?.absentVerifiedAt||snap.at<last.reviewRecovery.absentVerifiedAt||Date.now()-snap.at>180000||
            snap.free<=0||snap.members.some(m=>m.email===email))continue;
        }
        const attempt=history.filter(j=>j.autoRetry===true).length;
        if(attempt>=2||!Number.isFinite(last.resultAt)||now-last.resultAt<(last.reason==='GOOGLE_RECHECK_UNSENT'?0:attempt===0?30000:60000))continue;
        if(!['manual','auto'].includes(last.source)||last.source==='auto'&&!autoPolicy(order))continue;
        if(jobs().some(j=>j.email===email&&reserved(j)))continue;
        if(pendingOrders().filter(o=>!sandbox.isOrder(o)).flatMap(o=>o.items||[]).filter(i=>!terminal(i)&&emailOf(i.email)===email).length!==1)continue;
        const job={id:randomUUID(),email,manager:manager.email,orderId:order.id,itemId:item.id,state:'queued',source:last.source,adminChatId:last.adminChatId,createdAt:now,autoRetry:true,retryAttempt:attempt+1,retryOf:last.id};
        jobs().push(job);added.push({job,order,item});
      }
    }
    if(!added.length)return;
    try{await save();}catch(error){jobs().splice(jobs().length-added.length,added.length);throw error;}
    for(const {job,order,item} of added){audit(job,'auto_retry_queued',order,item);publishProgress(job,'queued');}
  }

  // Read-only, bounded production queue diagnostics. Do not expose emails or
  // customer IDs, release reservations, or bypass any authorization.
  const queueDiagnosticCache=new Map();
  function autoQueueBlock(order,item,manager,capacity){
    const policy=autoPolicy(order), email=emailOf(item.email);
    if(token.length<32)return 'WORKER_TOKEN_UNCONFIGURED';
    if(!policy)return 'AUTO_POLICY_OR_LEDGER_NOT_ELIGIBLE';
    if(autoBlocked(manager))return knownFull(manager)?'GOOGLE_CAPACITY_FULL':'MANAGER_DELIVERY_HOLD';
    if(!managerAllowed(order,manager,policy))return 'MANAGER_NOT_ELIGIBLE';
    if(occupied(manager)>=limit)return 'LOCAL_CAPACITY_FULL';
    if(Number.isInteger(capacity?.free)&&capacity.free===0)return 'GOOGLE_CAPACITY_FULL';
    if(item.status!=='Pending Review')return 'ITEM_STATUS_NOT_PENDING';
    if(Number(item.replacementCount||0))return 'REPLACEMENT_REQUIRES_REVIEW';
    if(!isEmail(email))return 'INVALID_RECIPIENT';
    if(replacementTargetReserved(email))return 'REPLACEMENT_EMAIL_RESERVED';
    if(currentHistory(order,item).length)return 'EXISTING_ITEM_JOB';
    if(jobs().some(j=>j.email===email&&reserved(j)))return 'EMAIL_ALREADY_RESERVED';
    if(pendingOrders().filter(o=>!o.sandbox).flatMap(o=>o.items||[]).filter(i=>!terminal(i)&&emailOf(i.email)===email).length!==1)return 'DUPLICATE_OPEN_EMAIL';
    return 'ELIGIBLE';
  }
  function logAutoQueueDiagnostics(manager,capacity){
    if(!manager||manager.testOnly)return;
    for(const order of fifoOrders().filter(o=>!sandbox.isOrder(o)&&o.deliveryMode==='Auto'&&['Pending Review','In Progress'].includes(o.status)).slice(-30)){
      for(const item of (order.items||[]).filter(i=>!terminal(i)&&!jobs().some(j=>j.orderId===order.id&&j.itemId===i.id))){
        const reason=autoQueueBlock(order,item,manager,capacity);
        const tracked=jobs().filter(j=>j.manager===manager.email&&capacityReserved(j,manager));
        const info={orderId:order.id,reason,baseline:manager.initialUsed,localUsed:occupied(manager),googleFree:Number.isInteger(capacity?.free)?capacity.free:null,review:tracked.filter(j=>['review','cancel_review'].includes(j.state)).length,sent:tracked.filter(j=>['sent','cancel_queued'].includes(j.state)).length,queued:tracked.filter(j=>j.state==='queued').length};
        const key=order.id+':'+item.id+':'+manager.email,signature=JSON.stringify(info),previous=queueDiagnosticCache.get(key);
        if(previous?.signature===signature&&Date.now()-previous.at<300000)continue;
        if(queueDiagnosticCache.size>=500)queueDiagnosticCache.delete(queueDiagnosticCache.keys().next().value);
        queueDiagnosticCache.set(key,{signature,at:Date.now()});
        console.info('YOUTUBE_FAMILY_AUTO_BLOCK '+signature);
      }
    }
  }
  async function queueAutomatic(managerEmail,{productionOnly=false,allowRetry=false}={}) {
    const manager = managers().find(account => account.email === managerEmail);
    if(!manager||token.length<32||autoBlocked(manager))return;
    logRepeatBlockers(manager);
    if(occupied(manager)>=limit)return;
    if(allowRetry)await queueSafeRetries(manager);
    const added = [];
    for (const order of fifoOrders()) {
      const policy = autoPolicy(order);
      const liveTest = sandbox.isOrder(order);
      if(productionOnly&&liveTest)continue;
      if (liveTest && (!testArmed(policy) || testOrderBlock(order, policy) || (policy.manager && policy.manager !== manager.email) || (manager.testOnly && policy.manager !== manager.email) || (!policy.repeat&&jobs().some(job => job.manager === manager.email && ['queued', 'sending'].includes(job.state))))) continue;
      if (!liveTest && !managerAllowed(order,manager,policy)) continue;
      if (!policy || !['Pending Review', 'In Progress'].includes(order.status)) continue;
      for (const item of order.items || []) {
        if (occupied(manager) >= limit || (liveTest&&!policy.repeat&&!testArmed(policy))) break;
        const email = emailOf(item.email);
        if (item.status !== 'Pending Review' || Number(item.replacementCount || 0) || !isEmail(email) || replacementTargetReserved(email) ||
            jobs().some(job => (job.orderId === order.id && job.itemId === item.id) || (job.email === email && reserved(job)))) continue;
        // Do not pick an address appearing on more than one open order item.
        if (pendingOrders().filter(o => liveTest || !o.sandbox).flatMap(o => (o.items||[]).filter(i=>{
          // A confirmed cancelled test is historical, even if its order has
          // not yet been restored for accounting. All real orders still count.
          return !(liveTest&&policy.repeat&&historicalTestItem(o,i,manager));
        })).filter(i => !terminal(i) && emailOf(i.email) === email).length !== 1) continue;
        const job = { id: randomUUID(), email, manager: manager.email, orderId: order.id, itemId: item.id,
          state: 'queued', source: liveTest ? 'sandbox_live' : 'auto', ...(liveTest ? { testRun: policy.run } : {}), adminChatId: policy.adminChatId, createdAt: Date.now() };
        jobs().push(job);
        added.push({ job, order, item });
      }
    }
    if (!added.length) return;
    try { await save(); }
    catch (error) { jobs().splice(jobs().length - added.length, added.length); throw error; }
    for (const { job, order, item } of added) {
      audit(job, job.source === 'sandbox_live' ? 'sandbox_live_queued' : 'auto_queued', order, item);
      publishProgress(job,'queued'); if(job.source==='sandbox_live')void reportQueuedTest(job);
    }
  }

  function audit(job, event, order, item) {
    console.log('YOUTUBE_FAMILY_AUDIT ' + JSON.stringify({
      event, orderId: job.orderId, itemId: job.itemId, jobId: job.id,
      state: job.state, source: job.source, retryAttempt:job.retryAttempt, reason: job.reason, cancelReason: job.cancelReason, orderStatus: order?.status, itemStatus: item?.status
    }));
  }

  function write(operation) {
    const task = writes.then(operation);
    writes = task.catch(() => {});
    return task;
  }

  async function initialize() {
    await restoreGroupChecks();
    // Only edit already tracked recent multi-item cards; no new invitations.
    await repairCompletedProgress().catch(()=>console.warn('YOUTUBE_FAMILY_PROGRESS_REPAIR_FAILED'));
    const bootstrap = process.env.YOUTUBE_FAMILY_SANDBOX_TEST_BOOTSTRAP;
    if (!retireSandboxTests && bootstrap && /^[a-zA-Z0-9-]{1,64}$/.test(bootstrap) && testPolicy()?.bootstrap !== bootstrap) {
      const admin = String(process.env.ADMIN_IDS || '').split(/[ ,]+/).find(id => /^\d+$/.test(id));
      if (admin) await write(async () => {
        if (testPolicy()?.bootstrap === bootstrap) return;
        if (!await configureLiveTest(true, admin, bootstrap)) console.warn('YOUTUBE_FAMILY_SANDBOX_MODE_NOT_ARMED');
      });
    }
    const config = process.env.YOUTUBE_FAMILY_BOOTSTRAP_MANAGER;
    if (!config) return;
    const [raw, used, extra] = config.trim().split(/\s+/);
    const email = emailOf(raw);
    if (!isEmail(email) || !/^[0-5]$/.test(used) || extra) {
      console.warn('YOUTUBE_FAMILY_BOOTSTRAP_MANAGER_INVALID');
      return;
    }
    await write(async () => {
      if (managers().some(manager => manager.email === email)) return;
      managers().push({ email, initialUsed: Number(used) });
      try { await save(); }
      catch (error) { managers().pop(); throw error; }
    });
  }

  const loginRequestActive=m=>m?.loginRequest?.state==='queued'&&m.loginRequest.until>Date.now();
  const loginCards=m=>[m?.loginRequest,...(Array.isArray(m?.loginHistory)?m.loginHistory:[])].filter(Boolean);
  function archiveLoginCard(manager){
    const previous=manager.loginRequest;
    if(!previous?.messageId)return;
    manager.loginHistory=[previous,...(manager.loginHistory||[]).filter(q=>q.id!==previous.id)].slice(0,50);
  }
  async function requestManagerLogin(ctx,email){
    if(token.length<32)throw Error('Family worker not configured.');
    const manager=managers().find(m=>m.email===email);
    if(!manager)return ctx.reply('Register the manager first: /invitemanager '+email);
    const before=manager.loginRequest,history=manager.loginHistory;
    if(loginRequestActive(manager))return ctx.reply('Manager login already queued. /invitestatus');
    archiveLoginCard(manager);
    manager.loginRequest={id:randomUUID(),state:'queued',createdAt:Date.now(),explicit:true,until:Date.now()+15*60000,chatId:ctx.chat.id};
    try{await save();}catch(e){manager.loginRequest=before; if(history)manager.loginHistory=history;else delete manager.loginHistory;throw e;}
    // Each accepted command sends a new message. Only its own reference is edited.
    await publishLoginCard(manager,manager.loginRequest,ctx);
    return;
  }
  function adminCommand(name, command) {
    bot.command(name, async ctx => {
      if (!await privateAdmin(ctx)) return;
      const args = ctx.message.text.trim().split(/\s+/).slice(1);
      try { return await command(ctx, args); }
      catch {
        console.error('YOUTUBE_FAMILY_COMMAND_NOT_SAVED', name);
        return ctx.reply('Family Invite-এর কাজ সেভ হয়নি। /invitestatus দিয়ে মিলিয়ে দেখো।');
      }
    });
  }

  adminCommand('ytlink',async(ctx,[raw,extra])=>{
    const email=emailOf(raw);if(!isEmail(email)||extra)return ctx.reply('/ytlink manager@example.com');
    return write(()=>requestManagerLogin(ctx,email));
  });
  adminCommand('ythold',async(ctx,[raw,extra])=>{
    const email=emailOf(raw),m=managers().find(a=>a.email===email&&!a.testOnly);
    if(!m||extra)return ctx.reply('/ythold MANAGER_EMAIL');
    return write(async()=>{
      await holdDelivery(m,'ADMIN_VERIFICATION_HOLD');
      return ctx.reply('DELIVERY HOLD · '+email+'\nExisting orders and reservations preserved. Resolve Google verification before /ytlink and /ytresume.');
    });
  });
  async function resumeHeld(ctx,email){
    const m=managers().find(a=>a.email===email&&!a.testOnly);
    if(!m||!held(m))return ctx.reply('No delivery hold for this manager.');
    const snap=groupSnapshots.get(email),login=m.loginRequest;
    if(!login||login.explicit!==true||login.state!=='verified'||!(login.finishedAt>=m.deliveryHold.at)||
      !snap?.complete||snap.stale||snap.at<login.finishedAt||Date.now()-snap.at>300000)
      return ctx.reply('First finish Google verification using VERIFY / LOGIN and wait for a complete fresh Google capacity check. Hold retained.');
    const old=m.deliveryHold;delete m.deliveryHold;
    try{await save();}catch(e){m.deliveryHold=old;throw e;}
    console.info('YOUTUBE_FAMILY_DELIVERY_RESUMED',email);
    return ctx.reply((knownFull(m)?'FULL · ':'DELIVERY RESUMED · ')+email+'\nProvider restriction resolution confirmed by admin. Existing queue preserved.');
  }
  adminCommand('ytresume',async(ctx,[raw,confirmation,extra])=>{
    const email=emailOf(raw);
    if(!isEmail(email)||confirmation!=='confirmed'||extra)return ctx.reply('/ytresume MANAGER_EMAIL confirmed — only after Google verification and any provider restriction are resolved.');
    return write(()=>resumeHeld(ctx,email));
  });
  adminCommand('ythelp', async ctx => {
    return ctx.reply([
      '▶️ YOUTUBE FAMILY · ADMIN HELP',
      '',
      'INVITE & STATUS',
      '/invite — button-based Family Invite panel',
      '/invite customer@example.com [ORDER_ID] — পাঠাও',
      '/invitestatus — Manager, slot, job status',
      '/ytcancel ORDER_ID — cancel entirely undelivered Family order after verification',
      '/inv EMAIL — invite only; no order or charge',
      '/can EMAIL — cancel pending invitation only; no order or charge changes',
      '/ythold MANAGER_EMAIL — pause delivery; preserve orders',
      '/ytresume MANAGER_EMAIL confirmed — after verified login, fresh complete scan and resolved provider restriction',
      '/invitemanager manager@example.com 1 — Manager যোগ; 1 = আগে ব্যবহৃত slot',
      '/invitemanager test@example.com 0 test — test-only manager (no real orders)',
      '/invitetest repeat test@example.com — repeat new Sandbox orders up to available slots',
      '/crlink — Google Family ট্যাব খুলতে runner dashboard',
      '/ytlink manager@example.com — verified login / restore',
      '/invreplace ORDER_ID old@example.com new@example.com — correct undelivered email or replace verified pending invitation',
      '',
      'AUTO DELIVERY',
      '/inviteauto RESELLER_ID on — অনুমোদিত reseller auto invite',
      '/inviteauto RESELLER_ID off — নতুন auto invite বন্ধ',
      '/inviteauto RESELLER_ID status — permission check',
      '',
      'CANCEL & REVIEW',
      '/invitecancel customer@example.com [ORDER_ID] — pending invite বাতিল; joined member নয়',
      '/invitereview customer@example.com sent|unsent — Google-এ দেখে নিশ্চিত করো',
      '/invitecancelreview customer@example.com cancelled|keep — বাতিল যাচাইয়ের ফল সেভ',
      '',
      'SANDBOX LIVE TEST',
      '/invitetest on — পরবর্তী একটি নতুন, এক-ইমেইলের sandbox family order বাস্তবে পাঠানোর অনুমতি',
      '/invitetest order ORDER_ID — নির্দিষ্ট পুরোনো pending Sandbox Family order-এর একবার live test',
      '/invitetest off — নতুন live test বন্ধ',
      '/invitetest status — live test state',
      '/sandbox — confirmed cancellation-এর পরে test order restore',
      '',
      '/youtube — YouTube request menu',
      'Invite sent মানে email invitation পাঠানো হয়েছে; recipient accept করা আলাদা।',
      'Live test বাস্তব slot নেয়। নিজের test email ব্যবহার করো, accept না করে cancel করো।'
    ].join('\n'));
  });

  adminCommand('invitetest', async (ctx, [mode, orderId, extra]) => {
    if(retireSandboxTests)return ctx.reply('Sandbox invitation tests are retired in production.');
    if (!['on', 'off', 'status', 'order', 'repeat'].includes(mode) || extra || (['order','repeat'].includes(mode) ? !orderId : Boolean(orderId))) return ctx.reply('/invitetest on|off|status\n/invitetest order ORDER_ID\n/invitetest repeat TEST_MANAGER_EMAIL');
    return write(async () => {
      if (mode === 'status') {
        const policy = testPolicy();
        const pending = pendingOrders().filter(sandbox.isOrder).filter(o=>!['Completed','Cancelled','Rejected'].includes(o.status)).slice(-6);
        const managerStatus = managers().map(m=>m.email+' · '+occupied(m)+'/'+limit+' · '+(m.testOnly?'TEST ONLY · ':'')+(ready(m)?'Worker ready':'Worker offline')).join('\n');
        return ctx.reply(['Sandbox Live Test: ' + (testArmed(policy) ? (policy.repeat?'REPEAT READY · available slots':'ARMED (one invite)') :
          policy?.enabled&&policy.repeat?'REPEAT ON · NO FREE SLOT':testOutstanding() ? 'ACTIVE / CLEANUP REQUIRED' : policy?.enabled ? 'USED — rearm required' : 'OFF'),
          ...(policy?.targetOrder?['Target: '+policy.targetOrder]:[]),
          ...(policy?.manager?['Test manager: '+policy.manager]:[]),
          managerStatus || 'Family Manager not configured',
          ...pending.map(o=>o.id+' · '+(!policy?.enabled?'TEST_OFF':policy.repeat&&!testArmed(policy)?'WAITING_FOR_FREE_SLOT':!policy.repeat&&testOutstanding()?'CLEANUP_REQUIRED':!testArmed(policy)?'REARM_REQUIRED':
            testOrderBlock(o,policy)||'ELIGIBLE · waiting for worker/slot')),
          ...(pending.length?[]:['No pending Sandbox Family orders']),
          ...testJobs().slice(-3).map(job=>job.orderId+' · '+job.state)].join('\n').slice(0,3900));
      }
      if(mode==='repeat'){
        const email=emailOf(orderId),m=managers().find(m=>m.email===email&&m.testOnly);
        if(!m)return ctx.reply('Register a separate test manager first: /invitemanager TEST_EMAIL 0 test');
        if(testPolicy()?.enabled&&testPolicy()?.repeat&&testPolicy()?.manager===email)return ctx.reply('REPEAT TEST ON · '+email+' · '+Math.max(0,limit-occupied(m))+' free slots');
        if(testOutstanding())return ctx.reply('Cancel/review outstanding test invite before changing manager.');
        if(!await configureLiveTest(true,ctx.chat.id,undefined,undefined,email))return ctx.reply('Sandbox must be active and credit authorized.');
        return ctx.reply('REPEAT TEST ON · '+email+'\nNew Sandbox Family orders use all available slots. Additional requests wait for a free slot. Cancel pending invitations to release slots. Select this manager in the Chrome runner and sign in.');
      }
      if (mode === 'order') {
        if (testOutstanding()) return ctx.reply('Cancel/review outstanding test invite first.');
        const matches=pendingOrders().filter(o=>sandbox.isOrder(o)&&o.id.toLowerCase()===orderId.toLowerCase());
        if(matches.length!==1)return ctx.reply('Pending Sandbox Family order not found.');
        const order=matches[0], policy={enabled:true,run:'preview',targetOrder:order.id};
        const reason=testOrderBlock(order,policy);
        if(reason)return ctx.reply(order.id+' · '+reason);
        if(!await configureLiveTest(true,ctx.chat.id,undefined,order.id))return ctx.reply('Sandbox must be active and credit authorized.');
        console.log('YOUTUBE_FAMILY_SANDBOX_TARGET_ARMED',order.id);
        return ctx.reply(order.id+' · Live test armed for this order only. Waiting for Family Worker and available slot. Do not accept the test invitation; cancel before Restore.');
      }
      if (mode === 'on' && testArmed(testPolicy())) return ctx.reply('Sandbox Live Test already armed for one '+(testPolicy()?.targetOrder?'specific order: '+testPolicy().targetOrder:'new order.'));
      if (!await configureLiveTest(mode === 'on', ctx.chat.id)) return ctx.reply('Sandbox must be active and credit authorized; cancel/review outstanding test invite before rearming.');
      return ctx.reply(mode === 'on' ? 'Live test ON · one new single-email Sandbox Family order. Use your own test address. Do not accept the invite; cancel before Restore.' :
        'Live test OFF · new test jobs disabled. Existing sent/uncertain invites still require cleanup.');
    });
  });

  adminCommand('invitemanager', async (ctx, args) => {
    const email = emailOf(args[0]);
    if (!isEmail(email) || args.length > 3 || (args[1] !== undefined && !/^[0-5]$/.test(args[1])) || (args[2]!==undefined&&args[2]!=='test')) {
      return ctx.reply('/invitemanager manager@example.com 0\nশেষ সংখ্যাটি আগে থেকে Google-এ থাকা সদস্য ও pending invite-এর মোট সংখ্যা।');
    }
    return write(async () => {
      if (managers().some(manager => manager.email === email)) return ctx.reply('এই Family Manager আগেই যোগ করা হয়েছে।');
      const manager = { email, initialUsed: Number(args[1] || 0), ...(args[2]==='test'?{testOnly:true}:args[1]===undefined?{autoCapacity:true}:{}) };
      managers().push(manager);
      try { await save(); }
      catch (error) { managers().pop(); throw error; }
      return ctx.reply(`Family Manager যোগ হয়েছে। স্লট ${manager.initialUsed}/${limit}।${manager.testOnly?' · TEST ONLY':''}`);
    });
  });

  async function notifyAutoEnabled(id){
    const html='<h2>▶️ YouTube Premium</h2><p>Family invitation</p><table bordered><tr><td><b>AUTOMATIC DELIVERY</b><br/><tg-button type="callback_data" style="success" data="ytf:auto-enabled">✓ AUTO INVITE ENABLED</tg-button></td></tr><tr><td>Your YouTube Family orders can now be processed automatically.<br/><br/>✓ Submit your customer’s email<br/>✓ Track the invitation status<br/>✓ Receive a confirmation when sent</td></tr></table><p>Delivery starts when the Family Manager and a slot are available. Exceptions are reviewed by Admin.</p><tg-button-row><tg-button type="callback_data" style="primary" data="rs:menu">RESELLER MENU</tg-button></tg-button-row>';
    try{
      if(typeof bot.telegram.callApi==='function'){
        await bot.telegram.callApi('sendRichMessage',{chat_id:Number(id),rich_message:{html}});
      }else{
        await bot.telegram.sendMessage(Number(id),'▶️ <b>YouTube Premium</b>\nFamily invitation\n\n✅ <b>AUTO INVITE ENABLED</b>\nYour new Family orders can be processed automatically when the manager and a slot are available. Exceptions go to Admin review.',{parse_mode:'HTML'});
      }
      return true;
    }catch(error){
      // Only fall back for an explicit unsupported Rich Message request.
      // A transport timeout might already have delivered the original notice.
      if(/400|method not found|unsupported/i.test(String(error?.response?.error_code||error?.message||''))){
        try{await bot.telegram.sendMessage(Number(id),'▶️ <b>YouTube Premium</b>\nFamily invitation\n\n✅ <b>AUTO INVITE ENABLED</b>\nNew Family orders are processed automatically when a manager and slot are available.',{parse_mode:'HTML'});return true;}catch{}
      }
      console.warn('YOUTUBE_FAMILY_AUTO_ENABLE_NOTICE_FAILED');return false;
    }
  }
  if(typeof bot.action==='function')bot.action('ytf:auto-enabled',async ctx=>{
    const r=data.resellers?.[String(ctx.from?.id)];
    await ctx.answerCbQuery(r?.youtubeFamilyAuto?.enabled?'Auto Invite is enabled.':'Auto Invite is currently disabled.');
  });
  adminCommand('inviteauto', async (ctx, [id, mode, extra]) => {
    if (!/^\d+$/.test(id || '') || !['on', 'off', 'status'].includes(mode) || extra) return ctx.reply('/inviteauto RESELLER_ID on|off|status');
    return write(async () => {
      const reseller = data.resellers?.[id];
      if (!reseller) return ctx.reply('Reseller not found.');
      if (mode === 'status') return ctx.reply(`Auto Invite ${reseller.youtubeFamilyAuto?.enabled ? 'ON' : 'OFF'} · ${id}`);
      if (mode === 'on' && (!reseller.active || !reseller.creditAuthorized)) return ctx.reply('Active reseller credit authorization required.');
      if (mode === 'on' && reseller.youtubeFamilyAuto?.enabled) return ctx.reply('Auto Invite already ON.');
      const previous = reseller.youtubeFamilyAuto;
      reseller.youtubeFamilyAuto = { enabled: mode === 'on', since: Date.now(), adminChatId: ctx.chat.id };
      try { await save(); }
      catch (error) { reseller.youtubeFamilyAuto = previous; throw error; }
      const notice=mode==='on'?await notifyAutoEnabled(id):null;
      return ctx.reply(`Auto Invite ${mode.toUpperCase()} · ${id}\nOnly new authorized Family orders. Already sending jobs may finish.${mode==='on'?(notice?'\nReseller notification sent.':'\nReseller notification not confirmed; Auto Invite is still enabled.'):''}`);
    });
  });

  adminCommand('wpinviteauto',async(ctx,[id,mode,extra])=>{
    if(!/^(?:\d+|WA-[a-f0-9]{12})$/.test(id||"")||!["on","off","status"].includes(mode)||extra)return ctx.reply("/wpinviteauto RESELLER_ID on|off|status");
    return write(async()=>{
      const r=data.resellers?.[id];
      if(!r||r.removedAt||r.active!==true||sandbox.isOwner(id))return ctx.reply("Active reseller required.");
      if(mode==="status")return ctx.reply("WhatsApp Auto Invite "+(require("./shared-youtube-invite-engine").whatsappGrant(r,id)?.enabled?"ON":"OFF"));
      if(mode==="on"&&(!r.creditAuthorized||r.whatsappLink?.membershipCreatedAt!==r.createdAt||!r.whatsappLink?.phoneHash))return ctx.reply("Active credit and a verified WhatsApp link are required.");
      if(mode==="on"&&r.whatsappYoutubeAuto?.enabled)return ctx.reply("WhatsApp Auto Invite already ON.");
      const before=r.whatsappYoutubeAuto;
      r.whatsappYoutubeAuto={enabled:mode==="on",since:Date.now(),adminChatId:ctx.chat.id};
      try{await save();}catch(e){if(before===undefined)delete r.whatsappYoutubeAuto;else r.whatsappYoutubeAuto=before;throw e;}
      return ctx.reply("WhatsApp Auto Invite "+mode.toUpperCase()+". Uses the shared manager queue. Telegram access is unchanged. Uses the existing YouTube product and reseller rate.");
    });
  });

  adminCommand('wapersonalaccess',async(ctx,[id,mode,raw,extra])=>{
    if(!/^\d+$/.test(id||"")||!["on","off","status"].includes(mode)||extra||(mode==="on"&&!isEmail(emailOf(raw)))||(mode!=="on"&&raw))return ctx.reply("/wapersonalaccess RESELLER_ID on MANAGER_EMAIL | off | status");
    return write(async()=>{
      const r=data.resellers?.[id],existing=managers().filter(m=>String(m.personalOwnerId||"")===id);
      if(!r||r.removedAt||r.active!==true||sandbox.isOwner(id))return ctx.reply("Active linked reseller required.");
      if(mode==="status")return ctx.reply("Personal invite "+(r.allowPersonalInvite===true&&existing.length===1?"ON":"OFF"));
      if(mode==="off"){
        const before=r.allowPersonalInvite,verified=r.isVerifiedPersonal;r.allowPersonalInvite=false;r.isVerifiedPersonal=false;
        try{await save();}catch(e){r.allowPersonalInvite=before;r.isVerifiedPersonal=verified;throw e;}
        return ctx.reply("Personal invite OFF. Existing personal manager binding remains reserved.");
      }
      if(r.whatsappLink?.membershipCreatedAt!==r.createdAt||!r.whatsappLink?.phoneHash)return ctx.reply("Verify the WhatsApp link first.");
      const manager=managers().find(m=>m.email===emailOf(raw)&&!m.testOnly);
      if(!manager||manager.personalOwnerId&&String(manager.personalOwnerId)!==id||existing.some(m=>m!==manager))return ctx.reply("Select your own dedicated registered family manager.");
      if(jobs().some(j=>j.manager===manager.email&&reserved(j)&&!pendingOrders().some(o=>o.id===j.orderId&&o.source==="personal_whatsapp"&&String(o.resellerId)===id)))return ctx.reply("Manager has other active invitation reservations. Do not repurpose it.");
      const before=r.allowPersonalInvite,owner=manager.personalOwnerId;
      r.allowPersonalInvite=true;manager.personalOwnerId=id;
      try{await save();}catch(e){r.allowPersonalInvite=before;if(owner===undefined)delete manager.personalOwnerId;else manager.personalOwnerId=owner;throw e;}
      return ctx.reply("Personal invite ON for this linked account. Use only the eligible household with this manager. Confirmed requests run automatically.");
    });
  });

  adminCommand('invite', async (ctx, args) => {
    if(!args.length)return showInvitePanel(ctx);
    const [raw, orderId] = args;
    const email = emailOf(raw);
    if (!isEmail(email) || args.length > 2) return ctx.reply('/invite customer@example.com');
    if (token.length < 32) return ctx.reply('Family Invite worker সংযুক্ত নেই।');
    return write(async () => {
      const matches = pendingOrders().filter(order => !order.sandbox && (!orderId || order.id.toLowerCase() === orderId.toLowerCase()))
        .flatMap(order => (order.items || []).filter(item => !terminal(item) && emailOf(item.email) === email)
          .map(item => ({ order, item })));
      if (matches.length > 1) return ctx.reply(`একই ইমেইলে একাধিক অর্ডার আছে। /invite ${email} ORDER_ID ব্যবহার করো।\n${matches.map(match => match.order.id).join(', ')}`);
      if (!matches.length) return ctx.reply('এই ইমেইলের খোলা YouTube Family Invite অর্ডার পাওয়া যায়নি।');
      return ctx.reply(await enqueueManual(matches[0].order,matches[0].item,ctx.chat.id));
    });
  });

  // External family membership actions never create a sale or customer order.
  const inviteOnly=async(ctx,[raw,extra])=>{
    const email=emailOf(raw);
    if(!isEmail(email)||extra)return ctx.reply('/inv EMAIL — eligible household member only.');
    if(token.length<32)return ctx.reply('Family Invite worker not configured.');
    return write(async()=>{
      if(jobs().some(j=>j.email===email&&reserved(j))||replacementTargetReserved(email))return ctx.reply('Existing invitation or replacement found. Check its status first.');
      if(pendingOrders().some(o=>!sandbox.isOrder(o)&&o.items?.some(i=>!terminal(i)&&emailOf(i.email)===email)))return ctx.reply('An open order already uses this email. Resolve that order before sending an independent invitation.');
      const candidates=managers().filter(m=>!m.testOnly&&!m.personalOwnerId&&!held(m)&&m.email!==email).sort((a,b)=>Number(ready(b))-Number(ready(a)));
      const manager=candidates.find(m=>!autoBlocked(m)&&occupied(m)<limit)||candidates[0];
      if(!manager)return ctx.reply('No eligible family manager available.');
      const job={id:randomUUID(),orderId:'INV-'+randomUUID().slice(0,12).toUpperCase(),email,manager:manager.email,source:'admin_external',state:'queued',adminChatId:ctx.chat.id,createdAt:Date.now()};
      jobs().push(job);
      try{await save();}catch(e){jobs().splice(jobs().indexOf(job),1);throw e;}
      audit(job,'external_invite_queued');
      return ctx.reply('INVITE QUEUED\n'+email+'\nNo order or charge created.');
    });
  };
  adminCommand('inv',inviteOnly);
  adminCommand('inviteexternal',inviteOnly);

  async function enqueueManual(order,item,adminChatId){
    if(token.length<32)return 'Family Invite worker not configured.';
    if(!order||!item||order.adminHold||order.sandbox||order.isTest||terminal(item)||!isEmail(emailOf(item.email)))return 'Order no longer eligible.';
      const email=emailOf(item.email);
      if(replacementTargetReserved(email)||jobs().some(j=>j.orderId===order.id&&j.itemId===item.id&&replacementPending(j)))return 'Replacement already queued.';
    const previous = jobs().find(job => job.email === email && reserved(job));
      if (previous) return (`এই ইমেইলের আমন্ত্রণের অবস্থা ${previous.state} (${previous.orderId})।`);
      const manager = managers().filter(account => !autoBlocked(account) && managerAllowed(order,account,autoPolicy(order)) && occupied(account) < limit).sort((a,b)=>Number(ready(b))-Number(ready(a)))[0];
      if (!manager) return ('খালি স্লটসহ Family Manager পাওয়া যায়নি। /invitestatus দেখো।');
      const job = { id: randomUUID(), email, manager: manager.email, orderId: order.id, itemId: item.id,
        state: 'queued', source:'manual', adminChatId, createdAt: Date.now() };
      jobs().push(job);
      try { await save(); }
      catch (error) { jobs().pop(); throw error; }
      audit(job, 'queued', order, item);
      publishProgress(job,'queued');
      return (`${order.id} · আমন্ত্রণ কিউতে আছে\n${email}\nFamily Manager ${manager.email}\nবরাদ্দ ${occupied(manager)}/${limit}\n${ready(manager) ? 'Worker ready' : 'এই manager-এর worker সংযোগের অপেক্ষায়'}`);
  }
  // Read-only, short-lived Google snapshots. No order/ledger/slot mutation.
  const groupSnapshots=new Map(),groupChecks=new Map(),groupErrors=new Map(),searchPrompts=new Map(),groupViews=new Map();
  // Historical results are display-only. Do not restore them into the live
  // snapshot map: delivery/recovery decisions must use a fresh inspection.
  function displayGroupSnapshot(email){
    const current=groupSnapshots.get(email);
    if(current?.complete)return current;
    const saved=managers().find(m=>m.email===email)?.lastVerifiedGroupSnapshot;
    if(saved?.complete&&Number.isFinite(saved.at)&&Array.isArray(saved.members))return {...saved,stale:true};
    return current;
  }
  async function persistVerifiedGroupSnapshot(account,snapshot){
    if(!account||!snapshot?.complete)return;
    const previous=account.lastVerifiedGroupSnapshot;
    account.lastVerifiedGroupSnapshot={at:snapshot.at,free:snapshot.free,complete:true,members:snapshot.members.map(m=>({...m}))};
    try{await save();}catch(error){if(previous)account.lastVerifiedGroupSnapshot=previous;else delete account.lastVerifiedGroupSnapshot;throw error;}
  }
  const pendingCheck=m=>{const q=groupChecks.get(m);return q&&q.until>Date.now()?q:null;};
  async function requestGroupCheck(m,ctx=null){
    return write(()=>requestGroupCheckLocked(m,ctx,{explicit:true}));
  }
  async function requestGroupCheckLocked(m,ctx=null,{reviewReconcile=false,explicit=false}={}){
      const manager=managers().find(a=>a.email===m);if(!manager)return;
      if(autoBlocked(manager)&&!explicit)return;
      const pending=pendingCheck(m);
      if(pending){
        if(explicit&&!pending.explicit&&pending.stage==='queued'){
          const previous=manager.groupInspection;
          pending.explicit=true;
          if(previous)manager.groupInspection={...previous,explicit:true};
          try{await save();}catch(e){delete pending.explicit;manager.groupInspection=previous;throw e;}
        }
        return pending;
      }
      const now=Date.now(),id=randomUUID();
      const mid=ctx?.callbackQuery?.message?.message_id;
      const view=Number.isInteger(mid)&&ctx.chat?.type==='private'?{chat:ctx.chat.id,admin:ctx.from.id,mid}:null;
      const request={id,until:now+300000,stage:'queued',...(explicit?{explicit:true}:{}),...(reviewReconcile?{reviewReconcile:true}:{}),...(view?{view}:{})};
      const before=manager.groupInspection;
      manager.groupInspection={id,until:request.until,...(explicit?{explicit:true}:{}),...(reviewReconcile?{reviewReconcile:true}:{}),...(view?{view}:{})};
      try{await save();}catch(error){if(before)manager.groupInspection=before;else delete manager.groupInspection;throw error;}
      groupErrors.delete(m);groupChecks.set(m,request);
      console.log('YOUTUBE_FAMILY_INSPECT_REQUEST '+(manager.testOnly?'TEST':'PRIMARY')+' '+id);
      return request;
  }
  async function queueReviewScan(accounts){
    const now=Date.now();
    for(const manager of accounts){
      if(manager.testOnly||manager.personalOwnerId||autoBlocked(manager)||pendingCheck(manager.email)||jobs().some(j=>j.manager===manager.email&&['sending','cancelling','cancel_queued','cancel_review'].includes(j.state)))continue;
      const eligible=jobs().filter(j=>{if(j.manager!==manager.email||!reviewRecovery.needsScan(j,now))return false;const o=pendingOrders().find(o=>o.id===j.orderId),i=o?.items?.find(i=>i.id===j.itemId);return o&&!sandbox.isOrder(o)&&!o.waRefundedAt&&!o.waFailureAt&&['Pending Review','In Progress'].includes(o.status)&&i?.status==='Pending Review'&&emailOf(i.email)===j.email&&managerAllowed(o,manager,autoPolicy(o));});
      if(!eligible.length)continue;
      const prior=eligible.map(j=>[j,j.reviewRecovery]);
      for(const j of eligible)j.reviewRecovery={...j.reviewRecovery,requests:Number(j.reviewRecovery?.requests||0)+1,lastRequestedAt:now};
      try{const q=await requestGroupCheckLocked(manager.email,null,{reviewReconcile:true});if(!q)throw Error('Check not queued');}
      catch(e){for(const [j,before] of prior){if(before)j.reviewRecovery=before;else delete j.reviewRecovery;}throw e;}
      for(const j of eligible)audit(j,'review_recheck_queued');
      return;
    }
  }
  async function reconcileProductionReview(manager,snapshot){
    if(!manager||manager.testOnly||manager.personalOwnerId||!reviewRecovery.complete(snapshot))return;
    if(jobs().some(j=>j.manager===manager.email&&['sending','cancelling','cancel_queued','cancel_review'].includes(j.state)))return;
    const visibleAt=snapshot.at,now=Date.now();
    for(const j of jobs().filter(j=>j.manager===manager.email&&reviewRecovery.eligible(j,now))){
      const o=pendingOrders().find(o=>o.id===j.orderId),item=o?.items?.find(i=>i.id===j.itemId);
      if(!o||sandbox.isOrder(o)||o.waRefundedAt||o.waFailureAt||!['Pending Review','In Progress'].includes(o.status)||!item||item.status!=='Pending Review'||emailOf(item.email)!==j.email||replacementPending(j)||
        jobs().some(other=>other!==j&&reserved(other)&&(other.email===j.email||other.orderId===j.orderId&&other.itemId===j.itemId)))continue;
      if(!managerAllowed(o,manager,autoPolicy(o)))continue;
      const decision=reviewRecovery.assess(j,{...snapshot,stale:false},now);
      if(decision.state==='unverified')continue;
      const before=j.reviewRecovery;
      if(decision.state==='sent'){
        j.reviewRecovery={...before,resolvedAt:now,verifiedState:decision.memberState};
        try{await recordResult(j,'sent','GOOGLE_VERIFIED');}catch(e){if(before)j.reviewRecovery=before;else delete j.reviewRecovery;throw e;}
        snapshot.stale=false;audit(j,'review_recheck_sent');continue;
      }
      j.reviewRecovery={...before,absentSignature:decision.signature,absentAt:decision.at,lastScanAt:visibleAt};
      if(decision.state==='blocked')j.reviewRecovery.blockedAt=now;
      if(decision.state==='absent'){
        j.reviewRecovery.absentVerifiedAt=visibleAt;
        try{await recordResult(j,'failed','GOOGLE_RECHECK_UNSENT');}catch(e){if(before)j.reviewRecovery=before;else delete j.reviewRecovery;throw e;}
        snapshot.stale=false;audit(j,'review_recheck_unsent');
      }else{
        try{await save();}catch(e){if(before)j.reviewRecovery=before;else delete j.reviewRecovery;throw e;}
        audit(j,decision.state==='blocked'?'review_recheck_requires_admin':'review_recheck_waiting');
      }
    }
    if(groupSnapshots.get(manager.email)===snapshot&&snapshot.complete){snapshot.stale=false;await reconcileProductionCapacity(manager,snapshot,true);}
  }
  async function restoreGroupChecks(){
    for(const manager of managers()){
      const saved=manager.groupInspection;
      if(!saved||typeof saved.id!=='string'||!Number.isFinite(saved.until))continue;
      if(saved.until<=Date.now()){groupErrors.set(manager.email,true);continue;}
      groupChecks.set(manager.email,{...saved,stage:'queued'});
      console.log('YOUTUBE_FAMILY_INSPECT_RESTORED '+(manager.testOnly?'TEST':'PRIMARY')+' '+saved.id);
      const v=saved.view;
      if(v&&String(v.chat)===String(v.admin)&&Number.isInteger(v.mid)){
        const ctx={from:{id:v.admin},chat:{id:v.chat,type:'private'},callbackQuery:{message:{message_id:v.mid}},reply:async()=>{throw Error('Restored edit only');}};
        if(await privateAdmin(ctx))watchGroupView(ctx,manager.email);
      }
    }
  }
  const panelActions=new Map();
  const replacementPrompts=new Map(),replacementConfirms=new Map();
  const panelEsc=v=>String(v??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
  const panelButton=(ctx,label,action,style='primary')=>{
    const now=Date.now();
    for(const [key,v] of panelActions)if(v.until<now)panelActions.delete(key);
    while(panelActions.size>=1000)panelActions.delete(panelActions.keys().next().value);
    const key=randomUUID();
    panelActions.set(key,{...action,admin:String(ctx.from.id),until:now+30*60_000});
    return {text:label,callback_data:'yfp:'+key,style};
  };
  async function panelReply(ctx,text,rows,editOnly=false){
    editOnly=editOnly||ctx.familyEditOnly===true;
    const opts={parse_mode:'HTML',reply_markup:{inline_keyboard:rows}};
    if(ctx.callbackQuery?.message&&typeof ctx.editMessageText==='function'){
      try{return await ctx.editMessageText(text,opts);}
      catch(e){const msg=String(e?.description||e?.message||'');if(/message is not modified/i.test(msg))return;if(editOnly||!/message to edit not found|message can't be edited|message can not be edited/i.test(msg))throw e;}
    }
    if(editOnly)throw Error('Panel edit unavailable');
    return ctx.reply(text,opts);
  }
  const paragraph=text=>({type:'paragraph',text});
  const bold=text=>({type:'bold',text});
  const small=text=>({type:'superscript',text});
  const richButton=b=>({type:'button',button:b});
  const pill=(text,style)=>richButton({text,...(style?{style}:{}),disabled:{}});
  const richNav=rows=>rows.map(row=>paragraph(row.flatMap((b,n)=>[...(n?['  ·  ']:[]),richButton({...b,style:'link'})])));
  const statusNav=rows=>rows.map(row=>({type:'buttons',align:'center',buttons:row}));
  const brandedFooter=()=>({type:'table',is_compact:true,cells:[[{align:'center',text:{type:'underline',text:['모 ᴘᴏᴡᴇʀᴇᴅ ʙʏ ',bold('𝗘𝗛𝟯𝟲𝟬𝗕𝗢𝗧'),' ⌕']}}]]});
  async function publishLoginCard(manager,request,ctx){
    const state=request.state,verified=state==='verified',review=state==='review',cancelled=state==='cancelled';
    const label=verified?'✓ ᴠᴇʀɪꜰɪᴇᴅ':review?'ʀᴇᴠɪᴇᴡ':cancelled?'ᴄᴀɴᴄᴇʟʟᴇᴅ':'⧖ ǫᴜᴇᴜᴇᴅ';
    const note=verified?'Worker ready · verified':review?'Google sign-in needs admin verification. Use /ytlink after reviewing.':cancelled?'Previous deployment request cancelled. Send a fresh /ytlink command.':'Saved Google session or private Runner credentials will be used. Security verification may require approval.';
    const showCapacity=verified&&request.explicit===true;
    const summary=showCapacity?request.capacitySummary:null;
    const capacityCells=[],extra=[];
    let capacityHtml='',scanNote='',buttons=[];
    if(showCapacity){
      if(summary){
        const known=Number.isInteger(summary.available),used=known?5-summary.available:null;
        const slots=known?'☑\uFE0E '.repeat(used)+'☐ '.repeat(5-used)+' '+used+'/5':'— /5';
        capacityCells.push([{text:small('ꜰᴀᴍɪʟʏ ᴄᴀᴘᴀᴄɪᴛʏ')}],[{text:bold(slots)}]);
        extra.push({type:'table',is_bordered:true,is_compact:true,cells:[[['ᴊᴏɪɴᴇᴅ',summary.joined,'success'],['ɪɴᴠɪᴛᴇᴅ',summary.invited,'primary'],['ᴀᴠᴀɪʟᴀʙʟᴇ',summary.available,undefined]].map(([name,n,style])=>({align:'center',valign:'middle',text:[bold(n===null?'—':String(n)),'\n',pill(name,style)]}))]});
        scanNote=(summary.complete?'Google verified':'Partial result'+(summary.unknown?' · Unknown '+summary.unknown:''))+' · '+groupTime(summary.at);
        capacityHtml='\n\n<b>ꜰᴀᴍɪʟʏ ᴄᴀᴘᴀᴄɪᴛʏ</b>\n'+slots+'\nJoined: '+summary.joined+' · Invited: '+summary.invited+' · Available: '+(summary.available??'—');
      }else if(request.capacityState==='unavailable'){
        scanNote='Family scan unavailable · Login remains verified';
      }else scanNote='Checking Google Family capacity…';
      if(summary||request.capacityState==='unavailable')buttons=[{text:'ᴠɪᴇᴡ ꜰᴀᴍɪʟʏ ᴍᴇᴍʙᴇʀꜱ',callback_data:'ytfl:'+request.id,style:'primary'}];
    }
    const blocks=[paragraph(bold('𝗔ᴄᴄᴏᴜɴᴛ 𝗟ᴏɢɪɴ')),paragraph(small('[▷] ʏᴏᴜᴛᴜʙᴇ ꜰᴀᴍɪʟʏ')),{type:'table',is_bordered:true,is_compact:true,cells:[[{text:{type:'code',text:manager.email}}],[{text:['ʟᴏɢɪɴ ꜱᴛᴀᴛᴜꜱ  ',pill(label,verified?'success':review||cancelled?'danger':'primary')]}],...capacityCells]},...extra,paragraph(small(note)),...(scanNote?[paragraph(small(scanNote))]:[]),...statusNav(buttons.length?[buttons]:[]),brandedFooter()];
    const html='<b>𝗔ᴄᴄᴏᴜɴᴛ 𝗟ᴏɢɪɴ</b>\n<blockquote><code>'+panelEsc(manager.email)+'</code>\n'+label+'\n'+panelEsc(note)+capacityHtml+(scanNote?'\n'+panelEsc(scanNote):'')+'</blockquote>\n<u>모 ᴘᴏᴡᴇʀᴇᴅ ʙʏ 𝗘𝗛𝟯𝟲𝟬𝗕𝗢𝗧 ⌕</u>';
    const markup={inline_keyboard:buttons.length?[buttons.map(({text,callback_data})=>({text,callback_data}))]:[]};
    const chat_id=request.chatId;
    try{
      let sent;
      if(request.messageId){
        if(request.messageMode==='html')await bot.telegram.callApi('editMessageText',{chat_id,message_id:request.messageId,text:html,parse_mode:'HTML',reply_markup:markup});
        else await bot.telegram.callApi('editMessageText',{chat_id,message_id:request.messageId,rich_message:{blocks}});
        return;
      }
      if(typeof bot.telegram.callApi==='function'){
        try{sent=await bot.telegram.callApi('sendRichMessage',{chat_id,rich_message:{blocks}});request.messageMode='rich';}
        catch(e){if(!/400|bad request|method not found|unsupported/i.test(String(e?.description||e?.message||'')))throw e;sent=await bot.telegram.sendMessage(chat_id,html,{parse_mode:'HTML',reply_markup:markup});request.messageMode='html';}
      }else{sent=ctx?await ctx.reply(html,{parse_mode:'HTML',reply_markup:markup}):await bot.telegram.sendMessage(chat_id,html,{parse_mode:'HTML',reply_markup:markup});request.messageMode='html';}
      if(Number.isInteger(sent?.message_id)){request.messageId=sent.message_id;try{await save();}catch{console.warn('YOUTUBE_FAMILY_LOGIN_CARD_REF_SAVE_FAILED');}}
    }catch(e){if(!/message is not modified/i.test(String(e?.description||e?.message||'')))console.warn('YOUTUBE_FAMILY_LOGIN_CARD_FAILED',state);}
  }
  async function panelRichReply(ctx,blocks,fallback,rows,editOnly=false){
    editOnly=editOnly||ctx.familyEditOnly===true;
    if(typeof bot.telegram.callApi!=='function')return panelReply(ctx,fallback,rows,editOnly);
    const payload={chat_id:ctx.chat.id,rich_message:{blocks}};
    const message=ctx.callbackQuery?.message?.message_id;
    try{
      if(message)return await bot.telegram.callApi('editMessageText',{...payload,message_id:message,reply_markup:{inline_keyboard:[]}});
      if(editOnly)throw Error('Panel edit unavailable');
      return await bot.telegram.callApi('sendRichMessage',payload);
    }catch(e){
      const msg=String(e?.description||e?.message||'');
      if(/message is not modified/i.test(msg))return;
      // Refresh/navigation must preserve the existing card, not replace it with a plain reply.
      if(editOnly)throw e;
      // Only known rejected requests can fall back without risking duplicate messages.
      if(/400|bad request|method not found|unsupported|message to edit not found|message can't be edited|message can not be edited/i.test(msg))return panelReply(ctx,fallback,rows,editOnly);
      throw e;
    }
  }
  async function showInvitePanel(ctx){
    const reviews=jobs().filter(j=>j.state==='cancel_review');
    const pending=jobs().filter(j=>['queued','sending','cancel_queued','cancelling','review'].includes(j.state));
    const caps=managers().map(m=>panelEsc(m.email)+' · '+occupied(m)+'/'+limit+' · '+managerState(m)).join('\n');
    return panelReply(ctx,'<b>▶️ YOUTUBE FAMILY</b>\nInvite management\n\n'+(caps||'No manager configured')+'\n\n<b>Cancellation review:</b> '+reviews.length+'\n<b>Pending / processing:</b> '+pending.length,[
      [panelButton(ctx,'FAMILY GROUP STATUS',{kind:'groups'}),panelButton(ctx,'CHECK EMAIL',{kind:'searchHelp'})],
      [panelButton(ctx,'BULK INVITE',{kind:'bulk',view:'real',selected:[]},'success'),panelButton(ctx,'BULK CANCEL',{kind:'bulk',view:'cancel',selected:[]},'danger')],
      [panelButton(ctx,'CANCELLATION REVIEW · '+reviews.length,{kind:'list',view:'review'},'danger')],
      [panelButton(ctx,'TEST INVITATIONS',{kind:'list',view:'test'})],
      [panelButton(ctx,'PENDING REAL ORDERS',{kind:'list',view:'real'})],
      [panelButton(ctx,'REPLACE EMAIL',{kind:'list',view:'replacement'})],
      [panelButton(ctx,'INVITE STATUS',{kind:'status',orderId:'',page:0}),panelButton(ctx,'REFRESH',{kind:'home'})]
    ]);
  }
  const groupTime=at=>{
    const date=new Date(at);
    const day=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',day:'2-digit',month:'short',year:'numeric'}).format(date);
    const time=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Dhaka',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true}).format(date);
    return day+' · '+time;
  };
  // Google snapshots are independent of local initialUsed and invitation jobs.
  // Missing occupied member details remain unverified, never guessed from capacity.
  const groupCounts=snap=>{
    const count=state=>snap.members.filter(x=>x.state===state).length;
    const joined=count('joined'),invited=count('invited');
    return {joined,invited,available:snap.free,unknown:Math.max(count('unknown'),snap.free===null?0:5-snap.free-joined-invited)};
  };
  function loginCapacitySummary(snap){
    return {...groupCounts(snap),complete:snap.complete===true,at:snap.at};
  }
  function checkStage(check){
    if(!check)return '';
    if(check.stage==='opening')return 'Opening verified Google Family page…';
    if(check.stage==='overview')return 'Reading group and available slots…';
    if(check.stage==='member')return 'Checking member details · '+check.current+'/'+check.total;
    if(check.stage==='finalizing')return 'Verifying member and invitation results…';
    if(check.stage==='claimed')return 'Google Worker connected · Starting check…';
    const routeMessage={BINDING_REQUIRED:'Chrome account not linked',BINDING_INVALID:'Chrome binding needs verification',LOGIN_PENDING:'Waiting for Google sign-in',SWITCHING_CHROME:'Switching to linked Chrome…',STARTING_WORKER:'Starting Google Worker…',WORKER_READY:'Worker ready · Waiting for scan'}[check.routeReason];
    if(routeMessage)return routeMessage;
    return 'Waiting for Google Worker…';
  }
  function groupStatus(email,snap){
    const checking=pendingCheck(email);
    if(checking)return checkStage(checking);
    if(groupErrors.has(email))return 'Google check unavailable'+(snap?' · Previous result':'');
    if(!snap)return 'Not verified yet';
    return (snap.stale||Date.now()-snap.at>60000?'Last verified · ':'Verified · ')+groupTime(snap.at)+'\u00a0\u00a0🇧🇩';
  }
  function groupText(m){
    const snap=displayGroupSnapshot(m.email);
    let text='<b>'+panelEsc(m.email)+'</b> · '+(m.testOnly?'TEST':managerState(m))+'\n';
    if(snap){
      const c=groupCounts(snap);
      text+='Joined: '+c.joined+' · Invited: '+c.invited+' · Available: '+(c.available??'Unknown')+(c.unknown?' · Unknown: '+c.unknown:'')+'\n';
      if(pendingCheck(m.email)||groupErrors.has(m.email))text+='Previous verification: '+groupTime(snap.at)+'\u00a0\u00a0🇧🇩\n';
    }
    return text+groupStatus(m.email,snap);
  }
  function groupCountTable(ctx,email,snap){
    const c=groupCounts(snap);
    return {type:'table',is_bordered:true,cells:[[
      {align:'center',valign:'middle',text:[bold(String(c.joined)),'\n',richButton(panelButton(ctx,'JOINED',{kind:'group',manager:email,filter:'joined'},'success'))]},
      {align:'center',valign:'middle',text:[bold(String(c.invited)),'\n',richButton(panelButton(ctx,'INVITED',{kind:'group',manager:email,filter:'invited'},'primary'))]},
      {align:'center',valign:'middle',text:[bold(c.available===null?'—':String(c.available)),'\n',pill('AVAILABLE')]}
    ]]};
  }
  function groupProgress(check){
    const step=({queued:0,claimed:0,opening:1,overview:2,member:3,finalizing:4})[check.stage]??0;
    // Animate only the indicator; phase counts still come from the worker.
    const frame=Math.floor(Date.now()/2000);
    const spinner=['◜','◝','◞','◟'][frame%4];
    const activity=['⠋','⠙','⠹','⠸','⠼','⠴','⠦','⠧','⠇','⠏'][frame%10];
    return [
      paragraph(spinner+' Checking Google'),
      paragraph(small(activity+'  '+checkStage(check)+'  ·  STEP '+step+'/4'))
    ];
  }
  function groupResultStatus(email,snap){
    if(pendingCheck(email))return [];
    if(groupErrors.has(email))return [paragraph(bold('⚠ GOOGLE CHECK UNAVAILABLE'))];
    if(!snap)return [];
    const current=groupSnapshots.get(email);
    if(current&&!current.complete&&snap.complete)return [paragraph(small('⚠ PARTIAL CHECK · LAST VERIFIED RESULT'))];
    if(snap.stale||Date.now()-snap.at>60000)return [paragraph(small(snap.complete?'LAST VERIFIED RESULT':'⚠ GOOGLE CHECK · PARTIAL RESULT'))];
    return snap.complete?[paragraph(pill('✓ VERIFIED','success'))]:[paragraph(small('⚠ GOOGLE CHECK · PARTIAL RESULT'))];
  }
  function groupMeta(email,snap){
    const c=snap?groupCounts(snap):null;
    const prior=snap&&(pendingCheck(email)||groupErrors.has(email))?'Previous verification · '+groupTime(snap.at)+'\u00a0\u00a0🇧🇩\n':'';
    // Keep the original small rich-text entity for both the date and flag.
    // One text run avoids mixing a baseline-size flag with superscript text.
    return paragraph(small((pendingCheck(email)?prior.trim():prior+groupStatus(email,snap))+(c?.unknown?' · Unknown '+c.unknown:'')));
  }
  function groupMemberFrame(members){
    const longest=Math.max(...members.map(m=>Array.from(m.email).length));
    // Same one-column frame as YouTube order progression. No vertical grid.
    // The native client does not offer independent alignment inside one cell;
    // bounded monospace spacing keeps the badges approximately right aligned.
    return {type:'table',is_bordered:true,cells:members.map(m=>{
      const label=m.state==='joined'?'✓ JOINED':m.state==='invited'?'INVITED':'UNKNOWN';
      const gap=Math.min(12,Math.max(2,longest-Array.from(m.email).length+2));
      return [{valign:'middle',text:[
        {type:'code',text:m.email},
        {type:'code',text:'\u00a0'.repeat(gap)},
        pill(label,m.state==='joined'?'success':m.state==='invited'?'primary':undefined)
      ]}];
    })};
  }
  const groupManagerLabel=m=>m.testOnly?'TEST MANAGER':m===managers().find(a=>!a.testOnly)?'PRIMARY MANAGER':'FAMILY MANAGER';
  async function showGroups(ctx,editOnly=false){
    const list=managers().slice(0,12);
    const checking=list.some(m=>pendingCheck(m.email));
    const links=list.map(m=>[panelButton(ctx,m.email,{kind:'group',manager:m.email})]);
    const nav=[...(checking?[]:[[panelButton(ctx,'↻ Check all groups',{kind:'checkAll'})]]),[panelButton(ctx,'‹ Back',{kind:'home'})]];
    const blocks=[paragraph(bold('▶️ FAMILY GROUP STATUS')),paragraph(small('Google-verified member status'))];
    for(let i=0;i<list.length;i++){
      const m=list[i],snap=displayGroupSnapshot(m.email);
      blocks.push(paragraph([small(groupManagerLabel(m)+' · '+managerState(m)),'\n',richButton({...links[i][0],style:'link'})]));
      const check=pendingCheck(m.email);
      if(check)blocks.push(...groupProgress(check));else blocks.push(...groupResultStatus(m.email,snap));
      if(snap)blocks.push(groupCountTable(ctx,m.email,snap));
      if(snap||!check)blocks.push(groupMeta(m.email,snap));
    }
    if(!list.length)blocks.push(paragraph('No managers registered.'));
    blocks.push(...richNav(nav));
    return panelRichReply(ctx,blocks,'<b>▶️ FAMILY GROUP STATUS</b>\nGoogle-verified member status\n\n'+(list.map(groupText).join('\n\n')||'No managers registered.'),[...links,...nav],editOnly);
  }
  async function showGroup(ctx,email,filter='all',editOnly=false){
    const m=managers().find(a=>a.email===email);if(!m)return showGroups(ctx,editOnly);
    const snap=displayGroupSnapshot(email),checking=pendingCheck(email);
    const rows=(snap?.members||[]).map(x=>panelEsc(x.email)+' · <b>'+x.state.toUpperCase()+'</b>');
    const nav=[...(checking?[]:[[panelButton(ctx,'↻ Check Google',{kind:'checkGroup',manager:email}),...(snap?[panelButton(ctx,filter==='all'?'View result':'Show all members',{kind:'group',manager:email})]:[])]]),...(held(m)?[[panelButton(ctx,'VERIFY / LOGIN',{kind:'managerLogin',manager:email})],...(!verificationHolds.has(holdReason(m))?[[panelButton(ctx,'RESTRICTION RESOLVED',{kind:'managerResumeConfirm',manager:email})]]:[])]:[]),[panelButton(ctx,'← Groups',{kind:'groups'})]];
    const blocks=[paragraph(bold('▶️ FAMILY GROUP STATUS')),paragraph([small(groupManagerLabel(m)+' · '+managerState(m)),'\n',{type:'code',text:m.email}])];
    if(checking)blocks.push(...groupProgress(checking));else blocks.push(...groupResultStatus(email,snap));
    if(snap){
      blocks.push(groupCountTable(ctx,email,snap));
      blocks.push(groupMeta(email,snap));
      const visible=filter==='all'?snap.members:snap.members.filter(x=>x.state===filter);
      if(filter==='available')blocks.push(paragraph(bold((snap.free===null?'Unknown':snap.free)+' available slots')));
      else{
        if(filter!=='all')blocks.push(paragraph(small(filter.toUpperCase()+' MEMBERS')));
        if(visible.length){
          blocks.push(groupMemberFrame(visible));
        }else blocks.push(paragraph(small(filter==='all'?'No member addresses verified.':'No verified '+filter+' members.')));
      }
    }else if(!checking)blocks.push(groupMeta(email,snap));
    blocks.push(...richNav(nav));
    return panelRichReply(ctx,blocks,'<b>FAMILY MEMBERS</b>\n'+groupText(m)+'\n\n'+(rows.join('\n')||'No verified member list yet.'),nav,editOnly);
  }
  const groupViewKey=ctx=>ctx.callbackQuery?.message?.message_id?String(ctx.chat.id)+':'+ctx.callbackQuery.message.message_id:null;
  function stopGroupView(ctx){
    const key=groupViewKey(ctx),view=groupViews.get(key);
    if(view){clearTimeout(view.timer);groupViews.delete(key);}
  }
  // Update the same Telegram message only on real Worker events. Stop on
  // navigation, timeout, or failed edit, and never manufacture progress.
  function watchGroupView(ctx,email=null,filter='all'){
    const key=groupViewKey(ctx);if(!key)return;
    stopGroupView(ctx);
    const emails=email?[email]:managers().slice(0,12).map(m=>m.email);
    const pending=emails.map(m=>[m,pendingCheck(m)]).filter(([,q])=>q);
    if(!pending.length)return;
    const view={timer:null};
    const signature=()=>JSON.stringify(pending.map(([m,q])=>{
      const current=pendingCheck(m);
      return current?.id===q.id?[m,current.stage,current.current,current.total,current.routeReason]:[m,groupSnapshots.get(m)?.at,groupErrors.has(m)];
    }));
    let previous=signature();
    const tick=async()=>{
      if(groupViews.get(key)!==view)return;
      const active=pending.some(([m,q])=>pendingCheck(m)?.id===q.id);
      if(!active)for(const [m,q] of pending)if(groupChecks.get(m)?.id===q.id&&q.until<=Date.now()){
        groupChecks.delete(m);groupErrors.set(m,true);
      }
      const current=signature();
      // Never send a new message from a background refresh.
      if(current!==previous||!active){
        try{if(email)await showGroup(ctx,email,filter,true);else await showGroups(ctx,true);}
        catch{if(groupViews.get(key)===view)groupViews.delete(key);return;}
        previous=current;
      }
      if(groupViews.get(key)!==view)return;
      if(!active){groupViews.delete(key);return;}
      view.timer=setTimeout(tick,2000);view.timer.unref?.();
    };
    groupViews.set(key,view);
    view.timer=setTimeout(tick,2000);view.timer.unref?.();
  }
  async function searchEmail(ctx,email,refresh=false,orderId=''){
    if(!isEmail(email))return ctx.reply('Use /invitecheck customer@gmail.com [ORDER_ID]');
    orderId=String(orderId||'').toUpperCase();
    const matching=jobs().filter(j=>j.email===email&&(!orderId||String(j.orderId).toUpperCase()===orderId));
    const active=matching.filter(j=>reserved(j));
    const history=(active.length?active:matching.slice(-1)).slice(-10);
    if(!history.length)return panelReply(ctx,'<b>⌕ INVITATION CHECK</b>\n<code>'+panelEsc(email)+'</code>\n\nNo tracked invitation'+(orderId?' for '+panelEsc(orderId):'')+'. Open Family Groups to inspect a specific manager.',[[panelButton(ctx,'FAMILY GROUPS',{kind:'groups'})],[panelButton(ctx,'‹ BACK',{kind:'home'})]]);
    if(!orderId&&new Set(history.map(j=>j.orderId)).size>1)return panelReply(ctx,'<b>SELECT ORDER</b>\n<code>'+panelEsc(email)+'</code>\n\nSelect the order before checking Google.',[...Array.from(new Set(history.map(j=>j.orderId))).map(id=>[panelButton(ctx,id,{kind:'search',email,orderId:id,refresh:true})]),[panelButton(ctx,'‹ BACK',{kind:'home'})]]);
    const list=managers().filter(m=>history.some(j=>j.manager===m.email));
    if(refresh&&list.length){
      // Only the assigned account is scanned, never the whole fleet.
      // An order with multiple historical managers is checked sequentially.
      const target=list.find(m=>!pendingCheck(m.email)&&(!groupSnapshots.get(m.email)||groupSnapshots.get(m.email).stale||Date.now()-groupSnapshots.get(m.email).at>60000))||list[0];
      if(!list.some(m=>pendingCheck(m.email)))await requestGroupCheck(target.email);
    }
    const lines=list.map(m=>{
      const snap=groupSnapshots.get(m.email),member=snap?.members.find(x=>x.email===email),check=pendingCheck(m.email);
      const latest=history.filter(j=>j.manager===m.email).at(-1),fresh=snap&&!snap.stale&&Date.now()-snap.at<=60000&&snap.at>Number(latest.resultAt||latest.claimedAt||0);
      const status=check?'⧖ CHECKING':fresh&&member&&member.state!=='unknown'?'√ '+member.state.toUpperCase():fresh&&snap?.complete?'⦸ NOT FOUND':'○ NOT VERIFIED';
      return '<blockquote>'+panelEsc(m.email)+'\n<b>'+status+'</b>\nOrder: '+panelEsc(latest.orderId)+(latest.reason?'\nReason: '+panelEsc(latest.reason):'')+(fresh?'\nChecked: '+Math.max(0,Math.round((Date.now()-snap.at)/1000))+'s ago':'')+(latest.reviewRecovery?.requests?'\nAuto checks: '+latest.reviewRecovery.requests+'/4':'')+'</blockquote>';
    });
    return panelReply(ctx,'<b>⌕ INVITATION CHECK</b>\n<code>'+panelEsc(email)+'</code>\n'+lines.join('\n')+'\nOnly the assigned manager is checked. NOT VERIFIED is not proof of absence.',[[panelButton(ctx,'↻ CHECK GOOGLE',{kind:'search',email,orderId,refresh:true}),panelButton(ctx,'VIEW RESULT',{kind:'search',email,orderId})],[panelButton(ctx,'‹ BACK',{kind:'home'})]]);
  }
  adminCommand('invitecheck',async(ctx,[raw,orderId,extra])=>extra?ctx.reply('/invitecheck EMAIL [ORDER_ID]'):searchEmail(ctx,emailOf(raw),true,orderId));
  // Explicit fleet-wide lookup remains available for an untracked address.
  async function searchAllGroups(ctx,email,refresh=false){
    if(!isEmail(email))return ctx.reply('Use /invitecheckall customer@gmail.com');
    const list=managers().slice(0,12);
    if(refresh)for(const m of list.filter(m=>!autoBlocked(m)))await requestGroupCheck(m.email);
    const lines=list.map(m=>{
      const snap=groupSnapshots.get(m.email),member=snap?.members.find(x=>x.email===email);
      const fresh=snap&&!snap.stale&&Date.now()-snap.at<=60000;
      const status=!fresh?'UNKNOWN':member?member.state.toUpperCase():snap?.complete?'NOT FOUND':'UNKNOWN';
      return panelEsc(m.email)+' · <b>'+status+'</b>'+(!fresh?' · unverified/stale':'')+(pendingCheck(m.email)?' · checking':'');
    });
    return panelReply(ctx,'<b>⌕ ALL FAMILY GROUPS · EXPLICIT CHECK</b>\n<code>'+panelEsc(email)+'</code>\n\n'+lines.join('\n'),[[panelButton(ctx,'VIEW RESULT',{kind:'searchAll',email})],[panelButton(ctx,'‹ BACK',{kind:'home'})]]);
  }
  adminCommand('invitecheckall',async(ctx,[raw,extra])=>extra?ctx.reply('/invitecheckall EMAIL'):searchAllGroups(ctx,emailOf(raw),true));
  if(typeof bot.on==='function')bot.on('text',async(ctx,next)=>{
    const prompt=searchPrompts.get(String(ctx.from?.id));
    if(!prompt||prompt.until<Date.now()||ctx.message?.reply_to_message?.message_id!==prompt.id||!await privateAdmin(ctx))return next();
    const email=emailOf(ctx.message.text);
    if(!isEmail(email))return ctx.reply('Invalid email. Reply to the email prompt with one Gmail address.');
    searchPrompts.delete(String(ctx.from.id));
    return searchEmail(ctx,email,true);
  });
  function panelEntries(view){
    if(view==='replacement')return jobs().filter(replacementEligible).slice().reverse().map(j=>({label:j.orderId+' · '+j.email,jobId:j.id,kind:'replacement'}));
    if(view==='cancel')return jobs().filter(j=>['queued','sent'].includes(j.state)&&groupSnapshots.get(j.manager)?.members.find(m=>m.email===j.email)?.state!=='joined').map(j=>({label:j.orderId+' · '+j.email,jobId:j.id,kind:'cancel'}));
    if(view==='review')return jobs().filter(j=>j.state==='cancel_review').map(j=>({label:j.orderId+' · '+j.email,jobId:j.id,kind:'review'}));
    if(view==='test')return jobs().filter(j=>j.source==='sandbox_live'&&['queued','sent','cancel_queued','cancelling','cancel_review','sending','review'].includes(j.state)).map(j=>({label:j.orderId+' · '+j.email+' · '+j.state,jobId:j.id,kind:'test'}));
    return pendingOrders().filter(o=>!o.sandbox&&!o.isTest&&['Pending Review','In Progress'].includes(o.status)).flatMap(o=>(o.items||[]).filter(i=>i.status==='Pending Review'&&isEmail(emailOf(i.email))&&!jobs().some(j=>reserved(j)&&(j.email===emailOf(i.email)||(j.orderId===o.id&&j.itemId===i.id)))).map(i=>({label:o.id+' · '+i.email,kind:'real',orderId:o.id,itemId:i.id})));
  }
  async function showPanelList(ctx,view,page=0){
    const entries=panelEntries(view),pages=Math.max(1,Math.ceil(entries.length/6));page=Math.max(0,Math.min(page,pages-1));
    const current=entries.slice(page*6,page*6+6);
    const title=view==='replacement'?'REPLACEMENT · ORIGINAL ORDER':view==='review'?'CANCELLATION REVIEW':view==='test'?'TEST INVITATIONS':'PENDING REAL ORDERS';
    const rows=current.map((e,i)=>[panelButton(ctx,String(page*6+i+1)+'. '+e.label.slice(0,48),{kind:'detail',entry:e})]);
    const nav=[];if(page>0)nav.push(panelButton(ctx,'‹ PREV',{kind:'list',view,page:page-1}));if(page+1<pages)nav.push(panelButton(ctx,'NEXT ›',{kind:'list',view,page:page+1}));if(nav.length)rows.push(nav);
    rows.push([panelButton(ctx,'‹ BACK',{kind:'home'})]);
    return panelReply(ctx,'<b>'+title+'</b>\n'+(current.length?current.map((e,i)=>String(page*6+i+1)+'. '+panelEsc(e.label)).join('\n'):'No matching requests.')+'\n\nPage '+(page+1)+'/'+pages,rows);
  }
  async function showBulk(ctx,view,selected=[],page=0){
    const entries=panelEntries(view),key=e=>view==='cancel'?e.jobId:e.orderId+':'+e.itemId;
    selected=selected.filter(k=>entries.some(e=>key(e)===k)).slice(0,10);
    const pages=Math.max(1,Math.ceil(entries.length/6));page=Math.max(0,Math.min(page,pages-1));
    const current=entries.slice(page*6,page*6+6);
    const rows=current.map(e=>{const id=key(e),on=selected.includes(id);return [panelButton(ctx,(on?'✓ ':'☐ ')+e.label.slice(0,48),{kind:'bulk',view,selected:on?selected.filter(k=>k!==id):[...selected,id].slice(0,10),page},on?'success':'primary')];});
    const nav=[];if(page)nav.push(panelButton(ctx,'‹ PREV',{kind:'bulk',view,selected,page:page-1}));if(page+1<pages)nav.push(panelButton(ctx,'NEXT ›',{kind:'bulk',view,selected,page:page+1}));if(nav.length)rows.push(nav);
    if(selected.length)rows.push([panelButton(ctx,(view==='cancel'?'CANCEL ':'SEND ')+selected.length+' SELECTED',{kind:'bulkConfirm',view,selected},view==='cancel'?'danger':'success')]);
    rows.push([panelButton(ctx,'‹ BACK',{kind:'home'})]);
    const title=view==='cancel'?'BULK CANCEL':'BULK INVITE';
    const note=view==='cancel'?'Only pending invitations. Joined members cannot be removed.':'Existing pending real orders only.';
    const blocks=[paragraph(bold(title)),paragraph(small(selected.length+' selected · Max 10'))];
    if(current.length)blocks.push({type:'table',is_bordered:true,cells:current.map((e,n)=>[
      {text:{type:'code',text:e.label},valign:'middle'},
      {align:'center',valign:'middle',text:richButton({...rows[n][0],text:selected.includes(key(e))?'✓':'□',style:selected.includes(key(e))?'success':'primary'})}
    ])});else blocks.push(paragraph('No eligible requests.'));
    blocks.push(paragraph(small(note+' · Page '+(page+1)+'/'+pages)));
    if(nav.length)blocks.push(...richNav([nav]));
    if(selected.length)blocks.push({type:'buttons',buttons:rows[rows.length-2]});
    blocks.push(...richNav([[rows.at(-1)[0]]]));
    return panelRichReply(ctx,blocks,'<b>'+title+'</b>\nSelect up to 10 · '+selected.length+' selected\n'+note+'\nPage '+(page+1)+'/'+pages,rows);
  }
  adminCommand('invitepanel',showInvitePanel);
  if(typeof bot.action==='function')bot.action(/^ytfl:([a-f0-9-]{36})$/,async ctx=>{
    if(!await privateAdmin(ctx))return;
    const manager=managers().find(m=>loginCards(m).some(q=>q.id===ctx.match[1]&&q.state==='verified'&&String(q.chatId)===String(ctx.chat.id)&&q.messageId===ctx.callbackQuery?.message?.message_id));
    if(!manager)return ctx.answerCbQuery('Login card expired. Open /invitepanel.',{show_alert:true});
    await ctx.answerCbQuery();
    try{
      // View members in a separate message; never replace a login receipt.
      const view={from:ctx.from,chat:ctx.chat,reply:(...args)=>ctx.reply(...args)};
      const snap=groupSnapshots.get(manager.email);
      if(!snap||snap.stale||Date.now()-snap.at>300000)await requestGroupCheck(manager.email);
      const sent=await showGroup(view,manager.email,'all');
      if(Number.isInteger(sent?.message_id))watchGroupView({...view,callbackQuery:{message:{message_id:sent.message_id}}},manager.email);
    }catch{console.warn('YOUTUBE_FAMILY_LOGIN_MEMBERS_VIEW_FAILED');}
  });
  if(typeof bot.action==='function')bot.action(/^yfp:([a-f0-9-]{36})$/,async ctx=>{
    if(!await privateAdmin(ctx))return;
    const action=panelActions.get(ctx.match[1]);
    if(!action||action.admin!==String(ctx.from.id)||action.until<Date.now())return ctx.answerCbQuery('Menu expired. Open /invite again.');
    stopGroupView(ctx);
    // A status-page refresh or navigation never sends a new message.
    if(['home','status','groups'].includes(action.kind)){
      ctx.familyEditOnly=true;
      try{
        if(action.kind==='home')await showInvitePanel(ctx);
        else if(action.kind==='status')await showInviteStatus(ctx,action.orderId,action.page);
        else{await showGroups(ctx);watchGroupView(ctx);}
        return await ctx.answerCbQuery();
      }catch(e){
        console.warn('YOUTUBE_FAMILY_NAV_EDIT_FAILED',String(e?.description||e?.message||'').slice(0,160));
        return ctx.answerCbQuery('Unable to update this message. Open /invitestatus again.',{show_alert:true});
      }
    }
    await ctx.answerCbQuery();
    try{
      if(action.kind==='group'){await showGroup(ctx,action.manager,action.filter||'all');watchGroupView(ctx,action.manager,action.filter||'all');return;}
      if(action.kind==='managerLogin')return write(()=>requestManagerLogin(ctx,action.manager));
      if(action.kind==='managerResumeConfirm')return panelReply(ctx,'<b>RESUME DELIVERY?</b>\n'+panelEsc(action.manager)+'\nConfirm only if Google has lifted the invitation restriction. A verified login alone does not remove it.',[[panelButton(ctx,'CONFIRM RESOLVED',{kind:'managerResume',manager:action.manager},'success')],[panelButton(ctx,'‹ BACK',{kind:'group',manager:action.manager})]]);
      if(action.kind==='managerResume')return write(()=>resumeHeld(ctx,action.manager));
      if(action.kind==='checkGroup'){await requestGroupCheck(action.manager,ctx);await showGroup(ctx,action.manager);watchGroupView(ctx,action.manager);return;}
      if(action.kind==='checkAll'){for(const m of managers().filter(m=>!autoBlocked(m)).slice(0,12))await requestGroupCheck(m.email);await showGroups(ctx);watchGroupView(ctx);return;}
      if(action.kind==='searchHelp'){
        const msg=await ctx.reply('Reply with the recipient email to check its assigned Family Manager.',{reply_markup:{force_reply:true,input_field_placeholder:'customer@gmail.com'}});
        if(Number.isInteger(msg?.message_id))searchPrompts.set(String(ctx.from.id),{id:msg.message_id,until:Date.now()+300000});
        return;
      }
      if(action.kind==='search')return searchEmail(ctx,action.email,action.refresh,action.orderId);
      if(action.kind==='searchAll')return searchAllGroups(ctx,action.email,action.refresh);
      if(action.kind==='bulk')return showBulk(ctx,action.view,action.selected,action.page);
      if(action.kind==='bulkConfirm'){
        const entries=panelEntries(action.view),chosen=entries.filter(e=>action.selected.includes(action.view==='cancel'?e.jobId:e.orderId+':'+e.itemId));
        if(!chosen.length)return showBulk(ctx,action.view);
        return panelReply(ctx,'<b>CONFIRM '+(action.view==='cancel'?'CANCELLATION':'INVITATION')+'</b>\n'+chosen.map(e=>panelEsc(e.label)).join('\n')+'\n\n'+(action.view==='cancel'?'Only verified pending invitations can be cancelled.':'Available slots will be reserved.'),[[panelButton(ctx,'CONFIRM '+chosen.length,{kind:'bulkExecute',view:action.view,selected:action.selected},action.view==='cancel'?'danger':'success')],[panelButton(ctx,'‹ BACK',{kind:'bulk',view:action.view,selected:action.selected})]]);
      }
      if(action.kind==='bulkExecute'){
        panelActions.delete(ctx.match[1]);
        const result=await write(async()=>{
          const entries=panelEntries(action.view),chosen=entries.filter(e=>action.selected.includes(action.view==='cancel'?e.jobId:e.orderId+':'+e.itemId)).slice(0,10);
          const result=[];
          for(const e of chosen){
            if(action.view==='cancel'){
              const j=jobs().find(x=>x.id===e.jobId);if(j)result.push(await requestCancel(j,ctx.chat.id));
            }else{
              const o=pendingOrders().find(x=>x.id===e.orderId&&!x.sandbox&&!x.isTest&&['Pending Review','In Progress'].includes(x.status));
              const it=o?.items.find(x=>x.id===e.itemId&&x.status==='Pending Review');
              result.push(await enqueueManual(o,it,ctx.chat.id));
            }
          }
          return result.join('\n\n')||'No eligible selected requests.';
        });
        return panelReply(ctx,panelEsc(result).slice(0,3800),[[panelButton(ctx,'‹ BACK',{kind:'home'})]]);
      }
      if(action.kind==='list')return showPanelList(ctx,action.view,action.page);
      if(action.kind==='detail'){
        const e=action.entry;
        if(e.kind==='replacement'){
          const job=jobs().find(j=>j.id===e.jobId);
          if(!replacementEligible(job))return ctx.reply('This invitation is no longer eligible.');
          return beginReplacementPrompt(ctx,job);
        }
        if(e.kind==='real')return panelReply(ctx,'<b>SEND FAMILY INVITATION</b>\n'+panelEsc(e.label)+'\n\nSend from an available production manager?',[[panelButton(ctx,'✓ SEND INVITE',{kind:'send',orderId:e.orderId,itemId:e.itemId},'success')],[panelButton(ctx,'‹ BACK',{kind:'list',view:'real'})]]);
        const job=jobs().find(j=>j.id===e.jobId);
        if(!job)return showInvitePanel(ctx);
        const rows=[];
        if(job.state==='cancel_review'){
          rows.push([panelButton(ctx,'✓ CANCELLED IN GOOGLE',{kind:'confirmReview',jobId:job.id},'success')]);
          rows.push([panelButton(ctx,'KEEP SLOT',{kind:'keep',jobId:job.id})]);
        }else if(['queued','sent'].includes(job.state))rows.push([panelButton(ctx,'CANCEL INVITE',{kind:'confirmCancel',jobId:job.id},'danger')]);
        rows.push([panelButton(ctx,'‹ BACK',{kind:'list',view:e.kind==='review'?'review':'test'})]);
        return panelReply(ctx,'<b>'+panelEsc(job.orderId)+'</b>\n'+panelEsc(job.email)+'\n'+panelEsc(job.manager)+'\nStatus: '+panelEsc(job.state)+(job.state==='cancel_review'?'\n\nCheck Google Family first. Only release the slot if the invitation is confirmed cancelled.':''),rows);
      }
      if(action.kind==='confirmReview'||action.kind==='confirmCancel'){
        const job=jobs().find(j=>j.id===action.jobId);if(!job)return showInvitePanel(ctx);
        return panelReply(ctx,'<b>CONFIRM</b>\n'+panelEsc(job.orderId)+' · '+panelEsc(job.email)+'\n\n'+(action.kind==='confirmReview'?'Have you verified in Google Family that this invitation was cancelled?':'Cancel this pending invitation?'),[[panelButton(ctx,action.kind==='confirmReview'?'✓ VERIFIED — RELEASE SLOT':'✓ CONFIRM CANCEL',{kind:action.kind==='confirmReview'?'release':'cancel',jobId:job.id},'danger')],[panelButton(ctx,'‹ BACK',{kind:'home'})]]);
      }
      const result=await write(async()=>{
        if(action.kind==='send'){
          const order=pendingOrders().find(o=>o.id===action.orderId&&!o.sandbox&&!o.isTest&&['Pending Review','In Progress'].includes(o.status));
          const item=order?.items.find(i=>i.id===action.itemId&&i.status==='Pending Review');
          return enqueueManual(order,item,ctx.chat.id);
        }
        const job=jobs().find(j=>j.id===action.jobId);
        if(!job)return 'Invitation not found.';
        if(action.kind==='cancel')return requestCancel(job,ctx.chat.id);
        if(job.state!=='cancel_review')return 'Review already resolved.';
        if(!['release','keep'].includes(action.kind))return 'Unknown action.';
        await recordCancel(job,action.kind==='release'?'cancelled':'failed','ADMIN_CONFIRMED_KEEP_SLOT');
        return action.kind==='release'?'Verified cancellation saved. Slot released.':'Slot kept. Invitation remains reserved.';
      });
      return panelReply(ctx,panelEsc(result),[[panelButton(ctx,'‹ FAMILY INVITE MENU',{kind:'home'})]]);
    }catch{return ctx.reply('Action not saved. Open /invite again.');}
  });

  // Replacement is a separate, durable operation against the historical invite.
  // A cancelled Google invitation is the only release proof; never remove a joined member.
  const replacementPending=j=>j.replacement&&['cancel','waiting_slot'].includes(j.replacement.state);
  const replacementTargetReserved=(email,except)=>jobs().some(j=>j!==except&&replacementPending(j)&&j.replacement.newEmail===email);
  const replacementOrder=(j)=>pendingOrders().find(o=>o.id===j.orderId&&!o.sandbox&&!o.isTest&&!['Cancelled','Rejected','Refunded','Expired'].includes(o.status)&&!o.waRefundedAt);
  function replacementEligible(job){
    const order=job&&replacementOrder(job),item=order?.items.find(i=>i.id===job.itemId);
    const manager=managers().find(m=>m.email===job?.manager&&!m.testOnly&&!m.personalOwnerId);
    return !!(job&&order&&item&&manager&&job.source!=='sandbox_live'&&!job.replacement&&['sent','cancelled'].includes(job.state)&&item.status==='Completed'&&!Number(item.replacementCount||0)&&emailOf(item.email)===job.email&&(!order.customerFamilyAuto||customerPaid.paid(data,order))&&(!item.customerExpiry||!Number.isFinite(Date.parse(item.customerExpiry))||String(item.customerExpiry).slice(0,10)>=new Date().toISOString().slice(0,10)));
  }
  function replacementConflict(job,newEmail){
    return newEmail===job.email||replacementTargetReserved(newEmail,job)||jobs().some(j=>j!==job&&j.email===newEmail&&reserved(j))||
      pendingOrders().some(o=>!o.sandbox&&!o.isTest&&o.items.some(i=>!(o.id===job.orderId&&i.id===job.itemId)&&!terminal(i)&&emailOf(i.email)===newEmail));
  }
  async function advanceReplacement(job){
    if(!replacementPending(job)||job.state!=='cancelled')return false;
    const order=replacementOrder(job),item=order?.items.find(i=>i.id===job.itemId),manager=managers().find(m=>m.email===job.manager&&!m.testOnly&&!m.personalOwnerId),r=job.replacement;
    if(!order||!item||!manager||item.status!=='Completed'||Number(item.replacementCount||0)||emailOf(item.email)!==job.email||replacementConflict(job,r.newEmail)||order.customerFamilyAuto&&!customerPaid.paid(data,order)){
      const before=r.state;r.state='review';try{await save();}catch(e){r.state=before;throw e;}return false;
    }
    if(occupied(manager)>=limit){
      if(r.state!=='waiting_slot'){const before=r.state;r.state='waiting_slot';try{await save();}catch(e){r.state=before;throw e;}}
      return false;
    }
    const beforeItem=structuredClone(item),beforeOrder={status:order.status,updatedAt:order.updatedAt,serviceTarget:order.serviceTarget},beforeR={...r};
    replaceYoutubeItem(item,r.newEmail,'Verified pending invite replacement',r.by);
    if(order.customerFamilyAuto){order.serviceTarget=r.newEmail;item.serviceTarget=r.newEmail;}
    updateParent(order);
    const next={id:randomUUID(),email:r.newEmail,manager:job.manager,orderId:job.orderId,itemId:job.itemId,state:'queued',source:'replacement',replacementOf:job.id,adminChatId:job.adminChatId,createdAt:Date.now()};
    jobs().push(next);r.state='queued';r.newJobId=next.id;
    try{await save();}catch(e){jobs().pop();for(const k of Object.keys(item))delete item[k];Object.assign(item,beforeItem);Object.assign(order,beforeOrder);for(const k of Object.keys(r))delete r[k];Object.assign(r,beforeR);throw e;}
    audit(next,'replacement_queued',order,item);publishProgress(next,'queued');return true;
  }
  async function advanceReplacements(manager){
    for(const j of jobs().slice())if(j.manager===manager&&replacementPending(j)&&j.state==='cancelled')await advanceReplacement(j);
  }
  async function queueReplacement(job,newEmail,by){
    if(token.length<32||!replacementEligible(job))throw Error('No eligible completed invitation with an unused replacement.');
    if(!isEmail(newEmail)||replacementConflict(job,newEmail))throw Error('Replacement email is invalid, unchanged or already in use.');
    const before={...job};job.replacement={newEmail,by:String(by),state:'cancel',at:Date.now()};
    if(job.state==='sent'){job.state='cancel_queued';job.cancelAdminChatId=job.adminChatId;delete job.cancelReason;}
    try{await save();}catch(e){for(const k of Object.keys(job))delete job[k];Object.assign(job,before);throw e;}
    audit(job,'replacement_requested');publishProgress(job,job.state);
    if(job.state==='cancelled')await advanceReplacement(job);
    return 'REPLACEMENT QUEUED · '+job.orderId+'\n'+job.email+' → '+newEmail+'\nOriginal manager: '+job.manager+'\nOld pending invitation must be confirmed cancelled before a new invitation. No new charge.';
  }
  async function replacementActor(ctx,job){
    if(ctx.chat?.type!=='private'||!ctx.from?.id)return false;
    const order=replacementOrder(job);
    return !!(order&&String(order.resellerId||order.customerId)===String(ctx.from.id))||!!await privateAdmin(ctx);
  }
  async function beginReplacementPrompt(ctx,job){
    if(!replacementEligible(job)||!await replacementActor(ctx,job))return ctx.reply('Replacement unavailable.');
    const msg=await ctx.reply('REPLACE EMAIL · '+job.orderId+'\nCurrent: '+job.email+'\nReply with the new Gmail address.',{reply_markup:{force_reply:true,input_field_placeholder:'new@example.com'}});
    if(Number.isInteger(msg?.message_id))replacementPrompts.set(String(ctx.from.id),{jobId:job.id,messageId:msg.message_id,until:Date.now()+300000});
  }
  if(typeof bot.action==='function'){
    bot.action(/^ytfr:([a-f0-9-]{36})$/,async ctx=>{
      await ctx.answerCbQuery();const job=jobs().find(j=>j.id===ctx.match[1]);
      if(!replacementEligible(job)||!await replacementActor(ctx,job))return ctx.reply('Replacement unavailable.');
      return beginReplacementPrompt(ctx,job);
    });
    bot.action(/^ytfrconfirm:([a-f0-9-]{36})$/,async ctx=>{
      await ctx.answerCbQuery();const confirmation=replacementConfirms.get(ctx.match[1]);
      if(!confirmation||confirmation.until<Date.now()||confirmation.actor!==String(ctx.from?.id)||ctx.chat?.type!=='private')return ctx.reply('Confirmation expired.');
      const job=jobs().find(j=>j.id===confirmation.jobId);
      if(!replacementEligible(job)||!await replacementActor(ctx,job))return ctx.reply('Replacement unavailable.');
      replacementConfirms.delete(ctx.match[1]);
      try{return ctx.reply(await write(()=>queueReplacement(job,confirmation.email,ctx.from.id)));}catch(e){return ctx.reply(e.message);}
    });
  }
  if(typeof bot.on==='function')bot.on('text',async(ctx,next)=>{
    const actor=String(ctx.from?.id),prompt=replacementPrompts.get(actor);
    if(!prompt||prompt.until<Date.now()||ctx.message?.reply_to_message?.message_id!==prompt.messageId)return next();
    const job=jobs().find(j=>j.id===prompt.jobId);
    if(!replacementEligible(job)||!await replacementActor(ctx,job))return ctx.reply('Replacement unavailable.');
    const email=emailOf(ctx.message.text);
    if(!isEmail(email)||replacementConflict(job,email))return ctx.reply('Invalid or already used address. Reply to the original prompt again.');
    replacementPrompts.delete(actor);
    const id=randomUUID();for(const [k,v] of replacementConfirms)if(v.until<Date.now())replacementConfirms.delete(k);
    replacementConfirms.set(id,{actor,jobId:job.id,email,until:Date.now()+300000});
    return ctx.reply('CONFIRM REPLACEMENT · '+job.orderId+'\n'+job.email+' → '+email+'\nThe pending old invitation will be checked and cancelled first. No new charge.',{reply_markup:{inline_keyboard:[[{text:'CONFIRM REPLACEMENT',callback_data:'ytfrconfirm:'+id}]]}});
  });
  async function requestReplacement(orderId,itemId,newEmail,by){
    return write(async()=>{
      const matches=jobs().filter(j=>j.orderId===orderId&&j.itemId===itemId&&replacementEligible(j));
      if(matches.length!==1)throw Error('A unique eligible original invitation is required.');
      return queueReplacement(matches[0],emailOf(newEmail),by);
    });
  }
  // Correct an undelivered item without changing price, order ID or ledger.
  // An uncertain or in-flight old recipient MUST be resolved first.
  async function correctPendingEmail(orderId,oldEmail,newEmail,actor){
    const matches=pendingOrders().filter(o=>String(o.id).toUpperCase()===orderId.toUpperCase()&&!sandbox.isOrder(o)&&!o.isTest&&!o.sandbox);
    if(matches.length!==1)throw Error('A unique production family order is required.');
    const order=matches[0],items=(order.items||[]).filter(i=>emailOf(i.email)===oldEmail);
    if(items.length!==1||!['Pending Review','In Progress'].includes(order.status)||order.waFailureAt||order.waRefundedAt)throw Error('An open undelivered email item is required.');
    const item=items[0];
    if(item.status!=='Pending Review'||item.deliveredAt||item.deliveryAttempt||item.stockId||Number(item.replacementCount||0)||Number(item.emailCorrectionCount||0))throw Error('Email correction is unavailable or already used.');
    if(order.customerFamilyAuto&&(!customerPaid.paid(data,order)||order.items.length!==1))throw Error('Payment or recipient needs review.');
    if(waSource(order)&&!autoPolicy(order))throw Error('Order access has changed. Review first.');
    if(newEmail===oldEmail||replacementTargetReserved(newEmail)||jobs().some(j=>j.email===newEmail&&reserved(j))||pendingOrders().some(o=>!o.sandbox&&!o.isTest&&(o.items||[]).some(i=>i!==item&&!terminal(i)&&emailOf(i.email)===newEmail)))throw Error('New email is unchanged or already in use.');
    const history=currentHistory(order,item),unclaimed=j=>j.state==='queued'&&!j.claim&&!j.claimedAt;
    if(history.some(j=>j.email!==oldEmail||j.source==='sandbox_live'||replacementPending(j)||!(unclaimed(j)||j.state==='failed'&&confirmedFailedReasons.has(j.reason)||j.state==='cancelled'&&!j.claim&&!j.claimedAt)))throw Error('Old invitation is not confirmed unsent. Resolve it in Google first using /invitecheck '+oldEmail+' '+order.id+'.');
    if(jobs().some(j=>j.email===oldEmail&&reserved(j)&&!history.includes(j)))throw Error('Another invitation uses the old email. Review first.');
    const before=structuredClone(item),orderBefore={serviceTarget:order.serviceTarget,status:order.status,updatedAt:order.updatedAt},oldJobs=history.map(j=>[j,{...j}]),at=new Date().toISOString(),stamp=Date.now();
    item.email=newEmail;item.emailCorrectionCount=1;item.emailCorrectedAt=at;
    item.history=[...(item.history||[]),{action:'EMAIL_CORRECTION',oldEmail,newEmail,at,by:String(actor)}];
    if(order.customerFamilyAuto){order.serviceTarget=newEmail;item.serviceTarget=newEmail;}
    for(const j of history){if(unclaimed(j)){j.state='cancelled';j.cancelledAt=stamp;j.cancelReason='EMAIL_CORRECTED';}j.emailCorrectionSupersededAt=stamp;}
    try{await save();}catch(e){for(const k of Object.keys(item))delete item[k];Object.assign(item,before);for(const [j,old] of oldJobs){for(const k of Object.keys(j))delete j[k];Object.assign(j,old);}Object.assign(order,orderBefore);throw e;}
    console.info('YOUTUBE_FAMILY_EMAIL_CORRECTED',order.id);
    for(const j of history)audit(j,'email_correction_superseded',order,item);
    let queued=false;
    if(autoPolicy(order)){
      for(const m of managers().filter(m=>ready(m)&&managerAllowed(order,m,autoPolicy(order)))){
        try{await queueAutomatic(m.email,{productionOnly:true});}catch{console.warn('YOUTUBE_FAMILY_EMAIL_CORRECTION_QUEUE_DEFERRED',order.id);break;}
        if(currentHistory(order,item).some(j=>j.state==='queued')){queued=true;break;}
      }
    }
    void startOrderProgress(order);
    void refreshNotice(order).catch(()=>{});
    return '√ EMAIL CORRECTED · '+order.id+'\n'+oldEmail+' → '+newEmail+'\nNo new charge. '+(queued?'Invitation queued.':autoPolicy(order)?'Waiting for eligible worker / slot.':'Use /invite '+newEmail+' '+order.id+' to send.');
  }
  adminCommand('invreplace',async(ctx,[orderId,oldRaw,newRaw,extra])=>{
    const oldEmail=emailOf(oldRaw),newEmail=emailOf(newRaw);
    if(!orderId||!isEmail(oldEmail)||!isEmail(newEmail)||extra)return ctx.reply('/invreplace ORDER_ID old@example.com new@example.com');
    try{return await write(async()=>{
      const matches=jobs().filter(j=>j.orderId.toLowerCase()===orderId.toLowerCase()&&j.email===oldEmail&&replacementEligible(j));
      if(matches.length===1)return ctx.reply(await queueReplacement(matches[0],newEmail,ctx.from.id));
      if(matches.length>1)return ctx.reply('Ambiguous original invitation. Review the order first.');
      return ctx.reply(await correctPendingEmail(orderId,oldEmail,newEmail,ctx.from.id));
    });}catch(e){return ctx.reply(e.message);}
  });
  async function requestCancel(job,adminChatId,{adminOnly=false}={}) {
    if(replacementPending(job))return 'Replacement already controls this invitation.';
    if(job.state==='sending'||job.state==='review')return 'Invite in progress or unverified. Verify Google result before cancellation.';
    if(!['queued','sent'].includes(job.state))return 'Cancellation status: '+job.state+' · '+job.orderId;
    const before={...job},policy=testPolicy(),oldSince=policy?.since;
    job.cancelAdminChatId=adminChatId;if(adminOnly)job.adminOnlyCancellation=true;else delete job.adminOnlyCancellation;delete job.cancelReason;
    if(job.state==='queued'){
      job.state='cancelled';job.cancelledAt=Date.now();
      
    }else job.state='cancel_queued';
    try{await save();}catch(error){for(const key of Object.keys(job))delete job[key];Object.assign(job,before);if(policy)policy.since=oldSince;throw error;}
    audit(job,job.state==='cancelled'?'queued_invite_cancelled':'cancel_queued');
    if(job.state==='cancelled'&&!job.adminOnlyCancellation)publishProgress(job,'cancelled');
    return (job.adminOnlyCancellation?job.email:job.orderId)+(job.state==='cancelled'?' · Queued invite cancelled. No Google invitation was sent.':' · Pending invitation cancellation queued. Slot is released only after Google verification.');
  }

  // Order cancellation is separate from an external Google invite cancellation.
  // Scope to completely undelivered production orders. Never cancel a live member.
  const cancelOrderTokens=new Map();
  const confirmedFailedReasons=new Set(['GOOGLE_RECHECK_UNSENT','CONFIRMED_UNSENT','GOOGLE_SEND_NOT_READY','GOOGLE_PAGE_UNAVAILABLE','MANAGER_NOT_VERIFIED','GOOGLE_INVITE_UNAVAILABLE','GOOGLE_APPROVAL_REQUIRED','GOOGLE_EMAIL_FIELD_AMBIGUOUS','GOOGLE_EMAIL_CHOICE_AMBIGUOUS','GOOGLE_EMAIL_NOT_VERIFIED','ORDER_CHANGED']);
  function cancellationPlan(id,{resolve=false,manual=false}={}){
    const sameId=o=>String(o.id||'').toUpperCase()===id;
    const all=[...(data.youtubeRequests||[]),...(data.orders||[])].filter(sameId);
    if(!all.length)throw Error('ORDER NOT FOUND · '+id+'. Check the exact Order ID.');
    if(all.length!==1)throw Error('DUPLICATE ORDER ID · '+id+'. Manual review required.');
    const candidate=all[0];
    if(sandbox.isOrder(candidate))throw Error('SANDBOX ORDER · '+id+'. Use /sandbox to restore after verifying any live invitation is cancelled.');
    if(candidate.sandbox||candidate.isTest)throw Error('TEST ORDER · '+id+'. Use the appropriate test-order controls.');
    if(candidate.type==='individual')throw Error('INDIVIDUAL ORDER · '+id+'. Use /youtube to review its status. Family cancellation is not applicable.');
    const matches=pendingOrders().filter(o=>sameId(o)&&!sandbox.isOrder(o));
    if(matches.length!==1)throw Error('NOT A FAMILY INVITE ORDER · '+id+'. Use the original order management flow.');
    const o=matches[0],items=o.items||[];
    if(o.familyCancellation||!['Pending Review','In Progress','Hold','Accepted','Processing'].includes(o.status)||!items.length||items.some(i=>!['Pending Review','Hold','Accepted','Processing'].includes(i.status)||i.deliveredAt||i.stockId||i.deliveryAttempt||i.deliveryError))throw Error('Only entirely undelivered, open orders can be cancelled. Partial/completed orders require manual review.');
    const rows=jobs().filter(j=>j.orderId===o.id),checks=new Set(),resolution=[],waiting=[];
    for(const j of rows){
      const item=items.find(i=>i.id===j.itemId&&emailOf(i.email)===j.email);
      if(!item||replacementPending(j)||j.replacement&&['queued','review'].includes(j.replacement.state))throw Error('Invitation or replacement history needs manual review for this order.');
      if(manual){
        if(j.source==='sandbox_live'||j.source==='admin_external'||!['queued','sending','sent','failed','review','cancel_queued','cancelling','cancel_review','cancelled'].includes(j.state))throw Error('Invitation history requires manual reconciliation.');
        if(['sending','cancelling'].includes(j.state)&&(!Number.isFinite(j.claimedAt)||Date.now()-j.claimedAt<5*60000))throw Error('Worker claim is still active or has no reliable timestamp. Stop the worker and wait until the active claim expires.');
        const snap=groupSnapshots.get(j.manager);
        if(snap?.complete&&!snap.stale&&Date.now()-snap.at<=60000&&snap.members.some(m=>m.email===j.email))throw Error('A recent Google check still shows access. Remove only the pending invitation manually and verify again before cancelling.');
        continue;
      }
      if(resolve&&['sending','cancel_queued','cancelling'].includes(j.state)){
        waiting.push(j.state==='sending'?'Invitation is being sent. Wait for the worker result, then retry Cancel Order.':'Invitation cancellation is running. Retry Cancel Order after Google verification.');
        continue;
      }
      if(resolve&&['sent','cancel_review','review'].includes(j.state)){
        const snap=groupSnapshots.get(j.manager);
        if(!snap?.complete||snap.stale||Date.now()-snap.at>60000||snap.at<=Number(j.resultAt||j.claimedAt||0)){checks.add(j.manager);continue;}
        const member=snap.members.find(m=>m.email===j.email);
        if(member?.state==='joined')throw Error('Recipient already joined Google Family. Automatic cancellation is unavailable; review delivered access manually.');
        if(member?.state==='invited'){resolution.push(j);continue;}
        if(j.state!=='review')throw Error('Google does not show a pending invitation, but the previous send/cancel result is uncertain. Review its history before changing the order or due.');
      }
      if(!['queued','failed','cancelled','review'].includes(j.state))throw Error('Active send, sent invite, replacement or cancellation must be resolved first.');
      if(j.state==='failed'&&!confirmedFailedReasons.has(j.reason))throw Error('Previous failure is not confirmed unsent.');
      if(j.state==='review'){
        const snap=groupSnapshots.get(j.manager);
        if(!snap?.complete||snap.stale||Date.now()-snap.at>60000||snap.at<=Number(j.resultAt||j.claimedAt||0)){checks.add(j.manager);continue;}
        if(snap.members.some(m=>m.email===j.email))throw Error('Recipient is present in Google Family. Resolve the invitation first; joined members are not removed.');
      }
    }
    let amount=0;
    if(o.resellerId&&Number(o.price)>0){
      const ledger=data.ledger||[],rid=String(o.resellerId),charge=ledger.filter(x=>x.orderId===o.id&&!x.isTest&&!x.sandbox);
      if(charge.length!==1||charge[0].type!=='SALE_DUE'||String(charge[0].resellerId)!==rid||Number(charge[0].debit)!==Number(o.price)||Number(charge[0].credit||0)!==0||!Number.isSafeInteger(Math.round(Number(o.price)*100))||Math.abs(Number(o.price)*100-Math.round(Number(o.price)*100))>1e-6)throw Error('Ledger needs manual reconciliation.');
      const due=ledger.filter(x=>String(x.resellerId)===rid&&!x.isTest&&!x.sandbox).reduce((n,x)=>n+Number(x.debit||0)-Number(x.credit||0),0);
      if(!Number.isFinite(due)||(!manual&&due<Number(o.price))||(data.dueClearanceRequests||[]).some(x=>String(x.resellerId)===rid&&x.status==='Pending'))throw Error('Paid balance or pending due payment needs manual reconciliation.');
      if(manual){
        const balance=require('./delivery-due').balance;
        const closedOrder={...o,status:'Cancelled',items:items.map(i=>({...i,status:'Cancelled'}))};
        const simulated={...data,orders:(data.orders||[]).map(x=>x===o?closedOrder:x),youtubeRequests:(data.youtubeRequests||[]).map(x=>x===o?closedOrder:x),ledger:[...ledger,{resellerId:rid,orderId:o.id,type:'SALE_REFUND',debit:0,credit:Number(o.price)}]};
        if(balance(data,rid)!==balance(simulated,rid))throw Error('Manual cancellation would change recognized balance. Review the payment ledger first.');
      }
      amount=Number(o.price);
    }else if(o.resellerId&&Number(o.price)!==0)throw Error('Invalid order amount.');
    else if(!o.resellerId&&!o.customerFamilyAuto&&Number(o.price)>0)throw Error('Payment record requires manual review.');
    const refundPending=Boolean(!o.resellerId&&o.paymentStatus==='Verified');
    return {o,items,rows,checks:[...checks],resolution,waiting,amount,refundPending,signature:JSON.stringify([o.id,o.status,o.price,o.paymentStatus,items.map(i=>[i.id,i.status,i.email]),rows.map(j=>[j.id,j.state,j.resultAt,j.claimedAt]),amount,refundPending,resolution.map(j=>j.id),manual])};
  }
  async function executeOrderCancellation(id,adminId,expectedSignature,{manual=false}={}){
    const p=await write(async()=>{
        const plan=cancellationPlan(id,{manual});
        if(plan.checks.length||(manual&&!expectedSignature)||expectedSignature&&plan.signature!==expectedSignature)throw Error('Order or verification changed. Reopen cancellation.');
        const {o,items,rows,amount,refundPending}=plan,at=new Date().toISOString(),actor=String(adminId);
        const originals=[o,...items,...rows].map(x=>[x,structuredClone(x)]);
        const originalItems=o.items,ledger=data.ledger||=[],credit=amount?{id:'LED-YT-CANCEL-'+o.id,resellerId:String(o.resellerId),orderId:o.id,type:'SALE_REFUND',debit:0,credit:amount,balanceDelta:-amount,createdAt:at,note:'Verified undelivered Family order cancellation'}:null;
        for(const j of rows)if(manual?j.state!=='cancelled':['queued','review'].includes(j.state)){j.state='cancelled';j.cancelledAt=Date.now();j.cancelReason=manual?'ADMIN_MANUAL_GOOGLE_VERIFIED':'ADMIN_VERIFIED_UNSENT';}
        for(const i of items)updateYoutubeItemStatus(i,'Cancelled',actor,at);
        o.status='Cancelled';o.updatedAt=at;delete o.adminHold;
        o.familyCancellation={at,by:actor,dueCredit:amount,refundPending,...(manual?{manualGoogleVerified:true,workerStoppedConfirmed:true}:{}),...(credit?{ledgerId:credit.id}:{})};
        if(credit)ledger.push(credit);
        try{await save();}catch(e){
          for(const [x,old] of originals){for(const k of Object.keys(x))delete x[k];Object.assign(x,old);}
          o.items=originalItems;
          if(credit){const n=ledger.indexOf(credit);if(n>=0)ledger.splice(n,1);}
          throw e;
        }
        return plan;
      });
      const o=p.o;
      for(const j of p.rows.filter(j=>j.state==='cancelled'))void publishProgress(j,'cancelled');
      try{
        if(o.customerFamilyAuto)await onCustomerResult(o,{state:'cancelled'},[]);
        else if(waSource(o))await notifyWhatsapp(o,{state:'cancelled',orderId:o.id},'cancel');
        else await notifyOwner(o);
      }catch{console.warn('YOUTUBE_FAMILY_CANCEL_NOTICE_FAILED',o.id);}
      console.info('YOUTUBE_FAMILY_ORDER_CANCELLED',o.id);
    return p;
  }
  // Used by the authenticated Admin order screen. Request fresh Google review
  // before a confirmation; existing cancellation checks remain the authority.
  async function prepareManualCancellation(id){
    const p=await write(()=>cancellationPlan(String(id).toUpperCase(),{manual:true}));
    const targets=[...new Set(p.rows.map(j=>j.email+' · '+j.manager))];
    const recipients=p.items.map(i=>i.email).join(', ');
    return {signature:p.signature,amount:p.amount,refundPending:p.refundPending,message:'MANUAL CANCELLATION · '+p.o.id+'\nRecipients: '+recipients+'\n'+(targets.length?'Google managers to check: '+targets.join('; ')+'\n':'')+'Confirm only if the YouTube worker is stopped, every recipient has NO pending invitation or active membership, and no access was delivered or refund already issued. '+(p.refundPending?'Verified payment requires separate settlement.':'Original order authorization reversal: ৳'+p.amount.toFixed(2)+'. Recognized reseller balance remains unchanged for undelivered orders.')};
  }
  async function prepareAdminCancellation(id){
    const p=await write(()=>cancellationPlan(String(id).toUpperCase(),{resolve:true}));
    if(p.waiting.length)return {needsReview:true,message:p.waiting[0]};
    if(p.checks.length){for(const m of p.checks){if(!await requestGroupCheck(m))throw Error('Invitation manager unavailable. Review manually.');}return {needsReview:true,message:'Google verification requested. Keep this order open and tap Cancel Order again after the worker finishes.'};}
    if(p.resolution.length)return {resolution:true,signature:p.signature,message:'Google confirms '+p.resolution.length+' pending invitation(s). Confirm to pause this order and request cancellation of those invitations only. No due or payment changes yet. After Google confirms cancellation, tap Cancel Order again.'};
    return {needsReview:false,signature:p.signature,refundPending:p.refundPending,amount:p.amount};
  }
  async function resolveAdminCancellation(id,actor,signature){
    return write(async()=>{
      const p=cancellationPlan(String(id).toUpperCase(),{resolve:true});
      if(p.checks.length||p.waiting.length||!p.resolution.length||p.signature!==signature)throw Error('Invitation state changed. Reopen Cancel Order.');
      if(token.length<32)throw Error('Family Invite worker not configured.');
      if(p.resolution.some(j=>!managers().some(m=>m.email===j.manager&&!held(m)&&!m.testOnly&&!m.personalOwnerId)))throw Error('Invitation manager unavailable or on hold. Review before cancellation.');
      const before=p.resolution.map(j=>[j,{...j}]),oldHold=p.o.adminHold,at=new Date().toISOString();
      p.o.adminHold=oldHold||{by:String(actor),at};
      for(const j of p.resolution){j.state='cancel_queued';j.cancelAdminChatId=String(actor);j.adminOnlyCancellation=true;delete j.cancelReason;}
      try{await save();}catch(e){
        if(oldHold)p.o.adminHold=oldHold;else delete p.o.adminHold;
        for(const [j,old] of before){for(const k of Object.keys(j))delete j[k];Object.assign(j,old);}
        throw e;
      }
      for(const j of p.resolution)audit(j,'admin_order_cancel_queued');
      return {resolutionPending:true,message:'Order paused. Google invitation cancellation queued. No payment or due changed. Tap Cancel Order after Google confirms the result.'};
    });
  }
  async function previewCancelOrder(ctx,id){
    let p;
    try{p=await write(()=>cancellationPlan(id));}catch(e){return ctx.reply(e.message);}
    if(p.checks.length){
      for(const m of p.checks)await requestGroupCheck(m);
      return ctx.reply('Google verification requested for '+id+'. Run /ytcancel '+id+' after the check completes. No order or payment changed.');
    }
    const key=randomUUID(),now=Date.now();
    for(const [k,v] of cancelOrderTokens)if(v.until<=now)cancelOrderTokens.delete(k);
    while(cancelOrderTokens.size>=100)cancelOrderTokens.delete(cancelOrderTokens.keys().next().value);
    cancelOrderTokens.set(key,{id,signature:p.signature,admin:String(ctx.from.id),until:now+120000});
    return ctx.reply('<b>CANCEL FAMILY ORDER</b>\n<blockquote>'+panelEsc(id)+'</blockquote>\nRecipients: '+p.items.length+'\nDue credit: ৳'+p.amount.toFixed(2)+'\n'+(p.refundPending?'Customer payment: refund requires manual settlement.\n':'')+'Only verified unsent invitations will be cancelled. History is retained.',{parse_mode:'HTML',reply_markup:{inline_keyboard:[[{text:'CONFIRM CANCEL ORDER',callback_data:'ytco:'+key,style:'danger'}],[{text:'BACK',callback_data:'ytco:back'}]]}});
  }
  adminCommand('ytcancel',async(ctx,[raw,extra])=>{
    const id=String(raw||'').toUpperCase();
    if(!/^[A-Z0-9-]{3,60}$/.test(id)||extra)return ctx.reply('/ytcancel ORDER_ID');
    return previewCancelOrder(ctx,id);
  });
  if(typeof bot.action==='function')bot.action(/^ytco:([a-f0-9-]{36}|back)$/,async ctx=>{
    if(!await privateAdmin(ctx))return;
    await ctx.answerCbQuery();
    if(ctx.match[1]==='back')return ctx.reply('Cancellation dismissed. Nothing changed.');
    const key=ctx.match[1],q=cancelOrderTokens.get(key);
    if(!q||q.admin!==String(ctx.from.id)||q.until<=Date.now())return ctx.reply('Confirmation expired. Run /ytcancel again.');
    cancelOrderTokens.delete(key);
    try{
      const p=await executeOrderCancellation(q.id,ctx.from.id,q.signature);const o=p.o;
      return ctx.reply('ORDER CANCELLED · '+o.id+'\nDue credit: ৳'+p.amount.toFixed(2)+(p.refundPending?'\nRefund pending manual settlement.':'')+'\nHistory preserved.');
    }catch(e){return ctx.reply(e.message||'Cancellation not saved.');}
  });
  adminCommand('can',async(ctx,[raw,extra])=>{
    const email=emailOf(raw);
    if(!isEmail(email)||extra)return ctx.reply('/can EMAIL');
    if(token.length<32)return ctx.reply('Family Invite worker not configured.');
    return write(async()=>{
      const matches=jobs().filter(j=>j.email===email&&reserved(j)&&j.source!=='sandbox_live');
      if(matches.length!==1)return ctx.reply(matches.length?'Multiple invitations found. Verify the exact manager in Family Groups first.':'No tracked pending invitation found.');
      const job=matches[0];
      if(groupSnapshots.get(job.manager)?.members.find(m=>m.email===email)?.state==='joined')return ctx.reply('Member already joined. Only pending invitations can be cancelled.');
      return ctx.reply(await requestCancel(job,ctx.chat.id,{adminOnly:true}));
    });
  });
  adminCommand('invitecancel', async (ctx, [raw, orderId, extra]) => {
    const email=emailOf(raw);
    if(!isEmail(email)||extra)return ctx.reply('/invitecancel customer@example.com [ORDER_ID]');
    if(token.length<32)return ctx.reply('Family Invite worker সংযুক্ত নেই।');
    return write(async()=>{
      const matches=jobs().filter(job=>job.email===email&&reserved(job)&&(!orderId||String(job.orderId).toLowerCase()===orderId.toLowerCase()));
      if(matches.length!==1)return ctx.reply(matches.length?'একাধিক আমন্ত্রণ আছে। ORDER_ID দাও।':'এই ইমেইলের সক্রিয় আমন্ত্রণ পাওয়া যায়নি।');
      return ctx.reply(await requestCancel(matches[0],ctx.chat.id));
    });
  });
  if(typeof bot.action==='function'){
    bot.action(/^ytfc:([a-f0-9-]{36})$/,async ctx=>{
      if(!await privateAdmin(ctx))return;
      try{await ctx.answerCbQuery();return await write(async()=>{
        const job=jobs().find(j=>j.id===ctx.match[1]&&j.source==='sandbox_live');
        return ctx.reply(job?await requestCancel(job,ctx.chat.id):'Sandbox invite not found.');
      });}catch{return ctx.reply('Cancellation was not saved. Check /invitestatus.');}
    });
    bot.action('ytf:completed',async ctx=>{
      if(String(ctx.chat?.id)!==String(ctx.from?.id)&&!await privateAdmin(ctx))return;
      await ctx.answerCbQuery('Google invitation sent; acceptance is separate.');
    });
  }
  const cancelKeyboard=job=>({reply_markup:{inline_keyboard:[[{text:'✕ CANCEL TEST INVITE',callback_data:'ytfc:'+job.id,style:'danger'}]]}});
  const testNoticeChains=new Map();
  function reportQueuedTest(job){
    const previous=testNoticeChains.get(job.id)||Promise.resolve();
    const task=previous.then(async()=>{
      const label={queued:'Waiting for verified Google worker.',sending:job.preparedAt?'Sending invitation…':'Google worker connected · Preparing invitation…',sent:'Invitation verified · Recipient acceptance pending.',review:'Verification required · Google did not confirm the invitation.',failed:'Invitation not confirmed · '+(job.reason||'CHECK_GOOGLE_FAMILY'),cancel_queued:'Cancellation queued',cancelling:'Cancelling invitation…',cancelled:'Google cancellation verified',cancel_review:'Cancellation verification required'}[job.state]||job.state;
      const text=job.orderId+' · SANDBOX LIVE TEST\n'+job.email+'\nManager: '+job.manager+'\n'+label;
      const opts=['queued','sent'].includes(job.state)?cancelKeyboard(job):{reply_markup:{inline_keyboard:[]}};
      try{
        if(Number.isInteger(job.testNoticeMessageId)&&typeof bot.telegram.editMessageText==='function'){
          try{await bot.telegram.editMessageText(Number(job.adminChatId),job.testNoticeMessageId,undefined,text,opts);return;}
          catch(e){if(/message is not modified/i.test(e?.message||''))return;}
        }
        const msg=await bot.telegram.sendMessage(job.adminChatId,text,opts);
        if(Number.isInteger(msg?.message_id))await write(async()=>{job.testNoticeMessageId=msg.message_id;await save();});
      }catch{console.warn('YOUTUBE_FAMILY_TEST_QUEUE_NOTICE_FAILED',job.id);}
    }).catch(()=>{});
    testNoticeChains.set(job.id,task);
    void task.finally(()=>{if(testNoticeChains.get(job.id)===task)testNoticeChains.delete(job.id);});
    return task;
  }
  const progressChains=new Map();
  // The order and email item are stable even before a slot/job exists.
  // Share one message chain across submission, queue, claim and result.
  function progressRecipients(order,job,state){
    if(sandbox.isOrder(order))return job.source==='sandbox_live'?[String(sandbox.UID)]:[];
    if(job.source==='sandbox_live'||order.sandbox||order.isTest)return [];
    const owner=String(order.resellerId||order.customerId||'');
    // Mirror the order card to existing admin notice recipients and the
    // authorized operator, starting before the worker claims a job.
    const tracked=(order.telegramMessages||[]).filter(ref=>ref.kind==='youtube_invite_progress'||ref.kind==='youtube_admin_request').map(ref=>String(ref.chatId));
    const admin=String(job.adminChatId||data.resellers?.[String(order.resellerId)]?.youtubeFamilyAuto?.adminChatId||'');
    return [...new Set([owner,...tracked,admin].filter(id=>/^\d+$/.test(id)&&Number(id)>0&&!sandbox.isOwner(id)))];
  }
  function publishProgress(job,state,{trackedOnly=false}={}){
    const order=pendingOrders().find(o=>o.id===job.orderId);
    if(!order)return Promise.resolve([]);
    if(state==='prepared'&&waSource(order))void Promise.resolve().then(()=>notifyWhatsappProgress(order,{...job},state)).catch(()=>console.warn('WHATSAPP_YOUTUBE_PROGRESS_NOTICE_FAILED'));
    if(typeof bot.telegram.callApi!=='function')return Promise.resolve([]);
    const snapshot={...job},eventAt=Date.now();
    const targets=trackedOnly?[...new Set((order.telegramMessages||[]).filter(ref=>ref.kind==='youtube_invite_progress').map(ref=>String(ref.chatId)))].filter(id=>/^\d+$/.test(id)&&Number(id)>0&&!sandbox.isOwner(id)):progressRecipients(order,job,state);
    const tasks=targets.map(chatId=>{
      const key=job.orderId+':'+chatId;
      const previous=progressChains.get(key)||Promise.resolve();
      const task=previous.then(async()=>{
        if(!pendingOrders().includes(order))return null;
        const item=order.items.find(it=>it.id===job.itemId);
        if(!item)return null;
        if(order.autoFamilyRun||snapshot.source==='auto'){
          const created=Date.parse(order.createdAt);
          if(Number.isFinite(created))snapshot.createdAt=created;
        }
        const {renderOrderInviteProgress}=require('./youtube-invite-progress');
        const test=sandbox.isOrder(order);
        const kind=test?'youtube_test_progress':'youtube_invite_progress';
        const entries=order.items.map(it=>{
          const related=jobs().filter(j=>j.orderId===order.id&&j.itemId===it.id&&j.email===emailOf(it.email));
          const current=related.at(-1);
          let phase=current?.state||'waiting';
          if(phase==='sending'&&current.preparedAt)phase='prepared';
          if(['cancel_queued','cancelling'].includes(phase))phase='sent';
          if(!current&&it.status==='Cancelled')phase='cancelled';
          if(!current&&it.status==='Rejected')phase='failed';
          return {email:it.email,state:phase,job:current};
        });
        const payload=renderOrderInviteProgress(order,entries,snapshot,Math.max(eventAt,...entries.map(e=>e.job?.resultAt||0)));
        if(!test&&(String(order.resellerId||order.customerId)===chatId||chatId===String(snapshot.adminChatId))){
          const eligible=entries.filter(e=>replacementEligible(e.job));
          for(const e of eligible)payload.blocks.push(paragraph([small(e.email),'  ',richButton({text:'REPLACE EMAIL',callback_data:'ytfr:'+e.job.id,style:'primary'})]));
          const active=jobs().filter(j=>j.orderId===order.id&&j.replacement&&['cancel','waiting_slot','queued','review'].includes(j.replacement.state));
          for(const j of active)payload.blocks.push(paragraph(small('Replacement · '+j.email+' → '+j.replacement.newEmail+' · '+({cancel:'Checking old invitation',waiting_slot:'Waiting for slot',queued:'New invite queued',review:'Review required'}[j.replacement.state]))));
        }
        // Migrate the first existing item-level message in place, without deleting history.
        const refs=(order.telegramMessages||[]).filter(ref=>ref.kind===kind&&String(ref.chatId)===chatId);
        const existing=refs.find(ref=>ref.scope==='order')||refs[0];
        // Older per-item cards may also still be visible. Update each known
        // distinct message in place; never create replacements for old copies.
        for(const legacy of [...new Set(refs.map(r=>r.messageId))].filter(id=>id&&id!==existing?.messageId)){
          try{await bot.telegram.callApi('editMessageText',{chat_id:Number(chatId),message_id:legacy,rich_message:payload});}
          catch(error){if(!/message is not modified/i.test(String(error?.description||error?.message||'')))console.warn('YOUTUBE_FAMILY_LEGACY_PROGRESS_EDIT_FAILED',order.id,state);}
        }
        const ref=existing?.messageId||(test?job.progressMessageId:undefined);
        if(ref){
          try{
            await bot.telegram.callApi('editMessageText',{chat_id:Number(chatId),message_id:ref,rich_message:payload});
            console.log('YOUTUBE_FAMILY_PROGRESS_EDITED',order.id,state);return chatId;
          }catch(error){
            const msg=String(error?.description||error?.message||'');
            if(/message is not modified/i.test(msg))return chatId;
            if(!/message to edit not found|message can't be edited|message can not be edited/i.test(msg)){
              console.warn('YOUTUBE_FAMILY_PROGRESS_EDIT_FAILED',order.id,state);return null;
            }
          }
        }
        if(trackedOnly)return null;
        try{
          const msg=await bot.telegram.callApi('sendRichMessage',{chat_id:Number(chatId),rich_message:payload});
          if(!Number.isInteger(msg?.message_id))return null;
          if(test)job.progressMessageId=msg.message_id;
          await write(async()=>{
            if(!pendingOrders().includes(order))return;
            if(existing)Object.assign(existing,{messageId:msg.message_id,scope:'order'});
            else (order.telegramMessages||=[]).push({chatId,messageId:msg.message_id,kind,scope:'order'});
            await save();
          });
          console.log('YOUTUBE_FAMILY_PROGRESS_CREATED',order.id,state);return chatId;
        }catch{console.warn('YOUTUBE_FAMILY_TEST_PROGRESS_FAILED',order.id,state);return null;}
      }).catch(()=>{console.warn('YOUTUBE_FAMILY_PROGRESS_RENDER_FAILED',job.orderId,state);return null;});
      progressChains.set(key,task);
      void task.finally(()=>{if(progressChains.get(key)===task)progressChains.delete(key);});
      return task;
    });
    return Promise.all(tasks).then(ids=>ids.filter(Boolean));
  }
  // Rebuild cards from saved results only. No Google action or accounting
  // mutation. Repair is scoped to previously sent, recent production cards.
  async function repairCompletedProgress(orderId){
    const orders=pendingOrders().filter(o=>!sandbox.isOrder(o)&&o.status==='Completed'&&(!orderId||o.id===orderId)&&o.items?.length&&o.items.every(it=>it.status==='Completed'));
    let repaired=0;
    for(const order of orders){
      const sent=order.items.map(it=>jobs().filter(j=>j.orderId===order.id&&j.itemId===it.id&&j.email===emailOf(it.email)).at(-1));
      if(sent.some(j=>j?.state!=='sent')||!order.telegramMessages?.some(ref=>ref.kind==='youtube_invite_progress'))continue;
      if(!orderId&&(!sent.some(j=>Date.now()-(j.resultAt||0)<86400000)||order.items.length<2))continue;
      const delivered=await publishProgress(sent.at(-1),'sent',{trackedOnly:true});
      if(delivered.length){repaired++;console.log('YOUTUBE_FAMILY_PROGRESS_REPAIRED',order.id,'chats='+delivered.length);}
    }
    return repaired;
  }
  adminCommand('inviteprogress',async(ctx,[id,extra])=>{
    if(!id||extra)return ctx.reply('/inviteprogress ORDER_ID — refresh verified completed cards only');
    const count=await repairCompletedProgress(id);
    return ctx.reply(count?'Verified progress card refreshed. No invitation was sent.':'No completed tracked invitation card was refreshed.');
  });
  function startOrderProgress(order){
    if(order.deliveryMode!=='Auto'||order.type!=='family')return Promise.resolve();
    const test=sandbox.isOrder(order),policy=autoPolicy(order);
    if(!policy)return Promise.resolve();
    const available=managers().some(m=>!autoBlocked(m)&&(test?(policy.manager?m.email===policy.manager:!m.testOnly):managerAllowed(order,m,policy))&&occupied(m)<limit);
    const waiting=available?'worker':'slot';
    const tasks=[];
    for(const item of order.items||[]){
      if(item.status!=='Pending Review'||jobs().some(j=>j.orderId===order.id&&j.itemId===item.id))continue;
      tasks.push(publishProgress({source:test?'sandbox_live':'auto',orderId:order.id,itemId:item.id,createdAt:Date.parse(order.createdAt)||Date.now(),waiting},'waiting'));
      break;
    }
    return Promise.all(tasks);
  }

  async function reportCancel(job) {
    try { await bot.telegram.sendMessage(job.cancelAdminChatId || job.adminChatId, [
      job.adminOnlyCancellation||job.source==='admin_external'?job.email:`${job.orderId} · ${job.email}`,
      job.state === 'cancelled' ? 'Google pending invitation বাতিল নিশ্চিত হয়েছে। স্লট খালি হয়েছে। Order ও হিসাব অপরিবর্তিত।' :
        `Cancellation ${job.state === 'sent' ? 'not confirmed / not performed' : job.state} · ${job.cancelReason || 'CHECK_GOOGLE_FAMILY'}`
    ].join('\n')); }
    catch { console.warn('YOUTUBE_FAMILY_CANCEL_NOTICE_FAILED', job.id); }
  }

  async function recordCancel(job, outcome, reason) {
    const before = { ...job },policy=testPolicy(),oldSince=policy?.since;
    job.state = outcome === 'cancelled' ? 'cancelled' : outcome === 'review' ? 'cancel_review' : 'sent';
    if (outcome === 'cancelled') { job.cancelledAt = Date.now(); delete job.cancelReason;  }
    else job.cancelReason = typeof reason === 'string' && /^[A-Z_]{3,48}$/.test(reason) ? reason : 'CHECK_GOOGLE_FAMILY';
    try { await save(); }
    catch (error) { delete job.cancelledAt; delete job.cancelReason; Object.assign(job, before); if(policy)policy.since=oldSince; throw error; }
    if(groupSnapshots.has(job.manager))groupSnapshots.get(job.manager).stale=true;
    if(job.source==='sandbox_live')void reportQueuedTest(job);
    audit(job, 'cancel_result_saved');
    const order=pendingOrders().find(o=>o.id===job.orderId);
    if(!job.adminOnlyCancellation&&order&&waSource(order))void Promise.resolve().then(()=>notifyWhatsapp(order,{...job},'cancel')).catch(()=>console.warn('WHATSAPP_YOUTUBE_CANCEL_NOTICE_FAILED'));
    if(!job.adminOnlyCancellation&&(job.state==='cancelled'||job.replacement))publishProgress(job,job.state);
    if(replacementPending(job)&&job.state==='cancelled')await advanceReplacement(job);
    else if(replacementPending(job)&&job.state==='sent'){
      const old=job.replacement.state;job.replacement.state='review';
      try{await save();}catch(e){job.replacement.state=old;throw e;}
    }
    void reportCancel(job);
  }

  adminCommand('invitecancelreview', async (ctx, [raw, result, extra]) => {
    const email = emailOf(raw);
    if (!isEmail(email) || !['cancelled', 'keep'].includes(result) || extra) return ctx.reply('/invitecancelreview customer@example.com cancelled|keep (আগে Google-এ যাচাই করো)');
    return write(async () => {
      const matches = jobs().filter(job => job.email === email && job.state === 'cancel_review');
      if (matches.length !== 1) return ctx.reply('একটি নির্দিষ্ট cancellation review পাওয়া যায়নি।');
      await recordCancel(matches[0], result === 'cancelled' ? 'cancelled' : 'failed', 'ADMIN_CONFIRMED_KEEP_SLOT');
      return ctx.reply(result === 'cancelled' ? 'বাতিলের ফলাফল সেভ ও স্লট মুক্ত হয়েছে।' : 'স্লট বরাদ্দ আগের মতো রাখা হয়েছে।');
    });
  });

  const statusLabels={queued:'ǫᴜᴇᴜᴇᴅ',sending:'ꜱᴇɴᴅɪɴɢ',sent:'✓ ꜱᴇɴᴛ',review:'ʀᴇᴠɪᴇᴡ',failed:'ꜰᴀɪʟᴇᴅ',cancel_queued:'ᴄᴀɴᴄᴇʟ ǫᴜᴇᴜᴇᴅ',cancelling:'ᴄᴀɴᴄᴇʟʟɪɴɢ',cancel_review:'ᴄᴀɴᴄᴇʟ ʀᴇᴠɪᴇᴡ',cancelled:'ᴄᴀɴᴄᴇʟʟᴇᴅ'};
  const routeLabels={VERIFICATION_REQUIRED:'Google verification required · delivery on hold',BINDING_REQUIRED:'Chrome profile not linked',BINDING_INVALID:'Chrome binding needs verification',LOGIN_PENDING:'Google sign-in pending',SWITCHING_CHROME:'Switching Chrome profile',STARTING_WORKER:'Starting worker',WORKER_READY:'Waiting for authenticated poll'};
  function queueAge(job){const mins=Math.max(0,Math.floor((Date.now()-(job.createdAt||Date.now()))/60000));return mins>=1440?Math.floor(mins/1440)+'d '+Math.floor(mins%1440/60)+'h':mins>=60?Math.floor(mins/60)+'h '+mins%60+'m':mins+'m';}
  function queueReason(job){
    if(job.state!=='queued')return job.cancelReason||job.reason||'';
    const m=managers().find(a=>a.email===job.manager);
    if(!m)return 'Manager not registered';
    if(held(m))return 'DELIVERY HOLD · '+holdReason(m);
    if(knownFull(m))return 'FULL · last verified Google capacity';
    if(occupied(m)>limit)return 'Capacity exceeded · waiting for verified slot';
    const feedback=routeFeedback.get(m.email);
    if(!ready(m)){
      if(m.loginRequest?.state==='review')return 'Google login needs admin verification';
      if(loginRequestActive(m))return 'Automatic account restore queued';
      if(feedback&&Date.now()-feedback.at<300000)return routeLabels[feedback.reason]||feedback.reason;
      return 'Waiting for this manager’s worker';
    }
    const other=jobs().find(j=>j!==job&&j.manager===m.email&&['sending','cancelling'].includes(j.state));
    if(other)return 'Worker busy · '+other.orderId;
    return 'Waiting for verified capacity / next claim';
  }
  async function showInviteStatus(ctx,orderId='',page=0){
    const allManagers=managers().slice().sort((a,b)=>Number(ready(b))-Number(ready(a)));
    const activeStates=new Set(['queued','sending','review','cancel_queued','cancelling','cancel_review']);
    const allJobs=jobs().filter(j=>!orderId||String(j.orderId).toUpperCase()===orderId)
      .slice().sort((a,b)=>Number(activeStates.has(b.state))-Number(activeStates.has(a.state))||(a.state==='queued'&&b.state==='queued'?(a.createdAt||0)-(b.createdAt||0):(b.createdAt||0)-(a.createdAt||0)));
    const pageCount=Math.max(1,Math.ceil(allJobs.length/5),orderId?1:Math.ceil(allManagers.length/4));
    page=Math.min(pageCount-1,Math.max(0,Number(page)||0));
    const visibleManagers=orderId?allManagers.filter(m=>allJobs.some(j=>j.manager===m.email)).slice(0,4):allManagers.slice(page*4,page*4+4);
    const visibleJobs=allJobs.slice(page*5,page*5+5);
    const blocks=[paragraph(bold('𝗜ɴᴠɪᴛᴇ ꜱᴛᴀᴛᴜꜱ')),paragraph([small('ʏᴏᴜᴛᴜʙᴇ ꜰᴀᴍɪʟʏ  '),pill('· ʟɪᴠᴇ ᴜᴘᴅᴀᴛᴇ','success')]),{
      type:'table',is_bordered:true,is_compact:true,cells:[[
        {align:'center',text:[bold(String(allManagers.filter(ready).length)),'\n',small('ᴏɴʟɪɴᴇ')]},
        {align:'center',text:[bold(String(jobs().filter(j=>j.state==='queued').length)),'\n',small('ǫᴜᴇᴜᴇᴅ')]},
        {align:'center',text:[bold(String(jobs().filter(j=>['review','cancel_review'].includes(j.state)).length)),'\n',small('ʀᴇᴠɪᴇᴡ')]}
      ]]}];
    let fallback='<b>𝗜ɴᴠɪᴛᴇ ꜱᴛᴀᴛᴜꜱ</b>\n<blockquote>ʏᴏᴜᴛᴜʙᴇ ꜰᴀᴍɪʟʏ · ʟɪᴠᴇ ᴜᴘᴅᴀᴛᴇ</blockquote>';
    if(visibleManagers.length)blocks.push(paragraph(bold('𝗙ᴀᴍɪʟʏ ᴍᴀɴᴀɢᴇʀꜱ')));
    for(const m of visibleManagers){
      const used=occupied(m),snap=groupSnapshots.get(m.email),verified=snap?.complete&&!snap.stale&&Date.now()-snap.at<300000;
      const slots=Array.from({length:limit},(_,i)=>i<used?'☑\uFE0E':'☐').join(' ')+'  '+used+'/'+limit;
      const desc=(held(m)?'DELIVERY HOLD · '+holdReason(m)+' · ':knownFull(m)?'FULL · last verified · ':'')+(knownFull(m)||used>=limit?'ꜰᴜʟʟ ᴄᴀᴘᴀᴄɪᴛʏ':Math.max(0,limit-used)+' ᴀᴠᴀɪʟᴀʙʟᴇ ꜱʟᴏᴛꜱ')+(verified?' · Google free '+snap.free:knownFull(m)?' · Last verified Google free 0':' · Google unverified');
      blocks.push({type:'table',is_bordered:true,is_compact:true,cells:[[{text:[{type:'code',text:m.email},'\n',m.testOnly?'ᴛᴇꜱᴛ ᴍᴀɴᴀɢᴇʀ':'ᴘʀᴏᴅᴜᴄᴛɪᴏɴ ᴍᴀɴᴀɢᴇʀ','\n',pill(managerState(m),held(m)?'danger':knownFull(m)?undefined:ready(m)?'success':undefined),'  ',slots,'\n',small(desc),...(m.loginRequest?['\n',small('Login · '+(m.loginRequest.state==='queued'&&!loginRequestActive(m)?'expired':m.loginRequest.state))]:[])]}]]});
      fallback+='\n\n<blockquote><code>'+panelEsc(m.email)+'</code>\n'+(ready(m)?'● ONLINE':'○ OFFLINE')+' · '+panelEsc(slots)+'\n'+panelEsc(desc)+'</blockquote>';
    }
    blocks.push(paragraph(bold(orderId?'𝗢ʀᴅᴇʀ · '+orderId:'𝗜ɴᴠɪᴛᴀᴛɪᴏɴ ǫᴜᴇᴜᴇ')));
    if(!visibleJobs.length){blocks.push(paragraph(small('No matching invitation jobs.')));fallback+='\nNo matching invitation jobs.';}
    for(const j of visibleJobs){
      const status=statusLabels[j.state]||j.state.toUpperCase(),reason=queueReason(j);
      const color=j.state==='sent'?'success':['review','failed','cancel_review','cancelled'].includes(j.state)?'danger':j.state==='sending'?'primary':undefined;
      blocks.push({type:'table',is_bordered:true,is_compact:true,cells:[[{text:[richButton({text:j.orderId,copy_text:{text:j.orderId}}),'  ',pill(status,color),'\n',{type:'code',text:j.email},'\n','ᴍᴀɴᴀɢᴇʀ · '+j.manager,'\n',small((j.source||'manual').toUpperCase()+' · ⧖ '+queueAge(j)),...(reason?['\n',small(reason)]:[])]}]]});
      fallback+='\n\n<blockquote><code>'+panelEsc(j.orderId)+'</code> · <b>'+panelEsc(status)+'</b>\n<code>'+panelEsc(j.email)+'</code>\nManager: '+panelEsc(j.manager)+'\n'+panelEsc((j.source||'manual').toUpperCase()+' · Age '+queueAge(j)+(reason?' · '+reason:''))+'</blockquote>';
    }
    const rows=[];
    if(pageCount>1)rows.push([...(page>0?[panelButton(ctx,'‹ ᴘʀᴇᴠ',{kind:'status',orderId,page:page-1})]:[]),...(page+1<pageCount?[panelButton(ctx,'ɴᴇxᴛ ›',{kind:'status',orderId,page:page+1})]:[])]);
    if(orderId)for(const j of visibleJobs.filter(j=>j.state==='review'))rows.push([panelButton(ctx,'⌕ CHECK '+j.orderId,{kind:'search',email:j.email,orderId:j.orderId,refresh:true})]);
    rows.push([panelButton(ctx,'↻ ʀᴇꜰʀᴇꜱʜ',{kind:'status',orderId,page},'success'),panelButton(ctx,'ꜰᴀᴍɪʟʏ ɢʀᴏᴜᴘꜱ',{kind:'groups'},'primary')],[panelButton(ctx,'‹ ʙᴀᴄᴋ ᴛᴏ ᴍᴇɴᴜ',{kind:'home'},'')]);
    blocks.push(paragraph(small('Page '+(page+1)+' / '+pageCount)),...statusNav(rows),brandedFooter());
    return panelRichReply(ctx,blocks,fallback+'\n\nPage '+(page+1)+' / '+pageCount,rows);
  }
  adminCommand('invitestatus',async(ctx,[raw])=>showInviteStatus(ctx,String(raw||'').toUpperCase(),0));

  async function refreshNotice(order){
    if(!order?.resellerId)return;
    const notices=require('./reseller-order-notice');
    const r=data.resellers?.[String(order.resellerId)]||{};
    const delivery=jobs().filter(j=>j.orderId===order.id&&j.state==='failed').map(j=>({itemId:j.itemId,delivered:false}));
    return notices.refreshNotice(bot.telegram,order,r,delivery,{kind:'youtube_admin_request',keyboardFor:()=>notices.requestKeyboard(order)});
  }
  async function report(job, order,progress) {
    if(job.source==='admin_external'){
      const label=job.state==='sent'?'✓ INVITATION SENT':job.state==='review'?'VERIFICATION REQUIRED':'INVITATION NOT CONFIRMED';
      try{await bot.telegram.sendMessage(job.adminChatId,label+'\n'+job.email+'\nNo order or payment changed.');}catch{}
      return;
    }
    const richDelivered=typeof bot.telegram.callApi==='function'?await (progress||publishProgress(job,job.state)):[];
    if(!richDelivered.includes(String(job.adminChatId))||job.source==='sandbox_live')try {
      await bot.telegram.sendMessage(job.adminChatId, [
        `${job.orderId} · ${job.email}`,
        job.state === 'sent' ? 'Google আমন্ত্রণ পাঠানো যাচাই হয়েছে। প্রাপকের গ্রহণ বাকি।' :
          `আমন্ত্রণের অবস্থা ${job.state} · ${job.reason}`
      ].join('\n'),job.source==='sandbox_live'&&job.state==='sent'?cancelKeyboard(job):undefined);
    } catch { console.warn('YOUTUBE_FAMILY_ADMIN_NOTICE_FAILED', job.id); }
    const current=order||pendingOrders().find(o=>o.id===job.orderId);
    if(current?.customerFamilyAuto){if(job.source==='replacement'&&job.state==='sent'&&!richDelivered.includes(String(current.customerId)))await bot.telegram.sendMessage(current.customerId,'Replacement invitation sent · '+job.orderId+'\n'+job.email).catch(()=>{});await onCustomerResult(current,job,richDelivered).catch(()=>console.warn('CUSTOMER_FAMILY_RESULT_SYNC_FAILED',current.id));return;}
    if(current)await refreshNotice(current);
    if(current&&waSource(current))try{await notifyWhatsapp(current,job);}catch{console.warn('WHATSAPP_YOUTUBE_RESULT_NOTICE_FAILED');}
    // A successfully delivered unified progress card is the owner's delivery confirmation.
    // Preserve fallback notification if Rich Message delivery fails, and preserve all other product flows.
    if (job.state === 'sent' && order && !richDelivered.includes(String(order.resellerId||order.customerId))) await notifyOwner(order).catch(() => console.warn('YOUTUBE_FAMILY_OWNER_NOTICE_FAILED', job.id));
  }

  function workerRoute(route, handler) {
    app.post('/api/youtube-family/' + route, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const presented = Buffer.from(req.get('authorization')?.match(/^Bearer (\S+)$/)?.[1] || '');
      if (token.length < 32 || token.length !== presented.length || !timingSafeEqual(token, presented)) return res.sendStatus(403);
      const manager = emailOf(req.body?.manager);
      if (!isEmail(manager) || !managers().some(account => account.email === manager)) return res.sendStatus(403);
      try { return await write(() => handler(req, res, manager)); }
      catch { if (!res.headersSent) return res.sendStatus(503); }
    });
  }

  // Gateway calls this only after its own admin-session and origin checks.
  // Never edit an existing manager or change sandbox/production identity.
  workerRoute('manager-register', async(req,res,email)=>{
    if(!managers().some(m=>m.email===email&&!m.testOnly))return res.sendStatus(403);
    const target=emailOf(req.body?.target),used=req.body?.usedSlots;
    if(!isEmail(target)||!(used===undefined||Number.isInteger(used)&&used>=0&&used<=limit))return res.sendStatus(400);
    const existing=managers().find(m=>m.email===target);
    if(existing)return res.json({registered:false,testOnly:!!existing.testOnly});
    const manager={email:target,initialUsed:used??0,autoCapacity:true};
    managers().push(manager);
    try{await save();}catch(error){managers().pop();throw error;}
    console.log('YOUTUBE_FAMILY_MANAGER_REGISTERED_DASHBOARD');
    return res.json({registered:true,testOnly:false});
  });
  workerRoute('manual-verified',async(req,res,manager)=>{
    const target=managers().find(m=>m.email===manager);
    if(!target||target.testOnly||!autoBlocked(target))return res.json({ok:true});
    if(loginRequestActive(target))return res.json({ok:false});
    const previous=target.loginRequest,history=target.loginHistory,inspection=target.groupInspection;
    const existing=pendingCheck(manager);
    if(existing?.stage==='claimed')return res.json({ok:false});
    const now=Date.now(),q={id:randomUUID(),until:now+300000,stage:'queued',explicit:true};
    archiveLoginCard(target);
    target.loginRequest={id:randomUUID(),state:'verified',explicit:true,createdAt:now,finishedAt:now,capacityState:'pending',capacityCheckId:q.id,capacityUntil:q.until};
    target.groupInspection={id:q.id,until:q.until,explicit:true};
    try{await save();}catch(e){if(previous)target.loginRequest=previous;else delete target.loginRequest;if(history)target.loginHistory=history;else delete target.loginHistory;if(inspection)target.groupInspection=inspection;else delete target.groupInspection;throw e;}
    groupErrors.delete(manager);groupChecks.set(manager,q);
    console.info('YOUTUBE_FAMILY_MANUAL_VERIFIED_CAPACITY_QUEUED',manager);
    return res.json({ok:true});
  });
  workerRoute('login-result',async(req,res,manager)=>{
    const target=managers().find(m=>m.email===manager),request=target?.loginRequest;
    if(!request||request.id!==req.body?.id||!loginRequestActive(target))return res.json({ok:false});
    const state=req.body?.state;
    if(!['verified','review'].includes(state))return res.sendStatus(400);
    const before={...request},previousInspection=target.groupInspection;
    request.state=state;request.finishedAt=Date.now();
    const newHold=state==='review'&&!target.testOnly&&!held(target);
    if(newHold)target.deliveryHold={reason:'GOOGLE_LOGIN_REVIEW',at:Date.now()};
    let newCheck=null;
    if(state==='verified'&&request.explicit===true){
      const existing=pendingCheck(manager);
      newCheck=existing?null:{id:randomUUID(),until:Date.now()+300000,stage:'queued',explicit:true};
      const check=existing||newCheck;
      request.capacityState='pending';request.capacityCheckId=check.id;request.capacityUntil=check.until;
      if(newCheck)target.groupInspection={id:check.id,until:check.until,explicit:true};
      else if(existing){existing.explicit=true;if(target.groupInspection)target.groupInspection={...target.groupInspection,explicit:true};}
    }
    try{await save();}catch(e){if(newHold)delete target.deliveryHold;for(const k of Object.keys(request))delete request[k];Object.assign(request,before);if(previousInspection)target.groupInspection=previousInspection;else delete target.groupInspection;throw e;}
    if(newHold)console.info('YOUTUBE_FAMILY_DELIVERY_HOLD',manager,'GOOGLE_LOGIN_REVIEW');
    if(newCheck){groupErrors.delete(manager);groupChecks.set(manager,newCheck);console.log('YOUTUBE_FAMILY_LOGIN_CAPACITY_QUEUED');}
    await publishLoginCard(target,request);
    return res.json({ok:true});
  });
  workerRoute('manager-options', async (_req,res,email)=>{
    const primary=managers().find(m=>m.email===email);
    if(primary?.testOnly)return res.sendStatus(403);
    return res.json({managers:managers().map(m=>({email:m.email,testOnly:!!m.testOnly})),testManager:testPolicy()?.enabled&&testPolicy()?.repeat?testPolicy().manager:null});
  });


  // Only never-claimed shared production jobs may change managers. A verified
  // live capacity report is required at the destination, not just a ready flag.
  async function recoverQueuedForReadyManager(account,capacity){
    if(!account||account.testOnly||account.personalOwnerId||autoBlocked(account)||!ready(account)||
      !Number.isInteger(capacity?.free)||capacity.free<1||capacity.free>limit||
      !Array.isArray(capacity.emails)||capacity.emails.length>12||capacity.emails.some(e=>!isEmail(emailOf(e))))return;
    const visible=new Set(capacity.emails.map(emailOf));
    const queuedReservations=jobs().filter(j=>j.manager===account.email&&capacityReserved(j,account)&&j.state==='queued').length;
    let free=Math.min(limit-occupied(account),capacity.free-queuedReservations);
    if(free<=0)return;
    const changed=[];
    for(const j of fifoJobs(jobs())){
      if(free<=0)break;
      if(j.manager===account.email||!['manual','auto'].includes(j.source)||j.state!=='queued'||j.claim||j.claimedAt||j.autoRetry||j.retryOf||
         Date.now()-(j.createdAt||Date.now())<90000||visible.has(j.email))continue;
      const old=managers().find(m=>m.email===j.manager);
      if(!old||old.testOnly||old.personalOwnerId||autoBlocked(old)||ready(old)&&occupied(old)<=limit)continue;
      const order=pendingOrders().find(o=>o.id===j.orderId),item=order?.items?.find(i=>i.id===j.itemId);
      if(!order||sandbox.isOrder(order)||order.sandbox||order.isTest||!['Pending Review','In Progress'].includes(order.status)||
        !item||item.status!=='Pending Review'||Number(item.replacementCount||0)||emailOf(item.email)!==j.email||
        !managerAllowed(order,account,autoPolicy(order))||(j.source==='auto'&&!autoPolicy(order))||
        replacementTargetReserved(j.email)||jobs().some(x=>x!==j&&((x.orderId===j.orderId&&x.itemId===j.itemId)||(x.email===j.email&&reserved(x)))))continue;
      changed.push([j,j.manager]);j.manager=account.email;free--;
    }
    if(!changed.length)return;
    try{await save();}catch(e){for(const [j,old] of changed)j.manager=old;throw e;}
    for(const [j,old] of changed){audit(j,'ready_manager_rerouted');console.info('YOUTUBE_FAMILY_QUEUE_TRANSFER',j.orderId,old,account.email);publishProgress(j,'queued');}
  }
  async function primaryHasWork(primary){
    if(autoBlocked(primary))return false;
    await queueAutomatic(primary.email);
    const work=jobs().filter(j=>j.manager===primary.email&&j.source!=='sandbox_live');
    return work.some(j=>['sending','cancelling','cancel_queued'].includes(j.state))||
      (occupied(primary)<=limit&&work.some(j=>j.state==='queued'));
  }
  workerRoute('routing',async (req,res,email)=>{
    const primary=managers().find(m=>m.email===email&&!m.testOnly);
    if(!primary)return res.sendStatus(403);
    // Cancel old admin-only commands; customer delivery and history remain intact.
    const cutoff=req.body?.loginDeploymentCutoff;
    if(Number.isSafeInteger(cutoff)&&cutoff>0&&cutoff<=Date.now()+5000){
      const changed=[];
      for(const m of managers()){
        const q=m.loginRequest;
        if(q?.state!=='queued'||q.explicit!==true)continue;
        const created=q.createdAt??(q.until-15*60000);
        if(!Number.isFinite(created)||created>=cutoff)continue;
        changed.push([m,{...q}]);q.state='cancelled';q.finishedAt=Date.now();q.reason='DEPLOYMENT_RESET';
      }
      if(changed.length){
        try{await save();}catch(e){for(const [m,previous] of changed)m.loginRequest=previous;throw e;}
        console.info('YOUTUBE_FAMILY_DEPLOYMENT_LOGIN_CANCELLED',changed.length);
        for(const [m] of changed)await publishLoginCard(m,m.loginRequest);
      }
      const obsolete=[];
      for(const m of managers()){
        const q=m.groupInspection;
        if(!q||!Number.isFinite(q.until)||q.until-300000>=cutoff)continue;
        // Preserve customer review/slot checks for actually waiting delivery.
        const customerWork=jobs().some(j=>j.manager===m.email&&j.source!=='admin_external'&&['queued','sending','review','cancel_queued','cancelling','cancel_review'].includes(j.state));
        if(q.reviewReconcile||q.slotReconcile&&customerWork)continue;
        const live=groupChecks.get(m.email);
        if(live&&live.id!==q.id)continue;
        const cards=loginCards(m).filter(c=>c.capacityState==='pending'&&c.capacityCheckId===q.id).map(c=>[c,c.capacityState]);
        obsolete.push({m,q,live,cards});
        delete m.groupInspection;groupChecks.delete(m.email);
        for(const [c] of cards)c.capacityState='unavailable';
      }
      const adminJobs=[];
      for(const j of jobs()){
        if(j.source!=='admin_external'||j.state!=='queued'||j.claim||j.claimedAt||!Number.isFinite(j.createdAt)||j.createdAt>=cutoff)continue;
        adminJobs.push([j,{...j}]);j.state='cancelled';j.reason='DEPLOYMENT_CANCELLED';j.resultAt=Date.now();
      }
      if(obsolete.length||adminJobs.length){
        try{await save();}catch(e){
          for(const {m,q,live,cards} of obsolete){m.groupInspection=q;if(live)groupChecks.set(m.email,live);for(const [c,state] of cards)c.capacityState=state;}
          for(const [j,before] of adminJobs){for(const key of Object.keys(j))if(!(key in before))delete j[key];Object.assign(j,before);}
          throw e;
        }
        console.info('YOUTUBE_FAMILY_DEPLOYMENT_ADMIN_QUEUE_CANCELLED',obsolete.length,adminJobs.length);
        for(const {m,cards} of obsolete)for(const [c] of cards)if(c.messageId)await publishLoginCard(m,c);
      }
    }
    for(const m of managers())for(const q of loginCards(m)){
      if(q.state!=='verified'||q.capacityState!=='pending'||!(q.capacityUntil<=Date.now()))continue;
      q.capacityState='unavailable';
      try{await save();}catch(e){q.capacityState='pending';throw e;}
      if(q.messageId)await publishLoginCard(m,q);
    }
    // Older workers can still route their primary. New gateways advertise
    // only saved, previously verified Chrome bindings, never mere registration.
    const advertised=Array.isArray(req.body?.boundManagers)?new Set(req.body.boundManagers.map(emailOf)):null;
    const production=[primary,...managers().filter(m=>!m.testOnly&&m.email!==email)].filter(m=>!advertised||advertised.has(m.email));
    if(advertised){
      // A manual Check Google remains read-only. Apply verified capacity only
      // when routing delivery work, and never use a stale result after mutation.
      for(const m of production){const snap=groupSnapshots.get(m.email);if(snap&&!snap.stale&&Date.now()-snap.at<300000)await reconcileProductionCapacity(m,snap,snap.complete);}
      const moved=[];
      for(const m of production){
        if(held(m))continue;
        while(knownFull(m)||occupied(m)>limit){
          const j=jobs().find(j=>j.manager===m.email&&['auto','admin_external'].includes(j.source)&&j.state==='queued'&&!j.claim&&!j.claimedAt);
          const order=j&&pendingOrders().find(o=>o.id===j.orderId);
          const target=production.find(n=>n!==m&&!autoBlocked(n)&&occupied(n)<limit&&(j?.source==='admin_external'?!n.personalOwnerId&&n.email!==j.email:order&&managerAllowed(order,n,autoPolicy(order))));
          if(!j||!target)break;
          moved.push([j,j.manager]);j.manager=target.email;
        }
      }
      if(moved.length){try{await save();}catch(error){for(const [j,old] of moved)j.manager=old;throw error;}for(const [j] of moved)audit(j,'capacity_rerouted');}
      for(const m of production)await queueAutomatic(m.email,{productionOnly:true,allowRetry:true});
    }else await queueAutomatic(primary.email);
    for(const m of managers().filter(m=>!m.testOnly&&!autoBlocked(m)))await advanceReplacements(m.email);
    if(advertised){
      const candidates=managers().filter(m=>!m.testOnly&&!m.personalOwnerId&&!autoBlocked(m)&&!advertised.has(m.email)&&!ready(m)&&!m.loginRequest&&occupied(m)<=limit);
      const changes=[];
      for(const m of candidates){const job=fifoJobs(jobs().filter(j=>j.manager===m.email&&['auto','manual'].includes(j.source)&&j.state==='queued'&&!j.claim&&!j.claimedAt&&Date.now()-(j.createdAt||Date.now())>=90000))[0];
        const order=job&&pendingOrders().find(o=>o.id===job.orderId),item=order?.items?.find(i=>i.id===job.itemId);
        if(!job||!order||sandbox.isOrder(order)||order.sandbox||order.isTest||!['Pending Review','In Progress'].includes(order.status)||!item||item.status!=='Pending Review'||emailOf(item.email)!==job.email||!managerAllowed(order,m,autoPolicy(order))||job.source==='auto'&&!autoPolicy(order)||!job.adminChatId)continue;
        m.loginRequest={id:randomUUID(),state:'queued',createdAt:Date.now(),explicit:false,until:Date.now()+15*60000,chatId:job.adminChatId};changes.push(m);
      }
      if(changes.length){try{await save();}catch(e){for(const m of changes)delete m.loginRequest;throw e;}for(const m of changes)console.info('YOUTUBE_FAMILY_QUEUE_LOGIN_REQUEST',m.email);}
    }
    const loginManagers=managers().filter(m=>loginRequestActive(m)&&(!autoBlocked(m)||m.loginRequest.explicit===true)).sort((a,b)=>Number(b.loginRequest.explicit===true)-Number(a.loginRequest.explicit===true)).map(m=>({email:m.email,id:m.loginRequest.id,explicit:m.loginRequest.explicit===true}));
    const restoreManagers=[...new Set(jobs().filter(j=>(replacementPending(j)&&j.state==='cancel_queued')||(j.source==='replacement'&&j.state==='queued')).map(j=>j.manager))].filter(email=>!autoBlocked(managers().find(m=>m.email===email)));
    const primaryPending=pendingCancellation(primary)||!autoBlocked(primary)&&jobs().some(j=>j.manager===email&&j.source!=='sandbox_live'&&(['sending','cancelling','cancel_queued'].includes(j.state)||j.state==='queued'&&occupied(primary)<=limit));
    const policy=testPolicy();
    const testManager=policy?.enabled&&policy.repeat&&managers().some(m=>m.testOnly&&m.email===policy.manager)?policy.manager:null;
    await queueReviewScan(production);
    await queueCapacityDemandScans(production);
    const inspectManagers=managers().filter(m=>pendingCheck(m.email)&&mayInspectHeld(m,pendingCheck(m.email))).map(m=>m.email);
    for(const m of inspectManagers){const q=pendingCheck(m);if(!q.routed){q.routed=true;console.log('YOUTUBE_FAMILY_INSPECT_ROUTED '+(m===email?'PRIMARY':'OTHER')+' '+q.id);}}
    const workManagers=managers().filter(m=>m.email!==email&&(pendingCancellation(m)||!autoBlocked(m)&&jobs().some(j=>j.manager===m.email&&
      (j.state==='cancel_queued'||(!m.testOnly&&j.state==='queued'&&occupied(m)<=limit))))).map(m=>m.email);
    const testTarget=managers().find(m=>m.testOnly&&m.email===testManager);
    // An armed repeat policy is not itself work. Only wake the test browser
    // for a real eligible sandbox order, queued test job, or verification.
    const testPending=Boolean(testTarget&&(!advertised||advertised.has(testTarget.email))&&(
      jobs().some(j=>j.manager===testTarget.email&&j.source==='sandbox_live'&&(
        ['cancel_queued','cancelling','sending'].includes(j.state)||
        j.state==='queued'&&occupied(testTarget)<=limit||
        j.state==='review'&&j.reason==='RESULT_UNKNOWN'&&!j.reviewAbsentAt&&!j.reviewCapacityReleasedAt&&Date.now()-(j.resultAt||0)>=60000&&Date.now()-(j.resultAt||0)<600000))||
      testArmed(policy)&&pendingOrders().some(o=>sandbox.isOrder(o)&&!testOrderBlock(o,policy))
    ));
    return res.json({primaryPending,testManager,...(loginManagers.length?{loginManagers}:{}),...(restoreManagers.length?{restoreManagers}:{}),...(advertised&&testPending?{testPending:true}:{}),...(inspectManagers.length?{inspectManagers}:{}),...(workManagers.length?{workManagers}:{}),...(advertised?{productionManagers:production.map(m=>m.email),fullManagers:production.filter(m=>occupied(m)>=limit).map(m=>m.email),standbyManagers:production.filter(m=>!autoBlocked(m)&&occupied(m)<limit).map(m=>m.email),...(managers().some(knownFull)?{verifiedFullManagers:managers().filter(m=>knownFull(m)&&!pendingCancellation(m)).map(m=>m.email)}:{}),...(managers().some(held)?{heldManagers:managers().filter(held).map(m=>m.email)}:{})}:{})});
  });

  workerRoute('routing-feedback',async(req,res,email)=>{
    if(!managers().some(m=>m.email===email&&!m.testOnly))return res.sendStatus(403);
    const target=emailOf(req.body?.target),reason=req.body?.reason;
    const q=pendingCheck(target);
    if(!managers().some(m=>m.email===target))return res.json({ok:false});
    if(!['BINDING_REQUIRED','BINDING_INVALID','LOGIN_PENDING','VERIFICATION_REQUIRED','SWITCHING_CHROME','STARTING_WORKER','WORKER_READY'].includes(reason))return res.sendStatus(400);
    const previous=routeFeedback.get(target);routeFeedback.set(target,{reason,at:Date.now()});
    if(previous?.reason!==reason)console.info('YOUTUBE_FAMILY_ROUTE_STATUS',target,reason);
    if(q?.stage==='queued')q.routeReason=reason;
    if(reason==='VERIFICATION_REQUIRED')await holdDelivery(managers().find(m=>m.email===target),'GOOGLE_VERIFICATION_REQUIRED');
    return res.json({ok:true});
  });

  workerRoute('claim', async (req, res, manager) => {
    lastSeen.set(manager, Date.now());
    if(Date.now()-(routeLogAt.get(manager)||0)>=300000){routeLogAt.set(manager,Date.now());console.info('YOUTUBE_FAMILY_MANAGER_HEARTBEAT',manager,'free='+String(req.body?.capacity?.free??'unknown'));}
    const active = jobs().find(job => job.manager === manager && ['sending', 'cancelling'].includes(job.state));
    if (active) {
      if (Date.now() - active.claimedAt < 5 * 60_000) return res.json({ job: null });
      if (active.state === 'cancelling') {
        await recordCancel(active, 'review', 'CANCEL_RESULT_UNKNOWN');
        return res.json({ job: null });
      }
      active.state = 'review';
      active.reason = 'RESULT_UNKNOWN';
      active.resultAt=Date.now();
      try { await save(); }
      catch (error) { active.state = 'sending'; delete active.reason; delete active.resultAt; throw error; }
      audit(active, 'claim_expired');
      publishProgress(active,'review');
      void report(active);
    }
    // Hosted auto-routing workers yield new test claims to actionable real work,
    // even if the gateway's next routing poll has not happened yet.
    const primary=managers().find(m=>!m.testOnly&&m.email===emailOf(req.body?.routingPrimary));
    if(primary&&!pendingCheck(manager)&&managers().some(m=>m.email===manager&&m.testOnly)&&await primaryHasWork(primary))
      return res.json({job:null});
    const account=managers().find(m=>m.email===manager);
    const cancel = !held(account)&&req.body?.supportsCancel === true && jobs().find(job => job.manager === manager && job.state === 'cancel_queued');
    if (cancel) {
      const before = { ...cancel };
      Object.assign(cancel, { state: 'cancelling', claimedAt: Date.now(), claim: randomUUID() });
      try { await save(); }
      catch (error) { Object.assign(cancel, before); throw error; }
      audit(cancel, 'cancel_claimed');
      return res.json({ job: { id: cancel.id, claim: cancel.claim, email: cancel.email, action: 'cancel' } });
    }
    // Explicit read-only scans take priority over new invitations, but never
    // interrupt an active mutation or a queued cancellation.
    if(req.body?.supportsInspect===true)await queueReviewScan(managers().filter(m=>m.email===manager));
    const scan=pendingCheck(manager);
    if(scan&&req.body?.supportsInspect===true&&mayInspectHeld(account,scan)){
      if(scan.stage==='queued')scan.stage='claimed';
      console.log('YOUTUBE_FAMILY_INSPECT_CLAIM '+(manager===primary?.email?'PRIMARY':'MANAGER'));
      return res.json({job:{id:scan.id,claim:scan.id,action:'inspect'}});
    }
    if(autoBlocked(account))return res.json({job:null});
    const cap=req.body?.capacity;
    if(account&&!account.testOnly&&cap?.free===0&&Array.isArray(cap.emails)&&cap.emails.length===limit&&new Set(cap.emails.map(emailOf)).size===limit&&cap.emails.every(e=>isEmail(emailOf(e))&&emailOf(e)!==manager)){
      await rememberCapacity(account,{complete:true,free:0});
      return res.json({job:null});
    }
    await reconcileTestCapacity(account,req.body?.capacity);
    await reconcileProductionCapacity(account,req.body?.capacity);
    // A discrepancy alone is not proof of absence. Request the existing
    // authenticated full inspection only when an authorized order is waiting.
    if(req.body?.supportsInspect===true&&needsSlotReconciliation(account,req.body?.capacity)&&
       Date.now()-(lastSlotInspection.get(manager)||0)>=60000){
      const q={id:randomUUID(),until:Date.now()+300000,stage:'claimed',slotReconcile:true};
      const before=account.groupInspection;
      account.groupInspection={id:q.id,until:q.until,slotReconcile:true};
      try{await save();}catch(error){if(before)account.groupInspection=before;else delete account.groupInspection;throw error;}
      groupChecks.set(manager,q);lastSlotInspection.set(manager,Date.now());
      console.info('YOUTUBE_FAMILY_PRODUCTION_SLOT_INSPECTION');
      return res.json({job:{id:q.id,claim:q.id,action:'inspect'}});
    }
    // New dashboard managers are provisionally counted until Google reports
    // an explicit capacity. If the invite link is hidden (e.g. a full group),
    // request a read-only inspection rather than guessing or sending.
    if(account?.autoCapacity&&!account.testOnly){
      const cap=req.body?.capacity;
      const valid=Number.isInteger(cap?.free)&&cap.free>=0&&cap.free<=limit&&Array.isArray(cap.emails)&&cap.emails.length<=12&&cap.emails.every(e=>isEmail(emailOf(e)));
      if(!valid){
        const snap=groupSnapshots.get(manager);
        if(snap?.complete&&!snap.stale&&Date.now()-snap.at<300000)await reconcileProductionCapacity(account,snap,true);
        else if(req.body?.supportsInspect===true&&(jobs().some(j=>j.manager===manager&&j.state==='queued'&&j.source!=='sandbox_live')||(!account.lastVerifiedGroupSnapshot&&!lastAutoInspection.has(manager)&&!jobs().some(j=>j.manager===manager&&j.state==='sent')))&&Date.now()-(lastAutoInspection.get(manager)||0)>=300000){
          const q={id:randomUUID(),until:Date.now()+300000,stage:'claimed'},before=account.groupInspection;
          account.groupInspection={id:q.id,until:q.until};
          try{await save();}catch(error){account.groupInspection=before;throw error;}
          groupChecks.set(manager,q);lastAutoInspection.set(manager,Date.now());
          console.log('YOUTUBE_FAMILY_PRODUCTION_CAPACITY_CHECK');
          return res.json({job:{id:q.id,claim:q.id,action:'inspect'}});
        }
        return res.json({job:null});
      }
    }
    // A blocked repeat sandbox order gets a read-only reconciliation, not
    // an automatic second Send of the uncertain invitation.
    const unknownTests=jobs().filter(j=>j.manager===manager&&j.source==='sandbox_live'&&j.state==='review'&&j.reason==='RESULT_UNKNOWN'&&!j.reviewCapacityReleasedAt);
    const recentUnverified=unknownTests.some(j=>!j.reviewAbsentAt&&Date.now()-(j.resultAt||0)>=60000&&Date.now()-(j.resultAt||0)<600000);
    const capacityBlocked=account?.testOnly&&req.body?.capacity?.free>0&&occupied(account)>=limit&&pendingOrders().some(o=>sandbox.isOrder(o)&&autoPolicy(o)?.repeat&&autoPolicy(o)?.manager===manager&&o.items.some(i=>i.status==='Pending Review'&&!jobs().some(j=>j.orderId===o.id&&j.itemId===i.id)));
    if(account?.testOnly&&req.body?.supportsInspect===true&&unknownTests.length&&(recentUnverified||capacityBlocked)&&Date.now()-(lastAutoInspection.get(manager)||0)>=30000){
      const q={id:randomUUID(),until:Date.now()+300000,stage:'claimed'};
      const before=account.groupInspection;
      account.groupInspection={id:q.id,until:q.until};
      try{await save();}catch(error){if(before)account.groupInspection=before;else delete account.groupInspection;throw error;}
      groupChecks.set(manager,q);lastAutoInspection.set(manager,Date.now());
      console.log('YOUTUBE_FAMILY_TEST_CAPACITY_RECHECK');
      return res.json({job:{id:q.id,claim:q.id,action:'inspect'}});
    }
    await recoverQueuedForReadyManager(account,req.body?.capacity);
    await advanceReplacements(manager);
    await queueAutomatic(manager,{allowRetry:true});
    logAutoQueueDiagnostics(account,req.body?.capacity);
    const job = fifoJobs(jobs().filter(job => job.manager === manager && job.state === 'queued'&&!pendingOrders().some(o=>o.id===job.orderId&&o.adminHold)))[0];
    const blocked=account&&((Number.isInteger(req.body?.capacity?.free)&&req.body.capacity.free===0)||occupied(account)>limit);
    if (!job||blocked){
      const check=pendingCheck(manager);
      if(check&&req.body?.supportsInspect===true){
        if(check.stage==='queued')check.stage='claimed';
        return res.json({job:{id:check.id,claim:check.id,action:'inspect'}});
      }
      return res.json({job:null});
    }
    // A verified full Google group may have queued reservations left over.
    // Keep them waiting rather than sending into a full group.

    if(job.source==='admin_external'){
      if(account.testOnly||account.personalOwnerId||job.email===manager||!isEmail(job.email)||jobs().some(j=>j!==job&&j.email===job.email&&reserved(j))||replacementTargetReserved(job.email)||pendingOrders().some(o=>!sandbox.isOrder(o)&&o.items?.some(i=>!terminal(i)&&emailOf(i.email)===job.email))){
        const before={...job};job.state='failed';job.reason='EXTERNAL_INVITE_CONFLICT';
        try{await save();}catch(e){Object.assign(job,before);delete job.reason;throw e;}
        void report(job);return res.json({job:null});
      }
      const before={...job};Object.assign(job,{state:'sending',claimedAt:Date.now(),claim:randomUUID()});
      try{await save();}catch(e){for(const k of Object.keys(job))delete job[k];Object.assign(job,before);throw e;}
      audit(job,'external_invite_claimed');
      return res.json({job:{id:job.id,claim:job.claim,email:job.email}});
    }
    const order = pendingOrders().find(candidate => candidate.id === job.orderId);
    const item = order?.items.find(candidate => candidate.id === job.itemId);
    if(order?.adminHold)return res.json({job:null});
    if (!item || terminal(item) || emailOf(item.email) !== job.email || (!sandbox.isOrder(order)&&!(job.source==='replacement'?(!account.testOnly&&!account.personalOwnerId&&jobs().some(old=>old.id===job.replacementOf&&old.state==='cancelled'&&old.manager===manager&&old.replacement?.newJobId===job.id)&&(!order.customerFamilyAuto||customerPaid.paid(data,order))):managerAllowed(order,account,autoPolicy(order)))) ||
        (['auto', 'sandbox_live'].includes(job.source) && (!autoPolicy(order) || item.status !== 'Pending Review' || Number(item.replacementCount || 0) ||
          (job.source === 'sandbox_live' && (!sandbox.isOrder(order) || autoPolicy(order)?.run !== job.testRun))))) {
      Object.assign(job, { state: 'failed', reason: 'ORDER_CHANGED' });
      try { await save(); }
      catch (error) { job.state = 'queued'; delete job.reason; throw error; }
      audit(job, 'order_changed', order, item);
      publishProgress(job,'failed');
      void report(job);
      return res.json({ job: null });
    }
    Object.assign(job, { state: 'sending', claimedAt: Date.now(), claim: randomUUID() });
    try { await save(); }
    catch (error) { job.state = 'queued'; delete job.claim; delete job.claimedAt; throw error; }
    audit(job, 'claimed', order, item);
    publishProgress(job,'sending');
    if(job.source==='sandbox_live')void reportQueuedTest(job);
    return res.json({ job: { id: job.id, claim: job.claim, email: job.email } });
  });

  workerRoute('status', async (_req, res, email) => {
    const manager = managers().find(account => account.email === email);
    await queueAutomatic(email);
    return res.json({ used: occupied(manager), limit, ready: ready(manager),
      pending: Boolean(pendingCheck(email)&&mayInspectHeld(manager,pendingCheck(email))) || pendingCancellation(manager) || !autoBlocked(manager)&&jobs().some(job => job.manager === email && (['queued', 'cancel_queued'].includes(job.state) ||
        (['sending', 'cancelling'].includes(job.state) && Date.now() - job.claimedAt >= 5 * 60_000))) });
  });

  async function recordResult(job, outcome, reason) {
    if(job.source==='admin_external'){
      const before={...job};job.state=outcome;job.resultAt=Date.now();
      if(outcome==='sent')delete job.reason;else job.reason=/^[A-Z_]{3,48}$/.test(reason||'')?reason:'CHECK_GOOGLE_FAMILY';
      try{await save();}catch(e){for(const k of Object.keys(job))delete job[k];Object.assign(job,before);throw e;}
      if(groupSnapshots.has(job.manager))groupSnapshots.get(job.manager).stale=true;
      audit(job,'external_invite_result');void report(job);return;
    }
    const order = pendingOrders().find(candidate => candidate.id === job.orderId);
    const item = order?.items.find(candidate => candidate.id === job.itemId);
    const before = { job: { ...job }, item: item && structuredClone(item), status: order?.status, updatedAt: order?.updatedAt, deliveryMode:order?.deliveryMode,completedAt:order?.completedAt,waFailureAt:order?.waFailureAt,waRefundedAt:order?.waRefundedAt }; const policy=testPolicy(),oldSince=policy?.since;
    const confirmed = outcome === 'sent' && item && !terminal(item) && emailOf(item.email) === job.email;
    job.state = outcome === 'sent' && !confirmed ? 'review' : outcome;
    if (job.state === 'sent') delete job.reason;
    else job.reason = outcome === 'sent' ? 'ORDER_CHANGED_AFTER_INVITE' :
      (/^[A-Z_]{3,48}$/.test(reason) ? reason : 'CHECK_GOOGLE_FAMILY');
    job.resultAt=Date.now();
    
    if (confirmed) {
      if(['auto','sandbox_live'].includes(job.source))order.deliveryMode='Auto';
      updateYoutubeItemStatus(item, 'Completed', 'youtube-family-runner');
      updateParent(order);
      if(order.customerFamilyAuto&&job.source!=='replacement')customerPaid.finishFamily(order,item);
    }
    const replaced=job.source==='replacement'?jobs().find(j=>j.id===job.replacementOf&&j.replacement?.newJobId===job.id):null;
    const previousReplacement=replaced?.replacement.state;
    if(replaced)replaced.replacement.state=job.state==='sent'?'completed':'review';
    const holdAccount=managers().find(m=>m.email===job.manager&&!m.testOnly);
    const addHold=holdAccount&&!held(holdAccount)&&job.state!=='sent'&&restrictionReasons.has(job.reason);
    if(addHold)holdAccount.deliveryHold={reason:job.reason,at:Date.now()};
    let settlement;
    try { if(job.source!=='replacement')settlement=settleConfirmedFailure(data,order,item,job,updateParent);await save(); }
    catch (error) {
      if(addHold)delete holdAccount.deliveryHold;
      if(replaced)replaced.replacement.state=previousReplacement;
      if(settlement?.refund)data.ledger=data.ledger.filter(x=>x!==settlement.refund);
      if(order){if(before.waFailureAt===undefined)delete order.waFailureAt;else order.waFailureAt=before.waFailureAt;if(before.waRefundedAt===undefined)delete order.waRefundedAt;else order.waRefundedAt=before.waRefundedAt;}
      delete job.reason;delete job.resultAt;
      Object.assign(job, before.job);if(policy)policy.since=oldSince;
      if (item) {for(const k of Object.keys(item))if(!(k in before.item))delete item[k];Object.assign(item, before.item);}
      if (order) {Object.assign(order, { status: before.status, updatedAt: before.updatedAt, deliveryMode:before.deliveryMode });if(before.completedAt===undefined)delete order.completedAt;else order.completedAt=before.completedAt;}
      throw error;
    }
    if(groupSnapshots.has(job.manager))groupSnapshots.get(job.manager).stale=true;
    if(addHold)console.info('YOUTUBE_FAMILY_DELIVERY_HOLD',job.manager,job.reason);
    audit(job, 'result_saved', order, item);
    const progress=publishProgress(job,job.state);
    if(job.source==='sandbox_live')void reportQueuedTest(job);
    void report(job, confirmed ? order : null,progress);
  }

  adminCommand('invitereview', async (ctx, [raw, result, orderId, extra]) => {
    const email = emailOf(raw);
    if (!isEmail(email) || !['sent', 'unsent'].includes(result) || extra) {
      return ctx.reply('Google Family-তে মিলিয়ে /invitereview customer@example.com sent|unsent [ORDER_ID] পাঠাও।');
    }
    return write(async () => {
      const matching=jobs().filter(candidate => candidate.email === email && candidate.state === 'review'&&(!orderId||String(candidate.orderId).toUpperCase()===String(orderId).toUpperCase()));
      if(matching.length>1)return ctx.reply('Multiple review jobs. Specify the exact ORDER_ID; no change made.');
      const job=matching[0];
      if (!job) return ctx.reply('এই ইমেইলের জন্য যাচাই বাকি এমন কাজ পাওয়া যায়নি।');
      await recordResult(job, result === 'sent' ? 'sent' : 'failed', 'CONFIRMED_UNSENT');
      if (job.state === 'review') return ctx.reply('আমন্ত্রণের খবর মিলেছে, তবে অর্ডারের ইমেইল বদলে গেছে। অর্ডারটি আলাদা করে যাচাই করো।');
      return ctx.reply(job.state === 'sent' ? 'পাঠানো আমন্ত্রণ সেভ হয়েছে।' : 'এই আমন্ত্রণের বরাদ্দ স্লট ছেড়ে দেওয়া হয়েছে।');
    });
  });

  workerRoute('progress', async (req,res,manager)=>{
    const {id,claim,stage,current,total}=req.body||{};
    const check=pendingCheck(manager);
    if(check&&id===check.id&&claim===check.id){
      if(!['opening','overview','member','finalizing'].includes(stage))return res.sendStatus(400);
      if(stage==='member'&&(!Number.isInteger(current)||!Number.isInteger(total)||current<1||current>total||total>5))return res.sendStatus(400);
      Object.assign(check,{stage,current:stage==='member'?current:undefined,total:stage==='member'?total:undefined});
      return res.json({ok:true});
    }
    const job=jobs().find(j=>j.id===id&&j.manager===manager&&j.claim===claim&&claim);
    if(!job||job.state!=='sending')return res.sendStatus(409);
    if(stage!=='prepared')return res.sendStatus(400);
    if(!job.preparedAt){
      job.preparedAt=Date.now();
      try{await save();}catch(error){delete job.preparedAt;throw error;}
      publishProgress(job,'prepared');
      if(job.source==='sandbox_live')void reportQueuedTest(job);
    }
    return res.json({ok:true});
  });

  workerRoute('result', async (req, res, manager) => {
    const { id, claim, outcome, reason } = req.body || {};
    const check=pendingCheck(manager);
    if(check&&id===check.id&&claim===check.id){
      const snap=req.body?.snapshot;
      if(outcome==='inspected'&&snap&&Array.isArray(snap.members)&&snap.members.length<=5&&
        (snap.free===null||(Number.isInteger(snap.free)&&snap.free>=0&&snap.free<=5))&&
        snap.members.every(m=>isEmail(emailOf(m.email))&&emailOf(m.email)!==manager&&['joined','invited','unknown'].includes(m.state))&&
        new Set(snap.members.map(m=>emailOf(m.email))).size===snap.members.length){
        groupSnapshots.set(manager,{at:Date.now(),free:snap.free,members:snap.members.map(m=>({email:emailOf(m.email),state:m.state})),complete:snap.free!==null&&snap.members.length===5-snap.free&&snap.members.every(m=>m.state!=='unknown')});
        groupErrors.delete(manager);
        const verified=groupSnapshots.get(manager);
        const account=managers().find(m=>m.email===manager);
        await persistVerifiedGroupSnapshot(account,verified);
        await rememberCapacity(account,verified,{explicit:check.explicit===true});
        await reconcileVerifiedTestScan(account,verified);
        if(check.reviewReconcile)await reconcileProductionReview(account,verified);
        if(check.slotReconcile&&verified.complete)await reconcileVerifiedProductionSlots(account,verified);
        else if(account?.autoCapacity&&verified.complete)await reconcileProductionCapacity(account,verified,true);

      }else groupErrors.set(manager,true);
      console.log('YOUTUBE_FAMILY_INSPECT_SAVED '+(groupErrors.has(manager)?'UNAVAILABLE':'OK')+' '+String(reason||'').replace(/[^A-Z_]/g,'').slice(0,80));
      const account=managers().find(m=>m.email===manager);
      if(account?.groupInspection?.id===id){
        const saved=account.groupInspection;delete account.groupInspection;
        try{await save();}catch(error){account.groupInspection=saved;throw error;}
      }
      const cards=loginCards(account).filter(q=>q.state==='verified'&&q.capacityState==='pending'&&q.capacityCheckId===id);
      if(cards.length){
        const previous=cards.map(q=>({...q}));
        const oldHold=account?.deliveryHold;
        const verified=groupSnapshots.get(manager);
        const clearVerification=oldHold&&verificationHolds.has(oldHold.reason)&&verified?.complete&&!groupErrors.has(manager)&&cards.some(login=>login.explicit===true&&login.finishedAt>=oldHold.at&&verified.at>=login.finishedAt);
        if(clearVerification)delete account.deliveryHold;
        for(const login of cards){
          login.capacityState=groupErrors.has(manager)||!verified?.complete?'unavailable':'complete';
          if(!groupErrors.has(manager))login.capacitySummary=loginCapacitySummary(groupSnapshots.get(manager));
        }
        try{await save();}catch(error){if(clearVerification)account.deliveryHold=oldHold;cards.forEach((q,i)=>{for(const k of Object.keys(q))delete q[k];Object.assign(q,previous[i]);});throw error;}
        if(clearVerification)console.info('YOUTUBE_FAMILY_VERIFICATION_AUTO_RESUMED',manager);
        for(const login of cards)if(login.messageId)await publishLoginCard(account,login);
        console.log('YOUTUBE_FAMILY_LOGIN_CAPACITY_'+(groupErrors.has(manager)?'UNAVAILABLE':'UPDATED'),cards.length);
      }
      groupChecks.delete(manager);
      if((check.slotReconcile||check.reviewReconcile)&&!groupErrors.has(manager)&&groupSnapshots.get(manager)?.complete)await queueAutomatic(manager,{productionOnly:true,allowRetry:true});
      return res.json({state:groupErrors.has(manager)?'unavailable':'inspected'});
    }
    const job = jobs().find(candidate => candidate.id === id && candidate.manager === manager && candidate.claim === claim && claim);
    if (!job) return res.sendStatus(409);
    if (job.state === 'cancelling') {
      if (!['cancelled', 'failed', 'review'].includes(outcome)) return res.sendStatus(400);
      await recordCancel(job, outcome, reason);
      return res.json({ state: job.state });
    }
    if (job.state !== 'sending') return res.json({ state: job.state });
    if (!['sent', 'failed', 'review'].includes(outcome)) return res.sendStatus(400);
    await recordResult(job, outcome, reason);
    return res.json({ state: job.state });
  });

  async function enqueueCustomerOrders(){
    if(token.length<32)return [];
    return write(async()=>{
      const changed=[];
      for(const o of data.orders||[]){if(o.customerFamilyAuto||!customerPaid.familyEligible(data,o))continue;const item=o.items[0],before={...o},old={...item};if(customerPaid.prepareFamily(data,o))changed.push({o,item,before,old});}
      if(!changed.length)return [];
      try{await save();}catch(e){for(const {o,item,before,old} of changed){for(const k of Object.keys(item))delete item[k];Object.assign(item,old);for(const k of Object.keys(o))delete o[k];Object.assign(o,before);}throw e;}
      for(const {o} of changed){console.log('CUSTOMER_FAMILY_AUTO_READY',o.id);void startOrderProgress(o);}
      return changed.map(x=>x.o);
    });
  }
  return { initialize, classifyOrder, refreshNotice, startOrderProgress, enqueueCustomerOrders, requestReplacement, prepareAdminCancellation, prepareManualCancellation, resolveAdminCancellation, executeOrderCancellation, hasTrackedInvite:(orderId,itemId)=>jobs().some(j=>j.orderId===orderId&&j.itemId===itemId&&j.source!=='sandbox_live') };
}

module.exports = { mount };
