'use strict';

const { readFileSync, readdirSync, statSync, lstatSync } = require('node:fs');
const { join, dirname, basename, resolve } = require('node:path');
const { createHash } = require('node:crypto');
const accountDirectoryName=/^STK-\d{4}(?:-[a-f0-9]{16})?$/;

function workerIdentity(key) {
  const match = String(key || '').match(/^cr1\.([\w-]{1,420})\.[\w-]{43}$/);
  if (!match) return null;
  try {
    const identity = Buffer.from(match[1], 'base64url').toString('utf8');
    const separator = identity.indexOf(':');
    if (separator < 0) return null;
    const stockId = identity.slice(0, separator);
    const email = identity.slice(separator + 1).trim().toLowerCase();
    if (!/^STK-\d{4}$/.test(stockId) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
    return { stockId, email };
  } catch {
    return null;
  }
}

function readWorkerKey(directory) {
  try { return readFileSync(join(directory, 'home', 'crunchyroll-worker-key'), 'utf8').trim(); }
  catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
}

function modifiedAt(directory) {
  try { return statSync(join(directory, 'chrome')).mtimeMs; }
  catch { return 0; }
}

function accountDirectories(volume) {
  const directories = [volume];
  const accounts = join(volume, 'accounts');
  try {
    for (const entry of readdirSync(accounts, { withFileTypes: true })) {
      if (entry.isDirectory() && accountDirectoryName.test(entry.name)) directories.push(join(accounts, entry.name));
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  return directories;
}

function resolveAccountDirectory(volume, stockId, selectionKey = '') {
  const directories = accountDirectories(volume);
  const requested = workerIdentity(selectionKey);
  const keyed = directories.map(directory => ({
    directory,
    identity: workerIdentity(readWorkerKey(directory)),
    modifiedAt: modifiedAt(directory)
  }));

  if (requested) {
    if(requested.stockId!==stockId)throw Error('PROFILE_STOCK_SCOPE_MISMATCH');
    const matches = keyed.filter(item => item.identity?.email === requested.email);
    if (matches.length) {
      matches.sort((left, right) => Number(right.identity.stockId === stockId) - Number(left.identity.stockId === stockId) ||
        right.modifiedAt - left.modifiedAt);
      return matches[0].directory;
    }
    // If a Stock was replaced with a different email, never open the old
    // account's browser state for the new identity. Keep the old directory
    // intact (it may hold a legitimate Google binding) and use a separate
    // deterministic session directory. Do not copy authentication state.
    const canonical=stockId==='STK-0005'?volume:join(volume,'accounts',stockId);
    const conflict=keyed.some(item=>item.identity&&(item.directory===canonical||item.identity.stockId===stockId));
    if(conflict){
      const suffix=createHash('sha256').update(requested.email).digest('hex').slice(0,16);
      const separate=join(volume,'accounts',stockId+'-'+suffix);
      const prior=keyed.find(item=>item.directory===separate);
      if(prior?.identity&&(prior.identity.stockId!==stockId||prior.identity.email!==requested.email))throw Error('PROFILE_DIRECTORY_IDENTITY_CONFLICT');
      return separate;
    }
    return canonical;
  }

  const existing = keyed.find(item => item.identity?.stockId === stockId);
  if (existing) return existing.directory;
  return stockId === 'STK-0005' ? volume : join(volume, 'accounts', stockId);
}

// Read only worker identity and verification metadata, never cookies or passwords.
function savedAccounts(volume) {
  const byEmail = new Map();
  for (const directory of accountDirectories(volume)) {
    try {
      const identity = workerIdentity(readWorkerKey(directory));
      if (!identity || !statSync(join(directory, 'chrome')).isDirectory()) continue;
      let verifiedAt = 0;
      try {
        const record = JSON.parse(readFileSync(join(directory, 'home', 'crunchyroll-last-verified'), 'utf8'));
        if (record.email === identity.email && Number.isFinite(record.at) && record.at > 0 && record.at <= Date.now()) verifiedAt = record.at;
      } catch {}
      const row = { ...identity, verifiedAt, modifiedAt: modifiedAt(directory) };
      const prior = byEmail.get(identity.email);
      if (!prior || row.verifiedAt > prior.verifiedAt || (row.verifiedAt === prior.verifiedAt && row.modifiedAt > prior.modifiedAt)) byEmail.set(identity.email, row);
    } catch {}
  }
  return [...byEmail.values()].sort((a,b)=>a.email.localeCompare(b.email)).map(({modifiedAt,...row})=>row);
}

// Inventory is intentionally independent of account-directory selection.
// Missing keys must not make existing browser directories disappear.
function accountInventory(volume, { activeChrome, activeKey = '', activeVerified = false, verifiedOnly = false } = {}) {
  const root = resolve(volume);
  const directories = new Set([root]);
  let scanErrors = 0;
  try {
    for (const entry of readdirSync(join(root, 'accounts'), { withFileTypes: true })) {
      if (entry.isDirectory() && accountDirectoryName.test(entry.name)) directories.add(join(root, 'accounts', entry.name));
    }
  } catch (error) { if (error.code !== 'ENOENT') scanErrors++; }
  const active = activeChrome ? resolve(activeChrome) : '';
  const activeRoot = active ? dirname(active) : '';
  if (basename(active) === 'chrome' && (activeRoot === root ||
      (dirname(activeRoot) === join(root,'accounts') && accountDirectoryName.test(basename(activeRoot))))) directories.add(activeRoot);
  const known = new Map(), unidentified = [];
  let profileCount = 0;
  for (const directory of directories) {
    const chrome = join(directory,'chrome');
    try {
      if (!lstatSync(chrome).isDirectory()) continue;
    } catch (error) { if(error.code !== 'ENOENT') scanErrors++; continue; }
    profileCount++;
    const current = chrome === active;
    const label = directory === root ? 'Base profile' : basename(directory);
    let keyIdentity = null;
    try { keyIdentity = workerIdentity(readWorkerKey(directory)); } catch { scanErrors++; }
    const activeIdentity = current ? workerIdentity(activeKey) : null;
    // A current authenticated scoped key is a stock association, not proof of login.
    const identity = keyIdentity || activeIdentity;
    let verifiedAt = 0;
    try {
      const record = JSON.parse(readFileSync(join(directory,'home','crunchyroll-last-verified'),'utf8'));
      if(identity && record.email === identity.email && Number.isFinite(record.at) && record.at > 0 && record.at <= Date.now()) verifiedAt=record.at;
    } catch(error) { if(error.code !== 'ENOENT') scanErrors++; }
    if (verifiedOnly && !verifiedAt && !(current && activeVerified && activeIdentity?.email === identity?.email && identity)) { profileCount--; continue; }
    if (!identity) { unidentified.push({label,current}); continue; }
    const verifiedNow = Boolean(current && activeVerified && activeIdentity?.email === identity.email);
    const row = { ...identity, label, current, verifiedNow, verifiedAt, identitySource: keyIdentity ? 'saved-key' : 'active-key' };
    const old=known.get(identity.email);
    if(!old || row.verifiedNow || (!old.verifiedNow && (row.current || (!old.current && row.verifiedAt>old.verifiedAt)))) known.set(identity.email,row);
  }
  return { accounts:[...known.values()].sort((a,b)=>a.email.localeCompare(b.email)), unidentified, profileCount, scanErrors };
}

// A stock label identifies the current catalog account, not a verified browser login.
function labelUnknownProfiles(inventory, catalogRows) {
  const emails = new Map((Array.isArray(catalogRows)?catalogRows:[]).filter(row=>row&&/^STK-\d{4}$/.test(row.stockId)&&typeof row.email==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)).map(row=>[row.stockId,row.email]));
  return inventory.unidentified.map(row=>{
    const stockId = row.label === 'Base profile' ? 'STK-0005' : row.label.match(/^STK-\d{4}/)?.[0];
    const email = emails.get(stockId);
    return {...row,stockId,email:email||null};
  });
}

if (require.main === module) {
  const [volume, stockId, selectionKey = ''] = process.argv.slice(2);
  process.stdout.write(resolveAccountDirectory(volume, stockId, selectionKey));
}

module.exports = { resolveAccountDirectory, workerIdentity, savedAccounts, accountInventory, labelUnknownProfiles };
