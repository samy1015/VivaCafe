// VIVA CAFÉ · Función de Supabase «whatsapp» (Edge Function).
//
// Hace tres cosas:
//   GET  ?hub.mode=subscribe…  → Meta verifica el webhook (WHATSAPP_VERIFY_TOKEN).
//   POST con firma de Meta      → llega un mensaje: se guarda, el bot decide y se envía la respuesta.
//   POST {"procesar":true}      → la base de datos avisa que hay mensajes en la cola (avisos y
//                                 respuestas del panel). Solo envía lo que ya está en la cola.
//
// Secretos (Supabase → Edge Functions → Secrets), ver .env.example:
//   WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET
//   WHATSAPP_API_VERSION es opcional (por defecto v24.0).
// SUPABASE_URL y la clave de servidor las pone Supabase sola: no se escriben en ningún lado.
//
// Se publica con «Verify JWT» apagado: Meta no envía sesión de Supabase. Por eso cada mensaje
// de Meta se comprueba con la firma (WHATSAPP_APP_SECRET); sin firma válida se rechaza.

import { createClient } from 'npm:@supabase/supabase-js@2';

const env = (k: string) => Deno.env.get(k) ?? '';

function serverKey(): string {
  try {
    const keys = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}');
    if (keys.default) return keys.default;
  } catch {
    /* formato antiguo */
  }
  return env('SUPABASE_SERVICE_ROLE_KEY');
}

const db = createClient(env('SUPABASE_URL'), serverKey(), { auth: { persistSession: false } });
const GRAPH = `https://graph.facebook.com/${env('WHATSAPP_API_VERSION') || 'v24.0'}`;

