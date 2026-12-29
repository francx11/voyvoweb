# Seguridad y protección de datos de los pedidos online

Revisión del 29 de diciembre de 2026, sobre la rama `feat/simple-checkout` y `feat/online-orders` del TPV.
Lectura del código y pruebas en local. No es una auditoría externa ni asesoramiento legal.

## Qué se encontró y se arregló

| Gravedad | Problema                                                                                                     | Arreglo                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Alta     | Reenviar un pedido (corte de conexión) creaba otro                                                           | Clave por pedido (`Idempotency-Key`), obligatoria: la misma clave devuelve el mismo pedido                |
| Alta     | Dos cajas conectadas a la vez metían el mismo pedido dos veces                                               | La web atiende a una sola caja (`X-Till`); índice único en la base de datos del TPV                       |
| Alta     | Se podía arrancar en producción con la contraseña `admin1234`, que da acceso a los pedidos                   | Con pedidos encendidos el servidor no arranca con ella, ni con un token de caja de menos de 32 caracteres |
| Alta     | En Cloudflare, sin el token de la caja puesto, cualquiera podía leer los pedidos (no llegó a publicarse así) | Sin token de 32 caracteres no arranca, y la puerta de la caja rechaza todo                                |
| Media    | «Más tiempo» repetido sumaba los minutos dos veces                                                           | La caja manda la hora que veía; si ya cambió, no se suma                                                  |
| Media    | Un programa con muchas conexiones y teléfonos podía llenar la caja de pedidos                                | Cálculo obligatorio por pedido, límite por red (también IPv6) y tope de 15 pedidos esperando              |
| Media    | Cualquiera podía gastar la cuota de Google desde el buscador de direcciones                                  | 60 búsquedas cada 15 min por visitante; los errores de Google ya no salen a la web                        |
| Media    | Sin política de contenido (CSP) en el servidor                                                               | CSP sin scripts ajenos, HSTS y permisos cerrados                                                          |
| Media    | Tres avisos en dependencias (`body-parser`, `qs`, `semver`)                                                  | Actualizadas; `pnpm audit --prod` sin avisos                                                              |
| Baja     | Caracteres de control en nombre y notas, que acaban en pantalla y ticket                                     | Se quitan al recibir el pedido                                                                            |

`/pedir/datos.json` es público y lleva la carta y los ajustes tal cual, también desde qué importe se llama al
cliente. Se acepta: son los mismos ficheros de `data/`, que ya son públicos en GitHub, y nunca llevan datos de clientes.

Se revisó y estaba bien: los precios los pone el servidor, los datos del cliente se escapan al pintarlos,
el estado del pedido no enseña nombre ni teléfono y pide una clave de 128 bits, y el panel usa cookie
`SameSite=Strict`.

## Repetir una petición no hace nada dos veces

| Petición                               | Si se repite                                              |
| -------------------------------------- | --------------------------------------------------------- |
| Crear pedido                           | Mismo pedido (200). Con la misma clave y otros datos, 422 |
| Cancelar, aceptar, rechazar, guardar   | Mismo resultado, sin segundo correo ni otra hora          |
| Más tiempo                             | No suma otra vez                                          |
| Cobro y devolución en Stripe (apagado) | Clave de idempotencia de Stripe                           |

Si el cliente pide a mano lo mismo desde otra pestaña, son dos pedidos: la caja ve «Puede estar repetido».

## Bots

El cálculo (`src/services/bot-check.js`) no usa terceros ni cookies. Encarece los envíos masivos, pero no
demuestra que haya una persona: por eso ningún pedido llega a cocina sin que la caja lo acepte. Si aun así
hubiera ataques, el paso siguiente es Cloudflare Turnstile (y añadirlo a la política de privacidad).

## Protección de datos

Qué se guarda y cuánto: [pedidos-cloudflare.md](pedidos-cloudflare.md).

En el pedido sale la información básica con enlace a `/privacidad/#pedidos`. No hay casilla de
consentimiento: la base es el contrato y no se hace publicidad. Las páginas legales tienen dos textos, con y
sin pedidos (`src/lib/ordering-blocks.js`), y se publica el que toca. Los alérgenos salen antes de añadir
cada producto, y el botón dice «con obligación de pago» (art. 98.2 de la Ley de Consumidores).

Pendiente antes de encenderlo:

- [ ] Que la gestoría o un asesor revise `/privacidad/` y `/aviso-legal/`.
- [ ] Encargado de tratamiento (art. 28): Cloudflare. Su contrato (DPA) va incluido en las condiciones del plan
      gratuito; guardar una copia. Los pedidos se guardan en la UE (`jurisdiction('eu')`) y la política ya nombra a
      Cloudflare y su adhesión al Marco de Privacidad de Datos UE-EE. UU.: comprobar que sigue en vigor.
- [ ] Apuntar «pedidos online» y «teléfonos bloqueados» en el registro de actividades (art. 30).
- [ ] Decidir cuánto se guarda la ficha de cliente en el TPV y cómo se borra si alguien lo pide: hoy el TPV no
      tiene un botón para borrarla.
- [ ] Alérgenos de los productos que no los tienen puestos (alitas, tarrina, combos y bebidas): la web dice que
      pregunten.
