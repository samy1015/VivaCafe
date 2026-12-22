-- VIVA CAFÉ · Etapa 4: bot de WhatsApp (API oficial de Meta, sin IA).
-- Ejecutar en Supabase → SQL Editor, DESPUÉS de gps.sql. Se puede volver a ejecutar.
-- La guía completa está en docs/guia-whatsapp.md.
--
-- Cómo funciona:
--   · La función de Supabase «whatsapp» recibe los mensajes de Meta y los guarda aquí.
--   · Esta base de datos decide qué responde el bot y deja los mensajes en una cola.
--   · La función envía la cola. Solo se envía si el cliente escribió en las últimas 24 horas
--     (mensajes de servicio, sin plantillas) y si no se pasó el límite del mes.
--
-- Reglas de acceso:
--   · Nadie lee estas tablas directamente.
--   · Lo que usa la función de Supabase solo se puede llamar con la clave de servidor (service_role),
--     que Supabase le da a la función sola: nunca está en la web ni en el repositorio.
--   · Solo Gerente y Supervisor ven los chats y responden. Solo el Gerente cambia los ajustes.

create extension if not exists pg_net;

-- ---------- Tablas ----------
create table if not exists public.viva_wa_contactos (
  telefono text primary key,               -- como lo da WhatsApp: solo dígitos, con código de país
  nombre text,
  ultimo_entrante timestamptz,             -- abre la ventana de 24 horas
  humano boolean not null default false,   -- pidió hablar con una persona: el bot no responde
  humano_desde timestamptz,
  no_leidos int not null default 0,
  ultimo_mensaje timestamptz,
  creado timestamptz not null default now()
);

create table if not exists public.viva_wa_mensajes (
  id bigint generated always as identity primary key,
  telefono text not null,
  entrante boolean not null,
  texto text not null,
  botones jsonb,                           -- [{ id, titulo }] botones, o { lista, opciones: [{ id, titulo, descripcion }] }
  estado text not null default 'pendiente'
    check (estado in ('recibido', 'pendiente', 'enviando', 'enviado', 'omitido', 'error')),
  motivo text,                             -- por qué no se envió
  autor text,                              -- bot, aviso o el nombre de quien respondió
  wa_id text unique,                       -- id de Meta: evita guardar dos veces el mismo mensaje
  creado timestamptz not null default clock_timestamp(),
  enviado timestamptz
);
create index if not exists viva_wa_mensajes_tel_idx on public.viva_wa_mensajes (telefono, id desc);
create index if not exists viva_wa_mensajes_cola_idx on public.viva_wa_mensajes (estado, id);
create index if not exists viva_wa_mensajes_creado_idx on public.viva_wa_mensajes (creado);

create table if not exists public.viva_wa_ajustes (
  id int primary key default 1 check (id = 1),
  sitio text,                              -- dirección de la web, termina en /
  funcion_url text,                        -- https://…supabase.co/functions/v1/whatsapp
  numero text,                             -- número del bot, para el botón del seguimiento
  limite_mes int not null default 1000,
  codigo_pais text not null default '51'
);
insert into public.viva_wa_ajustes (id) values (1) on conflict (id) do nothing;

-- Celular al que se avisa si el cliente pidió avisos con su código desde otro número.
alter table public.viva_pedidos add column if not exists wa_tel text;

alter table public.viva_wa_contactos enable row level security;
alter table public.viva_wa_mensajes enable row level security;
alter table public.viva_wa_ajustes enable row level security;
revoke all on public.viva_wa_contactos, public.viva_wa_mensajes, public.viva_wa_ajustes from anon, authenticated;

-- ---------- Ayudas ----------
-- Celular escrito por el cliente → formato de WhatsApp. «987 654 321» → «51987654321».
create or replace function public.viva_wa_tel(p text)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if v like '00%' then
    v := substr(v, 3);
  end if;
  if length(v) = 9 and v like '9%' then
    v := coalesce((select codigo_pais from viva_wa_ajustes where id = 1), '51') || v;
  end if;
  return case when length(v) between 10 and 15 then v end;
