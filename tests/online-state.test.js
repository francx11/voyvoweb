// Pause, sold out, waiting time, terms of each town and what is left of an order
// after a week. And the store that replaces the files on Cloudflare.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'voyvoweb-online-'));
process.env.DATA_DIR = path.join(tmp, 'data');
process.env.PUBLIC_DIR = path.join(tmp, 'public');
process.env.ADMIN_PASSWORD = 'test-password-123';
process.env.ORDERING_ENABLED = 'true';
process.env.ORDER_POW_BITS = '4';
process.env.ORDER_CONFIRM_NEW = 'true';
process.env.ORDER_MAX_ACTIVE_PER_PHONE = '1000';
process.env.ORDERS_TPV_TOKEN = 'token-de-prueba-con-mas-de-32-caracteres';
process.env.ORDERS_TEST_MODE = 'false';
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });

const { createApp } = require('../src/app');
const orderLimiter = require('../src/services/order-limiter');
const online = require('../src/services/online-state');
const orders = require('../src/services/orders-store');
const guard = require('../src/services/order-guard');
const { orderRequest } = require('./helpers/order-request');

const file = (name) => path.join(process.env.DATA_DIR, name);
const write = (name, data) => fs.writeFileSync(file(name), JSON.stringify(data));
const TILL = { Authorization: `Bearer ${process.env.ORDERS_TPV_TOKEN}`, 'X-Till': 'a' };
let server;
let base;

