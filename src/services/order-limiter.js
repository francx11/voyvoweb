// Per-visitor cap on order creation: each order writes to disk and rings the till.
const { ORDER_MAX_FAILS, ORDER_WINDOW } = require('../config');
const { createIpLimiter } = require('./ip-limiter');

module.exports = createIpLimiter({ max: ORDER_MAX_FAILS, windowMs: ORDER_WINDOW });
