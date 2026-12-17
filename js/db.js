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
 */
(() => {
  'use strict';
  const PREFIX = 'viva_';
  const OLD_PENDING_KEY = 'vivadb_pending'; // de la versión anterior (con copia local)
  const TABLE = 'viva_store';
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
  const api = (path, options = {}) =>
    fetch(`${cfg.url.replace(/\/$/, '')}/rest/v1/${path}`, {
      ...options,
      headers: {
        apikey: cfg.anonKey,
        // Las claves antiguas (anon, JWT "eyJ…") también van como Bearer; las nuevas (sb_publishable_…) no.
        ...(String(cfg.anonKey).startsWith('eyJ') ? { Authorization: `Bearer ${cfg.anonKey}` } : {}),
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    }).then(async r => {
      if (!r.ok) throw new Error(`Supabase respondió ${r.status}`);
      const text = await r.text(); // los guardados (return=minimal) responden sin contenido
      return text ? JSON.parse(text) : null;
    });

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

  // ---------- Envío de cambios ----------
  function queue(key, value) {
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
  window.VivaDB = { enabled, flush, poll, saveThenReload, pendingCount: () => pending.size };
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
