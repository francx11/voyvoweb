/* Online orders on Cloudflare (see docs/pedidos-cloudflare.md).
 *
 * The website is static. This is the only part with memory: it takes the orders,
 * keeps them a few days and gives them to the shop's till when it asks. The rules
 * are the same code the Node server runs (src/orders-app.js); here there is only
 * where it is stored, who may call and where the menu comes from.
 *
 *   customer ─► /api/orders, /api/ordering/config, /api/places   (from the website)
 *   till ─────► /api/tpv                                         (with its token)
 *   panel ────► /api/online     (service binding to `Panel`: not on the internet)
 */
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import { createStore } from './store.mjs';
import jsonStore from '../src/lib/json-store.js';
import ordersApp from '../src/orders-app.js';
import ordersStore from '../src/services/orders-store.js';

const PORT = 8080;
const PUBLISHED = 'published';
const TRIED = 'tried';
const FRESH_MS = 60 * 1000;
const CLEAN_EVERY = 6 * 60 * 60 * 1000;
const PANEL = 'x-from-panel';
let listening = false;

// One object for the whole shop, kept in the European Union.
const shop = (env) => {
  // `wrangler dev` cannot say where: LOCAL only exists in .dev.vars, never deployed.
  const ns = env.LOCAL === 'true' ? env.PEDIDOS : env.PEDIDOS.jurisdiction('eu');
  return ns.get(ns.idFromName('tienda'));
};

