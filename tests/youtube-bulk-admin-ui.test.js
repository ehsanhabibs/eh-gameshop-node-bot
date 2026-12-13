const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test('YouTube admin request supports per-item selection and confirmed selected/all bulk completion', () => {
  const source = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
  assert.match(source, /ytadm:sel:/);
  assert.match(source, /ytadm:bulk:ask:/);
  assert.match(source, /ytadm:bulk:do:/);
  assert.match(source, /COMPLETE SELECTED/);
  assert.match(source, /COMPLETE ALL/);
  assert.match(source, /youtubeAdminSelection\.eligible\(item\)/);
  assert.match(source, /updateYoutubeItemStatus\(item,'Completed',ctx\.from\.id\)/);
  assert.match(source, /notifyYoutubeRequestOwner\(parent\)/);
});

test('YouTube reseller request status uses compact semantic status pills', () => {
  const source = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
  assert.match(source, /function youtubeStatusPill\(status\)/);
  assert.ok(source.includes('style="success">✓ COMPLETED'));
  assert.ok(source.includes('style="danger">✕ CANCELLED'));
  assert.match(source, /🟠 HOLD/);
});

test('Reseller product category buttons use consistent native neutral styling', () => {
  const source = fs.readFileSync(path.join(root, 'reseller-system.js'), 'utf8');
 const grid=require('../lib/reseller-store-ui').productGrid();
 for(const [id,label] of [['0','▸ Prime Video'],['1','֎ Crunchyroll'],['2','[▷] YouTube'],['3','⚿ VPN']]){
  assert.ok(grid.includes('data="rs:cat:'+id+'"'));assert.ok(grid.includes(label));
 }
 assert.doesNotMatch(grid,/style=/);
});


test('YouTube request overview displays per-status item counts and Select All control', () => {
  const source = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
  assert.match(source, /function youtubeStatusSummary\(parent\)/);
  assert.match(source, /ITEM STATUS SUMMARY/);
  assert.match(source, /SELECT ALL/);
  assert.match(source, /ytadm:bulk:all:/);
  assert.match(source, /youtubeAdminSelections/);
});

test('new YouTube request notifications show item status summary before opening details', () => {
  const source = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
  assert.match(source, /<tr><th>ITEM STATUS<\/th><td>\$\{esc\(youtubeStatusSummary\(parent\)\)\}<\/td><\/tr>/);
});

test('Mini App YouTube request cards show total and per-status item counts', () => {
  const portal = fs.readFileSync(path.join(root, 'Public', 'portal.html'), 'utf8');
  assert.match(portal, /const summary=\['Pending Review','Accepted','Processing','Hold','Completed','Cancelled'\]/);
  assert.match(portal, /\$\{\(x\.items\|\|\[\]\)\.length\} total/);
});
