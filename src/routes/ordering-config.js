// Ordering configuration: a public read (what the cart needs to render)
// and the authenticated admin editor for ordering.json.
const { Router } = require('express');
const { ORDERING_FILE, ORDER_WAIT, ORDERS_TEST_MODE, FEATURES } = require('../config');
const { readJSON, writeJSON } = require('../lib/json-store');
const requireAuth = require('../middleware/require-auth');
const { isOpenNow, todayWindows } = require('../services/ordering-schedule');
const { resolveGroups } = require('../services/modifier-groups');
const { resolveOffers } = require('../services/order-offers');
const stripeClient = require('../services/stripe-client');
const tillPresence = require('../services/till-presence');

const router = Router();

const HHMM = /^([01]?\d|2[0-4]):[0-5]\d$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG = /^[a-z0-9-]{1,24}$/;

const num = (v, max) => Math.min(Math.max(0, Number(v) || 0), max);

// Pedido mínimo / envío propios de cada pueblo ({ "Santa Fe": { minimum: 8 } }),
// solo para zonas que existen. Un campo ausente cae al general en /a-domicilio/
// (envío) o sale como «Consúltanos» (mínimo). Devuelve null si no queda nada.
function cleanZoneTerms(raw, zones) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const zone of zones) {
    const t = raw[zone];
    if (!t || typeof t !== 'object') continue;
    const terms = {};
    if (t.minimum != null && t.minimum !== '') terms.minimum = num(t.minimum, 999);
    if (t.fee != null && t.fee !== '') terms.fee = num(t.fee, 99);
    if (Object.keys(terms).length) out[zone] = terms;
  }
  return Object.keys(out).length ? out : null;
}

function sanitizeSizes(sizes) {
  if (!Array.isArray(sizes)) return [];
  return sizes
    .slice(0, 8)
    .map((s, i) => ({
      id: String(s.id || i + 1).slice(0, 24),
      label: String(s.label || '').slice(0, 40),
      price: num(s.price, 999),
      ...(s.fulfillment === 'pickup' || s.fulfillment === 'delivery'
        ? { fulfillment: s.fulfillment }
        : {}),
    }))
    .filter((s) => s.label);
}

// Field-by-field sanitization (same philosophy as sanitizeMenuItem): the
// panel is trusted UI but the cookie could ride a hijacked browser.
function sanitizeOrderingConfig(body, current) {
  const cfg = { ...current };
  if (typeof body.enabled === 'boolean') cfg.enabled = body.enabled;
  if (typeof body.forceOpen === 'boolean') cfg.forceOpen = body.forceOpen;

  if (body.tiers && typeof body.tiers === 'object') {
    const tiers = {};
    for (const [key, t] of Object.entries(body.tiers).slice(0, 8)) {
      if (!SLUG.test(key) || !t) continue;
      const sizes = sanitizeSizes(t.sizes);
      if (sizes.length) tiers[key] = { label: String(t.label || key).slice(0, 40), sizes };
    }
    cfg.tiers = tiers;
  }

  if (body.modifierGroups && typeof body.modifierGroups === 'object') {
    const groups = {};
    for (const [key, g] of Object.entries(body.modifierGroups).slice(0, 16)) {
      if (!SLUG.test(key) || !g) continue;
      const options = (Array.isArray(g.options) ? g.options : [])
        .slice(0, 12)
        .map((o, i) => ({
          id: String(o.id || i + 1).slice(0, 60), // may be the id of a dish
          label: String(o.label || '').slice(0, 40),
          price: num(o.price, 99),
          ...(SLUG.test(o.asks || '') ? { asks: o.asks } : {}),
        }))
        .filter((o) => o.label);
      if (!options.length) continue;
      groups[key] = {
        label: String(g.label || key).slice(0, 60),
        required: g.required === true,
        ...(g.itemPrice === true ? { itemPrice: true } : {}),
        maxSelect: Math.min(Math.max(1, Number(g.maxSelect) || 1), 8),
        options,
      };
    }
    cfg.modifierGroups = groups;
  }

  if (body.delivery && typeof body.delivery === 'object') {
    cfg.delivery = {
      fee: num(body.delivery.fee, 99),
      minimum: num(body.delivery.minimum, 999),
      // Free text after the minimum, for zones where it differs ("consúltanos").
      minimumNote: String(body.delivery.minimumNote || '').slice(0, 160),
      zones: (Array.isArray(body.delivery.zones) ? body.delivery.zones : [])
        .map((z) => String(z).trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 20),
    };
    const zoneTerms = cleanZoneTerms(body.delivery.zoneTerms, cfg.delivery.zones);
    if (zoneTerms) cfg.delivery.zoneTerms = zoneTerms;
  }

  if (body.schedule && typeof body.schedule === 'object') {
    const schedule = {};
    for (const day of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) {
      const windows = Array.isArray(body.schedule[day]) ? body.schedule[day] : [];
      schedule[day] = windows
        .slice(0, 4)
        .filter((w) => Array.isArray(w) && HHMM.test(w[0]) && HHMM.test(w[1]))
        .map((w) => [w[0], w[1]]);
    }
    cfg.schedule = schedule;
  }

  for (const field of ['holidayDates', 'closedDates']) {
    if (Array.isArray(body[field])) {
      cfg[field] = body[field]
        .map(String)
        .filter((d) => ISO_DATE.test(d))
        .slice(0, 60);
    }
  }
  return cfg;
}

