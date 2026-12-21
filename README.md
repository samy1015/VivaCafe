# VIVA CAFÉ

Panel de gestión de la cafetería y página de pedidos para clientes. Es HTML, CSS y JavaScript sin framework ni compilación; los datos y las cuentas están en Supabase.

| Página | Para quién |
|---|---|
| `index.html` | Equipo del café, con usuario y contraseña |
| `pedir.html` | Clientes: carta y formulario (`?mesa=4` para una mesa) |
| `pedido.html` | Clientes: seguimiento de un pedido con su código |
| `display.html` | Pantalla del local |

## Instalar

1. Crea un proyecto gratuito en [Supabase](https://supabase.com).
2. En **SQL Editor**, ejecuta en este orden los archivos de `supabase/`:
   1. `schema.sql`
   2. `usuarios.sql` (al final explica cómo crear el primer Gerente)
   3. `pedidos-clientes.sql`
   4. `delivery.sql`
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

## Datos y seguridad

- El público no lee ninguna tabla de pedidos: usa funciones que solo devuelven el pedido de ese código, sin celular, dirección ni ubicación.
- Las capturas de pago solo se ven con sesión y se borran a los 90 días.
- Solo el Gerente cambia las cuentas de cobro.
- `.env.example` lista los secretos del bot de WhatsApp (todavía no está hecho).

## Datos de ejemplo

`supabase/ejemplos.sql` crea cuatro pedidos ficticios para probar el seguimiento, por ejemplo `pedido.html?c=DEMQ3333`. No entran al panel ni a Finanzas, y el archivo explica cómo borrarlos.

## Librerías incluidas (`js/vendor/`)

Leaflet (BSD-2), supabase-js (MIT) y qrcode-generator (MIT). Mapas: © OpenStreetMap.
