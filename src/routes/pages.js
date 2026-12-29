// Pages whose HTML depends on whether this server takes orders.
const fs = require('fs');
const path = require('path');
const { Router } = require('express');
const { PUBLIC_DIR, SITE_DOMAIN, BUSINESS } = require('../config');
const { readJSON } = require('../lib/json-store');
const { applyOrderingBlocks } = require('../lib/ordering-blocks');
const { publicOrdering } = require('../services/ordering-public');

const router = Router();

const send = (res, html) =>
  res.type('html').send(applyOrderingBlocks(html, publicOrdering().enabled));

// Written by hand in public/, with both versions inside (lib/ordering-blocks.js).
router.get(/^\/(?:(privacidad|aviso-legal)\/)?(?:index\.html)?$/, (req, res, next) => {
  fs.readFile(
    path.join(PUBLIC_DIR, req.params[0] || '', 'index.html'),
    'utf-8',
    async (err, html) => {
      if (err) return next(); // express.static answers the 404
      if (req.params[0]) return send(res, html);
      try {
        const { applyCategories } = await import('../../scripts/lib/pages.mjs');
        const menu = readJSON('menu.json', []);
        const site = readJSON('config.json', {}).site || {};
        send(res, applyCategories(html, { menu, ordering: publicOrdering(), site }));
      } catch (e) {
        next(e);
      }
    }
  );
});
router.get('/pedido.html', (_req, res, next) => {
  fs.readFile(path.join(PUBLIC_DIR, 'pedido.html'), 'utf-8', (err, html) => {
    if (err) return next();
    send(res, html);
  });
});

// Links shared before the menu and the order were one page.
router.get(/^\/pedir\/?$/, (req, res) => {
  const at = req.originalUrl.indexOf('?');
  res.redirect(302, '/carta/' + (at === -1 ? '' : req.originalUrl.slice(at)));
});

// Written from the data. The static build freezes these same pages.
const RENDER = {
  carta: 'renderCarta',
  contacto: 'renderContacto',
  'a-domicilio': 'renderADomicilio',
};
router.get(/^\/(carta|contacto|a-domicilio)(\/?)$/, async (req, res, next) => {
  const [name, slash] = Object.values(req.params);
  if (!slash) return res.redirect(301, `/${name}/`);
  try {
    const pages = await import('../../scripts/lib/pages.mjs');
    const html = pages[RENDER[name]]({
      domain: SITE_DOMAIN,
      menu: readJSON('menu.json', []),
      ordering: publicOrdering(),
      site: readJSON('config.json', {}).site || {},
      offers: readJSON('offers.json', {}),
      business: BUSINESS,
    });
    send(res, html);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
