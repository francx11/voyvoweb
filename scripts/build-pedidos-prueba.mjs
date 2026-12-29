/* The whole website with orders on, for the trial version on Cloudflare
 * (cloudflare/wrangler.toml, [env.prueba]) → dist-pedidos/. No analytics and out of
 * search engines: nothing in it is real.
 *
 *   pnpm build:pedidos-prueba           for the trial address
 *   pnpm build:pedidos-prueba --local   for `wrangler dev` on this computer
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist-pedidos');
const toml = fs.readFileSync(path.join(ROOT, 'cloudflare', 'wrangler.toml'), 'utf8');
const trial = toml.slice(toml.indexOf('[env.prueba.vars]')).match(/SITE_URL = "([^"]+)"/)[1];
const api = process.argv.includes('--local') ? 'http://localhost:8799' : trial;

const run = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-static.mjs')], {
  stdio: 'inherit',
  env: {
    ...process.env,
    ORDERS_API: api,
    DIST_DIR: DIST,
    ORDERS_TEST_MODE: 'true',
    GTM_CONTAINER_ID: '',
    GA_MEASUREMENT_ID: '',
    GOOGLE_API_KEY: '',
  },
});
if (run.status) process.exit(run.status);
fs.writeFileSync(path.join(DIST, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
fs.writeFileSync(path.join(DIST, '_headers'), '/*\n  X-Robots-Tag: noindex, nofollow\n');

// The trial till next to it, if it has been built (francx11/tpv, build:prueba).
if (process.env.TPV_DIST) {
  fs.cpSync(path.resolve(process.env.TPV_DIST), path.join(DIST, 'tpv'), { recursive: true });
}
