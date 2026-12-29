# Vídeo del hero (portada)

El hero de la portada («Pizza artesanal en Santa Fe a domicilio») lleva de fondo un vídeo del
horno, el mismo en todas las pantallas: `public/assets/video/horno-horizontal.mp4` (1280×720,
14,2 s, H.264, sin audio, 4,5 MB). Se sube tal cual sale del móvil, sin recomprimir, para no
perder calidad. En pantallas de pie (móvil, tablet) se ve su centro.

Hubo una versión vertical para móvil; se quitó el 30/11/2026 para que la portada sea igual en
todas las pantallas.

## Cómo se ve

- **Escritorio:** el vídeo ocupa los dos tercios derechos del cartel y se funde con el azul por
  la izquierda, donde va el titular.
- **Móvil y tablet (≤ 860 px):** fondo de todo el cartel, con un velo azul arriba para que se lea
  el titular y la parte de abajo limpia.
- Sin autoplay en el HTML: `public/js/ui.js` lo pide después de cargar la página (para no competir
  con el póster) y lo reproduce solo mientras el hero está a la vista y la pestaña delante. Con
  «reducir movimiento», ahorro de datos o una red 2G no se descarga y queda el póster.

## Primer fotograma (póster) y velocidad

Antes de que arranque el vídeo se ve su primer fotograma, como imagen de fondo del propio
`<video>` (CSS) y precargado en el `<head>` con `fetchpriority="high"`:

| Fichero | Para |
|---|---|
| `public/assets/video/horno-poster-horizontal.webp` | Pantallas apaisadas: el fotograma entero (1280×720, ~76 KB) |
| `public/assets/video/horno-poster-recorte.webp` | Pantallas de pie: solo el centro, 600×720 (~39 KB), que es lo que se ve del vídeo de móvil a tablet |

Es imprescindible: el vídeo es lo más grande de la portada, y Google mide como LCP lo más
grande. Sin póster, el LCP era el primer fotograma del vídeo (4,7 s en móvil con 4G lento); con
póster es la imagen, que se pinta con el resto de la página. Cuando el vídeo arranca encima, del
mismo tamaño, Google no cuenta un LCP nuevo. Quien tenga «reducir movimiento» ve solo el póster.

## Cómo cambiarlo

1. Sustituye el fichero por el nuevo, con el mismo nombre.
2. Saca su primer fotograma a WebP (calidad ~70): entero para el póster horizontal y el
   recorte central de 600×720 para el otro. Si el póster no coincide con el arranque del
   vídeo, se nota un salto de imagen al empezar.
3. `pnpm check` y PR como cualquier cambio.

## Cómo tiene que ser el vídeo

- Horizontal 16:9, 1280×720 o 1920×1080 (por debajo de 1280 px de ancho se ve blando en
  pantallas grandes). Lo importante, en el centro: en móvil solo se ve un tercio del ancho.
- 8–15 segundos que empalmen bien en bucle. Sin sonido (se reproduce en silencio).
- MP4 con H.264 (lo normal al grabar con el móvil). Más de ~6 MB empieza a notarse con datos.
- Grabado en el local, sin texto encima y con permiso de quien salga en él.
