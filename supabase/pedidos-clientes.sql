-- VIVA CAFÉ · Pedidos de clientes (por link o QR de mesa).
-- Ejecutar en Supabase → SQL Editor, DESPUÉS de schema.sql y usuarios.sql.
-- Se puede volver a ejecutar sin problema.
--
-- Cómo funciona:
--   · El cliente (sin cuenta) solo puede ver la carta pública y enviar pedidos.
--     No puede leer ni modificar nada más de la base de datos.
--   · Los precios los pone la base de datos a partir de la carta (el cliente no puede cambiarlos).
--   · El pedido queda en viva_web_orders hasta que la app del café lo toma y lo pasa a Pedidos.

create table if not exists public.viva_web_orders (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  order_data jsonb not null,
  claimed_at timestamptz,
  imported boolean not null default false
);
alter table public.viva_web_orders enable row level security;
-- Sin políticas: nadie accede a la tabla directamente, solo mediante las funciones de abajo.
revoke all on public.viva_web_orders from anon, authenticated;

-- Carta pública: solo productos activos y solo los datos que ve el cliente.
create or replace function public.viva_public_menu()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'categories',
    coalesce((select value from viva_store where key = 'viva_categoriesV3' and jsonb_typeof(value) = 'array'), '[]'::jsonb),
    'products',
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p -> 'id', 'name', p -> 'name', 'category', p -> 'category',
        'desc', p -> 'desc', 'price', p -> 'price', 'image', p -> 'image'))
      from viva_store s,
           jsonb_array_elements(case when jsonb_typeof(s.value) = 'array' then s.value else '[]'::jsonb end) p
      where s.key = 'viva_productsV3' and coalesce(p ->> 'active', 'true') <> 'false'
    ), '[]'::jsonb)
  );
$$;

-- El cliente envía su pedido: { mode, name, phone, address, note, table, items: [{ id, qty }] }.
create or replace function public.viva_place_order(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text := coalesce(p ->> 'mode', '');
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_phone text := btrim(coalesce(p ->> 'phone', ''));
  v_address text := btrim(coalesce(p ->> 'address', ''));
  v_note text := btrim(coalesce(p ->> 'note', ''));
  v_table text := btrim(coalesce(p ->> 'table', ''));
  menu jsonb;
  it jsonb;
  prod jsonb;
  q int;
  price numeric;
  items jsonb := '[]'::jsonb;
  total numeric := 0;
  new_id uuid;
begin
  if v_mode not in ('En local', 'Recojo', 'Delivery') then
    raise exception 'Elige cómo quieres recibir tu pedido.';
  end if;
  if v_mode = 'En local' and v_table = '' then
    raise exception 'Falta el número de mesa. Vuelve a escanear el QR de tu mesa.';
  end if;
  if v_mode <> 'En local' and char_length(v_name) < 2 then
    raise exception 'Escribe tu nombre.';
  end if;
  if v_mode <> 'En local' and v_phone !~ '^[0-9 +()-]{6,20}$' then
    raise exception 'Escribe un número de celular válido.';
  end if;
  if v_mode = 'Delivery' and char_length(v_address) < 5 then
    raise exception 'Escribe la dirección de entrega.';
  end if;
  if char_length(v_name) > 60 or char_length(v_phone) > 20 or char_length(v_address) > 200
     or char_length(v_note) > 300 or char_length(v_table) > 10 then
    raise exception 'Alguno de los datos es demasiado largo.';
  end if;
  if jsonb_typeof(p -> 'items') is distinct from 'array'
     or jsonb_array_length(p -> 'items') not between 1 and 40 then
    raise exception 'Tu pedido está vacío.';
  end if;
  -- Freno simple contra envíos masivos.
  if (select count(*) from viva_web_orders where created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'Estamos recibiendo muchos pedidos. Inténtalo en unos minutos.';
  end if;

  select value into menu from viva_store where key = 'viva_productsV3';
  if jsonb_typeof(menu) is distinct from 'array' then
    raise exception 'La carta no está disponible en este momento.';
  end if;

  for it in select * from jsonb_array_elements(p -> 'items') loop
    q := case when (it ->> 'qty') ~ '^[0-9]{1,3}$' then (it ->> 'qty')::int else 0 end;
    if q < 1 or q > 50 then
      raise exception 'Cantidad no válida.';
    end if;
    prod := null;
    select x into prod
      from jsonb_array_elements(menu) x
      where x ->> 'id' = it ->> 'id' and coalesce(x ->> 'active', 'true') <> 'false'
      limit 1;
    if prod is null then
      raise exception 'Un producto ya no está disponible. Actualiza la carta.';
    end if;
    price := case when (prod ->> 'price') ~ '^[0-9]+(\.[0-9]+)?$' then (prod ->> 'price')::numeric else 0 end;
    items := items || jsonb_build_array(jsonb_build_object(
      'productId', prod -> 'id', 'name', prod ->> 'name', 'qty', q, 'price', price));
    total := total + q * price;
  end loop;

  insert into viva_web_orders (order_data)
  values (jsonb_build_object(
    'mode', v_mode,
    'name', nullif(v_name, ''),
    'phone', nullif(v_phone, ''),
    'address', nullif(v_address, ''),
    'note', nullif(v_note, ''),
    'table', nullif(v_table, ''),
    'items', items,
    'productTotal', total))
  returning id into new_id;
  return new_id;
end;
$$;

-- El cliente consulta cómo va su pedido (número asignado y estado).
create or replace function public.viva_web_order_status(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select jsonb_build_object('number', o -> 'id', 'state', o ->> 'state')
       from viva_store s,
            jsonb_array_elements(case when jsonb_typeof(s.value) = 'array' then s.value else '[]'::jsonb end) o
       where s.key = 'viva_orders' and o ->> 'webId' = p_id::text
       limit 1),
    (select jsonb_build_object('state', 'pending') from viva_web_orders where id = p_id),
    jsonb_build_object('state', 'unknown')
  );
$$;

-- La app del café toma los pedidos nuevos. Si una pestaña los toma y no termina
-- (por ejemplo, se cerró), quedan libres otra vez al minuto.
create or replace function public.viva_claim_web_orders()
returns table (web_id uuid, created timestamptz, data jsonb)
language plpgsql
security definer
set search_path = public
as $$
begin
  if viva_my_role() is null then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return query
    update viva_web_orders w
       set claimed_at = now()
     where not w.imported and (w.claimed_at is null or w.claimed_at < now() - interval '1 minute')
    returning w.id, w.created_at, w.order_data;
end;
$$;

-- La app confirma que ya los pasó a Pedidos. De paso, limpia los de hace más de 30 días.
create or replace function public.viva_finish_web_orders(ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if viva_my_role() is null then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  update viva_web_orders set imported = true where id = any(ids);
  delete from viva_web_orders where imported and created_at < now() - interval '30 days';
end;
$$;

revoke execute on function public.viva_public_menu() from public;
revoke execute on function public.viva_place_order(jsonb) from public;
revoke execute on function public.viva_web_order_status(uuid) from public;
revoke execute on function public.viva_claim_web_orders() from public, anon;
revoke execute on function public.viva_finish_web_orders(uuid[]) from public, anon;
grant execute on function public.viva_public_menu() to anon, authenticated;
grant execute on function public.viva_place_order(jsonb) to anon, authenticated;
grant execute on function public.viva_web_order_status(uuid) to anon, authenticated;
grant execute on function public.viva_claim_web_orders() to authenticated;
grant execute on function public.viva_finish_web_orders(uuid[]) to authenticated;
