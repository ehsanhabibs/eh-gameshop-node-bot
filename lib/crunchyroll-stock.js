const { createHmac, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const { todayKey, isAvailableProfile } = require('./domain');
const { reconcileProfiles } = require('./crunchyroll-profile-sync');
const scanUi=require('./cr-scan-report-ui');
const {mappingCandidates,planManualMapping}=require('./cr-manual-mapping');
const {stripListPrefix,extractProfileInput,namePinRows}=require('./cr-profile-input');
const {extractAccount}=require('./smart-input');
const { validDate } = require('./expiry-maintenance');
const {expiredRemovalError,markHistoryReleased}=require('./stock-view');

const normalized = value => String(value || '').trim().toLowerCase();
const active = stock => (stock.profiles || []).filter(p => p.active !== false && p.status !== 'Deleted');
const isCrunchyrollStock = stock => stock && /crunchyroll/i.test(stock.product) &&
  stock.status !== 'Archived' && stock.lifecycleStatus !== 'Archived';
const isJobTimeline = (data, chatId, messageId) => Object.values(data.crunchyrollProfileJobs || {}).some(job =>
  String(job?.chatId) === String(chatId) && Number(job.messageId) === Number(messageId));
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const profileLimit = 5;
const profileNameValid = name => name && name.length <= 60 && !/[\p{Cc}]/u.test(name);
const renameMode = mode => mode === 'rename' || mode === 'rename-live';
const liveMode = mode => ['add-live', 'remove-live', 'replace-live', 'rename-live'].includes(mode);
const removeMode = mode => mode === 'remove' || mode === 'remove-live';
const addMode = mode => mode === 'add' || mode === 'add-live';
const deleteMode = mode => !mode || removeMode(mode) || mode === 'replace' || mode === 'replace-live';
const fencedWorker = version => [8, 9, 10, 11, 12, 13, 14, 15].includes(version);
const modernWorker = version => [10,11,12,13,14,15].includes(version);
const hasSetupPins = job => Array.isArray(job.profilePins) && job.profilePins.some(pin=>/^\d{4}$/.test(pin));
const mutationPossible = job => Boolean(job.mode==='pin'&&(job.setupParentId||job.supersedes?.length))||job.timeline?.some(item => /^(renaming|renamed|deleting|removed|adding|created|pinning|pinned):/.test(item.code));
const changesProfileCount = mode => mode === 'add' || mode === 'remove' || mode === 'adopt';
const nameLines = input => input.trim().split(/[\r\n;|]+/).map(name => name.trim()).filter(Boolean);
function parseAddNames(input){
 // A trailing space + exactly four ASCII digits is an optional PIN.
 // Preserve the older pipe-delimited format for existing command users.
 const rows=extractProfileInput(input).split(/[\r\n;]+/).map(s=>s.trim()).filter(Boolean);
 const names=[],profilePins=[];
 for(const raw of rows){
  const row=stripListPrefix(raw);
  const legacy=row.match(/^([^|]+)\|\s*([0-9]{4}|NONE)\s*$/i);
  if(legacy){names.push(legacy[1].trim());profilePins.push(legacy[2].toUpperCase()==='NONE'?'':legacy[2]);continue;}
  if(/\|\s*(?:\d+|NONE)\s*$/i.test(row))throw Error('Use one Profile Name followed by a space and a 4-digit PIN per line.');
  for(const part of row.split('|').map(stripListPrefix).filter(Boolean)){
   const match=part.match(/^(.+?)\s+([0-9]{4})$/);
   names.push(match?match[1].trim():part);profilePins.push(match?match[2]:'');
  }
 }
 return profilePins.some(Boolean)?{names,profilePins}:{names};
}
const distinct = names => new Set(names.map(normalized)).size === names.length;
const nameListValid = names => names.length > 0 && names.length <= profileLimit && names.every(profileNameValid) && distinct(names);
const slotList = /^[1-5](?:[\s,]+[1-5])*$/;
const escapeHtml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const linked = p => p.customerId || p.customerLinked || p.resellerId || p.assignedOrderItemId || p.status === 'Running';
const past = (expiry, today) => validDate(expiry) && expiry < today;
const setupEligible=(stock,p,orders,reservation=null)=>Boolean(p&&validDate(stock.originalExpiry)&&!past(stock.originalExpiry,todayKey())&&
  stock.status!=='Expired'&&stock.lifecycleStatus!=='Expired'&&
  isAvailableProfile({...p,reservedForItemId:p.reservedForItemId===reservation?null:p.reservedForItemId,crSyncMissing:false,crSyncUnconfirmed:false})&&
  !blocked(stock,p,orders,'pin',reservation).length);
const matchingOrders = (orders, stockId, profileId) => orders.flatMap(order => (order.items || [])
  .filter(item => item.stockId === stockId && item.stockProfileId === profileId));

function blocked(stock, profile, orders, mode, reservation = null) {
  const blockers = [];
  if (profile.reservedForItemId && profile.reservedForItemId !== reservation) blockers.push(
    String(profile.reservedForItemId).startsWith('crrep-') ? 'reserved by a profile replacement job' : 'reserved for an order'
  );
  if (mode !== 'rename') {
    const today = todayKey();
    if (linked(profile) && !past(profile.customerExpiry, today)) blockers.push('linked customer is active or expiry is unknown');
    if (matchingOrders(orders, stock.id, profile.id).some(item => !item.profileReleasedAt && (['Pending','Accepted','Processing','Awaiting Stock','Manual Delivery'].includes(item.status) ||
      !/^(rejected|cancelled|canceled|expired|refunded|replaced)$/i.test(item.status || '') &&
      !past(item.customerExpiry || profile.customerExpiry, today)))) blockers.push('order expiry is active or unknown');
  }
  return blockers;
}

// Link the sole unmatched legacy slot only from a fresh complete one-to-one scan.
function pendingIdentityLink(stock,orders=[],now=Date.now(),reservation=null){
  if(!isCrunchyrollStock(stock))return null;
  const report=stock.crProfileSync,at=Date.parse(report?.at||'');
  const profiles=active(stock);
  if(!Number.isFinite(at)||at>now||now-at>15*60*1000||report.liveCount!==profiles.length||
    report.stockCount!==profiles.length||profiles.length!==5||report.missing?.length!==0||report.unresolved?.length!==1||
    report.unmapped?.length!==1||report.identities?.length!==profiles.length-1)return null;
  const matches=profiles.filter(p=>!p.crProfileRoute&&p.crSyncUnconfirmed&&p.profile===report.unresolved[0]);
  if(matches.length!==1)return null;
  const p=matches[0],live=report.unmapped[0];
  if(linked(p)||p.customerExpiry||(p.reservedForItemId&&p.reservedForItemId!==reservation)||blocked(stock,p,orders,'pin',reservation).length||!/^\/profiles\/manage\/[\w-]{1,128}$/.test(live.route)||
    !profileNameValid(live.name)||typeof live.primary!=='boolean'||
    profiles.some(x=>x.id!==p.id&&(x.crProfileRoute===live.route||normalized(x.profile)===normalized(live.name))))return null;
  const others=profiles.filter(x=>x.id!==p.id);
  if(!others.every(x=>!x.crSyncMissing&&!x.crSyncUnconfirmed&&normalized(x.crIdentityEmail)===normalized(stock.email)&&
    typeof x.primary==='boolean'&&report.identities.some(i=>i.id===x.id&&i.route===x.crProfileRoute&&i.name===x.profile&&i.state!=='MISSING')))return null;
  const snapshot=[...others.map(x=>({route:x.crProfileRoute,name:x.profile,primary:x.primary})),live];
  if(new Set(snapshot.map(x=>x.route)).size!==snapshot.length||snapshot.filter(x=>x.primary).length!==1)return null;
  return {p,live,at,snapshot};
}
function reconcileWithAutoLink(stock,live,email,orders=[],reservation=null,now=new Date().toISOString()){
  const initial=reconcileProfiles(stock,live,email,now);
  const report=initial.report,profiles=active({...stock,profiles:initial.profiles});
  const pending=profiles.filter(p=>p.crSyncMissing||p.crSyncUnconfirmed);
  const free=report.unmapped;
  const stop=reason=>{if(pending.length)console.log('CR_AUTO_MAPPING_BLOCKED',stock.id,reason,pending.length,free.length);return initial;};
  if(!pending.length)return initial;
  if(pending.length!==free.length||report.liveCount!==profiles.length)return stop('COUNT_MISMATCH');
  if(new Set(live.map(x=>normalized(x.name))).size!==live.length)return stop('DUPLICATE_NAMES');
  // Identity allocation is not a sale: stale expiry alone must not prevent it.
  // Actual customer links, live orders and foreign reservations remain protected.
  const protectedReason=p=>{
    if(linked(p))return 'CUSTOMER_LINK';
    if(p.active===false||['Deleted','Inactive','Replaced','Running'].includes(p.status))return 'PROFILE_STATUS';
    if(p.reservedForItemId&&p.reservedForItemId!==reservation)return 'FOREIGN_RESERVATION';
    if(blocked(stock,p,orders,'pin',reservation).length)return 'ACTIVE_ORDER';
    return null;
  };
  const protection=pending.map(protectedReason).find(Boolean);
  if(protection)return stop(protection);
  const others=profiles.filter(p=>!pending.includes(p));
  if(!others.every(p=>!p.crSyncMissing&&!p.crSyncUnconfirmed&&normalized(p.crIdentityEmail)===normalized(email)&&
    report.identities.some(i=>i.id===p.id&&i.route===p.crProfileRoute&&i.state!=='MISSING')))return stop('OTHER_IDENTITY_UNCONFIRMED');
  // Never reallocate a live route already recorded against a different account.
  if(pending.some(p=>p.crProfileRoute&&normalized(p.crIdentityEmail)!==normalized(email)))return stop('ACCOUNT_BINDING_MISMATCH');
  const remaining=[...free].sort((a,b)=>a.route.localeCompare(b.route)),links=[];
  for(const p of [...pending].sort((a,b)=>String(a.id).localeCompare(String(b.id)))){
    const preferred=remaining.findIndex(x=>x.primary===p.primary);
    links.push({p,matched:remaining.splice(preferred<0?0:preferred,1)[0]});
  }
  const prepared={...stock,profiles:stock.profiles.map(x=>{
    const link=links.find(l=>l.p.id===x.id);
    return !link?x:{...x,crProfileRoute:link.matched.route,crIdentityEmail:normalized(email),
      history:[...(x.history||[]),{type:'CR_PROFILE_IDENTITY_LINKED',route:link.matched.route,detectedAt:now,source:'auto-unassigned-allocation'}]};
  })};
  const result=reconcileProfiles(prepared,live,email,now);
  result.report.autoLinked=links.map(({p,matched})=>({id:p.id,oldName:p.profile,newName:matched.name,route:matched.route}));
  result.report.mapped=[...initial.report.mapped,...links.map(x=>x.p.profile)];
  console.log('CR_AUTO_MAPPING_SUCCESS',stock.id,links.length);
  return result;
}


// A complete first scan establishes an account-bound baseline. Subsequent
// jobs only need their own stored identities; unrelated slots need no rescan.
const verifiedRoute = (stock,p) => Boolean(p&&typeof p.crProfileRoute==='string'&&
  /^\/profiles\/manage\/[\w-]{1,128}$/.test(p.crProfileRoute)&&
  normalized(p.crIdentityEmail)===normalized(stock.email)&&!p.crSyncMissing&&!p.crSyncUnconfirmed);
function requiresProfileSync(job,stock){
  if(!stock||!['rename','pin','replace','remove','add'].includes(job.mode)||
    job.resumeRename||job.resumeAdd||mutationPossible(job)||job.targets.some(t=>t.liveName)||
    (job.mode==='add'&&job.targets.some(t=>t.oldName)))return false;
  const profiles=active(stock),report=stock.crProfileSync;
  const baseline=report&&Number.isFinite(Date.parse(report.at))&&Number.isInteger(report.liveCount)&&
    report.liveCount>=1&&report.liveCount<=5&&
    (normalized(report.accountEmail)===normalized(stock.email)&&Boolean(report.accountEmail)||
      !report.accountEmail&&profiles.some(p=>verifiedRoute(stock,p)&&
        report.identities?.some(i=>i.id===p.id&&i.route===p.crProfileRoute&&i.state!=='MISSING')));
  if(!baseline)return true;
  const existing=job.mode==='add'?profiles:job.targets.map(t=>profiles.find(p=>p.id===t.profileId));
  return existing.some(p=>!verifiedRoute(stock,p))||
    new Set(existing.map(p=>p?.crProfileRoute)).size!==existing.length;
}

function buildPlan(stock, input, orders = [], mode = 'replace', explicitLive = false, selectedIds = null) {
  if (!isCrunchyrollStock(stock) || !emailPattern.test(String(stock.email || '').trim())) {
    throw Error('Select an active Crunchyroll stock with a current email.');
  }
  const rawRename = input.trim();
  const liveRename = mode === 'rename' && (rawRename.match(/^name\s*:\s*(.*)$/is) ||
    (!/^(?:all|[1-5](?:,[1-5])*)(?:\s|$)/i.test(rawRename) && /\s+(?:to|->)\s+/i.test(rawRename)));
  if (liveRename) {
    mode = 'rename-live';
    input = (liveRename[1] ?? rawRename).trim();
  }
  const profiles = active(stock);
  const roster = profiles.map(p => String(p.profile || '').trim());
  const base = { mode, roster, email: normalized(stock.email), stockId: stock.id, ...(explicitLive ? { explicitLive: true } : {}) };
  const liveTarget = oldName => ({ profileId: `live-${randomUUID()}`, slot: 0, ...(oldName ? { oldName, liveName: oldName } : {}) });
  if(mode==='rename-pin'){
    const entries=namePinRows(input);
    if(!entries.length||entries.length>5||entries.some(x=>x.slot!==undefined)!==entries.every(x=>x.slot!==undefined))throw Error('একই মেসেজে সব লাইনে Slot Number ব্যবহার করো, অথবা কোনো লাইনে নয়।');
    const available=profiles.map((p,i)=>({p,slot:i+1})).filter(({p})=>setupEligible(stock,p,orders));
    const chosen=selectedIds?selectedIds.map(id=>available.find(x=>x.p.id===id)):available;
    if(!entries[0].slot&&(chosen.some(x=>!x)||chosen.length!==entries.length))throw Error('নাম ও PIN-এর সংখ্যা নির্বাচিত Profile-এর সংখ্যার সমান হতে হবে। বাটন দিয়ে Profile বেছে নাও, অথবা Slot Number লিখো।');
    const slots=entries.map((x,i)=>x.slot??chosen[i].slot),names=entries.map(x=>x.name),setupPins=entries.map(x=>x.pin);
    if(!nameListValid(names)||new Set(slots).size!==slots.length)throw Error('Slot ও নতুন নাম আলাদা হতে হবে।');
    const targets=slots.map(slot=>{
      const p=profiles[slot-1];
      if(!p?.id||!setupEligible(stock,p,orders))throw Error('Slot '+slot+' প্রস্তুত নয়। Account renew ও expired customer release করে Available করুন; active order/profile বদলানো যাবে না।');
      return {profileId:p.id,oldName:String(p.profile).trim(),slot};
    });
    if(new Set(targets.map(t=>t.profileId)).size!==targets.length)throw Error('Duplicate Stock profile IDs.');
    return {...base,mode:'rename',all:false,names,setupPins,targets};
  }
  if(mode==='pin'||mode==='pin-remove'){
    const pinRemove=mode==='pin-remove';
    const removalNames=pinRemove?nameLines(extractProfileInput(input)).map(stripListPrefix):[];
    const {names,profilePins}=pinRemove?{names:removalNames,profilePins:removalNames.map(()=> '')}:parseAddNames(input);
    if(!nameListValid(names)||!profilePins||profilePins.length!==names.length||!profilePins.every(pin=>pinRemove?pin==='':/^\d{4}$/.test(pin)))throw Error('Enter each existing Profile Name followed by a space and its 4-digit PIN.');
    if(!validDate(stock.originalExpiry)||past(stock.originalExpiry,todayKey())||stock.status==='Expired'||stock.lifecycleStatus==='Expired')throw Error('Select a current active Stock account.');
    const targets=names.map(name=>{
      const matches=profiles.filter(p=>String(p.profile||'').trim()===name);
      if(matches.length!==1)throw Error('Use the exact, unique Stock Profile Name.');
      const p=matches[0];
      if(!isAvailableProfile(p)||blocked(stock,p,orders,'pin').length)throw Error('Only available unassigned profiles can be selected.');
      return {profileId:p.id,oldName:name,slot:profiles.indexOf(p)+1};
    });
    return {...base,mode:'pin',pinRemove,all:false,names,profilePins,targets};
  }
  if (mode === 'adopt') {
    const parts = input.trim().split(/\s*\|\s*/);
    const [nameInput, suppliedPin] = parts;
    const pair = nameInput.split(/\s*->\s*/).map(n=>n.trim());
    const oldName=pair[0],name=pair.at(-1);
    if (parts.length !== 2 || pair.length>2 || !pair.every(profileNameValid) || (pair.length===2&&normalized(oldName)===normalized(name)) || !/^(?:NONE|[0-9]{4})$/i.test(suppliedPin))
      throw Error('Use /primport email Current Primary Name -> New Name | NONE (or verified 4-digit PIN). For import only, omit -> New Name.');
    if (!validDate(stock.originalExpiry) || past(stock.originalExpiry, todayKey()) || stock.status === 'Expired' || stock.lifecycleStatus === 'Expired')
      throw Error('Only unexpired Stock can import a profile.');
    if (profiles.length >= profileLimit) throw Error('Stock already has five profiles. Reconcile the list first.');
    if (roster.some(old => [normalized(oldName),normalized(name)].includes(normalized(old)))) throw Error('This profile or new name is already listed in Stock.');
    if (profiles.some(p => p.primary === true)) throw Error('A primary profile is already recorded in Stock.');
    if (!distinct(roster) || roster.some(n => !n)) throw Error('Stock profile names must be distinct.');
    return { ...base, all: false, names: [name], adoptPin: suppliedPin.toUpperCase() === 'NONE' ? '' : suppliedPin,
      targets: [{ profileId: `${stock.id}-P-${randomUUID().replace(/-/g, '').slice(0, 12)}`, slot: profiles.length + 1, oldName }] };
  }
  if (addMode(mode)) {
    const slotInput = mode === 'add' && input.trim().match(/^([1-5])\s*->\s*(.*)$/s);
    const {names,profilePins}=parseAddNames(slotInput?slotInput[2]:input);
    const pinFields=profilePins?{profilePins}:{};
    if(slotInput&&names.length!==1)throw Error('One replacement slot requires one profile name.');
    if (!nameListValid(names)) throw Error('এক লাইনে একটি করে আলাদা নাম দাও। সর্বোচ্চ ৫টি নাম।');
    if (mode === 'add-live') return { ...base, ...pinFields, all: false, names, targets: names.map(() => liveTarget()) };
    if (roster.some(old => names.some(name => normalized(old) === normalized(name)))) throw Error('A profile name is already in Stock.');
    if (slotInput) {
      const slot = Number(slotInput[1]);
      const previous = profiles[slot - 1];
      const oldName = roster[slot - 1];
      if (!previous?.id || !oldName) throw Error(`Slot ${slot} is missing from Stock.`);
      if (new Set(roster.map(normalized)).size !== roster.length || roster.some(old => !old)) {
        throw Error('Check the Stock profile names before replacing a missing record.');
      }
      const blockers = blocked(stock, previous, orders, mode);
      if (blockers.length) throw Error(`Slot ${slot} cannot be updated: ${blockers.join(', ')}.`);
      return { ...base, ...pinFields, all: false, names, targets: [{ profileId: previous.id, slot, oldName }] };
    }
    if (profiles.length >= profileLimit) throw Error('This Stock already has five active profiles. If a profile is gone on Crunchyroll, use /pradd email 2 -> New name with its Stock slot.');
    if (profiles.length + names.length > profileLimit) throw Error(`Stock-এ ${profileLimit - profiles.length}টি জায়গা খালি আছে।`);
    return { ...base, ...pinFields, all: false, names, targets: names.map((_, index) => ({
      profileId: `${stock.id}-P-${randomUUID().replace(/-/g, '').slice(0, 12)}`, slot: profiles.length + index + 1
    })) };
  }
  if (mode === 'remove-live') {
    const targets = explicitLive ? nameLines(input) : [input.trim()];
    if (!nameListValid(targets)) throw Error('এক লাইনে একটি করে Crunchyroll-এর বর্তমান নাম দাও।');
    if (!explicitLive && roster.some(old => normalized(old) === normalized(targets[0]))) {
      throw Error('That profile is already listed in this Stock. Remove it by its Stock slot instead.');
    }
    return { ...base, all: false, names: [], targets: targets.map(liveTarget) };
  }
  if (mode === 'rename-live' || mode === 'replace-live') {
    const pairs = nameLines(input).map(part => {
      const pair = part.split(part.includes('->') ? /\s*->\s*/ : /\s+to\s+/i);
      if (pair.length !== 2) throw Error('পুরোনো নাম to নতুন নাম লিখো। প্রতিটি জোড়া আলাদা লাইনে দাও।');
      return pair.map(name => name.trim());
    });
    if (!pairs.length || pairs.length > profileLimit || pairs.some(([oldName, name]) =>
      !profileNameValid(oldName) || !profileNameValid(name) || normalized(oldName) === normalized(name))) {
      throw Error('Give 1–5 current-name → new-name pairs. Each name can be up to 60 characters.');
    }
    const oldNames = pairs.map(([oldName]) => oldName);
    const names = pairs.map(([, name]) => name);
    if (new Set(oldNames.map(normalized)).size !== oldNames.length ||
        new Set(names.map(normalized)).size !== names.length ||
        names.some(name => oldNames.some(oldName => normalized(oldName) === normalized(name)))) {
      throw Error('Current names and new names must be distinct.');
    }
    if (!explicitLive && profiles.some(profile => oldNames.some(name => normalized(profile.profile) === normalized(name)))) {
      throw Error('A current name is listed in Stock. Rename that profile using its Stock slot number.');
    }
    if (!explicitLive && roster.some(old => names.some(name => normalized(old) === normalized(name)))) {
      throw Error('A new name already exists in Stock. Choose another name.');
    }
    return { ...base, all: false, names, targets: oldNames.map(liveTarget) };
  }
  const entries = input.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const rows = mode !== 'remove' && entries.length > 1 ? entries.map(line => line.match(/^([1-5])\s+(.+)$/)) : [];
  const byLine = rows.length > 1 && rows.every(Boolean);
  if (rows[0] && !byLine) throw Error('প্রতি লাইনে স্লট নম্বর আর নতুন নাম দাও, যেমন 2 Nova।');
  const [selection, ...raw] = input.trim().split(/\s+/);
  if (mode === 'remove' && !slotList.test(input.trim())) throw Error('Stock স্লটের নম্বর দাও, যেমন 2 4।');
  const all = selection.toLowerCase() === 'all';
  if (mode !== 'remove' && !all && !byLine && !/^[1-5](?:,[1-5])*$/.test(selection)) throw Error('প্রতি লাইনে স্লট নম্বর আর নতুন নাম দাও, যেমন 2 Nova।');
  const slots = mode === 'remove' ? input.trim().split(/[\s,]+/).map(Number) :
    all ? [1, 2, 3, 4, 5] : byLine ? rows.map(row => Number(row[1])) : selection.split(',').map(Number);
  const values = raw.join(' ').trim();
  const arrow = !byLine && values.includes('->') ? values.split(/\s*->\s*/) : null;
  if (arrow && (slots.length !== 1 || arrow.length !== 2 || !arrow.every(profileNameValid) ||
      normalized(arrow[0]) === normalized(arrow[1]))) {
    throw Error('For one mismatched slot, send 2 Current Crunchyroll Name -> New Name.');
  }
  const liveName = arrow?.[0];
  const names = mode === 'remove' ? [] : byLine ? rows.map(row => row[2].trim()) : arrow ? [arrow[1]] : slots.length === 1 ? [values] :
    values.split(values.includes('|') ? '|' : /\s+/).map(n => n.trim());
  if ((mode !== 'remove' && names.length !== slots.length) || new Set(slots).size !== slots.length ||
      new Set(names.map(normalized)).size !== names.length ||
      names.some(n => !profileNameValid(n))) {
    throw Error('Send one distinct new name per slot. Use | between names with spaces.');
  }
  if (new Set(roster.map(normalized)).size !== roster.length || roster.some(n => !n) ||
      names.some(n => roster.some(old => normalized(old) === normalized(n)))) {
    throw Error('Current and new profile names must be distinct.');
  }
  if (profiles.some(p => !p.id) || new Set(profiles.map(p => p.id)).size !== profiles.length) {
    throw Error('Stock profile IDs are missing or duplicated.');
  }
  const targets = slots.map(slot => {
    const p = profiles[slot - 1];
    if (!p) throw Error(`Slot ${slot} is missing from Stock. Sync the stock profile list first.`);
    const blockers = blocked(stock, p, orders, mode);
    if (blockers.length) throw Error(`Slot ${slot} cannot be replaced: ${blockers.join(', ')}.`);
    if (liveName && profiles.some(other => other.id !== p.id && normalized(other.profile) === normalized(liveName))) {
      throw Error('The current Crunchyroll name is already listed under another Stock slot.');
    }
    return { profileId: p.id, oldName: String(p.profile).trim(), slot, ...(liveName ? { liveName } : {}) };
  });
  return { ...base, all, names, targets };
}

function workerSupports(job, version) {
  if(job.setupPins)return version===15;
  if(job.mode==='pin')return version===14||version===15;
  if(hasSetupPins(job))return version===14||version===15;
  if (job.mode === 'adopt') return modernWorker(version);
  if (job.explicitLive || job.resumeAdd || job.mode === 'add-live' || job.mode === 'replace-live' ||
    (changesProfileCount(job.mode) && job.targets.length > 1)) return modernWorker(version);
  if (job.resumeRename) return version === 9 || modernWorker(version);
  if (job.mode === 'rename-live') return fencedWorker(version);
  if ([6, 7, 8, 9, 10, 11, 12, 13, 14, 15].includes(version)) return true;
  if (job.mode === 'add' && job.targets[0].oldName) return version === 5;
  if (changesProfileCount(job.mode)) return version === 4 || version === 5;
  if (!job.mode) return true;
  if (job.targets.some(t => t.liveName)) return [3, 4, 5].includes(version);
  return [2, 3, 4, 5].includes(version);
}

function mount({ bot, app, data, save, stocks, requireAdmin, syncStock, flow, commitConnection, adminIds = [] }) {
  const token = process.env.CRUNCHYROLL_WORKER_TOKEN || '';
  const pinBridge = process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE || '';
  const jobs = () => (data.crunchyrollProfileJobs ||= {});
  const pending = new Map();
  const committing = new Set();
  const desktopLinks = new Map();
  const primeCreateLinks = new Map();
  const desktopAdmins = new Map();
  const loginRequests = new Map();
  const membershipChecks = new Map();
  const connectionDrafts=new Map();
  const mappingDrafts=new Map();
  const membershipTTL=15*60*1000;
  const loginHolds = new Map();
  const loginHoldMeta = new Map();
  const recoveredLoginJobs = new Map();
  const {recoveryToken}=require('./cr-login-hold-recovery');
  const approvalPrompts = new Map();
  const profileHolds = new Set();
  const {cancelStaleCommands}=require('./cr-deployment-fence');
  const botBootCutoff=process.env.RAILWAY_DEPLOYMENT_ID?Date.now():0;
  let deploymentCutoff=0,fenceChain=Promise.resolve();
  function applyDeploymentFence(cutoff){
    if(!cutoff||cutoff<=deploymentCutoff)return fenceChain;
    const run=async()=>{
      if(cutoff<=deploymentCutoff)return;
      if(committing.size)throw Error('DEPLOYMENT_FENCE_SAVE_IN_PROGRESS');
      const result=cancelStaleCommands({jobs:jobs(),stocks,cutoff,mutationPossible,committing});
      try{if(result.changed.length)await save();}catch(e){result.rollback();throw e;}
      deploymentCutoff=cutoff;
      for(const [id,login] of loginRequests)if(login.at<cutoff)loginRequests.delete(id);
      for(const [id,check] of membershipChecks)if(check.at<cutoff){
        membershipChecks.delete(id);
        if(check.state!=='done'){
          const stock=current(id);
          if(stock)void (check.kind==='profile-sync'?syncNotice(stock,check,null,'DEPLOYMENT_CANCELLED'):membershipNotice(stock,check,null)).catch(()=>{});
        }
      }
      for(const [id,request] of pending)if(!request.at||request.at<=cutoff)pending.delete(id);
      for(const [id,prompt] of approvalPrompts)if(prompt.at<=cutoff){
        approvalPrompts.delete(id);prompt.state='cancelled';
        const stock=current(id);
        if(stock)void Promise.allSettled((prompt.messages||[]).map(ref=>renderApproval(stock,prompt,ref,'cancelled')));
      }
      loginHolds.clear();loginHoldMeta.clear();profileHolds.clear();recoveredLoginJobs.clear();
      for(const job of result.changed)void updateTimeline(job);
      console.log('CR_DEPLOYMENT_FENCE',cutoff,'cancelled='+result.changed.filter(j=>j.status==='cancelled').length,'review='+result.changed.filter(j=>j.status==='review').length);
    };
    fenceChain=fenceChain.catch(()=>{}).then(run);
    return fenceChain;
  }
  let dispatchAfter = 0;
  let lastDispatchState = '';
  const desktopUrl = 'https://crunchyroll-runner-production.up.railway.app';
  const desktopToken = () => randomBytes(32).toString('base64url');
  function storeDesktopToken(map, duration) {
    const now = Date.now();
    for (const [id, expires] of map) if (expires <= now) map.delete(id);
    const id = desktopToken();
    map.set(id, now + duration);
    return id;
  }
  const current = id => stocks.find(s => s.id === id) || (connectionDrafts.get(id)?.expires>Date.now()?connectionDrafts.get(id).stock:null);
  function discardConnection(id){
    connectionDrafts.delete(id);membershipChecks.delete(id);loginRequests.delete(id);loginHolds.delete(id);loginHoldMeta.delete(id);profileHolds.delete(id);approvalPrompts.delete(id);
  }
  const connectionOwner=(ctx,d)=>d&&d.expires>Date.now()&&d.owner===String(ctx.from.id)&&d.chatId===String(ctx.chat.id);
  function connectionCtx(d){return {chat:{id:Number(d.chatId)},reply:(msg,opts)=>bot.telegram.sendMessage(Number(d.chatId),msg,opts)};}
  function connectionButtons(id,retry=false){
    return {inline_keyboard:[...(retry?[[{text:'↻ VERIFY AGAIN',callback_data:'crconnect:retry:'+id}]]:[]),[{text:'CANCEL',callback_data:'crconnect:cancel:'+id}]]};
  }
  async function startConnection(ctx,details){
    if(!await adminPrivate(ctx))return;
    checkEnabled();
    if(pinBridge.length<32||!commitConnection)throw Error('Runner connection is unavailable.');
    if(!emailPattern.test(String(details.email||'').trim())||!String(details.password||'').trim()||!validDate(details.originalExpiry)||past(details.originalExpiry,todayKey())||!Number.isFinite(Number(details.price))||Number(details.price)<=0)throw Error('Valid email, password, expiry and selling price required.');
    for(const [id,d] of connectionDrafts)if(d.expires<=Date.now())discardConnection(id);
    if(stocks.some(s=>isCrunchyrollStock(s)&&normalized(s.email)===normalized(details.email)))throw Error('This account already exists in Stock Center. Use its existing Profile Management.');
    if([...connectionDrafts.values()].some(d=>normalized(d.stock.email)===normalized(details.email)))throw Error('This account already has a connection draft. Finish or cancel it first.');
    const id='STK-'+String(data.nextStockId++).padStart(4,'0');
    const stock={id,product:'Crunchyroll',email:String(details.email).trim(),password:details.password,originalExpiry:details.originalExpiry,price:Number(details.price),profiles:[],status:'Available',lifecycleStatus:'Active',cycle:1};
    const draft={stock,owner:String(ctx.from.id),chatId:String(ctx.chat.id),expires:Date.now()+30*60*1000,phase:'membership',customPrice:details.customPrice===true};
    connectionDrafts.set(id,draft);
    const timer=setTimeout(()=>{if(connectionDrafts.get(id)===draft&&!draft.committing)discardConnection(id);},30*60*1000);timer.unref?.();
    try{await ctx.reply('֎ CONNECT ACCOUNT · '+id+'\nLogin ও Membership যাচাই হচ্ছে। Stock এখনো Save হয়নি।',{reply_markup:connectionButtons(id)});await queueMembership(ctx,stock);}
    catch(e){discardConnection(id);throw e;}
  }
  bot.action(/^crconnect:(retry|cancel|import):(STK-[\w-]+)$/,async ctx=>{
    await ctx.answerCbQuery();if(!await adminPrivate(ctx))return;
    const [,action,id]=ctx.match,d=connectionDrafts.get(id);
    if(!connectionOwner(ctx,d))return ctx.reply('Connection expired or belongs to another admin. Start Add Stock again.');
    if(d.committing)return ctx.reply('Stock save is in progress.');
    if(action==='cancel'){discardConnection(id);return ctx.reply('Connection cancelled. No stock was saved.');}
    if(action==='retry'){
      const check=membershipChecks.get(id);if(check&&check.state!=='done'&&check.expires>Date.now())return ctx.reply('Verification is already in progress.');
      d.phase='membership';delete d.report;delete d.membershipAt;return queueMembership(ctx,d.stock);
    }
    if(d.phase!=='verified'||Date.now()-d.verifiedAt>5*60*1000)return ctx.reply('Verification expired. Verify the account again.',{reply_markup:connectionButtons(id,true)});
    flow.set(ctx.from.id,{mode:'crConnectPin',stockId:id,chatId:ctx.chat.id});
    return ctx.reply('Primary Profile: '+d.primary.name+'\nবর্তমান 4-digit PIN লিখো। PIN না থাকলে NONE লিখো। এটি পাঠালে Stock Save ও Primary Import হবে।',{reply_markup:connectionButtons(id,true)});
  });
  async function finishConnection(ctx,id,input){
    const d=connectionDrafts.get(id);
    if(!connectionOwner(ctx,d)||d.phase!=='verified'||Date.now()-d.verifiedAt>5*60*1000){flow.delete(ctx.from.id);return ctx.reply('Connection verification expired. Verify again.',{reply_markup:connectionButtons(id,true)});}
    if(!/^(?:NONE|[0-9]{4})$/i.test(input))return ctx.reply('Actual 4-digit PIN or NONE লিখো।');
    if(d.committing)return;
    d.committing=true;
    let saved;
    try{
      if(stocks.some(s=>isCrunchyrollStock(s)&&normalized(s.email)===normalized(d.stock.email)))throw Error('Account already exists. No duplicate stock saved.');
      saved=await commitConnection(d.stock,d.primary,input.toUpperCase()==='NONE'?'':input,d.customPrice);
    }catch(e){d.committing=false;return ctx.reply('Stock save failed: '+e.message);}
    discardConnection(id);flow.delete(ctx.from.id);
    return ctx.reply('✅ STOCK SAVED · '+saved.id+'\nPrimary Profile imported: '+d.primary.name+'\nOther existing profiles are not automatically available.',{reply_markup:{inline_keyboard:[...(d.report.freeSlots>0?[[{text:'＋ CREATE REMAINING PROFILES ('+d.report.freeSlots+')',callback_data:'crrep:add:'+saved.id}]]:[]),[{text:'VIEW STOCK ACCOUNT',callback_data:'stock_account:'+saved.id}]]}});
  }
  const inputHelp = 'এক লাইনে স্লট আর নতুন নাম দাও, যেমন 2 Nova। একাধিক হলে প্রতিটি স্লট আলাদা লাইনে দাও।';
  const edits = new Map();
  const targetName = target => target?.liveName || target?.oldName || 'profile';
  const stages = {
    started: () => 'worker started',
    waitingForProfile: () => 'waiting for sign-in or profile',
    account: () => 'email matched',
    reauthenticating: () => 'refreshing session',
    signedOut: () => 'signed out',
    signingIn: () => 'signing in',
    waitingApproval: () => 'waiting for approval',
    reauthenticated: () => 'session verified',
    retryDelete: () => 'retrying delete',
    retryRename: () => 'queued for rename',
    recovering: () => 'reopening chrome',
    roster: () => 'profiles matched',
    profileSync: () => 'live IDs scanned · Stock sync saved',
    identityAutoLinked: () => 'remaining profile ID linked automatically',
    opened: target => `edit opened · ${targetName(target)}`,
    deleting: target => `deleting · ${targetName(target)}`,
    removed: target => `deleted · ${targetName(target)}`,
    renaming: target => `renaming · ${targetName(target)}`,
    renamed: (_target, name) => `renamed · ${name}`,
    adopted: (_target, name) => `existing profile matched · ${name}`,
    avatarChosen: (_target, name) => `avatar chosen · ${name}`,
    adding: (_target, name) => `creating · ${name}`,
    created: (_target, name) => `created · ${name}`,
    pinning: (_target,name) => `setting PIN · ${name}`,
    pinned: (_target,name) => `PIN verified · ${name}`,
    removalVerified: () => 'deletion verified',
    verified: () => 'changes verified'
  };
  const terminal = {
    stopped: '⏹ stopped',
    review: '⚠ review needed',
    cancelled: '✕ cancelled'
  };
  const liveResult = mode => ({
    'adopt-live': 'বিদ্যমান Primary Profile স্টকে যোগ হয়েছে',
    'add-live': 'প্রোফাইল তৈরি হয়েছে',
    'remove-live': 'প্রোফাইল সরানো হয়েছে',
    'replace-live': 'প্রোফাইল বদলানো হয়েছে',
    'rename-live': 'প্রোফাইলের নাম বদলেছে'
  }[mode]);
  function successLine(job) {
    if(job.setupChildId)return '✅ নাম সেভ হয়েছে · PIN setup স্বয়ংক্রিয়ভাবে কিউতে গেছে · স্লট সংরক্ষিত';
    if(job.setupParentId&&job.mode==='pin')return '✅ Profile Name & PIN verified · Stock আপডেট হয়েছে';
    if(job.mode==='pin'){
      const names=job.names.join(', ');
      return job.pinRemove ? `✅ PIN সরানো হয়েছে · ${names} · Stock আপডেট হয়েছে` :
        `✅ PIN সেভ হয়েছে · ${names} · Stock আপডেট হয়েছে`;
    }
    const result = liveResult(job.mode) || liveResult((job.mode || 'replace') + '-live');
    const count = job.targets.length.toLocaleString('bn-BD');
    const scope = liveMode(job.mode) ? 'Crunchyroll-এ ' : '';
    const stock = liveMode(job.mode) ? '' : ' · Stock আপডেট হয়েছে';
    return `✅ শেষ · ${scope}${count}টি ${result}${stock}`;
  }
  function activityLine(job, item) {
    const [code, profileId] = item.code.split(':', 2);
    if (!Object.hasOwn(stages, code)) return '';
    const index = job.targets.findIndex(target => target.profileId === profileId);
    const target = job.targets[index];
    // Older receipts stored display text instead of the name sent by the worker.
    const name = item.name || job.names.find(value =>
      item.text?.startsWith(value + ' · ') || item.text?.startsWith(targetName(target) + ' → ' + value + ' · ')) ||
      job.names[index];
    return stages[code](target, name);
  }
  function compactReview(check) {
    const text = {
      queued: 'check queued',
      running: 'checking profiles',
      cancelled: 'check cancelled',
      closed: 'previous job closed · lock released',
      present: 'profile still present · slot released',
      missing: 'profile missing · confirm before updating stock',
      uncertain: 'check incomplete',
      manualPresent: 'profile confirmed · slot released',
      reconciled: 'stock reconciled',
      renameVerified: 'rename verified'
    }[check?.state];
    return text && check.reason ? text + ' · ' + check.reason.toLowerCase().replaceAll('_', ' ') : text;
  }
  function animationPhase(job) {
    if (job.status === 'running' && Date.now() - job.lastProgressAt < workerTimeout) return 'working';
    if (job.reviewCheck?.state === 'running' && reviewPending(job.reviewCheck)) return 'checking';
    return '';
  }
  function confirmedTargets(job) {
    if(job.mode==='pin')return (job.pinBatchChanges||job.pinCheckpoints||[])
      .filter(change=>job.targets.some(target=>target.profileId===change.profileId)).length;
    const codes = removeMode(job.mode) ? ['removed'] : renameMode(job.mode) ? ['renamed'] : ['created', 'adopted', 'renamed'];
    return job.targets.filter(target => codes.some(code =>
      job.timeline?.some(item => item.code === code + ':' + target.profileId))).length;
  }
  function updateTimeline(job) {
    const previous = edits.get(job.id) || { chain: Promise.resolve(), last: 0, frame: 0 };
    clearTimeout(previous.animation);
    if (previous.queued) return previous.chain;
    previous.queued = true;
    const chain = previous.chain.then(async () => {
      const wait = previous.last + 1100 - Date.now();
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      previous.queued = false;
      const pinJob = job.mode === 'pin';
      const timeline = pinJob ? [] : (job.timeline || [])
        .map(item => ({code:item.code.split(':',2)[0],text:activityLine(job,item)})).filter(item=>item.text);
      const partialPinNames = job.mode==='pin' && job.status==='review'
        ? job.targets.filter(target=>job.pinResultIds?.includes(target.profileId)).map(target=>target.oldName) : null;
      const activePhase = animationPhase(job);
      const frame = previous.frame++;
      const progress = activePhase ?
        `${['◐', '◓', '◑', '◒'][frame % 4]} ${activePhase}${'.'.repeat(frame % 3 + 1)}  ${confirmedTargets(job)}/${job.targets.length}` :
        job.status === 'queued' ? '⏳ ' + (queueHold(job) || 'queued') : pinJob ? '' : '• queued';
      const review = compactReview(job.reviewCheck);
      const feedback = job.deleteFeedback;
      const photo = { sent: 'screenshot sent', failed: 'screenshot delivery failed',
        unavailable: 'screenshot unavailable', pending: 'sending screenshot' }[feedback?.photo];
      // Telegram pre/code cannot contain links or another syntax language.
      // Keep the history in one JSON-style block, the live step outside it,
      // and the verified final result in a dedicated diff block.
      const lastStep=timeline.at(-1);
      const completedStep=lastStep&&['created','renamed','removed','pinned','adopted','verified','removalVerified'].includes(lastStep.code);
      const currentStep=activePhase&&lastStep&&!completedStep?lastStep:null;
      const history=currentStep?timeline.slice(0,-1):timeline;
      const lines = [
        job.setupParentId?'Name setup verified · Phase 2/2 · PIN setup':'',
        job.setupPins?'Phase 1/2 · Auto Sync & Rename':'',
        progress,
        ...history.map(item => item.code==='created'
          ? '· '+JSON.stringify(item.text.slice('created · '.length))+': "created"'
          : '· '+item.text),
        review,
        job.partialCount ? `${job.partialCount}/${job.targets.length} verified${liveMode(job.mode) ? '' : ' · saved to stock'}${partialPinNames?.length ? ' · '+partialPinNames.join(', ') : ''}` : '',
        feedback?.message ? 'site · ' + feedback.message : '',
        photo,
        job.status !== 'done' && terminal[job.status] && !(job.status === 'review' && review)
          ? terminal[job.status] + (job.reason ? ' · ' + job.reason.toLowerCase().replaceAll('_', ' ') : '') : ''
      ].filter(Boolean);
      let messageText = escapeHtml(`Crunchyroll · ${job.stockId}`) +
        (lines.length?'\n<pre><code class="language-json">' + escapeHtml(lines.join('\n')) + '</code></pre>':'') +
        (currentStep?'\n🔵 <b>'+escapeHtml(currentStep.text)+'</b>':'') +
        (job.status==='done'?'\n<pre><code class="language-diff">'+escapeHtml('+ '+successLine(job))+'</code></pre>':'');
      if(pinJob||job.mode==='rename'){
        const events=job.timeline||[];
        const rows=job.targets.map((target,index)=>{
          const name=job.names[index]||target.oldName;
          const codes=events.filter(e=>e.code.split(':',2)[1]===target.profileId).map(e=>e.code.split(':',2)[0]);
          const verified=pinJob?(job.pinCheckpoints||[]).some(c=>c.profileId===target.profileId)||job.pinResultIds?.includes(target.profileId)||codes.includes('pinned')||job.status==='done':
            codes.includes('renamed')||job.status==='done';
          const working=!verified&&job.status==='running'&&codes.some(c=>pinJob?c==='pinning':['opened','renaming'].includes(c));
          const label=pinJob?escapeHtml(name):escapeHtml(target.oldName)+' → '+escapeHtml(name);
          return {verified,html:verified?'✓ '+label+(pinJob?' · PIN verified':''):
            working?'◉ <b>'+label+'</b> · '+(pinJob?'Setting PIN…':'Renaming…'):
            '○ '+label+' · '+(terminal[job.status]?'Not verified':'Waiting')};
        });
        const count=rows.filter(r=>r.verified).length;
        const heading=pinJob?(job.setupParentId?'PHASE 02/02 · PROFILE PIN':'PROFILE PIN'):(job.setupPins?'PHASE 01/02 · AUTO SYNC & RENAME':'PROFILE RENAME');
        const common=events.filter(e=>['started','account','roster','profileSync','identityAutoLinked','verified'].includes(e.code.split(':',2)[0])).map(e=>activityLine(job,e)).filter(Boolean);
        messageText=escapeHtml('Crunchyroll · '+job.stockId)+'\n<b>'+heading+'</b>\n'+
          (common.length?'<blockquote>'+common.map(x=>escapeHtml(x)).join('\n')+'</blockquote>\n':'')+
          rows.map(r=>r.verified?'<b>'+r.html+'</b>':r.html).join('\n')+
          '\n\n<b>'+String(count).padStart(2,'0')+'/'+String(rows.length).padStart(2,'0')+' · VERIFIED</b>'+
          (partialPinNames?.length?'\n'+escapeHtml(`${job.partialCount||partialPinNames.length}/${job.targets.length} verified · saved to stock · ${partialPinNames.join(', ')}`):'')+
          (job.status==='done'?'\n<pre><code class="language-diff">'+escapeHtml('+ '+successLine(job))+'</code></pre>':
            '\n'+escapeHtml([progress,review,terminal[job.status]&&terminal[job.status]+(job.reason?' · '+job.reason.toLowerCase().replaceAll('_',' '):'')].filter(Boolean).join(' · ')));
      }
      const options = { parse_mode: 'HTML', reply_markup: { inline_keyboard: job.status === 'queued' ? [[
        { text: 'Cancel queued job', callback_data: `crrep:cancel:${job.id}` }
      ], ...(queueHold(job) === 'runner paused' ? [[wakeButton(job)]] : [])] : reviewButtons(job) } };
      try {
        if (job.messageId) {
          try {
            await bot.telegram.editMessageText(job.chatId, job.messageId, undefined, messageText, options);
            return;
          } catch (error) {
            if (!/message to edit not found|message can.t be edited/i.test(error.description || error.message || '')) return;
          }
        }
        const message = await bot.telegram.sendMessage(job.chatId, messageText, options);
        if (message?.message_id) {
          job.messageId = message.message_id;
          await save();
        }
      } finally {
        previous.last = Date.now();
      }
    }).catch(() => {});
    previous.chain = chain;
    edits.set(job.id, previous);
    void chain.then(() => {
      if (previous.chain !== chain) return;
      if (animationPhase(job)) {
        previous.animation = setTimeout(() => {
          if (animationPhase(job)) void updateTimeline(job);
        }, 2000);
        previous.animation.unref();
      } else if (job.status === 'done' || terminal[job.status]) {
        edits.delete(job.id);
      }
    });
    return chain;
  }

  function checkEnabled() {
    if (token.length < 32) throw Error('Crunchyroll browser worker is not configured.');
  }
  function byEmail(email,includeDraft=false) {
    const matches = [...stocks,...(includeDraft?[...connectionDrafts.values()].filter(d=>d.expires>Date.now()).map(d=>d.stock):[])].filter(s => isCrunchyrollStock(s) && normalized(s.email) === normalized(email));
    if (matches.length !== 1) throw Error('The current email must match exactly one active Crunchyroll stock.');
    return matches[0];
  }
  function workerKey(stock) {
    const email = normalized(stock.email);
    const id = Buffer.from(stock.id + ':' + email).toString('base64url');
    const signature = createHmac('sha256', token).update('cr-worker-v1:' + id).digest('base64url');
    return `cr1.${id}.${signature}`;
  }
  function equal(left, right) {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && timingSafeEqual(a, b);
  }
  function samePlan(job, stock, reserve = false) {
    if (!isCrunchyrollStock(stock) || normalized(stock.email) !== job.email) return false;
    if (job.explicitLive && liveMode(job.mode)) return true;
    if (active(stock).map(p => String(p.profile || '').trim()).join('\n') !== job.roster.join('\n')) return false;
    if (job.mode === 'remove-live') return job.targets.length === 1 &&
      !active(stock).some(p => normalized(p.profile) === normalized(job.targets[0].oldName));
    if (job.mode === 'rename-live') return job.targets.length > 0 && job.targets.length === job.names.length &&
      job.targets.every(target => !active(stock).some(p => normalized(p.profile) === normalized(target.oldName)));
    if(job.mode==='pin'&&(!validDate(stock.originalExpiry)||past(stock.originalExpiry,todayKey())||stock.status==='Expired'||stock.lifecycleStatus==='Expired'))return false;
    if(job.mode==='pin')return job.targets.every(t=>job.pinCheckpoints?.some(change=>change.profileId===t.profileId)||active(stock).some(p=>p.id===t.profileId&&String(p.profile||'').trim()===t.oldName&&(!reserve||p.reservedForItemId===job.id)&&isAvailableProfile({...p,reservedForItemId:reserve&&p.reservedForItemId===job.id?null:p.reservedForItemId})&&!blocked(stock,p,data.orders||[],'pin',reserve?job.id:null).length));
    if(job.setupPins&&(!Array.isArray(job.setupPins)||job.setupPins.length!==job.targets.length||!job.setupPins.every(pin=>/^\d{4}$/.test(pin))||
      !job.targets.every(t=>active(stock).some(p=>p.id===t.profileId&&setupEligible(stock,p,data.orders||[],reserve?job.id:null)&&(!reserve||p.reservedForItemId===job.id)))))return false;
    if (job.mode === 'adopt') return validDate(stock.originalExpiry) && !past(stock.originalExpiry, todayKey()) &&
      stock.status !== 'Expired' && stock.lifecycleStatus !== 'Expired' && active(stock).length < profileLimit &&
      job.targets.length === 1 && !active(stock).some(p => p.primary === true || [normalized(job.names[0]),normalized(job.targets[0].oldName)].includes(normalized(p.profile))) &&
      !stock.profiles?.some(p => p.id === job.targets[0].profileId);
    if (job.mode === 'add' && !job.targets[0].oldName) return active(stock).length + job.targets.length <= profileLimit &&
      !stock.profiles?.some(p => job.targets.some(target => target.profileId === p.id));
    return job.targets.every(t => active(stock).some(p => p.id === t.profileId &&
      (!reserve || p.reservedForItemId === job.id) &&
      !blocked(stock, p, data.orders || [], job.mode || 'replace', reserve ? job.id : null).length));
  }
  // A fresh explicit PIN request may replace a reviewed PIN job, without
  // releasing the sale hold even for a moment. Do not bypass customer/order
  // reservations or uncertain jobs of a different type.
  const replaceablePinReview=(job,stock)=>job?.mode==='pin'&&job.status==='review'&&job.stockId===stock.id&&job.email===normalized(stock.email)&&!committing.has(job.id)&&!reviewPending(job.reviewCheck);
  function pinPlanStock(stock){
    return {...stock,profiles:(stock.profiles||[]).map(p=>{
      const job=jobs()[p.reservedForItemId];
      return replaceablePinReview(job,stock)&&job.targets.some(t=>t.profileId===p.id&&t.oldName===String(p.profile||'').trim())?{...p,reservedForItemId:null}:p;
    })};
  }
  function pinSupersededJobs(stock,plan){
    const ids=new Set(plan.targets.map(t=>t.profileId));
    const old=[...new Set(active(stock).filter(p=>ids.has(p.id)&&p.reservedForItemId).map(p=>p.reservedForItemId))].map(id=>jobs()[id]);
    for(const job of old){
      if(!replaceablePinReview(job,stock))throw Error('Profile reservation changed. Open the Stock again.');
      if(!job.targets.every((t,i)=>typeof job.profilePins?.[i]==='string'))throw Error('Invalid earlier PIN review.');
    }
    return old;
  }
  async function preview(ctx, stock, input, mode = 'replace', explicitLive = false, selectedIds = null) {
    checkEnabled();
    if(connectionDrafts.has(stock?.id))throw Error('Save the verified connection before changing profiles.');
    const plan = buildPlan(['pin','pin-remove'].includes(mode)?pinPlanStock(stock):stock, input, data.orders, mode, explicitLive, selectedIds);
    mode = plan.mode;
    if(mode==='pin')plan.supersedes=pinSupersededJobs(stock,plan).map(j=>j.id);
    const id = randomUUID();
    pending.set(String(ctx.from.id), { id, plan, at:Date.now(), expires: Date.now() + 300000 });
    const missing = mode === 'add' && plan.targets[0].oldName;
    const lines = mode === 'adopt' ? [`Existing Primary: ${plan.targets[0].oldName}${plan.targets[0].oldName!==plan.names[0]?' → '+plan.names[0]:''}`, `Stock: ${plan.roster.length} → ${plan.roster.length+1} profiles`, `PIN: ${plan.adoptPin ? 'admin supplied' : 'none (admin confirmed)'}`] :
      mode === 'pin' ? plan.names.map(name=>`${name} · ${plan.pinRemove?'REMOVE PIN':'NEW PIN: ••••'}`) :
      mode === 'remove-live' ? plan.targets.map(target => `লাইভ Crunchyroll প্রোফাইল · ${target.oldName}`) :
      ['rename-live', 'replace-live'].includes(mode) ? plan.targets.map((target, index) => `লাইভ নাম: ${target.oldName} → ${plan.names[index]}`) :
      missing ? [`Stock স্লট ${plan.targets[0].slot} · ${missing} → ${plan.names[0]}`] :
      addMode(mode) ? plan.names.map((name,i) => `নতুন প্রোফাইল · ${name}${plan.profilePins?.[i]?' · PIN: ••••':' · No PIN'}`) :
      mode === 'remove' ? plan.targets.map(target => `স্লট ${target.slot} · ${target.oldName}`) :
      plan.all && plan.mode !== 'rename'
      ? [`Primary → ${plan.names[0]}`, `Other four → ${plan.names.slice(1).join(', ')}`]
      : plan.targets.map((t, i) => t.liveName
        ? `Slot ${t.slot}: Stock ${t.oldName} · Crunchyroll ${t.liveName} → ${plan.names[i]}`
        : `Slot ${t.slot}: ${t.oldName} → ${plan.names[i]}`);
    if(plan.setupPins)for(let n=0;n<lines.length;n++)lines[n]+=' · PIN: ••••';
    const details = {
      pin: plan.pinRemove?'Remove PIN from the selected unassigned profiles; save only after verifying unlocked entry.':'Set or change PIN on selected unassigned profiles. No name, avatar or history changes. Stock PIN is saved only after the PIN change is verified.',
      adopt: 'Worker verifies the signed-in account, other Stock profiles and the existing Primary. If requested, renames that same profile and verifies the saved name before importing. No new live profile is created or deleted. Confirm the actual PIN.',
      add: missing ? 'পুরোনো নামটি Crunchyroll-এ না থাকলে এবং জায়গা খালি থাকলেই নতুন প্রোফাইল তৈরি হবে। পুরোনো Stock রেকর্ড হিস্ট্রিতে থাকবে।' :
        'জায়গা খালি থাকলে নতুন প্রোফাইল তৈরি হবে। যাচাই হলে Stock-এ যোগ হবে।',
      'add-live': 'Crunchyroll-এ জায়গা খালি থাকলে প্রোফাইল তৈরি হবে। প্রোফাইলগুলো Stock-এ যোগ হবে না।',
      remove: 'Crunchyroll থেকে প্রোফাইল ও তার দেখার ইতিহাস মুছে যাবে। যাচাই হলে Stock-এর সক্রিয় তালিকা থেকে সরবে।',
      'remove-live': 'নাম হুবহু মিললে Crunchyroll-এর প্রোফাইল ও দেখার ইতিহাস মুছে যাবে। Stock-এর তালিকা আগের মতো থাকবে।',
      rename: plan.setupPins?'Auto Sync → ID-based rename → verified PIN setup. Slots remain reserved between phases.':'Auto Sync and ID-based rename on the updated worker. Customer links and PINs are kept.',
      'rename-live': 'বর্তমান নাম হুবহু মিললে Crunchyroll-এ শুধু নাম বদলাবে। Stock-এর তালিকা আগের মতো থাকবে।',
      'replace-live': 'হুবহু মেলা প্রোফাইল ও তার দেখার ইতিহাস মুছে নতুন প্রোফাইল তৈরি হবে। Stock-এর তালিকা আগের মতো থাকবে।',
      replace: 'Expired links are released after verification. If the old name is gone and the requested name already exists, numbered slots are synced without deleting again. Deleted profiles lose their Crunchyroll watch history.'
    };
    const operation = mode.replace(/-live$/, '');
    const action = plan.setupPins?'NAME & PIN':operation === 'pin' ? (plan.pinRemove?'remove PIN':'update PIN') : operation === 'remove' ? 'delete' : operation;
    if(mode==='adopt')return ctx.reply('<b>𝗣ʀɪᴍᴀʀʏ ɪᴍᴘᴏʀᴛ</b>\n<blockquote><code>'+escapeHtml(stock.id)+'</code> · <code>'+escapeHtml(plan.email)+'</code></blockquote>\n<blockquote>'+lines.map(escapeHtml).join('\n')+'</blockquote>\n'+escapeHtml(details[mode]),{parse_mode:'HTML',reply_markup:{inline_keyboard:[[{text:'✓ CONFIRM IMPORT',callback_data:'crrep:yes:'+id},{text:'CANCEL',callback_data:'crrep:no:'+id}]]}});
    return ctx.reply([liveMode(mode) ? `শুধু Crunchyroll · ${stock.id}` : `Crunchyroll stock ${stock.id}`,
      plan.email, ...lines, details[mode]].join('\n'), {
      reply_markup: { inline_keyboard: [[
        { text: `Confirm ${action}`, callback_data: `crrep:yes:${id}` },
        { text: 'Cancel', callback_data: `crrep:no:${id}` }
      ]] }
    });
  }
  const reject = (ctx, e) => ctx.reply(e.message);
  async function adminPrivate(ctx) {
    if (!await requireAdmin(ctx)) return false;
    if (ctx.chat.type === 'private') {
      if(botBootCutoff>deploymentCutoff)try{await applyDeploymentFence(botBootCutoff);}catch{await ctx.reply('Deployment cleanup pending. Please retry the command.');return false;}
      return true;
    }
    await ctx.reply('Use this action in the private admin chat.');
    return false;
  }
  const reviewTimeout = 300000;
  const reviewPending = check => ['queued', 'running'].includes(check?.state) &&
    Date.now() - check.at < reviewTimeout;
  function reviewStage(job, code) {
    return job?.status === 'review' && job.targets.length === 1 &&
      job.timeline?.some(item => item.code === code + ':' + job.targets[0].profileId);
  }
  const interruptedAfterOpen = job => ['CHROME_TAB_CRASHED', 'CHROME_TAB_RECOVERY_FAILED', 'WORKER_PROGRESS_TIMED_OUT'].includes(job?.reason) &&
    reviewStage(job, 'opened');
  function canCheckDeletion(job) {
    return deleteMode(job?.mode) &&
      (reviewStage(job, 'deleting') || interruptedAfterOpen(job));
  }
  const canCheckRename = job => job?.mode === 'rename' && reviewStage(job, 'renamed');
  const canCheckUnchangedRename = job => job?.mode === 'rename' && !canCheckRename(job) && interruptedAfterOpen(job);
  const canCheckProfile = job => canCheckDeletion(job) || canCheckRename(job) || canCheckUnchangedRename(job);
  const verifiedRenameIds = job => job.targets.filter(target => job.timeline?.some(event =>
    event.code === 'renamed:' + target.profileId)).map(target => target.profileId);
  const canResumeRename = job => job?.reason!=='DEPLOYMENT_INTERRUPTED' && renameMode(job?.mode) && ['review', 'stopped'].includes(job.status) &&
    !reviewPending(job.reviewCheck) && (job.renameCheckpoints?.length || verifiedRenameIds(job).length);
  const canResumeAdd = job => !hasSetupPins(job)&&job?.reason!=='DEPLOYMENT_INTERRUPTED' && addMode(job?.mode) && job.status === 'review' && !job.partialCount &&
    job.timeline?.some(item => item.code.startsWith('adding:'));
  function pinRetryPlan(job, stock) {
    if(job?.mode!=='pin'||job.status!=='review'||reviewPending(job.reviewCheck)||
      !Array.isArray(job.profilePins)||job.profilePins.length!==job.targets.length)return null;
    // A Save may have reached Crunchyroll even when its response was lost.
    // Keep that target under review until its live state has been reconciled.
    if(/^(?:PROFILE_PIN_(?:SAVE|SAVED|DISABLE_NOT_VERIFIED|REMOVAL_NOT_VERIFIED)|CHROME_TAB_|WORKER_PROGRESS_TIMED_OUT|DEPLOYMENT_INTERRUPTED)/.test(job.reason||''))return null;
    const checkpoints=new Map((job.pinCheckpoints||[]).map(change=>[change.profileId,change]));
    const settled=new Set([...checkpoints.keys(),...(job.pinResultIds||[])]);
    const remaining=[];
    let confirmed=0;
    for(const [index,target] of job.targets.entries()){
      if(!settled.has(target.profileId)){remaining.push(index);continue;}
      const profile=active(stock||{}).find(item=>item.id===target.profileId);
      const evidence=checkpoints.get(target.profileId)||(job.pinBatchChanges||[])
        .find(change=>change.profileId===target.profileId);
      const profileRoute=profile?.crProfileRoute;
      const change={profileId:target.profileId,name:job.names[index],primary:profile?.primary,profileRoute,pinVerified:true};
      if(!profile||profile.profile!==target.oldName||profile.pin!==job.profilePins[index]||
        profile.reservedForItemId===job.id||normalized(profile.crIdentityEmail)!==job.email||
        !matchingPinIdentity(stock,job,change)||(evidence&&(!evidence.pinVerified||
          evidence.profileRoute!==profileRoute||evidence.primary!==profile.primary)))return null;
      checkpoints.set(target.profileId,change);
      confirmed++;
    }
    // If a batch contains a site confirmation that was never committed to
    // Stock, a retry must not treat that target as unfinished.
    if(!remaining.length||confirmed<(job.partialCount||0)||
      (job.pinBatchChanges||[]).some(change=>!settled.has(change.profileId)))return null;
    return {
      targets:remaining.map(i=>job.targets[i]),
      names:remaining.map(i=>job.names[i]),
      profilePins:remaining.map(i=>job.profilePins[i]),
      pinCheckpoints:[...checkpoints.values()],
      pinBatchChanges:[],
      partialCount:undefined
    };
  }
  const canResumePin=job=>Boolean(pinRetryPlan(job,current(job?.stockId)));
  function reviewButtons(job) {
    if(job?.status==='stopped'&&job.reason==='PROFILE_IDENTITY_UNCONFIRMED')return [
      [{text:'↻ SCAN AGAIN',callback_data:'crsync:again:'+job.stockId}]];
    const close = job?.status === 'review' && !(job.mode==='pin'&&mutationPossible(job)) ? [[{
      text: 'পুরোনো কাজ বাতিল করে লক ছাড়ো', callback_data: `crrep:rv-close:${job.id}`
    }]] : [];
    if (reviewPending(job?.reviewCheck)) return [[{
      text: 'যাচাই বাতিল করো', callback_data: `crrep:rv-cancel:${job.id}`
    }], ...close];
    const resume = canResumeRename(job) ? [[{
      text: 'নাম যাচাই করে বাকি কাজ চালাও', callback_data: `crrep:resume-ren:${job.id}`
    }]] : [];
    if (canResumeAdd(job)) resume.push([{
      text: 'Add-এর ফল মিলিয়ে আবার চালাও', callback_data: `crrep:resume-add:${job.id}`
    }]);
    if(canResumePin(job))resume.push([{text:'RETRY PIN UPDATE',callback_data:`crrep:resume-pin:${job.id}`}]);
    const retry = canRetryAsRename(job) ? [[retryRenameButton(job)]] : [];
    if (!canCheckProfile(job)) return [...resume, ...retry, ...close];
    const buttons = [[{ text: canCheckRename(job) ? 'Chrome-এ নাম যাচাই করে Stock মেলাও' : 'Chrome-এ যাচাই করো', callback_data: `crrep:rv:${job.id}` }]];
    if (canCheckDeletion(job) && !liveMode(job.mode) && job.reviewCheck?.state === 'missing' && Date.now() - job.reviewCheck.at < reviewTimeout) {
      buttons.push([{ text: 'প্রোফাইল নেই · Stock থেকে সরাও', callback_data: `crrep:sr:${job.id}` }]);
    }
    if (job.reviewCheck?.state === 'uncertain') {
      buttons.push([{ text: `নিজে মিলিয়েছি · ${job.targets[0].liveName || job.targets[0].oldName} আছে`, callback_data: `crrep:keep:${job.id}` }]);
    }
    return [...buttons, ...resume, ...retry, ...close];
  }
  function reviewNote(check) {
    const explanation = {
      CHROME_TAB_CRASHED: 'তালিকা দেখার সময় Chrome ট্যাব বন্ধ হয়েছে',
      ACCOUNT_EMAIL_MISMATCH: 'Chrome-এ অন্য অ্যাকাউন্ট খোলা',
      REPLACEMENT_NAME_ALREADY_EXISTS: 'নতুন নামটি লাইভ তালিকায় আগে থেকেই আছে',
      ORIGINAL_PROFILE_NAME_NOT_VERIFIED: 'পুরোনো নামটি লাইভ তালিকায় মেলেনি',
      CHECK_MANAGE_PROFILES_FAILED: 'Chrome প্রোফাইলের তালিকা পড়তে পারেনি',
      DUPLICATE_OLD_PROFILE_NAME: 'একই নামে একাধিক প্রোফাইল পাওয়া গেছে'
    }[check?.reason];
    return {
      queued: 'Chrome-এ যাচাইয়ের জন্য কিউতে আছে।',
      running: 'Chrome এখন প্রোফাইল তালিকা যাচাই করছে।',
      cancelled: 'Chrome-এর যাচাই বাতিল হয়েছে।',
      closed: 'পুরোনো কাজ বন্ধ হয়েছে। এই কাজের Stock লক ছেড়ে দেওয়া হয়েছে।',
      present: 'পুরোনো প্রোফাইল আছে। আগের কাজ বন্ধ করে স্লট ছেড়ে দেওয়া হয়েছে।',
      missing: 'পুরোনো নাম পাওয়া যায়নি। নিজে মিলিয়ে দেখো। প্রোফাইলটি সত্যিই মুছে গেলে তবেই Stock থেকে সরাও।',
      uncertain: 'সর্বশেষ যাচাই থেমেছে · ' + (explanation || check?.reason || 'কারণ পাওয়া যায়নি') +
        '। লাইভ তালিকায় পুরোনো প্রোফাইলটি দেখে থাকলে নিচের বাটনে স্লট ছাড়তে পারো।',
      manualPresent: 'তুমি পুরোনো প্রোফাইলটি আছে বলে নিশ্চিত করেছ। আগের কাজ বাতিল হয়েছে, স্লট খালি।',
      reconciled: 'পুরোনো প্রোফাইল Stock-এর সক্রিয় তালিকা থেকে সরানো হয়েছে।',
      renameVerified: 'Chrome-এ নতুন নাম যাচাই করে Stock-এ সেভ হয়েছে।'
    }[check?.state];
  }
  function canRetryAsRename(job) {
    return job.status === 'review' && (!job.mode || job.mode === 'replace') && job.reason === 'REMOVAL_NOT_VERIFIED' &&
      job.targets.length === 1 && !reviewPending(job.reviewCheck);
  }
  function retryRenameButton(job) {
    return { text: 'প্রোফাইল রেখে শুধু নাম বদলাও', callback_data: `crrep:retry-ren:${job.id}` };
  }
  function deleteFeedbackLines(job) {
    const feedback = job.deleteFeedback;
    const renewal = {
      SITE_DELETE_AUTH_REQUIRED: 'Crunchyroll নতুন সেশনে আবার লগইন চাইছে।',
      SITE_DELETE_AUTH_REJECTED_AFTER_RELOGIN: 'নতুন করে লগইন করার পরও Crunchyroll ডিলিট গ্রহণ করেনি।',
      MANUAL_CRUNCHYROLL_SIGN_IN_REQUIRED: 'নিজে Crunchyroll-এ সাইন ইন করে তারপর যাচাই চালাও।',
      CRUNCHYROLL_LOGOUT_PAGE_FAILED: 'Chrome প্রোফাইল বাছার পেজে যেতে পারেনি।',
      CRUNCHYROLL_LOGOUT_CONTROL_MISSING: 'প্রোফাইল বাছার পেজে Log Out বাটন পাওয়া যায়নি।',
      CRUNCHYROLL_LOGOUT_NOT_CONFIRMED: 'Log Out পাঠানোর পর পুরোনো সেশন বন্ধ হয়েছে কি না নিশ্চিত করা যায়নি।',
      CRUNCHYROLL_LOGIN_FORM_MISSING: 'Crunchyroll লগইন পেজে ইমেইল ও পাসওয়ার্ডের ঘর পাওয়া যায়নি।',
      CRUNCHYROLL_LOGIN_FORM_FAILED: 'Chrome লগইন ফর্ম খুলতে পারেনি।',
      CRUNCHYROLL_LOGIN_FORM_UNEXPECTED: 'Crunchyroll-এর প্রত্যাশিত লগইন ফর্ম খোলা ছিল না।',
      CRUNCHYROLL_LOGIN_SUBMIT_MISSING: 'লগইন ফর্মের Submit বাটন পাওয়া যায়নি।',
      CRUNCHYROLL_LOGIN_SUBMIT_FAILED: 'Chrome লগইন ফর্ম পাঠাতে পারেনি।',
      CRUNCHYROLL_SIGN_IN_NOT_COMPLETED: 'স্বয়ংক্রিয় সাইন ইন সম্পূর্ণ হয়নি। Chrome ডেস্কটপে লগইন দেখো।',
      VERIFICATION_REQUIRED: 'Crunchyroll লগইনের সময় যাচাই চাইছে। Chrome ডেস্কটপে যাচাই শেষ করো।',
      CHROME_RECOVERY_PROFILE_REQUIRED: 'Chrome-এ প্রোফাইল খুলে তারপর আবার যাচাই করো।',
      REAUTH_DELETE_NOT_RETRIED: 'নতুন সেশনে আগের প্রোফাইল নিশ্চিত করা যায়নি। আবার পাঠানোর আগে তালিকা যাচাই করো।'
    }[job.reason];
    if (!feedback) return renewal ? [renewal] : [];
    return [
      ...(renewal ? [renewal] : []),
      ...(feedback.message ? [`Crunchyroll-এর বার্তা · ${feedback.message}`] : []),
      feedback.photo === 'sent' ? 'এররের ছবি এই চ্যাটে পাঠানো হয়েছে।' :
        feedback.photo === 'failed' ? 'এররের ছবি Telegram-এ পাঠানো যায়নি।' :
        feedback.photo === 'unavailable' ? 'এররের ছবি ধরা যায়নি।' : 'এররের ছবি পাঠানো হচ্ছে।'
    ];
  }
  const workerTimeout = 10 * 60 * 1000;
  async function requeueAdd(job) {
    const previous = { status: job.status, reason: job.reason, queuedAt: job.queuedAt,
      resumeAdd: job.resumeAdd, addAttempts: job.addAttempts, resumeCount: job.resumeCount };
    job.addAttempts ||= job.targets.filter(target => job.timeline?.some(item => item.code === 'adding:' + target.profileId))
      .map(target => ({ profileId: target.profileId, attempts: 1 }));
    Object.assign(job, { status: 'queued', reason: '', queuedAt: Date.now(), resumeAdd: true,
      resumeCount: (job.resumeCount || 0) + 1 });
    committing.add(job.id);
    try { await save(); }
    catch (error) { Object.assign(job, previous); throw error; }
    finally { committing.delete(job.id); }
    void updateTimeline(job);
  }
  async function recoverTimedOutJobs(stockId) {
    const now = Date.now();
    for (const job of Object.values(jobs())) {
      if (job.stockId !== stockId || job.status !== 'running' || !fencedWorker(job.claimVersion) ||
          !job.lastProgressAt || now - job.lastProgressAt < workerTimeout || committing.has(job.id)) continue;
      if (addMode(job.mode) && !hasSetupPins(job) && modernWorker(job.claimVersion) && !job.resumeCount && samePlan(job, current(job.stockId), true)) {
        await requeueAdd(job);
        continue;
      }
      const result = { outcome: mutationPossible(job) ? 'review' : 'stopped', reason: 'WORKER_PROGRESS_TIMED_OUT' };
      // Use the same reservation and persistence rules as an explicit worker result.
      await commitWorkerResult(job, result, { json() {}, sendStatus(code) { throw Error('Could not recover timed-out job: ' + code); } });
    }
  }

  function blockingJob(stockId, exceptId) {
    return Object.values(jobs()).findLast(job => job.stockId === stockId && job.id !== exceptId &&
      (['queued', 'running', 'review'].includes(job.status) || committing.has(job.id)));
  }
  function queueHold(job) {
    if (job.status !== 'queued') return '';
    if (loginHolds.get(job.stockId) === job.email &&
        !(job.mode === 'pin' && profileHolds.has(job.stockId))) {
      return profileHolds.has(job.stockId) ? 'waiting for profile selection' : 'waiting for sign-in';
    }
    if (dispatchAfter > 0 && Math.max(job.wakeAt || 0, job.queuedAt || Date.parse(job.createdAt)) <= dispatchAfter) {
      return 'runner paused';
    }
    return '';
  }
  const wakeButton = job => ({ text: 'এই কিউ চালু করো', callback_data: `crrep:wake:${job.id}` });

  function replyJobStatus(ctx, latest, intro) {
    const label = {
      queued: 'কিউতে · Chrome worker এখনও কাজ নেয়নি',
      running: 'Chrome worker কাজ নিয়েছে · শেষ ফল এখনও আসেনি',
      review: 'যাচাই বাকি · লাইভ প্রোফাইল আগে মিলিয়ে দেখো',
      done: 'শেষ · Stock আপডেট হয়েছে',
      stopped: 'থেমেছে · স্লট ছেড়ে দেওয়া হয়েছে',
      cancelled: 'কাজ বাতিল হয়েছে'
    };
    const statusLine = liveMode(latest.mode) && latest.status === 'done'
      ? 'শেষ · Crunchyroll-এ ' + liveResult(latest.mode)
      : latest.status === 'stopped' && mutationPossible(latest)
        ? 'থেমেছে · Crunchyroll-এ কিছু পরিবর্তন হয়ে থাকতে পারে'
      : label[latest.status] || latest.status;
    const targets = latest.targets.map((target, index) => {
      const name = target.liveName || target.oldName;
      const next = latest.names[index];
      return [target.slot ? `স্লট ${target.slot}` : 'লাইভ', [name, next].filter(Boolean).join(' → ')].filter(Boolean).join(' · ');
    });
    const rows = [...(intro ? [intro, ''] : []), `Crunchyroll · ${latest.stockId}`, statusLine, ...targets];
    const waiting = latest.status === 'queued' && queueHold(latest);
    if (waiting === 'runner paused') rows.push('রানার থামানো আছে। এই কিউ চালু করতে নিচের বোতাম চাপো।');
    if (waiting === 'waiting for sign-in') rows.push(`লগইন যাচাই বাকি। মেইলে অনুমোদন দিলে /crlink ${latest.email} approved পাঠাও।`);
    if (waiting === 'waiting for profile selection') rows.push(`Chrome-এ এই অ্যাকাউন্টের একটি প্রোফাইল বেছে নিতে হবে। /crlink ${latest.email} দিয়ে Chrome খোলো।`);
    if (latest.partialCount) rows.push(`যাচাই হয়েছে ${latest.partialCount}/${latest.targets.length} প্রোফাইল`);
    if (latest.timeline?.length) rows.push('শেষ ধাপ: ' + latest.timeline.at(-1).text);
    if (latest.reason) rows.push('কারণ: ' + latest.reason);
    if (latest.reason === 'STOCK_INACTIVE') rows.push('এই Stock আর সক্রিয় নেই। বর্তমান Stock ID দেখে নাও।');
    if (latest.reason === 'STOCK_EMAIL_CHANGED') rows.push('কাজ কিউতে দেওয়ার পর Stock-এর ইমেইল বদলেছে। বর্তমান ইমেইল মিলিয়ে নাও।');
    rows.push(...deleteFeedbackLines(latest));
    const check = latest.reviewCheck;
    if (['queued', 'running'].includes(check?.state) && !reviewPending(check)) {
      rows.push('Chrome এখনও ফল দেয়নি। চাইলে আবার যাচাই দিতে পারো।');
    } else if (reviewNote(check)) rows.push(reviewNote(check));
    if (check?.reason && check.state !== 'uncertain') rows.push(check.reason);
    const buttons = String(latest.chatId) === String(ctx.chat.id) ? reviewButtons(latest) : [];
    if (canRetryAsRename(latest) && String(latest.chatId) === String(ctx.chat.id)) {
      const target = latest.targets[0];
      rows.push(`শুধু নাম বদলানো: ${target.liveName || target.oldName} → ${latest.names[0]}`);
      rows.push('Chrome-এ পুরোনো প্রোফাইলটি ঠিকমতো মিললেই নাম বদলাবে।');
    }
    if (latest.status === 'queued' && String(latest.chatId) === String(ctx.chat.id)) {
      return ctx.reply(rows.join('\n'), { reply_markup: { inline_keyboard: [[
        { text: 'পুরোনো কিউ বাতিল করো', callback_data: `crrep:cancel:${latest.id}` }
      ], ...(waiting === 'runner paused' ? [[wakeButton(latest)]] : [])] } });
    }
    return buttons.length ? ctx.reply(rows.join('\n'), { reply_markup: { inline_keyboard: buttons } }) : ctx.reply(rows.join('\n'));
  }

  async function showStatus(ctx, stock) {
    if (!stock || !/crunchyroll/i.test(stock.product || '')) return ctx.reply('Crunchyroll Stock পাওয়া যায়নি।');
    await recoverTimedOutJobs(stock.id);
    const stockJobs = Object.values(jobs()).filter(job => job.stockId === stock.id);
    const held = active(stock).filter(p => String(p.reservedForItemId || '').startsWith('crrep-'));
    const latest = blockingJob(stock.id) || stockJobs.findLast(job => held.some(p => p.reservedForItemId === job.id)) || stockJobs.at(-1);
    if (!latest) return ctx.reply(held.length
      ? 'Stock has an old reservation without a job record. Check the live profile before releasing it.'
      : 'এই অ্যাকাউন্টে কোনো প্রোফাইলের কাজ পাওয়া যায়নি।');
    return replyJobStatus(ctx, latest);
  }

  async function runnerControl(action, stockId = '') {
    if (pinBridge.length < 32) throw Error('Runner connection is unavailable.');
    const response = await fetch(desktopUrl + '/ops/runner', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'X-Cr-Profile-Bridge': pinBridge },
      body: new URLSearchParams({ action, stockId })
    });
    if (!response.ok) throw Error('Runner replied with HTTP ' + response.status);
    return response.json();
  }

  async function showRunnerStatus(ctx, intro = '', page = 0) {
    const runner = await runnerControl('status').catch(() => null);
    const runnerLabel = runner?.status === 'STOPPING_AFTER_CURRENT_JOB' ? 'চলতি কাজ গুটিয়ে থামছে' :
      runner?.paused ? 'থামানো আছে' : runner?.status === 'BROWSER_WORKER_READY' ? 'চালু আছে' :
        runner?.workerOnline ? 'চালু আছে · ' + runner.status :
          runner?.status === 'WAITING_FOR_TELEGRAM_JOB' ? 'চালু হওয়ার জন্য কিউ দেখছে' :
            runner?.status || 'স্ট্যাটাস পাওয়া যায়নি';
    const lines = [...(intro ? [intro, ''] : []), 'Chrome runner · ' + runnerLabel];
    if (runner?.stockId) lines.push('বর্তমান Stock · ' + runner.stockId);
    const states = { running: 'চলছে', queued: 'কিউতে', review: 'যাচাই বাকি' };
    const activeJobs = Object.values(jobs()).filter(job => Object.hasOwn(states, job.status))
      .sort((a, b) => ['running', 'queued', 'review'].indexOf(a.status) - ['running', 'queued', 'review'].indexOf(b.status));
    const buttons = [[{ text: '↻ আপডেট দেখো', callback_data: 'crrep:overview' }]];
    if (runner?.canStop) buttons[0].push({ text: 'রানার থামাও', callback_data: `crrep:stop-runner:${runner.stockId}` });
    lines.push('', activeJobs.length ? `চলতি, কিউ ও যাচাই বাকি কাজ · ${activeJobs.length}` : 'এখন কোনো কাজ চলছে বা কিউতে নেই।');
    const pageSize = 12;
    const lastPage = Math.max(0, Math.ceil(activeJobs.length / pageSize) - 1);
    page = Math.min(page, lastPage);
    for (const job of activeJobs.slice(page * pageSize, (page + 1) * pageSize)) {
      const label = `${job.stockId} · ${states[job.status]}`;
      const phase = queueHold(job) || (job.status === 'review' ? job.reason : job.timeline?.at(-1)?.text);
      lines.push([label, job.mode || 'replace', phase].filter(Boolean).join(' · '));
      buttons.push([{ text: label, callback_data: `crrep:inspect:${job.id}` }]);
    }
    if (lastPage) {
      lines.push(`পৃষ্ঠা ${page + 1}/${lastPage + 1}`);
      const navigation = [];
      if (page > 0) navigation.push({ text: 'আগের পৃষ্ঠা', callback_data: `crrep:overview:${page - 1}` });
      if (page < lastPage) navigation.push({ text: 'পরের পৃষ্ঠা', callback_data: `crrep:overview:${page + 1}` });
      buttons.push(navigation);
    }
    return ctx.reply(lines.join('\n'), { reply_markup: { inline_keyboard: buttons } });
  }

  bot.command('repstatus', async ctx => {
    if (!await adminPrivate(ctx)) return;
    if (/^\/repstatus(?:@\w+)?\s*$/.test(ctx.message.text)) return showRunnerStatus(ctx);
    const match = ctx.message.text.match(/^\/repstatus(?:@\w+)?\s+(\S+)\s*$/);
    if (!match) return ctx.reply('ব্যবহার: /repstatus STK-0005 অথবা /repstatus account@example.com');
    const key = match[1];
    try { return await showStatus(ctx, /^STK-[\w-]+$/i.test(key) ? current(key.toUpperCase()) : byEmail(key)); }
    catch (e) { return reject(ctx, e); }
  });
  bot.action(/^crrep:overview(?::(\d{1,6}))?$/, async ctx => {
    await ctx.answerCbQuery();
    if (await adminPrivate(ctx)) return showRunnerStatus(ctx, '', Number(ctx.match[1] || 0));
  });
  bot.action(/^crrep:stop-runner:(STK-\d{4})$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const runner = await runnerControl('stop', ctx.match[1]).catch(() => null);
    return showRunnerStatus(ctx, runner ? 'রানার নতুন কাজ নেওয়া বন্ধ করেছে। চলতি কাজ গুটিয়ে থামবে।' :
      'থামানোর অনুরোধ গ্রহণ হয়নি। নিচে এখনকার অবস্থা দেখো।');
  });
  bot.action(/^crrep:inspect:(crrep-[a-f0-9-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const job = jobs()[ctx.match[1]];
    return job ? replyJobStatus(ctx, job) : showRunnerStatus(ctx);
  });
  bot.action(/^crrep:status:(STK-[\w-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    return showStatus(ctx, current(ctx.match[1]));
  });
  bot.action(/^crrep:wake:(crrep-[a-f0-9-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const job = jobs()[ctx.match[1]];
    if (!job || String(job.chatId) !== String(ctx.chat.id) || job.status !== 'queued' ||
        committing.has(job.id) || !samePlan(job, current(job.stockId), true)) {
      return ctx.reply('কাজের অবস্থা বদলেছে। JOB STATUS আবার দেখো।');
    }
    const previous = job.wakeAt;
    job.wakeAt = Date.now();
    committing.add(job.id);
    try { await save(); }
    catch (error) { job.wakeAt = previous; return reject(ctx, error); }
    finally { committing.delete(job.id); }
    return updateTimeline(job);
  });
  // Explicit admin development action only. Never attach the customer queue.
  const {startTestCodespace,checkTestCodespace}=require('./codespaces-test-start');
  const labNotes={NOT_CONFIGURED:'Codespaces Test Runner-এর GitHub permission এখনো সেট করা হয়নি।',AVAILABLE:'Codespace ইতিমধ্যে চালু আছে।',START_ACCEPTED:'GitHub Codespace চালুর অনুরোধ গ্রহণ করেছে।',STARTING:'Codespace ইতিমধ্যে চালু হচ্ছে।',DENIED:'GitHub permission বা token যাচাই করো।',BILLING:'Codespaces quota বা billing সীমা পরীক্ষা করো।',UNAVAILABLE:'Codespace এখন চালু করা যায়নি।',READ_OK:'GitHub Token ও Codespaces Read Permission ঠিক আছে। Start Permission যাচাই করতে বন্ধ Codespace-এ /crlabstart ব্যবহার করো।',TOKEN_INVALID:'GitHub Token গ্রহণ করেনি (401)। Token-এর মেয়াদ ও Value যাচাই করো।',READ_FORBIDDEN:'GitHub Codespace পড়ার অনুমতি দেয়নি (403)। Codespaces → Read-only এবং সঠিক Repository নির্বাচন করো।',START_FORBIDDEN:'GitHub Start Permission দেয়নি (403)। Codespaces lifecycle admin → Read and write দাও।',CODESPACE_NOT_VISIBLE:'GitHub Codespace খুঁজে পায়নি বা Token-এর Access নেই (404)। Token-এর মালিক, Repository ও Codespace যাচাই করো।',START_NOT_VISIBLE:'GitHub Start endpoint-এ Codespace পাওয়া যায়নি (404)। Lifecycle permission যাচাই করো।',WORKSPACE_MISMATCH:'Codespace বা Repository পরিচয় মিলছে না।',BRANCH_MISMATCH:'Codespace-এর Branch নির্ধারিত Test Branch-এর সঙ্গে মিলছে না।',RATE_LIMIT:'GitHub API rate limit পৌঁছেছে।',NETWORK_OR_API_ERROR:'GitHub API-এর সঙ্গে যোগাযোগ করা যায়নি।'};
  function logLabResult(result){console.log('CRLAB_DIAGNOSTIC',result.state,result.reason||'-',result.stage||'-',result.httpStatus||'-',result.idleMinutes??'-');}
  async function replyLab(ctx,result){
    logLabResult(result);
    const note=labNotes[result.reason]||labNotes[result.state]||labNotes.UNAVAILABLE;
    return ctx.reply(note+(result.idleMinutes!=null?'\\nIdle timeout: '+result.idleMinutes+' minutes':''),result.url?{reply_markup:{inline_keyboard:[[{text:'TEST RUNNER খোলো',url:result.url}]]}}:{});
  }
  bot.command('crlabstart',async ctx=>{
    if(!await adminPrivate(ctx))return;
    return replyLab(ctx,await startTestCodespace());
  });
  bot.command('crlabcheck',async ctx=>{
    if(!await adminPrivate(ctx))return;
    return replyLab(ctx,await checkTestCodespace());
  });
  // A single read-only diagnostic on boot; no wakeup or order dispatch.
  if(process.env.EH_CODESPACES_TEST_TOKEN)void checkTestCodespace().then(logLabResult).catch(()=>console.warn('CRLAB_DIAGNOSTIC CHECK_FAILED'));
  bot.command('crlink', async ctx => {
    if (!await adminPrivate(ctx)) return;
    try {
      checkEnabled();
      if (pinBridge.length < 32) return ctx.reply('Chrome ডেস্কটপের সংযোগ এখনও প্রস্তুত হয়নি।');
      const input = ctx.message.text.trim().split(/\s+/).slice(1);
      let message = 'Chrome ড্যাশবোর্ড খুলে Crunchyroll-এর ইমেইল দাও। লিংকটি একবার ব্যবহার করা যাবে।';
      if (input.length) {
        const [email, action = 'prepare'] = input;
        if (input.length > 2 || !['prepare', 'approved', 'retry'].includes(action)) {
          return ctx.reply('ব্যবহার /crlink email। অনুমোদনের পরে /crlink email approved। লিংকের মেয়াদ শেষ হলে /crlink email retry।');
        }
        const stock = byEmail(email,true);
        loginRequests.set(stock.id, { id: randomUUID(), email: normalized(stock.email), action, at: Date.now(), chatId: ctx.chat.id, explicitLogin: true });
        console.log('CR_ADMIN_LOGIN_REQUEST',stock.id,action);
        message = `${stock.id} · রানার ওই অ্যাকাউন্টের লগইন যাচাই করবে। মেইলে অনুমোদন চাইলে অনুমোদন দিয়ে /crlink ${stock.email} approved পাঠাও। লিংকের মেয়াদ শেষ হলে approved-এর জায়গায় retry দাও।`;
      }
      const grant = storeDesktopToken(desktopLinks, 15 * 60 * 1000);
      return ctx.reply(message, {
        reply_markup: { inline_keyboard: [[{ text: 'Chrome ড্যাশবোর্ড খোলো', url: desktopUrl + '/access#' + grant }]] }
      });
    } catch (error) { return reject(ctx, error); }
  });
  // Read-only inspection requests are separate from profile mutation jobs.
  async function queueMembership(ctx,stock,kind='membership',manualMapping=null){
    checkEnabled();
    if(pinBridge.length<32)throw Error('Runner connection is unavailable.');
    if(!isCrunchyrollStock(stock))throw Error('Select an active Crunchyroll stock.');
    const existing=membershipChecks.get(stock.id);
    if(existing&&existing.expires>Date.now()&&existing.state!=='done')return ctx.reply('Membership check already queued for '+stock.id+'.');
    const id=randomUUID(),email=normalized(stock.email),chatId=String(ctx.chat.id);
    const request={id,email,chatId,kind,at:Date.now(),expires:Date.now()+membershipTTL,state:'preparing',...(manualMapping?{manualMapping}:{})};
    membershipChecks.set(stock.id,request);
    try{const message=await ctx.reply(scanUi.loading(stock,email,kind,0),{parse_mode:'HTML'});request.messageId=message?.message_id;request.state='queued';}
    catch(e){if(membershipChecks.get(stock.id)===request)membershipChecks.delete(stock.id);throw e;}
    loginRequests.set(stock.id,{id:randomUUID(),email,action:'prepare',at:Date.now(),chatId,...(connectionDrafts.has(stock.id)?{explicitLogin:true}:{})});
  }
  bot.command('crcheck',async ctx=>{
    if(!await adminPrivate(ctx))return;
    const key=extractAccount(String(ctx.message?.text||'').replace(/^\/crcheck(?:@\w+)?\s*/i,''));
    if(!key)return ctx.reply('Usage: /crcheck account@example.com — send one unambiguous account.');
    try{return await queueMembership(ctx,/^STK-[\w-]+$/i.test(key)?current(key.toUpperCase()):byEmail(key));}
    catch(e){return reject(ctx,e);}
  });
  bot.command('crsync',async ctx=>{
    if(!await adminPrivate(ctx))return;
    const key=extractAccount(String(ctx.message?.text||'').replace(/^\/crsync(?:@\w+)?\s*/i,''));
    if(!key)return ctx.reply('Usage: /crsync STK-0003 — send one unambiguous account.');
    try{return await queueMembership(ctx,/^STK-[\w-]+$/i.test(key)?current(key.toUpperCase()):byEmail(key),'profile-sync');}
    catch(e){return reject(ctx,e);}
  });
  bot.action(/^crsync:again:(STK-[\w-]+)$/,async ctx=>{
    await ctx.answerCbQuery();if(!await adminPrivate(ctx))return;
    try{return await queueMembership(ctx,current(ctx.match[1]),'profile-sync');}catch(e){return reject(ctx,e);}
  });

  const mappingBusy=stock=>Object.values(jobs()).some(j=>j.stockId===stock.id&&(['queued','running','review'].includes(j.status)||committing.has(j.id)));
  async function mappingScreen(ctx,d,edit=false){
    const done=d.pairs.length===d.live.length,selected=d.selected;
    const rows=d.pairs.map(p=>d.targets.find(t=>t.id===p.profileId).name+' → '+d.live.find(t=>t.route===p.route).name);
    const keyboard=[];
    const button=(text,action,index=0)=>({text,callback_data:'crmap:'+action+':'+d.id+':'+d.rev+':'+index});
    if(done)keyboard.push([button('CONFIRM & SYNC','confirm')]);
    else if(selected===null)d.live.forEach((p,i)=>{if(!d.pairs.some(x=>x.route===p.route))keyboard.push([button(p.name,'live',i)]);});
    else d.targets.forEach((p,i)=>{if(!d.pairs.some(x=>x.profileId===p.id))keyboard.push([button(p.name+(p.assigned?' · ASSIGNED':''),'stock',i)]);});
    if(d.pairs.length||selected!==null)keyboard.push([button('RESET','reset')]);
    keyboard.push([button('CANCEL','cancel')]);
    const msg='<b>IDENTITY MAPPING</b>\n<blockquote>'+escapeHtml(d.stockId)+' · Crunchyroll</blockquote>\n'+
      (rows.length?'<b>MAPPING PREVIEW</b>\n'+rows.map(escapeHtml).join('\n')+'\n\n':'')+
      (done?'নিশ্চিত হলে Confirm করো। Runner আবার লাইভ তালিকা যাচাই করবে।\nCustomer Link, Order ID, Expiry ও PIN অপরিবর্তিত থাকবে।':
      selected===null?'SELECT LIVE PROFILE':'<b>'+escapeHtml(d.live[selected].name)+'</b>\nSELECT ORIGINAL STOCK PROFILE');
    const options={parse_mode:'HTML',reply_markup:{inline_keyboard:keyboard}};
    if(edit&&typeof ctx.editMessageText==='function')try{return await ctx.editMessageText(msg,options);}catch{}
    return ctx.reply(msg,options);
  }
  bot.action(/^crmap:open:(STK-\d{4}):(\d{13})$/,async ctx=>{
    await ctx.answerCbQuery();if(!await adminPrivate(ctx))return;
    try{
      const stock=current(ctx.match[1]),scan=membershipChecks.get(ctx.match[1]);
      const candidates=mappingCandidates(stock);
      if(!candidates||Date.parse(candidates.scanAt)!==Number(ctx.match[2])||scan?.state!=='done'||scan.email!==candidates.email||mappingBusy(stock))throw Error('Mapping unavailable. Scan again after active jobs finish.');
      const d={...candidates,id:randomUUID().replace(/-/g,''),rev:0,selected:null,pairs:[],expires:Math.min(Date.now()+10*60*1000,Date.parse(candidates.scanAt)+15*60*1000)};
      mappingDrafts.set(String(ctx.from.id),d);return mappingScreen(ctx,d);
    }catch(e){return reject(ctx,e);}
  });
  bot.action(/^crmap:(live|stock|reset|cancel|confirm):([a-f0-9]{32}):(\d{1,3}):([0-4])$/,async ctx=>{
    await ctx.answerCbQuery();if(!await adminPrivate(ctx))return;
    const owner=String(ctx.from.id),d=mappingDrafts.get(owner),op=ctx.match[1],i=Number(ctx.match[4]);
    if(!d||d.id!==ctx.match[2]||d.rev!==Number(ctx.match[3])||d.expires<=Date.now())return ctx.reply('Mapping preview expired. Scan again.');
    try{
      if(op==='cancel'){mappingDrafts.delete(owner);return ctx.reply('Mapping cancelled. Stock unchanged.');}
      const stock=current(d.stockId),fresh=mappingCandidates(stock);
      if(!fresh||fresh.stockProof!==d.stockProof||fresh.scanAt!==d.scanAt||fresh.email!==d.email||mappingBusy(stock))throw Error('Stock changed or job active. Scan again.');
      if(op==='confirm'){
        if(d.pairs.length!==d.targets.length||d.selected!==null)throw Error('Confirm all profile pairs first.');
        mappingDrafts.delete(owner);return await queueMembership(ctx,stock,'profile-sync',d);
      }
      if(op==='reset'){d.pairs=[];d.selected=null;}
      if(op==='live'){
        if(d.selected!==null||!d.live[i]||d.pairs.some(p=>p.route===d.live[i].route))throw Error('Select an unused live profile.');
        d.selected=i;
      }
      if(op==='stock'){
        if(d.selected===null||!d.targets[i]||d.pairs.some(p=>p.profileId===d.targets[i].id))throw Error('Select an unused stock profile.');
        d.pairs.push({route:d.live[d.selected].route,profileId:d.targets[i].id});d.selected=null;
      }
      d.rev++;return mappingScreen(ctx,d,true);
    }catch(e){mappingDrafts.delete(owner);return reject(ctx,e);}
  });

  async function syncNotice(stock,request,report,reason='SCAN_EXPIRED',attempts=0){
    const explanation={DEPLOYMENT_CANCELLED:'Previous scan cancelled by deployment',CHROME_TAB_CRASHED:'Chrome tab crashed',CHROME_TAB_RECOVERY_FAILED:'Chrome recovery failed',ACCOUNT_EMAIL_MISMATCH:'Account email did not match',CRUNCHYROLL_EMAIL_DOES_NOT_MATCH_WORKER_KEY:'Account email did not match',CRUNCHYROLL_PROFILE_SELECTION_REQUIRED:'Profile selection required',CHROME_RECOVERY_PROFILE_REQUIRED:'Profile access required',VERIFICATION_REQUIRED:'Login approval required',SIGN_IN_REQUIRED:'Sign-in required',STOCK_JOB_ACTIVE:'Another Stock job is active',SCAN_EXPIRED:'Scan expired before verification',INCOMPLETE_PROFILE_SNAPSHOT:'Complete profile list could not be verified',STOCK_SYNC_FAILED:'Stock synchronization could not be saved'}[reason]||'Profile scan could not be verified';
    const draft=connectionDrafts.get(stock.id);
    if(draft){
      const msg=report&&draft.phase==='verified'?'<b>֎ ACCOUNT VERIFIED</b>\n<blockquote>'+escapeHtml(stock.email)+'\nMembership: ACTIVE\nProfiles: '+report.liveCount+'/5\nPrimary: '+escapeHtml(draft.primary.name)+'\nExpiry (admin entered): '+escapeHtml(stock.originalExpiry)+'\nSelling price: ৳'+stock.price+'</blockquote>\nStock এখনো Save হয়নি। Confirm করে Primary-এর actual PIN দাও।':'֎ ACCOUNT VERIFICATION INCOMPLETE\n'+escapeHtml(explanation)+'\nStock was not saved.';
      const options={parse_mode:'HTML',reply_markup:report&&draft.phase==='verified'?{inline_keyboard:[[{text:'SAVE STOCK & IMPORT PRIMARY',callback_data:'crconnect:import:'+stock.id,style:'success'}],...connectionButtons(stock.id,true).inline_keyboard]}:connectionButtons(stock.id,true)};
      try{if(request.messageId){await bot.telegram.editMessageText(Number(request.chatId),request.messageId,undefined,msg,options);return;}}catch{}
      await bot.telegram.sendMessage(Number(request.chatId),msg,options);return;
    }
    const msg=scanUi.profileReport(stock,request.email,report,explanation,attempts)+(request.manualMapping&&report?'\n\n<b>IDENTITY LINKED · STOCK UPDATED</b>':'');
    const keyboard=[];
    if(report&&mappingCandidates(stock)&&!mappingBusy(stock))keyboard.push([{text:'MANUAL MAPPING',callback_data:'crmap:open:'+stock.id+':'+Date.parse(report.at)}]);
    keyboard.push([{text:'↻ SCAN AGAIN',callback_data:'crsync:again:'+stock.id}]);
    const options={parse_mode:'HTML',reply_markup:{inline_keyboard:keyboard}};
    try{if(request.messageId){await bot.telegram.editMessageText(Number(request.chatId),request.messageId,undefined,msg,options);return;}}catch(e){if(/message is not modified/i.test(e.description||e.message||''))return;}
    await bot.telegram.sendMessage(Number(request.chatId),msg,options);
  }
  bot.action(/^crcheck:again:(STK-[\w-]+)$/,async ctx=>{
    await ctx.answerCbQuery();if(!await adminPrivate(ctx))return;
    try{return await queueMembership(ctx,current(ctx.match[1]));}catch(e){return reject(ctx,e);}
  });
  async function membershipNotice(stock,request,result){
    const draft=connectionDrafts.get(stock.id);
    if(draft){
      const msg=result?.status==='Active'?'✓ MEMBERSHIP ACTIVE · Checking existing profiles…':'Membership not verified as active. No stock saved.';
      const opts={reply_markup:connectionButtons(stock.id,result?.status!=='Active')};
      try{if(request.messageId){await bot.telegram.editMessageText(Number(request.chatId),request.messageId,undefined,msg,opts);return;}}catch{}
      await bot.telegram.sendMessage(Number(request.chatId),msg,opts);return;
    }
    const grant=storeDesktopToken(desktopLinks,15*60*1000);
    const msg=scanUi.membershipReport(stock,request.email,result);
    const opts={parse_mode:'HTML',reply_markup:{inline_keyboard:[
      [{text:'↻ CHECK AGAIN',callback_data:'crcheck:again:'+stock.id}],
      [{text:'OPEN ACCOUNT DASHBOARD',url:desktopUrl+'/access#'+grant}]
    ]}};
    try{if(request.messageId){await bot.telegram.editMessageText(Number(request.chatId),request.messageId,undefined,msg,opts);return;}}catch(e){if(/message is not modified/i.test(e.description||e.message||''))return;}
    await bot.telegram.sendMessage(Number(request.chatId),msg,opts);
  }
  function eligiblePrimeStock(stock) {
    return Boolean(stock && /^(?:amazon\s+prime|prime\s+video|prime)(?:$|\s)/i.test(String(stock.product || '').trim()) &&
      !['Archived','Expired','Inactive'].includes(stock.status) &&
      !['Archived','Expired','Inactive'].includes(stock.lifecycleStatus) && emailPattern.test(normalized(stock.email)));
  }

  // Amazon uses the existing admin-only, one-use runner access grant.
  // The profile action is confirmed against the visible signed-in account.
  async function openPrimeControl(ctx,withName){
    if(!await adminPrivate(ctx))return;
    try{
      checkEnabled();
      if(pinBridge.length<32)return ctx.reply('Chrome runner connection is not configured.');
      const raw=String(ctx.message?.text||'').replace(/^\/[^\s]+\s*/,'').trim();
      const scoped = withName && raw.match(/^(\S+)\s+add\s+(.+)$/i);
      if (scoped) {
        const [, identifier, profileName] = scoped;
        const matches = stocks.filter(stock => eligiblePrimeStock(stock) &&
          (stock.id.toUpperCase() === identifier.toUpperCase() || normalized(stock.email) === normalized(identifier)));
        if (matches.length !== 1) return ctx.reply('Prime Video Stock পাওয়া যায়নি। Stock ID বা ইমেইল মিলিয়ে আবার দাও।');
        const stock = matches[0];
        const name = profileName.trim();
        if (!profileNameValid(name) || /[\p{Cf}]/u.test(name)) return ctx.reply('প্রোফাইলে ব্যবহারের জন্য একটি নাম দাও।');
        if (typeof stock.password !== 'string' || !stock.password.trim()) return ctx.reply('এই Prime Stock-এ পাসওয়ার্ড সেভ করো।');
        const now = Date.now();
        for (const [id, request] of primeCreateLinks) if (request.expires <= now) primeCreateLinks.delete(id);
        const task = desktopToken();
        primeCreateLinks.set(task, { stockId: stock.id, email: normalized(stock.email), name, expires: now + 15 * 60 * 1000 });
        const access = storeDesktopToken(desktopLinks, 15 * 60 * 1000);
        return ctx.reply('Prime Video · '+stock.id+'\nনতুন প্রোফাইল · '+name+'\nলিংক খুললে কাজ শুরু হবে। Amazon OTP চাইলে সেই স্ক্রিনে দাও।', {
          reply_markup: { inline_keyboard: [[{ text: 'START PRIME PROFILE CREATE', url: desktopUrl+'/prime-stock#'+access+'&'+task }]] },
        });
      }
      const name=withName?raw.replace(/^add\s+/i,'').trim():'';
      if(withName&&(!/^add\s+/i.test(raw)||!name||name.length>60||/[\p{Cc}\p{Cf}]/u.test(name)))return ctx.reply('Usage: /primelive add Profile Name');
      if(!withName&&raw)return ctx.reply('Usage: /primelink');
      const grant=storeDesktopToken(desktopLinks,15*60*1000);
      const url=desktopUrl+'/prime-access#'+grant+(name?'&'+encodeURIComponent(name):'');
      return ctx.reply('▶ AMAZON PRIME · PROFILE MANAGEMENT\n\n'+(name?'Profile name: '+name+'\n':'')+'Open the Prime dashboard. Use the signed-in account and confirm CREATE PROFILE. No test mode.',{reply_markup:{inline_keyboard:[[{text:'OPEN PRIME PROFILE MANAGEMENT',url}]]}});
    }catch(error){return reject(ctx,error);}
  }
  bot.command('primelink',ctx=>openPrimeControl(ctx,false));
  bot.command('primelive',ctx=>openPrimeControl(ctx,true));
  function approvalCard(stock,prompt,state,grant){
    const awaiting=state==='approval',verified=state==='verified',cancelled=state==='cancelled';
    const label=cancelled?'✕ ᴄᴀɴᴄᴇʟʟᴇᴅ':awaiting?'⧖ ᴀᴡᴀɪᴛɪɴɢ ᴀᴘᴘʀᴏᴠᴀʟ':verified?'✓ ᴠᴇʀɪꜰɪᴇᴅ':'⧖ ᴠᴇʀɪꜰʏɪɴɢ';
    const note=cancelled?'Deployment cancelled this login request. Send a new /crlink command.':awaiting?'Check your email to approve the sign-in request.':verified?'Account verified · continuing requested task.':'Approval step completed · verifying account.';
    const url=desktopUrl+'/access#'+grant;
    const para=text=>({type:'paragraph',text});
    const bold=text=>({type:'bold',text});
    const btn=button=>({type:'button',button});
    const actions=awaiting?[{text:'✓ APPROVED',callback_data:'crapprove:'+prompt.id,style:'success'},{text:'↻ RETRY',callback_data:'crretry:'+prompt.id,style:'primary'}]:[];
    const dashboard={text:'OPEN CHROME DASHBOARD ↗',url};
    const blocks=[para(bold('𝗖ʀᴜɴᴄʜʏʀᴏʟʟ · 𝗟ᴏɢɪɴ')),
      {type:'table',is_bordered:true,is_compact:true,cells:[[{text:[btn({text:prompt.email,copy_text:{text:prompt.email}}),'\n','ꜱᴛᴋ · '+stock.id.replace(/^STK-/,'')]}]]},
      {type:'table',is_compact:true,cells:[[{text:'ʟᴏɢɪɴ ꜱᴛᴀᴛᴜꜱ'},{align:'right',text:btn({text:label,style:verified?'success':awaiting||cancelled?'danger':'primary',disabled:{}})}]]},
      para(note),...(awaiting?[{type:'buttons',align:'center',buttons:actions}]:[]),
      {type:'buttons',align:'center',buttons:[dashboard]},
      {type:'table',is_compact:true,cells:[[{align:'center',text:{type:'underline',text:['모 ᴘᴏᴡᴇʀᴇᴅ ʙʏ ',bold('𝗘𝗛𝟯𝟲𝟬𝗕𝗢𝗧'),' ⌕']}}]]}];
    const html='<b>𝗖ʀᴜɴᴄʜʏʀᴏʟʟ · 𝗟ᴏɢɪɴ</b>\n<blockquote><code>'+escapeHtml(prompt.email)+'</code>\n'+escapeHtml(stock.id)+'</blockquote>\nʟᴏɢɪɴ ꜱᴛᴀᴛᴜꜱ · <b>'+label+'</b>\n'+escapeHtml(note)+'\n\n<u>모 ᴘᴏᴡᴇʀᴇᴅ ʙʏ <b>𝗘𝗛𝟯𝟲𝟬𝗕𝗢𝗧</b> ⌕</u>';
    return {blocks,html,options:{parse_mode:'HTML',reply_markup:{inline_keyboard:[...(awaiting?[actions]:[]),[dashboard]]}}};
  }
  async function renderApproval(stock,prompt,ref,state){
    const card=approvalCard(stock,prompt,state,storeDesktopToken(desktopLinks,15*60*1000));
    const chat_id=Number(ref.chatId);
    const telegram=bot.telegram;
    if(ref.messageId){
      try{
        if(ref.mode==='rich')await telegram.callApi('editMessageText',{chat_id,message_id:ref.messageId,rich_message:{blocks:card.blocks},reply_markup:{inline_keyboard:[]}});
        else await telegram.editMessageText(chat_id,ref.messageId,undefined,card.html,card.options);
        return;
      }catch(e){
        if(/message is not modified/i.test(e.description||e.message||''))return;
        console.warn('CR_APPROVAL_EDIT_FAILED',stock.id,e.code||e.name);
        // Preserve existing message on transient failures; do not send duplicates.
        if(!/message to edit not found|message can.t be edited/i.test(e.description||e.message||''))throw e;
        ref.messageId=null;
      }
    }
    let sent;
    if(typeof telegram.callApi==='function'){
      try{sent=await telegram.callApi('sendRichMessage',{chat_id,rich_message:{blocks:card.blocks}});ref.mode='rich';}
      catch(e){if(!/400|bad request|method not found|unsupported/i.test(e.description||e.message||''))throw e;console.warn('CR_APPROVAL_RICH_FALLBACK',stock.id); }
    }
    if(!sent){sent=await telegram.sendMessage(chat_id,card.html,card.options);ref.mode='html';}
    if(sent?.message_id)ref.messageId=sent.message_id;
  }
  async function closeApproval(stock,verified=false){
    const prompt=approvalPrompts.get(stock.id);
    if(!prompt||prompt.email!==normalized(stock.email))return;
    const state=verified?'verified':'profile-selection';
    if(prompt.state===state&&prompt.renderedState===state)return;
    prompt.state=state;
    const results=await Promise.allSettled((prompt.messages||[]).map(ref=>renderApproval(stock,prompt,ref,state)));
    if(results.every(r=>r.status==='fulfilled')){
      prompt.renderedState=state;
      if(verified&&approvalPrompts.get(stock.id)===prompt)approvalPrompts.delete(stock.id);
    }
  }
  async function notifyApproval(stock) {
    const existing=approvalPrompts.get(stock.id);
    if(existing&&existing.email===normalized(stock.email)&&existing.state==='approval'&&Date.now()-existing.at<15*60*1000)return;
    const recipients=new Set(Object.values(jobs()).filter(j=>j.stockId===stock.id&&j.email===normalized(stock.email)&&['queued','running'].includes(j.status)).map(j=>String(j.chatId)));
    const request=loginRequests.get(stock.id);
    if(request?.email===normalized(stock.email)&&request.chatId)recipients.add(String(request.chatId));
    const inspection=membershipChecks.get(stock.id);
    if(inspection?.email===normalized(stock.email)&&inspection.expires>Date.now()&&inspection.state!=='done')recipients.add(String(inspection.chatId));
    const ids=[...(recipients.size?recipients:adminIds)].map(String).filter(id=>/^[1-9]\d{0,14}$/.test(id));
    if(!ids.length){console.warn('CR_APPROVAL_NO_RECIPIENT',stock.id);return;}
    const prompt={id:randomUUID(),email:normalized(stock.email),at:Date.now(),state:'approval',recipients:ids,messages:[]};
    approvalPrompts.set(stock.id,prompt);
    const sent=await Promise.allSettled(ids.map(async id=>{
      const ref=existing?.email===prompt.email&&existing.messages?.find(x=>x.chatId===id)||{chatId:id};
      // Keep membership check receipt separate; do not overwrite its final result.
      await renderApproval(stock,prompt,ref,'approval');
      prompt.messages.push(ref);
      if(prompt.state!=='approval')await renderApproval(stock,prompt,ref,prompt.state);
    }));
    if(sent.every(x=>x.status==='rejected')&&approvalPrompts.get(stock.id)===prompt){approvalPrompts.delete(stock.id);console.warn('CR_APPROVAL_NOTICE_FAILED',stock.id);}
    else console.log('CR_APPROVAL_NOTICE_SENT',stock.id);
  }
  bot.action(/^(crapprove|crretry):([a-f0-9-]{36})$/,async ctx=>{
    if(!await adminPrivate(ctx))return;
    const entry=[...approvalPrompts.entries()].find(([,p])=>p.id===ctx.match[2]);
    const stock=entry&&current(entry[0]),prompt=entry?.[1];
    if(!stock||!prompt||prompt.state!=='approval'||Date.now()-prompt.at>=15*60*1000||!prompt.recipients.includes(String(ctx.chat.id))||!isCrunchyrollStock(stock)||normalized(stock.email)!==prompt.email||loginHolds.get(stock.id)!==prompt.email||loginHoldMeta.get(stock.id)?.approval!==true)return ctx.answerCbQuery('Browser আর এই অনুমোদনের জন্য অপেক্ষা করছে না। সর্বশেষ স্ট্যাটাস দেখুন।',{show_alert:true});
    if(loginRequests.get(stock.id)?.action=== (ctx.match[1]==='crapprove'?'approved':'retry'))return ctx.answerCbQuery('Request already sent.');
    loginRequests.set(stock.id,{id:randomUUID(),email:prompt.email,action:ctx.match[1]==='crapprove'?'approved':'retry',at:Date.now(),chatId:ctx.chat.id});
    return ctx.answerCbQuery('Request sent. Waiting for browser verification.',{show_alert:true});
  });
  const accountForCommand = key => /^STK-[\w-]+$/i.test(key) ? current(key.toUpperCase()) : byEmail(key);
  const commandHelp = [
    'Stock আর Crunchyroll একসাথে',
    '/primport ইমেইল Primary Name | NONE — বিদ্যমান Primary স্টকে যোগ করুন',
    '/primport ইমেইল Old Name -> New Name | NONE — Primary নাম বদলে Stock-এ যোগ (PIN থাকলে NONE-এর বদলে PIN)',
    '/pradd ইমেইল — এক লাইনে একটি নতুন নাম',
    '/prrmv ইমেইল 2 4 — স্পেস দিয়ে স্লট নম্বর',
    '/rep ইমেইল — এক লাইনে 2 Nova, পরের লাইনে 4 Mira',
    '/ren ইমেইল — এক লাইনে 2 Nova, পরের লাইনে 4 Mira',
    '',
    'শুধু Crunchyroll',
    '/crcheck ইমেইল — Membership status (read-only)',
    '/crlive ইমেইল add — প্রতি লাইনে একটি নতুন নাম',
    '/crlive ইমেইল delete — প্রতি লাইনে একটি বর্তমান নাম',
    '/crlive ইমেইল replace — প্রতি লাইনে Old Name to New Name',
    '/crlive ইমেইল rename — প্রতি লাইনে Old Name to New Name',
    '',
    'লাইনগুলো একই মেসেজে পাঠাও। নাম দেখে Confirm চাপো।'
  ].join('\n');
  bot.command('crhelp', async ctx => {
    if (!await adminPrivate(ctx)) return;
    const email = 'account@example.com';
    const examples = [
      '<b>Stock আর Crunchyroll একসাথে</b>',
      `<pre>/primport ${email} Primary Name | NONE</pre>`,
      `<pre>/primport ${email} Old Name -> New Name | NONE</pre>`,
      `<pre>/pradd ${email}\nNova\nMira</pre>`,
      `<pre>/prrmv ${email} 2 4</pre>`,
      `<pre>/ren ${email}\n2 Nova\n4 Mira</pre>`,
      `<pre>/rep ${email}\n2 Nova\n4 Mira</pre>`,
      '<b>শুধু Crunchyroll</b>',
      `<pre>/crcheck ${email}</pre>`,
      `<pre>/crlive ${email} add\nNova\nMira</pre>`,
      `<pre>/crlive ${email} delete\nKenzo\nNeko</pre>`,
      `<pre>/crlive ${email} rename\nKenzo to Nova\nNeko to Mira</pre>`,
      `<pre>/crlive ${email} replace\nKenzo to Nova\nNeko to Mira</pre>`,
      'একটা বক্স কপি করো। নিজের ইমেইল, স্লট ও নাম বসিয়ে একই মেসেজে পাঠাও। তালিকা মিলিয়ে Confirm চাপো।',
      `<pre>/repstatus ${email}</pre>`,
      'Chrome ড্যাশবোর্ড খুলতে /crlink দাও।'
    ];
    return ctx.reply(examples.join('\n'), { parse_mode: 'HTML' });
  });
  bot.command('crlive', async ctx => {
    if (!await adminPrivate(ctx)) return;
    const match = ctx.message.text.match(/^\/crlive(?:@\w+)?\s+(\S+)\s+(add|delete|replace|rename)\s+(.+)$/is);
    if (!match) return ctx.reply(commandHelp);
    const operation = match[2].toLowerCase();
    const mode = `${operation === 'delete' ? 'remove' : operation}-live`;
    try { return await preview(ctx, accountForCommand(match[1]), match[3], mode, true); }
    catch (error) { return reject(ctx, error); }
  });
  for (const [command, mode] of [['primport', 'adopt'], ['rep', 'replace'], ['ren', 'rename'], ['pradd', 'add'], ['prrmv', 'remove']]) {
    bot.command(command, async ctx => {
      if (!await adminPrivate(ctx)) return;
      const match = ctx.message.text.match(/^\/\w+(?:@\w+)?\s+(\S+)\s+(.+)$/s);
      if (!match) return ctx.reply(commandHelp);
      const key = match[1];
      try {
        const stock = accountForCommand(key);
        const removal = match[2].trim();
        const explicitName = removal.match(/^name\s*:\s*(.+)$/is);
        const namedRemoval = mode === 'remove' && (explicitName || !slotList.test(removal));
        const input = mode === 'remove' && explicitName ? explicitName[1].trim() : removal;
        return await preview(ctx, stock, input,
          namedRemoval ? 'remove-live' : mode);
      }
      catch (e) { return reject(ctx, e); }
    });
  }
  bot.action(/^crrep:remove:(STK-[\w-]+):([^:]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    try {
      checkEnabled();
      const stock=current(ctx.match[1]),profile=stock?.profiles?.find(p=>p.id===ctx.match[2]);
      if(!isCrunchyrollStock(stock)||!profile)throw Error('Stock profile not found.');
      const error=expiredRemovalError(data,stock,profile);if(error)throw Error(error);
      const slot=active(stock).findIndex(p=>p.id===profile.id)+1;
      if(slot<1)throw Error('Profile no longer active.');
      return await preview(ctx,stock,String(slot),'remove');
    } catch(e){return reject(ctx,e);}
  });

  const exampleButton=value=>[{text:'COPY EXAMPLE',copy_text:{text:value}}];
  const exampleBlock=value=>'\n\nEXAMPLE (edit before sending)\n<pre>'+escapeHtml(value)+'</pre>';
  async function renamePinPrompt(ctx,stock,f){
    const available=active(stock).map((p,i)=>({p,slot:i+1})).filter(({p})=>setupEligible(stock,p,data.orders||[]));
    const names=['Nova','Mira','Kiro','Sora','Shio'];
    const sample=available.map((_,i)=>names[i]+' 0427').join('\n');
    const msg='<b>SET PROFILE NAME &amp; PIN</b>\n'+available.map(({p,slot})=>slot+' · '+escapeHtml(p.profile)).join('\n')+
      '\n\nসব Available Profile বদলাতে তালিকার ক্রমে নতুন নাম ও Space দিয়ে ৪ ডিজিটের PIN লিখো। সিরিয়াল লাগবে না।\nশুধু নির্দিষ্ট Profile বদলাতে Slot Number সহ লিখো (যেমন 2 Nova 0427)।'+exampleBlock(sample);
    return ctx.reply(msg,{parse_mode:'HTML',reply_markup:{inline_keyboard:[exampleButton(sample)]}});
  }

  bot.action(/^crrep:(stock|rename|renamepin|add|pin|pinremove):(STK-[\w-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    try {
      checkEnabled();
      const stock = current(ctx.match[2]);
      if (!isCrunchyrollStock(stock)) throw Error('Active Crunchyroll stock not found.');
      if(connectionDrafts.has(stock.id))throw Error('Save the verified connection first.');
      const mode = ctx.match[1] === 'renamepin' ? 'rename-pin' : ctx.match[1] === 'pinremove' ? 'pin-remove' : ctx.match[1] === 'pin' ? 'pin' : ctx.match[1] === 'rename' ? 'rename' : ctx.match[1]==='add'?'add':'replace';
      flow.set(ctx.from.id, { mode: 'crunchyrollReplace', operation: mode, stockId: stock.id });
      if(mode==='rename-pin'){
        const available=active(stock).map((p,index)=>({p,slot:index+1})).filter(({p})=>setupEligible(stock,p,data.orders||[]));
        if(!available.length){flow.delete(ctx.from.id);return ctx.reply('কোনো Available Profile নেই। Account active এবং expired customer release হয়েছে কি না দেখুন।');}
        const f=flow.get(ctx.from.id);f.selectedIds=available.map(({p})=>p.id);
        return renamePinPrompt(ctx,stock,f);
      }
      if(mode==='pin'||mode==='pin-remove'){
        const available=active(pinPlanStock(stock)).filter(p=>isAvailableProfile(p)&&!blocked(stock,p,data.orders||[],'pin').length);
        if(!available.length){flow.delete(ctx.from.id);return ctx.reply('No available unassigned profile.');}
        const sample=available[0].profile+(mode==='pin-remove'?'':' 0427');
        return ctx.reply('<b>'+(mode==='pin-remove'?'REMOVE PROFILE PIN':'MANAGE PROFILE PIN')+'</b>\n'+available.map(p=>escapeHtml(p.profile)).join('\n')+'\n\n'+(mode==='pin-remove'?'এক লাইনে একটি Profile Name লিখো।':'এক লাইনে Existing Profile Name এবং Space দিয়ে নতুন ৪ ডিজিটের PIN লিখো।')+exampleBlock(sample),{parse_mode:'HTML',reply_markup:{inline_keyboard:[exampleButton(sample)]}});
      }
      if(mode==='add')return ctx.reply('<b>CREATE PROFILES</b>\nএক লাইনে একটি নাম। PIN চাইলে Space দিয়ে ৪ ডিজিট লিখো।'+exampleBlock('Nova 4827'),{parse_mode:'HTML',reply_markup:{inline_keyboard:[exampleButton('Nova 4827')]}});
      return ctx.reply([`${mode === 'rename' ? 'Rename' : 'Replace'} Crunchyroll profiles for ${stock.email}`,inputHelp].join('\n'));
    } catch (e) { return reject(ctx, e); }
  });
  bot.action(/^crrep:(yes|no):([a-f0-9-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const key = String(ctx.from.id);
    const entry = pending.get(key);
    if (!entry || entry.id !== ctx.match[2] || entry.expires < Date.now()) return ctx.reply('Preview expired. Send the command again.');
    if (ctx.match[1] === 'no') {
      pending.delete(key);
      return ctx.reply('Profile change cancelled.');
    }
    try {
      const { plan, id } = entry;
      const stock = byEmail(plan.email);
      await recoverTimedOutJobs(stock.id);
      const mapping=membershipChecks.get(stock.id);
      if(mapping?.manualMapping&&mapping.state!=='done'&&mapping.expires>Date.now())throw Error('Identity mapping is being verified. Complete it before starting another profile action.');
      if (pending.get(key) !== entry) return ctx.reply('এই Preview-এর সর্বশেষ অবস্থা দেখো।');
      const old=plan.mode==='pin'?pinSupersededJobs(stock,plan):[];
      if(plan.mode==='pin'&&JSON.stringify(old.map(j=>j.id).sort())!==JSON.stringify((plan.supersedes||[]).slice().sort()))throw Error('PIN review changed; open Stock and send again.');
      const blocker = Object.values(jobs()).findLast(j=>j.stockId===stock.id&&(['queued','running','review'].includes(j.status)||committing.has(j.id))&&!(plan.mode==='pin'&&replaceablePinReview(j,stock)));
      if (blocker) {
        return replyJobStatus(ctx, blocker, 'নতুন কাজটি এখনও কিউতে যায়নি। নিচের পুরোনো কাজটি শেষ করে এই Preview-তে আবার Confirm চাপো।');
      }
      if (stock?.id !== plan.stockId || !samePlan(plan, plan.mode==='pin'?pinPlanStock(stock):stock)) throw Error('Stock changed. Send the command again.');
      pending.delete(key);
      const queuedAt = Date.now();
      const job = { ...plan, id: 'crrep-' + id, status: 'queued', chatId: ctx.chat.id,
        messageId: ctx.callbackQuery?.message?.message_id, queuedAt, createdAt: new Date(queuedAt).toISOString() };
      const held=active(stock).filter(p=>job.targets.some(t=>t.profileId===p.id)).map(p=>[p,p.reservedForItemId]);
      const oldState=old.map(j=>[j,{status:j.status,reason:j.reason,supersededBy:j.supersededBy,previousReason:j.previousReason,targets:j.targets,names:j.names,profilePins:j.profilePins,partialCount:j.partialCount,supersededProfiles:j.supersededProfiles}]);
      for(const [p] of held)p.reservedForItemId=job.id;
      for(const j of old){
        const moved=new Set(held.filter(([,hold])=>hold===j.id).map(([p])=>p.id));
        const remaining=new Set(active(stock).filter(p=>p.reservedForItemId===j.id).map(p=>p.id));
        const indexes=j.targets.flatMap((t,i)=>remaining.has(t.profileId)?[i]:[]);
        j.supersededProfiles=[...(j.supersededProfiles||[]),...j.targets.filter(t=>moved.has(t.profileId)).map(t=>({profileId:t.profileId,name:t.oldName,by:job.id,at:queuedAt}))];
        if(indexes.length){
          j.targets=indexes.map(i=>j.targets[i]);
          j.names=indexes.map(i=>j.names[i]);
          j.profilePins=indexes.map(i=>j.profilePins[i]);
          // Only unresolved held profiles remain. Previously committed profiles
          // stay committed and cannot be retried via this review.
          j.partialCount=undefined;
        }else{
          j.previousReason=j.reason;j.status='cancelled';j.reason='SUPERSEDED_BY_NEW_PIN';j.supersededBy=job.id;
        }
        committing.add(j.id);
      }
      jobs()[job.id] = job;
      committing.add(job.id);
      try { await save(); } catch (e) {
        delete jobs()[job.id];
        for(const [p,hold] of held)p.reservedForItemId=hold;
        for(const [j,previous] of oldState)Object.assign(j,previous);
        throw e;
      } finally { committing.delete(job.id);for(const j of old)committing.delete(j.id); }
      for(const j of old)void updateTimeline(j);
      return updateTimeline(job);
    } catch (e) { return reject(ctx, e); }
  });


  bot.action(/^crrep:cancel:(crrep-[a-f0-9-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const job = jobs()[ctx.match[1]];
    if (!job || committing.has(job.id) || String(job.chatId) !== String(ctx.chat.id) || job.status !== 'queued') {
      return ctx.reply('The job is no longer queued.');
    }
    const slots = active(current(job.stockId) || {}).filter(p => p.reservedForItemId === job.id);
    const uncertain=job.mode==='pin'&&mutationPossible(job),previousReason=job.reason;
    job.status=uncertain?'review':'cancelled';
    if(uncertain)job.reason='PIN_REVIEW_RETAINED';
    else for(const p of slots)p.reservedForItemId=null;
    try { await save(); }
    catch (error) {
      job.status='queued';job.reason=previousReason;
      for(const p of slots)p.reservedForItemId=job.id;
      return reject(ctx,error);
    }
    return updateTimeline(job);
  });

  bot.action(/^crrep:resume-ren:(crrep-[a-f0-9-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const job = jobs()[ctx.match[1]];
    if (!job || !renameMode(job.mode) || String(job.chatId) !== String(ctx.chat.id)) return ctx.reply('Rename কাজটি পাওয়া যায়নি।');
    const stock = current(job.stockId);
    await recoverTimedOutJobs(job.stockId);
    if (!canResumeRename(job) || committing.has(job.id)) return replyJobStatus(ctx, job);
    const blocker = blockingJob(job.stockId, job.id);
    if (blocker) return replyJobStatus(ctx, blocker, 'পুরোনো Rename চালাতে আগে নিচের কাজটি শেষ করো।');
    if (!samePlan(job, stock, job.status === 'review')) {
      return replyJobStatus(ctx, job, 'Stock বা স্লট বদলেছে। নামগুলো মিলিয়ে নাও।');
    }
    const reserved = active(stock).filter(profile => job.targets.some(target => target.profileId === profile.id));
    const previousReservations = reserved.map(profile => profile.reservedForItemId);
    const previous = { status: job.status, reason: job.reason, reviewCheck: job.reviewCheck,
      resumeRename: job.resumeRename, queuedAt: job.queuedAt };
    for (const profile of reserved) profile.reservedForItemId = job.id;
    Object.assign(job, { status: 'queued', reason: '', reviewCheck: null, resumeRename: true, queuedAt: Date.now() });
    committing.add(job.id);
    try { await save(); }
    catch (error) {
      Object.assign(job, previous);
      reserved.forEach((profile, index) => { profile.reservedForItemId = previousReservations[index]; });
      return reject(ctx, error);
    } finally { committing.delete(job.id); }
    return updateTimeline(job);
  });

  bot.action(/^crrep:resume-pin:(crrep-[a-f0-9-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if(!await adminPrivate(ctx))return;
    const job=jobs()[ctx.match[1]];
    if(!job||String(job.chatId)!==String(ctx.chat.id))return ctx.reply('PIN job not found.');
    const stock=current(job.stockId);
    const plan=pinRetryPlan(job,stock);
    if(!plan||committing.has(job.id))return replyJobStatus(ctx,job);
    if(Object.values(jobs()).some(j=>j.id!==job.id&&j.stockId===job.stockId&&(['queued','running'].includes(j.status)||committing.has(j.id))))return replyJobStatus(ctx,job,'Another job is active.');
    if(!samePlan({...job,...plan},stock,true))return replyJobStatus(ctx,job,'Stock changed; PIN retry blocked.');
    const patch={...plan,status:'queued',reason:'',queuedAt:Date.now(),wakeAt:Date.now()};
    const previous=Object.fromEntries(Object.keys(patch).map(key=>[key,job[key]]));
    committing.add(job.id);
    Object.assign(job,patch);
    try{await save();}catch(error){Object.assign(job,previous);return reject(ctx,error);}finally{committing.delete(job.id);}
    await updateTimeline(job);return replyJobStatus(ctx,job);
  });
  bot.action(/^crrep:resume-add:(crrep-[a-f0-9-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const job = jobs()[ctx.match[1]];
    if (!job || String(job.chatId) !== String(ctx.chat.id)) return ctx.reply('Add কাজটি পাওয়া যায়নি।');
    if (!canResumeAdd(job) || committing.has(job.id)) return replyJobStatus(ctx, job);
    if (!samePlan(job, current(job.stockId), true)) return replyJobStatus(ctx, job, 'Stock বা স্লট বদলেছে।');
    try { await requeueAdd(job); }
    catch (error) { return reject(ctx, error); }
    return replyJobStatus(ctx, job);
  });

  bot.action(/^crrep:retry-ren:(crrep-[a-f0-9-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const job = jobs()[ctx.match[1]];
    if (!job || String(job.chatId) !== String(ctx.chat.id) || !canRetryAsRename(job)) {
      return ctx.reply('এই কাজটি Rename হিসেবে আবার চালানো যাবে না। Job Status দেখো।');
    }
    if (!samePlan(job, current(job.stockId), true)) {
      return ctx.reply('Stock বা স্লটের অবস্থা বদলেছে। আগে লাইভ তালিকা আর Stock মিলিয়ে দেখো।');
    }
    const previous = { mode: job.mode, status: job.status, reason: job.reason, timeline: job.timeline,
      attempts: job.attempts, queuedAt: job.queuedAt };
    job.attempts = [...(job.attempts || []), { mode: job.mode, status: job.status, reason: job.reason,
      timeline: job.timeline, recordedAt: new Date().toISOString() }];
    job.mode = 'rename';
    job.queuedAt = Date.now();
    job.status = 'queued';
    job.reason = '';
    job.timeline = [{ code: 'retryRename', text: stages.retryRename() }];
    try { await save(); }
    catch (error) {
      Object.assign(job, previous);
      return reject(ctx, error);
    }
    await updateTimeline(job);
    return ctx.reply('Rename কিউতে যোগ হয়েছে। Chrome runner চালু হলে আগের টাইমলাইনে ফল আসবে।');
  });
  async function resolveProfileReview(job, state) {
    const stock = current(job.stockId);
    if (committing.has(job.id) || !samePlan(job, stock, true)) throw Error('Stock বা স্লটের অবস্থা বদলেছে।');
    const snapshot = { profiles: stock.profiles, updatedAt: stock.updatedAt, status: stock.status };
    const previous = { status: job.status, reason: job.reason, reviewCheck: job.reviewCheck };
    committing.add(job.id);
    const now = new Date().toISOString();
    if (!liveMode(job.mode)) stock.profiles = stock.profiles.map(profile => profile.id !== job.targets[0].profileId ? profile : {
      ...profile, reservedForItemId: null,
      ...(state === 'reconciled' ? { active: false, status: 'Deleted', deletedAt: now } : {})
    });
    if (state === 'reconciled' && !liveMode(job.mode)) {
      stock.updatedAt = now;
      if (validDate(stock.originalExpiry) && !past(stock.originalExpiry, todayKey())) {
        const assigned = active(stock).filter(profile => linked(profile) || profile.reservedForItemId).length;
        stock.status = assigned ? 'Partially Allocated' : 'Available';
      }
    }
    const undoHistory = state === 'reconciled' && !liveMode(job.mode) ?
      markHistoryReleased(data, stock, [job.targets[0].profileId], now, job.chatId) : () => {};
    job.status = state === 'reconciled' && ['remove', 'remove-live'].includes(job.mode) ? 'done' : 'cancelled';
    job.reason = '';
    job.reviewCheck = { ...job.reviewCheck, state, at: Date.now() };
    try { await save(); }
    catch (error) {
      Object.assign(stock, snapshot);
      undoHistory();
      Object.assign(job, previous);
      throw error;
    } finally { committing.delete(job.id); }
    void updateTimeline(job);
    if (!liveMode(job.mode)) await syncStock(stock).catch(() => {});
  }

  bot.action(/^crrep:rv-(cancel|close):(crrep-[a-f0-9-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const job = jobs()[ctx.match[2]];
    if (!job || String(job.chatId) !== String(ctx.chat.id)) return ctx.reply('এই কাজটি পাওয়া যায়নি।');
    if (job.status !== 'review' || committing.has(job.id)) return replyJobStatus(ctx, job);
    const close = ctx.match[1] === 'close';
    if(close&&job.mode==='pin'&&mutationPossible(job))return ctx.reply('PIN outcome is uncertain. Keep this Stock reserved until the PIN is reconciled.');
    if (!close && !['queued', 'running'].includes(job.reviewCheck?.state)) return replyJobStatus(ctx, job);

    const stock = current(job.stockId);
    const reservations = close ? (stock?.profiles || []).filter(profile => profile.reservedForItemId === job.id) : [];
    const previous = { status: job.status, reason: job.reason, reviewCheck: job.reviewCheck };
    committing.add(job.id);
    job.reviewCheck = { ...job.reviewCheck, state: close ? 'closed' : 'cancelled', at: Date.now() };
    if (close) {
      job.status = 'cancelled';
      job.reason = '';
      for (const profile of reservations) profile.reservedForItemId = null;
    }
    try { await save(); }
    catch (error) {
      Object.assign(job, previous);
      for (const profile of reservations) profile.reservedForItemId = job.id;
      return reject(ctx, error);
    } finally { committing.delete(job.id); }
    void updateTimeline(job);
    if (reservations.length) await syncStock(stock).catch(() => {});
    return replyJobStatus(ctx, job, close ? 'এখন নতুন প্রোফাইল কমান্ড দিতে পারো।' : undefined);
  });

  bot.action(/^crrep:(rv|sr|keep):(crrep-[a-f0-9-]+)$/, async ctx => {
    await ctx.answerCbQuery();
    if (!await adminPrivate(ctx)) return;
    const job = jobs()[ctx.match[2]];
    const manualLiveRenameReview = ctx.match[1] === 'keep' && job?.mode === 'rename-live' && job.status === 'review';
    if ((!canCheckProfile(job) && !manualLiveRenameReview) || committing.has(job.id) || String(job.chatId) !== String(ctx.chat.id)) {
      return ctx.reply('আগের কাজটির সর্বশেষ অবস্থা দেখো।');
    }
    if (ctx.match[1] === 'keep') {
      if (job.mode !== 'rename-live' && job.reviewCheck?.state !== 'uncertain') return ctx.reply('সর্বশেষ যাচাইয়ের ফল দেখো।');
      try { await resolveProfileReview(job, 'manualPresent'); }
      catch (error) { return reject(ctx, error); }
      return ctx.reply(job.mode === 'rename-live'
        ? 'Review বন্ধ হয়েছে; Stock অপরিবর্তিত। Crunchyroll-এর নাম মিলিয়ে প্রয়োজন হলে নতুন command দাও।'
        : 'আগের কাজ বাতিল হয়েছে। স্লটের নাম রাখা হয়েছে। এখন নতুন কমান্ড দিতে পারো।');
    }
    if (ctx.match[1] === 'sr') {
      if (!canCheckDeletion(job) || job.reviewCheck?.state !== 'missing' || Date.now() - job.reviewCheck.at >= reviewTimeout) {
        return ctx.reply('আগে আবার Chrome-এ যাচাই করো।');
      }
      try { await resolveProfileReview(job, 'reconciled'); }
      catch (error) { return reject(ctx, error); }
      return ctx.reply('Stock আপডেট হয়েছে। নতুন প্রোফাইল চাইলে এখন /pradd ব্যবহার করো।');
    }
    if (reviewPending(job.reviewCheck)) return ctx.reply(reviewNote(job.reviewCheck));
    if (!samePlan(job, current(job.stockId), true)) return ctx.reply('Stock বা স্লটের অবস্থা বদলেছে।');
    const previous = job.reviewCheck;
    job.reviewCheck = { id: randomUUID(), state: 'queued', at: Date.now() };
    committing.add(job.id);
    try { await save(); }
    catch (error) { job.reviewCheck = previous; return reject(ctx, error); }
    finally { committing.delete(job.id); }
    void updateTimeline(job);
    return ctx.reply('Chrome-এর যাচাই কিউতে যোগ হয়েছে। ফল আগের টাইমলাইনে আসবে।');
  });

  function authorized(req, res, next) {
    const supplied = (req.get('Authorization') || '').match(/^Bearer (.{1,512})$/)?.[1] || '';
    if (token.length < 32) return res.sendStatus(401);
    if (!equal(supplied, token)) {
      const id = supplied.match(/^cr1\.([\w-]+)\.[\w-]+$/)?.[1];
      if (!id) return res.sendStatus(401);
      const stock = current(Buffer.from(id, 'base64url').toString().split(':')[0]);
      if (!isCrunchyrollStock(stock) || !equal(supplied, workerKey(stock))) return res.sendStatus(401);
      req.workerStockId = stock.id;
    }
    res.set('Cache-Control', 'no-store');
    if(botBootCutoff>deploymentCutoff)return applyDeploymentFence(botBootCutoff).then(()=>next()).catch(()=>res.sendStatus(503));
    next();
  }
  const bridgeAccess = req => pinBridge.length >= 32 && equal(req.get('X-Cr-Profile-Bridge') || '', pinBridge);
  const pinAccess = req => Boolean(req.workerStockId && bridgeAccess(req));
  // A fresh admin YouTube login may recover its current stock association.
  // Both existing runner credentials and the exact pending request are required.
  // No login proof, profile job, stock mutation or password is returned.
  app.post('/api/cr-worker/family-binding-recovery',(req,res)=>{
    res.set('Cache-Control','no-store');
    const familyToken=process.env.YOUTUBE_FAMILY_WORKER_TOKEN||'';
    const presented=(req.get('Authorization')||'').match(/^Bearer (.{1,512})$/)?.[1]||'';
    if(!bridgeAccess(req)||token.length<32||familyToken.length<32||!equal(presented,familyToken))return res.sendStatus(403);
    const {stockId,manager,requestId}=req.body||{};
    if(typeof stockId!=='string'||!/^STK-\d{4}$/.test(stockId)||typeof manager!=='string'||typeof requestId!=='string')return res.sendStatus(400);
    const target=(data.youtubeFamilyManagers||[]).find(m=>m.email===manager);
    const request=target?.loginRequest;
    if(!request||request.id!==requestId||request.explicit!==true||request.state!=='queued'||!(request.until>Date.now()))return res.sendStatus(409);
    const stock=current(stockId);
    if(!isCrunchyrollStock(stock)||!emailPattern.test(normalized(stock.email)))return res.sendStatus(404);
    return res.json({stockId:stock.id,key:workerKey(stock)});
  });

  app.post('/api/cr-worker/desktop-access', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!bridgeAccess(req)) return res.sendStatus(403);
    const { action, ticket, stockId, email } = req.body || {};
    if (typeof ticket !== 'string' || !/^[\w-]{43}$/.test(ticket)) return res.sendStatus(401);
    if (action === 'open') {
      if ((desktopLinks.get(ticket) || 0) <= Date.now()) return res.sendStatus(401);
      const stock = current(stockId);
      if (!isCrunchyrollStock(stock)) return res.sendStatus(404);
      desktopLinks.delete(ticket);
      const admin = storeDesktopToken(desktopAdmins, 12 * 60 * 60 * 1000);
      return res.json({ admin, stockId: stock.id, key: workerKey(stock) });
    }
    if ((desktopAdmins.get(ticket) || 0) <= Date.now()) return res.sendStatus(401);
    if (action === 'prime-create') {
      const jobTicket = req.body?.jobTicket;
      if (typeof jobTicket !== 'string' || !/^[\w-]{43}$/.test(jobTicket)) return res.sendStatus(400);
      const request = primeCreateLinks.get(jobTicket);
      if (!request || request.expires <= Date.now()) return res.sendStatus(404);
      const stock = stocks.find(item => item.id === request.stockId);
      if (!eligiblePrimeStock(stock) || normalized(stock.email) !== request.email ||
          typeof stock.password !== 'string' || !stock.password.trim()) return res.sendStatus(409);
      primeCreateLinks.delete(jobTicket);
      return res.json({ stockId: request.stockId, name: request.name, email: request.email, password: stock.password });
    }
    if (action === 'inventory') {
      const ids = req.body?.stockIds;
      if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => typeof id !== 'string' || !/^STK-\d{4}$/.test(id))) return res.sendStatus(400);
      const rows = [...new Set(ids)].flatMap(id => {
        const stock = current(id);
        return isCrunchyrollStock(stock) && normalized(stock.email) ? [{stockId:id,email:normalized(stock.email)}] : [];
      });
      return res.json({ accounts:rows });
    }
    if (action !== 'select') return res.sendStatus(401);
    let stock;
    try { stock = byEmail(email,true); }
    catch { return res.sendStatus(404); }
    if(req.body?.prepare===true){
      loginRequests.set(stock.id,{id:randomUUID(),email:normalized(stock.email),action:'prepare',at:Date.now(),explicitLogin:true,source:'dashboard-select'});
      console.log('CR_ADMIN_LOGIN_REQUEST',stock.id,'dashboard-select');
    }
    return res.json({ stockId: stock.id, key: workerKey(stock) });
  });
  app.post('/api/cr-worker/login-state',authorized,async(req,res)=>{
    if(!pinAccess(req))return res.sendStatus(403);
    const stock=current(req.workerStockId),email=normalized(req.body?.email),state=req.body?.state;
    if(!isCrunchyrollStock(stock)||email!==normalized(stock.email)||!['approval','verified','profile-selection'].includes(state))return res.sendStatus(400);
    if(state==='approval'){
      loginHolds.set(stock.id,email);profileHolds.delete(stock.id);loginHoldMeta.set(stock.id,{email,approval:true,code:'VERIFICATION_REQUIRED'});
      await notifyApproval(stock);
    }else{
      if(state==='verified'){loginHolds.delete(stock.id);profileHolds.delete(stock.id);loginHoldMeta.delete(stock.id);}
      await closeApproval(stock,state==='verified');
    }
    return res.json({ok:true});
  });
  app.post('/api/cr-worker/session-login', authorized, (req, res) => {
    if (!pinAccess(req)) return res.sendStatus(403);
    const stock = current(req.workerStockId);
    const email = normalized(req.body?.email);
    if (!isCrunchyrollStock(stock) || !email || normalized(stock.email) !== email) return res.sendStatus(404);
    if (typeof stock.password !== 'string' || !stock.password.trim()) return res.sendStatus(422);
    return res.json({ email, password: stock.password });
  });
  app.post('/api/cr-worker/membership-claim',authorized,(req,res)=>{
    if(!pinAccess(req))return res.sendStatus(403);
    const stock=current(req.workerStockId),request=membershipChecks.get(req.workerStockId);
    if(!isCrunchyrollStock(stock)||!request||request.expires<=Date.now()||request.email!==normalized(stock.email)||normalized(req.body?.email)!==request.email||request.state==='done')return res.json({check:null});
    if(request.state==='running'&&request.lease>Date.now())return res.json({check:null});
    request.state='running';request.lease=Date.now()+90000;request.claim=randomUUID();
    request.progressStage=1;
    void editScanStage(stock,request,1);
    return res.json({check:{id:request.id,claim:request.claim,kind:request.kind||'membership'}});
  });
  async function editScanStage(stock,request,stage){
    if(!request.messageId)return;
    // Serialize edits; a delayed loading update must not overwrite the final report.
    request.uiChain=(request.uiChain||Promise.resolve()).catch(()=>{}).then(async()=>{
      if(request.state!=='running'||request.notifying)return;
      await bot.telegram.editMessageText(Number(request.chatId),request.messageId,undefined,scanUi.loading(stock,request.email,request.kind,stage),{parse_mode:'HTML'}).catch(()=>{});
    });
    await request.uiChain;
  }
  app.post('/api/cr-worker/membership-progress',authorized,async(req,res)=>{
    if(!pinAccess(req))return res.sendStatus(403);
    const request=membershipChecks.get(req.workerStockId),stock=current(req.workerStockId),body=req.body||{};
    if(!stock||!request||request.id!==body.id||request.claim!==body.claim||request.state!=='running'||request.expires<=Date.now()||request.notifying)return res.sendStatus(409);
    if(![2,3].includes(body.stage))return res.sendStatus(400);
    if(body.stage>request.progressStage){request.progressStage=body.stage;await editScanStage(stock,request,body.stage);}
    return res.json({ok:true});
  });
  app.post('/api/cr-worker/membership-result',authorized,async(req,res)=>{
    if(!pinAccess(req))return res.sendStatus(403);
    const stock=current(req.workerStockId),request=membershipChecks.get(req.workerStockId),body=req.body||{};
    if(!isCrunchyrollStock(stock)||!request||request.id!==body.id||request.claim!==body.claim||request.email!==normalized(stock.email)||request.expires<=Date.now())return res.sendStatus(409);
    if(request.state==='done')return res.json({ok:true});
    if(request.state!=='running')return res.sendStatus(409);
    if(request.kind==='profile-sync'){
      if(request.notifying)return res.sendStatus(409);
      request.notifying=true;
      await request.uiChain?.catch(()=>{});
      let report=null,reason=/^[A-Z][A-Z0-9_]{0,55}$/.test(body.error||'')?body.error:'INCOMPLETE_PROFILE_SNAPSHOT';
      const attempts=[1,2].includes(body.attempts)?body.attempts:0;
      try{
        const holds = new Set(active(stock).map(profile => profile.reservedForItemId).filter(Boolean));
        const blocked = Object.values(jobs()).some(job => job.stockId === stock.id &&
          (committing.has(job.id) || ['queued','running'].includes(job.status) ||
            (job.status === 'review' && (job.mode !== 'pin' || holds.has(job.id)))));
        if((blocked||(request.manualMapping&&mappingBusy(stock)))&&!body.error)reason='STOCK_JOB_ACTIVE';
        if(body.email&&Array.isArray(body.profiles)&&!body.error&&!blocked&&!(request.manualMapping&&mappingBusy(stock))){
          const oldProfiles=stock.profiles,oldReport=stock.crProfileSync;
          const orderChanges=[];
          const result=request.manualMapping?planManualMapping({...data,stocks},stock,request.manualMapping,body.profiles,body.email):reconcileWithAutoLink(stock,body.profiles,body.email,data.orders||[]);
          const draft=connectionDrafts.get(stock.id);
          if(draft){
            if(draft.phase!=='profiles'||!draft.membershipAt||Date.now()-draft.membershipAt>15*60*1000)throw Error('MEMBERSHIP_NOT_VERIFIED');
            const primary=result.report.unmapped.filter(p=>p.primary);
            if(primary.length!==1)throw Error('PRIMARY_NOT_VERIFIED');
            draft.primary=primary[0];draft.report=result.report;draft.phase='verified';draft.verifiedAt=Date.now();
            request.state='done';await syncNotice(stock,request,result.report,reason,attempts).catch(()=>{});return res.json({ok:true});
          }
          stock.profiles=result.profiles;stock.crProfileSync={...result.report,accountEmail:normalized(stock.email)};
          for(const change of result.report.changed){
            const profile=stock.profiles.find(p=>p.id===change.id);
            for(const item of matchingOrders(data.orders||[],stock.id,change.id)){
              if(item.profileReleasedAt||!profile?.assignedOrderItemId||item.id!==profile.assignedOrderItemId)continue;
              orderChanges.push([item,item.profileName]);item.profileName=change.newName;
            }
          }
          try{await save(request.manualMapping?{strict:true}:undefined);}catch(e){stock.profiles=oldProfiles;stock.crProfileSync=oldReport;for(const [item,name] of orderChanges)item.profileName=name;throw e;}
          report=result.report;
          await syncStock(stock,{profileRenames:orderChanges}).catch(()=>{});
        }
        request.state='done';
        await syncNotice(stock,request,report,reason,attempts).catch(e=>console.warn('CR_PROFILE_SYNC_NOTICE_FAILED',e.code||e.name));
        console.log('CR_PROFILE_SYNC_RESULT',stock.id,report?'verified':reason);
        return res.json({ok:true});
      }catch(e){request.state='done';await syncNotice(stock,request,null,'STOCK_SYNC_FAILED',attempts).catch(()=>{});console.warn('CR_PROFILE_SYNC_FAILED',stock.id,e.code||e.name);return res.json({ok:true});}
      finally{request.notifying=false;}
    }
    const pick=(v,allowed)=>allowed.includes(v)?v:'Unavailable';
    const date=v=>typeof v==='string'&&/^(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}[/.]\d{2,4}|[A-Za-z]{3,9} \d{1,2},? \d{4}|\d{1,2} [A-Za-z]{3,9} \d{4})$/.test(v)?v:'Unavailable';
    const result={status:pick(body.status,['Active','Inactive','Unavailable']),plan:pick(body.plan,['Fan','Mega Fan','Ultimate Fan','Free','Unavailable']),expiry:date(body.expiry),billing:date(body.billing),renewal:pick(body.renewal,['On','Off','Unavailable'])};
    if(request.notifying)return res.sendStatus(409);
    request.notifying=true;
    await request.uiChain?.catch(()=>{});
    try{
      await membershipNotice(stock,request,result);request.state='done';
      const draft=connectionDrafts.get(stock.id);
      if(draft&&result.status==='Active'&&draft.phase==='membership'){
        draft.membershipAt=Date.now();draft.phase='profiles';
        try{await queueMembership(connectionCtx(draft),stock,'profile-sync');}
        catch{draft.phase='membership';await bot.telegram.sendMessage(Number(draft.chatId),'Profile scan could not be queued. Verify again.',{reply_markup:connectionButtons(stock.id,true)}).catch(()=>{});}
      }
      console.log('CR_MEMBERSHIP_CHECK_COMPLETED',stock.id,result.status);return res.json({ok:true});}
    catch{request.state='queued';return res.sendStatus(503);}
    finally{request.notifying=false;}
  });
  app.post('/api/cr-worker/membership-observation',authorized,async(req,res)=>{
    if(!pinAccess(req))return res.sendStatus(403);
    const stock=current(req.workerStockId),check=membershipChecks.get(req.workerStockId);
    if(!isCrunchyrollStock(stock)||!check||check.state!=='queued'||check.expires<=Date.now()||
      check.email!==normalized(stock.email)||req.body?.signal!=='RESUBSCRIBE_REQUIRED')return res.sendStatus(409);
    if(check.expiryObserved||check.notifying)return res.json({ok:true});
    check.notifying=true;
    try{
      await bot.telegram.editMessageText(Number(check.chatId),check.messageId,undefined,
        'CRUNCHYROLL · MEMBERSHIP CHECK\n\n'+stock.id+' · '+check.email+'\n' +
        'Chrome-এ Resubscribe দেখাচ্ছে। Premium সক্রিয় নেই বলে ইঙ্গিত পাওয়া গেছে।\nঅ্যাকাউন্টের ইমেইল ও সদস্যতার বিস্তারিত এখনো যাচাই হচ্ছে।');
      check.expiryObserved=true;return res.json({ok:true});
    }catch{return res.sendStatus(503);}
    finally{check.notifying=false;}
  });
  const storedPin = profile => /^\d{4}$/.test(String(profile?.pin || '').trim()) ? String(profile.pin).trim() : '';
  app.post('/api/cr-worker/delete-reauth', authorized, async (req, res) => {
    if (!pinAccess(req)) return res.sendStatus(403);
    const { id, claimId, profileId } = req.body || {};
    const job = jobs()[id];
    if (!job || job.stockId !== req.workerStockId) return res.sendStatus(404);
    const target = modernWorker(job.claimVersion) ? job.targets.find(item => item.profileId === profileId) :
      job.targets.length === 1 ? job.targets[0] : null;
    if (!claimId || job.claimId !== claimId || job.status !== 'running' || committing.has(id) ||
        !job.mode || !deleteMode(job.mode) || !target ||
        !job.timeline?.some(event => event.code === 'deleting:' + target.profileId) ||
        ['removed', 'adding', 'created', 'renamed'].some(code =>
          job.timeline.some(event => event.code === code + ':' + target.profileId))) return res.sendStatus(409);
    const stock = current(job.stockId);
    const grant = claimId + ':' + target.profileId;
    if (!samePlan(job, stock, true) || job.reauthClaim === claimId || job.reauthGrants?.includes(grant)) return res.sendStatus(409);
    if (typeof stock.password !== 'string' || !stock.password.trim()) return res.sendStatus(422);
    const previous = { reauthClaim: job.reauthClaim, reauthGrants: job.reauthGrants };
    if (modernWorker(job.claimVersion)) job.reauthGrants = [...(job.reauthGrants || []), grant];
    else job.reauthClaim = claimId;
    committing.add(id);
    try { await save(); }
    catch { Object.assign(job, previous); return res.sendStatus(503); }
    finally { committing.delete(id); }
    return res.json({ email: job.email, password: stock.password });
  });
  app.post('/api/cr-worker/profile-options', authorized, (req, res) => {
    if (!req.workerStockId) return res.sendStatus(403);
    const stock = current(req.workerStockId);
    const profiles = active(stock);
    const relatedProfiles = profiles.length ? profiles : [
      ...Object.values(jobs()).filter(job => job.stockId === stock?.id && liveMode(job.mode) &&
        ['queued', 'running'].includes(job.status)).flatMap(job => job.targets.filter(target => target.oldName).map(target => ({
          profile: target.oldName, pin: '', active: true, status: 'Available'
        }))),
      ...stocks.filter(item => /crunchyroll/i.test(item.product || '') &&
        normalized(item.email) === normalized(stock?.email)).slice().sort((a, b) =>
        Number(b.cycle || 0) - Number(a.cycle || 0) ||
        String(b.updatedAt || b.addedAt || '').localeCompare(String(a.updatedAt || a.addedAt || '')))
        .flatMap(item => (item.profiles || []).filter(profile => profile &&
          !['Deleted', 'Replaced'].includes(profile.status) && String(profile.profile || '').trim()))
    ];
    const candidateNames = [...new Set(relatedProfiles.map(profile =>
      String(profile.profile || '').trim()).filter(Boolean))].slice(0, profileLimit);
    const candidates = candidateNames.map(name => relatedProfiles.find(profile =>
      String(profile.profile || '').trim().toLowerCase() === name.toLowerCase() && storedPin(profile)) ||
      relatedProfiles.find(profile => String(profile.profile || '').trim() === name));
    const unlocked = candidates.filter(profile => !storedPin(profile));
    let response;
    if (profiles.length) {
      const openProfiles = profiles.filter(profile => !String(profile.pin || '').trim());
      const available = openProfiles.filter(profile => !linked(profile) && !profile.reservedForItemId);
      const assigned = openProfiles.filter(profile => !available.includes(profile));
      response = { names: [...new Set([...available, ...assigned].map(profile =>
        String(profile.profile || '').trim()).filter(Boolean))].slice(0, profileLimit) };
    } else {
      response = {
        names: [...new Set(unlocked.map(profile => String(profile.profile || '').trim()).filter(Boolean))],
        selectionCandidates: candidates.map(profile => String(profile.profile || '').trim())
      };
    }
    if (pinAccess(req)) {
      response.roster = profiles.map(profile => String(profile.profile || '').trim());
      response.pinned = [...new Set(candidates.filter(storedPin).map(profile => String(profile.profile || '').trim()))];
      const interruptedRename = Object.values(jobs()).find(job => job.stockId === stock.id &&
        canCheckRename(job) && samePlan(job, stock, true));
      if (interruptedRename) {
        const target = interruptedRename.targets[0];
        response.renameReview = { from: target.oldName, previous: target.liveName || target.oldName, to: interruptedRename.names[0] };
      }
    }
    // A profile awaiting deletion/replacement must not be used as an entry profile.
    // Match the same authorized stock and email; do not expose another stock's data.
    response.avoidProfiles = [...new Set(Object.values(jobs()).filter(job =>
      job.stockId===stock.id && job.email===normalized(stock.email) &&
      ['queued','running'].includes(job.status) && ['remove','remove-live','replace','replace-live'].includes(job.mode))
      .flatMap(job=>(job.targets||[]).flatMap(t=>[t.liveName,t.oldName]))
      .filter(name=>typeof name==='string'&&name.trim()).map(name=>name.trim()))];
    return res.json(response);
  });
  app.post('/api/cr-worker/profile-pin', authorized, (req, res) => {
    if (!pinAccess(req)) return res.sendStatus(403);
    const name = String(req.body?.profile || '').trim();
    if (!profileNameValid(name)) return res.sendStatus(400);
    const stock = current(req.workerStockId);
    const matches = stocks.filter(item => /crunchyroll/i.test(item.product || '') &&
      normalized(item.email) === normalized(stock?.email)).slice().sort((a, b) =>
      Number(b.id === stock?.id) - Number(a.id === stock?.id) || Number(b.cycle || 0) - Number(a.cycle || 0))
      .flatMap(item => (item.profiles || []).filter(profile =>
        String(profile.profile || '').trim() === name).map(profile => storedPin(profile)))
      .filter(Boolean);
    const pins = [...new Set(matches)];
    if (!pins.length) return res.sendStatus(404);
    return res.json(pins.length > 1 ? { pin: pins[0], pins } : { pin: pins[0] });
  });
  function pendingJobs(email, version, stockId, after = -1) {
    after=Math.max(after,deploymentCutoff||-1);
    const scoped = Object.values(jobs()).filter(job => job.email === email &&
      (!stockId || job.stockId === stockId) && !committing.has(job.id));
    const checkJob = scoped.find(job => queuedReview(job, version, after));
    const job = scoped.find(item => item.status === 'queued' && (after < 0 || (item.queuedAt || Date.parse(item.createdAt)) > after) && workerSupports(item, version));
    return { checkJob, job };
  }
  function queuedReview(job, version, after) {
    return [6, 7, 8, 9, 10, 11, 12, 13, 14, 15].includes(version) && job.reviewCheck?.state === 'queued' &&
      job.reviewCheck.at > after && (canCheckDeletion(job) || (version >= 7 && canCheckRename(job)) ||
      (fencedWorker(version) && canCheckUnchangedRename(job))) && samePlan(job, current(job.stockId), true);
  }
  const hostedQueue = req => req.body?.hosted === true && pinAccess(req);
  function queuedAccountIssue(job) {
    const stock = current(job.stockId);
    if (!isCrunchyrollStock(stock)) return 'STOCK_INACTIVE';
    if (normalized(stock.email) !== job.email) return 'STOCK_EMAIL_CHANGED';
    if (!Number.isFinite(job.queuedAt || Date.parse(job.createdAt))) return 'QUEUE_TIME_MISSING';
    return '';
  }
  function nextQueuedStock(version, after = -1) {
    after=Math.max(after,deploymentCutoff||-1);
    const allJobs = Object.values(jobs());
    if (hostedBusy(allJobs)) return null;
    const waiting = allJobs.flatMap(job => {
      if (job.status === 'queued' && workerSupports(job, version)) return [{ job, at: job.queuedAt || Date.parse(job.createdAt) }];
      if (queuedReview(job, version, after)) return [{ job, at: job.reviewCheck.at }];
      return [];
    }).filter(item => Math.max(item.at, item.job.status === 'queued' ? item.job.wakeAt || 0 : 0) > after)
      .sort((a, b) => a.at - b.at);
    for (const { job } of waiting) {
      const stock = current(job.stockId);
      if (!isCrunchyrollStock(stock) || normalized(stock.email) !== job.email ||
        (loginHolds.get(stock.id) === job.email && !(job.mode === 'pin' && profileHolds.has(stock.id)))) continue;
      // Wait for the oldest eligible job to finish saving before offering another Stock.
      return committing.has(job.id) ? null : stock;
    }
    return null;
  }
  const hostedBusy = allJobs => allJobs.some(job => (job.status === 'running' && job.hostedClaim) ||
    (job.reviewCheck?.hosted && job.reviewCheck.state === 'running' && reviewPending(job.reviewCheck)));
  app.post('/api/cr-worker/dispatch', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!bridgeAccess(req) || token.length < 32) return res.sendStatus(403);
    const { version } = req.body || {};
    if (!fencedWorker(version)) return res.sendStatus(400);
    const suppliedCutoff=req.body?.deploymentCutoff;
    if(suppliedCutoff!==undefined&&(!Number.isSafeInteger(suppliedCutoff)||suppliedCutoff<1||suppliedCutoff>Date.now()+30000))return res.sendStatus(400);
    try{await applyDeploymentFence(Math.max(botBootCutoff,suppliedCutoff||0));}catch{return res.sendStatus(503);}
    if(req.body?.fenceOnly===true)return res.json({deploymentCutoff,stockId:null});
    const after = Number.isSafeInteger(req.body?.after) ? req.body.after : -1;
    // Reset hold admits only a fresh explicit private-admin /crlink prepare.
    // No profile jobs, membership scans or ordinary queue dispatch in this mode.
    if(req.body?.resetLoginOnly===true){
      if(after<1||after>Date.now()||hostedBusy(Object.values(jobs())))return res.json({stockId:null});
      for(const [id,login] of [...loginRequests].sort((a,b)=>b[1].at-a[1].at)){
        const stock=current(id);
        if(login.explicitLogin!==true||login.action!=='prepare'||login.at<=Math.max(after,deploymentCutoff)||Date.now()-login.at>10*60*1000||
           !isCrunchyrollStock(stock)||normalized(stock.email)!==login.email)continue;
        return res.json({stockId:id,key:workerKey(stock),login:{id:login.id,action:'prepare',at:login.at,explicit:true}});
      }
      return res.json({stockId:null});
    }
    const oldAfter = dispatchAfter;
    dispatchAfter = after;
    const activeStock = current(req.body?.activeStockId);
    const oldHold = loginHolds.get(activeStock?.id);
    const oldProfileHold = profileHolds.has(activeStock?.id);
    if (isCrunchyrollStock(activeStock)) {
      const activeEmail = normalized(activeStock.email);
      if (req.body.waitingForProfile === true) {
        loginHolds.set(activeStock.id, activeEmail);
        profileHolds.add(activeStock.id);
        loginHoldMeta.delete(activeStock.id);
      } else if (req.body.waitingForLogin === true) {
        loginHolds.set(activeStock.id, activeEmail);
        profileHolds.delete(activeStock.id);
        const code=String(req.body.loginFailureCode||'');
        loginHoldMeta.set(activeStock.id,{email:activeEmail,approval:req.body.verificationRequired===true,code:/^[A-Z0-9_]{1,56}$/.test(code)?code:''});
      } else if (req.body.loginReady === true) {
        loginHolds.delete(activeStock.id);
        profileHolds.delete(activeStock.id);
        loginHoldMeta.delete(activeStock.id);recoveredLoginJobs.delete(activeStock.id);
      } else if (req.body.workerPresent === false && profileHolds.has(activeStock.id) &&
          loginHolds.get(activeStock.id) === activeEmail) {
        // A profile hold belongs to a running browser worker. After a desktop
        // restart it must not prevent that worker from starting again.
        // Preserve actual sign-in holds and the normal paused/claim guards.
        loginHolds.delete(activeStock.id);
        profileHolds.delete(activeStock.id);
        console.log('CR_STALE_PROFILE_HOLD_CLEARED', activeStock.id);
      }
      if(req.body.workerPresent===false&&req.body.waitingForLogin!==true&&req.body.waitingForProfile!==true&&!hostedBusy(Object.values(jobs()))){
        // No live worker owns these waits. Clear only a known transient hold
        // for a real confirmed queued command, at most once per job/wake.
        for(const [id,hold] of loginHoldMeta){
          const stock=current(id);
          if(!isCrunchyrollStock(stock)||loginHolds.get(id)!==hold.email)continue;
          const token=recoveryToken({hold,stockId:id,email:normalized(stock.email),jobs:Object.values(jobs()).filter(j=>!committing.has(j.id)&&workerSupports(j,version)),after,workerPresent:false,consumed:recoveredLoginJobs.get(id)});
          if(!token)continue;
          recoveredLoginJobs.set(id,token);loginHoldMeta.delete(id);loginHolds.delete(id);profileHolds.delete(id);
          console.log('CR_STALE_LOGIN_HOLD_RECOVERED',id);
          if(id!==activeStock.id)for(const job of Object.values(jobs()))if(job.stockId===id&&job.status==='queued')void updateTimeline(job);
        }
      }
      if(req.body.waitingForLogin===true&&req.body.verificationRequired===true)void notifyApproval(activeStock).catch(()=>{});
      else if(req.body.loginReady===true||req.body.waitingForProfile===true)void closeApproval(activeStock,req.body.loginReady===true).catch(()=>{});
      if (req.body.handledLogin === loginRequests.get(activeStock.id)?.id && req.body.handledLogin) {
        loginRequests.delete(activeStock.id);
      }
      const approvalAction=loginRequests.get(activeStock.id);
      if(req.body.waitingForLogin===true&&approvalAction?.email===activeEmail&&
         ['approved','retry'].includes(approvalAction.action)&&Date.now()-approvalAction.at<=10*60*1000&&approvalAction.at>after){
        return res.json({stockId:activeStock.id,key:workerKey(activeStock),login:{id:approvalAction.id,action:approvalAction.action}});
      }
    }
    if (oldAfter !== after || oldHold !== loginHolds.get(activeStock?.id) || oldProfileHold !== profileHolds.has(activeStock?.id)) {
      for (const job of Object.values(jobs())) {
        if (job.status === 'queued' && (oldAfter !== after || job.stockId === activeStock?.id)) {
          void updateTimeline(job);
        }
      }
    }
    const expired = new Set(Object.values(jobs()).filter(job => job.status === 'running' &&
      job.lastProgressAt && Date.now() - job.lastProgressAt >= workerTimeout).map(job => job.stockId));
    try {
      for (const stockId of expired) await recoverTimedOutJobs(stockId);
      for (const job of Object.values(jobs())) {
        if (job.status !== 'queued' || committing.has(job.id)) continue;
        const reason = queuedAccountIssue(job);
        if (reason) {
          await commitWorkerResult(job, { outcome: 'review', reason }, {
            json() {}, sendStatus() { throw Error('Queue status could not be saved.'); }
          });
        }
      }
    } catch { return res.sendStatus(503); }
    if (!hostedBusy(Object.values(jobs()))) {
      for(const [stockId,request] of membershipChecks){
        const stock=current(stockId);
        if(!isCrunchyrollStock(stock)||request.email!==normalized(stock.email)){membershipChecks.delete(stockId);continue;}
        if(request.expires<=Date.now()){
          membershipChecks.delete(stockId);
          if(request.state!=='done')void (request.kind==='profile-sync'?syncNotice(stock,request,null):membershipNotice(stock,request,null)).catch(()=>{});
          continue;
        }
        if(request.state==='running'&&request.lease<=Date.now()&&!request.notifying)request.state='queued';
        if(request.state==='queued'&&request.at>after)return res.json({stockId,key:workerKey(stock)});
      }
      for (const [stockId, login] of loginRequests) {
        const stock = current(stockId);
        if (Date.now() - login.at > 10 * 60 * 1000 || !isCrunchyrollStock(stock) || normalized(stock.email) !== login.email) {
          loginRequests.delete(stockId);
        } else if (login.at > after) {
          const { checkJob, job } = pendingJobs(login.email, version, stockId, after);
          const identifiedPin = !checkJob && job?.mode === 'pin' && samePlan(job, stock, true);
          if (login.action === 'prepare' && identifiedPin && job.queuedAt >= login.at) {
            loginRequests.delete(stockId);
            console.log('CR_STALE_PREPARE_SUPERSEDED_BY_PIN', stockId);
            continue;
          }
          return res.json({ stockId, key: workerKey(stock), login: { id: login.id, action: login.action } });
        }
      }
    }
    // Only an admin-confirmed pending job authorizes the hosted runner to open this Stock.
    // Once a new command wakes a paused runner, continue in confirmation order.
    const stock = after >= 0 && !nextQueuedStock(version, after) ? null : nextQueuedStock(version);
    const latestStates = new Map();
    for (const job of Object.values(jobs())) latestStates.set(job.stockId, job);
    const state = JSON.stringify({ paused: after > 0, busy: hostedBusy(Object.values(jobs())), next: stock?.id || null,
      latest: [...latestStates.values()].slice(-12).map(job => [job.stockId, job.status, queueHold(job) || job.reason || undefined]) });
    if (state !== lastDispatchState) {
      lastDispatchState = state;
      console.log('CR_QUEUE_STATE', state);
    }
    return res.json(stock ? { stockId: stock.id, key: workerKey(stock) } : { stockId: null });
  });
  app.post('/api/cr-worker/queue', authorized, async (req, res) => {
    if (!req.workerStockId) return res.sendStatus(403);
    try { await recoverTimedOutJobs(req.workerStockId); }
    catch { return res.sendStatus(503); }
    const email = normalized(current(req.workerStockId)?.email);
    const after = Number.isSafeInteger(req.body?.after) ? req.body.after : -1;
    const inspection = membershipChecks.get(req.workerStockId);
    const hosted = hostedQueue(req);
    const next = hosted ? nextQueuedStock(req.body.version, after)?.id : undefined;
    const { checkJob, job } = pendingJobs(email, req.body?.version, req.workerStockId, after);
    if (req.body?.pinEntry === true && hosted && next === req.workerStockId && !checkJob && job?.mode === 'pin' &&
        (req.body.version!==15||!requiresProfileSync(job,current(req.workerStockId)))&&
        !(inspection?.state === 'running' && inspection.lease > Date.now())) {
      return res.json({ pending: true, pinEntryJobId: job.id });
    }
    if (pinAccess(req) && inspection?.state === 'queued' && inspection.expires > Date.now() && inspection.at > after) {
      return res.json({ pending: true, membership: true });
    }
    if (hosted && next !== req.workerStockId) return res.json({ pending: false });
    return res.json({ pending: Boolean(checkJob || job) });
  });
  app.post('/api/cr-worker/claim', authorized, async (req, res) => {
    const email = normalized(req.body?.email);
    const hosted = hostedQueue(req);
    const pinEntryJobId = req.body?.pinEntryJobId;
    if (pinEntryJobId) {
      if (!hosted || email !== normalized(current(req.workerStockId)?.email)) return res.sendStatus(403);
      const pending = pendingJobs(email, req.body?.version, req.workerStockId,deploymentCutoff||-1);
      const inspection = membershipChecks.get(req.workerStockId);
      if (pending.checkJob || pending.job?.id !== pinEntryJobId || pending.job.mode !== 'pin' ||
          (req.body.version===15&&requiresProfileSync(pending.job,current(req.workerStockId)))||
          (inspection?.state === 'running' && inspection.lease > Date.now())) return res.json({ job: null });
    }
    if (hosted && email && email === normalized(current(req.workerStockId)?.email)) {
      loginHolds.delete(req.workerStockId);
      profileHolds.delete(req.workerStockId);
      loginHoldMeta.delete(req.workerStockId);recoveredLoginJobs.delete(req.workerStockId);
      loginRequests.delete(req.workerStockId);
    }
    if (hosted && nextQueuedStock(req.body.version)?.id !== req.workerStockId) return res.json({ job: null });
    const { checkJob, job } = pendingJobs(email, req.body?.version, req.workerStockId,deploymentCutoff||-1);
    if (checkJob) {
      const check = checkJob.reviewCheck;
      checkJob.reviewCheck = { ...check, state: 'running', at: Date.now(), hosted };
      committing.add(checkJob.id);
      try { await save(); }
      catch { checkJob.reviewCheck = check; return res.sendStatus(503); }
      finally { committing.delete(checkJob.id); }
      void updateTimeline(checkJob);
      return res.json({ job: { id: checkJob.id, email, mode: 'review-check', checkId: check.id,
        reviewMode: canCheckUnchangedRename(checkJob) ? 'rename-unconfirmed' : checkJob.mode, targets: checkJob.targets, names: checkJob.names } });
    }
    if (!job) return res.json({ job: null });
    const stock = current(job.stockId);
    const valid = samePlan(job, stock, true);
    if (valid) {
      job.claimId = randomUUID();
      job.claimVersion = req.body?.version;
      job.profileSyncRequired = job.claimVersion===15&&requiresProfileSync(job,stock);
      job.lastProgressAt = Date.now();
      job.hostedClaim = hosted;
    }
    job.status = valid ? 'running' : 'review';
    const history = (job.timeline || []).filter(item => item.code !== 'waitingForProfile' && item.code !== 'started');
    job.timeline = valid ? [...history, { code: 'started', text: stages.started() }] : [];
    if (!valid) job.reason = 'STOCK_CHANGED';
    try {
      await save();
      void updateTimeline(job);
      if (!valid) return res.json({ job: null });
      if(job.claimVersion===15)console.log(job.profileSyncRequired?'CR_ACTION_PROFILE_SYNC_REQUIRED':'CR_ACTION_PROFILE_SYNC_NOT_REQUIRED',stock.id,job.mode);
      res.json({ job: { id: job.id, claimId: job.claimId, email, mode: job.mode, all: job.all, names: job.names,
        ...(job.profileSyncRequired?{syncBeforeRename:true}:{}), ...(job.mode==='pin'||hasSetupPins(job)?{profilePins:job.profilePins,...(job.pinRemove?{pinRemove:true}:{})}:{}),
        targets: job.targets.map(target=>{
          const profile=active(stock).find(p=>p.id===target.profileId);
          return profile?.crProfileRoute&&normalized(profile.crIdentityEmail)===email?{...target,expectedRoute:profile.crProfileRoute}:target;
        }), roster: job.roster, ...(job.resumeAdd ? { addAttempts: job.addAttempts } : {}), ...(job.resumeRename ? {
          renameCheckpoints: job.renameCheckpoints || [], verifiedRenameIds: verifiedRenameIds(job)
        } : {}) } });
    } catch {
      job.status = 'queued';
      res.sendStatus(503);
    }
  });
  app.post('/api/cr-worker/review-result', authorized, async (req, res) => {
    const { id, checkId, outcome, reason } = req.body || {};
    const job = jobs()[id];
    const check = job?.reviewCheck;
    if (!check || check.id !== checkId || (req.workerStockId && job.stockId !== req.workerStockId)) return res.sendStatus(404);
    if (check.state !== 'running') return res.json({ status: check.state });
    if (committing.has(job.id)) return res.sendStatus(409);
    if (!canCheckProfile(job)) return res.sendStatus(409);
    if (canCheckRename(job)) {
      if (outcome === 'renameVerified') {
        if (typeof req.body.primary !== 'boolean') return res.sendStatus(400);
        if (!samePlan(job, current(job.stockId), true)) return res.sendStatus(409);
        return commitWorkerResult(job, { outcome: 'success', changes: [{
          profileId: job.targets[0].profileId, name: job.names[0], primary: req.body.primary, profileRoute: req.body.profileRoute
        }] }, res, true);
      }
      if (outcome !== 'uncertain') return res.sendStatus(400);
    } else if (!['present', 'uncertain'].includes(outcome) &&
        !(outcome === 'missing' && canCheckDeletion(job))) return res.sendStatus(400);
    if (outcome === 'present') {
      try { await resolveProfileReview(job, outcome); }
      catch { return res.sendStatus(503); }
      return res.json({ status: outcome });
    }
    if (outcome === 'missing' && job.mode === 'remove-live') {
      try { await resolveProfileReview(job, 'reconciled'); }
      catch { return res.sendStatus(503); }
      return res.json({ status: 'done' });
    }
    job.reviewCheck = { ...check, state: outcome, at: Date.now(),
      reason: String(reason || '').match(/^[A-Z][A-Z0-9_]{0,55}$/)?.[0] || '' };
    committing.add(job.id);
    try { await save(); }
    catch { job.reviewCheck = check; return res.sendStatus(503); }
    finally { committing.delete(job.id); }
    void updateTimeline(job);
    return res.json({ status: outcome });
  });
  function matchingPinIdentity(stock, job, {profileId,profileRoute,primary}) {
    const profiles=active(stock||{});
    const profile=profiles.find(item=>item.id===profileId);
    return Boolean(profile&&typeof profileRoute==='string'&&/^\/profiles\/manage\/[\w-]{1,128}$/.test(profileRoute)&&
      typeof primary==='boolean'&&(!profile.crProfileRoute||(profile.crProfileRoute===profileRoute&&
        (!profile.crIdentityEmail||normalized(profile.crIdentityEmail)===job.email)))&&
      (typeof profile.primary!=='boolean'||profile.primary===primary)&&
      !profiles.some(item=>item.id!==profileId&&item.crProfileRoute===profileRoute));
  }
  app.post('/api/cr-worker/progress', authorized, async (req, res) => {
    const { id, claimId, code, profileId, name, profileRoute, primary, addAttempt, pinCheckpoint, pinBatch } = req.body || {};
    const job = jobs()[id];
    if (!job || job.status !== 'running' || (req.workerStockId && job.stockId !== req.workerStockId)) return res.sendStatus(404);
    if (committing.has(job.id) || (fencedWorker(job.claimVersion) && job.claimId !== claimId)) return res.sendStatus(409);
    if (fencedWorker(job.claimVersion) && Date.now() - job.lastProgressAt >= workerTimeout) {
      try { await recoverTimedOutJobs(job.stockId); }
      catch { return res.sendStatus(503); }
      return res.sendStatus(409);
    }
    if(code==='profileSync'){
      if(req.workerStockId!==job.stockId||!job.profileSyncRequired||job.claimVersion!==15||mutationPossible(job)||job.resumeRename)return res.sendStatus(409);
      const stock=current(job.stockId),snapshot=req.body.snapshot;
      if(!samePlan(job,stock,true)||snapshot?.email!==job.email)return res.sendStatus(409);
      let result;
      try{result=job.mode==='rename'?reconcileWithAutoLink(stock,snapshot.profiles,snapshot.email,data.orders||[],job.id):reconcileProfiles(stock,snapshot.profiles,snapshot.email);}catch{return res.sendStatus(400);}
      const previous={profiles:stock.profiles,crProfileSync:stock.crProfileSync,updatedAt:stock.updatedAt};
      const before={roster:job.roster,targets:job.targets,names:job.names,profileSyncRequired:job.profileSyncRequired,timeline:job.timeline,lastProgressAt:job.lastProgressAt};
      const orderChanges=[];
      committing.add(job.id);
      try{
        stock.profiles=result.profiles;stock.crProfileSync={...result.report,accountEmail:normalized(stock.email)};stock.updatedAt=new Date().toISOString();
        for(const change of result.report.changed){
          const profile=stock.profiles.find(p=>p.id===change.id);
          for(const item of matchingOrders(data.orders||[],stock.id,change.id)){
            if(item.profileReleasedAt||!profile?.assignedOrderItemId||item.id!==profile.assignedOrderItemId)continue;
            orderChanges.push([item,item.profileName]);item.profileName=change.newName;
          }
        }
        job.roster=active(stock).map(p=>String(p.profile||'').trim());
        job.targets=job.targets.map(t=>{
          const p=active(stock).find(x=>x.id===t.profileId);
          const {liveName,expectedRoute,...rest}=t;
          return {...rest,...(p?{oldName:p.profile}:{}),...(verifiedRoute(stock,p)?{expectedRoute:p.crProfileRoute}:{})};
        });
        if(job.mode==='pin')job.names=job.targets.map(t=>t.oldName);
        const unresolved=job.mode==='add'?(result.report.unresolved.length||result.report.missing.length?['roster']:[]):job.targets.filter(t=>!t.expectedRoute).map(t=>t.slot);
        job.profileSyncRequired=Boolean(unresolved.length||!samePlan(job,stock,true));
        job.lastProgressAt=Date.now();
        job.timeline=[...(job.timeline||[]).filter(e=>!['profileSync:','identityAutoLinked:'].includes(e.code)),{code:'profileSync:',text:stages.profileSync()},...(result.report.autoLinked?.length?[{code:'identityAutoLinked:',text:stages.identityAutoLinked()}]:[])];
        await save();
      }catch(e){Object.assign(stock,previous);Object.assign(job,before);for(const [item,name] of orderChanges)item.profileName=name;return res.sendStatus(503);}
      finally{committing.delete(job.id);}
      void updateTimeline(job);void syncStock(stock,{profileRenames:orderChanges}).catch(()=>{});
      console.log(job.profileSyncRequired?'CR_ACTION_PROFILE_SYNC_REVIEW':'CR_ACTION_PROFILE_SYNC_VERIFIED',stock.id,job.mode);
      return res.json({ok:true,targets:job.targets,roster:job.roster,names:job.names,unresolved:job.profileSyncRequired?['identity-review']:[]});
    }
    if(job.profileSyncRequired)return res.sendStatus(409);
    const format = Object.hasOwn(stages, code) && !['started', 'waitingForProfile', 'retryRename'].includes(code) ? stages[code] : null;
    const target = job.targets.find(t => t.profileId === profileId);
    const named = ['renaming', 'renamed', 'adding', 'created', 'adopted', 'avatarChosen','pinning','pinned'].includes(code);
    if (!format || ((named || ['opened', 'deleting', 'removed'].includes(code)) && !target) ||
        (named && !job.names.includes(name))) return res.sendStatus(400);
    if(['pinning','pinned'].includes(code)&&(job.mode!=='pin'||name!==job.names[job.targets.indexOf(target)]))return res.sendStatus(400);
    const checkpoint = pinCheckpoint === true;
    const pinStored = checkpoint && code === 'pinned';
    let pinStock, pinProfile, pin, verifiedPin;
    const previousPinBatch = job.pinBatchChanges;
    let nextPinBatch = previousPinBatch;
    if(pinBatch!==undefined&&(!checkpoint||code!=='pinning'||!Array.isArray(pinBatch)))return res.sendStatus(400);
    const savedPin = job.pinCheckpoints?.find(change => change.profileId === profileId);
    if (checkpoint) {
      if (job.mode !== 'pin' || !['pinning', 'pinned'].includes(code) ||
          !fencedWorker(job.claimVersion) || !claimId) return res.sendStatus(400);
      if (savedPin) {
        if (!pinStored || profileRoute !== savedPin.profileRoute || primary !== savedPin.primary) return res.sendStatus(409);
        return res.json({ ok: true, pinStored: true });
      }
      pinStock = current(job.stockId);
      if (!samePlan(job, pinStock, true)) return res.sendStatus(409);
      pinProfile = active(pinStock).find(p => p.id === profileId);
      pin = job.profilePins?.[job.targets.indexOf(target)];
      if (typeof pin !== 'string' || (job.pinRemove === true ? pin !== '' : !/^\d{4}$/.test(pin)) ||
          typeof profileRoute !== 'string' || !/^\/profiles\/manage\/[\w-]{1,128}$/.test(profileRoute) ||
          typeof primary !== 'boolean') return res.sendStatus(400);
      if(!matchingPinIdentity(pinStock,job,{profileId,profileRoute,primary}))return res.sendStatus(409);
      if(pinBatch!==undefined){
        const currentIndex=job.targets.indexOf(target);
        const previous=(previousPinBatch||[]).filter(change=>job.targets.some(item=>item.profileId===change.profileId));
        if(pinBatch.length!==currentIndex||pinBatch.length<previous.length||
           new Set([profileRoute,...pinBatch.map(change=>change?.profileRoute)]).size!==pinBatch.length+1||
           !pinBatch.every((change,index)=>change?.profileId===job.targets[index].profileId&&change.pinVerified===true&&
             change.name===job.names[index]&&matchingPinIdentity(pinStock,job,change)&&
             job.timeline?.some(event=>event.code==='pinning:'+change.profileId)&&
             (!previous[index]||(change.profileRoute===previous[index].profileRoute&&change.primary===previous[index].primary))))return res.sendStatus(409);
        // Record earlier site confirmations in the next target's existing
        // authorization call. Stock is written only by the final result.
        nextPinBatch=pinBatch.map(({profileId,name,profileRoute,primary})=>({profileId,name,profileRoute,primary,pinVerified:true}));
      }
      if (pinStored) {
        if (!job.timeline?.some(event => event.code === 'pinning:' + profileId)) return res.sendStatus(400);
        verifiedPin = { profileId, name, profileRoute, primary, pinVerified: true };
      }
    }
    const previousCheckpoints = job.renameCheckpoints;
    const previousAddAttempts = job.addAttempts;
    let checkpoints = previousCheckpoints;
    let addAttempts = previousAddAttempts;
    if ([9, 10, 11, 12, 13, 14, 15].includes(job.claimVersion) && renameMode(job.mode) && ['renaming', 'renamed'].includes(code)) {
      if (name !== job.names[job.targets.indexOf(target)] || typeof profileRoute !== 'string' ||
          !/^\/profiles\/manage\/[\w-]{1,128}$/.test(profileRoute) || typeof primary !== 'boolean') return res.sendStatus(400);
      const previous = checkpoints?.find(item => item.profileId === profileId);
      if (previous && (previous.route !== profileRoute || previous.primary !== primary ||
          (previous.verified && code === 'renaming'))) return res.sendStatus(409);
      checkpoints = [...(checkpoints || []).filter(item => item.profileId !== profileId),
        { profileId, route: profileRoute, primary, verified: code === 'renamed' }];
    }
    if (modernWorker(job.claimVersion) && addMode(job.mode) && code === 'adding') {
      if (![1, 2].includes(addAttempt) || name !== job.names[job.targets.indexOf(target)]) return res.sendStatus(400);
      const attempts = addAttempts?.find(item => item.profileId === profileId)?.attempts || 0;
      if (addAttempt < attempts || addAttempt > attempts + 1) return res.sendStatus(409);
      addAttempts = [...(addAttempts || []).filter(item => item.profileId !== profileId),
        { profileId, attempts: addAttempt }];
    }
    const key = code + ':' + (target?.profileId || '');
    const timeline = job.timeline ||= [];
    const repeated = timeline.some(item => item.code === key);
    if (!repeated && timeline.length >= (modernWorker(job.claimVersion) ? 46 : 40)) return res.sendStatus(400);
    const event = repeated ? null : { code: key, text: format(target, name), ...(named ? { name } : {}), ...(pinStored ? { pinStored: true } : {}) };
    if (event) timeline.push(event);
    const previousProgressAt = job.lastProgressAt;
    job.lastProgressAt = Date.now();
    if (checkpoints !== previousCheckpoints) job.renameCheckpoints = checkpoints;
    if (addAttempts !== previousAddAttempts) job.addAttempts = addAttempts;
    const previousProfiles = pinStock?.profiles;
    const previousStockUpdatedAt = pinStock?.updatedAt;
    const previousPinCheckpoints = job.pinCheckpoints;
    if (checkpoint) committing.add(job.id);
    if(nextPinBatch!==previousPinBatch)job.pinBatchChanges=nextPinBatch;
    if (pinStored) {
      pinStock.profiles = previousProfiles.map(profile => profile === pinProfile ? {
        ...profile, pin, reservedForItemId: null,
        crProfileRoute: profileRoute, crIdentityEmail: job.email, primary,
        crSyncMissing: false, crSyncUnconfirmed: false
      } : profile);
      pinStock.updatedAt = new Date().toISOString();
      job.pinCheckpoints = [...(previousPinCheckpoints || []), verifiedPin];
    }
    try { await save(); }
    catch {
      if (pinStored) {
        pinStock.profiles = previousProfiles;
        pinStock.updatedAt = previousStockUpdatedAt;
        job.pinCheckpoints = previousPinCheckpoints;
      }
      job.pinBatchChanges = previousPinBatch;
      job.lastProgressAt = previousProgressAt;
      job.renameCheckpoints = previousCheckpoints;
      job.addAttempts = previousAddAttempts;
      if (event) timeline.splice(timeline.indexOf(event), 1);
      return res.sendStatus(503);
    } finally {
      if (checkpoint) committing.delete(job.id);
    }
    if (event) void updateTimeline(job);
    return res.json({ ok: true, ...(checkpoint ? (pinStored ? { pinStored: true } : { pinCheckpointReady: true }) : {}) });
  });
  app.post('/api/cr-worker/result', authorized, async (req, res) => {
    const job = jobs()[req.body?.id];
    if (!job || (req.workerStockId && job.stockId !== req.workerStockId) || !['queued', 'running', 'done', 'review', 'stopped'].includes(job.status)) return res.sendStatus(404);
    if (committing.has(job.id)) return res.sendStatus(409);
    if (job.status !== 'running') return res.json({ status: job.status });
    if (fencedWorker(job.claimVersion) && job.claimId !== req.body?.claimId) return res.sendStatus(409);
    if (req.body?.outcome === 'waiting') {
      if (!job.claimId || req.body.claimId !== job.claimId) return res.json({ status: job.status });
      const reason = req.body.reason;
      if (!['CRUNCHYROLL_PROFILE_SELECTION_REQUIRED', 'SIGN_IN_REQUIRED'].includes(reason) ||
          !job.timeline?.length || !job.timeline.every(item => item.code === 'started')) return res.sendStatus(400);
      if (!samePlan(job, current(job.stockId), true)) {
        return commitWorkerResult(job, { outcome: 'review', reason: 'STOCK_CHANGED' }, res);
      }
      const previous = { status: job.status, reason: job.reason, timeline: job.timeline };
      job.status = 'queued';
      job.reason = '';
      job.timeline = [{ code: 'waitingForProfile', text: stages.waitingForProfile() }];
      committing.add(job.id);
      try { await save(); }
      catch { Object.assign(job, previous); return res.sendStatus(503); }
      finally { committing.delete(job.id); }
      void updateTimeline(job);
      return res.json({ status: 'queued' });
    }
    if(job.profileSyncRequired&&(req.body?.outcome!=='stopped'||req.body?.changes?.length))return res.sendStatus(409);
    return commitWorkerResult(job, req.body, res);
  });
  async function commitWorkerResult(job, body, res, reviewRename = false) {
    const previous = { status: job.status, reason: job.reason, reviewCheck: job.reviewCheck, setupChildId:job.setupChildId,setupPins:job.setupPins,
      deleteFeedback: job.deleteFeedback, partialCount: job.partialCount, pinResultIds:job.pinResultIds };
    const stock = current(job.stockId);
    const outcome = body?.outcome;
    const checkpointedPins = job.mode === 'pin' ? (job.pinCheckpoints || []).filter(change =>
      job.targets.some(target => target.profileId === change.profileId)) : [];
    const savedPinIds = new Set(checkpointedPins.map(change => change.profileId));
    const batchPins = job.mode==='pin' ? (job.pinBatchChanges||[]).filter(change=>
      !savedPinIds.has(change.profileId)&&job.targets.some(target=>target.profileId===change.profileId)) : [];
    const knownPins = [...checkpointedPins,...batchPins];
    const recordedPinIds = new Set(knownPins.map(change=>change.profileId));
    const reportedChanges = body?.changes;
    const changes = knownPins.length ? [...knownPins,
      ...(Array.isArray(reportedChanges) ? reportedChanges.filter(change => !recordedPinIds.has(change?.profileId)) : [])] : reportedChanges;
    const validOutcome = ['success', 'stopped', 'review'].includes(outcome);
    if (!validOutcome) return res.sendStatus(400);
    const ordered = !job.all || renameMode(job.mode);
    const validChanges = Array.isArray(changes) && changes.length > 0 && changes.length <= job.targets.length &&
      new Set(changes.map(c => c?.profileId)).size === changes.length &&
      (removeMode(job.mode) || new Set(changes.map(c => c?.name)).size === changes.length) &&
      (job.mode!=='pin'||new Set(changes.map(change=>change?.profileRoute)).size===changes.length)&&
      changes.every(change => {
        const index = job.targets.findIndex(target => target.profileId === change?.profileId);
        if (index === -1) return false;
        if (savedPinIds.has(change.profileId)) return true;
        if (removeMode(job.mode)) return change.removed === true;
        if((job.mode==='pin'||hasSetupPins(job)&&job.profilePins[index])&&change.pinVerified!==true)return false;
        const known=active(stock||{}).find(p=>p.id===change.profileId);
        if(job.setupPins&&(!known?.crProfileRoute||known.crProfileRoute!==change.profileRoute||normalized(known.crIdentityEmail)!==job.email))return false;
        if(job.mode==='pin'&&!matchingPinIdentity(stock,job,change))return false;
        if(change.profileRoute!==undefined&&(!/^\/profiles\/manage\/[\w-]{1,128}$/.test(change.profileRoute)||typeof change.profileRoute!=='string'||(job.mode==='rename'&&known?.crProfileRoute&&known.crProfileRoute!==change.profileRoute)))return false;
        return typeof change.primary === 'boolean' && (job.mode !== 'adopt' || change.primary === true) && (!addMode(job.mode) || !change.primary) &&
          (ordered ? change.name === job.names[index] : job.names.includes(change.name));
      }) && (ordered || changes.filter(change => change.primary && change.name === job.names[0]).length === 1);
    const canCommit = samePlan(job, stock, true);
    const allPinsSaved = checkpointedPins.length > 0 && checkpointedPins.length === job.targets.length;
    const preflightStopped=job.profileSyncRequired===true&&outcome==='stopped'&&!mutationPossible(job)&&
      isCrunchyrollStock(stock)&&normalized(stock.email)===job.email&&!(body?.changes?.length);
    const final = (canCommit||preflightStopped) && outcome === 'stopped' && !mutationPossible(job) ? 'stopped' :
      allPinsSaved || (canCommit && outcome === 'success' && validChanges && changes.length === job.targets.length) ? 'done' : 'review';
    const partial = !job.setupPins && canCommit && outcome === 'review' && modernWorker(job.claimVersion) && ordered &&
      validChanges && changes.length < job.targets.length;
    const applied = final === 'done' || partial ? new Map((allPinsSaved ? checkpointedPins : changes).map(change => [change.profileId, change])) : new Map();
    const writeStock = !liveMode(job.mode) && (final !== 'review' || partial);
    const storedProfiles = stock?.profiles;
    // Persist exact site identity returned by the verified worker, never guess by name here.
    const identityFields=(change,profile)=>{
      const route=change?.profileRoute;
      if(typeof route!=='string'||!/^\/profiles\/manage\/[\w-]{1,128}$/.test(route))return profile?.crProfileRoute?{}:{crSyncUnconfirmed:true};
      if((storedProfiles||[]).some(p=>p.id!==change.profileId&&active(stock).includes(p)&&p.crProfileRoute===route&&normalized(p.crIdentityEmail)===normalized(stock.email)))return {crSyncUnconfirmed:true};
      if(job.mode==='rename'&&profile?.crProfileRoute&&profile.crProfileRoute!==route)return {crSyncUnconfirmed:true};
      return {crProfileRoute:route,crIdentityEmail:normalized(stock.email),primary:change.primary,crSyncMissing:false,crSyncUnconfirmed:false};
    };
    const storedStatus = stock?.status;
    const storedUpdatedAt = stock?.updatedAt;
    const snapshot = [];
    const now = new Date().toISOString();
    if(job.mode==='pin')job.pinResultIds=applied.size?[...applied.keys()]:checkpointedPins.map(change=>change.profileId);
    if (writeStock) {
      stock.profiles = (storedProfiles || []).flatMap(profile => {
        if (profile.reservedForItemId !== job.id) return [profile];
        if (final === 'stopped') return [{ ...profile, reservedForItemId: null }];
        const change = applied.get(profile.id);
        if (!change) return [profile];
        if(job.mode==='pin')return [{...profile,pin:job.profilePins[job.targets.findIndex(t=>t.profileId===profile.id)],reservedForItemId:null,...identityFields(change,profile)}];
        if (job.mode === 'remove') return [{ ...profile, active: false, status: 'Deleted',
          reservedForItemId: null, deletedAt: now }];
        if (job.mode === 'replace' || job.mode === 'add') {
          const replacement = { id: `${stock.id}-P-${randomUUID().replace(/-/g, '').slice(0, 12)}`, profile: change.name,
            pin: job.mode==='add'?(job.profilePins?.[job.targets.findIndex(t=>t.profileId===change.profileId)]||''):(change.primary ? profile.pin || '' : ''), status: 'Available', active: true,
            createdAt: now, telegramMessages: [], ...identityFields(change) };
          const previous = { ...profile, active: false, status: 'Replaced', reservedForItemId: null,
            replacedAt: now, replacedByProfileId: replacement.id };
          return [replacement, previous];
        }
        if (job.mode === 'rename' && profile.assignedOrderItemId && !past(profile.customerExpiry, todayKey())) {
          for (const item of matchingOrders(data.orders || [], stock.id, profile.id)) {
            if (item.id !== profile.assignedOrderItemId) continue;
            snapshot.push([item, item.profileName]);
            item.profileName = change.name;
          }
        }
        return [{ ...profile, profile: change.name, reservedForItemId: null,
          pin: job.mode === 'rename' || change.primary ? profile.pin : '', ...identityFields(change,profile) }];
      });
      if (applied.size) {
        if (job.mode === 'adopt') {
          for (const change of applied.values()) stock.profiles.push({ id: change.profileId, profile: change.name,
            pin: job.adoptPin || '', primary: true, status: 'Available', active: true, createdAt: now, telegramMessages: [], ...identityFields(change) });
        }
        if (job.mode === 'add' && !job.targets[0].oldName) {
          for (const change of applied.values()) stock.profiles.push({ id: change.profileId, profile: change.name,
            pin: job.profilePins?.[job.targets.findIndex(t=>t.profileId===change.profileId)]||'', status: 'Available', active: true, createdAt: now, telegramMessages: [], ...identityFields(change) });
        }
        stock.updatedAt = now;
        if ((job.mode === 'replace' || changesProfileCount(job.mode)) &&
            validDate(stock.originalExpiry) && !past(stock.originalExpiry, todayKey())) {
          const assigned = active(stock).filter(profile => linked(profile) || profile.reservedForItemId).length;
          stock.status = assigned >= 5 ? 'Fully Allocated' : assigned ? 'Partially Allocated' : 'Available';
        }
      }
    }
    const releaseHistory = writeStock && applied.size && (job.mode === 'remove' || job.mode === 'replace' ||
      (job.mode === 'add' && job.targets[0].oldName));
    const undoHistory = releaseHistory ? markHistoryReleased(data, stock, [...applied.keys()], now, job.chatId) : () => {};
    job.status = final;
    job.partialCount = final === 'review' ? Math.max(checkpointedPins.length, partial ? applied.size : 0) || undefined : undefined;
    job.reason = allPinsSaved ? '' : String(body?.reason || '').match(/^[A-Z][A-Z0-9_]{0,55}$/)?.[0] || '';
    if (reviewRename && final === 'done') job.reviewCheck = { ...job.reviewCheck, state: 'renameVerified', at: Date.now() };
    const capture = body?.deleteScreenshot;
    const canSendFeedback = final === 'review' && deleteMode(job.mode) && job.mode &&
      /^\d+$/.test(String(job.chatId)) && Number(job.chatId) > 0 &&
      (job.timeline?.some(event => event.code === 'reauthenticating:') ||
        ['SITE_DELETE_REJECTED', 'SITE_DELETE_AUTH_REQUIRED', 'SITE_DELETE_AUTH_REJECTED_AFTER_RELOGIN', 'MANUAL_CRUNCHYROLL_SIGN_IN_REQUIRED', 'CRUNCHYROLL_SIGN_IN_NOT_COMPLETED', 'REAUTH_DELETE_NOT_RETRIED'].includes(job.reason) ||
        /^(?:SEND_DELETE_CONFIRMATION|WAIT_DELETE_DIALOG_CLOSE|CONFIRM_DELETE)_FAILED$/.test(job.reason));
    let image;
    if (canSendFeedback) {
      if (typeof capture === 'string' && capture.length <= 600000 && /^[a-zA-Z0-9+/]+={0,2}$/.test(capture)) {
        const bytes = Buffer.from(capture, 'base64');
        if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) image = bytes;
      }
      const message = String(body?.deleteMessage || '').replace(/\s+/g, ' ').trim()
        .replace(/[^\s@]+@[^\s@]+/g, '[email]').replace(/https?:\/\/\S+/gi, '[link]').slice(0, 300);
      job.deleteFeedback = { message, photo: image ? 'pending' : 'unavailable' };
    }
    let setupChild;
    committing.add(job.id);
    try {
      if(final==='done'&&job.mode==='rename'&&job.setupPins){
        const at=Date.now(),id='crrep-'+randomUUID();
        setupChild={id,stockId:job.stockId,email:job.email,mode:'pin',all:false,pinRemove:false,setupParentId:job.id,
          names:job.names.slice(),profilePins:job.setupPins.slice(),roster:active(stock).map(p=>String(p.profile||'').trim()),
          targets:job.targets.map((t,i)=>({profileId:t.profileId,slot:t.slot,oldName:job.names[i]})),
          status:'queued',chatId:job.chatId,queuedAt:at,createdAt:new Date(at).toISOString()};
        for(const p of active(stock))if(setupChild.targets.some(t=>t.profileId===p.id))p.reservedForItemId=id;
        if(!samePlan(setupChild,stock,true))throw Error('COMBINED_PIN_PLAN_INVALID');
        jobs()[id]=setupChild;committing.add(id);job.setupChildId=id;delete job.setupPins;
      }
      await save();
    }
    catch {
      if(setupChild)delete jobs()[setupChild.id];
      if (writeStock) Object.assign(stock, { profiles: storedProfiles, status: storedStatus, updatedAt: storedUpdatedAt });
      undoHistory();
      snapshot.forEach(([item, name]) => { item.profileName = name; });
      Object.assign(job, previous);
      return res.sendStatus(503);
    } finally {
      committing.delete(job.id);if(setupChild)committing.delete(setupChild.id);
    }
    await updateTimeline(job);
    if(setupChild)void updateTimeline(setupChild);
    if (writeStock) await syncStock(stock,{profileRenames:snapshot}).catch(() => {});
    if (image) {
      const attachment = { source: image, filename: 'crunchyroll-delete.jpg' };
      const options = { caption: `Crunchyroll · ${job.stockId} · ${job.reason}` };
      try {
        try { await bot.telegram.sendPhoto(job.chatId, attachment, options); }
        catch (error) {
          if (error.code !== 400 || typeof bot.telegram.sendDocument !== 'function') throw error;
          await bot.telegram.sendDocument(job.chatId, attachment, options);
        }
        job.deleteFeedback.photo = 'sent';
      } catch (error) {
        job.deleteFeedback.photo = 'failed';
        console.warn('Crunchyroll Delete screenshot delivery failed', error.code || error.name);
      }
      await save().catch(() => {});
      void updateTimeline(job);
    }
    res.json({ status: final });
  }
  async function handleText(ctx, stock, input) {
    if (!await adminPrivate(ctx)) return;
    if(flow.get(ctx.from.id)?.mode==='crConnectPin')return finishConnection(ctx,flow.get(ctx.from.id).stockId,input);
    try { const f=flow.get(ctx.from.id);if(f?.operation==='rename-pin'&&f.selectedIds&&(!stock||active(stock).filter(p=>setupEligible(stock,p,data.orders||[])).map(p=>p.id).join('\n')!==f.selectedIds.join('\n')))throw Error('Stock changed. Open Stock again.');await preview(ctx, stock, input, f?.operation,false,f?.selectedIds||null); flow.delete(ctx.from.id); }
    catch (e) { return reject(ctx, e); }
  }
  handleText.startConnection=startConnection;
  return handleText;
}

module.exports = { buildPlan, mount, isCrunchyrollStock, isJobTimeline, pendingIdentityLink, reconcileWithAutoLink, requiresProfileSync };