// ---------- Firma de Meta ----------
async function validSignature(raw: string, header: string | null): Promise<boolean> {
  const secret = env('WHATSAPP_APP_SECRET');
  if (!secret || !header?.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  const expected = Array.from(mac, b => b.toString(16).padStart(2, '0')).join('');
  const given = header.slice(7).toLowerCase();
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

// ---------- Mensajes que llegan ----------
type Incoming = { id: string; from: string; name: string; text: string; button: string };

// deno-lint-ignore no-explicit-any
function readMessages(body: any): Incoming[] {
  const out: Incoming[] = [];
  for (const entry of body?.entry ?? [])
    for (const change of entry?.changes ?? []) {
      const value = change?.value ?? {};
      const names = new Map(
        // deno-lint-ignore no-explicit-any
        (value.contacts ?? []).map((c: any) => [c.wa_id, c.profile?.name ?? '']),
      );
      for (const m of value.messages ?? []) {
        const reply = m.interactive?.button_reply ?? m.interactive?.list_reply;
        const kinds: Record<string, string> = {
          image: '[imagen]',
          audio: '[audio]',
          video: '[video]',
          document: '[documento]',
          sticker: '[sticker]',
          location: '[ubicación]',
          contacts: '[contacto]',
        };
        out.push({
          id: String(m.id ?? ''),
          from: String(m.from ?? ''),
          name: String(names.get(m.from) ?? ''),
          text: String(
            m.text?.body ??
              reply?.title ??
              m.button?.text ??
              (m.image?.caption ? `[imagen] ${m.image.caption}` : (kinds[m.type] ?? '[mensaje]')),
          ),
          button: String(reply?.id ?? m.button?.payload ?? ''),
        });
      }
    }
  return out;
}

// ---------- Envío ----------
type Option = { id: string; titulo: string; descripcion?: string };
type Outgoing = {
  id: number;
  telefono: string;
  texto: string;
  // Botones sueltos (hasta 3) o una lista con un botón que abre hasta 10 opciones.
  botones: Option[] | { lista: string; opciones: Option[] } | null;
};

// deno-lint-ignore no-explicit-any
function interactive(m: Outgoing): any {
  const b = m.botones;
  if (Array.isArray(b) && b.length)
    return {
      type: 'button',
      body: { text: m.texto.slice(0, 1024) },
      action: {
        buttons: b
          .slice(0, 3)
          .map(o => ({ type: 'reply', reply: { id: o.id, title: o.titulo.slice(0, 20) } })),
      },
    };
  if (b && !Array.isArray(b) && b.opciones?.length)
    return {
      type: 'list',
      body: { text: m.texto.slice(0, 1024) },
      action: {
        button: b.lista.slice(0, 20),
        sections: [
          {
            title: 'VIVA CAFÉ',
            rows: b.opciones.slice(0, 10).map(o => ({
              id: o.id,
              title: o.titulo.slice(0, 24),
              ...(o.descripcion ? { description: o.descripcion.slice(0, 72) } : {}),
            })),
          },
        ],
      },
    };
  return null;
}

async function sendOne(m: Outgoing): Promise<{ waId?: string; error?: string }> {
  const token = env('WHATSAPP_TOKEN'),
    phoneId = env('WHATSAPP_PHONE_NUMBER_ID');
  if (!token || !phoneId) return { error: 'Faltan WHATSAPP_TOKEN o WHATSAPP_PHONE_NUMBER_ID en Supabase.' };
  const inter = interactive(m);
  const payload = inter
    ? { messaging_product: 'whatsapp', to: m.telefono, type: 'interactive', interactive: inter }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: m.telefono,
        type: 'text',
        text: { body: m.texto, preview_url: true },
      };
  try {
    const r = await fetch(`${GRAPH}/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok) return { waId: data?.messages?.[0]?.id ?? '' };
    return { error: data?.error?.message ?? `Meta respondió ${r.status}` };
  } catch (err) {
    return { error: `Sin conexión con Meta: ${(err as Error).message}` };
  }
}

// Envía todo lo que está en la cola (la base de datos ya filtró 24 horas y límite del mes).
async function processQueue() {
  for (let round = 0; round < 5; round++) {
    const { data, error } = await db.rpc('viva_wa_por_enviar');
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Outgoing[];
    if (!rows.length) return;
    for (const m of rows) {
      const res = await sendOne(m);
      await db.rpc('viva_wa_resultado', {
        p_id: m.id,
        p_wa_id: res.waId ?? null,
        p_error: res.error ?? null,
      });
    }
  }
}

// ---------- Servidor ----------
Deno.serve(async req => {
  const url = new URL(req.url);

  if (req.method === 'GET') {
    const ok =
      url.searchParams.get('hub.mode') === 'subscribe' &&
      env('WHATSAPP_VERIFY_TOKEN') !== '' &&
      url.searchParams.get('hub.verify_token') === env('WHATSAPP_VERIFY_TOKEN');
    return ok
      ? new Response(url.searchParams.get('hub.challenge') ?? '', { status: 200 })
      : new Response('No autorizado', { status: 403 });
  }
  if (req.method !== 'POST') return new Response('Método no permitido', { status: 405 });

  const raw = await req.text();
  const signature = req.headers.get('x-hub-signature-256');
  try {
    if (signature) {
      if (!(await validSignature(raw, signature))) return new Response('Firma no válida', { status: 401 });
      for (const m of readMessages(JSON.parse(raw))) {
        const { error } = await db.rpc('viva_wa_recibir', { p: m });
        // Con error, Meta lo reintenta más tarde; el id del mensaje evita guardarlo dos veces.
        if (error) {
          console.error('viva_wa_recibir', error.message);
          return new Response('error', { status: 500 });
        }
      }
      // Los avisos de entregado/leído de Meta no se guardan.
      try {
        await processQueue();
      } catch (err) {
        console.error(err); // lo que quedó en la cola sale con el próximo mensaje o aviso
      }
      return new Response('ok');
    }
    // Sin firma solo se acepta el aviso de la base de datos: envía lo que ya está en la cola.
    if (JSON.parse(raw || '{}')?.procesar === true) {
      await processQueue();
      return new Response('ok');
    }
    return new Response('No autorizado', { status: 401 });
  } catch (err) {
    console.error(err);
    // Con 200 Meta no reintenta en bucle; el error queda en los registros de la función.
    return new Response('error', { status: signature ? 200 : 500 });
  }
});
