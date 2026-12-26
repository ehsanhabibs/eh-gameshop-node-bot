'use strict';
const {createHmac,randomBytes,randomUUID}=require('node:crypto');
const {planApprovedIdentityRepair}=require('./crunchyroll-approved-identity-repair');
const {reconcileProfiles}=require('./crunchyroll-profile-sync');
const norm=v=>String(v||'').trim().toLowerCase();
const active=p=>p.active!==false&&!['Deleted','Replaced','Inactive'].includes(p.status);
const linked=p=>Boolean(p.customerId||p.customerLinked||p.resellerId||p.assignedOrderItemId||p.status==='Running');
const route=/^\/profiles\/manage\/[\w-]{1,128}$/;
const fail=()=>{throw Error('Mapping changed or unavailable. Scan again.');};
const fingerprint=p=>JSON.stringify([p.id,p.profile,p.primary,p.crProfileRoute,p.crIdentityEmail,p.crSyncMissing,p.crSyncUnconfirmed,p.reservedForItemId,p.status,p.customerId,p.customerLinked,p.resellerId,p.assignedOrderItemId,p.customerExpiry]);
function mappingCandidates(stock,now=Date.now()){
 const report=stock?.crProfileSync,profiles=(stock?.profiles||[]).filter(active),at=Date.parse(report?.at||'');
 if(!report||!Number.isFinite(at)||at>now||now-at>15*60*1000||norm(report.accountEmail)!==norm(stock.email)||!report.accountEmail||
 !Array.isArray(report.unmapped)||!Array.isArray(report.unresolved)||!Array.isArray(report.identities)||report.missing?.length!==0||
 report.stockCount!==profiles.length||report.liveCount!==profiles.length||!report.unmapped.length||
 report.unmapped.length!==report.unresolved.length||report.identities.length+report.unmapped.length!==profiles.length)return null;
 const targets=profiles.filter(p=>p.crSyncUnconfirmed===true&&!p.crProfileRoute&&!p.reservedForItemId&&report.unresolved.filter(n=>n===p.profile).length===1);
 if(targets.length!==report.unresolved.length||new Set(targets.map(p=>p.id)).size!==targets.length)return null;
 const live=report.unmapped.map(p=>({name:p.name,route:p.route,primary:p.primary}));
 const anchors=profiles.filter(p=>!targets.includes(p));
 if(!anchors.every(p=>p.crProfileRoute&&norm(p.crIdentityEmail)===norm(stock.email)&&!p.crSyncMissing&&!p.crSyncUnconfirmed&&
 report.identities.some(i=>i.id===p.id&&i.route===p.crProfileRoute&&i.name===p.profile&&i.state!=='MISSING')))return null;
 const snapshot=[...live,...anchors.map(p=>({name:p.profile,route:p.crProfileRoute,primary:p.primary}))];
 if(snapshot.some(p=>typeof p.name!=='string'||!p.name.trim()||p.name.length>60||!route.test(p.route)||typeof p.primary!=='boolean')||
 new Set(snapshot.map(p=>p.route)).size!==snapshot.length||snapshot.filter(p=>p.primary).length!==1)return null;
 return {stockId:stock.id,email:norm(stock.email),scanAt:report.at,
 targets:targets.map(p=>({id:p.id,name:p.profile,assigned:linked(p),customerExpiry:p.customerExpiry||null})),
 live,snapshot,stockProof:profiles.map(fingerprint).sort().join('\n')};
}
const snapshotKey=rows=>JSON.stringify(rows.map(p=>[p.route,p.name,p.primary]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
function planManualMapping(data,stock,draft,live,email,now=Date.now()){
 const fresh=mappingCandidates(stock,now);
 if(!fresh||!draft||draft.expires<=now||draft.stockId!==stock.id||draft.email!==norm(email)||draft.email!==fresh.email||
 draft.scanAt!==fresh.scanAt||draft.stockProof!==fresh.stockProof||!Array.isArray(live)||
 snapshotKey(live)!==snapshotKey(fresh.snapshot)||snapshotKey(draft.snapshot)!==snapshotKey(fresh.snapshot))fail();
 if(!Array.isArray(draft.pairs)||draft.pairs.length!==fresh.targets.length||
 new Set(draft.pairs.map(p=>p.profileId)).size!==fresh.targets.length||
 new Set(draft.pairs.map(p=>p.route)).size!==fresh.targets.length)fail();
 const mappings=draft.pairs.map(pair=>{
  const target=fresh.targets.find(p=>p.id===pair.profileId),match=fresh.live.find(p=>p.route===pair.route);
  if(!target||!match)fail();
  return {...match,profileId:target.id,customerLinked:target.assigned,customerExpiry:target.customerExpiry};
 });
 const witness=randomBytes(32).toString('hex'),at=new Date(now).toISOString();
 const approval={id:'crid-'+randomUUID(),stockId:stock.id,accountWitnessKey:witness,accountFingerprint:createHmac('sha256',witness).update(fresh.email).digest('hex'),
 persistedScanAt:fresh.scanAt,liveVerifiedAt:at,expiresAt:new Date(Math.min(draft.expires,now+60000)).toISOString(),mappings};
 const prepared=planApprovedIdentityRepair(data,approval,now);
 if(prepared.stock!==stock||prepared.already)fail();
 const result=reconcileProfiles({...stock,profiles:prepared.updatedProfiles},live,email,at);
 if(result.report.unmapped.length||result.report.unresolved.length||result.report.missing.length)fail();
 result.report.manualMapped=mappings.map(m=>({id:m.profileId,name:m.name,route:m.route}));
 return result;
}
module.exports={mappingCandidates,planManualMapping};
