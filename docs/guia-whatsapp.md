# Bot de WhatsApp de VIVA CAFÉ: guía paso a paso

El bot usa la **API oficial de WhatsApp (Cloud API de Meta)** y el plan gratuito de Supabase. No usa IA ni escanea el QR de WhatsApp Web.

Meta cambia sus pantallas a menudo: si un botón tiene otro nombre, busca el más parecido.

## Qué hace

- Saluda con un botón **Ver opciones** que abre la lista: **Ver la carta**, **Hacer pedido**, **Ver mi pedido** y **Hablar con persona**.
- **Ver la carta** (o escribir «carta» o «menú») manda la carta actual del panel en un mensaje: por categoría, con precios y el enlace para pedir.
- **Hacer pedido** manda el enlace de la carta con el celular del cliente ya escrito.
- Al registrarse el pedido, le manda el enlace para seguirlo.
- Le avisa cuando el pedido se prepara, está listo, va en camino, se entrega o se cancela, y cuando su pago se confirma o se rechaza.
- **Hablar con persona** (o escribir «persona») calla al bot y el chat aparece en el panel, en **WhatsApp**, para el Gerente y el Supervisor. Si nadie lo atiende en 12 horas, el bot vuelve a responder.
- Si el cliente pidió con otro número, puede enviar su código de pedido al bot para recibir los avisos. La página del pedido tiene el botón **Recibir avisos por WhatsApp**, que abre el chat con el mensaje ya escrito.

## Cuánto cuesta: nada, con dos reglas

1. **Solo se escribe dentro de las 24 horas** desde el último mensaje del cliente. Fuera de ese plazo WhatsApp exige plantillas pagadas, así que el bot no envía y el panel no deja responder.
2. **Límite al mes.** Meta da 1000 mensajes de servicio gratis al mes por número. El panel muestra cuántos van y el bot deja de enviar al llegar al límite (lo puedes bajar en **WhatsApp → Ajustes**). Si no agregas un medio de pago en Meta, Meta tampoco cobra.

## Antes de empezar

- Un **número para el bot** que **no** esté usando la app de WhatsApp ni WhatsApp Business. Si quieres usar uno que ya la tiene, primero hay que borrar esa cuenta desde la app, y se pierden sus chats. Lo más seguro es un chip nuevo.
- Una cuenta de **Facebook** para entrar a Meta for Developers.
- Haber ejecutado `supabase/gps.sql` (etapas anteriores).

Puedes hacer todas las pruebas con el **número de prueba gratuito de Meta** (paso 2) y agregar el número real al final (paso 8).

---

## 1. Base de datos

En Supabase → **SQL Editor**, ejecuta `supabase/whatsapp.sql`.

Si después vuelves a ejecutar `delivery.sql`, ejecuta otra vez `gps.sql` y `whatsapp.sql`.

## 2. Crear la app en Meta

