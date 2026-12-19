/* VIVA CAFÉ — datos guardados solo en Supabase.
 *
 * La app usa localStorage.getItem/setItem/removeItem con claves "viva_*". Este archivo
 * intercepta esas llamadas: los datos viven en memoria mientras la página está abierta
 * y se guardan en Supabase (tabla viva_store: una fila por clave). Nada de la app se
 * guarda en el navegador.
 *
 *   1. Al abrir la página descarga los datos de Supabase y recién entonces carga los
 *      scripts de la app (data-scripts), en orden. Sin conexión, la app no arranca:
 *      muestra un aviso con un botón para reintentar.
 *   2. Cada cambio se envía a Supabase en menos de un segundo. Si falla, se reintenta
 *      y, al intentar cerrar la página con cambios sin guardar, el navegador avisa.
 *   3. Cada pocos segundos trae los cambios hechos desde otros equipos y avisa a la
 *      app con un evento "storage", igual que si vinieran de otra pestaña.
 *
 * Una sola vez: si este navegador tenía datos de versiones anteriores, se suben a
 * Supabase (solo si la base está vacía) y luego se borran del navegador.
 *
 * Usuarios: el panel pide usuario y contraseña (Supabase Auth). Solo entran los usuarios
 * activos con rango (Gerente, Supervisor o Vendedor) de la tabla viva_users. La sesión
 * (no los datos) se guarda en el navegador hasta pulsar «Cerrar sesión».
 * La pantalla de clientes no pide sesión: solo puede leer los pedidos en curso.
 */
