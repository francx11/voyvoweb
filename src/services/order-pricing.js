// Server-side order pricing. The client only ever sends references
// (itemId, sizeId, modifierIds, qty); every price is resolved here from
// menu.json + ordering.json. All money math is done in integer cents and
// converted back to euros only at the edges.
const { ORDERING_FILE, ORDER_MAX_QTY, ORDER_MAX_ITEMS } = require('../config');
const { readJSON } = require('../lib/json-store');
const { cleanText } = require('../lib/clean-text');
const { resolveGroups } = require('./modifier-groups');
const online = require('./online-state');
const { resolveOffers, offerDiscounts } = require('./order-offers');

const MENU_FILE = 'menu.json';

const toCents = (eur) => Math.round(Number(eur) * 100);
const toEuros = (cents) => cents / 100;

function reject(message) {
  const err = new Error(message);
  err.status = 422;
  throw err;
}

// Resolve the size choices available to an item: tier sizes for pizzas,
// per-item sizes otherwise, or null when the item has a single fixed price.
function itemSizes(item, ordering) {
  const pricing = item.pricing || {};
  if (pricing.mode === 'tier') {
    const tier = (ordering.tiers || {})[pricing.tierId];
    return tier && Array.isArray(tier.sizes) ? tier.sizes : [];
  }
  if (pricing.mode === 'sizes') {
    return Array.isArray(pricing.sizes) ? pricing.sizes : [];
  }
  return null; // fixed price
}

// A pizza is "halvable" when at least one of its modifier groups offers the
// 'mitad' option — same signal the client uses to show the second-pizza picker.
function isHalvable(item, ordering) {
  return (item.modifierGroupIds || []).some((gid) => {
    const group = (ordering.modifierGroups || {})[gid];
    return group && (group.options || []).some((o) => o.id === 'mitad');
  });
}

// Set by the shop in the middle of the night: the page may not know yet.
const rejectSoldOut = (name) => reject(`Se nos ha acabado: ${name}. Quítalo o cámbialo por otro`);

function priceLine(raw, item, ordering, fulfillmentType, menuById, stock) {
  const qty = Number(raw.qty);
  if (!Number.isInteger(qty) || qty < 1 || qty > ORDER_MAX_QTY) {
    reject(`Cantidad inválida para "${item.name}"`);
  }
  if (item.addOn) reject(`"${item.name}" se elige dentro de su plato, no suelto`);
  if (item.fulfillment === 'pickup_only' && fulfillmentType !== 'pickup') {
    reject(`"${item.name}" solo está disponible para recoger`);
  }

  if (stock.item(item.id)) rejectSoldOut(item.name);

  // Base price: size variant or fixed.
  const sizes = itemSizes(item, ordering);
  let unitCents;
  let sizeId = null;
  let sizeLabel = null;
  if (sizes) {
    const size = sizes.find((s) => s.id === raw.sizeId);
    if (!size) reject(`Tamaño inválido para "${item.name}"`);
    if (size.addOn) reject(`"${size.label}" se elige dentro de su plato, no suelto`);
    if (size.fulfillment && size.fulfillment !== fulfillmentType) {
      reject(`Ese tamaño de "${item.name}" no está disponible para este tipo de pedido`);
    }
    if (stock.size(item, size.id)) rejectSoldOut(`${item.name}, ${size.label.split(' · ')[0]}`);
    unitCents = toCents(size.price);
    sizeId = size.id;
    sizeLabel = size.label;
  } else {
    if (item.price == null) reject(`"${item.name}" no se puede pedir online`);
    unitCents = toCents(item.price);
  }

  // Modifiers: only ids belonging to the item's allowed groups, honoring
  // each group's required/maxSelect. Prices come from ordering.json.
  const allowedGroups = (item.modifierGroupIds || [])
    .map((gid) => ({ gid, group: (ordering.modifierGroups || {})[gid] }))
    .filter((g) => g.group);
  const requestedIds = Array.isArray(raw.modifierIds) ? raw.modifierIds.map(String) : [];
  if (requestedIds.length > 10) reject(`Demasiados extras para "${item.name}"`);
  // An option can open another question: the menu of a taco asks for the drink.
  for (const { group } of [...allowedGroups]) {
    for (const o of group.options) {
      const asked = o.asks && requestedIds.includes(o.id) && ordering.modifierGroups[o.asks];
      if (asked) allowedGroups.push({ gid: o.asks, group: asked });
    }
  }
  const seen = new Set();
  const modifiers = [];
  for (const id of requestedIds) {
    if (seen.has(id)) reject(`Extra repetido en "${item.name}"`);
    seen.add(id);
    const match = allowedGroups
      .map(({ gid, group }) => {
        const opt = group.options.find((o) => o.id === id);
        return opt ? { gid, group, opt } : null;
      })
      .find(Boolean);
    if (!match) reject(`Extra no permitido para "${item.name}"`);
    if (stock.option(id)) rejectSoldOut(match.opt.label);
    modifiers.push({
      id: match.opt.id,
      label: match.opt.label,
      price: match.opt.price,
      gid: match.gid,
    });
  }
  for (const { gid, group } of allowedGroups) {
    const count = modifiers.filter((m) => m.gid === gid).length;
    if (group.required && count === 0) reject(`Falta elegir "${group.label}" en "${item.name}"`);
    if (group.maxSelect && count > group.maxSelect) {
      reject(`Demasiadas opciones de "${group.label}" en "${item.name}"`);
    }
  }

  // "Mitad y mitad": the customer must name the pizza for the other half.
  // The supplement is already priced as a flat modifier above, so the half
  // choice itself never changes the total — it's stored purely so the
  // kitchen/admin panel know what to make.
  let half = null;
  if (modifiers.some((m) => m.id === 'mitad')) {
    const halfItem = menuById.get(String(raw.halfItemId));
    if (!halfItem || halfItem.active === false) {
      reject(`Elige la otra mitad de "${item.name}"`);
    }
    if (halfItem.id === item.id) {
      reject(`La otra mitad de "${item.name}" debe ser una pizza distinta`);
    }
    if (!isHalvable(halfItem, ordering)) {
      reject(`"${halfItem.name}" no se puede pedir mitad y mitad`);
    }
    if (stock.item(halfItem.id)) rejectSoldOut(halfItem.name);
    half = { itemId: halfItem.id, name: halfItem.name };
  }

  const halfOption = modifiers.find((m) => m.id === 'mitad');
  const modsCents = modifiers.reduce((sum, m) => sum + toCents(m.price), 0);
  const lineCents = (unitCents + modsCents) * qty;
  return {
    itemId: item.id,
    name: item.name,
    sizeId,
    sizeLabel,
    unitPrice: toEuros(unitCents),
    qty,
    modifiers: modifiers.map(({ id, label, price }) => ({ id, label, price })),
    ...(half ? { half } : {}),
    notes: cleanText(raw.notes, 200),
    lineTotal: toEuros(lineCents),
    _cents: lineCents,
    _offer: {
      itemId: item.id,
      tierId: (item.pricing || {}).tierId,
      sizeId,
      qty,
      unitCents,
      halfCents: halfOption ? toCents(halfOption.price) : 0,
    },
  };
}

