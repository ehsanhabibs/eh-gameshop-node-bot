const test = require('node:test');
const assert = require('node:assert/strict');
const v = require('../lib/vpn-catalog');

test('suggested colours follow the brand logo colour, otherwise no colour', () => {
  assert.equal(v.suggestColor('NordVPN'), 'blue');
  assert.equal(v.suggestColor('ExpressVPN'), 'red');
  assert.equal(v.suggestColor('PIA'), 'green');
  assert.equal(v.suggestColor('Proton VPN'), 'none');
  assert.equal(v.suggestColor('HMA'), 'none');
  assert.equal(v.styleFor({ name: 'NordVPN', color: 'auto' }), 'primary');
  assert.equal(v.styleFor({ name: 'NordVPN', color: 'green' }), 'success');
  assert.equal(v.styleFor({ name: 'Proton', color: 'none' }), '');
  assert.equal(v.styleFor({ name: 'Proton' }), '');
});

test('admin adds brands and packages; names are unique and validated', () => {
  const data = {};
  const nord = v.addBrand(data, { name: 'NordVPN' });
  v.addBrand(data, { name: 'HMA', color: 'none' });
  assert.throws(() => v.addBrand(data, { name: 'nordvpn' }), /already exists/);
  assert.throws(() => v.addBrand(data, { name: 'X', color: 'purple' }), /Colour/);
  assert.throws(() => v.addBrand(data, { name: '' }), /required/);
  const p = v.addPackage(data, { brandId: 'NordVPN', label: '7 Days', days: 7, price: 120 }, { newId: () => 'P1' });
  assert.equal(p.name, 'VPN · NordVPN · 7 Days');
  assert.equal(p.category, 'Privacy & VPN');
  assert.equal(p.brandId, nord.id);
  assert.equal(p.durationDays, 7);
  assert.throws(() => v.addPackage(data, { brandId: 'nordvpn', label: '7 days', days: 7, price: 99 }), /already exists/);
  assert.throws(() => v.addPackage(data, { brandId: 'nope', label: '1 Month', days: 30, price: 99 }), /Brand not found/);
  assert.throws(() => v.addPackage(data, { brandId: 'NordVPN', label: '1 Month', days: 30, price: 0 }), /Price/);
  assert.throws(() => v.addPackage(data, { brandId: 'NordVPN', label: '1 Month', days: -1, price: 10 }), /Days/);
});

test('listing groups packages per brand, shortest duration first, hides archived ones, and keeps legacy VPN products apart', () => {
  const data = { products: [{ id: 'L1', name: 'VPN Subscription', category: 'Privacy & VPN', price: 100, active: true }, { id: 'X', name: 'Netflix', category: 'Entertainment', active: true }] };
  v.addBrand(data, { name: 'NordVPN' });
  v.addBrand(data, { name: 'Empty' });
  v.addPackage(data, { brandId: 'NordVPN', label: '1 Month', days: 30, price: 300 }, { newId: () => 'P30' });
  v.addPackage(data, { brandId: 'NordVPN', label: '3 Days', days: 3, price: 50 }, { newId: () => 'P3' });
  v.addPackage(data, { brandId: 'NordVPN', label: '7 Days', days: 7, price: 90 }, { newId: () => 'P7' });
  data.products.find(p => p.id === 'P7').active = false;
  const nord = v.listBrands(data).find(x => x.brand.name === 'NordVPN');
  assert.deepEqual(nord.packages.map(p => p.package), ['3 Days', '1 Month']);
  assert.equal(nord.style, 'primary');
  assert.equal(v.listBrands(data).find(x => x.brand.name === 'Empty').packages.length, 0);
  assert.deepEqual(v.legacyPackages(data).map(p => p.id), ['L1']);
  assert.equal(v.hasBrandCatalog(data), true);
  assert.equal(v.hasBrandCatalog({ products: [] }), false);
});

test('command parsing', () => {
  assert.deepEqual(v.parseBrandCommand('Proton VPN | none'), { name: 'Proton VPN', color: 'none' });
  assert.deepEqual(v.parseBrandCommand('HMA'), { name: 'HMA', color: 'auto' });
  assert.throws(() => v.parseBrandCommand('  '), /Use:/);
  assert.deepEqual(v.parsePackageCommand('NordVPN | 7 Days | 7 | 120'), { brandId: 'NordVPN', label: '7 Days', days: '7', price: '120' });
  assert.throws(() => v.parsePackageCommand('NordVPN | 7 Days'), /Use:/);
});

