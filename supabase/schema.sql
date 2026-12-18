-- VIVA CAFÉ: tabla de datos para Supabase.
-- Ejecuta este script una vez en Supabase → SQL Editor → New query → Run.
-- Cada fila guarda un conjunto de datos de la app (pedidos, clientes, productos, etc.) en formato JSON.

create table if not exists public.viva_store (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists viva_store_updated_at_idx on public.viva_store (updated_at);

-- Marca la hora de cada cambio para que los demás equipos lo detecten.
create or replace function public.viva_store_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists viva_store_touch on public.viva_store;
create trigger viva_store_touch
before insert or update on public.viva_store
for each row execute function public.viva_store_touch();

-- Permisos para la Data API (necesario si el proyecto no concede acceso automático a tablas nuevas).
-- Quién puede leer o escribir lo deciden las políticas de supabase/usuarios.sql (ejecutarlo después):
-- solo usuarios con rango; la pantalla de clientes solo puede leer los pedidos en curso.
grant usage on schema public to anon, authenticated;
grant select on public.viva_store to anon;
grant select, insert, update, delete on public.viva_store to authenticated;

alter table public.viva_store enable row level security;