async function call(method, route, body, headers = {}) {
  if (method === 'POST' && route === '/api/orders') {
    const made = await orderRequest(base, body);
    body = made.body;
    headers = made.headers;
  }
  const res = await fetch(base + route, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const till = (route, body) => call(body ? 'POST' : 'GET', `/api/tpv/online${route}`, body, TILL);
const place = (extra = {}) =>
  call('POST', '/api/orders', {
    customer: { name: 'Ana', phone: '612 34 56 70' },
    fulfillment: { type: 'delivery', zone: 'Santa Fe', address: 'Calle Real, 5' },
    items: [{ itemId: 'margarita', sizeId: 'fam', modifierIds: [], qty: 1 }],
    payAtDoor: 'cash',
    ...extra,
  });

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
beforeEach(async () => {
  orderLimiter._resetForTests();
  for (const name of ['orders.json', 'online.json', 'blocked-phones.json']) {
    fs.rmSync(file(name), { force: true });
  }
  const sizes = [
    { id: 'med', label: 'Mediana · 2 personas', price: 8 },
    { id: 'fam', label: 'Familiar · 4 personas', price: 10 },
  ];
  const pizza = (id, name) => ({
    id,
    name,
    category: 'Pizzas',
    pricing: { mode: 'tier', tierId: 'clasica' },
    modifierGroupIds: ['borde', 'mitad'],
  });
  write('menu.json', [pizza('margarita', 'Margarita'), pizza('york', 'York')]);
  write('ordering.json', {
    enabled: true,
    forceOpen: true,
    tiers: { clasica: { label: 'Clásicas', sizes } },
    modifierGroups: {
      borde: { label: 'Borde', options: [{ id: 'borde-queso', label: 'De queso', price: 1 }] },
      mitad: { label: 'Mitades', options: [{ id: 'mitad', label: 'Mitad y mitad', price: 1 }] },
    },
    delivery: {
      fee: 2,
      minimum: 8,
      zones: ['Santa Fe', 'Ambroz'],
      zoneTerms: { Ambroz: { fee: 3.5, minimum: 15 } },
    },
  });
  await call('GET', '/api/tpv/orders', undefined, TILL); // the till is listening
});

test('a pause stops new orders until its time', async () => {
  const { json } = await till('/pause', { minutes: 30 });
  assert.ok(Date.parse(json.pause.until) > Date.now() + 29 * 60000);
  assert.ok((await call('GET', '/api/ordering/config')).json.pause.until);
  const refused = await place();
  assert.equal(refused.status, 503);
  assert.match(refused.json.error, /parado un rato/);
  assert.equal(online.pause(Date.now() + 31 * 60000), null);

  await till('/pause', { minutes: 0 });
  assert.equal((await place()).status, 201);
  assert.equal((await till('/pause', { minutes: -1 })).status, 400);
});

test('«for today» ends the next morning, not at midnight', () => {
  const night = Date.parse('2026-12-29T22:00:00Z'); // 23:00 in Santa Fe
  online.setPause('today', night);
  online.setSoldOut('item:york', true, false, night);
  online.setSoldOut('item:margarita', true, true, night);
  const afterMidnight = night + 2 * 3600000;
  assert.deepEqual(online.pause(afterMidnight), { until: null });
  assert.equal(online.stock(afterMidnight).item('york'), true);
  const morning = night + 8 * 3600000;
  assert.equal(online.pause(morning), null);
  assert.deepEqual(online.soldOut(morning), { 'item:margarita': { always: true } });
});

test('what has run out cannot be ordered, in any of its forms', async () => {
  const items = (line) => ({
    items: [{ itemId: 'margarita', sizeId: 'fam', modifierIds: [], qty: 1, ...line }],
  });
  const cases = [
    ['item:margarita', {}, /Margarita/],
    ['size:margarita:fam', {}, /Margarita, Familiar/],
    ['tier:clasica:fam', {}, /Familiar/],
    ['option:borde-queso', { modifierIds: ['borde-queso'] }, /De queso/],
    ['item:york', { modifierIds: ['mitad'], halfItemId: 'york' }, /York/],
  ];
  for (const [key, line, message] of cases) {
    // A single pizza with a size of its own is only listed by its price list.
    if (key.startsWith('size:')) online.setSoldOut(key, true, false);
    else assert.equal((await till('/sold-out', { key, soldOut: true })).status, 200, key);
    const refused = await place(items(line));
    assert.equal(refused.status, 422, key);
    assert.match(refused.json.error, message);
    await till('/sold-out', { key, soldOut: false });
    assert.equal((await place(items(line))).status, 201, `${key}, again`);
  }
  assert.equal((await till('/sold-out', { key: 'item:nada', soldOut: true })).status, 404);
  assert.equal((await till('/sold-out', { key: '__proto__', soldOut: true })).status, 400);
});

test('each town has its own fee and minimum', async () => {
  const to = (zone, qty) => ({
    fulfillment: { type: 'delivery', zone, address: 'Calle Real, 5' },
    items: [{ itemId: 'margarita', sizeId: 'fam', modifierIds: [], qty }],
  });
  assert.equal((await place(to('Santa Fe', 1))).json.total, 12);
  const short = await place(to('Ambroz', 1));
  assert.equal(short.status, 422);
  assert.match(short.json.error, /en Ambroz es 15\.00/);
  assert.equal((await place(to('Ambroz', 2))).json.total, 23.5);
});

test('nobody is charged a total they have not seen', async () => {
  assert.equal((await place({ total: 12 })).status, 201);
  const changed = await place({ total: 11.5 });
  assert.equal(changed.status, 422);
  assert.match(changed.json.error, /precios han cambiado/);
});

test("today's wait is what the customer reads and what accepting promises", async () => {
  await till('/wait', { min: 60, max: 80 });
  assert.deepEqual((await call('GET', '/api/ordering/config')).json.wait, { min: 60, max: 80 });
  const { orderId } = (await place()).json;
  const { order } = (await call('POST', `/api/tpv/orders/${orderId}/accept`, {}, TILL)).json;
  assert.equal(Math.round((Date.parse(order.readyAt) - Date.now()) / 60000), 80);
  assert.equal((await till('/wait', { min: 90, max: 20 })).status, 400);
  assert.deepEqual((await till('/wait', {})).json.wait, { min: 40, max: 45 });
});

test('the controls need a door: the admin session or the till', async () => {
  assert.equal((await call('GET', '/api/online')).status, 401);
  assert.equal((await call('POST', '/api/online/pause', { minutes: 0 })).status, 401);
  assert.equal((await call('GET', '/api/tpv/online')).status, 401);
  assert.equal((await till('')).json.blocked, undefined); // phones: only the partners
});

test('after a week the personal data is gone and the customer is still known', async () => {
  const { orderId } = (await place()).json;
  for (const [route, body] of [
    ['accept', { minutes: 45 }],
    ['status', { status: 'delivered' }],
  ]) {
    await call('POST', `/api/tpv/orders/${orderId}/${route}`, body, TILL);
  }
  const db = JSON.parse(fs.readFileSync(file('orders.json'), 'utf8'));
  db.orders[0].createdAt = new Date(Date.now() - 8 * 86400000).toISOString();
  write('orders.json', db);

  assert.deepEqual(orders.listOrders(), []);
  const left = fs.readFileSync(file('orders.json'), 'utf8');
  for (const personal of ['Ana', '612', 'Calle']) assert.ok(!left.includes(personal), personal);

  const again = (address, phone = '+34 612345670') =>
    guard.assess(
      {
        customer: { phone },
        fulfillment: { type: 'delivery', address },
        items: [],
        total: 10,
      },
      [],
      orders.history()
    ).reasons;
  assert.deepEqual(again('C/ Real 5'), ['Dirección nueva para este teléfono']);
  assert.deepEqual(again('calle real 5'), []);
  assert.deepEqual(again('calle real 5', '612345671'), ['Primer pedido con este teléfono']);
});

test('the store on Cloudflare keeps one row per order and survives a restart', async () => {
  const { createStore } = await import('../cloudflare/store.mjs');
  const rows = new Map();
  let puts = 0;
  const kv = {
    get: (k) => rows.get(k),
    put: (k, v) => (puts++, rows.set(k, v)),
    delete: (k) => rows.delete(k),
    list: ({ prefix }) => [...rows].filter(([k]) => k.startsWith(prefix)),
  };
  const order = (id, minute, status = 'to_confirm') => ({
    id,
    status,
    createdAt: `2026-12-29T20:0${minute}:00Z`,
  });
  const store = createStore(kv, { 'menu.json': [{ id: 'x' }] });
  assert.equal(store.read('blocked-phones.json'), undefined);
  store.write('orders.json', { seq: 2, history: [], orders: [order('b', 1), order('a', 2)] });
  puts = 0;
  store.write('orders.json', {
    seq: 2,
    history: [],
    orders: [order('b', 1), order('a', 2, 'confirmed')],
  });
  assert.equal(puts, 1); // only the one that changed

  const restarted = createStore(kv, {});
  const db = restarted.read('orders.json');
  assert.equal(db.seq, 2);
  assert.deepEqual(
    db.orders.map((o) => [o.id, o.status]),
    [
      ['b', 'to_confirm'],
      ['a', 'confirmed'],
    ]
  );
  restarted.write('orders.json', { ...db, orders: [] });
  assert.deepEqual(createStore(kv, {}).read('orders.json'), { seq: 2, history: [], orders: [] });

  store.read('menu.json').push('y');
  assert.equal(store.read('menu.json').length, 1); // nobody changes the menu by accident
  assert.throws(() => store.write('menu.json', []));
});

test('orders app: without a strong till token it does not start', () => {
  const { spawnSync } = require('node:child_process');
  const start = (token, trial = 'false') =>
    spawnSync(
      process.execPath,
      ['-e', "require('./src/orders-app').createOrdersApp({ fromPanel: () => false })"],
      {
        cwd: require('node:path').join(__dirname, '..'),
        env: { ...process.env, ORDERS_TPV_TOKEN: token, ORDERS_TEST_MODE: trial },
      }
    ).status;
  assert.notEqual(start(''), 0);
  assert.notEqual(start('corto'), 0);
  assert.equal(start('x'.repeat(32)), 0);
  assert.equal(start('prueba', 'true'), 0);
});
