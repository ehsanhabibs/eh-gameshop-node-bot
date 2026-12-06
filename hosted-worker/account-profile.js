'use strict';

const { readFileSync, readdirSync, statSync } = require('node:fs');
const { join } = require('node:path');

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
      if (entry.isDirectory() && /^STK-\d{4}$/.test(entry.name)) directories.push(join(accounts, entry.name));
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
    const matches = keyed.filter(item => item.identity?.email === requested.email);
    if (matches.length) {
      matches.sort((left, right) => Number(right.identity.stockId === stockId) - Number(left.identity.stockId === stockId) ||
        right.modifiedAt - left.modifiedAt);
      return matches[0].directory;
    }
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

if (require.main === module) {
  const [volume, stockId, selectionKey = ''] = process.argv.slice(2);
  process.stdout.write(resolveAccountDirectory(volume, stockId, selectionKey));
}

module.exports = { resolveAccountDirectory, workerIdentity, savedAccounts };
