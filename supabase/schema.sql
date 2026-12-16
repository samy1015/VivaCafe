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

-- Acceso desde la app con la clave pública (anon).
-- IMPORTANTE: cualquiera que tenga la URL y la clave anon puede leer y modificar estos datos.
-- Para un uso real con datos de clientes, agrega inicio de sesión (Supabase Auth) y
-- cambia estas políticas para permitir solo a usuarios autenticados.
-- Permiso explícito para la Data API (necesario si el proyecto no concede acceso automático a tablas nuevas).
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.viva_store to anon, authenticated;

alter table public.viva_store enable row level security;

drop policy if exists "viva_store acceso app" on public.viva_store;
create policy "viva_store acceso app" on public.viva_store
  for all to anon, authenticated
  using (true) with check (true);
