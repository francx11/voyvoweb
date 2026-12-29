// The shop's real offers: they apply themselves when the order is picked up,
// with the same result as the till (tenants/voy-volando/negocio.json there).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vv-offers-'));
const real = (name) => path.join(__dirname, '..', 'data', name);
for (const f of ['menu.json', 'ordering.json']) fs.copyFileSync(real(f), path.join(tmp, f));
process.env.DATA_DIR = tmp;
const { priceOrder } = require('../src/services/order-pricing');
const { resolveOffers } = require('../src/services/order-offers');

const menu = JSON.parse(fs.readFileSync(real('menu.json'), 'utf8'));
const { offers } = JSON.parse(fs.readFileSync(real('ordering.json'), 'utf8'));
const pizzas = (tier) => menu.filter((p) => (p.pricing || {}).tierId === tier).map((p) => p.id);
const [classic, otherClassic] = pizzas('clasica');
const [special, otherSpecial] = pizzas('especial');
const [gourmet] = pizzas('gourmet');
const line = (itemId, sizeId, extra) => ({ itemId, sizeId, qty: 1, ...extra });
const total = (items, type = 'pickup') => priceOrder(items, type).total;

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('a large classic costs 10 € when picked up, and the order says why', () => {
  const order = priceOrder([line('pz-margarita', 'fam')], 'pickup');
  assert.equal(order.total, 10);
  assert.equal(order.subtotal, 11.7);
  assert.equal(order.items[0].unitPrice, 11.7);
  assert.deepEqual(order.discounts, [
    { id: 'oferta-familiar-clasica', label: 'Familiar clásica a 10 €', amount: 1.7 },
  ]);
});

test('delivery keeps the menu price', () => {
  const order = priceOrder([line(classic, 'fam')], 'delivery');
  assert.deepEqual(order.discounts, []);
  assert.equal(order.total, 13.7);
});

test('large pizzas: every unit, specials, half and half, extras apart, no gourmet', () => {
  assert.equal(total([line(classic, 'fam', { qty: 3 })]), 30);
  assert.equal(total([line(special, 'fam')]), 12);
  assert.equal(total([line(gourmet, 'fam')]), 13.7);
  assert.equal(total([line(classic, 'med')]), 9.7);
  const half = (halfItemId) => ({ modifierIds: ['mitad'], halfItemId });
  assert.equal(total([line(classic, 'fam', half(otherClassic))]), 11);
  assert.equal(total([line(special, 'fam', half(otherSpecial))]), 13.5);
  assert.equal(total([line(classic, 'fam', { modifierIds: ['borde-cheddar-roquefort'] })]), 13);
});

test('three small ones for 18 €, with one special at most', () => {
  assert.equal(total([line(classic, 'peq', { qty: 2 })]), 13.4);
  assert.equal(total([line(classic, 'peq', { qty: 3 })]), 18);
  assert.equal(total([line(classic, 'peq', { qty: 7 })]), 42.7);
  assert.equal(total([line(special, 'peq'), line(classic, 'peq', { qty: 2 })]), 18);
  assert.equal(total([line(special, 'peq', { qty: 2 }), line(classic, 'peq')]), 23.1);
  assert.equal(total([line(special, 'peq', { qty: 2 }), line(classic, 'peq', { qty: 2 })]), 26.2);
  assert.equal(total([line(classic, 'peq', { qty: 3 }), line(classic, 'fam')]), 28);
});

test('churrillos cost 2 € with each large pizza, also delivered', () => {
  const churrillos = (qty) => ({ itemId: 'postre-churrillos-de-pizza-10u', qty });
  assert.equal(total([churrillos(1)]), 2.9);
  assert.equal(total([line(classic, 'med'), churrillos(1)]), 12.6);
  assert.equal(total([line(classic, 'fam'), churrillos(1)]), 12);
  assert.equal(total([churrillos(1), line(gourmet, 'fam')]), 15.7);
  assert.equal(total([line(classic, 'fam', { qty: 2 }), churrillos(3)]), 26.9);
  assert.equal(total([line(classic, 'fam'), churrillos(1)], 'delivery'), 15.7);
});

test('the offers page and the order agree on the churrillos', () => {
  const published = JSON.parse(fs.readFileSync(real('offers.json'), 'utf8')).items;
  const { price } = offers.find((o) => o.itemId === 'postre-churrillos-de-pizza-10u');
  assert.match(published.find((o) => o.id === 'churrillos-2').title, new RegExp(`a ${price} €`));
});

test('an offer switched off in the menu stops applying', () => {
  const off = menu.map((p) => (p.id === offers[0].id ? { ...p, active: false } : p));
  assert.equal(resolveOffers(offers, menu).length, 4);
  assert.equal(resolveOffers(offers, off).length, 3);
});
