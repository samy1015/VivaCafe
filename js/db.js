/* VIVA CAFÉ — sincronización con Supabase.
 *
 * La aplicación sigue leyendo y escribiendo en localStorage (claves "viva_*").
 * Este archivo:
 *   1. Al abrir la página descarga los datos de Supabase a localStorage y recién
 *      entonces carga los scripts de la app (data-scripts), en orden.
 *   2. Intercepta cada localStorage.setItem/removeItem de una clave "viva_*" y lo
 *      envía a Supabase (tabla viva_store: una fila por clave).
 *   3. Cada pocos segundos trae los cambios hechos desde otros equipos y avisa a la
 *      app con un evento "storage", igual que si vinieran de otra pestaña.
 *
 * Sin js/config.js, o sin conexión, la app funciona como antes con la copia local
 * y reintenta enviar los cambios pendientes cuando vuelve la conexión.
 */
(() => {
  'use strict';
  const PREFIX = 'viva_';
  const PENDING_KEY = 'vivadb_pending'; // claves con cambios aún no enviados (sobrevive a recargas)
  const TABLE = 'viva_store';
  const POLL_MS = 3000;
  const LOAD_TIMEOUT_MS = 8000;
  const cfg = window.VIVA_DB_CONFIG || {};
  const enabled = Boolean(cfg.url && cfg.anonKey);
  const self = document.currentScript;
  const appScripts = (self?.dataset.scripts || '').split(/\s+/).filter(Boolean);

  const store = window.localStorage;
  const rawSet = Storage.prototype.setItem;
  const rawRemove = Storage.prototype.removeItem;
  const pending = new Map(); // clave → valor (string) o null para borrar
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

  // ---------- Indicador de estado ----------
  let badge;
  function setStatus(state, detail = '') {
    online = state === 'ok';
    if (!self?.dataset.badge) return;
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'vivaSyncBadge';
      badge.style.cssText =
        'position:fixed;left:14px;bottom:12px;z-index:9999;padding:5px 11px;border-radius:999px;font:600 11px "DM Sans",sans-serif;box-shadow:0 2px 8px rgba(60,40,25,.12);pointer-events:none';
      (document.body || document.documentElement).append(badge);
    }
    const look = {
      ok: ['#eaf0e5', '#56704a', '● Datos sincronizados'],
      saving: ['#f5ecdf', '#8a6a44', '● Guardando…'],
      offline: ['#f6e4df', '#985444', '● Sin conexión con la base de datos'],
      local: ['#f2eadf', '#89694d', '● Solo en este navegador'],
    }[state];
    badge.style.background = look[0];
    badge.style.color = look[1];
    badge.textContent = look[2];
    badge.title = detail;
  }

  // ---------- Envío de cambios locales ----------
  function rememberPending() {
    if (pending.size) rawSet.call(store, PENDING_KEY, JSON.stringify([...pending.keys()]));
    else rawRemove.call(store, PENDING_KEY);
  }
  function restorePending() {
    let keys = [];
    try {
      keys = JSON.parse(store.getItem(PENDING_KEY) || '[]');
    } catch {}
    keys.forEach(key => {
      if (typeof key === 'string' && key.startsWith(PREFIX)) pending.set(key, store.getItem(key));
    });
  }
  function queue(key, value) {
    pending.set(key, value);
    rememberPending();
    setStatus('saving');
    clearTimeout(queue.timer);
    queue.timer = setTimeout(flush, 250);
  }
  async function flush() {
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
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(upserts.map(key => ({ key, value: parse(batch.get(key)) }))),
        });
      for (const key of deletes)
        await api(`${TABLE}?key=eq.${encodeURIComponent(key)}`, { method: 'DELETE' });
      // Solo se descartan los valores enviados que no cambiaron mientras tanto.
      batch.forEach((value, key) => {
        if (pending.get(key) === value) pending.delete(key);
      });
      rememberPending();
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
    Storage.prototype.setItem = function (key, value) {
      if (isVivaKey(this, key)) {
        const text = String(value);
        // Sin cambios: no se envía nada (evita ecos infinitos entre equipos).
        if (store.getItem(key) === text && !pending.has(key)) return;
        rawSet.call(this, key, text);
        queue(key, text);
        return;
      }
      return rawSet.call(this, key, value);
    };
    Storage.prototype.removeItem = function (key) {
      if (isVivaKey(this, key) && store.getItem(key) !== null) queue(key, null);
      return rawRemove.call(this, key);
    };
    // Último intento de envío al cerrar; lo que no alcance se envía al volver a abrir.
    window.addEventListener('pagehide', () => {
      if (pending.size) flush();
    });
  }

  // ---------- Cambios desde otros equipos ----------
  function applyRemote(rows) {
    const changed = [];
    rows.forEach(row => {
      if (row.updated_at && (!lastSeen || row.updated_at > lastSeen)) lastSeen = row.updated_at;
      if (pending.has(row.key)) return; // el cambio local más reciente tiene prioridad
      const text = serialize(row.value),
        old = store.getItem(row.key);
      if (old === text) return;
      rawSet.call(store, row.key, text);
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

  // ---------- Arranque ----------
  async function initialLoad() {
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Tiempo de espera agotado')), LOAD_TIMEOUT_MS),
    );
    const rows = await Promise.race([api(`${TABLE}?select=key,value,updated_at`), timeout]);
    if (!rows.length) {
      // Base de datos vacía: subir lo que ya existe en este navegador (primera vez).
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key && key.startsWith(PREFIX)) pending.set(key, store.getItem(key));
      }
      await flush();
      return;
    }
    // La base de datos es la fuente de verdad: quitar datos locales que ya no existen en ella.
    // Se conservan los cambios locales que no alcanzaron a enviarse (por ejemplo, sin conexión).
    const remoteKeys = new Set(rows.map(r => r.key));
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (key && key.startsWith(PREFIX) && !remoteKeys.has(key) && !pending.has(key))
        rawRemove.call(store, key);
    }
    applyRemote(rows);
    if (pending.size) await flush();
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
      setStatus('local', 'Crea js/config.js para conectar con Supabase.');
      loadAppScripts();
      return;
    }
    restorePending();
    try {
      await initialLoad();
      setStatus(pending.size ? 'saving' : 'ok');
    } catch (err) {
      console.warn('VIVA CAFÉ: no se pudo cargar la base de datos; se usa la copia local.', err);
      setStatus('offline', String(err.message || err));
    }
    loadAppScripts();
    setInterval(poll, POLL_MS);
    setInterval(flush, POLL_MS * 2); // reintento de cambios pendientes
  }
  // Espera a que los cambios lleguen a Supabase antes de recargar la página.
  async function saveThenReload() {
    clearTimeout(queue.timer);
    for (let i = 0; i < 10 && pending.size; i++) {
      await flush();
      if (pending.size) await new Promise(r => setTimeout(r, 300));
    }
    // Si no hubo conexión, los cambios quedan guardados como pendientes y se envían al recargar.
    location.reload();
  }
  window.VivaDB = { enabled, flush, poll, saveThenReload, pendingCount: () => pending.size };
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