1. Entra a [developers.facebook.com](https://developers.facebook.com) e inicia sesión. Si es la primera vez, regístrate como desarrollador.
2. **Mis apps → Crear app**.
3. Ponle un nombre (por ejemplo «VIVA CAFÉ Bot») y tu correo.
4. En el caso de uso, elige **Conectar con clientes a través de WhatsApp**.
5. Elige o crea un **portafolio comercial** (cuenta de Meta Business) con el nombre del café.
6. Termina de crear la app.
7. En el menú de la app entra a **WhatsApp → Configuración de la API** (API Setup). Ahí verás:
   - Un **número de prueba** de Meta.
   - El **Identificador del número de teléfono** (Phone number ID). Cópialo: es `WHATSAPP_PHONE_NUMBER_ID`.
   - En **Para**, agrega tu celular personal y confírmalo con el código que llega. Con el número de prueba solo se puede escribir a números agregados aquí (hasta 5).

## 3. Clave secreta de la app

En la app: **Configuración de la app → Básica → Clave secreta de la app → Mostrar**. Cópiala: es `WHATSAPP_APP_SECRET`. Con ella la función comprueba que cada mensaje viene de Meta.

## 4. Token permanente

El token que aparece en «Configuración de la API» vence en 24 horas: sirve para probar, no para dejar el bot funcionando.

1. Entra a [business.facebook.com](https://business.facebook.com) → **Configuración** → **Usuarios → Usuarios del sistema → Agregar**. Nombre «bot», rol **Administrador**.
2. Con el usuario elegido: **Asignar activos** → la **app** (control total) y la **cuenta de WhatsApp** (control total).
3. **Generar token** → elige la app → caducidad **Nunca** → permisos `whatsapp_business_messaging` y `whatsapp_business_management` → **Generar**.
4. Cópialo y guárdalo en un lugar seguro: es `WHATSAPP_TOKEN`. Meta no lo vuelve a mostrar.

## 5. Inventa el token de verificación

Escribe una frase larga sin espacios, por ejemplo `viva-cafe-bot-7Hq2mZ9`. Es `WHATSAPP_VERIFY_TOKEN`; solo sirve para que Meta compruebe el webhook.

## 6. Función de Supabase

### 6.1 Secretos

Supabase → **Edge Functions → Secrets** → agrega los cuatro:

| Nombre | Valor |
|---|---|
| `WHATSAPP_TOKEN` | el del paso 4 |
| `WHATSAPP_PHONE_NUMBER_ID` | el del paso 2 |
| `WHATSAPP_VERIFY_TOKEN` | el del paso 5 |
| `WHATSAPP_APP_SECRET` | el del paso 3 |

No escribas estos valores en ningún archivo del proyecto: el repositorio es público. `.env.example` solo lista los nombres.

### 6.2 Publicar la función (sin instalar nada)

1. Supabase → **Edge Functions → Deploy a new function → Via Editor**.
2. Nombre: `whatsapp` (exacto, en minúsculas).
3. Borra el ejemplo y pega todo el archivo `supabase/functions/whatsapp/index.ts`.
4. **Deploy**.
5. En la función, entra a **Details** (o Settings) y **apaga «Verify JWT» / «Enforce JWT verification»**. Meta no envía sesión de Supabase; la función se protege con la firma de Meta.

La dirección de la función queda así: `https://TU-PROYECTO.supabase.co/functions/v1/whatsapp`.

Con la terminal de Supabase (opcional), lo mismo es:

```
supabase functions deploy whatsapp --no-verify-jwt
supabase secrets set --env-file .env
```

## 7. Conectar el webhook

1. En la app de Meta: **WhatsApp → Configuración** (Configuration).
2. **URL de devolución de llamada:** la dirección de la función (paso 6.2).
3. **Token de verificación:** el del paso 5.
4. **Verificar y guardar**. Si falla, revisa que la función tenga «Verify JWT» apagado y que el secreto `WHATSAPP_VERIFY_TOKEN` sea idéntico.
5. En **Campos del webhook**, suscríbete a **messages**.

### Probar

1. Abre el panel **desde la web publicada** (no desde tu computadora) como Gerente.
2. **WhatsApp → Ajustes**: escribe el número del bot con 51 delante y toca **Guardar**. Eso guarda la dirección de la web y de la función.
3. Desde tu celular (el que agregaste en «Para»), escribe «hola» al número de prueba.
4. Debe responder con el botón **Ver opciones**, y el chat aparece en el panel.

Si no responde: Supabase → **Edge Functions → whatsapp → Logs**. En el panel, cada mensaje que no salió muestra el motivo (por ejemplo «Token vencido»).

## 8. Pasar a uso real

1. **Política de privacidad:** en **Configuración de la app → Básica**, pon la dirección de `privacidad.html` de tu web (por ejemplo `https://tu-web/privacidad.html`). Revisa ese texto antes y ajústalo a tu café.
2. **Publica la app:** cambia el modo de **Desarrollo** a **Publicado / Live**. En modo desarrollo Meta no envía los mensajes de clientes reales.
3. **Agrega tu número real:** **WhatsApp → Configuración de la API → Agregar número de teléfono**. Pon el nombre visible (por ejemplo «VIVA CAFÉ»), y confirma el número con el código por SMS o llamada. Meta revisa el nombre visible.
4. Copia el **nuevo** identificador del número y reemplaza el secreto `WHATSAPP_PHONE_NUMBER_ID` en Supabase.
5. En el panel, **WhatsApp → Ajustes**, cambia el número del bot y guarda.

Meta puede pedir **verificar el negocio** para subir límites o mostrar el nombre. Para empezar no hace falta.

## Seguridad

- La función rechaza cualquier mensaje sin la firma de Meta.
- Sin firma, la función solo acepta la orden «envía lo que está en la cola». La cola solo la llena la base de datos, así que esa orden no permite enviar mensajes nuevos.
- Las tablas del bot no se leen desde la web. Solo el Gerente y el Supervisor ven los chats, con sesión.
- La clave de servidor de Supabase la pone Supabase dentro de la función: no está en la web ni en el repositorio.
- Los mensajes se borran a los 90 días.
