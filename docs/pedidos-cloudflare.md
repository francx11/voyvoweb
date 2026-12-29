# Pedidos online en Cloudflare

La web sigue siendo estática en GitHub Pages. Lo único con memoria es un Worker de Cloudflare (`cloudflare/`),
en la misma cuenta que el panel y con el plan gratuito.

```
cliente ─► web (GitHub Pages) ─► /api/orders, /api/ordering/config ─┐
caja ────► /api/tpv  (con ORDERS_TPV_TOKEN) ────────────────────────┼─► Worker voyvo-pedidos
panel ───► /api/online  (service binding, no sale a internet) ──────┘   (un Durable Object en la UE)
```

- **Mismas reglas que el servidor Node**: `src/orders-app.js` monta las rutas de `src/`; `cloudflare/store.mjs`
  solo cambia dónde se guarda.
- **Carta, precios, horario y zonas** salen de `/pedir/datos.json`, que publica la propia web: lo que se ve y lo
  que se cobra es del mismo commit. El Worker lo relee cada minuto y guarda la última copia buena.
- **Lo del momento** (pausa, agotados, espera de hoy, teléfonos bloqueados) vive en el Worker. Se cambia desde
  el panel (Venta online) o la caja (botón «Web») y no publica nada. «Por hoy» dura hasta las 6:00.
- **Solo hay pedidos si** está encendido en `ordering.json`, es hora de servicio, no está en pausa y la caja ha
  preguntado hace menos de 3 minutos.

## Qué se guarda y cuánto

| Dato                                   | Tiempo                          |
| -------------------------------------- | ------------------------------- |
| Pedido (nombre, teléfono, dirección)   | 7 días                          |
| Huella del teléfono y de la dirección  | 90 días                         |
| Teléfono bloqueado (huella y 3 cifras) | 180 días                        |
| Copia para recuperar, de Cloudflare    | Hasta 30 días más; no se cambia |

Se limpia cada 6 horas. Nada de esto pasa a la base de datos del panel.

## Límites del plan gratuito

100.000 peticiones al día. La caja pregunta cada 10 s: unas 8.600 al día si estuviera abierta 24 h. Al llegar al
tope Cloudflare rechaza peticiones hasta el día siguiente y la web pide que llamen: no cobra.

## Versión de prueba

Worker `voyvo-pedidos-prueba`: la web entera, una caja de prueba en `/tpv/` y siempre abierta. Solo entra quien
tenga el enlace `/?clave=…` (secreto `PRUEBA_CLAVE`). Lo que se guarda desde el panel de prueba vale solo ahí.

- En este ordenador: `cloudflare/.dev.vars.prueba` con `PRUEBA_CLAVE=local` y `LOCAL=true`, y `pnpm pedidos:local`
  → http://localhost:8799/?clave=local
- Publicarla: `TPV_DIST=<apps/pos/dist-prueba del TPV> pnpm deploy:pedidos-prueba`

## Encenderlo de verdad

En este orden; hasta el paso 5 la web queda como está.

1. `pnpm deploy:pedidos` y `pnpm exec wrangler secret put ORDERS_TPV_TOKEN -c cloudflare/wrangler.toml` (al azar, 32
   caracteres o más). Opcional: `GOOGLE_API_KEY`, para las sugerencias de calles.
2. Panel: quitar los comentarios de `[[services]]` en `wrangler.toml` y desplegar. Después del 1: si el Worker no
   existe, el despliegue del panel falla.
3. Caja: publicar su versión nueva y poner dirección y token en Ajustes › Negocio › Pedidos de la web.
4. Repasar lo pendiente de [plan-despliegue.md](plan-despliegue.md) y [seguridad-pedidos.md](seguridad-pedidos.md).
5. Web: `ORDERS_API: <dirección del Worker>` en el `env` de `.github/workflows/pages.yml`. Al publicarse aparece
   «Pedir online».

Para apagarlo: quitar `ORDERS_API` y publicar. Para un rato, la pausa del panel o de la caja.