// Delivery fee and minimum order of a town: its own, or the general ones.
function deliveryTerms(delivery, zone) {
  const own = ((delivery || {}).zoneTerms || {})[zone] || {};
  return {
    fee: own.fee ?? (delivery || {}).fee ?? 0,
    minimum: own.minimum ?? (delivery || {}).minimum ?? 0,
  };
}

// Validates and prices a whole order. Returns the snapshot to persist,
// or throws err.status = 422 with a customer-readable message.
function priceOrder(rawItems, fulfillmentType, zone) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) reject('El pedido está vacío');
  if (rawItems.length > ORDER_MAX_ITEMS) reject('Demasiadas líneas en el pedido');

  const menu = readJSON(MENU_FILE, []);
  const ordering = readJSON(ORDERING_FILE, {});
  ordering.modifierGroups = resolveGroups(ordering.modifierGroups, menu);
  const byId = new Map(menu.map((p) => [p.id, p]));
  const stock = online.stock();

  const items = rawItems.map((raw) => {
    if (!raw || typeof raw !== 'object') reject('Un producto del pedido no es válido');
    const item = byId.get(String(raw.itemId));
    if (!item || item.active === false) reject('Un producto del carrito ya no está disponible');
    return priceLine(raw, item, ordering, fulfillmentType, byId, stock);
  });

  const subtotalCents = items.reduce((sum, li) => sum + li._cents, 0);
  const discounts = offerDiscounts(
    items.map((li) => li._offer),
    resolveOffers(ordering.offers, menu),
    fulfillmentType
  );
  const discountCents = discounts.reduce((sum, d) => sum + d.cents, 0);
  const terms = deliveryTerms(ordering.delivery, zone);
  let feeCents = 0;
  if (fulfillmentType === 'delivery') {
    const minimumCents = toCents(terms.minimum);
    if (subtotalCents < minimumCents) {
      reject(
        `El pedido mínimo a domicilio${zone ? ` en ${zone}` : ''} es ${(minimumCents / 100).toFixed(2)} €`
      );
    }
    feeCents = toCents(terms.fee);
  }

  for (const li of items) {
    delete li._cents;
    delete li._offer;
  }
  return {
    items,
    subtotal: toEuros(subtotalCents),
    discounts: discounts.map(({ id, label, cents }) => ({ id, label, amount: toEuros(cents) })),
    deliveryFee: toEuros(feeCents),
    total: toEuros(subtotalCents - discountCents + feeCents),
  };
}

module.exports = { priceOrder };
