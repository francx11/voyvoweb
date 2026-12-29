// Express app assembly. Exported as a factory so the tests can build an
// app without opening a port; src/server.js is the real entry point.
const path = require('path');
const express = require('express');
const {
  PROD,
  PUBLIC_DIR,
  FEATURES,
  NOINDEX,
  ORDERS_TPV_TOKEN,
  ORDERS_TEST_MODE,
} = require('./config');
const { initAuth, hasDefaultPassword } = require('./services/passwords');
const { ensureThemeCss } = require('./services/theme-store');
const securityHeaders = require('./middleware/security-headers');
const errorHandler = require('./middleware/error-handler');

// Orders carry names, phones and addresses: better not to start than to start
// with a door that can be guessed.
function assertSafeToTakeOrders() {
  if (!FEATURES.ordering || ORDERS_TEST_MODE) return;
  if (ORDERS_TPV_TOKEN && ORDERS_TPV_TOKEN.length < 32) {
    throw new Error('ORDERS_TPV_TOKEN: usa 32 caracteres o más, al azar');
  }
  if (PROD && hasDefaultPassword()) {
    throw new Error('Cambia la contraseña del panel (ADMIN_PASSWORD) antes de admitir pedidos');
  }
}

function createApp() {
  initAuth();
  assertSafeToTakeOrders();
  // public/css/theme.css is generated and gitignored, so it may simply not
  // exist on a fresh clone. Write it before express.static can be asked for it.
  ensureThemeCss();

  const app = express();
  app.disable('x-powered-by');
  // Behind Railway's proxy req.ip would be the proxy address and the login
  // rate limit would throttle every visitor as one — trust the first hop.
  if (PROD) app.set('trust proxy', 1);

  app.use(securityHeaders());
  // Stripe verifies webhook signatures against the raw body, so this route
  // must be mounted before express.json consumes/reparses the stream.
  if (FEATURES.ordering) app.use('/api/stripe/webhook', require('./routes/stripe-webhook'));
  // The largest order allowed is far below this; the panel needs more.
  app.use('/api/orders', express.json({ limit: '64kb' }));
  app.use(express.json({ limit: '1mb' }));

  // Registered before express.static so this robots.txt wins over the one in
  // public/, which says Allow: / for the GitHub Pages deployment.
  if (NOINDEX) {
    app.use((_req, res, next) => {
      res.set('X-Robots-Tag', 'noindex, nofollow');
      next();
    });
    app.get('/robots.txt', (_req, res) =>
      res.type('text/plain').send('User-agent: *\nDisallow: /\n')
    );
  }

  // Clean URL for the admin panel: registered before static so
  // express.static never serves admin.html directly. Old links/bookmarks
  // to admin.html keep working via redirect instead of breaking outright.
  app.get('/admin', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));
  app.get('/admin.html', (_req, res) => res.redirect(301, '/admin'));

  app.use(require('./routes/pages'));
  app.use(express.static(PUBLIC_DIR)); // only public/ — never data/ or src/

  app.use('/api', require('./routes/auth'));
  app.use('/api/menu', require('./routes/menu'));
  app.use('/api/monthly-special', require('./routes/monthly-special'));
  app.use('/api/gallery', require('./routes/gallery'));
  app.use('/api/offers', require('./routes/offers'));
  app.use('/api/stamp-card', require('./routes/stamp-card'));
  app.use('/api/site', require('./routes/site'));
  app.use('/api/reviews', require('./routes/reviews'));
  app.use('/api/config', require('./routes/settings'));
  app.use('/api/theme', require('./routes/theme'));
  app.use('/api/features', require('./routes/features'));
  // Ordering config stays mounted with the feature off: menu items reference
  // its tiers, so the panel must keep editing them. What disappears is every
  // route that could take money or an order — /api/ordering/config then
  // reports enabled:false and the storefront renders with no cart at all.
  app.use('/api/ordering', require('./routes/ordering-config'));
  if (FEATURES.ordering) {
    app.use('/api/places', require('./routes/places')); // address autocomplete, checkout only
    app.use('/api/orders', require('./routes/orders'));
    app.use(
      '/api/online',
      require('./middleware/require-auth'),
      require('./routes/online')({ blocked: true })
    );
    // Without a token there is no till: the route does not exist.
    if (ORDERS_TPV_TOKEN) app.use('/api/tpv', require('./routes/tpv'));
  }

  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
