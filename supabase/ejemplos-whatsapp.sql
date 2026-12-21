-- VIVA CAFÉ · Chat de ejemplo para ver la sección «WhatsApp» del panel (OPCIONAL).
-- Ejecutar después de whatsapp.sql. No envía nada: el último mensaje es de hace 2 días,
-- fuera de la ventana de 24 horas, así que el panel no deja responder a este número.

insert into public.viva_wa_contactos (telefono, nombre, ultimo_entrante, humano, humano_desde, no_leidos, ultimo_mensaje)
values ('51900000000', 'Cliente Ejemplo', now() - interval '2 days', true, now() - interval '2 days', 0,
        now() - interval '2 days')
on conflict (telefono) do nothing;

insert into public.viva_wa_mensajes (telefono, entrante, texto, botones, estado, autor, wa_id, creado, enviado)
select v.telefono, v.entrante, v.texto, v.botones::jsonb, v.estado, v.autor, v.wa_id, now() - interval '2 days' + v.minuto, null
from (values
  ('51900000000', true, 'hola', null, 'recibido', 'cliente', 'ejemplo-1', interval '0 min'),
  ('51900000000', false, '¡Hola, Cliente! Soy el asistente de VIVA CAFÉ ☕ ¿Qué quieres hacer?',
   '[{"id":"pedir","titulo":"Hacer pedido"},{"id":"ver","titulo":"Ver mi pedido"},{"id":"persona","titulo":"Hablar con persona"}]',
   'omitido', 'bot', 'ejemplo-2', interval '1 min'),
  ('51900000000', true, 'Hablar con persona', null, 'recibido', 'cliente', 'ejemplo-3', interval '2 min'),
  ('51900000000', true, '¿Tienen opciones sin azúcar?', null, 'recibido', 'cliente', 'ejemplo-4', interval '3 min')
) as v (telefono, entrante, texto, botones, estado, autor, wa_id, minuto)
on conflict (wa_id) do nothing;

-- Para borrarlo:
-- delete from public.viva_wa_mensajes where telefono = '51900000000';
-- delete from public.viva_wa_contactos where telefono = '51900000000';
