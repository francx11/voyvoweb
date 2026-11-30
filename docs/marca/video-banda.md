# Vídeos del hero (portada)

El hero de la portada («Pizza artesanal en Santa Fe a domicilio») lleva un vídeo del horno de
fondo. Hay dos, y el navegador elige uno al cargar según la forma de la pantalla
(`<source media="(orientation: landscape)">` en `public/index.html`):

| Fichero | Formato | Se usa en |
|---|---|---|
| `public/assets/video/horno-horizontal.mp4` | 1280×720, 14,2 s, H.264, sin audio, 4,5 MB | Pantallas apaisadas: escritorio, portátil, tablet tumbada |
| `public/assets/video/horno.mp4` | 720×1280, 15,5 s, H.264, sin audio, 4,8 MB | Pantallas de pie: móvil, tablet de pie |

Se suben tal cual salen del móvil, sin recomprimir, para no perder calidad. La tablet de pie usa
el vertical porque el horizontal habría que ampliarlo más del doble para llenar el cartel.

## Cómo se ve

- **Escritorio:** el vídeo ocupa los dos tercios derechos del cartel y se funde con el azul por
  la izquierda, donde va el titular.
- **Móvil y tablet (≤ 860 px):** fondo de todo el cartel, con un velo azul arriba para que se lea
  el titular y la parte de abajo limpia.
- Mientras no se reproduce (carga, «reducir movimiento», ahorro de datos, navegador sin H.264) se
  ve la pizza girando, como antes. `public/js/ui.js` pone `.hero--video` solo cuando el vídeo ya
  se está viendo, y el cambio no mueve nada de sitio (CLS 0).
- Sin autoplay en el HTML: se reproduce solo mientras el hero está a la vista.

## Cómo cambiarlos

1. Sustituye el fichero por el nuevo, con el mismo nombre.
2. `pnpm check` y PR como cualquier cambio.

## Cómo tienen que ser los vídeos

- Horizontal: 16:9, 1280×720 o 1920×1080 (por debajo de 1280 px de ancho se ve blando en
  pantallas grandes). Lo importante, a la derecha o en el centro.
- Vertical: 9:16, 720×1280 o 1080×1920. Lo importante, en el centro.
- 8–15 segundos que empalmen bien en bucle. Sin sonido (se reproduce en silencio).
- MP4 con H.264 (lo normal al grabar con el móvil). Más de ~6 MB empieza a notarse con datos.
- Grabados en el local, sin texto encima y con permiso de quien salga en ellos.