export class Pedidos extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.trial = env.ORDERS_TEST_MODE === 'true';
    this.published = {};
    this.checkedAt = 0;
    const last = ctx.storage.kv.get(PUBLISHED);
    if (last) this.publish(JSON.parse(last));
    jsonStore.useBackend(createStore(ctx.storage.kv, this.published));
    // Cloudflare drops an idle object and builds it again, often in the same process,
    // where the port is still taken by the same app: it only needs the new storage.
    if (!listening) {
      ordersApp.createOrdersApp({ fromPanel: (req) => req.headers[PANEL] === 'si' }).listen(PORT);
      listening = true;
    }
    ctx.blockConcurrencyWhile(async () => {
      if (!(await ctx.storage.getAlarm())) await ctx.storage.setAlarm(Date.now() + CLEAN_EVERY);
    });
  }

  // Trial only: the settings saved from the trial panel, which cannot publish the
  // website. They replace the published ones here and nowhere else.
  tried() {
    const text = this.trial && this.ctx.storage.kv.get(TRIED);
    return text ? JSON.parse(text) : {};
  }

  async trialSettings(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/menu.json') return Response.json(this.published['menu.json']);
    if (pathname !== '/api/online/ajustes' || request.headers.get(PANEL) !== 'si') return null;
    const published = JSON.parse(this.ctx.storage.kv.get(PUBLISHED));
    if (request.method === 'PUT') {
      const { menu, ordering } = await request.json();
      if (!Array.isArray(menu) || !ordering?.tiers) {
        return Response.json({ error: 'Ajustes no válidos' }, { status: 400 });
      }
      this.ctx.storage.kv.put(TRIED, JSON.stringify({ menu, ordering }));
      this.publish(published);
    } else if (request.method === 'DELETE') {
      this.ctx.storage.kv.delete(TRIED);
      this.publish(published);
    }
    const { menu, ordering } = { ...published, ...this.tried() };
    return Response.json({ menu, ordering });
  }

  publish(data) {
    const { menu, ordering, config } = { ...data, ...this.tried() };
    // The trial version is always open, to be able to try it at any time.
    if (this.trial) ordering.forceOpen = true;
    Object.assign(this.published, {
      'menu.json': menu,
      'ordering.json': ordering,
      'config.json': config,
    });
  }

  // Menu, prices and hours as published with the website: what the customer sees
  // and what is charged come from the same file. If the website does not answer,
  // the last known one is used.
  async refresh() {
    if (Date.now() - this.checkedAt < FRESH_MS) return;
    this.checkedAt = Date.now();
    try {
      const url = new URL('/pedir/datos.json', this.env.SITE_URL);
      const res = this.env.ASSETS
        ? await this.env.ASSETS.fetch(url)
        : await fetch(url, { cf: { cacheTtl: 0 }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const data = JSON.parse(text);
      if (!Array.isArray(data.menu) || !data.ordering) throw new Error('no es la carta');
      if (this.ctx.storage.kv.get(PUBLISHED) !== text) this.ctx.storage.kv.put(PUBLISHED, text);
      this.publish(data);
    } catch (e) {
      console.error('Carta sin actualizar:', e.message);
      if (!this.published['menu.json']) this.checkedAt = 0;
    }
  }

  async fetch(request) {
    await this.refresh();
    if (!this.published['menu.json']) {
      return Response.json({ error: 'Ahora mismo no podemos recibir pedidos' }, { status: 503 });
    }
    const settings = this.trial && (await this.trialSettings(request));
    return settings || handleAsNodeRequest(PORT, request);
  }

  // Personal data goes on time even if nobody orders for days.
  async alarm() {
    ordersStore.listOrders();
    await this.ctx.storage.setAlarm(Date.now() + CLEAN_EVERY);
  }
}

// Rewrites what only this file may say about a request.
function passOn(request, extra = {}) {
  const headers = new Headers(request.headers);
  headers.delete(PANEL);
  headers.set('x-forwarded-for', request.headers.get('cf-connecting-ip') || '0.0.0.0');
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Request(request, { headers });
}

// The partners' panel, through its service binding.
export class Panel extends WorkerEntrypoint {
  fetch(request) {
    if (!new URL(request.url).pathname.startsWith('/api/online')) {
      return Response.json({ error: 'No encontrado' }, { status: 404 });
    }
    return shop(this.env).fetch(passOn(request, { [PANEL]: 'si' }));
  }
}

// The trial version is on the internet but only for who has the link with its key
// (secret PRUEBA_CLAVE); a cookie remembers it. Same idea as scripts/prueba.mjs.
const COOKIE = 'vv_prueba';
const sha = async (text) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const same = async (a, b) => crypto.subtle.timingSafeEqual(await sha(a), await sha(b));

async function trialDoor(request, env) {
  const key = env.PRUEBA_CLAVE;
  const url = new URL(request.url);
  const page = (status, text) =>
    new Response(
      `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Prueba</title><p style="font:18px/1.5 sans-serif;margin:3rem 1.5rem">${text}</p>`,
      { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' } }
    );
  if (!key) return page(503, 'Falta la clave de la versión de prueba.');
  const sent = url.searchParams.get('clave');
  if (sent && (await same(sent, key))) {
    // The key does not stay in the address bar.
    return new Response(null, {
      status: 302,
      headers: {
        Location: url.pathname,
        'Set-Cookie': `${COOKIE}=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
      },
    });
  }
  const cookie = (request.headers.get('cookie') || '').match(/(?:^|; )vv_prueba=([^;]+)/);
  if (cookie && (await same(cookie[1], key))) return null;
  return page(401, 'Esta web es una prueba privada. Abre el enlace completo que te hayan pasado.');
}

const OPEN_PATHS = /^\/api\/(orders|ordering|places|tpv)(\/|$)/;

export default {
  async fetch(request, env) {
    if (env.ORDERS_TEST_MODE === 'true') {
      const stopped = await trialDoor(request, env);
      if (stopped) return stopped;
    }
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/') && env.ASSETS) return env.ASSETS.fetch(request);
    if (pathname === '/api/menu.json' && env.ORDERS_TEST_MODE === 'true') {
      return shop(env).fetch(passOn(request));
    }
    if (!OPEN_PATHS.test(pathname)) {
      // The frozen files of the trial website (/api/menu.json…).
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return Response.json({ error: 'No encontrado' }, { status: 404 });
    }
    if (pathname.endsWith('.json') && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    const origin = request.headers.get('origin');
    const allowed = String(env.SITE_ORIGINS || '')
      .split(',')
      .includes(origin);
    const cors = allowed
      ? {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, POST',
          'Access-Control-Allow-Headers': 'Content-Type, Idempotency-Key',
          'Access-Control-Max-Age': '86400',
          Vary: 'Origin',
        }
      : {};
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const answer = await shop(env).fetch(passOn(request));
    const res = new Response(answer.body, answer);
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('X-Robots-Tag', 'noindex');
    return res;
  },
};