(() => {
  'use strict';
  const PREFIX = 'viva_';
  const OLD_PENDING_KEY = 'vivadb_pending'; // de la versión anterior (con copia local)
  const SESSION_KEY = 'vivadb_session'; // sesión del usuario (no los datos del café)
  const TABLE = 'viva_store';
  const USERS = 'viva_users';
  const ROLES = { gerente: 'Gerente', supervisor: 'Supervisor', vendedor: 'Vendedor' };
  const POLL_MS = 3000;
  const LOAD_TIMEOUT_MS = 10000;
  const cfg = window.VIVA_DB_CONFIG || {};
  const enabled = Boolean(cfg.url && cfg.anonKey);
  const self = document.currentScript;
  const isMainApp = Boolean(self?.dataset.badge);
  const appScripts = (self?.dataset.scripts || '').split(/\s+/).filter(Boolean);

  const store = window.localStorage;
  const rawGet = Storage.prototype.getItem;
  const rawSet = Storage.prototype.setItem;
  const rawRemove = Storage.prototype.removeItem;
  const data = new Map(); // clave → valor (string): los datos de la app, solo en memoria
  const pending = new Map(); // clave → valor (string) o null para borrar, aún sin enviar
  let lastSeen = null; // updated_at más reciente recibido del servidor
  let online = false;
  let flushing = false;

  const isVivaKey = (target, key) => target === store && typeof key === 'string' && key.startsWith(PREFIX);
  const base = () => cfg.url.replace(/\/$/, '');
  const readJson = async r => {
    const text = await r.text(); // los guardados (return=minimal) responden sin contenido
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    if (!r.ok) {
      const err = new Error(
        body?.msg ||
          body?.error_description ||
          body?.message ||
          body?.error ||
          `Supabase respondió ${r.status}`,
      );
      err.status = r.status;
      err.code = body?.error_code || body?.code || '';
      throw err;
    }
    return body;
  };

  // ---------- Sesión del usuario (Supabase Auth) ----------
  let session = null; // { access_token, refresh_token, expires_at (s), user }
  let profile = null; // { id, username, name, role, active }
  function loadSession() {
    try {
      return JSON.parse(rawGet.call(store, SESSION_KEY) || 'null');
    } catch {
      return null;
    }
  }
  function saveSession(s) {
    session = s
      ? {
          access_token: s.access_token,
          refresh_token: s.refresh_token,
          expires_at: s.expires_at || Math.floor(Date.now() / 1000) + Number(s.expires_in || 3600),
          user: { id: s.user?.id },
        }
      : null;
    if (session) rawSet.call(store, SESSION_KEY, JSON.stringify(session));
    else rawRemove.call(store, SESSION_KEY);
  }
  const authFetch = (path, body, token) =>
    fetch(`${base()}/auth/v1/${path}`, {
      method: body === undefined ? 'GET' : path === 'user' ? 'PUT' : 'POST',
      headers: {
        apikey: cfg.anonKey,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then(readJson);
  const toEmail = username => `${username}@${cfg.userDomain || 'vivacafe.app'}`;
  const cleanUsername = u =>
    String(u || '')
      .trim()
      .toLowerCase();
  let refreshing = null;
  function refreshSession() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      // Otra pestaña pudo renovar la sesión antes: usar la más reciente.
      const stored = loadSession();
      if (
        stored &&
        stored.refresh_token !== session?.refresh_token &&
        stored.expires_at * 1000 > Date.now() + 60000
      ) {
        session = stored;
        return session;
      }
      const fresh = await authFetch('token?grant_type=refresh_token', {
        refresh_token: session?.refresh_token,
      });
      saveSession(fresh);
      return session;
    })().finally(() => (refreshing = null));
    return refreshing;
  }
  async function validToken() {
    if (!session) return null;
    if (session.expires_at * 1000 - Date.now() < 60000) await refreshSession();
    return session.access_token;
  }
  let onAuthLost = null; // lo define el arranque: muestra el inicio de sesión
  async function api(path, options = {}, retried = false) {
    const token = isMainApp ? await validToken().catch(() => null) : null;
    const r = await fetch(`${base()}/rest/v1/${path}`, {
      ...options,
      headers: {
        apikey: cfg.anonKey,
        // Las claves antiguas (anon, JWT "eyJ…") van como Bearer; las nuevas (sb_publishable_…) no.
        ...(token
          ? { Authorization: `Bearer ${token}` }
          : String(cfg.anonKey).startsWith('eyJ')
            ? { Authorization: `Bearer ${cfg.anonKey}` }
            : {}),
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    if (r.status === 401 && isMainApp && session) {
      // Primero se renueva la sesión; si aun así no hay permiso (sesión revocada o usuario
      // desactivado por el Gerente), se vuelve a pedir el inicio de sesión.
      if (!retried) {
        const renewed = await refreshSession().then(
          () => true,
          () => false,
        );
        if (renewed) return api(path, options, true);
      }
      onAuthLost?.();
    }
    return readJson(r);
  }

  // ---------- localStorage → memoria + Supabase (solo claves "viva_*") ----------
  Storage.prototype.getItem = function (key) {
    if (isVivaKey(this, key)) return data.has(key) ? data.get(key) : null;
    return rawGet.call(this, key);
  };
  Storage.prototype.setItem = function (key, value) {
    if (isVivaKey(this, key)) {
      const text = String(value);
      if (data.get(key) === text) return; // sin cambios: no se envía nada
      data.set(key, text);
      queue(key, text);
      return;
    }
    return rawSet.call(this, key, value);
  };
  Storage.prototype.removeItem = function (key) {
    if (isVivaKey(this, key)) {
      if (data.delete(key)) queue(key, null);
      return;
    }
    return rawRemove.call(this, key);
  };

  // ---------- Indicador de estado ----------
  let badge;
  function setStatus(state, detail = '') {
    online = state === 'ok';
    if (!isMainApp) return;
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'vivaSyncBadge';
      badge.innerHTML = '<span class="sync-dot">●</span> <span class="sync-text"></span>';
      // Dentro del menú lateral (abajo), para no tapar ninguna opción; si no existe, flotante.
      const spot = document.querySelector('.sidebar-bottom');
      if (spot) spot.prepend(badge);
      else {
        badge.classList.add('floating');
        (document.body || document.documentElement).append(badge);
      }
    }
    const look = {
      ok: ['#eaf0e5', '#56704a', 'Datos guardados'],
      saving: ['#f5ecdf', '#8a6a44', 'Guardando…'],
      offline: ['#f6e4df', '#985444', 'Sin conexión: los cambios aún no se guardan'],
    }[state];
    badge.style.background = look[0];
    badge.style.color = look[1];
    badge.querySelector('.sync-text').textContent = look[2];
    badge.title = detail || look[2];
  }

  // Pantalla que bloquea la app cuando no hay base de datos a la cual conectarse.
  function showBlocker(title, text, retry) {
    if (!isMainApp) return;
    const box = document.createElement('div');
    box.id = 'vivaDbBlocker';
    box.style.cssText =
      'position:fixed;inset:0;z-index:10000;display:grid;place-items:center;padding:24px;background:#f7f1ea;font-family:"DM Sans",sans-serif;color:#594332;text-align:center';
    box.innerHTML = `<div style="max-width:440px"><h2 style="font:600 26px 'Playfair Display',serif;margin:0 0 10px">${title}</h2><p style="margin:0 0 18px;color:#8a7461;font-size:14px;line-height:1.5">${text}</p>${retry ? '<button type="button" style="border:0;border-radius:8px;padding:11px 20px;background:#5b3f2b;color:#fff;font:600 13px \'DM Sans\',sans-serif;cursor:pointer">Reintentar</button>' : ''}</div>`;
    box.querySelector('button')?.addEventListener('click', () => location.reload());
    document.body.append(box);
  }

  // ---------- Inicio de sesión ----------
  // Mensajes de Supabase Auth en español.
  function authMessage(err) {
    const m = `${err?.code || ''} ${err?.message || err || ''}`.toLowerCase();
    if (/invalid.*credentials|invalid_credentials/.test(m)) return 'Usuario o contraseña incorrectos.';
    if (/already.*registered|user_already_exists|duplicate key|23505/.test(m))
      return 'Ese usuario ya existe.';
    if (/password.*(6|characters)|weak_password/.test(m))
      return 'La contraseña debe tener al menos 6 caracteres.';
    if (/signups? not allowed|signup_disabled/.test(m))
      return 'En Supabase está desactivado el registro de usuarios nuevos (Authentication → Sign In / Providers → «Allow new users to sign up»).';
    if (/rate limit|over_email_send_rate_limit|too many/.test(m))
      return 'Supabase está intentando enviar correos de confirmación y llegó a su límite. Desactiva «Confirm email» en Supabase (Authentication → Sign In / Providers → Email) y vuelve a intentarlo.';
    if (/email not confirmed|email_not_confirmed/.test(m))
      return 'Este usuario no está confirmado. En Supabase desactiva «Confirm email» (Authentication → Sign In / Providers → Email).';
    if (/email.*invalid|email_address_invalid/.test(m))
      return 'Supabase no aceptó el correo interno del usuario. Revisa «userDomain» en js/config.js.';
    if (/failed to fetch|networkerror|load failed/.test(m))
      return 'Sin conexión con la base de datos. Revisa internet.';
    return String(err?.message || err || 'Error desconocido.');
  }
  async function fetchProfile() {
    const rows = await api(
      `${USERS}?id=eq.${encodeURIComponent(session.user.id)}&select=id,username,name,role,active`,
    );
    const p = rows?.[0];
    if (!p)
      throw Object.assign(
        new Error('Este usuario no tiene un rango asignado. Pide al Gerente que lo registre.'),
        { noRole: true },
      );
    if (!p.active)
      throw Object.assign(new Error('Este usuario está desactivado. Habla con el Gerente.'), {
        noRole: true,
      });
    return p;
  }
  // Muestra el formulario y resuelve cuando el usuario entra con un rango válido.
  function showLogin(message = '') {
    document.getElementById('vivaLogin')?.remove();
    return new Promise(resolve => {
      const box = document.createElement('div');
      box.id = 'vivaLogin';
      box.innerHTML = `<form class="viva-login-card" autocomplete="on"><img src="assets/viva-cafe-logo.png" alt="VIVA CAFÉ"><h2>Iniciar sesión</h2><p class="viva-login-sub">Panel de gestión</p><label>Usuario<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label><label>Contraseña<input name="password" type="password" autocomplete="current-password" required></label><p class="viva-login-error" role="alert"></p><button type="submit">Entrar</button></form>`;
      const form = box.querySelector('form'),
        errorBox = box.querySelector('.viva-login-error'),
        button = box.querySelector('button');
      errorBox.textContent = message;
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const username = cleanUsername(form.username.value),
          password = form.password.value;
        errorBox.textContent = '';
        button.disabled = true;
        button.textContent = 'Entrando…';
        try {
          saveSession(await authFetch('token?grant_type=password', { email: toEmail(username), password }));
          profile = await fetchProfile();
          box.remove();
          resolve(profile);
        } catch (err) {
          if (err.noRole) saveSession(null);
          errorBox.textContent = err.noRole ? err.message : authMessage(err);
          button.disabled = false;
          button.textContent = 'Entrar';
        }
      });
      document.body.append(box);
      setTimeout(() => form.username.focus(), 50);
    });
  }
  async function logout() {
    if (
      pending.size &&
      !confirm('Hay cambios que aún no se guardan en la base de datos. ¿Cerrar sesión de todos modos?')
    )
      return;
    const token = session?.access_token;
    saveSession(null);
    pending.clear();
    if (token) await authFetch('logout', {}, token).catch(() => {});
    location.reload();
  }
  // La sesión venció o fue revocada mientras se usaba la app.
  let reloginOpen = false;
  async function relogin() {
    if (reloginOpen) return;
    reloginOpen = true;
    const before = profile?.id;
    saveSession(null);
    const p = await showLogin('Tu sesión terminó. Vuelve a iniciar sesión para seguir.');
    reloginOpen = false;
    if (p.id !== before)
      location.reload(); // entró otra persona: cargar todo de nuevo
    else flush();
  }

  // ---------- Usuarios (solo el Gerente) ----------
  const users = {
    roles: ROLES,
    list: () => api(`${USERS}?select=id,username,name,role,active,created_at&order=created_at.asc`),
    async create({ username, name, role, password }) {
      username = cleanUsername(username);
      if (!/^[a-z0-9._-]{3,30}$/.test(username))
        throw new Error(
          'El usuario debe tener de 3 a 30 caracteres: letras minúsculas, números, punto, guion o guion bajo.',
        );
      if (!String(name || '').trim()) throw new Error('Escribe el nombre de la persona.');
      if (!ROLES[role]) throw new Error('Elige un rango.');
      if (String(password || '').length < 6)
        throw new Error('La contraseña debe tener al menos 6 caracteres.');
      let created;
      try {
        created = await authFetch('signup', { email: toEmail(username), password, data: { username, name } });
      } catch (err) {
        throw new Error(authMessage(err));
      }
      const id = created?.user?.id || created?.id;
      if (!id) throw new Error('Supabase no devolvió el usuario creado.');
      try {
        await api(USERS, {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ id, username, name: String(name).trim(), role }),
        });
      } catch (err) {
        throw new Error(authMessage(err));
      }
      // Sin sesión en la respuesta = Supabase exige confirmar el correo (el correo interno no existe).
      return { id, needsConfirm: !created?.access_token };
    },
    update: (id, changes) =>
      api(`${USERS}?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify(changes),
      }).catch(err => {
        throw new Error(authMessage(err));
      }),
    async changeMyPassword(password) {
      if (String(password || '').length < 6)
        throw new Error('La contraseña debe tener al menos 6 caracteres.');
      try {
        await authFetch('user', { password }, await validToken());
      } catch (err) {
        throw new Error(authMessage(err));
      }
    },
  };

  // ---------- Envío de cambios ----------
  function queue(key, value) {
    if (!isMainApp) return; // la pantalla de clientes solo lee
    pending.set(key, value);
    setStatus('saving');
    clearTimeout(queue.timer);
    queue.timer = setTimeout(flush, 250);
  }
  async function flush({ keepalive = false } = {}) {
    if (!enabled || flushing || !pending.size) return;
    flushing = true;
    const batch = new Map(pending);
    try {
      const upserts = [],
        deletes = [];
      batch.forEach((value, key) => (value === null ? deletes.push(key) : upserts.push(key)));
      if (upserts.length)
        await api(`${TABLE}?on_conflict=key`, {
          method: 'POST',
          keepalive,
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(upserts.map(key => ({ key, value: parse(batch.get(key)) }))),
        });
      for (const key of deletes)
        await api(`${TABLE}?key=eq.${encodeURIComponent(key)}`, { method: 'DELETE', keepalive });
      // Solo se descartan los valores enviados que no cambiaron mientras tanto.
      batch.forEach((value, key) => {
        if (pending.get(key) === value) pending.delete(key);
      });
      setStatus(pending.size ? 'saving' : 'ok');
    } catch (err) {
      setStatus('offline', String(err.message || err));
    } finally {
      flushing = false;
      if (pending.size && online) setTimeout(flush, 250);
    }
  }
  function parse(text) {
    try {
      return JSON.parse(text);
    } catch {
      return text; // valor que no es JSON: se guarda como texto
    }
  }
  const serialize = value => (typeof value === 'string' ? value : JSON.stringify(value));

  if (enabled) {
    // Cambios sin guardar: último intento al cerrar y aviso del navegador.
    window.addEventListener('beforeunload', e => {
      if (!pending.size) return;
      flush({ keepalive: true });
      e.preventDefault();
      e.returnValue = '';
    });
  }

  // ---------- Cambios desde otros equipos ----------
  function applyRemote(rows) {
    const changed = [];
    rows.forEach(row => {
      if (row.updated_at && (!lastSeen || row.updated_at > lastSeen)) lastSeen = row.updated_at;
      if (pending.has(row.key)) return; // el cambio local más reciente tiene prioridad
      const text = serialize(row.value),
        old = data.has(row.key) ? data.get(row.key) : null;
      if (old === text) return;
      data.set(row.key, text);
      changed.push({ key: row.key, old, text });
    });
    return changed;
  }
  function announce(changes) {
    changes.forEach(({ key, old, text }) =>
      window.dispatchEvent(new StorageEvent('storage', { key, oldValue: old, newValue: text })),
    );
    if (changes.length) window.dispatchEvent(new Event('viva-update'));
  }
  async function poll() {
    if (document.hidden && online) return;
    try {
      const since = lastSeen ? `&updated_at=gt.${encodeURIComponent(lastSeen)}` : '';
      const rows = await api(`${TABLE}?select=key,value,updated_at&order=updated_at.asc${since}`);
      announce(applyRemote(rows));
      setStatus(pending.size ? 'saving' : 'ok');
      if (pending.size) flush();
    } catch (err) {
      setStatus('offline', String(err.message || err));
    }
  }

  // ---------- Datos que quedaron en el navegador (versiones anteriores) ----------
  function oldLocalData() {
    const old = new Map();
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key && key.startsWith(PREFIX)) old.set(key, rawGet.call(store, key));
    }
    let unsent = [];
    try {
      unsent = JSON.parse(rawGet.call(store, OLD_PENDING_KEY) || '[]');
    } catch {}
    return { old, unsent: new Set(unsent) };
  }
  function clearOldLocalData(keys) {
    keys.forEach(key => rawRemove.call(store, key));
    rawRemove.call(store, OLD_PENDING_KEY);
  }

  // ---------- Arranque ----------
  async function initialLoad() {
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Tiempo de espera agotado')), LOAD_TIMEOUT_MS),
    );
    const rows = await Promise.race([api(`${TABLE}?select=key,value,updated_at`), timeout]);
    if (!isMainApp) return announce(applyRemote(rows));
    const { old, unsent } = oldLocalData();
    if (!rows.length) {
      // Base vacía: subir lo que este navegador tenía guardado (una sola vez).
      old.forEach((value, key) => {
        data.set(key, value);
        pending.set(key, value);
      });
    } else {
      // Cambios de la versión anterior que no alcanzaron a enviarse.
      unsent.forEach(key => {
        if (old.has(key)) {
          data.set(key, old.get(key));
          pending.set(key, old.get(key));
        }
      });
      announce(applyRemote(rows)); // la pantalla de clientes se dibuja apenas llegan los datos
    }
    if (pending.size) await flush();
    // Se borra del navegador solo cuando todo quedó guardado en Supabase.
    if (!pending.size) clearOldLocalData(old.keys());
  }
  function loadAppScripts() {
    appScripts.forEach(src => {
      const s = document.createElement('script');
      s.src = src;
      s.async = false; // conserva el orden de ejecución
      document.body.append(s);
    });
  }
  async function start() {
    if (!enabled) {
      console.warn('VIVA CAFÉ: falta js/config.js; no hay base de datos para guardar los datos.');
      showBlocker(
        'Falta conectar la base de datos',
        'No se encontró el archivo js/config.js con la dirección y la clave de Supabase. Sin él no se pueden cargar ni guardar los datos.',
        false,
      );
      return;
    }
    if (isMainApp) {
      session = loadSession();
      profile = null;
      if (session) {
        try {
          profile = await fetchProfile();
        } catch (err) {
          if (err.noRole || err.status === 401 || err.status === 400 || err.status === 403) saveSession(null);
          else {
            console.warn('VIVA CAFÉ: no se pudo cargar el usuario.', err);
            showBlocker(
              'No se pudo conectar con la base de datos',
              'Revisa la conexión a internet e inténtalo de nuevo. Los datos están guardados en Supabase y no se perdieron.',
              true,
            );
            return;
          }
        }
      }
      if (!profile) profile = await showLogin();
      window.VivaDB.user = { ...profile, roleLabel: ROLES[profile.role] };
      onAuthLost = relogin; // desde aquí, si la sesión vence se vuelve a pedir
    }
    try {
      await initialLoad();
      setStatus(pending.size ? 'saving' : 'ok');
    } catch (err) {
      console.warn('VIVA CAFÉ: no se pudo cargar la base de datos.', err);
      showBlocker(
        'No se pudo conectar con la base de datos',
        'Revisa la conexión a internet e inténtalo de nuevo. Los datos están guardados en Supabase y no se perdieron.',
        true,
      );
      if (!isMainApp) setInterval(poll, POLL_MS); // la pantalla de clientes sigue intentando
      return;
    }
    loadAppScripts();
    setInterval(poll, POLL_MS);
    setInterval(flush, POLL_MS * 2); // reintento de cambios pendientes
  }
  // Espera a que los cambios lleguen a Supabase antes de recargar la página.
  async function saveThenReload() {
    clearTimeout(queue.timer);
    for (let i = 0; i < 20 && pending.size; i++) {
      await flush();
      if (pending.size) await new Promise(r => setTimeout(r, 500));
    }
    if (
      pending.size &&
      !confirm('No se pudieron guardar los cambios en la base de datos. ¿Recargar de todos modos?')
    )
      return;
    location.reload();
  }
  window.VivaDB = {
    enabled,
    flush,
    poll,
    saveThenReload,
    pendingCount: () => pending.size,
    user: null, // { id, username, name, role, roleLabel } del usuario con sesión
    logout,
    users,
    // Llama a una función de la base de datos (supabase/pedidos-clientes.sql) con la sesión actual.
    rpc: (name, body = {}) => api(`rpc/${name}`, { method: 'POST', body: JSON.stringify(body) }),
  };
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
