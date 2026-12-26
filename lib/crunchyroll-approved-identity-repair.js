'use strict';

const { createHmac, timingSafeEqual } = require('node:crypto');
const routePattern = /^\/profiles\/manage\/[\w-]{1,128}$/;
const normalize = value => String(value || '').trim().toLowerCase();
const active = profile => profile.active !== false && !['Deleted','Replaced','Inactive'].includes(profile.status);
const linked = profile => Boolean(profile.customerId || profile.customerLinked || profile.resellerId ||
  profile.assignedOrderItemId || profile.status === 'Running');

function requireCondition(value, reason) {
  if (!value) throw Error(reason);
}

function verifyAccount(stock, approval) {
  requireCondition(normalize(stock.email) && /^[a-f0-9]{64}$/.test(approval.accountFingerprint || '') &&
    /^[a-f0-9]{64}$/.test(approval.accountWitnessKey || ''),'ACCOUNT_PROOF_MISSING');
  const proof = createHmac('sha256', approval.accountWitnessKey).update(normalize(stock.email)).digest();
  requireCondition(timingSafeEqual(proof, Buffer.from(approval.accountFingerprint, 'hex')),'ACCOUNT_PROOF_MISMATCH');
}

function prepare(data, approval, now) {
  requireCondition(approval && /^crid-[a-f0-9-]{36}$/.test(approval.id) &&
    /^STK-\d{4}$/.test(approval.stockId) && Array.isArray(approval.mappings) &&
    approval.mappings.length >= 1 && approval.mappings.length <= 5, 'APPROVAL_INVALID');
  const stocks = data.stocks || [];
  const matching = stocks.filter(stock => stock.id === approval.stockId && normalize(stock.product) === 'crunchyroll');
  requireCondition(matching.length === 1, 'STOCK_UNCONFIRMED');
  const stock = matching[0];
  verifyAccount(stock, approval);
  const scan = stock.crProfileSync;
  const profiles = stock.profiles.filter(active);
  const keys = approval.mappings.map(link => link.profileId);
  const routes = approval.mappings.map(link => link.route);
  requireCondition(new Set(keys).size === keys.length && new Set(routes).size === routes.length &&
    approval.mappings.every(link => typeof link.name === 'string' && link.name.trim() === link.name &&
      link.name.length > 0 && link.name.length <= 60 && routePattern.test(link.route) &&
      typeof link.customerLinked === 'boolean' && typeof link.primary === 'boolean'),
  'APPROVAL_DUPLICATE_OR_INVALID');
  const targets = approval.mappings.map(link => {
    const matches = profiles.filter(profile => profile.id === link.profileId);
    requireCondition(matches.length === 1 && stocks.reduce((count, item) =>
      count + (item.profiles || []).filter(profile => profile.id === link.profileId).length, 0) === 1,
    'PROFILE_ID_DUPLICATE_OR_MISSING');
    return { link, profile: matches[0] };
  });

  const already = targets.every(({link,profile}) => profile.crProfileRoute === link.route &&
    normalize(profile.crIdentityEmail) === normalize(stock.email) &&
    profile.history?.some(row => row.approvalId === approval.id && row.route === link.route));
  if (already) return { stock, already: true };

  const checked = Date.parse(approval.liveVerifiedAt || '');
  const expires = Date.parse(approval.expiresAt || '');
  requireCondition(Number.isFinite(checked) && checked <= now &&
    Number.isFinite(expires) && expires > now && expires - checked <= 3600000, 'APPROVAL_EXPIRED_OR_UNVERIFIED');
  requireCondition(scan?.at === approval.persistedScanAt && !!scan.at &&
    scan.liveCount === profiles.length && scan.stockCount === profiles.length &&
    scan.missing?.length === 0 && scan.unresolved?.length === targets.length &&
    scan.unmapped?.length === targets.length && scan.identities?.length === profiles.length - targets.length,
  'VERIFIED_SCAN_CHANGED');
  requireCondition(!Object.values(data.crunchyrollProfileJobs || {}).some(job =>
    job.stockId === stock.id && ['running','queued'].includes(job.status)), 'STOCK_JOB_ACTIVE');

  const existing = scan.identities.map(item => item.route);
  requireCondition([...existing,...routes].every(route => routePattern.test(route)) &&
    new Set([...existing,...routes]).size === profiles.length, 'DUPLICATE_LIVE_IDENTITY');
  const anchors = profiles.filter(profile => !keys.includes(profile.id));
  requireCondition(anchors.every(profile => normalize(profile.crIdentityEmail) === normalize(stock.email) &&
    !profile.crSyncMissing && !profile.crSyncUnconfirmed && scan.identities.some(item =>
      item.id === profile.id && item.route === profile.crProfileRoute && item.name === profile.profile && item.state !== 'MISSING'
    )), 'ACCOUNT_ANCHORS_CHANGED');
  requireCondition(anchors.filter(profile => profile.primary === true).length +
    approval.mappings.filter(link => link.primary).length === 1, 'PRIMARY_IDENTITY_AMBIGUOUS');

  for (const {link,profile} of targets) {
    requireCondition(!profile.reservedForItemId && !profile.crProfileRoute && profile.crSyncUnconfirmed === true &&
      scan.unresolved.filter(name => name === profile.profile).length === 1 &&
      scan.unmapped.filter(item => item.route === link.route &&
        item.name === link.name && item.primary === link.primary).length === 1, 'TARGET_IDENTITY_CHANGED');
    requireCondition(linked(profile) === link.customerLinked &&
      (profile.customerExpiry || null) === (link.customerExpiry || null), 'CUSTOMER_LINK_CHANGED');
    for (const other of stocks) {
      requireCondition(!(other.profiles || []).some(row => row.id !== profile.id &&
        (row.crProfileRoute === link.route || (other.id !== stock.id && active(row) &&
          normalize(other.email) === normalize(stock.email) && normalize(row.profile) === normalize(link.name)))),
      'IDENTITY_ALREADY_CLAIMED');
    }
  }

  const detectedAt = new Date(now).toISOString();
  const byId = new Map(targets.map(target => [target.profile.id, target.link]));
  const updatedProfiles = stock.profiles.map(profile => {
    const link = byId.get(profile.id);
    if (!link) return profile;
    return {
      ...profile, crProfileRoute: link.route, crIdentityEmail: normalize(stock.email),
      primary: link.primary, crSyncMissing: false, crSyncUnconfirmed: false,
      history: [...(profile.history || []), {
        type: 'CR_PROFILE_IDENTITY_LINKED', source: 'explicit-administrator-approval',
        approvalId: approval.id, previousRoute: null, route: link.route, liveName: link.name,
        detectedAt, verifiedScanAt: scan.at, liveRecheckedAt: approval.liveVerifiedAt
      }]
    };
  });
  return { stock, updatedProfiles, detectedAt, count: targets.length };
}

async function applyApprovedIdentityRepair(data, approval, save, now = Date.now()) {
  const plan = prepare(data, approval, now);
  if (plan.already) return { repaired: 0, already: true };
  const {stock,updatedProfiles,detectedAt,count}=plan;
  const originalProfiles=stock.profiles;
  const previousUpdatedAt=stock.updatedAt;
  stock.profiles=updatedProfiles;
  stock.updatedAt=detectedAt;
  try {
    await save({strict:true});
  } catch (error) {
    stock.profiles=originalProfiles;
    if (previousUpdatedAt===undefined) delete stock.updatedAt;
    else stock.updatedAt=previousUpdatedAt;
    throw error;
  }
  return {repaired:count,already:false};
}

module.exports={applyApprovedIdentityRepair,planApprovedIdentityRepair:prepare};
