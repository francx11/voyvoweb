// Repeated requests, programs sending orders and what the legal pages say.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'voyvoweb-security-'));
process.env.DATA_DIR = path.join(tmp, 'data');
process.env.PUBLIC_DIR = path.join(ROOT, 'public');
process.env.ADMIN_PASSWORD = 'test-password-123';
process.env.ORDERING_ENABLED = 'true';
process.env.ORDERING_ONLINE_PAYMENT = 'false';
process.env.ORDER_POW_BITS = '4';
process.env.ORDER_MAX_WAITING = '4';
process.env.ORDER_MAX_ACTIVE_PER_PHONE = '2';
process.env.ORDERS_TPV_TOKEN = 'token-de-prueba-con-mas-de-32-caracteres';
process.env.ORDERS_TEST_MODE = 'false';
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });
// app.js writes public/css/theme.css: with the real folder it must be the real theme.
for (const f of ['theme.json'])
  fs.copyFileSync(path.join(ROOT, 'data', f), path.join(tmp, 'data', f));
fs.cpSync(path.join(ROOT, 'data', 'themes'), path.join(tmp, 'data', 'themes'), { recursive: true });

const { createApp } = require('../src/app');
const orderLimiter = require('../src/services/order-limiter');
const tillPresence = require('../src/services/till-presence');
const { visitorKey } = require('../src/services/ip-limiter');
const { applyOrderingBlocks } = require('../src/lib/ordering-blocks');
const { getProof, orderRequest } = require('./helpers/order-request');

const file = (name) => path.join(process.env.DATA_DIR, name);
const stored = () => JSON.parse(fs.readFileSync(file('orders.json'), 'utf8')).orders;
let server;
let base;

