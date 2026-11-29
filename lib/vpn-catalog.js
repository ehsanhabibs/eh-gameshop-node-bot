'use strict';

// VPN brands and their packages.
// A package is an ordinary catalogue product (data.products) whose name is "VPN · <Brand> · <Package>".
// Because tier prices, special reseller prices, stock matching and orders are all keyed by product name,
// the existing Rate 1/2/3 tiers, custom reseller rates, auto-delivery and manual delivery work unchanged.

const CATEGORY = 'Privacy & VPN';
// Telegram buttons only support these styles: primary (blue), success (green), danger (red) or no style.
const COLOR_STYLES = { green: 'success', blue: 'primary', red: 'danger', none: '' };
const COLOR_CHOICES = ['auto', 'green', 'blue', 'red', 'none'];
// Closest of the three colours to each brand's well-known logo colour. Everything else stays uncoloured.
const SUGGESTED = [
  [/nord/i, 'blue'], [/surfshark/i, 'blue'], [/windscribe/i, 'blue'], [/hotspot/i, 'blue'],
  [/express/i, 'red'], [/(^|\W)pia(\W|$)|private\s*internet/i, 'green']
];

function suggestColor(name) {
  const hit = SUGGESTED.find(([re]) => re.test(String(name || '')));
  return hit ? hit[1] : 'none';
}
function resolveColor(choice, name) {
  const c = String(choice || 'auto').toLowerCase();
  if (c === 'auto' || !COLOR_CHOICES.includes(c)) return suggestColor(name);
  return c;
}
function styleFor(brand) {
  return COLOR_STYLES[resolveColor(brand?.color, brand?.name)] || '';
}
function ensure(data) {
  if (!Array.isArray(data.vpnBrands)) data.vpnBrands = [];
  if (!Array.isArray(data.products)) data.products = [];
  return data;
}
const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
function slug(name) {
  return clean(name, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'brand';
}
function packageProductName(brand, label) {
  return `VPN · ${brand.name} · ${label}`;
}

function addBrand(data, { name, color = 'auto' } = {}, { now = new Date().toISOString() } = {}) {
  ensure(data);
  const n = clean(name, 40);
  if (!n) throw new Error('Brand name is required');
  if (/[|·]/.test(n)) throw new Error('Brand name cannot contain | or ·');
  if (data.vpnBrands.some(b => b.active !== false && b.name.toLowerCase() === n.toLowerCase())) throw new Error(`Brand "${n}" already exists`);
  const c = String(color || 'auto').toLowerCase();
  if (!COLOR_CHOICES.includes(c)) throw new Error('Colour must be green, blue, red, none or auto');
  let id = slug(n), i = 2;
  while (data.vpnBrands.some(b => b.id === id)) id = `${slug(n)}-${i++}`;
  const brand = { id, name: n, color: c, active: true, createdAt: now };
  data.vpnBrands.push(brand);
  return brand;
}

function findBrand(data, ref) {
  ensure(data);
  const r = String(ref || '').trim().toLowerCase();
  return data.vpnBrands.find(b => b.active !== false && (b.id === r || b.name.toLowerCase() === r));
}

function updateBrand(data, id, patch = {}) {
  ensure(data);
  const brand = data.vpnBrands.find(b => b.id === id);
  if (!brand) throw new Error('Brand not found');
  if (patch.color !== undefined) {
    const c = String(patch.color || 'auto').toLowerCase();
    if (!COLOR_CHOICES.includes(c)) throw new Error('Colour must be green, blue, red, none or auto');
    brand.color = c;
  }
  if (patch.active !== undefined) brand.active = Boolean(patch.active);
  return brand;
}

function addPackage(data, { brandId, label, days, price, description = '' } = {}, { now = new Date().toISOString(), newId = () => require('crypto').randomUUID() } = {}) {
  ensure(data);
  const brand = findBrand(data, brandId);
  if (!brand) throw new Error('Brand not found. Add it first with /vpnbrand');
  const l = clean(label, 48);
  if (!l) throw new Error('Package label is required (for example 7 Days)');
  if (/[|]/.test(l)) throw new Error('Package label cannot contain |');
  const d = Number(days), p = Number(price);
  if (!Number.isFinite(d) || d < 0 || d > 3650) throw new Error('Days must be a number from 0 to 3650');
  if (!Number.isFinite(p) || p <= 0) throw new Error('Price must be greater than 0');
  const name = packageProductName(brand, l);
  if (data.products.some(x => String(x.name || '').toLowerCase() === name.toLowerCase())) throw new Error(`"${l}" already exists for ${brand.name}`);
  const product = {
    id: newId(), name, category: CATEGORY, brand: brand.name, brandId: brand.id, package: l,
    durationDays: Math.round(d), price: p, description: clean(description, 240), logo: '/assets/vpn.svg',
    active: true, createdAt: now, updatedAt: now
  };
  data.products.push(product);
  return product;
}

function isVpnProduct(p) {
  return Boolean(p && (p.brandId || /vpn/i.test(String(p.category || '')) || /vpn/i.test(String(p.name || ''))));
}

// Active brands (admin order) with their active packages, cheapest first. Brands without packages are kept so the admin can see them.
function listBrands(data, { activeOnly = true } = {}) {
  ensure(data);
  return data.vpnBrands.filter(b => b.active !== false).map(brand => ({
    brand,
    style: styleFor(brand),
    packages: data.products.filter(p => p.brandId === brand.id && (!activeOnly || p.active !== false))
      .sort((a, b) => Number(a.durationDays || 0) - Number(b.durationDays || 0) || Number(a.price || 0) - Number(b.price || 0))
  }));
}
// VPN products created before brands existed.
function legacyPackages(data, { activeOnly = true } = {}) {
  ensure(data);
  return data.products.filter(p => !p.brandId && isVpnProduct(p) && (!activeOnly || p.active !== false));
}
function hasBrandCatalog(data) {
  return listBrands(data).some(x => x.packages.length);
}

// "Name | green"  (colour optional)
function parseBrandCommand(text) {
  const parts = String(text || '').split('|').map(s => s.trim());
  if (!parts[0]) throw new Error('Use: /vpnbrand Name | green|blue|red|none (colour is optional)');
  return { name: parts[0], color: parts[1] || 'auto' };
}
// "Brand | 7 Days | 7 | 120"
function parsePackageCommand(text) {
  const parts = String(text || '').split('|').map(s => s.trim());
  if (parts.length < 4 || parts.slice(0, 4).some(x => !x)) throw new Error('Use: /vpnpackage Brand | 7 Days | 7 | 120   (brand | label | days | price)');
  return { brandId: parts[0], label: parts[1], days: parts[2], price: parts[3] };
}

module.exports = {
  CATEGORY, COLOR_STYLES, COLOR_CHOICES, suggestColor, resolveColor, styleFor, addBrand, findBrand, updateBrand,
  addPackage, packageProductName, listBrands, legacyPackages, hasBrandCatalog, isVpnProduct, parseBrandCommand, parsePackageCommand
};
