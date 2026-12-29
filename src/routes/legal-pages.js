// /privacidad/ and /aviso-legal/, with the text that matches whether this
// server takes orders (lib/ordering-blocks.js).
const fs = require('fs');
const path = require('path');
const { Router } = require('express');
const { PUBLIC_DIR, FEATURES } = require('../config');
const { applyOrderingBlocks } = require('../lib/ordering-blocks');

const router = Router();

router.get(/^\/(privacidad|aviso-legal)\/(?:index\.html)?$/, (req, res, next) => {
  fs.readFile(path.join(PUBLIC_DIR, req.params[0], 'index.html'), 'utf-8', (err, html) => {
    if (err) return next(); // express.static answers the 404
    res.type('html').send(applyOrderingBlocks(html, FEATURES.ordering));
  });
});

module.exports = router;
