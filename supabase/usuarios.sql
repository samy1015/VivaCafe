-- VIVA CAFÉ — usuarios con rango (Gerente, Supervisor, Vendedor).
-- Ejecutar una vez en Supabase → SQL Editor, DESPUÉS de schema.sql.
--
-- Qué hace:
--   1. Crea la tabla viva_users: el rango de cada cuenta de Supabase Auth.
--   2. Solo los usuarios activos con rango pueden leer y guardar los datos del café.
--      Ya no se puede entrar con solo la clave publishable (sin iniciar sesión).
--   3. La pantalla de clientes (display.html) puede leer, sin sesión, solo los pedidos en curso.
--   4. Solo el Gerente puede ver, crear y cambiar usuarios.

-- 1. Usuarios y rangos
create table if not exists public.viva_users (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9._-]{3,30}$'),
  name text not null check (length(trim(name)) > 0),
  role text not null check (role in ('gerente', 'supervisor', 'vendedor')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Rango del usuario que hace la consulta (null si no tiene rango o está desactivado).
create or replace function public.viva_my_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.viva_users where id = auth.uid() and active
$$;
revoke all on function public.viva_my_role() from public;
grant execute on function public.viva_my_role() to anon, authenticated;

alter table public.viva_users enable row level security;
grant select, insert, update on public.viva_users to authenticated;
revoke all on public.viva_users from anon;

drop policy if exists "viva_users ver" on public.viva_users;
create policy "viva_users ver" on public.viva_users
  for select to authenticated
  using (id = auth.uid() or public.viva_my_role() = 'gerente');

drop policy if exists "viva_users crear" on public.viva_users;
create policy "viva_users crear" on public.viva_users
  for insert to authenticated
  with check (public.viva_my_role() = 'gerente');

drop policy if exists "viva_users editar" on public.viva_users;
create policy "viva_users editar" on public.viva_users
  for update to authenticated
  using (public.viva_my_role() = 'gerente')
  with check (public.viva_my_role() = 'gerente');

-- 2. Datos del café: solo usuarios con rango
drop policy if exists "viva_store acceso app" on public.viva_store;
revoke insert, update, delete on public.viva_store from anon;

drop policy if exists "viva_store usuarios" on public.viva_store;
create policy "viva_store usuarios" on public.viva_store
  for all to authenticated
  using (public.viva_my_role() is not null)
  with check (public.viva_my_role() is not null);

-- 3. Pantalla de clientes: solo lectura de los pedidos en curso, sin iniciar sesión
drop policy if exists "viva_store pantalla" on public.viva_store;
create policy "viva_store pantalla" on public.viva_store
  for select to anon
  using (key = 'viva_display_orders');

-- 4. Primer Gerente (una sola vez).
--    a) Supabase → Authentication → Users → Add user → Create new user
--       Email: <usuario>@vivacafe.app   (ej. samy@vivacafe.app)
--       Password: la que quieras · marca "Auto Confirm User".
--    b) Cambia 'samy' y 'Samy' por tu usuario y nombre, y ejecuta:
--
-- insert into public.viva_users (id, username, name, role)
-- select id, 'samy', 'Samy', 'gerente' from auth.users where email = 'samy@vivacafe.app';
