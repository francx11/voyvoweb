// The Node server: the same pages with ordering on (the panel can switch it off
// without a restart) and with the pages that the static build writes.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vv-pages-'));
fs.cpSync(path.join(__dirname, '..', 'data'), tmp, {
  recursive: true,
  filter: (src) => !/(auth|orders|blocked)[^/\\]*\.json$/.test(src),
});
process.env.DATA_DIR = tmp;
process.env.ADMIN_PASSWORD = 'test-password-123';
process.env.ORDERING_ENABLED = 'true';
const { createApp } = require('../src/app');

let server;
let base;
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const page = async (url) => {
  const res = await fetch(base + url);
  return { status: res.status, html: await res.text() };
};
const setOrdering = (enabled) => {
  const file = path.join(tmp, 'ordering.json');
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...cfg, enabled }));
};

test('with ordering on the menu is where people order', async () => {
  setOrdering(true);
  for (const url of ['/', '/carta/', '/contacto/', '/a-domicilio/', '/privacidad/']) {
    const { status, html } = await page(url);
    assert.equal(status, 200, url);
    assert.ok(html.includes('Pedir online'), url);
    assert.ok(!html.includes('/pedir/'), url);
    assert.ok(!/pedidos:(si|no)|Llamar y pedir/.test(html), url);
  }
  assert.ok((await page('/')).html.includes('class="cat-card" href="/carta/#cat-pizzas-clasicas"'));
  const { html } = await page('/carta/');
  assert.ok(html.includes('/js/pedir.js'));
  // Read by Google and seen before any script runs.
  assert.ok(/<h3><button[^>]*>Margarita</.test(html));
  assert.ok(html.includes('"@type": "Menu"'));
  const old = await fetch(`${base}/pedir/?plato=pz-margarita`, { redirect: 'manual' });
  assert.equal(old.headers.get('location'), '/carta/?plato=pz-margarita');
});

test('switched off from the panel, the site goes back to the phone', async () => {
  setOrdering(false);
  const home = (await page('/')).html;
  assert.ok(!home.includes('Pedir online') && !home.includes('cat-card'));
  assert.ok(home.includes('id="fav-grid"'));
  assert.ok(home.includes('Llamar y pedir'));
  const { html } = await page('/carta/');
  assert.ok(html.includes('Pedir · 958 44 28 47'));
  assert.ok(!html.includes('/js/pedir.js'));
});
