# Plan de despliegue a producción

**Fecha:** 8 de julio de 2026 · **Actualizado:** 1 de septiembre de 2026 (migración en dos fases)
**Stack a desplegar:** web estática; los pedidos online, en un Worker de Cloudflare.

## Dos fases

La migración desde el WordPress actual se hace en dos saltos, no en uno:

| Fase                                     | Hosting                            | Pedidos online | Coste |
| ---------------------------------------- | ---------------------------------- | -------------- | ----- |
| **1 — web de escaparate** (ahora)        | GitHub Pages (export estático)     | Desactivados   | 0 €   |
| **2 — tienda online** (cuando se decida) | GitHub Pages + Cloudflare (gratis) | Activados      | 0 €   |

La fase 1 sustituye ya al WordPress con el mismo dominio y sin coste. Todo el código de pedidos
sigue en el repo, apagado mientras el export no tenga `ORDERS_API`. Pasar a fase 2 no mueve el dominio.

---

# Fase 1 — GitHub Pages (estático, sin backend)

## Cómo funciona el export

`pnpm build:static` (`scripts/build-static.mjs`) levanta el propio Express en un puerto efímero,
congela cada GET público en `dist/api/<nombre>.json` y copia `public/` a `dist/` sin el panel ni
la página de estado de pedido. No hay un segundo renderizador: el HTML/CSS/JS publicado es el
mismo que sirve Node, así que las dos fases no pueden divergir.

```bash
pnpm build:static     # → dist/  (CNAME, .nojekyll, 404.html, robots, sitemap incluidos)
```

`public/js/main.js` pide `/api/menu.json` en lugar de `/api/menu` cuando detecta
`window.VV_STATIC`, bandera que el build inyecta en `dist/index.html`.

El dominio vive en un único sitio, `SITE_DOMAIN`. Las rutas de CSS, JS e imágenes son absolutas
desde la raíz (`/css/main.css`) y no llevan dominio, así que valen en cualquier host; las cinco
que sí tienen que ser completas (`canonical`, `og:url`, `og:image` y dos del JSON-LD) las reescribe
el build con el valor de `SITE_DOMAIN`, igual que el CNAME, el sitemap y el robots. Cambiar de
dominio es, por tanto, `SITE_DOMAIN=nuevo.com pnpm build:static` (y la variable del workflow).

## Qué se pierde en fase 1 (y es aceptable)

| Función           | Estado en estático                                                               |
| ----------------- | -------------------------------------------------------------------------------- |
| Panel `/admin`    | No se publica. Se usa en local (`pnpm dev`) y los cambios se suben con un commit |
| Pedidos online    | Desactivados (`ORDERING_ENABLED=false`): sin carrito, sin checkout, sin Stripe   |
| Reseñas de Google | Congeladas en el build (se refrescan en cada deploy) si existe el secret         |
| Subida de fotos   | En local; las imágenes ya optimizadas viajan en el repo                          |

**Editar contenido en fase 1:** `pnpm dev` → panel en local → editar → commit de `data/*.json` y
`public/assets/` → push a `main` → GitHub Actions reconstruye y publica (~1 min).

## Analítica (Google Analytics 4 + Tag Manager)

Solo va en el build estático: `injectAnalytics()` en `scripts/build-static.mjs` añade
`js/consent.js` a cada página publicada (no a las redirecciones antiguas). Ese script muestra el
banner de cookies y **no carga nada de Google hasta que el visitante acepta**, como piden la LSSI
y la AEPD; la decisión se guarda en `localStorage` (`vv_consent`) y se cambia desde
`/privacidad/#cookies`. La web carga solo GTM (`GTM-T3G79KW8`, en `ANALYTICS` de `src/config.js`), y GA4
(`G-3RFQEGM4YJ`) vive dentro del contenedor como **Etiqueta de Google** con el activador
**Initialization – All Pages**. Nuevas mediciones (eventos, píxeles) se añaden en GTM y se
publican desde allí, sin commit ni despliegue.

El `<noscript>` con el iframe de GTM que propone Google **no se incluye a propósito**: sin
JavaScript no hay banner, así que ese iframe mediría la visita sin consentimiento.

