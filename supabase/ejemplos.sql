-- VIVA CAFÉ · Pedidos de ejemplo para probar la página de seguimiento (OPCIONAL).
-- Ejecutar después de delivery.sql. No entran al panel, a Finanzas ni a Rewards.
-- Ábrelos con: pedido.html?c=DEMQ2222  (y los demás códigos de abajo).

insert into public.viva_pedidos
  (code, number, mode, name, phone, address, lat, lng, distance_km, items, product_total, delivery_fee, total,
   pay_method, pay_when, pay_status, state, created_at, preparing_at, on_way_at, delivered_at, imported)
values
  ('DEMQ2222', 901, 'Delivery', 'Cliente Ejemplo', '900000000', 'Dirección de ejemplo 123', -12.05, -77.04, 1.2,
   '[{"productId":1,"name":"Capuccino","qty":2,"price":9.5}]', 19, 5, 24,
   'yape', 'antes', 'pendiente', 'received', now(), null, null, null, true),
  ('DEMQ3333', 902, 'Delivery', 'Cliente Ejemplo', '900000000', 'Dirección de ejemplo 123', -12.05, -77.04, 1.2,
   '[{"productId":1,"name":"Capuccino","qty":1,"price":9.5}]', 9.5, 5, 14.5,
   'yape', 'antes', 'verificado', 'preparing', now() - interval '15 minutes', now() - interval '9 minutes', null, null, true),
  ('DEMQ4444', 903, 'Delivery', 'Cliente Ejemplo', '900000000', 'Dirección de ejemplo 123', -12.05, -77.04, 1.2,
   '[{"productId":1,"name":"Capuccino","qty":3,"price":9.5}]', 28.5, 5, 33.5,
   'transferencia', 'al_recibir', 'pendiente', 'on_way', now() - interval '40 minutes', now() - interval '30 minutes',
   now() - interval '5 minutes', null, true),
  ('DEMQ5555', 904, 'Delivery', 'Cliente Ejemplo', '900000000', 'Dirección de ejemplo 123', -12.05, -77.04, 1.2,
   '[{"productId":1,"name":"Capuccino","qty":1,"price":9.5}]', 9.5, 5, 14.5,
   'yape', 'antes', 'verificado', 'delivered', now() - interval '2 hours', now() - interval '110 minutes',
   now() - interval '90 minutes', now() - interval '70 minutes', true)
on conflict (code) do nothing;

-- Para ver el cambio en vivo, deja abierto DEMQ3333 y ejecuta:
--   update public.viva_pedidos set state = 'on_way' where code = 'DEMQ3333';

-- Para borrar los ejemplos:
--   delete from public.viva_pedidos where code in ('DEMQ2222', 'DEMQ3333', 'DEMQ4444', 'DEMQ5555');