end;
$$;

-- Enlace de seguimiento de un pedido.
create or replace function public.viva_wa_enlace(p_code text)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when sitio is null then null
    when sitio ~ '^https://' and sitio !~ '\.github\.io/' then sitio || 'pedido/' || p_code
    else sitio || 'pedido.html?c=' || p_code end
  from viva_wa_ajustes where id = 1;
$$;

-- ¿Se le puede escribir gratis? (escribió en las últimas 24 horas)
create or replace function public.viva_wa_en_ventana(p_tel text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select ultimo_entrante > now() - interval '24 hours'
                     from viva_wa_contactos where telefono = p_tel), false);
$$;

create or replace function public.viva_wa_enviados_mes()
returns int
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select count(*)::int from viva_wa_mensajes
   where not entrante and estado in ('enviando', 'enviado') and creado >= date_trunc('month', now());
$$;

-- Pone un mensaje en la cola.
create or replace function public.viva_wa_encolar(p_tel text, p_texto text, p_autor text, p_botones jsonb default null)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id bigint;
begin
  insert into viva_wa_mensajes (telefono, entrante, texto, botones, autor)
  values (p_tel, false, left(p_texto, 4000), p_botones, p_autor)
  returning id into v_id;
  update viva_wa_contactos set ultimo_mensaje = now() where telefono = p_tel;
  return v_id;
end;
$$;

-- Despierta a la función para que envíe la cola. Si no está configurada, no hace nada.
create or replace function public.viva_wa_despertar()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_url text := (select funcion_url from viva_wa_ajustes where id = 1);
begin
  if v_url is not null then
    begin
      perform net.http_post(url := v_url, body := '{"procesar":true}'::jsonb,
                            headers := '{"Content-Type":"application/json"}'::jsonb);
    exception when others then
      raise warning 'viva_wa_despertar: %', sqlerrm;
    end;
  end if;
  return null;
end;
$$;
drop trigger if exists viva_wa_despertar on public.viva_wa_mensajes;
-- Las respuestas del bot las envía la misma función que recibió el mensaje.
create trigger viva_wa_despertar after insert on public.viva_wa_mensajes
for each row when (not new.entrante and new.estado = 'pendiente' and new.autor is distinct from 'bot')
execute function public.viva_wa_despertar();

-- ---------- Avisos de los pedidos ----------
-- Al crear un pedido y en cada cambio de estado o de pago. Solo si el cliente escribió al bot
-- en las últimas 24 horas: fuera de esa ventana WhatsApp cobra (plantillas) y no se envía.
create or replace function public.viva_wa_aviso_pedido()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tel text;
  v_link text;
  v_texto text;
  v_nombre text := split_part(coalesce(new.name, ''), ' ', 1);
