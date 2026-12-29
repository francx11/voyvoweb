// Only the part of the server that takes orders, for Cloudflare
// (cloudflare/worker.mjs). Pages, menu and photos are published apart as static
// files and there is no admin panel here: the partners' panel has its own door.
const express = require('express');
const errorHandler = require('./middleware/error-handler');

// `fromPanel(req)`: whether the request comes from the partners' panel.
function createOrdersApp({ fromPanel }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // the worker writes the visitor's address itself
  app.use(express.json({ limit: '64kb' }));

  const onlyPanel = (req, res, next) =>
    fromPanel(req) ? next() : res.status(404).json({ error: 'No encontrado' });

  app.use('/api/ordering/config', (_req, res) =>
    res
      .set('Cache-Control', 'no-store')
      .json(require('./services/ordering-public').publicOrdering())
  );
  app.use('/api/places', require('./routes/places'));
  app.use('/api/orders', require('./routes/orders'));
  app.use('/api/tpv', require('./routes/tpv'));
  app.use('/api/online', onlyPanel, require('./routes/online')({ blocked: true }));
  app.use((_req, res) => res.status(404).json({ error: 'No encontrado' }));
  app.use(errorHandler);
  return app;
}

module.exports = { createOrdersApp };
