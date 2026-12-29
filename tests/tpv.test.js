// The shop's till: reads the orders and accepts, delays or rejects them.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'voyvoweb-tpv-'));
process.env.DATA_DIR = path.join(tmp, 'data');
process.env.PUBLIC_DIR = path.join(tmp, 'public');
process.env.ADMIN_PASSWORD = 'test-password-123';
process.env.ORDERING_ENABLED = 'true';
process.env.ORDER_POW_BITS = '4';
process.env.ORDER_MAX_WAITING = '15';
process.env.ORDER_CONFIRM_NEW = 'true';
process.env.ORDER_MAX_ACTIVE_PER_PHONE = '1000';
process.env.ORDERS_TPV_TOKEN = 'token-de-prueba-con-mas-de-32-caracteres';
process.env.ORDERS_TEST_MODE = 'false';
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });

const { createApp } = require('../src/app');
const orderLimiter = require('../src/services/order-limiter');
const { orderRequest } = require('./helpers/order-request');
const tillPresence = require('../src/services/till-presence');

const file = (name) => path.join(process.env.DATA_DIR, name);
let server;
let base;

const call = async (method, route, body, token) => {
  let extra = {};
  if (method === 'POST' && route === '/api/orders') {
    const made = await orderRequest(base, body);
    body = made.body;
    extra = made.headers;
  }
  const res = await fetch(base + route, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...extra,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const till = (method, route, body) =>
  call(method, `/api/tpv${route}`, body, 'token-de-prueba-con-mas-de-32-caracteres');
const place = () =>
  call('POST', '/api/orders', {
    customer: { name: 'Ana', phone: '612 34 56 70' },
    fulfillment: { type: 'delivery', zone: 'Santa Fe', address: 'Calle Real, 5' },
    items: [{ itemId: 'pizza', qty: 1 }],
    payAtDoor: 'cash',
    cashWith: 20,
  });
const seen = async ({ orderId, token }) =>
  (await call('GET', `/api/orders/${orderId}/status?t=${token}`)).json;
const minutesLeft = (iso) => Math.round((Date.parse(iso) - Date.now()) / 60000);

before(async () => {
  fs.writeFileSync(
    file('ordering.json'),
    JSON.stringify({
      enabled: true,
      forceOpen: true,
      delivery: { fee: 2, minimum: 8, zones: ['Santa Fe'] },
    })
  );
  fs.writeFileSync(
    file('menu.json'),
    JSON.stringify([{ id: 'pizza', name: 'Pizza', price: 10, active: true }])
  );
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(async () => {
  orderLimiter._resetForTests();
  fs.rmSync(file('orders.json'), { force: true });
  await till('GET', '/orders');
});

after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('the till needs its token', async () => {
  assert.equal((await call('GET', '/api/tpv/orders')).status, 401);
  assert.equal((await call('GET', '/api/tpv/orders', undefined, 'otro')).status, 401);
  assert.equal((await till('GET', '/orders')).status, 200);
});

test('accept with a time, then ask for more: the customer sees both', async () => {
  const { json } = await place();
  const [o] = (await till('GET', '/orders')).json.orders;
  assert.deepEqual(o.callFirst, ['Primer pedido con este teléfono']);
  assert.equal(o.cashWith, 20);
  assert.equal(o.total, 12);

  assert.equal((await till('POST', `/orders/${o.id}/accept`, { minutes: 999 })).status, 400);
  assert.equal((await till('POST', `/orders/${o.id}/accept`, { minutes: 60 })).status, 200);
  let mine = await seen(json);
  assert.equal(mine.status, 'confirmed');
  assert.equal(mine.cancellable, false);
  assert.equal(minutesLeft(mine.readyAt), 60);

  const more = { minutes: 15, from: mine.readyAt };
  await till('POST', `/orders/${o.id}/delay`, more);
  await till('POST', `/orders/${o.id}/delay`, more); // repeated: not added twice
  mine = await seen(json);
  assert.equal(minutesLeft(mine.readyAt), 75);
  assert.equal(mine.delayed, true);
  const again = await till('POST', `/orders/${o.id}/accept`, {});
  assert.equal(again.status, 200); // repeated: same order, same time
  assert.equal(again.json.order.readyAt, mine.readyAt);
});

test('an accepted order keeps coming until the till says it saved it', async () => {
  await place();
  const [o] = (await till('GET', '/orders')).json.orders;
  await till('POST', `/orders/${o.id}/accept`, { minutes: 45 });
  assert.equal((await till('GET', '/orders')).json.orders[0].status, 'confirmed');
  await till('POST', `/orders/${o.id}/saved`);
  assert.equal((await till('GET', '/orders')).json.orders.length, 0);
});

test('reject: the customer sees the reason', async () => {
  const { json } = await place();
  await till('POST', `/orders/${json.orderId}/reject`, { reason: 'Hoy no damos abasto' });
  const mine = await seen(json);
  assert.equal(mine.status, 'cancelled');
  assert.equal(mine.cancelReason, 'Hoy no damos abasto');
  assert.equal((await till('GET', '/orders')).json.orders.length, 0);
});

test('with the till closed the website sends people to the phone', async () => {
  tillPresence._resetForTests();
  assert.equal((await place()).status, 503);
  assert.equal((await call('GET', '/api/ordering/config')).json.tillMissing, true);
  await till('GET', '/orders');
  assert.equal((await place()).status, 201);
});
