/* VIVA CAFÉ · Página pública para que el cliente haga su pedido (por link o por QR de mesa).
   No usa sesión ni guarda nada en el navegador: lee la carta y envía el pedido mediante
   las funciones de supabase/pedidos-clientes.sql. */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const cfg = window.VIVA_DB_CONFIG || {};
  const base = String(cfg.url || '').replace(/\/+$/, '');
  const table = (new URLSearchParams(location.search).get('mesa') || '').trim().slice(0, 10);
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
    form = { mode: 'Recojo', name: '', phone: '', address: '', note: '' };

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

  function renderCart(error = '') {
    const lines = cartLines();
    if (!lines.length) {
      view = 'menu';
      return render();
    }
    const modeFields = table
      ? `<label><span>Tu nombre (opcional)</span><input id="fName" maxlength="60" autocomplete="name" value="${esc(form.name)}" placeholder="Para llamarte cuando esté listo"></label>`
      : `<fieldset><legend>¿Cómo lo quieres?</legend><div class="modes">${['Recojo', 'Delivery']
          .map(
            m =>
              `<label><input type="radio" name="mode" value="${m}" ${form.mode === m ? 'checked' : ''}><div>${m === 'Recojo' ? 'Recojo en el local' : 'Delivery'}</div></label>`,
          )
          .join('')}</div></fieldset>
         <label><span>Tu nombre</span><input id="fName" maxlength="60" autocomplete="name" value="${esc(form.name)}" required></label>
         <label><span>Celular</span><input id="fPhone" type="tel" inputmode="tel" maxlength="20" autocomplete="tel" value="${esc(form.phone)}" placeholder="Ej. 987 654 321" required></label>
         ${
           form.mode === 'Delivery'
             ? `<label><span>Dirección de entrega</span><input id="fAddress" maxlength="200" autocomplete="street-address" value="${esc(form.address)}" placeholder="Calle, número, referencia" required></label><p class="hint">El costo del delivery te lo confirmará el café.</p>`
             : ''
         }`;
    app.innerHTML = `<div class="sheet"><div class="page"><div class="sheet-head"><button type="button" class="back-btn" data-close-cart aria-label="Volver a la carta">←</button><h2>Mi pedido${table ? ` · Mesa ${esc(table)}` : ''}</h2></div>
      ${lines.map(l => `<div class="line"><span><b>${esc(l.p.name)}</b><small>${money(l.p.price)} c/u</small></span>${stepper(l.p.id, l.qty)}</div>`).join('')}
      <div class="total"><span>Total</span><span>${money(cartTotal())}</span></div>
      <form id="orderForm" novalidate>${modeFields}
        <label><span>Comentario (opcional)</span><textarea id="fNote" maxlength="300" placeholder="Ej. sin azúcar, leche deslactosada…">${esc(form.note)}</textarea></label>
        ${error ? `<div class="error" role="alert">${esc(error)}</div>` : ''}
        <button class="send-btn" type="submit" ${sending ? 'disabled' : ''}>${sending ? 'Enviando…' : `Enviar pedido · ${money(cartTotal())}`}</button>
      </form></div></div>`;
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
      if (document.getElementById('fAddress')) form.address = v('fAddress');
      form.mode = document.querySelector('input[name="mode"]:checked')?.value || form.mode;
    }
  }

  function validate() {
    if (table) return '';
    if (form.name.trim().length < 2) return 'Escribe tu nombre.';
    if (!/^[0-9 +()-]{6,20}$/.test(form.phone.trim())) return 'Escribe un número de celular válido.';
    if (form.mode === 'Delivery' && form.address.trim().length < 5) return 'Escribe la dirección de entrega.';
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
      const id = await rpc('viva_place_order', {
        p: {
          mode: table ? 'En local' : form.mode,
          table,
          name: form.name.trim(),
          phone: table ? '' : form.phone.trim(),
          address: !table && form.mode === 'Delivery' ? form.address.trim() : '',
          note: form.note.trim(),
          items: cartLines().map(l => ({ id: l.p.id, qty: l.qty })),
        },
      });
      cart.clear();
      form.note = '';
      sending = false;
      // El número de seguimiento va en la dirección: al recargar se sigue viendo el estado.
      location.hash = 'pedido=' + id;
    } catch (err) {
      sending = false;
      renderCart(err.message);
      if (/ya no está disponible/.test(err.message)) loadMenu(true);
    }
  }

  // ---------- Seguimiento del pedido ----------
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
      menu = (await rpc('viva_public_menu', {})) || { categories: [], products: [] };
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
    }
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
