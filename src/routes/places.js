// Address autocomplete for checkout, backed by Google Places. Same shape
// as routes/reviews.js: no key configured just means "no suggestions",
// never an error — the address field always still works as plain text.
const { Router } = require('express');
const { ORDER_WINDOW, PLACES_MAX } = require('../config');
const { autocompleteAddress } = require('../services/google-places');
const { createIpLimiter } = require('../services/ip-limiter');

const router = Router();
const limiter = createIpLimiter({ max: PLACES_MAX, windowMs: ORDER_WINDOW });

router.get('/autocomplete', async (req, res) => {
  const apiKey = process.env.GOOGLE_API_KEY || '';
  const input = String(req.query.input || '')
    .trim()
    .slice(0, 200);
  if (!apiKey || input.length < 3) {
    return res.json({ configured: Boolean(apiKey), predictions: [] });
  }
  // Google charges for each lookup. Over the cap there are just no suggestions.
  if (limiter.isLimited(req.ip)) return res.json({ configured: true, predictions: [] });
  limiter.register(req.ip);
  try {
    const predictions = await autocompleteAddress(apiKey, input);
    res.json({ configured: true, predictions });
  } catch (e) {
    // Google's message can name our key or account: it stays in the log.
    console.error('Address lookup failed:', e.message, e.details || '');
    res.status(502).json({ error: 'No se han podido buscar direcciones' });
  }
});

module.exports = router;
