// Orders for the shop's till (repo francx11/tpv). The till polls: the shop has
// no public address, so the website cannot call it. Authenticated with a
// bearer token (ORDERS_TPV_TOKEN), never with the admin cookie.
const crypto = require('crypto');
const { Router } = require('express');
const { ORDERS_TPV_TOKEN } = require('../config');
const orders = require('../services/orders-store');
const actions = require('../services/order-actions');
const online = require('../services/online-state');
const tillPresence = require('../services/till-presence');
const onlineRouter = require('./online');

const router = Router();
const { bad } = actions;

const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();

// The bearer says it is a till of the shop; X-Till, which one.
router.use((req, res, next) => {
  const sent = String(req.headers.authorization || '').replace(/^Bearer /, '');
  if (!ORDERS_TPV_TOKEN || !crypto.timingSafeEqual(digest(sent), digest(ORDERS_TPV_TOKEN))) {
    return res.status(401).json({ error: 'Token no válido' });
  }
  res.set('Cache-Control', 'no-store');
  if (!tillPresence.claim(String(req.headers['x-till'] || '').slice(0, 64))) {
    return res
      .status(423)
      .json({ error: 'Los pedidos de la web los está recibiendo otro equipo. Usa solo uno.' });
  }
  next();
});

const forTill = (o) => ({
  id: o.id,
  code: o.code,
  createdAt: o.createdAt,
  status: o.status,
  readyAt: o.readyAt || null,
  callFirst: o.reviewReasons || [],
  customer: { name: o.customer.name, phone: o.customer.phone },
  fulfillment: {
    type: o.fulfillment.type,
    zone: o.fulfillment.zone || '',
    address: o.fulfillment.address || '',
    notes: o.fulfillment.notes || '',
  },
  payAtDoor: o.payment.payAtDoor || null,
  paid: o.payment.status === 'paid',
  cashWith: o.payment.cashWith || null,
  items: o.items,
  discounts: o.discounts || [],
  deliveryFee: o.deliveryFee,
  total: o.total,
});

// Waiting for an answer, plus accepted ones the till has not saved yet: if it
// is closed halfway through accepting, the order comes back instead of getting
// lost.
router.get('/orders', (_req, res) => {
  const list = orders
    .listOrders()
    .filter((o) => o.status === 'to_confirm' || (o.status === 'confirmed' && !o.tillAt))
    .reverse(); // oldest first
  res.json({ orders: list.map(forTill), wait: online.wait(), pause: online.pause() });
});

// Pause and sold out, without leaving the till.
router.use('/online', onlineRouter());

const action = (run) => async (req, res, next) => {
  try {
    const order = await run(req.params.id, req.body || {});
    if (!order) throw bad(404, 'Pedido no encontrado');
    res.json({ order: forTill(order) });
  } catch (err) {
    next(err);
  }
};

router.post(
  '/orders/:id/accept',
  action((id, body) => actions.accept(id, body.minutes))
);
router.post(
  '/orders/:id/delay',
  action((id, body) => actions.delay(id, body.minutes, body.from))
);
router.post(
  '/orders/:id/reject',
  action((id, body) => actions.cancel(id, body.reason))
);
router.post(
  '/orders/:id/fake',
  action((id) => actions.reportFake(id))
);
// Saved in the till: stop listing it.
router.post(
  '/orders/:id/saved',
  action((id) =>
    orders.updateOrder(id, (o) => {
      o.tillAt = o.tillAt || new Date().toISOString();
    })
  )
);
router.post(
  '/orders/:id/status',
  action((id, body) => {
    if (!['out_for_delivery', 'delivered'].includes(body.status)) {
      throw bad(400, 'Estado no válido');
    }
    return orders.applyTransition(id, body.status);
  })
);

module.exports = router;