begin
  begin
    v_tel := coalesce(new.wa_tel, viva_wa_tel(new.phone));
    if v_tel is null or not viva_wa_en_ventana(v_tel) then
      return null;
    end if;
    v_link := coalesce(viva_wa_enlace(new.code), '');
    if tg_op = 'INSERT' then
      v_texto := '¡Gracias' || case when v_nombre <> '' then ', ' || v_nombre else '' end
        || '! Recibimos tu pedido ' || new.code || ' por S/ ' || to_char(new.total, 'FM999990.00') || '.'
        || case when new.pay_when = 'antes' then ' Para prepararlo, sube la captura de tu pago en este enlace:'
                else ' Míralo avanzar aquí:' end
        || ' ' || v_link;
    elsif new.state is distinct from old.state then
      v_texto := case new.state
        when 'preparing' then 'Tu pedido ' || new.code || ' ya se está preparando ☕'
        when 'ready' then case new.mode
          when 'Recojo' then 'Tu pedido ' || new.code || ' está listo. Ya puedes recogerlo.'
          when 'Delivery' then 'Tu pedido ' || new.code || ' está listo y pronto sale.' end
        when 'on_way' then '🛵 Tu pedido ' || new.code || ' va en camino. Mira el recorrido aquí: ' || v_link
        when 'delivered' then '¡Tu pedido ' || new.code || ' fue entregado! Gracias por elegir VIVA CAFÉ.'
        when 'cancelled' then 'Tu pedido ' || new.code || ' fue cancelado. Si tienes dudas, escríbenos por aquí.'
      end;
    elsif new.pay_status is distinct from old.pay_status then
      v_texto := case new.pay_status
        when 'verificado' then '✅ Confirmamos tu pago del pedido ' || new.code || '.'
        when 'rechazado' then 'No pudimos confirmar tu pago del pedido ' || new.code
          || '. Revisa y vuelve a subir la captura aquí: ' || v_link
      end;
    end if;
    if v_texto is not null then
      perform viva_wa_encolar(v_tel, v_texto, 'aviso');
    end if;
  exception when others then
    raise warning 'viva_wa_aviso_pedido %: %', new.code, sqlerrm; -- un aviso nunca impide guardar el pedido
  end;
  return null;
end;
$$;
drop trigger if exists viva_wa_aviso_pedido on public.viva_pedidos;
create trigger viva_wa_aviso_pedido after insert or update of state, pay_status on public.viva_pedidos
for each row execute function public.viva_wa_aviso_pedido();

-- La carta actual del panel en un solo mensaje: por categoría, con precios y el enlace para pedir.
create or replace function public.viva_wa_carta(p_tel text)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_menu jsonb := (select value from viva_store where key = 'viva_productsV3');
  v_cats jsonb := (select value from viva_store where key = 'viva_categoriesV3');
  v_sitio text := (select sitio from viva_wa_ajustes where id = 1);
  v_texto text := '';
  v_fin text;
  r record;
  v_cat text := null;
begin
  if jsonb_typeof(v_menu) is distinct from 'array' then
    return 'La carta no está disponible en este momento. Escribe «persona» y te atendemos.';
  end if;
  if jsonb_typeof(v_cats) is distinct from 'array' then
    v_cats := '[]'::jsonb;
  end if;
  for r in
    select coalesce(nullif(btrim(p ->> 'category'), ''), 'OTROS') cat, btrim(p ->> 'name') nombre,
           case when (p ->> 'price') ~ '^[0-9]+(\.[0-9]+)?$' then (p ->> 'price')::numeric else 0 end precio,
           coalesce((select c.n from jsonb_array_elements_text(v_cats) with ordinality c(v, n)
                      where c.v = p ->> 'category'), 1000) orden,
           x.n pos
      from jsonb_array_elements(v_menu) with ordinality x(p, n)
     where coalesce(p ->> 'active', 'true') <> 'false' and coalesce(btrim(p ->> 'name'), '') <> ''
     order by orden, cat, pos
  loop
    if v_cat is distinct from r.cat then
      v_texto := v_texto || chr(10) || '*' || upper(r.cat) || '*' || chr(10);
      v_cat := r.cat;
    end if;
    v_texto := v_texto || '• ' || r.nombre || ' — S/ ' || to_char(r.precio, 'FM999990.00') || chr(10);
  end loop;
  if v_texto = '' then
    return 'Por ahora no tenemos productos disponibles. Escribe «persona» y te atendemos.';
  end if;
  v_fin := case when v_sitio is null then chr(10) || 'Para pedir, escribe «persona».'
    else chr(10) || 'Pide aquí 👇' || chr(10) || v_sitio || 'pedir.html?tel=' || p_tel end;
  -- WhatsApp acepta hasta 4096 letras por mensaje
  if char_length(v_texto) > 3700 then
    v_texto := left(v_texto, 3700);
    v_texto := left(v_texto, length(v_texto) - position(chr(10) in reverse(v_texto)) + 1)
      || '…y más en el enlace.' || chr(10);
  end if;
  return '☕ *NUESTRA CARTA*' || chr(10) || v_texto || v_fin;
