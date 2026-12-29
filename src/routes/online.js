// The shop's controls while it is taking orders: pause, sold out, waiting time.
// Mounted three times, each with its own door: the admin panel (app.js), the till
// (routes/tpv.js) and the partners' panel (orders-app.js).
const { Router } = require('express');
const { ORDERING_FILE } = require('../config');
const { readJSON } = require('../lib/json-store');
const online = require('../services/online-state');
const guard = require('../services/order-guard');
const orders = require('../services/orders-store');
const { bad } = require('../services/order-actions');
const { resolveGroups } = require('../services/modifier-groups');
const { publicOrdering } = require('../services/ordering-public');
const tillPresence = require('../services/till-presence');

const shortSize = (label) => String(label).split(' · ')[0];

// Everything that can run out, grouped as the shop looks for it.
function catalog() {
  const menu = readJSON('menu.json', []);
  const ordering = readJSON(ORDERING_FILE, {});
  const groups = new Map();
  const add = (name, entry) => groups.set(name, [...(groups.get(name) || []), entry]);

  const cards = new Set((ordering.offers || []).filter((o) => o.tiers).map((o) => o.id));
  for (const item of menu) {
    // An offer runs out with its pizzas, not by itself; an extra, further down.
    if (item.active === false || item.addOn || cards.has(item.id)) continue;
    const sizes =
      (item.pricing || {}).mode === 'sizes'
        ? (item.pricing.sizes || []).filter((s) => !s.addOn)
        : [];
    add(item.category, {
      key: `item:${item.id}`,
      label: item.name,
      sizes:
        sizes.length > 1
          ? sizes.map((s) => ({ key: `size:${item.id}:${s.id}`, label: shortSize(s.label) }))
          : [],
    });
  }
  for (const [tierId, tier] of Object.entries(ordering.tiers || {})) {
    for (const s of tier.sizes || []) {
      add('Tamaños de pizza', {
        key: `tier:${tierId}:${s.id}`,
        label: `${tier.label}: ${shortSize(s.label)}`,
        sizes: [],
      });
    }
  }
  // Extras. Options that are a dish are switched off with the dish.
  const dishes = new Set(menu.map((p) => p.id));
  const seen = new Set();
  for (const [gid, group] of Object.entries(resolveGroups(ordering.modifierGroups, menu))) {
    // A question only one dish asks is known by the dish: «Margarita (Menú infantil)».
    const askedBy = menu.filter((p) => (p.modifierGroupIds || []).includes(gid));
    const where = askedBy.length === 1 ? askedBy[0].name : group.label;
    for (const o of group.options) {
      if (dishes.has(o.id) || seen.has(o.id)) continue;
      seen.add(o.id);
      add('Extras', { key: `option:${o.id}`, label: `${o.label} (${where})`, sizes: [] });
    }
  }
  return [...groups].map(([name, items]) => ({ name, items }));
}

function state({ blocked }) {
  const ordering = publicOrdering();
  const today = online.shopDay();
  const list = orders
    .listOrders()
    .filter((o) => online.shopDay(Date.parse(o.createdAt)) === today && !o.fake);
  const good = list.filter((o) => !['cancelled', 'expired', 'pending_payment'].includes(o.status));
  return {
    enabled: ordering.enabled,
    open: ordering.open,
    testMode: ordering.testMode,
    todayWindows: ordering.todayWindows,
    till: { missing: ordering.tillMissing, lastSeen: tillPresence.lastSeen() },
    pause: online.pause(),
    wait: online.wait(),
    usualWait: online.usualWait(),
    soldOut: online.soldOut(),
    catalog: catalog(),
    orders: {
      waiting: good.filter((o) => o.status === 'to_confirm').length,
      accepted: good.filter((o) => o.status !== 'to_confirm').length,
      total:
        Math.round(
          good.filter((o) => o.status !== 'to_confirm').reduce((sum, o) => sum + o.total * 100, 0)
        ) / 100,
    },
    ...(blocked ? { blocked: guard.listBlocked() } : {}),
  };
}

// `blocked`: this door may also see and unblock phones.
module.exports = function onlineRouter({ blocked = false } = {}) {
  const router = Router();
  const answer = (change) => (req, res, next) => {
    try {
      if (change) change(req);
      res.set('Cache-Control', 'no-store').json(state({ blocked }));
    } catch (err) {
      next(err);
    }
  };

  router.get('/', answer());
  // { minutes: 30 } · { minutes: 'today' } · { minutes: 0 } takes orders again.
  router.post(
    '/pause',
    answer((req) => {
      const { minutes } = req.body || {};
      const valid = minutes === 'today' || (Number.isInteger(minutes) && minutes >= 0);
      if (!valid || minutes > 600) throw bad(400, 'Tiempo de pausa no válido');
      online.setPause(minutes);
    })
  );
  router.post(
    '/sold-out',
    answer((req) => {
      const { key, soldOut, always } = req.body || {};
      if (!online.KEY.test(String(key)) || typeof soldOut !== 'boolean') {
        throw bad(400, 'Producto no válido');
      }
      const known = catalog().some((g) =>
        g.items.some((i) => i.key === key || i.sizes.some((s) => s.key === key))
      );
      if (soldOut && !known) throw bad(404, 'Ese producto ya no está en la carta');
      online.setSoldOut(key, soldOut, always === true);
    })
  );
  // { min, max } for today; without them, back to the usual time.
  router.post(
    '/wait',
    answer((req) => {
      const { min, max } = req.body || {};
      if (min === undefined && max === undefined) return online.setWait(null);
      const range = { min: Number(min), max: Number(max) };
      if (!online.isRange(range)) throw bad(400, 'Tiempo de espera no válido');
      online.setWait(range);
    })
  );
  if (blocked) {
    router.delete(
      '/blocked/:key',
      answer((req) => {
        if (!guard.unblockPhone(req.params.key)) throw bad(404, 'Teléfono no encontrado');
      })
    );
  }
  return router;
};