const post = async (route, body, headers = {}) => {
  const res = await fetch(base + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const till = async (route, body, name = 'caja-1') => {
  const res = await fetch(`${base}/api/tpv${route}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Till': name,
      Authorization: `Bearer ${process.env.ORDERS_TPV_TOKEN}`,
    },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
};
const order = (phone = '612345670', over = {}) => ({
  customer: { name: 'Ana', phone },
  fulfillment: { type: 'pickup' },
  items: [{ itemId: 'pizza', qty: 1 }],
  payAtDoor: 'cash',
  ...over,
});
const send = async (body, opts) => {
  const r = await orderRequest(base, body, opts);
  return post('/api/orders', r.body, r.headers);
};

before(async () => {
  fs.writeFileSync(file('ordering.json'), JSON.stringify({ enabled: true, forceOpen: true }));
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
  tillPresence._resetForTests();
  fs.rmSync(file('orders.json'), { force: true });
  await till('/orders');
});
after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('the same request five times at once makes one order', async () => {
  const key = crypto.randomUUID();
  const all = await Promise.all(Array.from({ length: 5 }, () => send(order(), { key })));
  assert.equal(stored().length, 1);
  assert.equal(new Set(all.map((r) => r.json.orderId)).size, 1);
  assert.deepEqual(all.map((r) => r.status).sort(), [200, 200, 200, 200, 201]);
});

test('a repeated request is answered even when a new order would be refused', async () => {
  const key = crypto.randomUUID();
  const first = await send(order(), { key });
  await send(order());
  assert.equal((await send(order())).status, 409); // two open orders on this phone
  const again = await send(order(), { key, proof: null });
  assert.equal(again.status, 200);
  assert.equal(again.json.orderId, first.json.orderId);
});

test('a key cannot be reused for another order, nor left out', async () => {
  const key = crypto.randomUUID();
  await send(order(), { key });
  const other = await send(order('612345671'), { key });
  assert.equal(other.status, 422);
  assert.equal(other.json.token, undefined);
  assert.equal((await post('/api/orders', order())).status, 400);
  assert.equal(stored().length, 1);
});

test('the cashier is told when the same food is ordered twice', async () => {
  await send(order());
  await send(order());
  assert.deepEqual(stored()[1].reviewReasons, [
    'Primer pedido con este teléfono',
    'Puede estar repetido',
  ]);
});

test('no order without its own solved challenge', async () => {
  const proof = await getProof(base);
  const bad = [
    null,
    {},
    { ...proof, nonce: -1 },
    { ...proof, challenge: `9${proof.challenge}` },
    { ...proof, challenge: proof.challenge.replace(/\.[^.]+$/, '.x') },
    { challenge: 'a.b.c.d', nonce: 1 },
  ];
  for (const p of bad) assert.equal((await send(order(), { proof: p })).status, 428);
  assert.equal((await send(order(), { proof })).status, 201);
  assert.equal((await send(order('612345671'), { proof })).status, 428); // already used
  assert.equal(stored().length, 1);
});

test('a flood of orders from many phones stops at the cap', async () => {
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await send(order(`61234567${i}`))).status);
  assert.deepEqual(statuses, [201, 201, 201, 201, 503, 503]);
});

test('visitors are counted by IPv4 address or by IPv6 home network', () => {
  assert.equal(visitorKey('::ffff:80.1.2.3'), '80.1.2.3');
  assert.equal(visitorKey('2001:db8:1:2:aaaa::1'), visitorKey('2001:0db8:1:2::ffff'));
  assert.notEqual(visitorKey('2001:db8:1:2::1'), visitorKey('2001:db8:1:3::1'));
  assert.equal(visitorKey('::1'), '0:0:0:0');
});

test('only one till at a time receives the orders', async () => {
  assert.equal((await till('/orders', undefined, 'caja-2')).status, 423);
  assert.equal((await till('/orders')).status, 200);
});

test('invisible and control characters never reach the till', async () => {
  const { json } = await send(
    order('612345670', {
      customer: { name: 'A\u001b\u0070na\u202e\n', phone: '612345670' },
      items: [{ itemId: 'pizza', qty: 1, notes: 'sin\u0000 cebolla' }],
    })
  );
  const saved = stored().find((o) => o.id === json.orderId);
  assert.equal(saved.customer.name, 'A pna');
  assert.equal(saved.items[0].notes, 'sin  cebolla');
  assert.equal((await send(order('612345672', { items: [null] }))).status, 422);
});

test('order data is never cached and the pages carry a content policy', async () => {
  const { json } = await send(order());
  const status = await fetch(`${base}/api/orders/${json.orderId}/status?t=${json.token}`);
  assert.equal(status.headers.get('cache-control'), 'no-store');
  const body = await status.text();
  assert.ok(!body.includes('612345670') && !body.includes('Ana'));
  const csp = (await fetch(`${base}/`)).headers.get('content-security-policy');
  assert.match(csp, /script-src 'self' 'sha256-[^;]+;/);
  assert.ok(!/script-src[^;]*unsafe/.test(csp));
});

test('legal pages say what is true with and without orders', async () => {
  const privacy = await (await fetch(`${base}/privacidad/`)).text();
  assert.ok(privacy.includes('Cuando haces un pedido por la web'));
  assert.ok(!privacy.includes('no tiene formularios') && !privacy.includes('pedidos:'));
  const raw = fs.readFileSync(path.join(ROOT, 'public/privacidad/index.html'), 'utf8');
  const off = applyOrderingBlocks(raw, false);
  assert.ok(off.includes('no tiene formularios') && !off.includes('Cuando haces un pedido'));
  const terms = await (await fetch(`${base}/aviso-legal/index.html`)).text();
  assert.ok(terms.includes('desistimiento') && !terms.includes('no se formalizan pedidos'));
});

test('it does not start taking orders with a weak till token or the default password', () => {
  const start = (env) => {
    const data = fs.mkdtempSync(path.join(tmp, 'start-'));
    const run = () =>
      execFileSync(process.execPath, ['-e', "require('./src/app').createApp(); process.exit(0)"], {
        cwd: ROOT,
        env: { ...process.env, DATA_DIR: data, PUBLIC_DIR: data, ADMIN_PASSWORD: '', ...env },
        stdio: 'pipe',
      });
    fs.mkdirSync(path.join(data, 'css'));
    return run;
  };
  assert.throws(start({ ORDERS_TPV_TOKEN: 'corto', ADMIN_PASSWORD: 'x'.repeat(12) }), /32/);
  assert.throws(start({ NODE_ENV: 'production' }), /ADMIN_PASSWORD/);
  assert.doesNotThrow(start({ NODE_ENV: 'production', ADMIN_PASSWORD: 'x'.repeat(12) }));
});