end;
$$;

-- ---------- Para la función de Supabase (solo service_role) ----------
-- p: { id, from, name, text, button }. Guarda el mensaje y deja en la cola la respuesta del bot.
create or replace function public.viva_wa_recibir(p jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tel text := regexp_replace(coalesce(p ->> 'from', ''), '\D', '', 'g');
  v_nombre text := left(btrim(coalesce(p ->> 'name', '')), 60);
  v_texto text := left(btrim(coalesce(p ->> 'text', '')), 2000);
  v_boton text := coalesce(p ->> 'button', '');
  v_contacto viva_wa_contactos;
  v_sitio text := (select sitio from viva_wa_ajustes where id = 1);
  v_code text;
  v_pedido viva_pedidos;
  v_lista text := '';
  r record;
begin
  if length(v_tel) not between 8 and 15 then
    return;
  end if;
  insert into viva_wa_mensajes (telefono, entrante, texto, estado, autor, wa_id)
  values (v_tel, true, case when v_texto = '' then '[mensaje sin texto]' else v_texto end, 'recibido', 'cliente',
          nullif(p ->> 'id', ''))
  on conflict (wa_id) do nothing;
  if not found then
    return; -- Meta lo reenvió: ya se respondió
  end if;

  insert into viva_wa_contactos as c (telefono, nombre, ultimo_entrante, ultimo_mensaje)
  values (v_tel, nullif(v_nombre, ''), now(), now())
  on conflict (telefono) do update
    set nombre = coalesce(excluded.nombre, c.nombre), ultimo_entrante = now(), ultimo_mensaje = now(),
        -- Si nadie lo atendió en 12 horas, el bot vuelve a responder.
        humano = coalesce(c.humano and c.humano_desde > now() - interval '12 hours', false)
  returning * into v_contacto;

  -- Limpieza: los mensajes se guardan 90 días.
  delete from viva_wa_mensajes where creado < now() - interval '90 days';

  if v_contacto.humano then
    update viva_wa_contactos set no_leidos = no_leidos + 1 where telefono = v_tel;
    return;
  end if;
  v_nombre := split_part(coalesce(v_contacto.nombre, ''), ' ', 1);

  if v_boton = 'persona' then
    update viva_wa_contactos set humano = true, humano_desde = now(), no_leidos = no_leidos + 1
     where telefono = v_tel;
    perform viva_wa_encolar(v_tel, 'Listo, avisamos al equipo. Una persona te responderá por aquí en cuanto pueda. 🙋', 'bot');
    return;
  end if;

  if v_boton = 'carta' or v_texto ~* '^\s*(la\s+|ver\s+(la\s+)?)?(carta|men[uú])\s*[.!?]*\s*$' then
    perform viva_wa_encolar(v_tel, viva_wa_carta(v_tel), 'bot');
    return;
  end if;

  if v_boton = 'pedir' then
    perform viva_wa_encolar(v_tel, case when v_sitio is null
      then 'Por ahora no podemos tomar pedidos por aquí. Escribe «persona» y te atenderemos.'
      else 'Elige tus productos aquí y envía tu pedido 👇' || chr(10) || v_sitio || 'pedir.html?tel=' || v_tel
        || chr(10) || chr(10) || 'Cuando lo envíes, te mandaré por aquí el enlace para seguirlo.' end, 'bot');
    return;
  end if;

  if v_boton = 'ver' then
    for r in
      select code, state, mode from viva_pedidos
       where created_at > now() - interval '3 days' and coalesce(wa_tel, viva_wa_tel(phone)) = v_tel
       order by created_at desc limit 3
    loop
      v_lista := v_lista || chr(10) || '• ' || r.code || ': ' || case r.state
        when 'received' then 'recibido' when 'preparing' then 'en preparación'
        when 'ready' then 'listo' when 'on_way' then 'en camino'
        when 'delivered' then 'entregado' else 'cancelado' end
        || coalesce(chr(10) || '  ' || viva_wa_enlace(r.code), '');
    end loop;
    perform viva_wa_encolar(v_tel, case when v_lista = ''
      then 'No encontramos pedidos recientes con este número. Si pediste con otro número, envíame el código de tu pedido (8 letras y números).'
      else 'Tus pedidos:' || v_lista end, 'bot');
    return;
  end if;

  if v_texto ~* '^\s*persona\s*$' then
    update viva_wa_contactos set humano = true, humano_desde = now(), no_leidos = no_leidos + 1
     where telefono = v_tel;
    perform viva_wa_encolar(v_tel, 'Listo, avisamos al equipo. Una persona te responderá por aquí en cuanto pueda. 🙋', 'bot');
    return;
  end if;

  -- Si envía el código de un pedido, se le avisan por aquí los cambios de ese pedido.
  v_code := substring(upper(v_texto) from '(?:^|[^0-9A-Z])([2-9A-HJKMNP-Z]{8})(?:[^0-9A-Z]|$)');
  if v_code is not null then
    select * into v_pedido from viva_pedidos where code = v_code;
    if v_pedido.id is not null then
      if v_pedido.state in ('delivered', 'cancelled') then
        perform viva_wa_encolar(v_tel, 'El pedido ' || v_code || ' ya está '
          || case v_pedido.state when 'delivered' then 'entregado' else 'cancelado' end || '.', 'bot');
      else
        update viva_pedidos set wa_tel = v_tel where id = v_pedido.id;
        perform viva_wa_encolar(v_tel, 'Listo, te avisaré por aquí cada cambio del pedido ' || v_code
          || '. Síguelo aquí: ' || coalesce(viva_wa_enlace(v_code), ''), 'bot');
      end if;
      return;
    end if;
  end if;

  perform viva_wa_encolar(v_tel,
    '¡Hola' || case when v_nombre <> '' then ', ' || v_nombre else '' end
      || '! Soy el asistente de VIVA CAFÉ ☕ ¿Qué quieres hacer?', 'bot',
    -- Lista: un botón «Ver opciones» que abre las 4 opciones (WhatsApp permite solo 3 botones sueltos).
    '{"lista":"Ver opciones","opciones":[
       {"id":"carta","titulo":"Ver la carta","descripcion":"Productos y precios"},
       {"id":"pedir","titulo":"Hacer pedido","descripcion":"Elige y envía tu pedido desde la web"},
       {"id":"ver","titulo":"Ver mi pedido","descripcion":"Cómo va tu pedido"},
       {"id":"persona","titulo":"Hablar con persona","descripcion":"Te responde alguien del café"}]}'::jsonb);
