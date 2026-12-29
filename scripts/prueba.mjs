// Rehearsal server: the website with ordering on and the till next to it, to
// try the whole thing before it goes live. Nothing here is real:
//   - works on a copy of data/ in .prueba/ (gitignored), never on data/ itself
//   - no card payment, no emails, no search engines
//   - behind an access key: the link carries it once, then a cookie remembers it
//
//   pnpm prueba             starts it and prints the links
//   pnpm prueba --limpiar   same, forgetting earlier orders and links
//   pnpm prueba --sin-caja  the shop answers by itself, to try only the website
//
// The till is the web build of francx11/tpv (`pnpm build:prueba` there). Its
// folder comes from TPV_DIST; without it only the website is served.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = path.resolve(ROOT, process.env.PRUEBA_DIR || '.prueba');
const DATA = path.join(HOME, 'data');
const PORT = Number(process.env.PORT) || 3100;
const COPIED = ['config', 'gallery', 'menu', 'monthly-special', 'offers', 'ordering'];
COPIED.push('stamp-card', 'theme');

if (process.argv.includes('--limpiar')) fs.rmSync(HOME, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });
// Menu and prices are refreshed on every start; orders survive it.
for (const name of COPIED) {
  fs.copyFileSync(path.join(ROOT, 'data', `${name}.json`), path.join(DATA, `${name}.json`));
}
// Open at any time, to be able to rehearse in the morning.
const orderingFile = path.join(DATA, 'ordering.json');
const ordering = JSON.parse(fs.readFileSync(orderingFile, 'utf8'));
fs.writeFileSync(orderingFile, JSON.stringify({ ...ordering, forceOpen: true }, null, 2));
fs.cpSync(path.join(ROOT, 'data', 'themes'), path.join(DATA, 'themes'), { recursive: true });

const keyFile = path.join(HOME, 'clave.txt');
if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(9).toString('base64url'));
const KEY = process.env.PRUEBA_CLAVE || fs.readFileSync(keyFile, 'utf8').trim();

// Set before loading the app, and set to empty rather than left out: that is
// what keeps the values of a local .env from getting in.
Object.assign(process.env, {
  DATA_DIR: DATA,
  ADMIN_PASSWORD: crypto.randomBytes(18).toString('base64url'),
  ORDERING_ENABLED: 'true',
  ORDERING_ONLINE_PAYMENT: 'false',
  ORDERS_TEST_MODE: 'true',
  ORDERS_TPV_TOKEN: 'prueba', // public on purpose: the access key is what protects this server
  ORDER_MAX_ACTIVE_PER_PHONE: '20',
  NOINDEX: 'true',
  STRIPE_SECRET_KEY: '',
  STRIPE_WEBHOOK_SECRET: '',
  SMTP_HOST: '',
  GOOGLE_API_KEY: '',
});

const require = createRequire(import.meta.url);
const express = require('express');
const { createApp } = require('../src/app');

const app = express();
const same = (a, b) => {
  const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
};
const COOKIE = 'vv_prueba';
app.use((req, res, next) => {
  if (req.query.clave && same(req.query.clave, KEY)) {
    res.cookie(COOKIE, KEY, { httpOnly: true, sameSite: 'lax', maxAge: 30 * 24 * 3600 * 1000 });
    return res.redirect(302, req.path); // the key does not stay in the address bar
  }
  const sent = (req.headers.cookie || '').match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`));
  if (sent && same(sent[1], KEY)) return next();
  res
    .status(401)
    .set('X-Robots-Tag', 'noindex')
    .type('html')
    .send(
      '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Prueba</title><p style="font:18px/1.5 sans-serif;margin:3rem 1.5rem">Esta web es una prueba privada. Abre el enlace completo que te hayan pasado.</p>'
    );
});

// Plays the till: each step comes some seconds after the previous one. Words in
// the order notes choose the other endings.
const ALONE = process.argv.includes('--sin-caja');
function playTill() {
  const orders = require('../src/services/orders-store');
  const actions = require('../src/services/order-actions');
  const step = async (o) => {
    const age = (Date.now() - Date.parse(o.events.at(-1).at)) / 1000;
    const notes = String(o.fulfillment.notes || '').toLowerCase();
    if (o.status === 'to_confirm' && age > 15) {
      if (notes.includes('rechazar')) return actions.cancel(o.id, 'Hoy no llegamos a tiempo');
      return actions.accept(o.id, 45);
    }
    if (o.status === 'confirmed') {
      if (notes.includes('retraso') && !o.delayed && age > 20) return actions.delay(o.id, 15);
      const next = o.fulfillment.type === 'pickup' ? 'ready' : 'out_for_delivery';
      if (age > 40) return orders.applyTransition(o.id, next);
    }
    if (['ready', 'out_for_delivery'].includes(o.status) && age > 40) {
      return orders.applyTransition(o.id, 'delivered');
    }
  };
  setInterval(() => {
    for (const o of orders.listOrders()) {
      step(o).catch((e) => console.error(`${o.code}: ${e.message}`));
    }
  }, 2000);
}
if (ALONE) playTill();

const TILL = !ALONE && process.env.TPV_DIST && path.resolve(process.env.TPV_DIST);
if (TILL) app.use('/tpv', express.static(TILL));
app.use(createApp());

app.listen(PORT, () => {
  console.log(`Web de prueba  http://localhost:${PORT}/?clave=${KEY}`);
  if (TILL) console.log(`Caja de prueba http://localhost:${PORT}/tpv/?clave=${KEY}`);
  else if (ALONE) console.log('Caja simulada: acepta sola a los 15 segundos.');
  else console.log('Sin caja: indica en TPV_DIST la carpeta del TPV compilado.');
});
