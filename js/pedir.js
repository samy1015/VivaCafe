/* VIVA CAFÉ · Página pública para que el cliente haga su pedido (por link o por QR de mesa).
   No usa sesión ni guarda nada en el navegador: lee la carta y envía el pedido mediante
   las funciones de supabase/pedidos-clientes.sql y supabase/delivery.sql. */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const cfg = window.VIVA_DB_CONFIG || {};
  const base = String(cfg.url || '').replace(/\/+$/, '');
  const table = (new URLSearchParams(location.search).get('mesa') || '').trim().slice(0, 10);
  // Desde el bot de WhatsApp llega ?tel=51987654321: el celular ya aparece escrito.
  const botPhone = (() => {
    const t = (new URLSearchParams(location.search).get('tel') || '').replace(/\D/g, '').slice(0, 15);
    if (/^51\d{9}$/.test(t)) return t.slice(2).replace(/(\d{3})(?=\d)/g, '$1 ');
    return t.length >= 8 ? '+' + t : '';
  })();
  const POLL_MS = 5000;

  const esc = s =>
    String(s ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const money = n => 'S/ ' + Number(n || 0).toFixed(2);
  // Para buscar sin importar mayúsculas ni tildes («cafe» encuentra «Café»).
  const plain = s =>
    String(s ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const upper = s => String(s ?? '').toLocaleUpperCase('es');

  let menu = { categories: [], products: [] },
    cart = new Map(), // id del producto → cantidad
    activeCat = 'TODOS',
    query = '', // texto del buscador
    view = 'menu', // menu | cart
    sending = false,
    trackTimer = null,
    config = { delivery: null, methods: [] }, // zonas de envío y formas de pago activas
    picker = null, // mapa del punto de entrega
    form = {
      mode: 'Recojo',
      name: '',
      phone: botPhone,
      address: '',
      reference: '',
      note: '',
      point: null,
      payMethod: '',
      payWhen: '',
    };
  // El mapa vive en un elemento propio: así no se reinicia cada vez que se redibuja el formulario.
  const mapBox = Object.assign(document.createElement('div'), { className: 'map-box' });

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
        body: JSON.stringify(body || {}),
      });
    } catch {
      throw new Error('No hay conexión. Revisa tu internet e inténtalo otra vez.');
    }
    const text = await r.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!r.ok) {
      if (r.status === 404) throw new Error('Los pedidos en línea aún no están activados.');
      // Los mensajes de la base de datos (raise exception) ya vienen en español.
      throw new Error(
        data?.code === 'P0001' && data?.message ? data.message : 'No se pudo completar. Inténtalo otra vez.',
      );
    }
    return data;
  }

  const productById = id => menu.products.find(p => String(p.id) === String(id));
  const cartLines = () =>
    [...cart].map(([id, qty]) => ({ p: productById(id), qty })).filter(l => l.p && l.qty > 0);
  const cartCount = () => cartLines().reduce((s, l) => s + l.qty, 0);
  const cartTotal = () => cartLines().reduce((s, l) => s + l.qty * Number(l.p.price || 0), 0);

  // Envío según la distancia en línea recta al café.
  function delivery() {
    if (table || form.mode !== 'Delivery' || !config.delivery) return { needed: false, fee: 0 };
    if (!form.point)
      return { needed: true, fee: null, text: 'Marca el punto de entrega para calcular el envío.' };
    const km = VivaMapa.distanceKm(config.delivery, form.point),
      fee = VivaMapa.feeFor(km, config.delivery.tiers);
    return fee == null
      ? {
          needed: true,
          fee: null,
          bad: true,
          text: `Estás a ${km.toFixed(1)} km: fuera de nuestra zona de delivery.`,
        }
      : { needed: true, fee, text: `Envío: ${money(fee)} · a ${km.toFixed(1)} km del café` };
  }
  const grandTotal = () => cartTotal() + (delivery().fee || 0);

  function setQty(id, qty) {
    qty = Math.max(0, Math.min(50, qty));
    if (qty) cart.set(String(id), qty);
    else cart.delete(String(id));
  }

  const stepper = (id, qty) =>
    `<span class="stepper"><button type="button" data-dec="${esc(id)}" aria-label="Quitar uno">−</button><b>${qty}</b><button type="button" data-inc="${esc(id)}" aria-label="Agregar uno">+</button></span>`;

  function header() {
    return `<header class="top"><div class="brand"><div><h1>VIVA CAFÉ</h1><small>${table ? 'Pide desde tu mesa' : 'Haz tu pedido'}</small></div>${table ? `<span class="table-pill">Mesa ${esc(table)}</span>` : ''}</div><input id="menuSearch" class="search" type="search" enterkeyhint="search" autocomplete="off" aria-label="Buscar en la carta" placeholder="Buscar en la carta…" value="${esc(query)}">${chips()}</header>`;
  }

  // Solo las categorías que tienen productos, en el orden de la carta.
  function usedCategories() {
    const used = new Set(menu.products.map(p => p.category));
    const ordered = menu.categories.filter(c => used.has(c));
    used.forEach(c => !ordered.includes(c) && ordered.push(c));
    return ordered;
  }

  function chips() {
    return `<nav class="chips">${['TODOS', ...usedCategories()]
      .map(
        c =>
          `<button type="button" class="chip ${activeCat === c ? 'selected' : ''}" data-cat="${esc(c)}">${esc(upper(c))}</button>`,
      )
      .join('')}</nav>`;
  }

  function itemCard(p) {
    const qty = cart.get(String(p.id)) || 0;
    const img = p.image
      ? `<img src="${esc(p.image)}" alt="" loading="lazy" onerror="this.outerHTML='<div class=&quot;noimg&quot;>☕</div>'">`
      : '<div class="noimg">☕</div>';
    return `<article class="item">${img}<div><h3>${esc(p.name)}</h3>${p.desc ? `<p>${esc(p.desc)}</p>` : '<p></p>'}<div class="item-foot"><span class="price">${money(p.price)}</span>${qty ? stepper(p.id, qty) : `<button type="button" class="add-btn" data-inc="${esc(p.id)}">Agregar</button>`}</div></div></article>`;
  }

  // Productos de la categoría elegida o, si hay texto en el buscador, los que coinciden en toda la carta.
  function menuList() {
    const words = plain(query).split(/\s+/).filter(Boolean);
    const matches = p => {
      const text = plain(`${p.name} ${p.category} ${p.desc || ''}`);
      return words.every(w => text.includes(w));
    };
    const cats = activeCat === 'TODOS' ? usedCategories() : [activeCat];
    const body = cats
      .map(c => {
        const list = menu.products.filter(p => p.category === c && matches(p));
        return list.length ? `<h2 class="cat-title">${esc(upper(c))}</h2>${list.map(itemCard).join('')}` : '';
      })
      .join('');
    if (body) return body;
    return `<p class="muted-note">${words.length ? `No encontramos «${esc(query.trim())}» en la carta.` : 'Por ahora no hay productos en la carta.'}</p>`;
  }

  function renderMenu() {
    const n = cartCount();
    app.innerHTML = `<div class="page">${header()}<div id="menuList" aria-live="polite">${menuList()}</div></div>${
      n
        ? `<div class="cart-bar"><button type="button" data-open-cart><span><span class="count">${n}</span>Ver mi pedido</span><span>${money(cartTotal())}</span></button></div>`
        : ''
    }`;
  }

  const radios = (name, title, options) =>
    `<fieldset><legend>${title}</legend><div class="modes">${options
      .map(
        ([value, label]) =>
          `<label><input type="radio" name="${name}" value="${value}" ${form[name] === value ? 'checked' : ''}><div>${label}</div></label>`,
      )
      .join('')}</div></fieldset>`;

  // Envío, total y botón: se actualizan sin redibujar el formulario al mover el pin.
  function updateTotals() {
    const d = delivery(),
      put = (id, text) => document.getElementById(id) && (document.getElementById(id).textContent = text);
    put('sumFee', d.fee == null ? 'Por calcular' : money(d.fee));
    put('sumTotal', money(grandTotal()));
    put('sendBtn', sending ? 'Enviando…' : `Enviar pedido · ${money(grandTotal())}`);
    put('feeLine', d.text || '');
    document.getElementById('feeLine')?.classList.toggle('bad', Boolean(d.bad));
  }

  async function showMap() {
    const slot = document.getElementById('mapSlot');
    if (!slot) return;
    slot.replaceWith(mapBox);
    if (picker) return picker.refresh?.();
    picker = {}; // en camino
    try {
      picker = await VivaMapa.picker(mapBox, {
        center: config.delivery,
        point: form.point,
        onPick: p => {
          form.point = p;
          const warning = app.querySelector('.error');
          if (warning) warning.hidden = true; // ya no aplica «Marca en el mapa…»
          updateTotals();
        },
      });
    } catch (err) {
      picker = null;
      mapBox.textContent = err.message;
    }
  }

  function renderCart(error = '') {
    const lines = cartLines();
    if (!lines.length) {
      view = 'menu';
      return render();
    }
    const modeFields = table
      ? `<label><span>Tu nombre (opcional)</span><input id="fName" maxlength="60" autocomplete="name" value="${esc(form.name)}" placeholder="Para llamarte cuando esté listo"></label>`
      : `${radios('mode', '¿Cómo lo quieres?', [['Recojo', 'Recojo en el local'], ...(config.delivery ? [['Delivery', 'Delivery']] : [])])}
         <label><span>Tu nombre</span><input id="fName" maxlength="60" autocomplete="name" value="${esc(form.name)}" required></label>
         <label><span>Celular</span><input id="fPhone" type="tel" inputmode="tel" maxlength="20" autocomplete="tel" value="${esc(form.phone)}" placeholder="Ej. 987 654 321" required></label>
         ${
           form.mode === 'Delivery'
             ? `<label><span>Dirección de entrega</span><input id="fAddress" maxlength="200" autocomplete="street-address" value="${esc(form.address)}" placeholder="Calle, número, piso" required></label>
                <label><span>Referencia (opcional)</span><input id="fReference" maxlength="200" value="${esc(form.reference)}" placeholder="Ej. frente al parque"></label>
                <fieldset><legend>Punto de entrega</legend><button type="button" class="copy-btn locate-btn" data-locate>📍 Usar mi ubicación</button><div id="mapSlot"></div>
                <p class="hint">Toca el mapa o arrastra el pin hasta tu puerta.</p><p id="feeLine" class="fee-line" aria-live="polite"></p></fieldset>`
             : ''
         }
         ${
           config.methods.length
             ? radios(
                 'payMethod',
                 '¿Cómo vas a pagar?',
                 [
                   ['yape', 'Yape'],
                   ['transferencia', 'Transferencia'],
                 ].filter(([v]) => config.methods.includes(v)),
               ) +
               radios('payWhen', '¿Cuándo pagas?', [
                 ['antes', 'Ahora'],
                 ['al_recibir', 'Al recibir'],
               ]) +
               '<p class="hint">Si pagas ahora, al enviar el pedido verás a dónde pagar y podrás subir la captura.</p>'
             : ''
         }`;
    app.innerHTML = `<div class="sheet"><div class="page"><div class="sheet-head"><button type="button" class="back-btn" data-close-cart aria-label="Volver a la carta">←</button><h2>Mi pedido${table ? ` · Mesa ${esc(table)}` : ''}</h2></div>
      ${lines.map(l => `<div class="line"><span><b>${esc(l.p.name)}</b><small>${money(l.p.price)} c/u</small></span>${stepper(l.p.id, l.qty)}</div>`).join('')}
      ${delivery().needed ? `<div class="sum-row"><span>Productos</span><span>${money(cartTotal())}</span></div><div class="sum-row"><span>Envío</span><span id="sumFee"></span></div>` : ''}
      <div class="total"><span>Total</span><span id="sumTotal"></span></div>
      <form id="orderForm" novalidate>${modeFields}
        <label><span>Comentario (opcional)</span><textarea id="fNote" maxlength="300" placeholder="Ej. sin azúcar, leche deslactosada…">${esc(form.note)}</textarea></label>
        ${error ? `<div class="error" role="alert">${esc(error)}</div>` : ''}
        <button class="send-btn" id="sendBtn" type="submit" ${sending ? 'disabled' : ''}></button>
      </form></div></div>`;
    updateTotals();
    showMap();
    if (error) app.querySelector('.error').scrollIntoView({ block: 'center' });
  }

  function render() {
    if (view === 'cart') renderCart();
    else renderMenu();
  }

  function readForm() {
    const v = id => document.getElementById(id)?.value ?? '';
    form.name = v('fName');
    form.note = v('fNote');
    if (!table) {
      form.phone = v('fPhone');
      if (document.getElementById('fAddress')) {
        form.address = v('fAddress');
        form.reference = v('fReference');
      }
      for (const name of ['mode', 'payMethod', 'payWhen'])
        form[name] = document.querySelector(`input[name="${name}"]:checked`)?.value || form[name];
    }
  }

  function validate() {
    if (table) return '';
    if (form.name.trim().length < 2) return 'Escribe tu nombre.';
    if (!/^[0-9 +()-]{6,20}$/.test(form.phone.trim())) return 'Escribe un número de celular válido.';
    if (form.mode === 'Delivery' && form.address.trim().length < 5) return 'Escribe la dirección de entrega.';
    const d = delivery();
    if (d.needed && d.fee == null)
      return d.bad ? `${d.text} Puedes elegir recojo en el local.` : 'Marca en el mapa el punto de entrega.';
    if (config.methods.length && !form.payMethod) return 'Elige cómo vas a pagar.';
    if (config.methods.length && !form.payWhen) return 'Elige si pagas ahora o al recibir.';
    return '';
  }

  async function send() {
    if (sending) return;
    readForm();
    const problem = validate();
    if (problem) return renderCart(problem);
    sending = true;
    renderCart();
    try {
      const isDelivery = !table && form.mode === 'Delivery';
      const code = await rpc('viva_crear_pedido', {
        p: {
          mode: table ? 'En local' : form.mode,
          table,
          name: form.name.trim(),
          phone: table ? '' : form.phone.trim(),
          address: isDelivery ? form.address.trim() : '',
          reference: isDelivery ? form.reference.trim() : '',
          lat: isDelivery ? form.point.lat : null,
          lng: isDelivery ? form.point.lng : null,
          note: form.note.trim(),
          payMethod: table ? '' : form.payMethod,
          payWhen: table ? '' : form.payWhen,
          total: Number(grandTotal().toFixed(2)),
          items: cartLines().map(l => ({ id: l.p.id, qty: l.qty })),
        },
      });
      cart.clear();
      form.note = '';
      sending = false;
      view = 'menu';
      location.href = trackUrl(code);
    } catch (err) {
      sending = false;
      // Si cambió la carta, un precio o el envío, se actualiza antes de mostrar el aviso.
      if (/ya no está disponible|precios cambiaron|delivery/.test(err.message)) await loadMenu(true);
      if (form.mode === 'Delivery' && !config.delivery) form.mode = 'Recojo';
      if (cartLines().length) renderCart(err.message);
      else render();
    }
  }

  // Página de seguimiento: /pedido/CODIGO, o pedido.html?c=CODIGO donde no hay direcciones cortas.
  function trackUrl(code) {
    const short = location.protocol === 'https:' && !location.hostname.endsWith('github.io');
    return new URL(short ? `pedido/${code}` : `pedido.html?c=${code}`, location.href).href;
  }

  // ---------- Seguimiento de los pedidos anteriores a delivery.sql (enlaces ya enviados) ----------
  const STEPS = ['received', 'preparing', 'ready', 'delivered'];
  function renderTracker(status) {
    const s = status?.state || 'pending';
    const at = STEPS.indexOf(s);
    const info = {
      pending: ['⏳', 'Pedido enviado', 'Esperando que el café lo reciba…'],
      received: ['✅', '¡Recibimos tu pedido!', 'En breve empezamos a prepararlo.'],
      preparing: ['☕', 'Lo estamos preparando', 'Ya falta poco.'],
      ready: [
        '🛎️',
        '¡Tu pedido está listo!',
        table ? 'Ya te lo llevamos a tu mesa.' : 'Ya puedes recogerlo.',
      ],
      delivered: ['💛', '¡Pedido entregado!', 'Gracias por elegir VIVA CAFÉ.'],
      cancelled: ['✖️', 'Pedido cancelado', 'Si tienes dudas, consulta en el local.'],
      unknown: ['🔍', 'No encontramos este pedido', 'Puede que el enlace esté incompleto.'],
    }[s] || ['⏳', 'Pedido enviado', ''];
    app.innerHTML = `<div class="page"><header class="top"><div class="brand"><div><h1>VIVA CAFÉ</h1><small>Tu pedido</small></div>${table ? `<span class="table-pill">Mesa ${esc(table)}</span>` : ''}</div><div style="height:12px"></div></header>
      <section class="tracker" aria-live="polite"><div class="big">${info[0]}</div><h2>${info[1]}</h2>
      ${status?.number != null ? `<p>Tu número de pedido</p><div class="num">#${esc(status.number)}</div>` : ''}
      <p>${info[2]}</p>
      ${s !== 'cancelled' && s !== 'unknown' ? `<div class="steps">${['Recibido', 'Preparando', 'Listo', 'Entregado'].map((t, i) => `<div class="${i <= at ? 'done' : ''}">${t}</div>`).join('')}</div>` : ''}
      ${s !== 'pending' && s !== 'received' && s !== 'preparing' ? '' : '<p class="hint">Esta página se actualiza sola.</p>'}
      <button type="button" class="ghost-btn" data-new-order>Hacer otro pedido</button></section></div>`;
    return ['pending', 'received', 'preparing', 'ready'].includes(s);
  }

  async function track(id) {
    clearTimeout(trackTimer);
    let status = null;
    try {
      status = await rpc('viva_web_order_status', { p_id: id });
    } catch {
      status = null; // sin conexión: se mantiene lo último mostrado y se reintenta
    }
    if (currentOrderId() !== id) return;
    const keepGoing = status ? renderTracker(status) : true;
    if (!status && !app.querySelector('.tracker')) renderTracker({ state: 'pending' });
    if (keepGoing) trackTimer = setTimeout(() => track(id), POLL_MS);
  }

  function currentOrderId() {
    const m = location.hash.match(/pedido=([0-9a-f-]{36})/i);
    return m ? m[1] : null;
  }

  // ---------- Carga y navegación ----------
  async function loadMenu(silent = false) {
    try {
      const [newMenu, newConfig] = await Promise.all([rpc('viva_public_menu'), rpc('viva_config_publica')]);
      menu = newMenu || { categories: [], products: [] };
      config = { delivery: newConfig?.delivery || null, methods: newConfig?.methods || [] };
      if (config.methods.length === 1) form.payMethod = config.methods[0];
      menu.products = (menu.products || []).filter(p => p && p.id != null && p.name);
      menu.categories = menu.categories || [];
      // Se quitan del carrito los productos que ya no están en la carta.
      [...cart.keys()].forEach(id => !productById(id) && cart.delete(id));
      if (activeCat !== 'TODOS' && !usedCategories().includes(activeCat)) activeCat = 'TODOS';
      if (!currentOrderId() && !silent) render();
    } catch (err) {
      if (!silent)
        app.innerHTML = `<div class="center-msg"><h2>No pudimos cargar la carta</h2><p>${esc(err.message)}</p><button type="button" class="retry-btn" data-retry>Reintentar</button></div>`;
    }
  }

  function route() {
    clearTimeout(trackTimer);
    const id = currentOrderId();
    if (id) {
      renderTracker({ state: 'pending' });
      track(id);
    } else {
      view = 'menu';
      query = '';
      if (menu.products.length) render();
      else loadMenu();
    }
  }

  app.addEventListener('click', e => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.cat) {
      activeCat = t.dataset.cat;
      query = '';
      renderMenu();
      window.scrollTo({ top: 0 });
    } else if (t.dataset.inc != null || t.dataset.dec != null) {
      if (view === 'cart') readForm();
      const id = t.dataset.inc ?? t.dataset.dec;
      setQty(id, (cart.get(String(id)) || 0) + (t.dataset.inc != null ? 1 : -1));
      render();
    } else if (t.hasAttribute('data-open-cart')) {
      view = 'cart';
      renderCart();
      window.scrollTo({ top: 0 });
    } else if (t.hasAttribute('data-close-cart')) {
      readForm();
      view = 'menu';
      renderMenu();
    } else if (t.hasAttribute('data-locate')) {
      t.disabled = true;
      Promise.resolve(picker?.locate?.())
        .catch(err => {
          const line = document.getElementById('feeLine');
          if (line) line.textContent = err.message;
        })
        .finally(() => (t.disabled = false));
    } else if (t.hasAttribute('data-new-order')) {
      history.replaceState(null, '', location.pathname + location.search);
      route();
    } else if (t.hasAttribute('data-retry')) {
      app.innerHTML = '<div class="center-msg">Cargando la carta…</div>';
      loadMenu();
    }
  });
  // Al escribir solo se redibuja la lista, para no perder el cursor del buscador.
  app.addEventListener('input', e => {
    if (e.target.id !== 'menuSearch') return;
    query = e.target.value;
    if (activeCat !== 'TODOS') {
      activeCat = 'TODOS';
      app.querySelectorAll('.chip').forEach(c => c.classList.toggle('selected', c.dataset.cat === activeCat));
    }
    document.getElementById('menuList').innerHTML = menuList();
    window.scrollTo({ top: 0 });
  });
  app.addEventListener('keydown', e => {
    if (e.target.id === 'menuSearch' && e.key === 'Enter') e.target.blur(); // cierra el teclado del celular
  });
  app.addEventListener('change', e => {
    if (e.target.name === 'mode') {
      readForm();
      renderCart();
    } else if (e.target.type === 'radio') readForm();
  });
  app.addEventListener('submit', e => {
    e.preventDefault();
    send();
  });
  window.addEventListener('hashchange', route);

  if (!base || !cfg.anonKey) {
    app.innerHTML =
      '<div class="center-msg"><h2>No disponible</h2><p>Falta la configuración de la carta.</p></div>';
    return;
  }
  route();
})();