end;
$$;

-- Toma los mensajes que tocan enviar. Los que ya no se pueden enviar quedan como «omitido».
create or replace function public.viva_wa_por_enviar()
returns table (id bigint, telefono text, texto text, botones jsonb)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_limite int := coalesce((select limite_mes from viva_wa_ajustes where viva_wa_ajustes.id = 1), 1000);
  v_libres int;
  v_ids bigint[];
begin
  -- Si la función se cortó a medio enviar
  update viva_wa_mensajes m set estado = 'error', motivo = 'Se cortó al enviar'
   where m.estado = 'enviando' and m.creado < now() - interval '10 minutes';
  update viva_wa_mensajes m set estado = 'omitido', motivo = 'Pasó más de una hora en la cola'
   where m.estado = 'pendiente' and m.creado < now() - interval '1 hour';
  update viva_wa_mensajes m set estado = 'omitido', motivo = 'Pasaron más de 24 horas desde su último mensaje'
   where m.estado = 'pendiente' and not viva_wa_en_ventana(m.telefono);

  perform pg_advisory_xact_lock(4242001); -- dos envíos a la vez no se pasan del límite
  v_libres := greatest(v_limite - viva_wa_enviados_mes(), 0);
  select array_agg(x.id) into v_ids from (
    select m.id from viva_wa_mensajes m where m.estado = 'pendiente'
     order by m.id limit least(v_libres, 30) for update skip locked) x;
  update viva_wa_mensajes m set estado = 'omitido', motivo = 'Se llegó al límite de mensajes del mes'
   where m.estado = 'pendiente' and v_libres = 0;

  return query
    update viva_wa_mensajes m set estado = 'enviando'
     where m.id = any (coalesce(v_ids, '{}'))
    returning m.id, m.telefono, m.texto, m.botones;
