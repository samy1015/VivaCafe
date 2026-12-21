/* VIVA CAFÉ · Pedidos que hacen los clientes desde pedir.html (link o QR de mesa).
   - Cada pocos segundos toma los pedidos nuevos de la base de datos y los pasa a Pedidos.
   - Agrega en Pedidos el botón «Link y QR para clientes». */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const POLL_MS = 5000,
    MISSING_SQL_RETRY_MS = 60000;
  const read = (k, d = []) => {
    try {
      return JSON.parse(localStorage.getItem('viva_' + k)) ?? d;
    } catch {
      return d;
    }
  };
  const write = (k, v) => {
    localStorage.setItem('viva_' + k, JSON.stringify(v));
    window.dispatchEvent(new Event('viva-update'));
  };
  const esc = s =>
    String(s ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const notify = m => (window.notify ? window.notify(m) : null);
  const localDay = d =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const digits = s => String(s || '').replace(/\D/g, '');

  // ---------- Recepción de pedidos ----------
  let busy = false,
    timer = null;

  function chime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [880, 1175].forEach((f, i) => {
        const o = ctx.createOscillator(),
          g = ctx.createGain();
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
        g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.18 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.35);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + i * 0.18);
        o.stop(ctx.currentTime + i * 0.18 + 0.4);
      });
      setTimeout(() => ctx.close(), 1200);
    } catch {
      /* sin sonido: no pasa nada */
    }
  }

  function toOrder(row, orders, customers) {
    const d = row.data || {},
      created = new Date(row.created || Date.now()),
      phone = String(d.phone || '').trim();
    // Si el celular ya está registrado en Clientes, el pedido se asocia a ese cliente;
    // si no, se registra como cliente nuevo (para que sume en recompensas).
    let customer = phone ? customers.find(c => digits(c.phone) && digits(c.phone) === digits(phone)) : null,
      newCustomer = null;
    if (!customer && d.name && phone) {
      newCustomer = {
        id: Date.now() + Math.floor(Math.random() * 1000),
        name: String(d.name).trim(),
        phone,
        email: '',
        consent: false,
        created: localDay(new Date()),
      };
      customer = newCustomer;
    }
    const items = (Array.isArray(d.items) ? d.items : []).map(x => ({
      productId: x.productId ?? null,
      name: String(x.name || ''),
      qty: Number(x.qty || 1),
      price: Number(x.price || 0),
    }));
    const productTotal = items.reduce((s, x) => s + x.qty * x.price, 0);
    return {
      newCustomer,
      order: {
        id: orders.reduce((m, o) => Math.max(m, Number(o.id) || 0), 0) + 1,
        customerId: customer?.id ?? null,
        customerName: customer?.name || d.name || (d.table ? `Mesa ${d.table}` : 'Cliente web'),
        items,
        productTotal,
        total: productTotal,
        deliveryFee: 0,
        mode: ['En local', 'Recojo', 'Delivery'].includes(d.mode) ? d.mode : 'Recojo',
        state: 'received',
        date: localDay(created),
        time: created.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }),
        source: d.table ? 'qr' : 'link',
        webId: row.web_id,
        table: d.table || null,
        phone: phone || null,
        address: d.address || null,
        note: d.note || null,
      },
    };
  }

  async function pull() {
    clearTimeout(timer);
    let next = POLL_MS;
    if (!busy && window.VivaDB?.rpc) {
      busy = true;
      try {
        const rows = (await window.VivaDB.rpc('viva_claim_web_orders')) || [];
        if (rows.length) {
          const orders = read('orders', []),
            customers = read('customers', []),
            known = new Set(orders.map(o => o.webId).filter(Boolean)),
            added = [];
          let customersChanged = false;
          rows
            .slice()
            .sort((a, b) => new Date(a.created) - new Date(b.created))
            .forEach(row => {
              if (known.has(row.web_id)) return; // ya se había pasado (otra pestaña o un reintento)
              const { order, newCustomer } = toOrder(row, orders, customers);
              if (newCustomer) {
                customers.push(newCustomer);
                customersChanged = true;
              }
              orders.push(order);
              known.add(row.web_id);
              added.push(order);
            });
          if (customersChanged) write('customers', customers);
          if (added.length) write('orders', orders);
          await window.VivaDB.flush();
          // Solo se marcan como recibidos cuando ya quedaron guardados en Pedidos. Si no,
          // en un minuto se vuelven a tomar y no se duplican (se reconocen por webId).
          if (!window.VivaDB.pendingCount())
            await window.VivaDB.rpc('viva_finish_web_orders', { ids: rows.map(r => r.web_id) });
          if (added.length) {
            chime();
            notify(
              added.length === 1
                ? `Nuevo pedido de cliente: #${added[0].id}${added[0].table ? ` · Mesa ${added[0].table}` : ''}`
                : `${added.length} pedidos nuevos de clientes.`,
            );
          }
        }
      } catch (err) {
        // Falta ejecutar supabase/pedidos-clientes.sql: se reintenta con calma.
        if (err.status === 404 || err.code === 'PGRST202') next = MISSING_SQL_RETRY_MS;
      } finally {
        busy = false;
      }
    }
    timer = setTimeout(pull, next);
  }

  // ---------- Link y QR ----------
  const customerUrl = mesa => {
    const u = new URL('pedir.html', location.href);
    u.search = '';
    u.hash = '';
    if (mesa) u.searchParams.set('mesa', mesa);
    return u.href;
  };

  let qrReady = null;
  const loadQr = () =>
    (qrReady ||= new Promise((resolve, reject) => {
      if (window.qrcode) return resolve();
      const s = document.createElement('script');
      s.src = 'js/vendor/qrcode.js';
      s.onload = () => resolve();
      s.onerror = () => {
        qrReady = null;
        reject(new Error('No se pudo cargar el generador de QR.'));
      };
      document.head.append(s);
    }));
  const qrSvg = (text, cell = 6) => {
    const q = window.qrcode(0, 'M');
    q.addData(text);
    q.make();
    return q.createSvgTag({ cellSize: cell, margin: 2, scalable: true });
  };
  const qrPng = (text, cell = 12) => {
    const q = window.qrcode(0, 'M');
    q.addData(text);
    q.make();
    const n = q.getModuleCount(),
      margin = 4,
      size = (n + margin * 2) * cell,
      c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#35271f';
    for (let r = 0; r < n; r++)
      for (let col = 0; col < n; col++)
        if (q.isDark(r, col)) ctx.fillRect((col + margin) * cell, (r + margin) * cell, cell, cell);
    return c.toDataURL('image/png');
  };

  async function openLinkModal() {
    try {
      await loadQr();
    } catch (err) {
      return notify(err.message);
    }
    const url = customerUrl();
    window.openForm(
      'Link y QR para clientes',
      `<div class="web-link-modal">
        <section><h4>Link para enviar</h4><p>Compártelo por WhatsApp o redes. El cliente elige recojo o delivery y deja su nombre y celular.</p>
          <div class="web-link-row"><input id="webLinkUrl" readonly value="${esc(url)}"><button type="button" class="small-btn" id="webLinkCopy">Copiar</button><a class="small-btn" href="${esc(url)}" target="_blank" rel="noopener">Abrir</a></div>
          <div class="web-link-qr">${qrSvg(url)}</div>
          <button type="button" class="small-btn" id="webLinkPng">Descargar QR</button>
        </section>
        <section><h4>QR para las mesas</h4><p>Cada mesa tiene su propio QR: el pedido llega con el número de mesa y no se le pide celular al cliente.</p>
          <label>¿Cuántas mesas tienes?<input id="webTables" type="number" min="1" max="60" value="10"></label>
          <button type="button" class="primary-btn" id="webTablesPrint">Ver e imprimir QR de mesas</button>
        </section>
      </div>`,
      'Listo',
      () => window.closeModal?.(),
    );
    $('#webLinkCopy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        $('#webLinkUrl').select();
        document.execCommand('copy');
      }
      notify('Link copiado.');
    };
    $('#webLinkPng').onclick = () => {
      const a = document.createElement('a');
      a.href = qrPng(url);
      a.download = 'viva-cafe-qr-pedidos.png';
      a.click();
    };
    $('#webTablesPrint').onclick = () => {
      const n = Math.max(1, Math.min(60, Math.round(Number($('#webTables').value) || 0)));
      printTables(n);
    };
  }

  function printTables(n) {
    const w = window.open('', '_blank');
    if (!w)
      return notify('El navegador bloqueó la ventana. Permite las ventanas emergentes e inténtalo otra vez.');
    const cards = Array.from({ length: n }, (_, i) => {
      const mesa = String(i + 1);
      return `<div class="card"><small>VIVA CAFÉ</small><h2>Mesa ${mesa}</h2>${qrSvg(customerUrl(mesa))}<p>Escanea con tu celular para ver la carta y pedir</p></div>`;
    }).join('');
    w.document
      .write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>QR de mesas · VIVA CAFÉ</title>
      <style>body{margin:0;font-family:system-ui,sans-serif;color:#35271f;background:#fff}.bar{padding:16px;text-align:center}
      .bar button{font:inherit;font-weight:700;border:0;border-radius:10px;background:#593e2d;color:#fff;padding:10px 22px;cursor:pointer}
      .grid{display:grid;grid-template-columns:repeat(2,1fr);gap:14px;padding:14px;max-width:820px;margin:auto}
      .card{border:2px dashed #cbb69c;border-radius:16px;padding:18px;text-align:center;break-inside:avoid}
      .card small{letter-spacing:3px;font-weight:700;color:#7a5a42}.card h2{margin:6px 0 10px;font-size:30px;color:#593e2d}
      .card svg{width:60%;height:auto}.card p{margin:8px 0 0;font-size:13px;color:#7a6a5c}
      @media print{.bar{display:none}.grid{padding:0}}</style></head>
      <body><div class="bar"><button onclick="print()">Imprimir</button></div><div class="grid">${cards}</div></body></html>`);
    w.document.close();
  }

  // ---------- Link de seguimiento de un pedido (por si el cliente lo pierde) ----------
  const trackUrl = o => customerUrl(o.table) + '#pedido=' + o.webId;
  // Número para WhatsApp: si tiene 9 dígitos y empieza con 9 (celular de Perú), se antepone 51.
  const waNumber = phone => {
    const d = digits(phone);
    return /^9\d{8}$/.test(d) ? '51' + d : d.length >= 10 ? d : '';
  };

  function openTrackModal(orderId) {
    const o = read('orders', []).find(x => String(x.id) === String(orderId));
    if (!o?.webId) return;
    const url = trackUrl(o),
      first = String(o.customerName || '').split(' ')[0],
      msg = `Hola${first && !/^Mesa /.test(o.customerName) ? ' ' + first : ''}, aquí puedes ver cómo va tu pedido #${o.id} de VIVA CAFÉ: ${url}`,
      wa = o.phone && waNumber(o.phone);
    window.openForm(
      `Link del pedido #${o.id}`,
      `<div class="web-link-modal"><section><p>Con este link el cliente vuelve a ver el número y el avance de su pedido. Solo sirve para este pedido.</p>
        <div class="web-link-row"><input id="webTrackUrl" readonly value="${esc(url)}"><button type="button" class="small-btn" id="webTrackCopy">Copiar</button></div>
        ${
          wa
            ? `<p style="margin-top:14px"><a class="primary-btn web-wa-btn" href="https://wa.me/${wa}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Enviar por WhatsApp a ${esc(o.phone)}</a></p>`
            : '<p style="margin-top:14px">Este pedido no tiene celular registrado: copia el link y envíaselo por donde prefieras.</p>'
        }</section></div>`,
      'Listo',
      () => window.closeModal?.(),
    );
    $('#webTrackCopy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        $('#webTrackUrl').select();
        document.execCommand('copy');
      }
      notify('Link del pedido copiado.');
    };
  }
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-track-link]');
    if (b) openTrackModal(b.dataset.trackLink);
  });

  function addButton() {
    const newBtn = $('#newOrderBtn');
    if (!newBtn || $('#webLinkBtn')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'small-btn web-link-btn';
    b.id = 'webLinkBtn';
    b.textContent = 'Link y QR para clientes';
    b.onclick = openLinkModal;
    newBtn.before(b);
  }

  addButton();
  pull();
})();