// Public subset: everything the cart UI needs, nothing it doesn't.
// FEATURES.ordering is the deployment-level kill switch: with it off the
// answer is enabled:false whatever ordering.json says, because the routes
// that would take the order are not even mounted.
router.get('/config', (_req, res) => {
  const cfg = readJSON(ORDERING_FILE, {});
  const enabled = FEATURES.ordering && cfg.enabled !== false;
  const menu = readJSON('menu.json', []);
  res.json({
    enabled,
    open: enabled && isOpenNow(cfg),
    todayWindows: todayWindows(cfg),
    // Opening hours are public anyway; the header needs the whole week to say
    // when the shop opens next.
    schedule: cfg.schedule || {},
    closedDates: cfg.closedDates || [],
    holidayDates: cfg.holidayDates || [],
    tiers: cfg.tiers || {},
    modifierGroups: resolveGroups(cfg.modifierGroups, menu),
    offers: resolveOffers(cfg.offers, menu),
    delivery: {
      fee: (cfg.delivery && cfg.delivery.fee) || 0,
      minimum: (cfg.delivery && cfg.delivery.minimum) || 0,
      minimumNote: (cfg.delivery && cfg.delivery.minimumNote) || '',
      zones: (cfg.delivery && cfg.delivery.zones) || [],
      zoneTerms: (cfg.delivery && cfg.delivery.zoneTerms) || {},
    },
    stripeEnabled: enabled && FEATURES.onlinePayment && stripeClient.isConfigured(),
    wait: ORDER_WAIT,
    tillMissing: enabled && tillPresence.isMissing(),
    testMode: enabled && ORDERS_TEST_MODE,
  });
});

router.get('/settings', requireAuth, (_req, res) => {
  const cfg = readJSON(ORDERING_FILE, {});
  res.json({
    ...cfg,
    // featureEnabled false ⇒ the panel shows the toggle as overridden by the
    // server, so nobody wonders why "activado" is not taking orders.
    featureEnabled: FEATURES.ordering,
    stripe: { configured: stripeClient.isConfigured(), mode: stripeClient.mode() },
  });
});

router.put('/settings', requireAuth, (req, res) => {
  const current = readJSON(ORDERING_FILE, {});
  const cfg = sanitizeOrderingConfig(req.body || {}, current);
  writeJSON(ORDERING_FILE, cfg);
  res.json({ ok: true });
});

module.exports = router;
