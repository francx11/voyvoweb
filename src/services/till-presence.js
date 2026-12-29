// Whether the shop's till is listening. Without it an order would sit where
// nobody sees it, so the website stops taking them and points to the phone.
// In memory on purpose: after a restart the till shows up again in seconds.
const { ORDERS_TPV_TOKEN, ORDERS_TEST_MODE } = require('../config');

const MAX_SILENCE = 3 * 60 * 1000;
let lastSeen = 0;

module.exports = {
  seen: () => {
    lastSeen = Date.now();
  },
  // No token: orders are handled from the admin panel, there is no till to miss.
  isMissing: () =>
    Boolean(ORDERS_TPV_TOKEN) && !ORDERS_TEST_MODE && Date.now() - lastSeen > MAX_SILENCE,
  _resetForTests: () => {
    lastSeen = 0;
  },
};
