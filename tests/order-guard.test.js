// Fake-order control and payment at the door. Same harness as orders.test.js.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'voyvoweb-guard-'));
process.env.DATA_DIR = path.join(tmp, 'data');
process.env.PUBLIC_DIR = path.join(tmp, 'public');
process.env.ADMIN_PASSWORD = 'test-password-123';
process.env.ORDERING_ENABLED = 'true';
process.env.ORDER_POW_BITS = '4';
process.env.ORDER_MAX_WAITING = '15';
process.env.ORDERING_ONLINE_PAYMENT = 'false';
process.env.ORDER_CONFIRM_NEW = 'true';
process.env.ORDER_MAX_ACTIVE_PER_PHONE = '2';
process.env.STRIPE_SECRET_KEY = 'sk_test_unused'; // keys alone must not enable card payment
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });

const { createApp } = require('../src/app');
const orderLimiter = require('../src/services/order-limiter');
const { orderRequest } = require('./helpers/order-request');
const { isPlausiblePhone } = require('../src/services/order-guard');

const file = (name) => path.join(process.env.DATA_DIR, name);
let server;
let base;
let cookie = '';

const api = async (method, route, body, auth = true, opts = {}) => {
  let extra = {};
  if (method === 'POST' && route === '/api/orders') {
    const made = await orderRequest(base, body, opts);
    body = made.body;
    extra = made.headers;
  }
  const res = await fetch(base + route, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...extra,
      ...(auth && cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => null) };
};

const place = (over = {}) =>
  api(
    'POST',
    '/api/orders',
    {
      customer: { name: 'Ana', phone: over.phone || '612 34 56 70' },
      fulfillment: {
        type: over.type || 'delivery',
        zone: 'Santa Fe',
        address: over.address || 'Calle Real, 5',
      },
      items: [{ itemId: 'pizza', qty: over.qty || 1 }],
      ...over.body,
    },
    false
  );
const stored = (id) =>
  JSON.parse(fs.readFileSync(file('orders.json'), 'utf8')).orders.find((o) => o.id === id);
const setStatus = (id, status) => api('PUT', `/api/orders/${id}/status`, { status });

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
  fs.writeFileSync(file('config.json'), JSON.stringify({ site: { phone: '958 44 28 47' } }));
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await api('POST', '/api/login', { password: 'test-password-123' });
});

beforeEach(() => {
  orderLimiter._resetForTests();
  fs.rmSync(file('orders.json'), { force: true });
  fs.rmSync(file('blocked-phones.json'), { force: true });
});

after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('phone check: Spanish numbers pass, obvious inventions do not', () => {
  for (const ok of [
    '612345670',
    '+34 612 34 56 70',
    '0034612345670',
    '958442847',
    '+33612345678',
  ]) {
    assert.equal(isPlausiblePhone(ok), true, ok);
  }
  for (const no of ['', '12345', '123456789', '666666666', '600000000', '6123456701']) {
    assert.equal(isPlausiblePhone(no), false, no);
  }
});

test('a first order waits for the call and its reasons stay private', async () => {
  const { status, json } = await place();
  assert.equal(status, 201);
  const pub = await api(
    'GET',
    `/api/orders/${json.orderId}/status?t=${json.token}`,
    undefined,
    false
  );
  assert.equal(pub.json.status, 'to_confirm');
  assert.equal(pub.json.cancellable, true);
  assert.equal(pub.json.willCall, true);
  assert.equal('reviewReasons' in pub.json, false);
  assert.deepEqual(stored(json.orderId).reviewReasons, ['Primer pedido con este teléfono']);

  assert.equal((await setStatus(json.orderId, 'preparing')).status, 409); // not before the call
  assert.equal((await setStatus(json.orderId, 'confirmed')).json.status, 'confirmed');
});

