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
  const OLD_PULL_MS = 60000;
  let busy = false,
    timer = null,
    lastOldPull = 0,
    paySince = null, // última novedad de pagos recibida
    doneSince = null; // última entrega recibida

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
    const productTotal = items.reduce((s, x) => s + x.qty * x.price, 0),
      deliveryFee = Number(d.deliveryFee || 0);
    return {
      newCustomer,
      order: {
        id: orders.reduce((m, o) => Math.max(m, Number(o.id) || 0), 0) + 1,
        customerId: customer?.id ?? null,
        customerName: customer?.name || d.name || (d.table ? `Mesa ${d.table}` : 'Cliente web'),
        items,
        productTotal,
        total: productTotal + deliveryFee,
        deliveryFee,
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
        // Solo en los pedidos con código (supabase/delivery.sql)
        ...(d.code
          ? {
              code: d.code,
              reference: d.reference || null,
              lat: d.lat ?? null,
              lng: d.lng ?? null,
              payMethod: d.payMethod || null,
              payWhen: d.payWhen || null,
              payStatus: d.payStatus || 'pendiente',
            }
          : {}),
      },
    };
  }

  // Trae los comprobantes nuevos y los pagos revisados desde otro equipo.
  async function pullPayments() {
    const rows = (await window.VivaDB.rpc('viva_cambios_pagos', { p_desde: paySince })) || [];
    if (!rows.length) return;
    const orders = read('orders', []),
      byId = new Map(orders.filter(o => o.webId).map(o => [o.webId, o])),
      arrived = [];
    let changed = false;
    rows.forEach(r => {
      const o = byId.get(r.web_id);
      if (!o || o.payStatus === r.pay_status) return;
      if (r.pay_status === 'en_revision') arrived.push(o);
      o.payStatus = r.pay_status;
      changed = true;
    });
    if (changed) write('orders', orders);
    paySince = rows[rows.length - 1].updated_at;
    if (arrived.length) {
      chime();
      notify(`Comprobante por verificar: pedido ${arrived.map(o => '#' + o.id).join(', ')}.`);
    }
  }

  // Entregas marcadas por el motorizado o por el cliente.
  async function pullDeliveries() {
    let rows;
    try {
      rows = (await window.VivaDB.rpc('viva_cambios_entregas', { p_desde: doneSince })) || [];
    } catch (err) {
      if (err.status === 404) return; // falta ejecutar supabase/gps.sql
      throw err;
    }
    if (!rows.length) return;
    const orders = read('orders', []),
      done = [];
    rows.forEach(r => {
      const o = orders.find(x => x.webId === r.web_id);
      if (o?.state !== 'on_way') return;
      o.state = 'delivered';
      o.deliveredAt = Date.parse(r.delivered_at) || Date.now();
      done.push(o);
    });
    if (done.length) write('orders', orders);
    doneSince = rows[rows.length - 1].updated_at;
    if (done.length) {
      chime();
      notify(`Pedido entregado: ${done.map(o => '#' + o.id).join(', ')}.`);
    }
  }

  async function pull() {
    clearTimeout(timer);
    let next = POLL_MS;
    if (!busy && window.VivaDB?.rpc) {
      busy = true;
      try {
        // Pedidos con código (delivery.sql) y, cada minuto, los de una página antigua que siga abierta.
        const sources = [['viva_tomar_pedidos', 'viva_terminar_pedidos']];
        if (Date.now() - lastOldPull > OLD_PULL_MS) {
          lastOldPull = Date.now();
          sources.push(['viva_claim_web_orders', 'viva_finish_web_orders']);
        }
        for (const [take, finish] of sources) {
          let rows;
          try {
            rows = (await window.VivaDB.rpc(take)) || [];
          } catch (err) {
            // Falta ejecutar ese SQL: se sigue con el otro y se reintenta con calma.
            if (err.status !== 404 && err.code !== 'PGRST202') throw err;
            next = MISSING_SQL_RETRY_MS;
            continue;
          }
          if (!rows.length) continue;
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
            await window.VivaDB.rpc(finish, { ids: rows.map(r => r.web_id) });
          if (added.length) {
            chime();
            notify(
              added.length === 1
                ? `Nuevo pedido de cliente: #${added[0].id}${added[0].table ? ` · Mesa ${added[0].table}` : ''}`
                : `${added.length} pedidos nuevos de clientes.`,
            );
          }
        }
        if (next === POLL_MS) {
          await pullPayments();
          await pullDeliveries();
        }
      } catch {
        // Sin conexión: se vuelve a intentar en la siguiente vuelta.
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
  const trackUrl = o => {
    if (!o.code) return customerUrl(o.table) + '#pedido=' + o.webId; // pedidos anteriores
    const short = location.protocol === 'https:' && !location.hostname.endsWith('github.io');
    return new URL(short ? `pedido/${o.code}` : `pedido.html?c=${o.code}`, location.href).href;
  };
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
    const b = e.target.closest?.('[data-track-link]'),
      pay = e.target.closest?.('[data-pay-review]'),
      send = e.target.closest?.('[data-dispatch]');
    if (b) openTrackModal(b.dataset.trackLink);
    if (pay) openPayModal(pay.dataset.payReview);
    if (send) openDispatchModal(send.dataset.dispatch);
  });

  // ---------- Pagos ----------
  const PAY_NAMES = { yape: 'Yape', transferencia: 'Transferencia' };
  const myRole = () => window.VivaDB?.user?.role;
  const canReviewPay = () => ['gerente', 'supervisor'].includes(myRole());
  const money = n => 'S/ ' + Number(n || 0).toFixed(2);

  // Si el cliente paga antes, no se prepara hasta verificar el pago.
  window.vivaPayBlocks = o => o.payWhen === 'antes' && o.payStatus !== 'verificado';
  // Etiqueta de pago en la tarjeta del pedido (la usa js/v5.js).
  window.vivaPayInfo = o => {
    if (!o.payMethod) return '';
    const method = PAY_NAMES[o.payMethod] || '';
    const [text, kind] = {
      verificado: [`Pagado · ${method}`, 'ok'],
      en_revision: [`Comprobante por verificar · ${method}`, 'warn'],
      rechazado: [`Comprobante rechazado · ${method}`, 'bad'],
    }[o.payStatus] || [
      o.payWhen === 'antes' ? `Esperando pago · ${method}` : `Paga al recibir · ${method}`,
      '',
    ];
    return `<span class="web-order-tag pay-tag ${kind}">${esc(text)}</span>${o.payStatus !== 'verificado' ? `<button type="button" class="text-btn web-track-btn" data-pay-review="${esc(o.id)}">Revisar pago</button>` : ''}`;
  };

  async function openPayModal(orderId) {
    const o = read('orders', []).find(x => String(x.id) === String(orderId));
    if (!o?.webId) return;
    let image = null;
    try {
      image = await window.VivaDB.rpc('viva_ver_comprobante', { p_id: o.webId });
    } catch (err) {
      return notify('No se pudo cargar el comprobante: ' + err.message);
    }
    window.openForm(
      `Pago del pedido #${o.id}`,
      `<div class="web-link-modal"><section><p><b>${esc(o.customerName)}</b> · ${esc(PAY_NAMES[o.payMethod])} · <b>${money(o.total)}</b></p>
        ${image ? `<img class="pay-proof" src="${esc(image)}" alt="Comprobante de pago del pedido #${esc(o.id)}">` : '<p>El cliente todavía no sube su captura.</p>'}
        ${
          canReviewPay()
            ? `<p>Confirma en tu Yape o banco que el dinero llegó antes de marcarlo: una captura se puede falsificar.</p>
               <div class="web-link-row"><button type="button" class="primary-btn" data-pay-ok>Pago verificado</button>${image ? '<button type="button" class="small-btn danger" data-pay-no>Rechazar captura</button>' : ''}</div>`
            : '<p>Solo el Gerente o el Supervisor pueden verificar pagos.</p>'
        }</section></div>`,
      'Cerrar',
      () => window.closeModal?.(),
    );
    const decide = async ok => {
      const buttons = document.querySelectorAll('[data-pay-ok],[data-pay-no]');
      buttons.forEach(b => (b.disabled = true));
      try {
        const status = await window.VivaDB.rpc('viva_revisar_pago', { p_id: o.webId, p_ok: ok }),
          orders = read('orders', []),
          current = orders.find(x => x.webId === o.webId);
        if (current) {
          current.payStatus = status;
          write('orders', orders);
        }
        window.closeModal?.();
        notify(
          ok ? `Pago del pedido #${o.id} verificado.` : 'Captura rechazada. El cliente podrá subir otra.',
        );
      } catch (err) {
        buttons.forEach(b => (b.disabled = false));
        notify('No se pudo guardar: ' + err.message);
      }
    };
    $('[data-pay-ok]')?.addEventListener('click', () => decide(true));
    $('[data-pay-no]')?.addEventListener('click', () => decide(false));
  }

  // ---------- Reparto (Gerente y Supervisor) ----------
  window.vivaCanDispatch = o => Boolean(o.code) && o.mode === 'Delivery' && canReviewPay();

  async function openDispatchModal(orderId) {
    const o = read('orders', []).find(x => String(x.id) === String(orderId));
    if (!o?.webId) return;
    let current;
    try {
      current = (await window.VivaDB.rpc('viva_ver_reparto', { p_id: o.webId })) || {};
    } catch (err) {
      return notify(
        err.status === 404
          ? 'Falta ejecutar supabase/gps.sql en Supabase.'
          : 'No se pudo cargar: ' + err.message,
      );
    }
    if (o.state === 'on_way' && current.type) showCourier(o, current);
    else chooseCourier(o, current);
  }

  function chooseCourier(o, current) {
    const own = current.type !== 'externo';
    window.openForm(
      `¿Quién lleva el pedido #${o.id}?`,
      `<div class="web-link-modal"><section>
        <label class="check-row"><input type="radio" name="courierType" value="propio" ${own ? 'checked' : ''}> Motorizado propio (el cliente ve su recorrido en el mapa)</label>
        <label class="check-row"><input type="radio" name="courierType" value="externo" ${own ? '' : 'checked'}> inDrive, PedidosYa u otra app</label>
        <label id="courierUrlWrap" ${own ? 'hidden' : ''}>Enlace de seguimiento de la app<input id="courierUrl" type="url" placeholder="https://…" value="${esc(current.url || '')}"></label>
        <label>Nombre (opcional)<input id="courierName" maxlength="60" value="${esc(current.name || '')}"></label>
        <label>Placa (opcional)<input id="courierPlate" maxlength="12" value="${esc(current.plate || '')}"></label>
        <p>El cliente verá el nombre y la placa.</p></section></div>`,
      'Marcar en camino',
      async () => {
        const type = document.querySelector('[name="courierType"]:checked').value,
          btn = $('.dynamic-form-actions button');
        btn.disabled = true;
        try {
          const info = await window.VivaDB.rpc('viva_asignar_reparto', {
            p_id: o.webId,
            p: {
              type,
              name: $('#courierName').value,
              plate: $('#courierPlate').value,
              url: $('#courierUrl').value,
            },
          });
          const orders = read('orders', []),
            row = orders.find(x => x.webId === o.webId);
          if (row && row.state !== 'on_way') {
            row.state = 'on_way';
            write('orders', orders);
          }
          if (type === 'propio') showCourier(o, info);
          else window.closeModal?.();
          notify(`Pedido #${o.id} en camino.`);
        } catch (err) {
          btn.disabled = false;
          notify(err.message);
        }
      },
    );
    document
      .querySelectorAll('[name="courierType"]')
      .forEach(r => (r.onchange = () => ($('#courierUrlWrap').hidden = r.value !== 'externo')));
  }

  function showCourier(o, info) {
    const own = info.type === 'propio',
      url = own ? new URL('repartidor.html', location.href).href.split('#')[0] + '#' + info.token : info.url,
      msg = `Reparto del pedido #${o.id} de VIVA CAFÉ. Abre el enlace y toca «Iniciar ruta»: ${url}`;
    const ago = info.lastAt ? Math.round((Date.now() - Date.parse(info.lastAt)) / 60000) : null;
    window.openForm(
      `Reparto del pedido #${o.id}`,
      `<div class="web-link-modal"><section>
        <p><b>${esc(info.name || (own ? 'Motorizado propio' : 'App externa'))}</b>${info.plate ? ` · ${esc(info.plate)}` : ''}</p>
        <p>${own ? 'Envía este enlace <b>solo al motorizado</b>: muestra los datos del cliente y permite marcar la entrega.' : 'Enlace de seguimiento que ve el cliente:'}</p>
        <div class="web-link-row"><input id="courierLink" readonly value="${esc(url)}"><button type="button" class="small-btn" id="courierCopy">Copiar</button></div>
        ${own ? `<p style="margin-top:14px"><a class="primary-btn web-wa-btn" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Enviar por WhatsApp</a></p><p>${!info.started ? 'Todavía no inicia la ruta.' : ago == null ? 'Ruta iniciada, sin ubicación aún.' : ago < 1 ? 'Compartiendo su ubicación ahora.' : `Última ubicación hace ${ago} min.`}</p>` : ''}
        <button type="button" class="small-btn" id="courierChange">Cambiar quién lo lleva</button></section></div>`,
      'Listo',
      () => window.closeModal?.(),
    );
    $('#courierChange').onclick = () => chooseCourier(o, info);
    $('#courierCopy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        $('#courierLink').select();
        document.execCommand('copy');
      }
      notify('Enlace copiado.');
    };
  }

  // ---------- Configuración de delivery y cobros (solo Gerente) ----------
  async function openConfigModal() {
    let c;
    try {
      c = (await window.VivaDB.rpc('viva_config_panel')) || {};
    } catch (err) {
      return notify(
        err.status === 404
          ? 'Falta ejecutar supabase/delivery.sql en Supabase.'
          : 'No se pudo cargar: ' + err.message,
      );
    }
    let point = Number.isFinite(c.lat) && Number.isFinite(c.lng) ? { lat: c.lat, lng: c.lng } : null;
    const tierRow = (t = {}) =>
      `<div class="tier-row"><label>Hasta (km)<input type="number" min="0.1" step="0.1" data-km value="${esc(t.km ?? '')}"></label><label>Precio (S/)<input type="number" min="0" step="0.5" data-price value="${esc(t.price ?? '')}"></label><button type="button" class="small-btn danger" data-tier-del aria-label="Quitar este precio">✕</button></div>`;
    const field = (id, label, value, extra = '') =>
      `<label>${label}<input id="${id}" value="${esc(value || '')}" ${extra}></label>`;
    window.openForm(
      'Delivery y cobros',
      `<div class="web-link-modal">
        <section><h4>Delivery</h4><label class="check-row"><input type="checkbox" id="cfgActive" ${c.active ? 'checked' : ''}> Aceptar pedidos con delivery</label>
          <p>Marca dónde está el café: desde ahí se mide la distancia en línea recta.</p>
          <button type="button" class="small-btn" id="cfgLocate">📍 Estoy en el café: usar mi ubicación</button><div id="cfgMap" class="cfg-map"></div></section>
        <section><h4>Precio por distancia</h4><p>Se cobra el primer precio que alcance. Más lejos del último, no hay delivery.</p>
          <div id="cfgTiers">${(c.tiers?.length ? c.tiers : [{}]).map(tierRow).join('')}</div><button type="button" class="small-btn" id="cfgAddTier">＋ Agregar distancia</button></section>
        <section><h4>Yape</h4><p>Deja vacío lo que no uses: esa forma de pago no se mostrará.</p>${field('cfgYape', 'Número', c.yape?.number, 'inputmode="tel" maxlength="20"')}${field('cfgYapeName', 'A nombre de', c.yape?.name, 'maxlength="80"')}</section>
        <section><h4>Transferencia</h4>${field('cfgBank', 'Banco', c.bank?.bank, 'maxlength="40"')}${field('cfgAccount', 'Número de cuenta', c.bank?.account, 'maxlength="40"')}${field('cfgCci', 'CCI', c.bank?.cci, 'maxlength="40"')}${field('cfgBankName', 'A nombre de', c.bank?.name, 'maxlength="80"')}</section>
      </div>`,
      'Guardar',
      async () => {
        const tiers = [...document.querySelectorAll('.tier-row')]
          .map(r => [r.querySelector('[data-km]').value, r.querySelector('[data-price]').value])
          .filter(([km, price]) => km !== '' || price !== '');
        if (tiers.some(([km, price]) => km === '' || price === '' || Number(km) <= 0 || Number(price) < 0))
          return notify('Completa la distancia y el precio de cada fila.');
        const v = id => document.getElementById(id).value.trim();
        try {
          await window.VivaDB.rpc('viva_guardar_config', {
            p: {
              active: $('#cfgActive').checked,
              lat: point?.lat ?? null,
              lng: point?.lng ?? null,
              tiers: tiers.map(([km, price]) => ({ km: Number(km), price: Number(price) })),
              yape: { number: v('cfgYape'), name: v('cfgYapeName') },
              bank: {
                bank: v('cfgBank'),
                account: v('cfgAccount'),
                cci: v('cfgCci'),
                name: v('cfgBankName'),
              },
            },
          });
          window.closeModal?.();
          notify('Delivery y cobros guardados.');
        } catch (err) {
          notify(err.message);
        }
      },
    );
    $('#cfgAddTier').onclick = () => $('#cfgTiers').insertAdjacentHTML('beforeend', tierRow());
    $('#cfgTiers').onclick = e => e.target.closest('[data-tier-del]')?.closest('.tier-row').remove();
    try {
      const map = await window.VivaMapa.picker($('#cfgMap'), {
        center: { lat: -12.0464, lng: -77.0428 }, // solo el punto de partida del mapa
        point,
        zoom: point ? 16 : 12,
        onPick: p => (point = p),
      });
      $('#cfgLocate').onclick = () => map.locate().catch(err => notify(err.message));
    } catch (err) {
      notify(err.message);
    }
  }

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
    if (myRole() !== 'gerente') return;
    const c = document.createElement('button');
    c.type = 'button';
    c.className = 'small-btn web-link-btn';
    c.id = 'deliveryConfigBtn';
    c.textContent = 'Delivery y cobros';
    c.onclick = openConfigModal;
    b.before(c);
  }

  addButton();
  pull();
})();
