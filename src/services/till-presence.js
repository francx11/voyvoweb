// Which till is listening. Without one an order would sit where nobody sees it,
// so the website stops taking them and points to the phone. And only one at a
// time: two tills reading the same orders would cook each of them twice.
const { ORDERS_TPV_TOKEN, ORDERS_TEST_MODE, TILL_FILE } = require('../config');
const { readJSON, writeJSON } = require('../lib/json-store');

const MAX_SILENCE = 3 * 60 * 1000;
const HANDOVER = 60 * 1000; // a till silent for this long gives up its place
const SAVE_EVERY = 30 * 1000;
// Kept in memory, and noted down now and then so a restart in the middle of the
// night does not turn customers away.
let seen = null;
let savedAt = 0;

function current() {
  if (!seen) seen = readJSON(TILL_FILE, null) || { till: null, at: 0 };
  return seen;
}

module.exports = {
  // False when another till holds the place.
  claim(till) {
    const now = Date.now();
    const { till: holder, at } = current();
    if (holder !== till && now - at < HANDOVER) return false;
    seen = { till, at: now };
    if (holder !== till || now - savedAt > SAVE_EVERY) {
      savedAt = now;
      writeJSON(TILL_FILE, seen);
    }
    return true;
  },
  lastSeen: () => (current().at ? new Date(current().at).toISOString() : null),
  // No token: orders are handled from the admin panel, there is no till to miss.
  isMissing: () =>
    Boolean(ORDERS_TPV_TOKEN) && !ORDERS_TEST_MODE && Date.now() - current().at > MAX_SILENCE,
  _resetForTests: () => {
    seen = { till: null, at: 0 };
  },
};