test('package products plug into the existing tier / special price lookup by name', () => {
  const { tierPrice } = require('../reseller-system');
  const data = {};
  v.addBrand(data, { name: 'NordVPN' });
  const p = v.addPackage(data, { brandId: 'NordVPN', label: '7 Days', days: 7, price: 120 });
  const reseller = { tier: 'Rate 2', tierPrices: { 'Rate 2': { [p.name]: 100 } }, specialPrices: {} };
  assert.equal(tierPrice(reseller, p.name, p.price), 100);
  reseller.specialPrices[p.name] = 90;
  assert.equal(tierPrice(reseller, p.name, p.price), 90);
  assert.equal(tierPrice({ tier: 'Rate 1' }, p.name, p.price), 120);
});

test('order of a VPN package is auto-delivered from that exact brand+package stock; another brand or package waits for manual delivery', () => {
  const d = require('../lib/domain');
  const data = { orders: [], ledger: [], nextOrderId: 1, resellers: { '12345': { active: true, name: 'R' } } };
  v.addBrand(data, { name: 'NordVPN' }); v.addBrand(data, { name: 'HMA' });
  const nord7 = v.addPackage(data, { brandId: 'NordVPN', label: '7 Days', days: 7, price: 120 });
  const hma7 = v.addPackage(data, { brandId: 'HMA', label: '7 Days', days: 7, price: 80 });
  const slot = id => [{ id: `${id}-P01`, profile: 'VPN', pin: '', active: true, status: 'Available' }];
  const stockNord = { id: 'STK-1', product: nord7.name, email: 'id1', password: 'pw1', originalExpiry: '2099-12-31', profiles: slot('STK-1') };
  const stockHma = { id: 'STK-2', product: hma7.name, email: 'id2', password: 'pw2', originalExpiry: '2099-12-31', profiles: slot('STK-2') };
  const order = d.createResellerBuyOrder(data, { resellerId: '12345', customerId: '67890', product: nord7.name, quantity: 1, priceEach: 120 });
  order.items[0].product = nord7.name;
  const prepared = d.prepareResellerAutoDelivery(data, order, [stockHma, stockNord]);
  assert.equal(prepared.length, 1);
  assert.equal(prepared[0].stock.id, 'STK-1', 'the NordVPN 7 Days account, never the HMA one');
  // no matching stock -> waits for the admin (manual delivery)
  const order2 = d.createResellerBuyOrder(data, { resellerId: '12345', customerId: '67890', product: nord7.name, quantity: 1, priceEach: 120 });
  order2.items[0].product = nord7.name;
  assert.deepEqual(d.prepareResellerAutoDelivery(data, order2, [stockHma]), []);
  assert.equal(order2.items[0].status, 'Awaiting Stock');
});

test('wiring: reseller shop shows brands then packages, admin has /vpn commands, stock add has a brand/package picker, Telegram adds brands and packages; Mini App editor removed', () => {
  const fs = require('node:fs'), path = require('node:path');
  const root = path.resolve(__dirname, '..');
  const index = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
  const shop = fs.readFileSync(path.join(root, 'reseller-system.js'), 'utf8');
  const portal = fs.readFileSync(path.join(root, 'Public', 'portal.html'), 'utf8');
  for (const needle of ['rs:vpnb:', 'vpnCatalog.hasBrandCatalog(data)', 'OTHER VPN', 'tierPrice(r,p.name,Number(p.price||0))']) assert.ok(shop.includes(needle), needle);
  for (const needle of ["bot.command('vpn'", "bot.command('vpnbrand'", "bot.command('vpnpackage'", 'stockvpn:b:', 'stockvpn:p:', 'startStockAddFlow', '/api/admin/vpn-brands', '/api/admin/vpn-packages', 'stockDefaultPrice', 'stock.vpnUnit=true']) assert.ok(index.includes(needle) || index.includes(needle.replace('))', '))')), needle);
  for (const needle of ['vpnBrandAdd', 'vpnPackageAdd', 'data-vpn-color']) assert.ok(!portal.includes(needle), needle);
  assert.ok(index.includes('stockvpn:newbrand'));assert.ok(index.includes('stockvpn:newpackage:'));
});
