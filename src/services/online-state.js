// What changes during the night and must be seen at once: a pause, what has run
// out and today's waiting time. The shop sets it from its panel or from the till
// (routes/online.js). Prices, hours and zones are not here: they are published
// with the website (data/ordering.json).
const { ORDERING_FILE, ONLINE_FILE, ORDER_WAIT } = require('../config');
const { readJSON, writeJSON } = require('../lib/json-store');
const { madridParts } = require('./ordering-schedule');

// What is set «for today» lasts until 6:00, not until midnight in full service.
const DAY_STARTS = 6 * 60 * 60 * 1000;
const shopDay = (now = Date.now()) => madridParts(new Date(now - DAY_STARTS)).isoDate;

// item:<dish> · size:<dish>:<size> · tier:<price list>:<size> · option:<extra>
const KEY =
  /^(item:[\w-]{1,80}|option:[\w-]{1,80}|size:[\w-]{1,80}:[\w-]{1,40}|tier:[\w-]{1,40}:[\w-]{1,40})$/;

const load = () => readJSON(ONLINE_FILE, null) || {};
const save = (change) => writeJSON(ONLINE_FILE, { ...load(), ...change });

// null, or { until }: a time, or null for the rest of the day.
function pause(now = Date.now()) {
  const p = load().pause;
  if (!p) return null;
  if (p.until) return Date.parse(p.until) > now ? { until: p.until } : null;
  return p.day === shopDay(now) ? { until: null } : null;
}
function setPause(minutes, now = Date.now()) {
  if (minutes === 'today') return save({ pause: { day: shopDay(now) } });
  save({ pause: minutes ? { until: new Date(now + minutes * 60000).toISOString() } : null });
}

// { key: { always } } of what is out right now.
function soldOut(now = Date.now()) {
  const day = shopDay(now);
  return Object.fromEntries(
    Object.entries(load().soldOut || {})
      .filter(([, s]) => !s.day || s.day === day)
      .map(([key, s]) => [key, { always: !s.day }])
  );
}
function setSoldOut(key, out, always, now = Date.now()) {
  const current = Object.fromEntries(
    Object.entries(soldOut(now)).map(([k, s]) => [k, s.always ? {} : { day: shopDay(now) }])
  );
  if (out) current[key] = always ? {} : { day: shopDay(now) };
  else delete current[key];
  save({ soldOut: current });
}

// The three questions the page and the price check ask.
function stock(now = Date.now()) {
  const out = soldOut(now);
  return {
    item: (id) => Boolean(out[`item:${id}`]),
    size: (item, sizeId) =>
      Boolean(
        out[`size:${item.id}:${sizeId}`] || out[`tier:${(item.pricing || {}).tierId}:${sizeId}`]
      ),
    // An option can be a dish: the drink of a menu, the pizza of a combo.
    option: (id) => Boolean(out[`option:${id}`] || out[`item:${id}`]),
  };
}

const isRange = (w) => Boolean(w) && w.min >= 5 && w.max >= w.min && w.max <= 180;
function usualWait() {
  const { wait } = readJSON(ORDERING_FILE, {});
  return isRange(wait) ? { min: wait.min, max: wait.max } : ORDER_WAIT;
}
// Usual minutes from order to door, unless the shop has set others for today.
function wait(now = Date.now()) {
  const w = load().wait;
  return isRange(w) && w.day === shopDay(now) ? { min: w.min, max: w.max } : usualWait();
}
const setWait = (range, now = Date.now()) =>
  save({ wait: range ? { min: range.min, max: range.max, day: shopDay(now) } : null });

module.exports = {
  KEY,
  isRange,
  pause,
  setPause,
  setSoldOut,
  setWait,
  shopDay,
  soldOut,
  stock,
  usualWait,
  wait,
};
