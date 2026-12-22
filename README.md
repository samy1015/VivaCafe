# VIVA CAFÉ

Panel de gestión de la cafetería y página de pedidos para clientes. Es HTML, CSS y JavaScript sin framework ni compilación; los datos y las cuentas están en Supabase.

| Página | Para quién |
|---|---|
| `index.html` | Equipo del café, con usuario y contraseña |
| `pedir.html` | Clientes: carta y formulario (`?mesa=4` para una mesa) |
| `pedido.html` | Clientes: seguimiento de un pedido con su código |
| `repartidor.html` | Motorizado: enlace privado por pedido |
| `privacidad.html` | Política de privacidad (la pide Meta para el bot) |
| `display.html` | Pantalla del local |

## Instalar

1. Crea un proyecto gratuito en [Supabase](https://supabase.com).
2. En **SQL Editor**, ejecuta en este orden los archivos de `supabase/`:
   1. `schema.sql`
   2. `usuarios.sql` (al final explica cómo crear el primer Gerente)
   3. `pedidos-clientes.sql`
   4. `delivery.sql`
   5. `gps.sql`
   6. `whatsapp.sql` (bot de WhatsApp; opcional)
3. En **Authentication → Sign In / Providers → Email**, desactiva «Confirm email».
4. Copia `js/config.example.js` como `js/config.js` y pon la URL y la clave **publicable** del proyecto. Nunca uses la clave secreta ni `service_role`: ese archivo es público.
5. Entra al panel como Gerente y abre **Pedidos → Delivery y cobros** para marcar el café en el mapa, poner los precios por distancia y las cuentas de cobro.

Para probar en tu computadora, desde la carpeta del proyecto:

```
python3 -m http.server 8000
```

y abre `http://localhost:8000`.

## Publicar en Cloudflare Pages

1. En Cloudflare, entra a **Workers & Pages → Create → Pages → Connect to Git** y elige el repositorio.
2. Framework: **None**. Comando de compilación: vacío. Carpeta de salida: `/`.
3. Cada `git push` a `main` publica los cambios.

El archivo `_redirects` hace que `/pedido/CODIGO` abra el seguimiento. En GitHub Pages y en local se usa `pedido.html?c=CODIGO`.

## Cómo funciona un pedido

1. El cliente envía el pedido. La base de datos calcula precios, envío y total, y le da un código de 8 caracteres.
2. El panel lo pasa a Pedidos mientras esté abierto en algún equipo.
3. Si el cliente eligió pagar antes, el pedido no se puede preparar hasta que el Gerente o el Supervisor verifiquen el pago.
4. Cada cambio de estado aparece en vivo en la página del cliente.
5. Con el pedido listo, el Gerente o el Supervisor tocan «Enviar» y eligen quién lo lleva:
   - **Motorizado propio:** recibe un enlace privado, toca «Iniciar ruta» y el cliente ve su recorrido en el mapa. La página debe quedar abierta y con la pantalla encendida.
   - **inDrive, PedidosYa u otra app:** se pega el enlace de seguimiento y el cliente lo abre desde su página.

## Datos y seguridad

- El público no lee ninguna tabla de pedidos: usa funciones que solo devuelven el pedido de ese código, sin celular ni dirección. El punto de entrega solo aparece en el mapa mientras el pedido está en camino.
- El enlace del motorizado solo muestra ese pedido. Su ubicación se acepta con la ruta iniciada y se borra al entregar o cancelar.
- Las capturas de pago solo se ven con sesión y se borran a los 90 días.
- Solo el Gerente cambia las cuentas de cobro.
- Los secretos del bot de WhatsApp van en Supabase → Edge Functions → Secrets, nunca en el código. `.env.example` lista sus nombres.

## Bot de WhatsApp

Con la API oficial de Meta y la función de Supabase `supabase/functions/whatsapp/index.ts`. Responde con una lista de opciones (sin IA), muestra la carta con precios en el chat, manda el enlace para pedir y el del seguimiento, avisa los cambios del pedido y pasa el chat a una persona cuando el cliente lo pide. Gerente y Supervisor responden desde **WhatsApp** en el panel.

Solo escribe dentro de las 24 horas desde el último mensaje del cliente y se detiene al llegar al límite del mes, para no salir de lo gratuito.

Instalación paso a paso: [docs/guia-whatsapp.md](docs/guia-whatsapp.md).

## Datos de ejemplo

`supabase/ejemplos.sql` crea cuatro pedidos ficticios para probar el seguimiento, por ejemplo `pedido.html?c=DEMQ3333`. No entran al panel ni a Finanzas, y el archivo explica cómo borrarlos.

`supabase/ejemplos-whatsapp.sql` crea un chat ficticio para ver la sección **WhatsApp** del panel sin conectar Meta. No envía nada.

## Librerías incluidas (`js/vendor/`)

Leaflet (BSD-2), supabase-js (MIT) y qrcode-generator (MIT). Mapas: © OpenStreetMap.