⚠️ No actives `GA_MEASUREMENT_ID` (GA4 directo) mientras GTM lleve la etiqueta de GA4: cada visita
se contaría dos veces.

## Checklist GitHub Pages

1. [ ] Repo en GitHub (puede ser privado con Pages en plan Pro; si es gratuito, público).
2. [ ] Settings → Pages → **Source: GitHub Actions** (el workflow `.github/workflows/pages.yml`
       ya está en el repo; se dispara en cada push a `main`).
3. [ ] Settings → Secrets → `GOOGLE_API_KEY` (opcional: sin él las reseñas salen vacías).
4. [ ] Settings → Pages → Custom domain: `voyvolandosantafe.com` + **Enforce HTTPS**.
       El workflow ya escribe `dist/CNAME` en cada build (variable `SITE_DOMAIN`).
5. [ ] DNS en el registrador — ⚠️ **antes**, backup/captura de la web WordPress actual:
   - `A` de la raíz → `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - `CNAME` de `www` → `<usuario>.github.io`
6. [ ] Esperar la propagación, comprobar `https://voyvolandosantafe.com` y el redirect de `www`.
7. [ ] Actualizar la URL en el perfil de Google Business del local.

## Salto a fase 2

Orden de encendido en [pedidos-cloudflare.md](pedidos-cloudflare.md).

---

## Antes de aceptar el primer pedido real

- [x] `/carta/`, `/contacto/` y `/a-domicilio/` también las sirve el servidor Node
      (`src/routes/pages.js`), con los mismos datos que el export estático.
- [x] `data/ordering.json` tiene `forceOpen: false`: solo se aceptan pedidos en horario.
- [x] Mínimo y envío por zona se aplican (`zoneTerms`). Falta que los socios den los de cada pueblo (panel › Venta online › Reparto).
- [ ] Protección de datos: lo pendiente está en [seguridad-pedidos.md](seguridad-pedidos.md).
- [ ] Publicar la versión del TPV que recibe los pedidos, poner el mismo `ORDERS_TPV_TOKEN` en el servidor y
      en el TPV (Ajustes › Negocio › Pedidos de la web) y hacer un pedido de prueba con el ticket en papel.
- [ ] En la caja del local, Ajustes › Negocio › Políticas y ofertas › «Añadir las de fábrica» y Guardar: una
      caja ya instalada no recibe sola las ofertas nuevas, y sin ellas suma más que la web.
- [x] Las ofertas de pizzas (familiar a 10 €, a 12 € y 3 por 18 €) se aplican solas al recoger, como en la caja. Reglas en `ordering.json` › `offers`; precio y nombre, los de su ficha en `menu.json`. Si cambian aquí, cambiarlas también en la caja.
- [x] La ficha de cada oferta pregunta qué pizzas son y mete en el pedido las pizzas de verdad, con su tamaño.
- [ ] En la caja, dar código a los extras nuevos (`tenants/voy-volando/web.json`): `borde-cheddar`, `borde-roquefort`, `gratina-taco` y las salsas `encima-*`. Sin código entran con el nombre y el precio de la web y la caja avisa.
- [x] «Churrillos a 2 € con una familiar» se aplica sola en la web y en la caja: uno por cada familiar, también a domicilio.

## Control de pedidos falsos

Seguridad, repetidos, bots y RGPD: [seguridad-pedidos.md](seguridad-pedidos.md).

`src/services/order-guard.js`. El primer pedido de un teléfono, una dirección nueva, 60 € o más, un
teléfono extranjero o señales de robot marcan el pedido con «Llama antes de aceptarlo». Ninguno llega a
cocina hasta que la caja lo acepta; sin contestar en 20 min, caduca. «Pedido falso» lo cancela y bloquea el teléfono (se puede
desbloquear en la misma página). Máximo 2 pedidos abiertos por teléfono. Los límites están en
`src/config.js`; `ORDER_CONFIRM_NEW=false` quita la llamada.

# Fase 2 — pedidos online

Paso a paso en [pedidos-cloudflare.md](pedidos-cloudflare.md). Se descartó un servidor de pago (Railway, 5 $/mes): solo hay
pedidos con el local abierto y la caja encendida, y eso cabe en el plan gratuito de Cloudflare.
