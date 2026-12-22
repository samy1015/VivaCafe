/* VIVA CAFÉ · Seguimiento de un pedido: /pedido/CODIGO (o pedido.html?c=CODIGO).
   Solo consulta ese pedido, con las funciones de supabase/delivery.sql y supabase/gps.sql. */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const cfg = window.VIVA_DB_CONFIG || {};
  const base = String(cfg.url || '').replace(/\/+$/, '');
  const code = (
    new URLSearchParams(location.search).get('c') ||
    location.pathname.match(/\/pedido\/([^/]+)/)?.[1] ||
    ''
  )
    .replace(/[^0-9a-z]/gi, '')
    .toUpperCase();
  // En vivo llega el aviso al instante; esto es el respaldo por si se corta.
  const POLL_LIVE_MS = 30000,
    POLL_MS = 7000,
    MAX_PROOF = 480000;

  const esc = s =>
    String(s ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const money = n => 'S/ ' + Number(n || 0).toFixed(2);

  let order = null,
    live = false,
    timer = null,
    uploading = false,
    uploadError = '',
    client = null,
    trip = null, // reparto en curso: quién lo lleva y su recorrido
    map = null,
    confirming = false,
    tripError = '';
  // El mapa vive en un elemento propio para no reiniciarse cada vez que se redibuja la página.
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
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error('No hay conexión. Revisa tu internet e inténtalo otra vez.');
    }
    const data = await r.json().catch(() => null);
    if (!r.ok)
      throw new Error(data?.code === 'P0001' ? data.message : 'No se pudo completar. Inténtalo otra vez.');
    return data;
  }

  // ---------- Pantalla ----------
  const page = html =>
    `<div class="page"><header class="top"><div class="brand"><div><h1>VIVA CAFÉ</h1><small>Tu pedido</small></div>${order?.table ? `<span class="table-pill">Mesa ${esc(order.table)}</span>` : ''}</div><div style="height:12px"></div></header>${html}</div>`;
  const message = (title, text, retry = false) =>
    page(
      `<div class="center-msg"><h2>${title}</h2><p>${esc(text)}</p>${retry ? '<button type="button" class="retry-btn" data-retry>Reintentar</button>' : ''}</div>`,
    );
  const hour = t =>
    t ? new Date(t).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }) : '';

  function steps(o) {
    return [
      ['received', 'Recibido'],
      ['preparing', 'En preparación'],
      o.mode === 'Delivery' ? ['on_way', 'En camino'] : ['ready', 'Listo'],
      ['delivered', 'Entregado'],
    ];
  }

  function timeline(o) {
    const list = steps(o);
    // En delivery, «listo» todavía no es «en camino»: sigue en el paso de preparación.
    const shown = o.mode === 'Delivery' && o.state === 'ready' ? 'preparing' : o.state;
    const at = list.findIndex(([s]) => s === shown);
    return `<div class="card"><ol class="timeline">${list
      .map(
        ([s, label], i) =>
          `<li class="${i <= at ? 'done' : ''} ${i === at ? 'now' : ''}" ${i === at ? 'aria-current="step"' : ''}><span>${label}</span>${i <= at ? `<time>${hour(o.times?.[s])}</time>` : ''}</li>`,
      )
      .join('')}</ol></div>`;
  }

  function headline(o) {
    const waiting = o.pay?.when === 'antes' && o.pay.status !== 'verificado';
    return {
      received: waiting
        ? o.pay.status === 'en_revision'
          ? ['🔎', 'Estamos verificando tu pago', 'Apenas lo confirmemos, empezamos a prepararlo.']
          : ['💳', 'Falta tu pago', 'Paga y sube la captura para que empecemos a prepararlo.']
        : ['✅', '¡Recibimos tu pedido!', 'En breve empezamos a prepararlo.'],
      preparing: ['☕', 'Lo estamos preparando', 'Ya falta poco.'],
      ready:
        o.mode === 'Delivery'
          ? ['🛍️', 'Tu pedido está listo', 'En breve sale para tu dirección.']
          : [
              '🛎️',
              '¡Tu pedido está listo!',
              o.table ? 'Ya te lo llevamos a tu mesa.' : 'Ya puedes recogerlo.',
            ],
      on_way: ['🛵', '¡Tu pedido va en camino!', 'Ten tu celular a la mano.'],
      delivered: ['💛', '¡Pedido entregado!', 'Gracias por elegir VIVA CAFÉ.'],
      cancelled: ['✖️', 'Pedido cancelado', 'Si tienes dudas, comunícate con el café.'],
    }[o.state];
  }

  // ---------- Reparto en vivo ----------
  // El seguimiento de inDrive se muestra dentro de esta página (su sitio lo permite).
  // Otras apps se abren aparte: muchas no dejan mostrarse dentro de otra página.
  const EMBED_HOSTS = ['sharetrip.indrive.com'];
  const embeddable = url => {
    try {
      const u = new URL(url);
      return u.protocol === 'https:' && EMBED_HOSTS.includes(u.hostname);
    } catch {
      return false;
    }
  };
  // Vive en un elemento propio: así no se recarga cada vez que se redibuja la página.
  const extBox = Object.assign(document.createElement('div'), { className: 'ext-trip' });
  function showExtTrip() {
    const slot = document.getElementById('extSlot');
    if (!slot || !trip?.url) return;
    if (extBox.dataset.url !== trip.url) {
      extBox.dataset.url = trip.url;
      const f = document.createElement('iframe');
      f.src = trip.url;
      f.title = 'Seguimiento del motorizado';
      f.referrerPolicy = 'no-referrer';
      // Puede usar su mapa, pero no cambiar ni redirigir esta página.
      f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups');
      extBox.replaceChildren(f);
    }
    slot.replaceWith(extBox);
  }

  function tripCard() {
    if (!trip) return '';
    const title = `<h3>${trip.name ? 'Lo lleva ' + esc(trip.name) : 'Tu pedido en ruta'}</h3>${trip.plate ? `<p class="hint">Placa ${esc(trip.plate)}</p>` : ''}`;
    if (trip.type === 'externo' && embeddable(trip.url))
      return `<div class="card">${title}<div id="extSlot"></div>
        <a class="ghost-btn trip-link" href="${esc(trip.url)}" target="_blank" rel="noopener noreferrer">¿No carga el mapa? Ábrelo en inDrive</a>
        ${tripError ? `<div class="error" role="alert">${esc(tripError)}</div>` : ''}
        <button type="button" class="ghost-btn trip-link" data-received ${confirming ? 'disabled' : ''}>Ya recibí mi pedido</button></div>`;
    if (trip.type === 'externo')
      return `<div class="card">${title}<p>Puedes seguir al motorizado en la app que lleva tu pedido.</p>
        ${/^https:\/\//.test(trip.url || '') ? `<a class="send-btn trip-link" href="${esc(trip.url)}" target="_blank" rel="noopener noreferrer">Ver motorizado en vivo</a>` : ''}
        ${tripError ? `<div class="error" role="alert">${esc(tripError)}</div>` : ''}
        <button type="button" class="ghost-btn trip-link" data-received ${confirming ? 'disabled' : ''}>Ya recibí mi pedido</button></div>`;
    return `<div class="card">${title}<div id="mapSlot"></div><p id="tripState" class="fee-line"></p></div>`;
  }

  // Se actualiza sin redibujar la página, para que la moto avance suave.
  function updateTrip() {
    const el = document.getElementById('tripState');
    if (!el || !trip) return;
    const last = trip.trail[trip.trail.length - 1];
    if (!last) {
      el.textContent = trip.started
        ? 'Esperando la ubicación del motorizado…'
        : 'En breve verás aquí el recorrido del motorizado.';
      return;
    }
    const secs = Math.max(0, Math.round((trip.readAt - trip.lastMs + (Date.now() - trip.gotAt)) / 1000));
    const km = window.VivaMapa.distanceKm({ lat: last[0], lng: last[1] }, trip.dest);
    const near =
      km < 0.15
        ? 'Está llegando'
        : `A unos ${km < 1 ? Math.round(km * 1000) + ' m' : km.toFixed(1) + ' km'} de ti`;
    el.textContent =
      secs < 45
        ? `● En vivo · ${near}`
        : `Última ubicación hace ${secs < 90 ? secs + ' s' : Math.round(secs / 60) + ' min'} · ${near}`;
  }

  async function showTripMap() {
    const slot = document.getElementById('mapSlot');
    if (!slot || !trip?.dest) return;
    slot.replaceWith(mapBox);
    try {
      map ||= await window.VivaMapa.live(mapBox, trip.dest);
      map.refresh();
      if (trip) map.update(trip.trail);
    } catch (err) {
      mapBox.textContent = err.message;
    }
  }

  async function loadTrip() {
    if (order.state !== 'on_way') {
      trip = null;
      return;
    }
    try {
      const t = await rpc('viva_ver_entrega', { p_code: code });
      trip = t && {
        ...t,
        trail: t.trail || [],
        readAt: Date.parse(t.now),
        lastMs: Date.parse(t.lastAt || t.now),
        gotAt: Date.now(),
      };
    } catch {
      // Sin conexión (o falta gps.sql): se conserva lo último que se mostró.
    }
  }

  function payCard(o) {
    const p = o.pay;
    if (!p || o.state === 'cancelled') return '';
    if (p.status === 'verificado')
      return '<div class="card"><h3>Pago</h3><p class="ok-note">✓ Pago verificado. ¡Gracias!</p></div>';
    const a = p.account || {};
    const row = (label, value) =>
      value
        ? `<div><span><small>${label}</small><b>${esc(value)}</b></span><button type="button" class="copy-btn" data-copy="${esc(value)}">Copiar</button></div>`
        : '';
    const data =
      p.method === 'yape'
        ? row('Yape', a.number)
        : row(`Cuenta ${a.bank || ''}`.trim(), a.account) + row('CCI', a.cci);
    const intro =
      p.when === 'antes'
        ? `Paga <b>${money(o.total)}</b> por ${p.method === 'yape' ? 'Yape' : 'transferencia'} y sube la captura.`
        : `Pagas <b>${money(o.total)}</b> por ${p.method === 'yape' ? 'Yape' : 'transferencia'} al recibir tu pedido. Si prefieres, puedes pagar desde ahora.`;
    return `<div class="card"><h3>Pago</h3>
      ${p.status === 'en_revision' ? '<p class="ok-note">Recibimos tu captura. La estamos revisando.</p>' : ''}
      ${p.status === 'rechazado' ? '<div class="error" role="alert">No pudimos confirmar tu pago. Revisa la captura y súbela otra vez.</div>' : ''}
      ${p.status === 'en_revision' ? '' : `<p>${intro}</p><div class="pay-data">${data}</div>${a.name ? `<p class="hint">A nombre de ${esc(a.name)}</p>` : ''}`}
      ${uploadError ? `<div class="error" role="alert">${esc(uploadError)}</div>` : ''}
      <label class="${p.status === 'en_revision' ? 'ghost-btn' : 'send-btn'} upload-btn">${uploading ? 'Subiendo…' : p.status === 'en_revision' ? 'Cambiar captura' : 'Subir captura del pago'}<input type="file" id="proof" accept="image/*" ${uploading ? 'disabled' : ''}></label></div>`;
  }

  // Botón para recibir los avisos del pedido por WhatsApp (abre el chat con el bot y el código escrito).
  let waNumber = '';
  rpc('viva_wa_publico', {})
    .then(d => {
      waNumber = String(d?.numero || '').replace(/\D/g, '');
      if (waNumber && order && !uploading) render();
    })
    .catch(() => {}); // sin bot configurado no se muestra
  function waCard(o) {
    if (!waNumber || o.mode === 'En local' || ['delivered', 'cancelled'].includes(o.state)) return '';
    const text = `Hola, quiero recibir avisos de mi pedido ${o.code}`;
    return `<div class="card wa-card"><h3>Avisos por WhatsApp</h3><p>Te escribimos cuando tu pedido cambie. Toca el botón y envía el mensaje tal como aparece.</p>
      <a class="send-btn wa-alert-btn" href="https://wa.me/${waNumber}?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">Recibir avisos por WhatsApp</a></div>`;
  }

  function render() {
    const o = order,
      h = headline(o);
    app.innerHTML =
      page(`<section class="tracker-head" aria-live="polite"><div class="big">${h[0]}</div><h2>${h[1]}</h2><p>${h[2]}</p>
        <p>${o.number != null ? `Pedido <b>#${esc(o.number)}</b> · ` : ''}Código <span class="code">${esc(o.code)}</span></p></section>
      ${tripCard()}
      ${o.state === 'cancelled' ? '' : timeline(o)}
      ${payCard(o)}
      ${waCard(o)}
      <div class="card"><h3>${o.firstName ? `Pedido de ${esc(o.firstName)}` : 'Tu pedido'}</h3>
        ${o.items.map(i => `<div class="line"><span><b>${esc(i.qty)} × ${esc(i.name)}</b></span><span>${money(i.qty * i.price)}</span></div>`).join('')}
        ${o.mode === 'Delivery' ? `<div class="sum-row"><span>Envío</span><span>${money(o.deliveryFee)}</span></div>` : ''}
        <div class="total"><span>Total</span><span>${money(o.total)}</span></div></div>
      ${['delivered', 'cancelled'].includes(o.state) ? '' : '<p class="hint" style="text-align:center">Esta página se actualiza sola. Guarda el enlace para volver a verla.</p>'}
      <p style="text-align:center"><a class="ghost-btn" style="display:inline-block;text-decoration:none" href="pedir.html${o.table ? `?mesa=${encodeURIComponent(o.table)}` : ''}">Hacer otro pedido</a></p>`);
    updateTrip();
    showTripMap();
    showExtTrip();
  }

  // ---------- Actualización ----------
  const finished = () =>
    order &&
    (order.state === 'cancelled' ||
      (order.state === 'delivered' && (!order.pay || order.pay.status === 'verificado')));

  async function refresh() {
    clearTimeout(timer);
    try {
      const data = await rpc('viva_ver_pedido', { p_code: code });
      if (!data) {
        order = null;
        app.innerHTML = message(
          'No encontramos este pedido',
          'Revisa que el enlace o el código esté completo.',
        );
        client?.removeAllChannels();
        return;
      }
      const tripKey = () => trip && [trip.type, trip.name, trip.plate, trip.url].join('|');
      const before = JSON.stringify(order) + tripKey();
      order = data;
      await loadTrip();
      if (before !== JSON.stringify(order) + tripKey()) {
        if (!uploading) render();
      } else if (trip) {
        updateTrip();
        map?.update(trip.trail);
      }
      connect();
    } catch (err) {
      if (!order) {
        app.innerHTML = message('No pudimos cargar tu pedido', err.message, true);
        return;
      }
    }
    if (!finished())
      timer = setTimeout(refresh, live && !trip ? POLL_LIVE_MS : trip && live ? 15000 : POLL_MS);
    else client?.removeAllChannels();
  }

  // El canal lleva el código del pedido y solo avisa «hubo un cambio»; los datos se consultan aparte.
  function connect() {
    if (client || finished()) return;
    client = { removeAllChannels() {} }; // evita cargar la librería dos veces
    const s = document.createElement('script');
    s.src = 'js/vendor/supabase.js';
    s.onload = () => {
      client = window.supabase.createClient(base, cfg.anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      client
        .channel('pedido:' + order.code)
        .on('broadcast', { event: 'cambio' }, refresh)
        .subscribe(status => {
          const was = live;
          live = status === 'SUBSCRIBED';
          if (live && !was) refresh(); // por si algo cambió mientras se conectaba
        });
    };
    document.head.append(s);
  }

  // ---------- Captura del pago ----------
  // Se reduce antes de subirla: pesa poco y sigue siendo legible.
  function compress(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file),
        img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const canvas = document.createElement('canvas');
        for (const [side, q] of [
          [1400, 0.75],
          [1200, 0.6],
          [900, 0.5],
        ]) {
          const k = Math.min(1, side / Math.max(img.width, img.height));
          canvas.width = Math.max(1, Math.round(img.width * k));
          canvas.height = Math.max(1, Math.round(img.height * k));
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const data = canvas.toDataURL('image/jpeg', q);
          if (data.length <= MAX_PROOF) return resolve(data);
        }
        reject(new Error('La imagen es demasiado grande.'));
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('No pudimos leer esa imagen. Prueba con otra captura.'));
      };
      img.src = url;
    });
  }

  app.addEventListener('change', async e => {
    const file = e.target.id === 'proof' && e.target.files[0];
    if (!file) return;
    uploading = true;
    uploadError = '';
    render();
    try {
      await rpc('viva_subir_comprobante', { p_code: code, p_image: await compress(file) });
    } catch (err) {
      uploadError = err.message;
    }
    uploading = false;
    render();
    refresh();
  });
  app.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (b?.hasAttribute('data-retry')) refresh();
    if (b?.hasAttribute('data-received') && confirm('¿Confirmas que ya recibiste tu pedido?')) {
      confirming = true;
      tripError = '';
      render();
      try {
        await rpc('viva_confirmar_recibido', { p_code: code });
      } catch (err) {
        tripError = err.message;
      }
      confirming = false;
      render();
      refresh();
    }
    if (b?.dataset.copy) {
      try {
        await navigator.clipboard.writeText(b.dataset.copy);
        b.textContent = 'Copiado';
      } catch {
        b.textContent = 'Cópialo a mano';
      }
    }
  });
  setInterval(updateTrip, 5000); // mantiene al día el «hace X»
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && order && !finished()) refresh();
  });

  if (!base || !cfg.anonKey) app.innerHTML = message('No disponible', 'Falta la configuración de la página.');
  else if (!code) app.innerHTML = message('Falta el código', 'Abre el enlace completo que te dio el café.');
  else refresh();
})();
