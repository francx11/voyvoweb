// The shop's real menu: every combo asks for what the kitchen needs to know.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vv-combos-'));
const real = (name) => path.join(__dirname, '..', 'data', name);
for (const f of ['menu.json', 'ordering.json']) fs.copyFileSync(real(f), path.join(tmp, f));
process.env.DATA_DIR = tmp;
const { priceOrder } = require('../src/services/order-pricing');
const { resolveGroups } = require('../src/services/modifier-groups');

const menu = JSON.parse(fs.readFileSync(real('menu.json'), 'utf8'));
const { modifierGroups } = JSON.parse(fs.readFileSync(real('ordering.json'), 'utf8'));
const price = (itemId, modifierIds, sizeId) =>
  priceOrder([{ itemId, sizeId, qty: 1, modifierIds }], 'pickup');

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('a sauce combo cannot be ordered without saying which sauce', () => {
  const combo = 'combo-alitas-7-unidades-patatas-salsa';
  assert.throws(() => price(combo, []), /¿Qué salsa\?/);
  assert.throws(() => price(combo, ['salsa-barbacoa', 'salsa-picante']), /Demasiadas/);
  const { items, total } = price(combo, ['salsa-barbacoa']);
  assert.equal(items[0].modifiers[0].label, 'Barbacoa');
  assert.equal(total, 7.9);
});

test('gratin combos ask for the gratin of their kind and the can', () => {
  assert.throws(() => price('combo-grande-normal-bebida', ['gr-bbq']), /¿Qué bebida\?/);
  assert.throws(
    () => price('combo-grande-normal-bebida', ['gr-goat', 'bebida-coca-cola']),
    /no permitido/
  );
  assert.equal(price('combo-grande-especial-bebida', ['gr-goat', 'bebida-coca-cola']).total, 7.5);
});

test('the menu is offered with every taco, asks for the drink and is not sold alone', () => {
  const addOn = menu.find((p) => p.id === 'combo-hazlo-menu-patatas-bebida');
  assert.throws(() => price(addOn.id, []), /no suelto/);
  for (const taco of menu.filter((p) => p.category === 'Tacos Franceses')) {
    assert.equal(price(taco.id, []).total, taco.price);
    assert.throws(() => price(taco.id, [addOn.id]), /¿Qué bebida\?/);
    assert.throws(() => price(taco.id, ['bebida-coca-cola']), /no permitido/);
    const { total } = price(taco.id, [addOn.id, 'bebida-coca-cola']);
    assert.equal(total, Math.round((taco.price + addOn.price) * 100) / 100);
  }
});

test('a dish off the menu stops being offered as an option', () => {
  const off = menu.map((p) => (p.id === 'bebida-coca-cola' ? { ...p, active: false } : p));
  const ids = resolveGroups(modifierGroups, off)['bebida-lata'].options.map((o) => o.id);
  assert.ok(!ids.includes('bebida-coca-cola'));
  assert.ok(ids.includes('bebida-coca-cola-zero'));
});

test('every group a dish uses exists', () => {
  for (const p of menu) for (const g of p.modifierGroupIds || []) assert.ok(modifierGroups[g], g);
  for (const g of Object.values(modifierGroups))
    for (const o of g.options) if (o.asks) assert.ok(modifierGroups[o.asks], o.asks);
});

test('dough, crust and half are asked apart, one of each, and add up', () => {
  const pizza = (ids, extra) =>
    priceOrder(
      [{ itemId: 'pz-margarita', sizeId: 'fam', qty: 1, modifierIds: ids, ...extra }],
      'delivery'
    ).items[0].lineTotal;
  assert.equal(pizza([]), 11.7);
  assert.equal(pizza(['masa-extrafina', 'borde-queso']), 14.7);
  assert.equal(pizza(['doble-masa', 'borde-roquefort']), 16.7);
  const other = menu.find(
    (p) => p.modifierGroupIds?.includes('pizza-mitad') && p.id !== 'pz-margarita'
  );
  assert.equal(pizza(['borde-cheddar', 'mitad'], { halfItemId: other.id }), 15.7);
  assert.throws(() => pizza(['borde-queso', 'borde-cheddar']), /Demasiadas/);
  assert.throws(() => pizza(['doble-masa', 'masa-extrafina']), /Demasiadas/);
});

test('a taco can be gratinated and carry a sauce on top', () => {
  const taco = menu.find((p) => p.category === 'Tacos Franceses');
  const { total } = price(taco.id, ['gratina-taco', 'encima-barbacoa']);
  assert.equal(total, Math.round((taco.price + 2.5) * 100) / 100);
});

test('the extras are chosen inside their dish; only the sauce jar is sold loose', () => {
  for (const p of menu.filter((x) => x.category === 'Extras' && x.id !== 'extra-salsa-extra')) {
    assert.ok(p.addOn, p.id);
  }
  const sauce = menu.find((p) => p.id === 'extra-salsa-extra');
  const [onTop, jar] = sauce.pricing.sizes;
  assert.throws(() => price(sauce.id, [], onTop.id), /no suelto/);
  assert.equal(price(sauce.id, ['salsa-barbacoa'], jar.id).total, 0.7);
});

test('suggestions and offer buttons point to things that can be ordered', () => {
  const { suggestions } = JSON.parse(fs.readFileSync(real('ordering.json'), 'utf8'));
  const offers = JSON.parse(fs.readFileSync(real('offers.json'), 'utf8')).items;
  for (const id of [...suggestions, ...offers.map((o) => o.itemId)]) {
    const dish = menu.find((p) => p.id === id);
    assert.ok(dish && dish.active !== false && !dish.addOn, id);
  }
});

test('an extra that is also on the menu costs what the menu says', () => {
  const dearer = menu.map((p) => {
    if (p.id === 'extra-bordes-de-queso') return { ...p, price: 2.5 };
    if (p.id !== 'extra-mitad-y-mitad') return p;
    const sizes = p.pricing.sizes.map((s) => ({ ...s, price: s.price + 1 }));
    return { ...p, pricing: { ...p.pricing, sizes } };
  });
  const cost = (list, group, id) =>
    resolveGroups(modifierGroups, list)[group].options.find((o) => o.id === id).price;
  assert.equal(cost(dearer, 'pizza-borde', 'borde-queso'), 2.5);
  assert.equal(cost(dearer, 'pizza-mitad-gourmet', 'mitad'), 3);
  assert.equal(cost([], 'pizza-borde', 'borde-queso'), 2); // off the menu: its own
  // Every link leads to a dish with a price, and today they agree.
  for (const [gid, group] of Object.entries(modifierGroups)) {
    for (const o of group.options.filter((x) => x.priceFrom)) {
      assert.equal(cost(menu, gid, o.id), o.price, o.id);
      assert.ok(
        menu.some((p) => p.id === o.priceFrom.split(':')[0]),
        o.priceFrom
      );
    }
  }
});
