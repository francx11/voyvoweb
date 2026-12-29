// What a visitor may know about ordering: everything the pages need, nothing
// they don't. FEATURES.ordering is the deployment-level kill switch: with it off
// the answer is enabled:false whatever ordering.json says, because the routes
// that would take the order are not even mounted.
const { ORDERING_FILE, ORDERS_TEST_MODE, FEATURES } = require('../config');
const { readJSON } = require('../lib/json-store');
const { isOpenNow, todayWindows } = require('./ordering-schedule');
const { resolveGroups } = require('./modifier-groups');
const { resolveOffers } = require('./order-offers');
const online = require('./online-state');
const stripeClient = require('./stripe-client');
const tillPresence = require('./till-presence');

function publicOrdering() {
  const cfg = readJSON(ORDERING_FILE, {});
  const enabled = FEATURES.ordering && cfg.enabled !== false;
  const menu = readJSON('menu.json', []);
  const delivery = cfg.delivery || {};
  return {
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
    // Dishes offered next to the order before paying.
    suggestions: cfg.suggestions || [],
    delivery: {
      fee: delivery.fee || 0,
      minimum: delivery.minimum || 0,
      minimumNote: delivery.minimumNote || '',
      zones: delivery.zones || [],
      zoneTerms: delivery.zoneTerms || {},
    },
    stripeEnabled: enabled && FEATURES.onlinePayment && stripeClient.isConfigured(),
    wait: online.wait(),
    // { until }: a time, or null for the rest of the day.
    pause: enabled ? online.pause() : null,
    soldOut: Object.keys(online.soldOut()), // keys as in online-state.js
    tillMissing: enabled && tillPresence.isMissing(),
    testMode: enabled && ORDERS_TEST_MODE,
  };
}

module.exports = { publicOrdering };