test('known phone and address need no call; a new address does', async () => {
  const first = await place();
  await setStatus(first.json.orderId, 'confirmed');
  await setStatus(first.json.orderId, 'delivered');

  const same = await place({ phone: '+34612345670', address: 'calle real 5' });
  assert.equal(stored(same.json.orderId).status, 'to_confirm'); // still accepted by hand
  assert.equal(stored(same.json.orderId).reviewReasons, undefined);
  await setStatus(same.json.orderId, 'confirmed');
  await setStatus(same.json.orderId, 'delivered');

  const moved = await place({ address: 'Calle Nueva, 9' });
  assert.deepEqual(stored(moved.json.orderId).reviewReasons, [
    'Dirección nueva para este teléfono',
  ]);
  await setStatus(moved.json.orderId, 'cancelled');

  const big = await place({ qty: 6 });
  assert.deepEqual(stored(big.json.orderId).reviewReasons, ['Importe alto']);
});

test('the hidden field flags programs instead of dropping the order', async () => {
  const { json } = await place({ body: { website: 'http://spam' } });
  assert.ok(stored(json.orderId).reviewReasons.includes('Parece enviado por un programa'));
});

test('one phone cannot pile up open orders', async () => {
  assert.equal((await place()).status, 201);
  assert.equal((await place()).status, 201);
  const third = await place();
  assert.equal(third.status, 409);
  assert.match(third.json.error, /958 44 28 47/);
});

test('fake order: cancelled, phone refused, number not stored, reversible', async () => {
  const { json } = await place();
  assert.equal((await api('POST', `/api/orders/${json.orderId}/fake`, {}, false)).status, 401);
  const fake = await api('POST', `/api/orders/${json.orderId}/fake`);
  assert.equal(fake.json.status, 'cancelled');

  const again = await place({ phone: '+34 612345670' });
  assert.equal(again.status, 403);
  assert.match(again.json.error, /Llámanos/);
  assert.equal(fs.readFileSync(file('blocked-phones.json'), 'utf8').includes('612345670'), false);

  const { phones } = (await api('GET', '/api/orders/blocked')).json;
  assert.equal(phones[0].tail, '670');
  assert.equal((await api('DELETE', `/api/orders/blocked/${phones[0].key}`)).status, 200);
  assert.equal((await place()).status, 201);
});

test('an order nobody confirms expires instead of reaching the kitchen', async () => {
  const { json } = await place();
  const db = JSON.parse(fs.readFileSync(file('orders.json'), 'utf8'));
  db.orders[0].createdAt = new Date(Date.now() - 21 * 60 * 1000).toISOString();
  fs.writeFileSync(file('orders.json'), JSON.stringify(db));
  const pub = await api(
    'GET',
    `/api/orders/${json.orderId}/status?t=${json.token}`,
    undefined,
    false
  );
  assert.equal(pub.json.status, 'expired');
});

test('payment at the door: cash with change, or card terminal', async () => {
  const cash = await place({ body: { payAtDoor: 'cash', cashWith: 20 } });
  assert.deepEqual(stored(cash.json.orderId).payment, {
    method: 'on_receipt',
    status: 'on_receipt',
    payAtDoor: 'cash',
    cashWith: 20,
  });
  const card = await place({ phone: '612345671', body: { payAtDoor: 'card', cashWith: 20 } });
  assert.equal(stored(card.json.orderId).payment.payAtDoor, 'card');
  assert.equal(stored(card.json.orderId).payment.cashWith, undefined);
  assert.equal(stored(card.json.orderId).fulfillment.needsCardTerminal, true);
  // 10 € does not cover 12 €: taken as "exact amount"
  const short = await place({ phone: '612345672', body: { payAtDoor: 'cash', cashWith: 10 } });
  assert.equal(stored(short.json.orderId).payment.cashWith, undefined);
});

test('card payment on the website stays off even with Stripe keys', async () => {
  assert.equal((await place({ body: { paymentMethod: 'stripe' } })).status, 503);
  const cfg = await api('GET', '/api/ordering/config', undefined, false);
  assert.equal(cfg.json.stripeEnabled, false);
});
