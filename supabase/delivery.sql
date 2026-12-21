-- VIVA CAFÉ · Etapa 1 de delivery: pedidos con código, envío por distancia, pagos y seguimiento.
-- Ejecutar en Supabase → SQL Editor, DESPUÉS de schema.sql, usuarios.sql y pedidos-clientes.sql.
-- Se puede volver a ejecutar sin perder datos.
--
-- Reglas de acceso:
--   · Nadie lee las tablas directamente: todo pasa por las funciones de este archivo.
--   · El cliente solo puede crear un pedido y ver o pagar el suyo, con su código.
--   · Los precios, el envío y el total los calcula la base de datos.
--   · Los datos de cobro (Yape y cuenta) solo los cambia el Gerente.

-- ---------- Tablas ----------
create table if not exists public.viva_pedidos (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  number bigint,                       -- número que le da el panel (#12)
  mode text not null check (mode in ('En local', 'Recojo', 'Delivery')),
  table_no text,
  name text,
  phone text,
  address text,
  reference text,
  lat double precision,
  lng double precision,
  distance_km numeric,
  note text,
  items jsonb not null,
  product_total numeric not null default 0,
  delivery_fee numeric not null default 0,
  total numeric not null default 0,
  pay_method text check (pay_method in ('yape', 'transferencia')),
  pay_when text check (pay_when in ('antes', 'al_recibir')),
  pay_status text not null default 'pendiente'
    check (pay_status in ('pendiente', 'en_revision', 'verificado', 'rechazado')),
  state text not null default 'received'
    check (state in ('received', 'preparing', 'ready', 'on_way', 'delivered', 'cancelled')),
  -- Reparto (se usa desde la etapa 2)
  delivery_type text check (delivery_type in ('propio', 'externo')),
  courier_name text,
  courier_plate text,
  external_url text check (external_url is null or external_url ~ '^https://'),
  -- Fecha de cada cambio de estado
  created_at timestamptz not null default now(),
  preparing_at timestamptz,
  ready_at timestamptz,
  on_way_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  -- Paso al panel
  claimed_at timestamptz,
  imported boolean not null default false
);
create index if not exists viva_pedidos_created_idx on public.viva_pedidos (created_at);
create index if not exists viva_pedidos_updated_idx on public.viva_pedidos (updated_at);

create table if not exists public.viva_comprobantes (
  pedido_id uuid primary key references public.viva_pedidos (id) on delete cascade,
  image text not null check (length(image) <= 500000),
  created_at timestamptz not null default now()
);

create table if not exists public.viva_delivery_config (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.viva_pedidos enable row level security;
alter table public.viva_comprobantes enable row level security;
alter table public.viva_delivery_config enable row level security;
revoke all on public.viva_pedidos, public.viva_comprobantes, public.viva_delivery_config from anon, authenticated;

-- ---------- Ayudas internas ----------
-- Código de 8 caracteres sin letras confusas (0/O, 1/I/L): unas 850 mil millones de combinaciones.
create or replace function public.viva_nuevo_codigo()
returns text
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  v_letters constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_hex text;
  v_code text;
begin
  loop
    v_hex := encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex');
    v_code := '';
    for i in 0..7 loop
      v_code := v_code
        || substr(v_letters, 1 + (('x' || substr(v_hex, 1 + i * 7, 7))::bit(28)::int % 31), 1);
    end loop;
    exit when not exists (select 1 from viva_pedidos where code = v_code);
  end loop;
  return v_code;
end;
$$;

-- Distancia en línea recta (km, 2 decimales). js/mapa.js usa la misma fórmula.
create or replace function public.viva_distancia_km(
  lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns numeric
language sql
immutable
as $$
  select round((2 * 6371 * asin(least(1, sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
  ))))::numeric, 2);
$$;

-- Anota la hora de cada cambio de estado y avisa en vivo a la página de ese pedido.
-- El aviso no lleva datos: solo le dice a la página que vuelva a consultar.
create or replace function public.viva_pedidos_antes()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := clock_timestamp();
  if new.state is distinct from old.state then
    case new.state
      when 'preparing' then new.preparing_at := now();
      when 'ready' then new.ready_at := now();
      when 'on_way' then new.on_way_at := now();
      when 'delivered' then new.delivered_at := now();
      when 'cancelled' then new.cancelled_at := now();
      else null;
    end case;
  end if;
  return new;
end;
$$;
drop trigger if exists viva_pedidos_antes on public.viva_pedidos;
create trigger viva_pedidos_antes before update on public.viva_pedidos
for each row execute function public.viva_pedidos_antes();

create or replace function public.viva_pedidos_avisar()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  begin
    perform realtime.send('{}'::jsonb, 'cambio', 'pedido:' || new.code, false);
  exception when others then
    null; -- sin Realtime la página igual consulta cada cierto tiempo
  end;
  return null;
end;
$$;
drop trigger if exists viva_pedidos_avisar on public.viva_pedidos;
create trigger viva_pedidos_avisar after update on public.viva_pedidos
for each row execute function public.viva_pedidos_avisar();

-- Cuando el panel guarda sus pedidos, pasa los cambios (estado, número, envío, productos)
-- a viva_pedidos. Solo mira los que cambiaron y nunca impide que el panel guarde.
create or replace function public.viva_sincronizar_pedidos()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_old jsonb := '[]'::jsonb;
begin
  if new.key <> 'viva_orders' or jsonb_typeof(new.value) <> 'array' then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    if jsonb_typeof(old.value) = 'array' then
      v_old := old.value;
    end if;
  end if;
  for r in
    with n as (select value v, value ->> 'webId' w from jsonb_array_elements(new.value)),
         o as (select value v, value ->> 'webId' w from jsonb_array_elements(v_old))
    select n.w, n.v, o.v as antes
      from n left join o on o.w = n.w
     where n.w ~* '^[0-9a-f-]{36}$' and (o.v is null or o.v is distinct from n.v)
  loop
    begin
      update viva_pedidos p
         set number = (r.v ->> 'id')::bigint,
             items = coalesce(r.v -> 'items', p.items),
             product_total = coalesce((r.v ->> 'productTotal')::numeric, p.product_total),
             delivery_fee = coalesce((r.v ->> 'deliveryFee')::numeric, p.delivery_fee),
             total = coalesce((r.v ->> 'total')::numeric, p.total),
             -- El estado solo se pasa si el panel lo cambió: así no pisa uno más reciente.
             state = case
               when r.antes is null or r.antes ->> 'state' is distinct from r.v ->> 'state'
                 then coalesce(r.v ->> 'state', p.state)
               else p.state end
       where p.id = r.w::uuid;
    exception when others then
      raise warning 'viva_sincronizar_pedidos %: %', r.w, sqlerrm;
    end;
  end loop;
  return null;
end;
$$;
drop trigger if exists viva_sincronizar_pedidos on public.viva_store;
create trigger viva_sincronizar_pedidos after insert or update on public.viva_store
for each row when (new.key = 'viva_orders') execute function public.viva_sincronizar_pedidos();

-- ---------- Para el cliente (sin cuenta) ----------
-- Lo que necesita el formulario. No incluye números de cuenta.
create or replace function public.viva_config_publica()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'delivery', case when (c.data ->> 'active') = 'true'
                      and jsonb_array_length(coalesce(c.data -> 'tiers', '[]'::jsonb)) > 0
      then jsonb_build_object('lat', c.data -> 'lat', 'lng', c.data -> 'lng', 'tiers', c.data -> 'tiers') end,
    'methods', (select coalesce(jsonb_agg(m), '[]'::jsonb) from (
        select 'yape' m where coalesce(c.data #>> '{yape,number}', '') <> ''
        union all
        select 'transferencia' where coalesce(c.data #>> '{bank,account}', '') <> '') x))
  from (select coalesce((select data from viva_delivery_config where id = 1), '{}'::jsonb) data) c;
$$;

-- p: { mode, table, name, phone, address, reference, lat, lng, note, payMethod, payWhen, total,
--      items: [{ id, qty }] }. Devuelve el código del pedido.
create or replace function public.viva_crear_pedido(p jsonb)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mode text := coalesce(p ->> 'mode', '');
  v_table text := btrim(coalesce(p ->> 'table', ''));
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_phone text := btrim(coalesce(p ->> 'phone', ''));
  v_address text := btrim(coalesce(p ->> 'address', ''));
  v_reference text := btrim(coalesce(p ->> 'reference', ''));
  v_note text := btrim(coalesce(p ->> 'note', ''));
  v_method text := nullif(p ->> 'payMethod', '');
  v_when text := nullif(p ->> 'payWhen', '');
  v_config jsonb := viva_config_publica();
  v_lat double precision;
  v_lng double precision;
  v_km numeric;
  v_fee numeric := 0;
  v_menu jsonb;
  v_item jsonb;
  v_product jsonb;
  v_qty int;
  v_price numeric;
  v_items jsonb := '[]'::jsonb;
  v_products numeric := 0;
  v_code text;
begin
  if v_mode not in ('En local', 'Recojo', 'Delivery') then
    raise exception 'Elige cómo quieres recibir tu pedido.';
  end if;
  if char_length(v_name) > 60 or char_length(v_phone) > 20 or char_length(v_address) > 200
     or char_length(v_reference) > 200 or char_length(v_note) > 300 or char_length(v_table) > 10 then
    raise exception 'Alguno de los datos es demasiado largo.';
  end if;

  if v_mode = 'En local' then
    if v_table = '' then
      raise exception 'Falta el número de mesa. Vuelve a escanear el QR de tu mesa.';
    end if;
    v_method := null;
    v_when := null;
  else
    v_table := '';
    if char_length(v_name) < 2 then
      raise exception 'Escribe tu nombre.';
    end if;
    if v_phone !~ '^[0-9 +()-]{6,20}$' then
      raise exception 'Escribe un número de celular válido.';
    end if;
    if jsonb_array_length(v_config -> 'methods') = 0 then
      v_method := null; -- aún no hay cuentas configuradas: se coordina al recibir
      v_when := 'al_recibir';
    elsif v_method is null or not (v_config -> 'methods') ? v_method then
      raise exception 'Elige cómo vas a pagar.';
    elsif v_when is null or v_when not in ('antes', 'al_recibir') then
      raise exception 'Elige si pagas ahora o al recibir.';
    end if;
  end if;

  if v_mode = 'Delivery' then
    if jsonb_typeof(v_config -> 'delivery') is distinct from 'object' then
      raise exception 'Por ahora no tenemos delivery. Puedes elegir recojo en el local.';
    end if;
    if char_length(v_address) < 5 then
      raise exception 'Escribe la dirección de entrega.';
    end if;
    if jsonb_typeof(p -> 'lat') is distinct from 'number' or jsonb_typeof(p -> 'lng') is distinct from 'number' then
      raise exception 'Marca en el mapa el punto de entrega.';
    end if;
    v_lat := (p ->> 'lat')::double precision;
    v_lng := (p ->> 'lng')::double precision;
    if abs(v_lat) > 90 or abs(v_lng) > 180 then
      raise exception 'Marca en el mapa el punto de entrega.';
    end if;
    v_km := viva_distancia_km((v_config #>> '{delivery,lat}')::double precision,
                              (v_config #>> '{delivery,lng}')::double precision, v_lat, v_lng);
    select (t ->> 'price')::numeric into v_fee
      from jsonb_array_elements(v_config #> '{delivery,tiers}') t
     where (t ->> 'km')::numeric >= v_km
     order by (t ->> 'km')::numeric
     limit 1;
    if v_fee is null then
      raise exception 'Tu ubicación está fuera de nuestra zona de delivery. Puedes elegir recojo en el local.';
    end if;
  else
    v_address := '';
    v_reference := '';
  end if;

  if jsonb_typeof(p -> 'items') is distinct from 'array' then
    raise exception 'Tu pedido está vacío.';
  end if;
  if jsonb_array_length(p -> 'items') not between 1 and 40 then
    raise exception 'Tu pedido está vacío.';
  end if;
  -- Freno simple contra envíos masivos.
  if (select count(*) from viva_pedidos where created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'Estamos recibiendo muchos pedidos. Inténtalo en unos minutos.';
  end if;

  select value into v_menu from viva_store where key = 'viva_productsV3';
  if jsonb_typeof(v_menu) is distinct from 'array' then
    raise exception 'La carta no está disponible en este momento.';
  end if;
  for v_item in select * from jsonb_array_elements(p -> 'items') loop
    v_qty := case when (v_item ->> 'qty') ~ '^[0-9]{1,3}$' then (v_item ->> 'qty')::int else 0 end;
    if v_qty < 1 or v_qty > 50 then
      raise exception 'Cantidad no válida.';
    end if;
    v_product := null;
    select x into v_product
      from jsonb_array_elements(v_menu) x
     where x ->> 'id' = v_item ->> 'id' and coalesce(x ->> 'active', 'true') <> 'false'
     limit 1;
    if v_product is null then
      raise exception 'Un producto ya no está disponible. Actualiza la carta.';
    end if;
    v_price := case when (v_product ->> 'price') ~ '^[0-9]+(\.[0-9]+)?$'
      then (v_product ->> 'price')::numeric else 0 end;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'productId', v_product -> 'id', 'name', v_product ->> 'name', 'qty', v_qty, 'price', v_price));
    v_products := v_products + v_qty * v_price;
  end loop;

  -- Si un precio o el envío cambió mientras pedía, se le avisa antes de cobrarle otro monto.
  if jsonb_typeof(p -> 'total') = 'number' and abs((p ->> 'total')::numeric - (v_products + v_fee)) > 0.009 then
    raise exception 'Los precios cambiaron. Revisa el nuevo total y vuelve a enviar.';
  end if;

  v_code := viva_nuevo_codigo();
  insert into viva_pedidos (code, mode, table_no, name, phone, address, reference, lat, lng, distance_km, note,
                            items, product_total, delivery_fee, total, pay_method, pay_when)
  values (v_code, v_mode, nullif(v_table, ''), nullif(v_name, ''),
          case when v_mode = 'En local' then null else v_phone end,
          nullif(v_address, ''), nullif(v_reference, ''), v_lat, v_lng, v_km, nullif(v_note, ''),
          v_items, v_products, v_fee, v_products + v_fee, v_method, v_when);
  return v_code;
end;
$$;

-- Lo que ve quien tiene el código. No devuelve celular, dirección ni ubicación.
create or replace function public.viva_ver_pedido(p_code text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'code', p.code, 'number', p.number, 'state', p.state, 'mode', p.mode, 'table', p.table_no,
    'firstName', split_part(coalesce(p.name, ''), ' ', 1),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i -> 'name', 'qty', i -> 'qty', 'price', i -> 'price')), '[]'::jsonb)
                from jsonb_array_elements(p.items) i),
    'productTotal', p.product_total, 'deliveryFee', p.delivery_fee, 'total', p.total,
    'times', jsonb_build_object('received', p.created_at, 'preparing', p.preparing_at, 'ready', p.ready_at,
                                'on_way', p.on_way_at, 'delivered', p.delivered_at, 'cancelled', p.cancelled_at),
    'pay', case when p.pay_method is not null then jsonb_build_object(
      'method', p.pay_method, 'when', p.pay_when, 'status', p.pay_status,
      -- Los datos de cobro solo aparecen mientras falta pagar.
      'account', case when p.pay_status <> 'verificado' and p.state <> 'cancelled' then
        (select case p.pay_method when 'yape' then c.data -> 'yape' else c.data -> 'bank' end
           from viva_delivery_config c where c.id = 1) end) end)
  from viva_pedidos p
  where p.code = upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
$$;

create or replace function public.viva_subir_comprobante(p_code text, p_image text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_status text;
begin
  select id, pay_status into v_id, v_status from viva_pedidos
   where code = upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'))
     and pay_method is not null and state <> 'cancelled'
   for update;
  if v_id is null then
    raise exception 'No encontramos este pedido.';
  end if;
  if v_status = 'verificado' then
    raise exception 'Tu pago ya fue verificado.';
  end if;
  if p_image is null or length(p_image) > 500000
     or p_image !~ '^data:image/(jpeg|webp);base64,[A-Za-z0-9+/]+=*$' then
    raise exception 'La imagen no es válida o es demasiado grande.';
  end if;
  insert into viva_comprobantes (pedido_id, image) values (v_id, p_image)
  on conflict (pedido_id) do update set image = excluded.image, created_at = now();
  update viva_pedidos set pay_status = 'en_revision' where id = v_id;
end;
$$;

-- ---------- Para el panel (con sesión) ----------
create or replace function public.viva_exigir_rango(p_roles text[] default array['gerente', 'supervisor', 'vendedor'])
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not coalesce(viva_my_role() = any (p_roles), false) then
    raise exception 'Tu usuario no tiene permiso para esto.' using errcode = '42501';
  end if;
end;
$$;

-- Toma los pedidos nuevos. Si una pestaña no termina, quedan libres otra vez al minuto.
create or replace function public.viva_tomar_pedidos()
returns table (web_id uuid, created timestamptz, data jsonb)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform viva_exigir_rango();
  return query
    update viva_pedidos p
       set claimed_at = now()
     where not p.imported and (p.claimed_at is null or p.claimed_at < now() - interval '1 minute')
    returning p.id, p.created_at, jsonb_build_object(
      'code', p.code, 'mode', p.mode, 'table', p.table_no, 'name', p.name, 'phone', p.phone,
      'address', p.address, 'reference', p.reference, 'lat', p.lat, 'lng', p.lng,
      'distanceKm', p.distance_km, 'note', p.note, 'items', p.items, 'deliveryFee', p.delivery_fee,
      'payMethod', p.pay_method, 'payWhen', p.pay_when, 'payStatus', p.pay_status);
end;
$$;

create or replace function public.viva_terminar_pedidos(ids uuid[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform viva_exigir_rango();
  update viva_pedidos set imported = true where id = any (ids);
  -- Las capturas de pago se borran a los 90 días para no llenar el plan gratuito.
  delete from viva_comprobantes where created_at < now() - interval '90 days';
end;
$$;

-- Pagos que cambiaron desde la última consulta del panel.
create or replace function public.viva_cambios_pagos(p_desde timestamptz default null)
returns table (web_id uuid, pay_status text, has_proof boolean, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform viva_exigir_rango();
  return query
    select p.id, p.pay_status, exists (select 1 from viva_comprobantes c where c.pedido_id = p.id), p.updated_at
      from viva_pedidos p
     where p.pay_method is not null and p.updated_at > coalesce(p_desde, now() - interval '3 days')
     order by p.updated_at
     limit 500;
end;
$$;

create or replace function public.viva_ver_comprobante(p_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform viva_exigir_rango();
  return (select image from viva_comprobantes where pedido_id = p_id);
end;
$$;

create or replace function public.viva_revisar_pago(p_id uuid, p_ok boolean)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text := case when p_ok then 'verificado' else 'rechazado' end;
begin
  perform viva_exigir_rango(array['gerente', 'supervisor']);
  update viva_pedidos set pay_status = v_status where id = p_id;
  if not found then
    raise exception 'No encontramos este pedido.';
  end if;
  return v_status;
end;
$$;

create or replace function public.viva_config_panel()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform viva_exigir_rango(array['gerente']);
  return coalesce((select data from viva_delivery_config where id = 1), '{}'::jsonb);
end;
$$;

create or replace function public.viva_guardar_config(p jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tiers jsonb;
begin
  perform viva_exigir_rango(array['gerente']);
  if jsonb_typeof(p -> 'tiers') is distinct from 'array' then
    raise exception 'Revisa los precios por distancia.';
  end if;
  if exists (select 1 from jsonb_array_elements(p -> 'tiers') t
              where jsonb_typeof(t -> 'km') is distinct from 'number'
                 or jsonb_typeof(t -> 'price') is distinct from 'number') then
    raise exception 'Revisa los precios por distancia.';
  end if;
  if exists (select 1 from jsonb_array_elements(p -> 'tiers') t
              where (t ->> 'km')::numeric <= 0 or (t ->> 'price')::numeric < 0) then
    raise exception 'Revisa los precios por distancia.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('km', t -> 'km', 'price', t -> 'price')
                            order by (t ->> 'km')::numeric), '[]'::jsonb)
    into v_tiers from jsonb_array_elements(p -> 'tiers') t;
  if (p ->> 'active') = 'true' and (jsonb_array_length(v_tiers) = 0
     or jsonb_typeof(p -> 'lat') is distinct from 'number'
     or jsonb_typeof(p -> 'lng') is distinct from 'number') then
    raise exception 'Para activar el delivery marca el café en el mapa y agrega al menos un precio.';
  end if;
  insert into viva_delivery_config (id, data, updated_at)
  values (1, jsonb_build_object(
    'active', coalesce((p ->> 'active') = 'true', false), 'lat', p -> 'lat', 'lng', p -> 'lng', 'tiers', v_tiers,
    'yape', jsonb_build_object('number', left(btrim(coalesce(p #>> '{yape,number}', '')), 20),
                               'name', left(btrim(coalesce(p #>> '{yape,name}', '')), 80)),
    'bank', jsonb_build_object('bank', left(btrim(coalesce(p #>> '{bank,bank}', '')), 40),
                               'account', left(btrim(coalesce(p #>> '{bank,account}', '')), 40),
                               'cci', left(btrim(coalesce(p #>> '{bank,cci}', '')), 40),
                               'name', left(btrim(coalesce(p #>> '{bank,name}', '')), 80))), now())
  on conflict (id) do update set data = excluded.data, updated_at = now();
end;
$$;

-- ---------- Quién puede usar cada función ----------
do $$
declare
  f text;
begin
  foreach f in array array[
    'viva_nuevo_codigo()', 'viva_distancia_km(double precision, double precision, double precision, double precision)',
    'viva_exigir_rango(text[])', 'viva_pedidos_antes()', 'viva_pedidos_avisar()', 'viva_sincronizar_pedidos()',
    'viva_config_publica()', 'viva_crear_pedido(jsonb)', 'viva_ver_pedido(text)',
    'viva_subir_comprobante(text, text)', 'viva_tomar_pedidos()', 'viva_terminar_pedidos(uuid[])',
    'viva_cambios_pagos(timestamptz)', 'viva_ver_comprobante(uuid)', 'viva_revisar_pago(uuid, boolean)',
    'viva_config_panel()', 'viva_guardar_config(jsonb)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['viva_config_publica()', 'viva_crear_pedido(jsonb)', 'viva_ver_pedido(text)',
    'viva_subir_comprobante(text, text)'] loop
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
  foreach f in array array['viva_tomar_pedidos()', 'viva_terminar_pedidos(uuid[])', 'viva_cambios_pagos(timestamptz)',
    'viva_ver_comprobante(uuid)', 'viva_revisar_pago(uuid, boolean)', 'viva_config_panel()',
    'viva_guardar_config(jsonb)'] loop
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end;
$$;