end;
$$;

create or replace function public.viva_wa_resultado(p_id bigint, p_wa_id text, p_error text)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update viva_wa_mensajes
     set estado = case when p_error is null then 'enviado' else 'error' end,
         motivo = left(p_error, 300), wa_id = coalesce(nullif(p_wa_id, ''), wa_id),
         enviado = case when p_error is null then now() end
   where id = p_id and estado = 'enviando';
$$;

-- ---------- Panel (Gerente y Supervisor) ----------
create or replace function public.viva_wa_chats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform viva_exigir_rango(array['gerente', 'supervisor']);
  return jsonb_build_object(
    'chats', (select coalesce(jsonb_agg(x order by x.ultimo desc nulls last), '[]'::jsonb) from (
      select c.telefono, c.nombre, c.humano, c.no_leidos, viva_wa_en_ventana(c.telefono) ventana,
             c.ultimo_entrante, greatest(c.ultimo_mensaje, c.ultimo_entrante) ultimo,
             (select jsonb_build_object('texto', left(m.texto, 80), 'entrante', m.entrante)
                from viva_wa_mensajes m where m.telefono = c.telefono order by m.id desc limit 1) previa
        from viva_wa_contactos c
       order by greatest(c.ultimo_mensaje, c.ultimo_entrante) desc nulls last limit 200) x),
    'enviados', viva_wa_enviados_mes(),
    'ajustes', (select jsonb_build_object('numero', a.numero, 'limite', a.limite_mes,
                                          'listo', a.funcion_url is not null and a.sitio is not null)
                  from viva_wa_ajustes a where a.id = 1));
end;
$$;

