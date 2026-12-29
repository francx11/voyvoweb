// Which till is listening. Without one an order would sit where nobody sees it,
// so the website stops taking them and points to the phone. And only one at a
// time: two tills reading the same orders would cook each of them twice.
// In memory on purpose: after a restart the till shows up again in seconds.
const { ORDERS_TPV_TOKEN, ORDERS_TEST_MODE } = require('../config');

const MAX_SILENCE = 3 * 60 * 1000;
const HANDOVER = 60 * 1000; // a till silent for this long gives up its place
let lastSeen = 0;
let current = null;

module.exports = {
  // False when another till holds the place.
  claim(till) {
    if (current !== till && Date.now() - lastSeen < HANDOVER) return false;
    current = till;
    lastSeen = Date.now();
    return true;
  },
  // No token: orders are handled from the admin panel, there is no till to miss.
  isMissing: () =>
    Boolean(ORDERS_TPV_TOKEN) && !ORDERS_TEST_MODE && Date.now() - lastSeen > MAX_SILENCE,
  _resetForTests: () => {
    lastSeen = 0;
    current = null;
  },
};
