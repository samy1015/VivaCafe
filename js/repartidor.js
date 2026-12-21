/* VIVA CAFÉ · Página del motorizado: repartidor.html#ENLACE_PRIVADO
   Comparte su ubicación solo entre «Iniciar ruta» y «Entregado» (supabase/gps.sql). */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const cfg = window.VIVA_DB_CONFIG || {};
  const base = String(cfg.url || '').replace(/\/+$/, '');
  // Va después de «#» para que no quede registrado en ningún servidor.
  const token = location.hash.slice(1).trim();
  const SEND_MS = 10000,
    CHECK_MS = 30000;

  const esc = s =>
    String(s ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const money = n => 'S/ ' + Number(n || 0).toFixed(2);

  let job = null,
    active = false, // ruta en marcha en este celular
    position = null, // última lectura del GPS
    fresh = false, // hay una lectura que aún no se envía
    lastSent = 0,
    watchId = null,
    sendTimer = null,
    checkTimer = null,
    wakeLock = null,
    map = null,
    busy = false,
    problem = '';
  const mapBox = Object.assign(document.createElement('div'), { className: 'map-box live-map' });

  async function rpc(name, body) {
    let r;
    try {
      r = await fetch(`${base}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: {
          apikey: cfg.anonKey,
          ...(String(cfg.anonKey).startsWith('eyJ') ? { Authorization: `Bearer ${cfg.anonKey}` } : {}),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_token: token, ...body }),
      });
    } catch {
      throw new Error('Sin internet. Se reintentará solo.');
    }
    const data = await r.json().catch(() => null);
    if (!r.ok) {
      const err = new Error(
        data?.code === 'P0001' ? data.message : 'No se pudo completar. Inténtalo otra vez.',
      );
      err.ended = data?.code === 'P0001' && /terminó/.test(data.message);
      throw err;
    }
    return data;
  }

  // ---------- Pantalla ----------
  const page = html =>
    `<div class="page"><header class="top"><div class="brand"><div><h1>VIVA CAFÉ</h1><small>Reparto</small></div>${job?.number != null ? `<span class="table-pill">#${esc(job.number)}</span>` : ''}</div><div style="height:12px"></div></header>${html}</div>`;
  const message = (title, text, retry = false) =>
    page(
      `<div class="center-msg"><h2>${title}</h2><p>${esc(text)}</p>${retry ? '<button type="button" class="retry-btn" data-retry>Reintentar</button>' : ''}</div>`,
    );

  function render() {
    const phone = String(job.phone || '').replace(/[^0-9+]/g, '');
    const pay = job.paid
      ? '<p class="ok-note">✓ Ya está pagado. No cobres nada.</p>'
      : `<p class="error">Falta pagar <b>${money(job.total)}</b>${job.payMethod ? ` por ${job.payMethod === 'yape' ? 'Yape' : 'transferencia'}` : ''}. Pide al cliente que pague al recibir.</p>`;
    app.innerHTML =
      page(`<div class="card"><h3>${active ? '🛵 Ruta en marcha' : `Hola${job.courier ? ', ' + esc(job.courier) : ''}`}</h3>
        ${
          active
            ? '<p id="gpsState" class="fee-line" role="status"></p><p class="hint">Mantén esta página abierta y la pantalla encendida. Si abres otra app o bloqueas el celular, el cliente deja de ver tu avance hasta que vuelvas.</p>'
            : '<p>Al tocar «Iniciar ruta», el cliente verá tu ubicación en el mapa. <b>Se comparte solo durante esta entrega</b> y se borra al marcar «Entregado».</p>'
        }
        <div id="mapSlot"></div>
        ${problem ? `<div class="error" role="alert">${esc(problem)}</div>` : ''}
        ${
          active
            ? `<button type="button" class="send-btn done-btn" data-done ${busy ? 'disabled' : ''}>✓ Entregado</button>`
            : `<button type="button" class="send-btn" data-start ${busy ? 'disabled' : ''}>${busy ? 'Buscando tu ubicación…' : job.started ? 'Continuar ruta' : 'Iniciar ruta'}</button>`
        }</div>
      <div class="card"><h3>Entregar a ${esc(job.name)}</h3>
        <p><b>${esc(job.address)}</b></p>${job.reference ? `<p>${esc(job.reference)}</p>` : ''}${job.note ? `<p class="hint">Comentario: ${esc(job.note)}</p>` : ''}
        <div class="courier-links">${phone ? `<a class="ghost-btn" href="tel:${esc(phone)}">Llamar</a>` : ''}<a class="ghost-btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${Number(job.lat)},${Number(job.lng)}">Cómo llegar</a></div></div>
      <div class="card"><h3>Pedido</h3>${job.items.map(i => `<div class="line"><span><b>${esc(i.qty)} × ${esc(i.name)}</b></span></div>`).join('')}
        <div class="total"><span>Total</span><span>${money(job.total)}</span></div>${pay}</div>`);
    showMap();
    gpsState();
  }

  function gpsState() {
    const el = document.getElementById('gpsState');
    if (!el) return;
    const secs = Math.round((Date.now() - lastSent) / 1000);
    el.textContent = !lastSent
      ? 'Enviando tu ubicación…'
      : secs < 25
        ? '● El cliente está viendo tu ubicación'
        : `Última ubicación enviada hace ${secs} s`;
    el.classList.toggle('bad', Boolean(lastSent) && secs >= 25);
  }

  async function showMap() {
    const slot = document.getElementById('mapSlot');
    if (!slot) return;
    slot.replaceWith(mapBox);
    try {
      map ||= await window.VivaMapa.live(mapBox, { lat: job.lat, lng: job.lng });
      map.refresh();
      if (position) map.update([[position.lat, position.lng]]);
    } catch (err) {
      mapBox.textContent = err.message;
    }
  }

  function end(title, text) {
    stop();
    job = { number: job?.number };
    app.innerHTML = message(title, text);
  }

  // ---------- GPS ----------
  async function keepAwake() {
    try {
      wakeLock = await navigator.wakeLock?.request('screen');
    } catch {
      wakeLock = null; // sin batería o no disponible: queda el aviso en pantalla
    }
  }

  function onPosition(p) {
    position = { lat: p.coords.latitude, lng: p.coords.longitude };
    fresh = true;
    map?.update([[position.lat, position.lng]]);
    if (active && !lastSent) sendPosition();
  }

  let sending = false;
  async function sendPosition() {
    gpsState();
    if (!active || !fresh || sending) return;
    sending = true;
    fresh = false;
    try {
      await rpc('viva_repartidor_ubicacion', { p_lat: position.lat, p_lng: position.lng });
      lastSent = Date.now();
    } catch (err) {
      fresh = true;
      if (err.ended) end('Reparto terminado', 'Tu ubicación ya no se comparte.');
    } finally {
      sending = false;
      gpsState();
    }
  }

  const locate = () =>
    new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('Este navegador no permite usar la ubicación.'));
      navigator.geolocation.getCurrentPosition(
        resolve,
        e =>
          reject(
            new Error(
              e.code === 1
                ? 'Falta permiso de ubicación. Actívalo para esta página en los ajustes del navegador e inténtalo otra vez.'
                : 'No encontramos tu ubicación. Activa el GPS e inténtalo otra vez.',
            ),
          ),
        { enableHighAccuracy: true, timeout: 20000 },
      );
    });

  async function start() {
    if (busy || active) return;
    busy = true;
    problem = '';
    render();
    try {
      const first = await locate();
      await rpc('viva_repartidor_iniciar');
      active = job.started = true;
      busy = false;
      render();
      keepAwake();
      onPosition(first);
      watchId = navigator.geolocation.watchPosition(onPosition, () => {}, {
        enableHighAccuracy: true,
        maximumAge: 5000,
      });
      sendTimer = setInterval(sendPosition, SEND_MS);
    } catch (err) {
      busy = false;
      if (err.ended) return end('Reparto terminado', err.message);
      problem = err.message;
      render();
    }
  }

  function stop() {
    active = false;
    clearInterval(sendTimer);
    clearInterval(checkTimer);
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    position = null;
    wakeLock?.release?.().catch(() => {});
    wakeLock = null;
  }

  async function done() {
    if (busy || !confirm('¿Ya entregaste el pedido?')) return;
    busy = true;
    problem = '';
    render();
    try {
      await rpc('viva_repartidor_entregado');
      end('¡Entregado!', 'Gracias. Tu ubicación ya no se comparte y puedes cerrar esta página.');
    } catch (err) {
      busy = false;
      if (err.ended) return end('Reparto terminado', 'Tu ubicación ya no se comparte.');
      problem = err.message;
      render();
    }
  }

  // ---------- Carga ----------
  async function load() {
    try {
      const data = await rpc('viva_repartidor_ver');
      if (!data) return end('Enlace no válido', 'Pide al café que te envíe el enlace otra vez.');
      if (data.state !== 'on_way') {
        job = data;
        return end('Reparto terminado', 'Este pedido ya no está en camino. Tu ubicación no se comparte.');
      }
      const changed = JSON.stringify(data) !== JSON.stringify(job);
      job = data;
      if (changed && !busy) render();
    } catch (err) {
      if (!job) app.innerHTML = message('No pudimos cargar el reparto', err.message, true);
    }
  }

  app.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b?.hasAttribute('data-start')) start();
    if (b?.hasAttribute('data-done')) done();
    if (b?.hasAttribute('data-retry')) load();
  });
  // Al volver a la página se recupera la pantalla encendida y se envía la posición de inmediato.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !active) return;
    keepAwake();
    sendPosition();
  });
  window.addEventListener('hashchange', () => location.reload());

  if (!base || !cfg.anonKey) app.innerHTML = message('No disponible', 'Falta la configuración de la página.');
  else if (!/^[0-9a-f]{40}$/.test(token))
    app.innerHTML = message('Enlace incompleto', 'Abre el enlace completo que te envió el café.');
  else {
    load();
    checkTimer = setInterval(load, CHECK_MS); // por si el café cancela o cambia de motorizado
  }
})();