-- Mensajes de una conversación (los últimos 200). Al abrirla quedan leídos.
create or replace function public.viva_wa_conversacion(p_tel text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform viva_exigir_rango(array['gerente', 'supervisor']);
  update viva_wa_contactos set no_leidos = 0 where telefono = p_tel and no_leidos > 0;
  return (select coalesce(jsonb_agg(jsonb_build_object(
            'id', m.id, 'entrante', m.entrante, 'texto', m.texto, 'botones', m.botones, 'estado', m.estado,
            'motivo', m.motivo, 'autor', m.autor, 'creado', m.creado) order by m.id), '[]'::jsonb)
            from (select * from viva_wa_mensajes where telefono = p_tel order by id desc limit 200) m);
end;
$$;

create or replace function public.viva_wa_responder(p_tel text, p_texto text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_texto text := btrim(coalesce(p_texto, ''));
begin
  perform viva_exigir_rango(array['gerente', 'supervisor']);
  if v_texto = '' or char_length(v_texto) > 1000 then
    raise exception 'Escribe un mensaje de hasta 1000 letras.';
  end if;
  if not viva_wa_en_ventana(p_tel) then
    raise exception 'Pasaron más de 24 horas desde su último mensaje: WhatsApp solo deja responder gratis dentro de ese plazo. Espera a que vuelva a escribir.';
  end if;
  if viva_wa_enviados_mes() >= (select limite_mes from viva_wa_ajustes where id = 1) then
    raise exception 'Se llegó al límite de mensajes de este mes.';
  end if;
  perform viva_wa_encolar(p_tel, v_texto, (select name from viva_users where id = auth.uid()));
end;
$$;

-- true: lo atiende una persona (el bot calla). false: vuelve el bot.
create or replace function public.viva_wa_atender(p_tel text, p_humano boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform viva_exigir_rango(array['gerente', 'supervisor']);
  update viva_wa_contactos
     set humano = coalesce(p_humano, false), humano_desde = case when p_humano then now() end,
         no_leidos = case when p_humano then no_leidos else 0 end
   where telefono = p_tel;
end;
$$;

-- p: { sitio, funcionUrl, numero, limite }. Solo el Gerente.
create or replace function public.viva_wa_guardar_ajustes(p jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sitio text := btrim(coalesce(p ->> 'sitio', ''));
  v_url text := btrim(coalesce(p ->> 'funcionUrl', ''));
  v_numero text := regexp_replace(coalesce(p ->> 'numero', ''), '\D', '', 'g');
  v_limite int;
begin
  perform viva_exigir_rango(array['gerente']);
  if v_sitio !~ '^https?://[^[:space:]"<>?#]+/$' or length(v_sitio) > 200 then
    raise exception 'La dirección de la web no es válida.';
  end if;
  if v_url !~ '^https://[a-z0-9-]+\.supabase\.co/functions/v1/whatsapp$' then
    raise exception 'La dirección de la función no es válida.';
  end if;
  if v_numero <> '' and length(v_numero) not between 10 and 15 then
    raise exception 'Escribe el número del bot con código de país, por ejemplo 51987654321.';
  end if;
  v_limite := case when (p ->> 'limite') ~ '^[0-9]{1,4}$' then (p ->> 'limite')::int end;
  if v_limite is null or v_limite not between 1 and 1000 then
    raise exception 'El límite debe ser un número entre 1 y 1000.';
  end if;
  update viva_wa_ajustes set sitio = v_sitio, funcion_url = v_url, numero = nullif(v_numero, ''), limite_mes = v_limite
   where id = 1;
end;
$$;

-- ---------- Público ----------
-- Número del bot para el botón «Recibir avisos por WhatsApp» de la página del pedido.
create or replace function public.viva_wa_publico()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('numero', numero) from viva_wa_ajustes where id = 1;
$$;

-- ---------- Quién puede usar cada función ----------
do $$
declare
  f text;
begin
  foreach f in array array['viva_wa_tel(text)', 'viva_wa_enlace(text)', 'viva_wa_en_ventana(text)',
    'viva_wa_enviados_mes()', 'viva_wa_encolar(text, text, text, jsonb)', 'viva_wa_despertar()',
    'viva_wa_aviso_pedido()', 'viva_wa_recibir(jsonb)', 'viva_wa_por_enviar()',
    'viva_wa_resultado(bigint, text, text)', 'viva_wa_chats()', 'viva_wa_conversacion(text)',
    'viva_wa_responder(text, text)', 'viva_wa_atender(text, boolean)', 'viva_wa_guardar_ajustes(jsonb)',
    'viva_wa_publico()', 'viva_wa_carta(text)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon, authenticated';
  end loop;
  -- service_role solo existe en Supabase
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    foreach f in array array['viva_wa_recibir(jsonb)', 'viva_wa_por_enviar()', 'viva_wa_resultado(bigint, text, text)'] loop
      execute 'grant execute on function public.' || f || ' to service_role';
    end loop;
  end if;
  foreach f in array array['viva_wa_chats()', 'viva_wa_conversacion(text)', 'viva_wa_responder(text, text)',
    'viva_wa_atender(text, boolean)', 'viva_wa_guardar_ajustes(jsonb)'] loop
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
  execute 'grant execute on function public.viva_wa_publico() to anon, authenticated';
end;
$$;
