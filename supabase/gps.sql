-- VIVA CAFÉ · Etapas 2 y 3 de delivery: quién lleva el pedido y recorrido en vivo.
-- Ejecutar en Supabase → SQL Editor, DESPUÉS de delivery.sql. Se puede volver a ejecutar.
-- (Si alguna vez vuelves a ejecutar delivery.sql, ejecuta también este archivo después.)
--
-- Reglas de acceso:
--   · Solo Gerente y Supervisor asignan quién lleva el pedido.
--   · El motorizado entra con un enlace privado: solo ve su pedido y solo mientras está en camino.
--   · La ubicación solo se acepta con la ruta iniciada y se borra al entregar o cancelar.
--   · El cliente ve el mapa con su código, solo mientras el pedido está en camino.

alter table public.viva_pedidos add column if not exists courier_token text;
alter table public.viva_pedidos add column if not exists route_started_at timestamptz;
create unique index if not exists viva_pedidos_token_idx on public.viva_pedidos (courier_token);

create table if not exists public.viva_ubicaciones (
  id bigint generated always as identity primary key,
  pedido_id uuid not null references public.viva_pedidos (id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  at timestamptz not null default clock_timestamp()
);
create index if not exists viva_ubicaciones_idx on public.viva_ubicaciones (pedido_id, id desc);
alter table public.viva_ubicaciones enable row level security;
revoke all on public.viva_ubicaciones from anon, authenticated;

-- Al dejar de estar «en camino» (entregado, cancelado o devuelto) se borra el recorrido
-- y el enlace del motorizado deja de servir para enviar ubicación.
create or replace function public.viva_reparto_fin()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.state = 'on_way' and new.state <> 'on_way' then
    delete from viva_ubicaciones where pedido_id = new.id;
  end if;
  return null;
end;
$$;
drop trigger if exists viva_reparto_fin on public.viva_pedidos;
create trigger viva_reparto_fin after update on public.viva_pedidos
for each row execute function public.viva_reparto_fin();

-- ---------- Panel ----------
-- p: { type: 'propio' | 'externo', name, plate, url }. Pone el pedido «en camino».
create or replace function public.viva_asignar_reparto(p_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_type text := coalesce(p ->> 'type', '');
  v_name text := left(btrim(coalesce(p ->> 'name', '')), 60);
  v_plate text := upper(left(btrim(coalesce(p ->> 'plate', '')), 12));
  v_url text := btrim(coalesce(p ->> 'url', ''));
  v_order viva_pedidos;
begin
  perform viva_exigir_rango(array['gerente', 'supervisor']);
  select * into v_order from viva_pedidos where id = p_id for update;
  if v_order.id is null then
    raise exception 'No encontramos este pedido.';
  end if;
  if v_order.mode <> 'Delivery' then
    raise exception 'Este pedido no es de delivery.';
  end if;
  if v_order.state in ('delivered', 'cancelled') then
    raise exception 'Este pedido ya está cerrado.';
  end if;
  if v_type not in ('propio', 'externo') then
    raise exception 'Elige quién lleva el pedido.';
  end if;
  if v_type = 'externo' and (v_url !~ '^https://[^[:space:]"<>]+$' or length(v_url) > 500) then
    raise exception 'Pega el enlace de seguimiento completo (empieza con https://).';
  end if;
  -- Cada asignación crea un enlace nuevo: el del motorizado anterior deja de funcionar.
  delete from viva_ubicaciones where pedido_id = p_id;
  update viva_pedidos
     set delivery_type = v_type, courier_name = nullif(v_name, ''), courier_plate = nullif(v_plate, ''),
         external_url = case when v_type = 'externo' then v_url end,
         courier_token = case when v_type = 'propio' then
           substr(encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'), 1, 40) end,
         route_started_at = null,
         state = 'on_way'
   where id = p_id;
  return viva_ver_reparto(p_id);
end;
$$;

-- Datos del reparto para el panel, incluido el enlace del motorizado.
create or replace function public.viva_ver_reparto(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform viva_exigir_rango(array['gerente', 'supervisor']);
  return (select jsonb_build_object('type', delivery_type, 'name', courier_name, 'plate', courier_plate,
                                    'url', external_url, 'token', courier_token, 'started', route_started_at,
                                    'lastAt', (select max(at) from viva_ubicaciones u where u.pedido_id = p.id))
            from viva_pedidos p where id = p_id);
end;
$$;

-- Pedidos que el motorizado o el cliente marcaron como entregados.
create or replace function public.viva_cambios_entregas(p_desde timestamptz default null)
returns table (web_id uuid, delivered_at timestamptz, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform viva_exigir_rango();
  return query
    select p.id, p.delivered_at, p.updated_at from viva_pedidos p
     where p.state = 'delivered' and p.updated_at > coalesce(p_desde, now() - interval '3 days')
     order by p.updated_at limit 500;
end;
$$;

-- ---------- Motorizado (enlace privado) ----------
create or replace function public.viva_repartidor_ver(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when p.state = 'on_way' then jsonb_build_object(
      'state', p.state, 'number', p.number, 'courier', p.courier_name, 'started', p.route_started_at is not null,
      'name', p.name, 'phone', p.phone, 'address', p.address, 'reference', p.reference, 'note', p.note,
      'lat', p.lat, 'lng', p.lng, 'total', p.total, 'payMethod', p.pay_method, 'paid', p.pay_status = 'verificado',
      'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i -> 'name', 'qty', i -> 'qty')), '[]'::jsonb)
                  from jsonb_array_elements(p.items) i))
    else jsonb_build_object('state', p.state, 'number', p.number) end
  from viva_pedidos p
  where length(coalesce(p_token, '')) = 40 and p.courier_token = p_token;
$$;

create or replace function public.viva_repartidor_iniciar(p_token text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update viva_pedidos set route_started_at = coalesce(route_started_at, now())
   where length(coalesce(p_token, '')) = 40 and courier_token = p_token and state = 'on_way';
  if not found then
    raise exception 'Este reparto ya terminó o el enlace cambió.';
  end if;
end;
$$;

create or replace function public.viva_repartidor_ubicacion(p_token text, p_lat double precision, p_lng double precision)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_code text;
begin
  select id, code into v_id, v_code from viva_pedidos
   where length(coalesce(p_token, '')) = 40 and courier_token = p_token
     and state = 'on_way' and route_started_at is not null
   for share; -- si justo se entrega, espera: así no queda una ubicación suelta
  if v_id is null then
    raise exception 'Este reparto ya terminó o el enlace cambió.';
  end if;
  if p_lat is null or p_lng is null or not (abs(p_lat) <= 90 and abs(p_lng) <= 180) then
    raise exception 'Ubicación no válida.';
  end if;
  -- Como máximo un punto cada 4 segundos.
  if exists (select 1 from viva_ubicaciones where pedido_id = v_id and at > clock_timestamp() - interval '4 seconds') then
    return;
  end if;
  insert into viva_ubicaciones (pedido_id, lat, lng) values (v_id, p_lat, p_lng);
  begin
    perform realtime.send('{}'::jsonb, 'cambio', 'pedido:' || v_code, false);
  exception when others then
    null;
  end;
end;
$$;

create or replace function public.viva_repartidor_entregado(p_token text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update viva_pedidos set state = 'delivered'
   where length(coalesce(p_token, '')) = 40 and courier_token = p_token and state = 'on_way';
  if not found then
    raise exception 'Este reparto ya terminó o el enlace cambió.';
  end if;
end;
$$;

-- ---------- Cliente ----------
-- Quién lo lleva y su recorrido, solo mientras está en camino.
create or replace function public.viva_ver_entrega(p_code text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'type', p.delivery_type, 'name', p.courier_name, 'plate', p.courier_plate, 'url', p.external_url,
    'started', p.route_started_at is not null,
    'dest', case when p.delivery_type = 'propio' then jsonb_build_object('lat', p.lat, 'lng', p.lng) end,
    'now', clock_timestamp(),
    -- Recorrido en orden: los últimos 500 puntos (más de una hora)
    'trail', (select coalesce(jsonb_agg(jsonb_build_array(u.lat, u.lng) order by u.id), '[]'::jsonb)
                from (select id, lat, lng from viva_ubicaciones where pedido_id = p.id order by id desc limit 500) u),
    'lastAt', (select max(at) from viva_ubicaciones where pedido_id = p.id))
  from viva_pedidos p
  where p.code = upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'))
    and p.state = 'on_way' and p.delivery_type is not null;
$$;

-- «Ya recibí mi pedido»: solo cuando lo lleva una app externa.
create or replace function public.viva_confirmar_recibido(p_code text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update viva_pedidos set state = 'delivered'
   where code = upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'))
     and state = 'on_way' and delivery_type = 'externo';
  if not found then
    raise exception 'Este pedido no se puede confirmar desde aquí.';
  end if;
end;
$$;

-- ---------- Quién puede usar cada función ----------
do $$
declare
  f text;
begin
  foreach f in array array['viva_reparto_fin()', 'viva_asignar_reparto(uuid, jsonb)', 'viva_ver_reparto(uuid)',
    'viva_cambios_entregas(timestamptz)', 'viva_repartidor_ver(text)', 'viva_repartidor_iniciar(text)',
    'viva_repartidor_ubicacion(text, double precision, double precision)', 'viva_repartidor_entregado(text)',
    'viva_ver_entrega(text)', 'viva_confirmar_recibido(text)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['viva_repartidor_ver(text)', 'viva_repartidor_iniciar(text)',
    'viva_repartidor_ubicacion(text, double precision, double precision)', 'viva_repartidor_entregado(text)',
    'viva_ver_entrega(text)', 'viva_confirmar_recibido(text)'] loop
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
  foreach f in array array['viva_asignar_reparto(uuid, jsonb)', 'viva_ver_reparto(uuid)',
    'viva_cambios_entregas(timestamptz)'] loop
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end;
$$;
