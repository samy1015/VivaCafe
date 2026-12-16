(() => {
  'use strict';
  const $ = s => document.querySelector(s),
    $$ = s => [...document.querySelectorAll(s)],
    read = (k, d = []) => {
      try {
        return JSON.parse(localStorage.getItem('viva_' + k)) ?? d;
      } catch {
        return d;
      }
    },
    write = (k, v) => {
      localStorage.setItem('viva_' + k, JSON.stringify(v));
      window.dispatchEvent(new Event('viva-update'));
    },
    esc = s =>
      String(s ?? '').replace(
        /[&<>"']/g,
        c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
      ),
    money = n => 'S/ ' + Number(n || 0).toFixed(2),
    today = () => new Date().toLocaleDateString('en-CA'),
    notify = m => window.notify?.(m),
    open = (title, html, fn, wide = true, label = 'Guardar cambios') => {
      window.openForm(title, html, label, fn);
      $('.modal')?.classList.toggle('wide-modal', wide);
    },
    close = () => {
      window.closeModal?.();
      $('.modal')?.classList.remove('wide-modal');
    };
  const getProducts = () => read('productsV3', []).filter(p => p.active !== false),
    getCustomers = () => read('customers', []),
    getOrders = () => read('orders', []),
    getIngredients = () => read('ingredients', []);
  // Cliente: casilla alineada a la izquierda y botones de consulta/recompensas accionables.
  function ensureRewardRuleIds() {
    const rules = read('rules', []);
    let changed = false;
    rules.forEach((r, i) => {
      if (!r.id) {
        r.id = 'reward-' + Date.now().toString(36) + '-' + i + '-' + Math.random().toString(36).slice(2, 7);
        changed = true;
      }
    });
    if (changed) write('rules', rules);
    return rules;
  }
  function rewardStatus(c) {
    const orders = getOrders().filter(o => o.customerId === c.id && o.state !== 'cancelled'),
      month = today().slice(0, 7),
      mo = orders.filter(o => (o.date || '').startsWith(month)),
      spent = mo.reduce(
        (s, o) =>
          s + Math.max(0, Number(o.productTotal ?? Number(o.total || 0) - Number(o.deliveryFee || 0))),
        0,
      ),
      rules = ensureRewardRuleIds(),
      claimed = read('claimedRewards', []).filter(x => x.customerId === c.id);
    return rules
      .map((r, i) => ({
        r,
        i,
        ruleId: r.id,
        ok:
          r.type === 'Consumo mensual'
            ? spent >= Number(r.target)
            : r.type === 'Número de visitas'
              ? mo.length >= Number(r.target)
              : false,
        progress: r.type === 'Consumo mensual' ? spent : Number(mo.length),
      }))
      .filter(rule => rule.ok && !claimed.some(claim => rId(claim, rules) === rule.ruleId));
  }
  function rId(claim, rules) {
    return claim.ruleId || rules[Number(claim.ruleIndex)]?.id || 'legacy-' + claim.ruleIndex;
  }
  function downloadCSV(filename, headers, rows) {
    const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const csv = '\ufeff' + [headers, ...rows].map(r => r.map(q).join(';')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
      url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function renderRewardsStats() {
    const month = today().slice(0, 7),
      orders = getOrders().filter(o => {
        if (o.state !== 'delivered') return false;
        const d = o.deliveredAt ? new Date(o.deliveredAt) : null;
        const key =
          d && !Number.isNaN(d.getTime())
            ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
            : (o.date || '').slice(0, 7);
        return key === month;
      });
    const spend = orders.reduce(
      (s, o) => s + Math.max(0, Number(o.productTotal ?? Number(o.total || 0) - Number(o.deliveryFee || 0))),
      0,
    );
    // "Recompensas pendientes" significa premios ya disponibles para reclamar, no reclamos
    // que ya se hicieron y esperan entrega. La cantidad se cuenta por premio/ciclo, no por cliente.
    let pendingAvailable = 0,
      claimedUnique = 0;
    getCustomers().forEach(c => {
      const data = rewardData(c);
      pendingAvailable += data.available.length;
      claimedUnique += data.claims.length;
    });
    const put = (id, v) => {
      const e = document.getElementById(id);
      if (e) e.textContent = v;
    };
    const visitTotal = getCustomers().reduce((sum, c) => sum + (rewardData(c).visits || 0), 0);
    put('v6RewardSpend', money(spend));
    put('v6RewardVisits', String(visitTotal));
    put('v6RewardPending', String(pendingAvailable));
    put('v6RewardClaimed', String(claimedUnique));
    const rules = ensureRewardRuleIds(),
      r = rules.find(x => x.type === 'Consumo mensual' && Number(x.target) > 0);
    const pct = r ? Math.min(100, (spend / Number(r.target)) * 100) : 0,
      bar = document.getElementById('v6RewardProgress');
    if (bar) bar.style.width = pct + '%';
    put(
      'v6RewardRuleNote',
      r
        ? `Consumo entregado del mes: ${money(spend)} · objetivo de referencia: ${money(r.target)}.`
        : 'Configura una regla de consumo mensual para mostrar el avance.',
    );
  }
  function customerActions() {
    const rows = $$('#customerRows tr');
    rows.forEach(tr => {
      const name = tr.querySelector('td b')?.textContent;
      const c = getCustomers().find(x => x.name === name);
      if (!c || tr.dataset.v5) return;
      tr.dataset.v5 = '1';
      const cell = tr.lastElementChild;
      if (!cell) return;
      const detail = document.createElement('button');
      detail.className = 'small-btn';
      detail.textContent = 'Detalle / Rewards';
      detail.onclick = () => {
        const os = getOrders().filter(o => o.customerId === c.id && o.state !== 'cancelled'),
          mo = os.filter(o => (o.date || '').startsWith(today().slice(0, 7))),
          spent = mo.reduce(
            (s, o) => s + Number(o.productTotal ?? o.total ?? 0) - Number(o.deliveryFee || 0),
            0,
          ),
          earned = rewardStatus(c),
          rules = read('rules', []);
        const content = `<div class="customer-reward-summary"><div><small>Consumo del mes</small><strong>${money(spent)}</strong></div><div><small>Visitas del mes</small><strong>${mo.length}</strong></div></div><h4>Promociones disponibles</h4>${earned.map(x => `<div class="reward-earned"><b>Premio pendiente: ${esc(x.r.prize || 'Recompensa')}</b><small>${esc(x.r.type)} · objetivo ${x.r.target}</small><button class="small-btn" data-claim="${x.i}">Marcar como entregado</button></div>`).join('') || '<p class="demo-note">Aún no tiene premios pendientes. Revisa su avance frente a las reglas activas.</p>'}<h4>Avance de reglas</h4>${rules.map(r => `<div class="expense-line"><span>${esc(r.prize)} · ${esc(r.type)}</span><b>${r.type === 'Consumo mensual' ? money(spent) : mo.length + ' visitas'} / ${r.type === 'Consumo mensual' ? money(r.target) : r.target}</b></div>`).join('') || '<p class="demo-note">No hay reglas de Rewards configuradas.</p>'}<h4>Historial reciente</h4>${
          os
            .slice(-8)
            .reverse()
            .map(
              o =>
                `<div class="history-row"><b>#${o.id} · ${esc(o.date || '')}</b><span>${(o.items || []).map(i => `${i.qty}× ${esc(i.name)}`).join(', ')}</span><strong>${money(Number(o.productTotal ?? o.total) - Number(o.deliveryFee || 0))}</strong></div>`,
            )
            .join('') || '<p class="demo-note">Sin pedidos registrados.</p>'
        }<div class="customer-modal-actions"><button class="primary-btn" id="waReward">Preparar WhatsApp</button></div>`;
        open('Cliente · ' + c.name, content, () => close(), false);
        $('.modal [data-claim]')?.addEventListener('click', e => {
          let idx = Number(e.target.dataset.claim),
            arr = read('claimedRewards', []),
            rulesNow = ensureRewardRuleIds();
          arr.push({ customerId: c.id, ruleId: rulesNow[idx]?.id, ruleIndex: idx, date: today() });
          write('claimedRewards', arr);
          notify('Premio marcado como entregado.');
          close();
          customerActions();
        });
        $('#waReward')?.addEventListener('click', () => {
          if (!c.phone) {
            notify('Registra un teléfono para preparar el mensaje.');
            return;
          }
          let msg = `¡Hola ${c.name}! ☕ En VIVA CAFÉ tienes una recompensa pendiente. Te esperamos para disfrutarla.`;
          let phone = c.phone.replace(/\D/g, '');
          if (phone.length === 9) phone = '51' + phone;
          window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(msg), '_blank', 'noopener');
        });
      };
      cell.append(detail);
    });
  }
  // Pedido: creación y edición de pedidos activos desde el mismo panel.
  function newOrderWide(orderId = null) {
    window.__vivaReturnView = 'orders';
    const existing = orderId !== null ? getOrders().find(o => String(o.id) === String(orderId)) : null;
    if (orderId !== null && !existing) {
      notify('No se encontró el pedido que deseas editar.');
      return;
    }
    let cart = [],
      products = getProducts(),
      cats = read('categoriesV3', []);
    if (!cats.length) cats = [...new Set(products.map(p => p.category).filter(Boolean))];
    const cust = getCustomers();
    if (existing) {
      cart = (existing.items || []).map((x, i) => {
        const p =
          products.find(p => String(p.id) === String(x.productId)) ||
          products.find(
            p => String(p.name).toLocaleLowerCase('es') === String(x.name).toLocaleLowerCase('es'),
          );
        return {
          ...(p || {}),
          id: p?.id ?? 'legacy-' + i,
          name: x.name,
          price: Number(x.price || p?.price || 0),
          qty: Number(x.qty || 1),
        };
      });
    }
    const productCard = p =>
      `<button type="button" class="order-product" data-add-prod="${esc(p.id)}"><img src="${esc(p.image || '')}" onerror="this.style.visibility='hidden'"><span><b>${esc(p.name)}</b><small>${esc(p.category || '')}</small></span><strong>${money(p.price)}</strong><i>＋</i></button>`;
    const selectedCustomer = existing
      ? cust.find(c => String(c.id) === String(existing.customerId)) || null
      : null;
    const stateText =
      {
        received: 'Pedido agendado',
        preparing: 'En preparación',
        ready: 'Listo para recoger',
        delivered: 'Entregado',
        cancelled: 'Cancelado',
      }[existing?.state || ''] || 'Pedido agendado';
    const html = `<div class="order-workspace"><section class="order-catalog-pane"><div class="order-search-line"><label>Buscar en toda la carta<input id="v5ProductSearch" placeholder="Escribe el nombre del producto…"></label><span id="v5ProductCount">${products.length} productos</span></div><div id="v5CategoryList">${cats
      .map(
        (cat, i) =>
          `<details class="order-category" ${i === 0 ? 'open' : ''}><summary>${esc(cat)} <span>${products.filter(p => p.category === cat).length} productos</span></summary><div class="order-category-products">${products
            .filter(p => p.category === cat)
            .map(productCard)
            .join('')}</div></details>`,
      )
      .join(
        '',
      )}</div><div id="v5SearchResults" class="order-category-products"></div></section><aside class="order-detail-pane"><h4>Datos del pedido</h4><label>Buscar cliente<input id="v5CustomerSearch" autocomplete="off" placeholder="Escribe el nombre del cliente…" value="${esc(existing?.customerName || '')}"><input id="v5Customer" type="hidden" value="${esc(selectedCustomer?.id || existing?.customerId || '')}"><div id="v5CustomerSuggestions" class="customer-suggestions"></div><small class="customer-suggest-hint">Si no existe, podrás registrarlo al guardar el pedido. Sus datos de contacto se completan luego en Clientes.</small></label><label>Modalidad<select id="v5Mode"><option ${!existing || existing.mode === 'En local' ? 'selected' : ''}>En local</option><option ${existing?.mode === 'Recojo' ? 'selected' : ''}>Recojo</option><option ${existing?.mode === 'Delivery' ? 'selected' : ''}>Delivery</option></select></label><label id="v5DeliveryWrap" class="hidden-fields ${existing?.mode === 'Delivery' ? 'visible' : ''}">Costo de delivery (S/)<input id="v5Delivery" type="number" min="0" step=".5" value="${Number(existing?.deliveryFee || 0)}"></label><div class="cart-box"><b>Detalle del pedido</b><div id="v5CartRows"><p class="demo-note">Selecciona productos para agregarlos aquí.</p></div><div class="cart-total" id="v5CartTotal">Productos: S/ 0.00</div></div>${existing ? `<div class="order-edit-status"><small>Estado actual</small><b>${stateText}</b><p>La edición conserva el estado y la fecha original del pedido.</p></div>` : `<label>Estado inicial<select id="v5State"><option value="received">Pedido agendado</option><option value="preparing">En preparación</option></select></label>`}</aside></div>`;
    open(existing ? `Editar pedido #${existing.id}` : 'Nuevo pedido · VIVA CAFÉ', html, box => {
      if (!cart.length) return notify('Agrega al menos un producto.');
      let cid = Number(box.querySelector('#v5Customer').value) || null,
        cname = 'Cliente ocasional',
        typedName = box.querySelector('#v5CustomerSearch').value.trim();
      if (cid)
        cname =
          getCustomers().find(c => String(c.id) === String(cid))?.name || existing?.customerName || cname;
      else if (typedName) {
        let found = getCustomers().find(
          c => c.name.toLocaleLowerCase('es') === typedName.toLocaleLowerCase('es'),
        );
        if (found) {
          cid = found.id;
          cname = found.name;
        } else {
          let created = {
            id: Date.now(),
            name: typedName,
            phone: '',
            email: '',
            consent: false,
            created: today(),
          };
          write('customers', [...getCustomers(), created]);
          cid = created.id;
          cname = created.name;
        }
      }
      let productTotal = cart.reduce((s, x) => s + Number(x.price || 0) * Number(x.qty || 0), 0),
        deliveryFee =
          box.querySelector('#v5Mode').value === 'Delivery'
            ? Number(box.querySelector('#v5Delivery').value || 0)
            : 0,
        orders = getOrders();
      if (existing) {
        const at = orders.findIndex(o => String(o.id) === String(existing.id));
        if (at < 0) return notify('El pedido ya no existe. Actualiza la pantalla.');
        orders[at] = {
          ...orders[at],
          customerId: cid,
          customerName: cname,
          items: cart.map(x => ({
            productId: products.find(p => String(p.id) === String(x.id))?.id ?? x.productId ?? null,
            name: x.name,
            qty: Number(x.qty),
            price: Number(x.price),
          })),
          productTotal,
          total: productTotal + deliveryFee,
          deliveryFee,
          mode: box.querySelector('#v5Mode').value,
          updatedAt: Date.now(),
        };
      } else {
        let id = orders.reduce((m, o) => Math.max(m, Number(o.id) || 0), 28) + 1;
        orders.push({
          id,
          customerId: cid,
          customerName: cname,
          items: cart.map(x => ({
            productId: x.id,
            name: x.name,
            qty: Number(x.qty),
            price: Number(x.price),
          })),
          productTotal,
          total: productTotal + deliveryFee,
          deliveryFee,
          mode: box.querySelector('#v5Mode').value,
          state: box.querySelector('#v5State').value,
          date: today(),
          time: new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }),
        });
      }
      write('orders', orders);
      close();
      showView('orders');
      refreshOrders();
      customerActions();
      renderRewardsStats();
      renderRulesV13();
      notify(
        existing
          ? `Pedido #${existing.id} actualizado.`
          : 'Pedido registrado y enviado a la pantalla de clientes.',
      );
    });
    const modalBox = $('.modal');
    modalBox?.classList.add('v17-order-modal');
    const search = modalBox.querySelector('#v5ProductSearch'),
      results = modalBox.querySelector('#v5SearchResults'),
      catList = modalBox.querySelector('#v5CategoryList');
    function drawCart() {
      modalBox.querySelector('#v5CartRows').innerHTML =
        cart
          .map(
            (x, i) =>
              `<div class="cart-row"><span><b>${x.qty} × ${esc(x.name)}</b><small>${money(x.price)} c/u</small></span><div class="cart-stepper"><button type="button" data-dec="${i}">−</button><b>${x.qty}</b><button type="button" data-inc="${i}">＋</button><button type="button" data-del="${i}" class="cart-remove">×</button></div></div>`,
          )
          .join('') || '<p class="demo-note">Selecciona productos para agregarlos aquí.</p>';
      modalBox.querySelector('#v5CartTotal').textContent =
        'Productos: ' + money(cart.reduce((s, x) => s + x.price * x.qty, 0));
      modalBox.querySelectorAll('[data-inc]').forEach(
        b =>
          (b.onclick = () => {
            cart[Number(b.dataset.inc)].qty++;
            drawCart();
          }),
      );
      modalBox.querySelectorAll('[data-dec]').forEach(
        b =>
          (b.onclick = () => {
            let x = cart[Number(b.dataset.dec)];
            x.qty--;
            if (x.qty <= 0) cart.splice(Number(b.dataset.dec), 1);
            drawCart();
          }),
      );
      modalBox.querySelectorAll('[data-del]').forEach(
        b =>
          (b.onclick = () => {
            cart.splice(Number(b.dataset.del), 1);
            drawCart();
          }),
      );
    }
    function bindAdd(root) {
      root.querySelectorAll('[data-add-prod]').forEach(
        b =>
          (b.onclick = () => {
            let p = products.find(x => String(x.id) === b.dataset.addProd);
            if (!p) return;
            let x = cart.find(x => String(x.id) === String(p.id));
            if (x) x.qty++;
            else cart.push({ ...p, qty: 1 });
            drawCart();
          }),
      );
    }
    drawCart();
    bindAdd(catList);
    search.oninput = () => {
      let q = search.value.toLowerCase().trim();
      if (!q) {
        results.innerHTML = '';
        catList.style.display = '';
        modalBox.querySelector('#v5ProductCount').textContent = products.length + ' productos';
        return;
      }
      catList.style.display = 'none';
      let found = products.filter(p =>
        (p.name + ' ' + p.category + ' ' + (p.desc || '')).toLowerCase().includes(q),
      );
      results.innerHTML =
        found.map(productCard).join('') || '<p class="demo-note">No se encontraron productos.</p>';
      bindAdd(results);
      modalBox.querySelector('#v5ProductCount').textContent = found.length + ' coincidencias';
    };
    const cSearch = modalBox.querySelector('#v5CustomerSearch'),
      cHidden = modalBox.querySelector('#v5Customer'),
      cSuggest = modalBox.querySelector('#v5CustomerSuggestions');
    function showCustomerMatches() {
      const q = cSearch.value.trim().toLocaleLowerCase('es');
      cHidden.value = '';
      if (!q) {
        cSuggest.innerHTML = '';
        return;
      }
      const matches = getCustomers()
          .filter(c => c.name.toLocaleLowerCase('es').includes(q))
          .slice(0, 7),
        matchHtml = matches
          .map(
            c =>
              `<button type="button" class="customer-suggestion" data-customer-id="${c.id}"><b>${esc(c.name)}</b><span>Seleccionar</span></button>`,
          )
          .join(''),
        exact = matches.some(c => c.name.toLocaleLowerCase('es') === q),
        createHtml = exact
          ? ''
          : `<button type="button" class="customer-suggestion customer-create-suggestion" data-create-customer="1"><b>＋ Registrar “${esc(cSearch.value.trim())}” como cliente nuevo</b><span>Sin teléfono por ahora</span></button>`;
      cSuggest.innerHTML =
        matchHtml + createHtml ||
        '<small class="customer-suggest-hint">Escribe un nombre para buscar o crear un cliente.</small>';
      cSuggest.querySelectorAll('[data-customer-id]').forEach(
        b =>
          (b.onclick = () => {
            const c = getCustomers().find(x => String(x.id) === b.dataset.customerId);
            if (!c) return;
            cHidden.value = c.id;
            cSearch.value = c.name;
            cSuggest.innerHTML = `<small class="customer-suggest-hint">Cliente seleccionado: ${esc(c.name)}</small>`;
          }),
      );
      cSuggest.querySelector('[data-create-customer]')?.addEventListener('click', () => {
        cHidden.value = '';
        cSuggest.innerHTML = `<small class="customer-suggest-hint">Se registrará ${esc(cSearch.value.trim())} automáticamente al guardar el pedido.</small>`;
      });
    }
    cSearch.oninput = showCustomerMatches;
    if (existing && selectedCustomer)
      cSuggest.innerHTML = `<small class="customer-suggest-hint">Cliente seleccionado: ${esc(selectedCustomer.name)}</small>`;
    modalBox.querySelector('#v5Mode').onchange = e =>
      modalBox.querySelector('#v5DeliveryWrap').classList.toggle('visible', e.target.value === 'Delivery');
  }
  // Inventario: catálogo simple; compras de varios insumos en una sola pantalla y fecha.
  function ingredientFormV5(id) {
    let a = getIngredients(),
      i = a.find(x => x.id === id) || {};
    open(
      id ? 'Editar insumo' : 'Nuevo insumo',
      `<div class="ingredient-form-grid"><label>Nombre del insumo<input id="v5IngName" value="${esc(i.name || '')}" placeholder="Ej. Café en grano"></label><label>Stock mínimo para alerta<input id="v5IngMin" type="number" min="0" step=".01" value="${i.min ?? ''}" placeholder="Ej. 2"></label><label class="full">Imagen referencial (URL)<input id="v5IngImage" value="${esc(i.image || '')}" placeholder="https://..."></label></div><p class="demo-note">La unidad y el costo se registran en cada compra, porque pueden variar.</p>`,
      box => {
        let name = box.querySelector('#v5IngName').value.trim();
        if (!name) return notify('Ingresa el nombre del insumo.');
        let obj = {
          ...i,
          id: id || Date.now(),
          name,
          min: Number(box.querySelector('#v5IngMin').value) || 0,
          image: box.querySelector('#v5IngImage').value.trim(),
        };
        write('ingredients', id ? a.map(x => (x.id === id ? obj : x)) : [...a, obj]);
        close();
        renderStockV5();
        notify('Insumo guardado.');
      },
      false,
    );
  }
  function renderStockV5() {
    let ins = getIngredients(),
      moves = read('stock', []),
      tb = $('#stockRows');
    if (!tb) return;
    let totals = ins.map(i => {
      let ms = moves.filter(m => String(m.ingredientId) === String(i.id) || m.name === i.name),
        qty = ms.reduce(
          (s, m) =>
            s +
            (m.kind === 'Salida' || m.kind === 'Consumo / salida'
              ? -Number(m.qtyNumber ?? (parseFloat(m.qty) || 0))
              : Number(m.qtyNumber ?? (parseFloat(m.qty) || 0))),
          0,
        );
      return { ...i, qty };
    });
    tb.innerHTML =
      totals
        .map(
          i =>
            `<tr><td><div class="stock-name-cell">${i.image ? `<img src="${esc(i.image)}" onerror="this.style.display='none'">` : ''}<b>${esc(i.name)}</b></div></td><td>${i.qty.toFixed(2)} ${esc(i.unit || '')}</td><td>${Number(i.cost || 0) > 0 ? money(i.cost) : 'Variable por compra'}</td><td><span class="pill ${i.qty <= (i.min || 0) ? 'preparing' : 'ready'}">${i.qty <= (i.min || 0) ? 'Stock bajo' : 'Disponible'}</span></td><td><button class="small-btn" data-v5-edit="${i.id}">Editar</button> <button class="small-btn danger" data-v5-del="${i.id}">Eliminar</button></td></tr>`,
        )
        .join('') || '<tr><td colspan="5">Aún no hay insumos registrados.</td></tr>';
    tb.querySelectorAll('[data-v5-edit]').forEach(
      b => (b.onclick = () => ingredientFormV5(Number(b.dataset.v5Edit))),
    );
    tb.querySelectorAll('[data-v5-del]').forEach(
      b =>
        (b.onclick = () => {
          if (confirm('¿Eliminar este insumo? Los movimientos históricos se conservan.')) {
            write(
              'ingredients',
              ins.filter(x => String(x.id) !== String(b.dataset.v5Del)),
            );
            renderStockV5();
          }
        }),
    );
    $('#stockValue').textContent = money(
      moves.reduce((s, m) => s + (m.kind === 'Compra' ? Number(m.cost || 0) : 0), 0),
    );
    $('#lowStockCount').textContent = totals.filter(i => i.qty <= (i.min || 0)).length;
    $('#stockPurchases').textContent = moves.length;
  }
  function movementFormV5() {
    let ins = getIngredients();
    if (!ins.length) {
      notify('Primero agrega los insumos al catálogo.');
      return;
    }
    let date = today(),
      rows = ins
        .map(
          i =>
            `<div class="bulk-stock-row" data-ing-row="${i.id}"><div class="bulk-stock-item">${i.image ? `<img src="${esc(i.image)}" onerror="this.style.display='none'">` : '<div class="stock-placeholder">✧</div>'}<div><b>${esc(i.name)}</b><small>Stock mínimo: ${i.min || 0}</small></div></div><label>Cantidad / unidad<input class="bulk-qty" placeholder="Ej. 2 kg, 500 g, 3 litros"></label><label>Costo total (S/)<input class="bulk-cost" type="number" min="0" step=".01" placeholder="0.00"></label></div>`,
        )
        .join('');
    open(
      'Registrar compra de insumos',
      `<div class="bulk-purchase-layout"><div class="bulk-purchase-main"><label>Buscar insumo<input id="v5IngSearch" placeholder="Filtrar por nombre…"></label><div class="bulk-stock-list" id="v5BulkRows">${rows}</div></div><aside class="bulk-purchase-aside"><label>Fecha de compra<input id="v5BulkDate" type="date" value="${date}"></label><div class="bulk-purchase-total"><small>Total de la compra</small><strong id="v5BulkTotal">S/ 0.00</strong></div><p class="demo-note">Completa solo los insumos que compraste. Puedes registrar varios en una sola operación.</p></aside></div>`,
      box => {
        let date = box.querySelector('#v5BulkDate').value,
          entries = [...box.querySelectorAll('[data-ing-row]')]
            .map(row => ({
              i: ins.find(x => x.id === Number(row.dataset.ingRow)),
              qty: row.querySelector('.bulk-qty').value.trim(),
              cost: Number(row.querySelector('.bulk-cost').value) || 0,
            }))
            .filter(x => x.qty);
        if (!entries.length) return notify('Ingresa la cantidad de al menos un insumo.');
        let moves = read('stock', []);
        entries.forEach((x, j) =>
          moves.push({
            id: Date.now() + j,
            ingredientId: x.i.id,
            name: x.i.name,
            kind: 'Compra',
            qty: x.qty,
            qtyNumber: parseFloat(x.qty.replace(',', '.')) || 0,
            cost: x.cost,
            date,
            unit: (x.qty.match(/[a-zA-ZáéíóúÁÉÍÓÚ]+/) || [])[0] || '',
          }),
        );
        write('stock', moves);
        close();
        renderStockV5();
        notify(`${entries.length} insumo(s) registrados en la compra.`);
      },
      true,
    );
    let box = $('.modal'),
      search = box.querySelector('#v5IngSearch');
    search.oninput = () =>
      box
        .querySelectorAll('[data-ing-row]')
        .forEach(
          r =>
            (r.style.display = r
              .querySelector('b')
              .textContent.toLowerCase()
              .includes(search.value.toLowerCase())
              ? ''
              : 'none'),
        );
    function total() {
      let n = [...box.querySelectorAll('.bulk-cost')].reduce((s, x) => s + (Number(x.value) || 0), 0);
      box.querySelector('#v5BulkTotal').textContent = money(n);
    }
    box.querySelectorAll('.bulk-cost').forEach(x => (x.oninput = total));
  }
  window.renderStockV5 = renderStockV5;
  const addIng = $('#addIngredientBtn');
  if (addIng) {
    const b = addIng.cloneNode(true);
    addIng.replaceWith(b);
    b.onclick = () => ingredientFormV5();
  }
  const addMov = $('#addStockBtn');
  if (addMov) {
    const b = addMov.cloneNode(true);
    addMov.replaceWith(b);
    b.textContent = '＋ Registrar compra';
    b.onclick = movementFormV5;
  }
  // Pedidos: cancelación y desaparición visual 30 s después de marcar entregado.
  function refreshOrders() {
    let root = $('#orders'),
      kan = root?.querySelector('.kanban');
    if (!kan) return;
    let all = getOrders(),
      now = Date.now(),
      visible = all.filter(
        o => !(o.state === 'delivered' && o.deliveredAt && now - Number(o.deliveredAt) >= 30000),
      );
    let cols = [
      ['received', 'Pedido agendado'],
      ['preparing', 'En preparación'],
      ['ready', 'Listos para recoger'],
      ['delivered', 'Entregados'],
      ['cancelled', 'Cancelados'],
    ];
    kan.classList.add('v5-kanban');
    kan.innerHTML = cols
      .map(
        ([st, label]) =>
          `<div class="kanban-col"><div class="kanban-head"><span>${label}</span><b>${visible.filter(o => o.state === st).length}</b></div>${
            visible
              .filter(o => o.state === st)
              .map(
                o =>
                  `<article class="ticket ${st === 'ready' ? 'ready-ticket' : ''} ${st === 'cancelled' ? 'cancelled-ticket' : ''}"><small>#${o.id} · ${esc(o.date || '')} ${esc(o.time || '')}</small><h4>${esc(o.customerName || 'Cliente ocasional')}</h4>${(o.items || []).map(i => `<p>${i.qty} × ${esc(i.name)}</p>`).join('')}<div class="ticket-foot"><b>${money(o.total)}</b><div class="ticket-actions">${st === 'received' ? `<button class="small-btn" data-order-next="preparing" data-id="${o.id}">Preparar</button>` : st === 'preparing' ? `<button class="small-btn ready-action" data-order-next="ready" data-id="${o.id}">Listo para recoger</button>` : st === 'ready' ? `<button class="small-btn dark" data-order-next="delivered" data-id="${o.id}">Entregado</button>` : st === 'delivered' ? '<span class="pill ready">Entregado</span>' : '<span class="pill neutral-pill">Cancelado</span>'}${!['delivered', 'cancelled'].includes(st) ? `<button class="small-btn danger" data-order-next="cancelled" data-id="${o.id}">Cancelar</button>` : ''}</div></div></article>`,
              )
              .join('') || '<p class="empty-state">Sin pedidos en esta etapa.</p>'
          }</div>`,
      )
      .join('');
    kan.querySelectorAll('[data-order-next]').forEach(
      b =>
        (b.onclick = () => {
          let a = getOrders(),
            o = a.find(x => String(x.id) === b.dataset.id);
          if (!o) return;
          o.state = b.dataset.orderNext;
          if (o.state === 'delivered') o.deliveredAt = Date.now();
          if (o.state === 'cancelled') o.cancelledAt = Date.now();
          write('orders', a);
          refreshOrders();
          notify(
            o.state === 'cancelled'
              ? 'Pedido cancelado; no se contabiliza como ingreso.'
              : 'Estado del pedido actualizado.',
          );
          if (o.state === 'delivered') setTimeout(refreshOrders, 30100);
        }),
    );
    localStorage.setItem(
      'viva_display_orders',
      JSON.stringify(visible.filter(o => ['received', 'preparing', 'ready'].includes(o.state))),
    );
  }
  // Alertas centralizadas para stock y pagos recurrentes; marcar pago resuelve la alerta del periodo.
  function addAlertCenter() {
    if ($('#alertsNav')) return;
    let nav = $('.sidebar nav') || $('.sidebar');
    let b = document.createElement('button');
    b.id = 'alertsNav';
    b.className = 'nav-item';
    b.dataset.view = 'alerts';
    b.innerHTML = '<span>♢</span> Alertas <i class="nav-count" id="alertBadge">0</i>';
    let anchor = $('#staff')?.previousElementSibling?.previousElementSibling;
    const navItems = $$('.nav-item[data-view]');
    if (navItems.length) navItems[navItems.length - 1].after(b);
    let section = document.createElement('section');
    section.className = 'view';
    section.id = 'alerts';
    section.innerHTML =
      '<div class="section-heading"><div><span class="kicker">CENTRO DE NOTIFICACIONES</span><h3>Alertas y recordatorios</h3></div><button class="small-btn" id="refreshAlerts">Actualizar</button></div><div class="alerts-list" id="v5AlertsList"></div>';
    $('#staff')?.after(section);
    b.onclick = () => {
      document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'alerts'));
      document.querySelectorAll('.nav-item[data-view]').forEach(n => n.classList.toggle('active', n === b));
      $('#pageTitle').textContent = 'Alertas';
      renderAlerts();
    };
    $('#refreshAlerts').onclick = renderAlerts;
  }
  function dateDue(day, monthOffset = 0) {
    let d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + monthOffset);
    let last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(Number(day) || 1, last));
    return d;
  }
  function renderOrderNavBadge() {
    const badge = $('.nav-item[data-view="orders"] .nav-count');
    if (!badge) return;
    const pending = getOrders().filter(o => ['received', 'preparing', 'ready'].includes(o.state)).length;
    badge.textContent = String(pending);
    badge.style.display = 'inline-flex';
  }
  let rewardAlertInitialized = false;
  function renderAlerts() {
    let root = $('#v5AlertsList');
    if (!root) return;
    let alerts = [],
      now = new Date(),
      todayDate = new Date(today() + 'T00:00:00');
    getIngredients().forEach(i => {
      let q = read('stock', [])
        .filter(m => m.ingredientId === i.id || m.name === i.name)
        .reduce(
          (s, m) =>
            s +
            (m.kind === 'Salida' || m.kind === 'Consumo / salida'
              ? -Number(m.qtyNumber ?? (parseFloat(m.qty) || 0))
              : Number(m.qtyNumber ?? (parseFloat(m.qty) || 0))),
          0,
        );
      if (Number(i.min || 0) > 0 && q <= Number(i.min || 0))
        alerts.push({
          type: 'stock',
          title: 'Stock bajo: ' + i.name,
          detail: `Existencia estimada ${q.toFixed(2)} · mínimo ${i.min || 0}`,
          level: 'warning',
        });
    });
    read('expenses', []).forEach(x => {
      if (!x.day || !['Mensual', 'Quincenal', 'Semanal'].includes(x.frequency)) return;
      let due = dateDue(x.day),
        diff = Math.round((due - todayDate) / 86400000),
        key = `${x.id}-${due.toISOString().slice(0, 10)}`,
        paid = read('paidExpenses', []).includes(key);
      if (paid) return;
      if (diff <= 7)
        alerts.push({
          type: 'expense',
          id: x.id,
          key,
          title: `Pago próximo: ${x.name}`,
          detail: `${money(x.amount)} · ${diff < 0 ? `Venció hace ${Math.abs(diff)} día(s)` : diff === 0 ? 'Vence hoy' : `Faltan ${diff} día(s)`}`,
          level: diff <= 1 ? 'urgent' : 'warning',
        });
    });
    const currentRewardAlerts = [];
    getCustomers().forEach(c => {
      const d = rewardData(c);
      if (d.available.length) {
        alerts.push({
          type: 'reward',
          customerId: c.id,
          title: `${c.name} tiene una recompensa disponible`,
          detail: `Puede reclamar ${d.available.length} premio(s): ${[...new Set(d.available.map(x => x.r.prize))].join(', ')}.`,
          level: 'reward',
        });
        d.available.forEach(x =>
          currentRewardAlerts.push(`${c.id}|${x.ruleId}|${today().slice(0, 7)}|${x.cycle}`),
        );
      }
    });
    const seen = new Set(read('rewardAlertSeen', []));
    if (rewardAlertInitialized) {
      const newly = currentRewardAlerts.filter(k => !seen.has(k));
      const customerIds = [...new Set(newly.map(k => k.split('|')[0]))];
      customerIds.forEach(id => {
        const c = getCustomers().find(x => String(x.id) === String(id));
        if (c) notify(`¡Hola! ${c.name} tiene una recompensa disponible en VIVA Rewards.`);
      });
    }
    currentRewardAlerts.forEach(k => seen.add(k));
    try {
      localStorage.setItem('viva_rewardAlertSeen', JSON.stringify([...seen]));
    } catch {}
    rewardAlertInitialized = true;
    const badge = $('#alertBadge');
    if (badge) badge.textContent = alerts.length;
    root.innerHTML =
      alerts
        .map(
          a =>
            `<article class="alert-card ${a.level}"><div><span class="alert-type">${a.type === 'stock' ? 'INVENTARIO' : a.type === 'expense' ? 'PAGO PROGRAMADO' : 'VIVA REWARDS'}</span><h4>${esc(a.title)}</h4><p>${esc(a.detail)}</p></div>${a.type === 'expense' ? `<button class="primary-btn" data-paid="${esc(a.key)}">Marcar como pagado</button>` : a.type === 'reward' ? `<button class="small-btn" data-reward-customer="${esc(a.customerId)}">Ver cliente</button>` : '<button class="small-btn" data-go-stock>Ver inventario</button>'}</article>`,
        )
        .join('') ||
      '<div class="panel"><h3>Todo al día</h3><p class="demo-note">No hay alertas pendientes de inventario, recompensas ni pagos próximos.</p></div>';
    root.querySelectorAll('[data-paid]').forEach(
      b =>
        (b.onclick = () => {
          let a = read('paidExpenses', []);
          a.push(b.dataset.paid);
          write('paidExpenses', a);
          renderAlerts();
          notify('Pago marcado como realizado.');
        }),
    );
    root.querySelectorAll('[data-go-stock]').forEach(
      b =>
        (b.onclick = () => {
          document.querySelector('[data-view="inventory"]')?.click();
        }),
    );
    root.querySelectorAll('[data-reward-customer]').forEach(
      b =>
        (b.onclick = () => {
          const c = getCustomers().find(x => String(x.id) === String(b.dataset.rewardCustomer));
          showView('customers');
          customerActions();
          setTimeout(() => {
            const row = $$('#customerRows tr').find(tr => tr.querySelector('td b')?.textContent === c?.name);
            row?.querySelector('[data-v7-detail]')?.click();
          }, 50);
        }),
    );
  }
  addAlertCenter();
  renderRewardsStats();
  // Ajuste visual de consentimiento y botones de acción.
  const style = document.createElement('style');
  style.textContent = `.modal.wide-modal{width:min(1120px,96vw);max-width:1120px;max-height:92vh;padding:30px 34px;overflow:auto}.modal.wide-modal h3{font-size:27px;margin-bottom:18px}.modal.wide-modal .modal-fields{font-size:13px}.modal.wide-modal label{font-size:12px}.modal.wide-modal label input,.modal.wide-modal label select{padding:12px;font-size:13px}.modal.wide-modal .dynamic-form-actions{position:sticky;bottom:-30px;background:#fffcf8;padding:12px 0 2px}.order-workspace{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(320px,.85fr);gap:24px}.order-catalog-pane,.order-detail-pane{min-width:0}.order-detail-pane{background:#f8f2eb;border:1px solid #e8ded3;border-radius:12px;padding:18px}.order-detail-pane h4{font:600 18px 'Playfair Display';margin:0 0 12px;color:#594332}.order-search-line{display:flex;align-items:end;justify-content:space-between;gap:12px}.order-search-line label{flex:1}.order-search-line span{font-size:11px;color:#9a8877;padding-bottom:15px}.order-category{border:1px solid #e8ded3;border-radius:10px;margin:8px 0;background:#fffdfa;overflow:hidden}.order-category summary{padding:13px 15px;cursor:pointer;font-weight:700;color:#604832;display:flex;justify-content:space-between}.order-category summary span{font-size:10px;color:#a08d7b;font-weight:400}.order-category-products{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:10px}.order-product{min-width:0;display:flex;align-items:center;gap:9px;border:1px solid #eee4da;border-radius:9px;background:#fff;padding:8px;text-align:left;cursor:pointer}.order-product img{width:52px;height:52px;object-fit:cover;border-radius:7px;background:#f0e8df}.order-product span{flex:1;min-width:0}.order-product b,.order-product small{display:block}.order-product b{font-size:12px;color:#594332}.order-product small{font-size:10px;color:#9a8877}.order-product strong{font-size:12px;color:#594332;white-space:nowrap}.order-product i{font-style:normal;color:#977653;font-size:18px}.order-detail-pane .check-label{display:flex;align-items:center;justify-content:flex-start;gap:8px;text-align:left}.order-detail-pane .check-label input{width:auto;margin:0}.customer-consent-left{justify-content:flex-start!important;text-align:left!important}.cart-box{background:#fffdfa;border:1px solid #e8ded3;border-radius:10px;padding:14px;margin:14px 0}.cart-box> b{color:#604832}.cart-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 0;border-bottom:1px solid #f0e9e1}.cart-row span b,.cart-row span small{display:block}.cart-row span b{font-size:12px}.cart-row span small{font-size:10px;color:#9b8977}.cart-stepper{display:flex;align-items:center;gap:7px}.cart-stepper button{border:0;border-radius:5px;padding:5px 8px;background:#eee3d7;color:#604832;cursor:pointer}.cart-stepper .cart-remove{background:#f6e4df;color:#9a4e3f}.cart-total{font-weight:700;text-align:right;padding-top:10px;color:#604832}.ingredient-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 18px}.ingredient-form-grid .full{grid-column:1/-1}.bulk-purchase-layout{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:22px}.bulk-purchase-aside{background:#f8f2eb;border-radius:12px;padding:18px;align-self:start}.bulk-stock-list{max-height:55vh;overflow:auto}.bulk-stock-row{display:grid;grid-template-columns:minmax(190px,1.2fr) minmax(140px,1fr) minmax(120px,.7fr);gap:12px;align-items:center;padding:10px;border-bottom:1px solid #eee5db}.bulk-stock-item{display:flex;align-items:center;gap:10px}.bulk-stock-item img,.stock-placeholder{width:48px;height:48px;object-fit:cover;border-radius:8px;background:#eee4da}.stock-placeholder{display:grid;place-items:center;color:#9b8064}.bulk-stock-item b,.bulk-stock-item small{display:block}.bulk-stock-item b{font-size:12px}.bulk-stock-item small{font-size:10px;color:#9b8977}.bulk-stock-row label{margin:0!important}.bulk-stock-row label input{padding:9px!important}.bulk-purchase-total{margin-top:20px;border-top:1px solid #e6d9ca;padding-top:16px}.bulk-purchase-total small,.bulk-purchase-total strong{display:block}.bulk-purchase-total strong{font:600 25px 'Playfair Display';color:#604832;margin-top:7px}.stock-name-cell{display:flex;align-items:center;gap:9px}.stock-name-cell img{width:38px;height:38px;object-fit:cover;border-radius:7px}.v5-kanban{grid-template-columns:repeat(5,minmax(210px,1fr));overflow-x:auto;align-items:start}.v5-kanban .kanban-col{min-width:210px}.v5-kanban .ticket h4{font-size:17px}.v5-kanban .ticket p{font-size:12px}.ticket-actions{display:flex;flex-wrap:wrap;gap:5px;justify-content:flex-end}.small-btn.danger{background:#f5e4df;color:#985444}.cancelled-ticket{opacity:.72;border-color:#e8d5cf}.customer-reward-summary{display:grid;grid-template-columns:1fr 1fr;gap:12px}.customer-reward-summary>div,.reward-earned{background:#f8f2eb;border-radius:9px;padding:12px;margin:8px 0}.customer-reward-summary small,.customer-reward-summary strong,.reward-earned b,.reward-earned small{display:block}.customer-reward-summary strong{font:600 22px 'Playfair Display';color:#604832}.reward-earned button{margin-top:8px}.customer-modal-actions{margin:15px 0}.alerts-list{display:grid;gap:12px}.alert-card{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:18px 20px;border:1px solid #e8ded3;border-radius:12px;background:#fffdfa}.alert-card.urgent{border-left:4px solid #b76c58}.alert-card.warning{border-left:4px solid #b79a6e}.alert-type{font-size:9px;letter-spacing:1px;color:#a08d7b}.alert-card h4{margin:5px 0;color:#594332;font:600 17px 'Playfair Display'}.alert-card p{margin:0;color:#8f7d6c;font-size:12px}.alert-card .primary-btn{white-space:nowrap}@media(max-width:900px){.order-workspace,.bulk-purchase-layout{grid-template-columns:1fr}.v5-kanban{grid-template-columns:repeat(5,240px)}.bulk-stock-row{grid-template-columns:1fr 1fr}.bulk-stock-item{grid-column:1/-1}}@media(max-width:600px){.modal.wide-modal{padding:22px 16px}.order-category-products{grid-template-columns:1fr}.ingredient-form-grid{grid-template-columns:1fr}.ingredient-form-grid .full{grid-column:auto}.alert-card{align-items:flex-start;flex-direction:column}}`;
  document.head.append(style);
  // Override the modal submit labels for all wide workflows and remove the useless acknowledgement button from view.
  $('#modalOk')?.remove();
  window.addEventListener('viva-update', () => {
    renderAlerts();
    customerActions();
    renderRewardsStats();
    renderRulesV13();
    renderOrderNavBadge();
  });
  document.querySelectorAll('.view').forEach(v =>
    v.addEventListener('click', () => {
      if (v.id === 'orders') refreshOrders();
      if (v.id === 'inventory') renderStockV5();
      if (v.id === 'alerts') renderAlerts();
    }),
  );
  // Hook refresh timer for auto-hide after the 30-second delivered display period.
  setInterval(() => {
    if ($('#orders')?.classList.contains('active')) refreshOrders();
  }, 5000);
  setTimeout(() => {
    refreshOrders();
    renderStockV5();
    customerActions();
    renderAlerts();
  }, 80);

  // DEMO 07 · paneles de historial, tablero persistente y recompensas trazables.
  function dateInputDefaults() {
    return { from: today(), to: today() };
  }
  function greeting() {
    const h = new Date().getHours();
    return h >= 5 && h < 12 ? 'Buenos días' : h >= 12 && h < 19 ? 'Buenas tardes' : 'Buenas noches';
  }
  function showView(id) {
    window.__vivaReturnView = id;
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === id));
    document
      .querySelectorAll('.nav-item[data-view]')
      .forEach(b => b.classList.toggle('active', b.dataset.view === id));
    const title = document.getElementById('pageTitle');
    if (title)
      title.innerHTML =
        (id === 'dashboard'
          ? greeting()
          : {
              orders: 'Pedidos',
              customers: 'Clientes',
              menu: 'Carta y productos',
              loyalty: 'VIVA Rewards',
              reports: 'Finanzas y reportes',
              inventory: 'Inventario e insumos',
              staff: 'Personal y gastos',
              goals: 'Metas y KPIs',
              alerts: 'Alertas',
            }[id] || 'VIVA CAFÉ') + (id === 'dashboard' ? ' <span>☀</span>' : '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function historyPanel(kind, title) {
    const returnView = kind === 'all' ? 'dashboard' : 'orders';
    window.__vivaReturnView = returnView;
    const states = kind === 'all' ? null : [kind],
      defaults = dateInputDefaults();
    const activityDate = o => {
      const stamp = o.state === 'delivered' ? o.deliveredAt : o.state === 'cancelled' ? o.cancelledAt : null;
      if (!stamp) return o.date || '';
      const d = new Date(stamp);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const draw = (from, to) => {
      let rows = getOrders()
        .filter(o => {
          const d = states ? activityDate(o) : o.date || '';
          return (!states || states.includes(o.state)) && (!from || d >= from) && (!to || d <= to);
        })
        .sort((a, b) => activityDate(b).localeCompare(activityDate(a)) || Number(b.id) - Number(a.id));
      const body = rows
        .map(
          o =>
            `<tr><td>#${esc(o.id)}</td><td>${esc(o.customerName || 'Cliente ocasional')}</td><td>${(o.items || []).map(i => `${esc(i.qty)} × ${esc(i.name)}`).join('<br>')}</td><td>${esc(activityDate(o))} ${esc(o.time || '')}</td><td>${money(o.productTotal ?? o.total)}</td><td>${esc(o.state === 'delivered' ? 'Entregado' : o.state === 'cancelled' ? 'Cancelado' : o.state === 'ready' ? 'Listo para recoger' : o.state === 'preparing' ? 'En preparación' : 'Agendado')}</td><td>${esc(o.mode || '—')}</td><td>${money(o.total)}</td></tr>`,
        )
        .join('');
      const tb = $('#v7HistoryRows');
      if (tb)
        tb.innerHTML =
          body || `<tr><td colspan="8" class="empty-state">No hay pedidos en ese periodo.</td></tr>`;
      const count = $('#v7HistoryCount');
      if (count) count.textContent = `${rows.length} pedidos`;
    };
    window.__vivaHistoryOpen = true;
    open(
      title,
      `<div class="v7-history-tools"><button class="small-btn" id="v7Today">Hoy</button><label>Desde <input id="v7From" type="date" value="${defaults.from}"></label><label>Hasta <input id="v7To" type="date" value="${defaults.to}"></label><button class="primary-btn" id="v7Apply">Filtrar</button><button class="small-btn" id="v7Export">Descargar Excel</button><strong id="v7HistoryCount"></strong></div><div class="v7-table-wrap"><table class="v7-history-table"><thead><tr><th>N.º</th><th>Cliente</th><th>Productos</th><th>Fecha</th><th>Total productos</th><th>Estado</th><th>Modalidad</th><th>Total cobrado</th></tr></thead><tbody id="v7HistoryRows"></tbody></table></div>`,
      () => {
        close();
        window.__vivaHistoryOpen = false;
        showView(returnView);
        if (returnView === 'dashboard') renderDashboardV7();
        else refreshOrders();
      },
      true,
    );
    const xBtn = $('#modalClose');
    if (xBtn && !xBtn.dataset.v7History) {
      xBtn.dataset.v7History = '1';
      xBtn.addEventListener(
        'click',
        () => {
          if (window.__vivaHistoryOpen) {
            window.__vivaHistoryOpen = false;
            setTimeout(() => {
              showView(window.__vivaReturnView || 'dashboard');
              if (window.__vivaReturnView === 'orders') refreshOrders();
              else renderDashboardV7();
            }, 0);
          }
        },
        true,
      );
    }
    draw(defaults.from, defaults.to);
    $('#v7Today').onclick = () => {
      $('#v7From').value = today();
      $('#v7To').value = today();
      draw(today(), today());
    };
    $('#v7Apply').onclick = () => {
      let a = $('#v7From').value,
        b = $('#v7To').value;
      if (a && b && a > b) {
        notify('La fecha inicial no puede ser posterior a la fecha final.');
        return;
      }
      draw(a, b);
    };
    $('#v7Export').onclick = () => {
      let a = $('#v7From').value,
        b = $('#v7To').value,
        rows = getOrders()
          .filter(o => {
            const d = states ? activityDate(o) : o.date || '';
            return (!states || states.includes(o.state)) && (!a || d >= a) && (!b || d <= b);
          })
          .sort((x, y) => (x.date || '').localeCompare(y.date || ''));
      downloadCSV(
        'VIVA_CAFE_Pedidos_' + (a || 'inicio') + '_a_' + (b || 'hoy') + '.csv',
        [
          'Pedido',
          'Cliente',
          'Fecha',
          'Hora',
          'Productos',
          'Total productos',
          'Delivery',
          'Total',
          'Estado',
          'Modalidad',
        ],
        rows.map(o => [
          o.id,
          o.customerName,
          o.date,
          o.time,
          (o.items || []).map(i => i.qty + ' x ' + i.name).join(' | '),
          o.productTotal ?? o.total,
          o.deliveryFee || 0,
          o.total,
          o.state,
          o.mode,
        ]),
      );
    };
  }
  // Cierre por X o clic fuera: volver a la sección que abrió el modal.
  document.getElementById('modal')?.addEventListener(
    'click',
    e => {
      if (e.target.id === 'modal' && window.__vivaReturnView) {
        const dest = window.__vivaReturnView || document.querySelector('.view.active')?.id || 'dashboard';
        window.__vivaHistoryOpen = false;
        setTimeout(() => {
          showView(dest);
          if (dest === 'orders') refreshOrders();
          else if (dest === 'dashboard') renderDashboardV7();
          else if (dest === 'customers') customerActions();
        }, 0);
      }
    },
    true,
  );
  document.getElementById('modalClose')?.addEventListener(
    'click',
    () => {
      if (window.__vivaReturnView) {
        const dest = window.__vivaReturnView || document.querySelector('.view.active')?.id || 'dashboard';
        window.__vivaHistoryOpen = false;
        setTimeout(() => {
          showView(dest);
          if (dest === 'orders') refreshOrders();
          else if (dest === 'dashboard') renderDashboardV7();
          else if (dest === 'customers') customerActions();
        }, 0);
      }
    },
    true,
  );
  const recDays = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  function recommendationForToday() {
    const day = new Date().getDay(),
      name = recDays[(day + 6) % 7],
      plan = read('recommendationPlan', {}),
      offers = read('recommendationOffers', []),
      manual = plan[name];
    if (manual) {
      const selected = offers.find(x => String(x.id) === String(manual));
      if (selected) return selected;
    }
    const scheduled = offers.find(x => (x.days || []).includes(name));
    if (scheduled) return scheduled;
    if (name === 'Jueves') {
      const p = getProducts().find(x => /club sandwich/i.test(x.name));
      return {
        name: 'Jueves de Club Sandwich',
        description:
          'El favorito de la casa: un club sandwich preparado al momento, ideal para acompañar con tu bebida preferida.',
        productId: p?.id,
      };
    }
    return offers.find(x => x.days?.length) || null;
  }
  function recommendationsPanel() {
    window.__vivaReturnView = 'dashboard';
    let offers = read('recommendationOffers', []),
      plan = read('recommendationPlan', {}),
      products = getProducts();
    const options = offers.map(o => `<option value="${o.id}">${esc(o.name)}</option>`).join('');
    open(
      'Recomendaciones y ofertas',
      `<p class="demo-note">Crea propuestas temáticas, asígnalas a uno o varios días y elige una recomendación manual. Si dejas el día en automático, se mostrará la oferta programada para ese día.</p><div class="recommendation-manager"><h4>Programación semanal</h4>${recDays.map(d => `<label>${d}<select data-rec-day="${d}"><option value="">Automático según día</option>${options}</select></label>`).join('')}<h4>Nueva recomendación / oferta</h4><label>Nombre temático<input id="recName" placeholder="Ej. Martes de Frappé"></label><label>Descripción<textarea id="recDesc" placeholder="Describe la oferta y qué la hace especial…"></textarea></label><label>Producto relacionado<input id="recProductSearch" autocomplete="off" placeholder="Buscar en tu carta…"><input id="recProduct" type="hidden" value=""><div id="recProductSuggestions" class="rec-product-suggestions"></div><small class="customer-suggest-hint">Solo puedes vincular productos existentes en tu carta.</small></label><label>Días programados<select id="recDays" multiple size="7">${recDays.map(d => `<option>${d}</option>`).join('')}</select></label><button type="button" class="primary-btn" id="recAdd">Guardar recomendación</button><h4>Recomendaciones creadas</h4><div id="recOfferList">${offers.map(o => `<div class="recommendation-row"><b>${esc(o.name)}</b><small>${esc((o.days || []).join(', ') || 'Sin día asignado')} · ${esc(o.description)}</small><div class="recommendation-actions"><button type="button" class="small-btn" data-rec-edit="${o.id}">Editar</button><button type="button" class="small-btn danger" data-rec-delete="${o.id}">Eliminar</button></div></div>`).join('') || '<p class="demo-note">Aún no hay recomendaciones creadas.</p>'}</div></div>`,
      box => {
        let p = {};
        box.querySelectorAll('[data-rec-day]').forEach(x => {
          if (x.value) p[x.dataset.recDay] = x.value;
        });
        write('recommendationPlan', p);
        close();
        showView('dashboard');
        renderDashboardV7();
        notify('Programación semanal guardada.');
      },
      true,
    );
    const box = $('.modal');
    box.querySelectorAll('[data-rec-day]').forEach(x => (x.value = plan[x.dataset.recDay] || ''));
    const rpSearch = box.querySelector('#recProductSearch'),
      rpHidden = box.querySelector('#recProduct'),
      rpList = box.querySelector('#recProductSuggestions');
    rpSearch.oninput = () => {
      const q = rpSearch.value.trim().toLocaleLowerCase('es');
      rpHidden.value = '';
      const found = products.filter(p => p.name.toLocaleLowerCase('es').includes(q)).slice(0, 8);
      rpList.innerHTML =
        (q
          ? found
              .map(
                p =>
                  `<button type="button" class="customer-suggestion" data-rec-product="${p.id}"><b>${esc(p.name)}</b><span>Seleccionar</span></button>`,
              )
              .join('')
          : '') ||
        (q ? '<small class="customer-suggest-hint">No hay productos que coincidan en tu carta.</small>' : '');
      rpList.querySelectorAll('[data-rec-product]').forEach(
        b =>
          (b.onclick = () => {
            const p = products.find(x => String(x.id) === b.dataset.recProduct);
            if (!p) return;
            rpHidden.value = p.id;
            rpSearch.value = p.name;
            rpList.innerHTML = `<small class="customer-suggest-hint">Producto seleccionado: ${esc(p.name)}</small>`;
          }),
      );
    };
    box.querySelector('#recAdd').onclick = () => {
      let name = box.querySelector('#recName').value.trim(),
        description = box.querySelector('#recDesc').value.trim();
      if (!name || !description) {
        notify('Completa el nombre y la descripción.');
        return;
      }
      let planNow = {};
      box.querySelectorAll('[data-rec-day]').forEach(x => {
        if (x.value) planNow[x.dataset.recDay] = x.value;
      });
      write('recommendationPlan', planNow);
      let days = [...box.querySelector('#recDays').selectedOptions].map(x => x.value),
        a = read('recommendationOffers', []);
      a.push({
        id: Date.now(),
        name,
        description,
        productId: box.querySelector('#recProduct').value || null,
        days,
      });
      write('recommendationOffers', a);
      close();
      recommendationsPanel();
    };
    box
      .querySelectorAll('[data-rec-edit]')
      .forEach(b => (b.onclick = () => editRecommendation(b.dataset.recEdit)));
    box.querySelectorAll('[data-rec-delete]').forEach(
      b =>
        (b.onclick = () => {
          write(
            'recommendationOffers',
            read('recommendationOffers', []).filter(x => String(x.id) !== b.dataset.recDelete),
          );
          recommendationsPanel();
        }),
    );
  }
  function editRecommendation(id) {
    const all = read('recommendationOffers', []),
      offer = all.find(x => String(x.id) === String(id));
    if (!offer) return;
    const products = getProducts();
    open(
      'Editar recomendación',
      `<div class="recommendation-manager"><label>Nombre temático<input id="erName" value="${esc(offer.name)}"></label><label>Descripción<textarea id="erDesc">${esc(offer.description || '')}</textarea></label><label>Producto relacionado<input id="erProductSearch" autocomplete="off" placeholder="Buscar en tu carta…" value="${esc(products.find(p => String(p.id) === String(offer.productId))?.name || '')}"><input id="erProduct" type="hidden" value="${esc(offer.productId || '')}"><div id="erProductSuggestions" class="rec-product-suggestions"></div><small class="customer-suggest-hint">Selecciona únicamente un producto existente en tu carta.</small></label><fieldset class="rec-days"><legend>Días programados</legend>${recDays.map(d => `<label><input type="checkbox" value="${d}" ${offer.days?.includes(d) ? 'checked' : ''}> ${d}</label>`).join('')}</fieldset></div>`,
      box => {
        const name = box.querySelector('#erName').value.trim(),
          description = box.querySelector('#erDesc').value.trim();
        if (!name || !description) return notify('Completa el nombre y la descripción.');
        const days = [...box.querySelectorAll('.rec-days input:checked')].map(x => x.value),
          productId = box.querySelector('#erProduct').value || null;
        write(
          'recommendationOffers',
          all.map(x => (String(x.id) === String(id) ? { ...x, name, description, productId, days } : x)),
        );
        close();
        recommendationsPanel();
        notify('Recomendación actualizada.');
      },
      true,
    );
    const box = $('.modal'),
      search = box.querySelector('#erProductSearch'),
      hidden = box.querySelector('#erProduct'),
      list = box.querySelector('#erProductSuggestions');
    search.oninput = () => {
      const q = search.value.trim().toLocaleLowerCase('es');
      hidden.value = '';
      const found = products.filter(p => p.name.toLocaleLowerCase('es').includes(q)).slice(0, 8);
      list.innerHTML =
        (q
          ? found
              .map(
                p =>
                  `<button type="button" class="customer-suggestion" data-er-product="${p.id}"><b>${esc(p.name)}</b><span>Seleccionar</span></button>`,
              )
              .join('')
          : '') ||
        (q ? '<small class="customer-suggest-hint">No hay productos que coincidan en tu carta.</small>' : '');
      list.querySelectorAll('[data-er-product]').forEach(
        b =>
          (b.onclick = () => {
            const p = products.find(x => String(x.id) === b.dataset.erProduct);
            if (!p) return;
            hidden.value = p.id;
            search.value = p.name;
            list.innerHTML = `<small class="customer-suggest-hint">Producto seleccionado: ${esc(p.name)}</small>`;
          }),
      );
    };
  }

  function renderDashboardV7(fromArg, toArg) {
    const from = fromArg ?? window.__vivaDashboardRange?.from ?? today(),
      to = toArg ?? window.__vivaDashboardRange?.to ?? today();
    window.__vivaDashboardRange = { from, to };
    const all = getOrders()
      .slice()
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || Number(b.id) - Number(a.id));
    const inRange = all.filter(o => (o.date || '') >= from && (o.date || '') <= to);
    const active = inRange.filter(o => o.state !== 'cancelled');
    const recent = $('.orders-panel .order-list');
    if (recent)
      recent.innerHTML =
        inRange
          .slice(0, 5)
          .map(
            o =>
              `<div class="order-row"><div class="order-number">#${esc(o.id)}</div><div class="order-info"><b>${esc(o.customerName || 'Cliente ocasional')}</b><small>${(o.items || []).reduce((s, i) => s + Number(i.qty || 0), 0)} productos · ${esc(o.date || '')} ${esc(o.time || '')}</small></div><div class="order-total">${money(o.total)}</div><span class="pill ${o.state === 'cancelled' ? 'neutral-pill' : o.state === 'delivered' ? 'ready' : o.state === 'ready' ? 'ready' : 'preparing'}">${esc(o.state === 'cancelled' ? 'Cancelado' : o.state === 'delivered' ? 'Entregado' : o.state === 'ready' ? 'Listo' : o.state === 'preparing' ? 'En preparación' : 'Agendado')}</span></div>`,
          )
          .join('') || '<p class="empty-state">No hay pedidos en el periodo seleccionado.</p>';
    const btn = $('.orders-panel [data-history="all"],.orders-panel [data-go="orders"]');
    if (btn) {
      btn.dataset.history = 'all';
      btn.removeAttribute('data-go');
      btn.onclick = () => historyPanel('all', 'Historial de pedidos');
    }
    const customers = getCustomers(),
      frequent = customers.filter(
        c => all.filter(o => String(o.customerId) === String(c.id) && o.state === 'delivered').length >= 2,
      ).length,
      pending = customers.filter(c => rewardStatus(c).length > 0).length;
    const stats = $('.loyalty-panel .reward-stats');
    if (stats)
      stats.innerHTML = `<div><strong>${customers.length}</strong><small>Clientes registrados</small></div><div><strong>${frequent}</strong><small>Clientes frecuentes</small></div><div><strong>${pending}</strong><small>Clientes con premios pendientes</small></div>`;
    const sales = active.reduce((sum, o) => sum + Number(o.total || 0), 0),
      avg = active.length ? sales / active.length : 0,
      served = new Set(active.map(o => o.customerId || o.customerName || 'ocasional')).size;
    const cards = $$('#dashboard .stats-grid .stat-card');
    if (cards.length >= 4) {
      cards[0].querySelector('.stat-top span:first-child').textContent =
        from === today() && to === today() ? 'Ventas del día' : 'Ventas del periodo';
      cards[0].querySelector('strong').textContent = money(sales);
      cards[0].querySelector('small').textContent = `${active.length} pedidos no cancelados`;
      cards[1].querySelector('.stat-top span:first-child').textContent = 'Pedidos';
      cards[1].querySelector('strong').textContent = String(active.length);
      cards[1].querySelector('small').textContent = 'Pedidos no cancelados';
      cards[2].querySelector('.stat-top span:first-child').textContent = 'Ticket promedio';
      cards[2].querySelector('strong').textContent = money(avg);
      cards[2].querySelector('small').textContent = 'Promedio del periodo';
      cards[3].querySelector('.stat-top span:first-child').textContent = 'Clientes atendidos';
      cards[3].querySelector('strong').textContent = String(served);
      cards[3].querySelector('small').textContent = 'Clientes únicos del periodo';
    }
    const title = $('#dashboardPeriodTitle');
    if (title) title.textContent = `Resumen: ${from || 'inicio'} al ${to || 'hoy'}`;
    const favCounts = {};
    active
      .filter(o => o.state === 'delivered')
      .forEach(o =>
        (o.items || []).forEach(i => {
          favCounts[i.name] = (favCounts[i.name] || 0) + Number(i.qty || 1);
        }),
      );
    const fav = Object.entries(favCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5),
      pop = $('.popular-panel');
    if (pop) {
      const head =
        pop.querySelector('.panel-head')?.outerHTML ||
        '<div class="panel-head"><div><span class="kicker">LO MÁS PEDIDO</span><h3>Favoritos del periodo</h3></div></div>';
      pop.innerHTML =
        head +
        (fav
          .map(
            ([n, q]) =>
              `<div class="popular-item"><div><b>${esc(n)}</b><small>${q} unidades</small></div></div>`,
          )
          .join('') || '<p class="demo-note">Sin productos entregados en este periodo.</p>');
    }
    const note = $('.note-panel');
    if (note) {
      const rec = recommendationForToday();
      note.querySelector('.kicker').textContent = 'RECOMENDACIÓN DEL DÍA';
      note.querySelector('h3').textContent = rec?.name || 'Recomendación para hoy';
      note.querySelector('p').textContent = rec?.description || 'No hay una oferta programada para hoy.';
      note.querySelector('[data-go="customers"]')?.remove();
      let buttons = note.querySelector('.recommendation-actions');
      if (!buttons) {
        buttons = document.createElement('div');
        buttons.className = 'recommendation-actions';
        note.append(buttons);
      }
      buttons.innerHTML =
        '<button class="text-btn" id="vivaSeeMenu">Ver carta y productos ↗</button><button class="text-btn" id="vivaSeeRecommendations">Ver recomendaciones ↗</button>';
      buttons.querySelector('#vivaSeeMenu').onclick = () => showView('menu');
      buttons.querySelector('#vivaSeeRecommendations').onclick = recommendationsPanel;
    }
  }
  function rewardClaimMatches(claim, rule, ruleIndex) {
    // La identidad de la regla es la referencia principal. Solo se recurre al
    // índice o al nombre del premio en reclamos antiguos que no tenían ruleId.
    if (claim.ruleId !== undefined && claim.ruleId !== null && String(claim.ruleId) !== '')
      return String(claim.ruleId) === String(rule.id || '');
    if (claim.ruleIndex !== undefined && claim.ruleIndex !== null && claim.ruleIndex !== '')
      return Number(claim.ruleIndex) === Number(ruleIndex);
    const prize = String(claim.prize || '')
      .trim()
      .toLocaleLowerCase('es');
    const accepted = [rule.prize, ...(rule.legacyPrizes || [])]
      .filter(Boolean)
      .map(x => String(x).trim().toLocaleLowerCase('es'));
    return !!prize && accepted.includes(prize);
  }
  function rewardData(c) {
    const month = today().slice(0, 7);
    const businessDate = o => {
      if (o.state === 'delivered' && o.deliveredAt) {
        const d = new Date(o.deliveredAt);
        if (!Number.isNaN(d.getTime()))
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }
      return String(o.date || '');
    };
    const os = getOrders().filter(o => String(o.customerId) === String(c.id) && o.state === 'delivered');
    const mo = os.filter(o => businessDate(o).startsWith(month));
    const spent = mo.reduce(
      (sum, o) =>
        sum + Math.max(0, Number(o.productTotal ?? Number(o.total || 0) - Number(o.deliveryFee || 0))),
      0,
    );
    // Una visita equivale a un día calendario con al menos un pedido entregado,
    // independientemente de cuántas cuentas haga el cliente ese mismo día.
    const visitDays = [...new Set(mo.map(businessDate).filter(Boolean))].sort();
    const visits = visitDays.length;
    const rules = ensureRewardRuleIds().filter(
      r => Number(r.target) > 0 && (r.type === 'Consumo mensual' || r.type === 'Número de visitas'),
    );
    const rawClaims = read('claimedRewards', []).filter(x => String(x.customerId) === String(c.id));
    const seenClaims = new Set(),
      claims = rawClaims.filter(x => {
        const m = String(x.month || String(x.date || '').slice(0, 7)),
          ruleKey = x.ruleId
            ? `id:${x.ruleId}`
            : x.ruleIndex !== undefined
              ? `idx:${x.ruleIndex}`
              : `prize:${String(x.prize || '')
                  .trim()
                  .toLocaleLowerCase('es')}`,
          cycleKey =
            x.cycle !== undefined && x.cycle !== null
              ? `cycle:${x.cycle}`
              : `legacy:${x.date || ''}:${String(x.prize || '')
                  .trim()
                  .toLocaleLowerCase('es')}`,
          key = `${m}|${ruleKey}|${cycleKey}`;
        if (seenClaims.has(key)) return false;
        seenClaims.add(key);
        return true;
      });
    const monthClaims = claims.filter(x => String(x.month || String(x.date || '').slice(0, 7)) === month);
    const available = [],
      progress = [];
    rules.forEach((r, i) => {
      const value = r.type === 'Consumo mensual' ? spent : visits,
        target = Number(r.target),
        earned = Math.floor(value / target);
      const used = monthClaims.filter(x => rewardClaimMatches(x, r, i)).length;
      const count = Math.max(0, earned - used),
        remainder = Math.max(0, value - used * target);
      progress.push({
        r,
        index: i,
        value: remainder,
        target,
        pct: count > 0 ? 100 : Math.min(100, (remainder / target) * 100),
        remaining: Math.max(0, target - remainder),
        available: count > 0,
        availableCount: count,
        used,
        earned,
      });
      for (let n = used + 1; n <= earned; n++) available.push({ r, ruleId: r.id, cycle: n, index: i });
    });
    return { os, mo, spent, visits, visitDays, rules, claims, monthClaims, available, progress };
  }
  function rewardStatus(c) {
    return rewardData(c).available;
  }
  function migrateRewardPrizeToMenu() {
    const products = getProducts(),
      frappe = products.find(p => /frapp[eé]/i.test(p.name || ''));
    if (!frappe) return;
    const rules = ensureRewardRuleIds();
    let changed = false;
    rules.forEach(r => {
      if (/limonada/i.test(String(r.prize || ''))) {
        r.legacyPrizes = [...new Set([...(r.legacyPrizes || []), r.prize])];
        r.prize = frappe.name;
        r.prizeProductId = frappe.id;
        changed = true;
      }
    });
    if (changed) write('rules', rules);
  }
  function migrateRewardClaimHistoryV16() {
    const rules = ensureRewardRuleIds(),
      arr = read('claimedRewards', []);
    let changed = false;
    const next = arr.map(claim => {
      let rule = rules.find(r => claim.ruleId && String(r.id) === String(claim.ruleId));
      if (!rule && claim.ruleIndex !== undefined) rule = rules[Number(claim.ruleIndex)];
      if (!rule && claim.prize) {
        rule = rules.find(r =>
          (r.legacyPrizes || []).some(
            p => String(p).toLocaleLowerCase('es') === String(claim.prize).toLocaleLowerCase('es'),
          ),
        );
        if (!rule && /limonada/i.test(String(claim.prize)))
          rule = rules.find(r => r.type === 'Consumo mensual' && /frapp[eé]/i.test(String(r.prize || '')));
      }
      const replacement = rule?.prize || claim.prize || 'Recompensa';
      if (
        claim.prize !== replacement ||
        claim.status !== 'Entregada' ||
        claim.delivered !== true ||
        (!claim.prizeProductId && rule?.prizeProductId)
      ) {
        changed = true;
        return {
          ...claim,
          prize: replacement,
          prizeProductId: claim.prizeProductId || rule?.prizeProductId || null,
          status: 'Entregada',
          delivered: true,
          ruleType: claim.ruleType || rule?.type || '',
          ruleTarget: claim.ruleTarget || rule?.target || null,
        };
      }
      return claim;
    });
    if (changed) write('claimedRewards', next);
    return next;
  }
  function openRewardRuleFormV13(idx) {
    migrateRewardPrizeToMenu();
    const rules = ensureRewardRuleIds(),
      r = idx !== undefined ? rules[idx] : {},
      products = getProducts();
    if (!products.length) {
      notify('Primero registra productos en Carta y productos.');
      return;
    }
    const chosen =
      products.find(p => String(p.id) === String(r.prizeProductId)) ||
      products.find(
        p => String(p.name).toLocaleLowerCase('es') === String(r.prize || '').toLocaleLowerCase('es'),
      ) ||
      null;
    const productCards = products
      .map(
        p =>
          `<button type="button" class="v13-reward-product ${chosen && String(chosen.id) === String(p.id) ? 'selected' : ''}" data-reward-product="${esc(p.id)}"><img src="${esc(p.image || '')}" alt="${esc(p.name)}" onerror="this.style.display='none'"><span><b>${esc(p.name)}</b><small>${money(p.price)}</small></span></button>`,
      )
      .join('');
    open(
      idx !== undefined ? 'Editar regla VIVA Rewards' : 'Nueva regla VIVA Rewards',
      `<div class="v13-rule-form">
  <label>Tipo de meta<select id="v13RuleType"><option ${r.type === 'Consumo mensual' ? 'selected' : ''}>Consumo mensual</option><option ${r.type === 'Número de visitas' ? 'selected' : ''}>Número de visitas</option></select></label>
  <label>Objetivo (S/ o visitas)<input id="v13RuleTarget" type="number" min="1" step="1" value="${r.target ?? 300}"></label>
  <label>Buscar recompensa en tu carta<input id="v13RuleSearch" autocomplete="off" placeholder="Escribe el nombre del producto…" value="${esc(chosen?.name || '')}"></label>
  <input id="v13RuleProductId" type="hidden" value="${esc(chosen?.id || '')}">
  <div class="v13-reward-product-grid" id="v13RuleProducts">${productCards}</div>
  <small class="customer-suggest-hint">La recompensa debe ser un producto activo de tu carta. Selecciónalo en las tarjetas o búscalo por nombre.</small>
 </div>`,
      box => {
        const type = box.querySelector('#v13RuleType').value,
          target = Number(box.querySelector('#v13RuleTarget').value),
          pid = box.querySelector('#v13RuleProductId').value,
          product = getProducts().find(p => String(p.id) === String(pid));
        if (!target || target <= 0) return notify('Ingresa un objetivo válido.');
        if (!product) return notify('Selecciona una recompensa existente en tu carta.');
        const current = ensureRewardRuleIds(),
          obj = {
            ...r,
            id: r.id || 'reward-' + Date.now().toString(36),
            type,
            target,
            prize: product.name,
            prizeProductId: product.id,
          };
        if (idx === undefined) current.push(obj);
        else current[idx] = obj;
        write('rules', current);
        close();
        renderRulesV13();
        customerActions();
        renderRewardsStats();
        renderAlerts();
        notify('Regla de Rewards guardada.');
      },
      true,
      'Guardar regla',
    );
    const box = $('.modal'),
      search = box.querySelector('#v13RuleSearch'),
      grid = box.querySelector('#v13RuleProducts'),
      hidden = box.querySelector('#v13RuleProductId');
    function selectProduct(id) {
      const p = products.find(x => String(x.id) === String(id));
      if (!p) return;
      hidden.value = p.id;
      search.value = p.name;
      grid
        .querySelectorAll('[data-reward-product]')
        .forEach(b => b.classList.toggle('selected', String(b.dataset.rewardProduct) === String(id)));
    }
    grid
      .querySelectorAll('[data-reward-product]')
      .forEach(b => (b.onclick = () => selectProduct(b.dataset.rewardProduct)));
    search.oninput = () => {
      const q = search.value.trim().toLocaleLowerCase('es');
      grid.querySelectorAll('[data-reward-product]').forEach(b => {
        const p = products.find(x => String(x.id) === String(b.dataset.rewardProduct));
        b.style.display =
          !q ||
          String(p?.name || '')
            .toLocaleLowerCase('es')
            .includes(q)
            ? ''
            : 'none';
      });
      if (!products.some(p => String(p.name).toLocaleLowerCase('es') === q)) hidden.value = '';
    };
  }
  function renderRulesV13() {
    const panel = $('#loyalty .rule-panel');
    if (!panel) return;
    migrateRewardPrizeToMenu();
    const rules = ensureRewardRuleIds(),
      customers = getCustomers();
    panel.innerHTML =
      `<div class="panel-head"><div><span class="kicker">REGLAS Y PROMOCIONES</span><h3>Promociones configuradas</h3></div><button type="button" class="small-btn" id="v13AddRule">＋ Nueva regla</button></div>` +
      (rules.length
        ? rules
            .map((r, i) => {
              const qualified = customers
                .map(c => ({ c, d: rewardData(c) }))
                .filter(x => x.d.available.some(a => String(a.ruleId) === String(r.id)));
              const count = qualified.length;
              const names = qualified
                .map(
                  x =>
                    `<button type="button" class="v17-qualified-customer" data-v17-open-customer="${esc(x.c.id)}">${esc(x.c.name)}</button>`,
                )
                .join('');
              return `<div class="v17-rule-card"><div class="v17-rule-main"><b>${esc(r.type)}</b><small>Objetivo: ${r.type === 'Consumo mensual' ? money(r.target) : esc(r.target + ' visitas')} · Premio: ${esc(r.prize || 'Por definir')}</small></div><div class="v17-rule-count"><small>Clientes que pueden reclamar</small><strong>${count}</strong></div><div class="v17-rule-clients"><small>Clientes que pueden reclamar</small><div>${names || '<span class="v17-no-clients">Ninguno por ahora</span>'}</div></div><div class="v17-rule-actions"><button type="button" class="small-btn" data-v13-rule-edit="${i}">Editar</button><button type="button" class="small-btn danger" data-v13-rule-del="${i}">Eliminar</button></div></div>`;
            })
            .join('')
        : '<p class="demo-note">Aún no hay reglas guardadas. Crea una promoción para empezar a medir quiénes califican.</p>');
    $('#v13AddRule')?.addEventListener('click', () => openRewardRuleFormV13());
    panel
      .querySelectorAll('[data-v13-rule-edit]')
      .forEach(b => (b.onclick = () => openRewardRuleFormV13(Number(b.dataset.v13RuleEdit))));
    panel.querySelectorAll('[data-v13-rule-del]').forEach(
      b =>
        (b.onclick = () => {
          const arr = ensureRewardRuleIds(),
            i = Number(b.dataset.v13RuleDel);
          if (!arr[i]) return;
          if (!confirm('¿Eliminar esta regla de VIVA Rewards? El historial de reclamos se conservará.'))
            return;
          arr.splice(i, 1);
          write('rules', arr);
          renderRulesV13();
          renderRewardsStats();
          customerActions();
        }),
    );
    panel.querySelectorAll('[data-v17-open-customer]').forEach(
      b =>
        (b.onclick = () => {
          const id = String(b.dataset.v17OpenCustomer);
          showView('customers');
          const q = $('#customerSearch');
          if (q && q.value) {
            q.value = '';
            q.dispatchEvent(new Event('input', { bubbles: true }));
          }
          setTimeout(() => {
            const row = $$('#customerRows tr').find(
              tr => String(tr.querySelector('[data-v7-detail]')?.dataset.customerId || '') === id,
            );
            row?.querySelector('[data-v7-detail]')?.click();
          }, 80);
        }),
    );
  }
  function customerForRow(tr) {
    const id = tr.querySelector('[data-customer-edit]')?.dataset.customerEdit;
    if (id !== undefined) return getCustomers().find(x => String(x.id) === String(id));
    const name = tr.querySelector('td b')?.textContent?.trim();
    return getCustomers().find(x => String(x.name || '').trim() === name);
  }
  function customerActions() {
    $$('#customerRows tr').forEach(tr => {
      const c = customerForRow(tr),
        cell = tr.lastElementChild;
      if (!c || !cell) return;
      // No ocultar nunca el acceso a Rewards: primero se garantiza el botón y
      // luego se actualiza su estado según el cálculo vigente.
      let btn = cell.querySelector('[data-v7-detail]');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.v7Detail = '1';
        btn.textContent = 'Detalle / Rewards';
        btn.className = 'small-btn';
        cell.append(btn);
      }
      let data;
      try {
        data = rewardData(c);
      } catch (err) {
        console.error('VIVA Rewards: no se pudo calcular el estado del cliente', c?.name, err);
        btn.classList.remove('v7-reward-alert');
        btn.onclick = () =>
          notify('No se pudo calcular Rewards. Revisa las reglas y los pedidos de este cliente.');
        return;
      }
      const has = data.available.length > 0,
        near = data.progress.some(x => !x.available && x.pct >= 80);
      if (tr.children[1]) tr.children[1].textContent = String(data.visits);
      if (tr.children[2]) tr.children[2].innerHTML = `<b>${money(data.spent)}</b>`;
      if (tr.children[4])
        tr.children[4].innerHTML = `<span class="pill ${has ? 'ready' : near ? 'preparing' : 'neutral-pill'}">${has ? 'Recompensa disponible' : near ? 'Estás muy cerca' : 'En progreso'}</span>`;
      // El acceso al detalle siempre está disponible; el parpadeo se reserva
      // exclusivamente para clientes con al menos un ciclo que aún no reclamaron.
      btn.classList.toggle('v7-reward-alert', has);
      btn.dataset.customerId = String(c.id);
      btn.setAttribute(
        'aria-label',
        has ? `Ver recompensas disponibles de ${c.name}` : `Ver Rewards de ${c.name}`,
      );
      btn.onclick = () => {
        const current = rewardData(c);
        const offers =
          current.available
            .map(
              x =>
                `<div class="reward-earned"><b>${esc(x.r.prize || 'Recompensa')}</b><small>${esc(x.r.type)} · Meta ${x.r.type === 'Consumo mensual' ? money(x.r.target) : x.r.target + ' visitas'} · ciclo ${x.cycle}</small><button type="button" class="small-btn" data-v7-claim="${esc(x.ruleId)}" data-cycle="${x.cycle}">Reclamar ${esc(x.r.prize || 'recompensa')}</button></div>`,
            )
            .join('') || '<p class="demo-note">No hay recompensas disponibles para reclamar.</p>';
        const progress = current.progress
          .map(
            x =>
              `<div class="reward-progress-item"><div><span>${esc(x.r.prize || 'Recompensa')} · ${esc(x.r.type)}</span><b>${x.r.type === 'Consumo mensual' ? money(x.value) + ' / ' + money(x.target) : x.value + ' / ' + x.target + ' visitas'}</b></div><div class="v7-progress"><span style="width:${x.pct}%"></span></div><small>${x.available ? `${x.availableCount} recompensa(s) disponible(s) para reclamar` : x.pct >= 80 ? '¡Estás muy cerca!' : x.r.type === 'Consumo mensual' ? 'Te faltan ' + money(x.remaining) : 'Te faltan ' + x.remaining + ' visitas'}</small></div>`,
          )
          .join('');
        const history = current.claims
          .slice()
          .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
          .map(
            (x, i) =>
              `<div class="history-row"><b>${esc(x.prize || 'Recompensa')}</b><span>Reclamada: ${esc(x.date || '—')} · Entregada</span><button type="button" class="small-btn" data-v7-claim-detail="${i}">Ver detalle</button></div>`,
          )
          .join('');
        open(
          'VIVA Rewards · ' + c.name,
          `<div class="customer-reward-summary"><div><small>Consumo del mes</small><strong>${money(current.spent)}</strong></div><div><small>Visitas del mes</small><strong>${current.visits}</strong></div></div><h4>Progreso de tus promociones</h4>${progress || '<p class="demo-note">Configura promociones activas para mostrar el progreso.</p>'}<h4>Recompensas por reclamar</h4>${offers}<h4>Historial de recompensas reclamadas</h4>${history || '<p class="demo-note">Todavía no hay reclamos registrados.</p>'}<h4>Pedidos entregados del mes</h4>${
            current.mo
              .slice()
              .reverse()
              .map(
                o =>
                  `<div class="history-row"><b>#${o.id} · ${esc(o.date || '')}</b><span>${(o.items || []).map(i => `${i.qty}× ${esc(i.name)}`).join(', ')}</span><strong>${money(o.productTotal ?? o.total)}</strong></div>`,
              )
              .join('') || '<p class="demo-note">Sin pedidos entregados este mes.</p>'
          }`,
          () => close(),
          true,
        );
        $$('.modal [data-v7-claim]').forEach(
          b =>
            (b.onclick = () => {
              const arr = read('claimedRewards', []),
                rule = ensureRewardRuleIds().find(x => String(x.id) === String(b.dataset.v7Claim)),
                cycle = Number(b.dataset.cycle),
                month = today().slice(0, 7);
              if (!rule) return;
              if (
                arr.some(
                  x =>
                    String(x.customerId) === String(c.id) &&
                    String(x.ruleId || '') === String(rule.id) &&
                    String(x.month || String(x.date || '').slice(0, 7)) === month &&
                    Number(x.cycle || 1) === cycle,
                )
              ) {
                notify('Esta recompensa ya fue reclamada.');
                return;
              }
              // Revalidar justo antes de guardar para impedir doble clic o reclamos obsoletos.
              const fresh = rewardData(c).available.some(
                x => String(x.ruleId) === String(rule.id) && Number(x.cycle) === cycle,
              );
              if (!fresh) {
                notify('Esta recompensa ya no está disponible. Actualiza el detalle del cliente.');
                customerActions();
                renderRewardsStats();
                renderRulesV13();
                return;
              }
              arr.push({
                customerId: c.id,
                ruleId: rule.id,
                cycle,
                month,
                date: today(),
                prize: rule.prize || 'Recompensa',
                prizeProductId: rule.prizeProductId || null,
                ruleType: rule.type,
                ruleTarget: rule.target,
                delivered: true,
                status: 'Entregada',
              });
              write('claimedRewards', arr);
              notify('Reclamo registrado correctamente.');
              btn.click();
              renderRewardsStats();
              renderRulesV13();
              renderAlerts();
            }),
        );
        $$('.modal [data-v7-claim-detail]').forEach(
          b =>
            (b.onclick = () => {
              const x = current.claims[Number(b.dataset.v7ClaimDetail)];
              if (!x) return;
              open(
                'Detalle de recompensa',
                `<div class="reward-detail-card"><h4>${esc(x.prize || 'Recompensa')}</h4><p>Cliente: <b>${esc(c.name)}</b></p><p>Fecha de reclamo: <b>${esc(x.date || 'No registrada')}</b></p><p>Estado: <b>Entregada</b></p><p>Promoción: <b>${esc(x.ruleType || current.rules.find(r => String(r.id) === String(x.ruleId))?.type || 'VIVA Rewards')}</b></p><p>Producto otorgado: <b>${esc(x.prize || 'Recompensa')}</b></p><p>Objetivo: <b>${x.ruleTarget ? (x.ruleType === 'Consumo mensual' ? money(x.ruleTarget) : x.ruleTarget + ' visitas') : '—'}</b></p></div>`,
                () => {
                  btn.click();
                },
                false,
              );
            }),
        );
      };
    });
    // Ordena los clientes con premios disponibles primero; luego los más cercanos al siguiente umbral.
    const tbody = $('#customerRows');
    if (tbody) {
      const rows = [...tbody.querySelectorAll('tr')].filter(tr => tr.querySelector('[data-v7-detail]'));
      const scored = rows
        .map((tr, index) => {
          const c = customerForRow(tr),
            d = c ? rewardData(c) : null;
          const available = d?.available.reduce((n, x) => n + 1, 0) || 0;
          const near = d?.progress.filter(x => !x.available).reduce((m, x) => Math.max(m, x.pct), 0) || 0;
          const last = (d?.os || [])
            .map(o =>
              o.deliveredAt
                ? new Date(o.deliveredAt).getTime()
                : new Date((o.date || '') + 'T00:00:00').getTime(),
            )
            .filter(Number.isFinite)
            .reduce((m, x) => Math.max(m, x), 0);
          return { tr, index, available, near, last };
        })
        .sort(
          (a, b) =>
            (b.available > 0 ? 1 : 0) - (a.available > 0 ? 1 : 0) ||
            b.available - a.available ||
            (b.near >= 80 ? 1 : 0) - (a.near >= 80 ? 1 : 0) ||
            b.near - a.near ||
            b.last - a.last ||
            a.index - b.index,
        );
      const desired = scored.map(x => x.tr),
        current = rows;
      if (desired.some((tr, i) => tr !== current[i])) {
        const frag = document.createDocumentFragment();
        desired.forEach(tr => frag.appendChild(tr));
        tbody.appendChild(frag);
      }
    }
  }

  function refreshOrders() {
    const root = $('#orders'),
      kan = root?.querySelector('.kanban');
    if (!kan) return;
    let all = getOrders();
    const activityDay = o => {
      const stamp = o.state === 'delivered' ? o.deliveredAt : o.state === 'cancelled' ? o.cancelledAt : null;
      if (!stamp) return o.date;
      const d = new Date(stamp);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const cols = [
      ['received', 'Pedido agendado'],
      ['preparing', 'En preparación'],
      ['ready', 'Listos para recoger'],
      ['delivered', 'Entregados'],
      ['cancelled', 'Cancelados'],
    ];
    kan.classList.add('v5-kanban');
    kan.innerHTML = cols
      .map(([st, label]) => {
        let list = all
          .filter(
            o => o.state === st && (!['delivered', 'cancelled'].includes(st) || activityDay(o) === today()),
          )
          .sort((a, b) => Number(b.id) - Number(a.id));
        let archive = st === 'delivered' || st === 'cancelled';
        return `<div class="kanban-col"><div class="kanban-head"><span>${label}</span><b>${list.length}</b></div>${archive ? `<button class="text-btn v7-archive" data-archive="${st}">Ver todos ↗</button>` : ''}${
          list
            .slice(0, archive ? 6 : 30)
            .map(o =>
              archive
                ? `<article class="ticket v7-compact-ticket"><b>#${esc(o.id)}</b><span>${esc(o.customerName || 'Cliente ocasional')}</span></article>`
                : `<article class="ticket ${st === 'ready' ? 'ready-ticket' : ''}"><small>#${o.id} · ${esc(o.date || '')} ${esc(o.time || '')}</small><h4>${esc(o.customerName || 'Cliente ocasional')}</h4>${(o.items || []).map(i => `<p>${i.qty} × ${esc(i.name)}</p>`).join('')}<div class="ticket-foot"><b>${money(o.total)}</b><div class="ticket-actions"><button class="small-btn order-edit-btn" data-edit-order="${o.id}">Editar</button>${st === 'received' ? `<button class="small-btn" data-order-next="preparing" data-id="${o.id}">Preparar</button>` : st === 'preparing' ? `<button class="small-btn ready-action" data-order-next="ready" data-id="${o.id}">Listo para recoger</button>` : `<button class="small-btn dark" data-order-next="delivered" data-id="${o.id}">Entregado</button>`}<button class="small-btn danger" data-order-next="cancelled" data-id="${o.id}">Cancelar</button></div></div></article>`,
            )
            .join('') || '<p class="empty-state">Sin pedidos en esta etapa.</p>'
        }</div>`;
      })
      .join('');
    kan.querySelectorAll('[data-order-next]').forEach(
      b =>
        (b.onclick = () => {
          let a = getOrders(),
            o = a.find(x => String(x.id) === b.dataset.id);
          if (!o) return;
          o.state = b.dataset.orderNext;
          if (o.state === 'delivered') o.deliveredAt = Date.now();
          if (o.state === 'cancelled') o.cancelledAt = Date.now();
          write('orders', a);
          refreshOrders();
          renderDashboardV7();
          notify(
            o.state === 'cancelled'
              ? 'Pedido cancelado; no se contabiliza como ingreso.'
              : 'Estado del pedido actualizado.',
          );
        }),
    );
    kan
      .querySelectorAll('[data-edit-order]')
      .forEach(b => (b.onclick = () => newOrderWide(b.dataset.editOrder)));
    kan
      .querySelectorAll('[data-archive]')
      .forEach(
        b =>
          (b.onclick = () =>
            historyPanel(
              b.dataset.archive,
              b.dataset.archive === 'delivered' ? 'Pedidos entregados' : 'Pedidos cancelados',
            )),
      );
    renderOrderNavBadge();
  }
  function productUploadForm(id) {
    const products = read('productsV3', []),
      p = products.find(x => String(x.id) === String(id)) || {};
    open(
      id ? 'Editar producto' : 'Nuevo producto',
      `<label>Nombre<input id="v7pName" value="${esc(p.name || '')}"></label><label>Categoría<select id="v7pCat">${read(
        'categoriesV3',
        [],
      )
        .map(c => `<option ${p.category === c ? 'selected' : ''}>${esc(c)}</option>`)
        .join(
          '',
        )}</select></label><label>Precio (S/)<input id="v7pPrice" type="number" min="0" step=".01" value="${p.price ?? ''}"></label><label>Descripción<textarea id="v7pDesc">${esc(p.desc || '')}</textarea></label><label>Imagen del producto<input id="v7pFile" type="file" accept="image/*"></label><div class="v7-image-preview">${p.image ? `<img src="${esc(p.image)}">` : 'Sin imagen seleccionada'}</div>`,
      box => {
        let name = box.querySelector('#v7pName').value.trim(),
          price = Number(box.querySelector('#v7pPrice').value);
        if (!name || price <= 0) return notify('Completa el nombre y un precio válido.');
        let file = box.querySelector('#v7pFile').files[0],
          save = image => {
            let obj = {
              ...p,
              id: p.id || Date.now(),
              name,
              category: box.querySelector('#v7pCat').value,
              price,
              desc: box.querySelector('#v7pDesc').value.trim(),
              image: image ?? p.image ?? '',
              active: true,
            };
            try {
              write(
                'productsV3',
                id ? products.map(x => (String(x.id) === String(id) ? obj : x)) : [...products, obj],
              );
            } catch (err) {
              notify('La imagen supera el espacio disponible. Elige una imagen más pequeña.');
              return;
            }
            close();
            document.querySelector('[data-view="menu"]')?.click();
            window.renderMenu?.();
            notify('Producto guardado.');
          };
        if (file) {
          if (!file.type.startsWith('image/')) return notify('Selecciona un archivo de imagen.');
          let reader = new FileReader();
          reader.onload = () => {
            const img = new Image();
            img.onload = () => {
              const max = 900,
                scale = Math.min(1, max / Math.max(img.width, img.height)),
                canvas = document.createElement('canvas');
              canvas.width = Math.max(1, Math.round(img.width * scale));
              canvas.height = Math.max(1, Math.round(img.height * scale));
              canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
              save(canvas.toDataURL('image/jpeg', 0.78));
            };
            img.onerror = () => notify('No se pudo procesar la imagen seleccionada.');
            img.src = reader.result;
          };
          reader.onerror = () => notify('No se pudo leer la imagen.');
          reader.readAsDataURL(file);
        } else save(p.image);
      },
      false,
    );
  }
  document.addEventListener(
    'click',
    e => {
      let edit = e.target.closest('#addProductV3,[data-edit]');
      if (edit) {
        e.preventDefault();
        e.stopImmediatePropagation();
        productUploadForm(edit.id === 'addProductV3' ? null : edit.dataset.edit);
      }
    },
    true,
  );
  function startFortuInteractions() {
    /* Demo 20: Fortu ahora se anima por poses reales desde js/v20.js. */
  }

  function initV7() {
    const title = document.getElementById('pageTitle');
    if (title) title.innerHTML = greeting() + ' <span>☀</span>';
    // Captura la sección real que abrió cualquier modal (incluidos formularios de producto/cliente).
    const originalOpenForm = window.openForm;
    if (originalOpenForm && !window.__vivaOpenFormWrapped) {
      window.openForm = function (...args) {
        const active = document.querySelector('.view.active');
        if (active) window.__vivaReturnView = active.id;
        const result = originalOpenForm.apply(this, args);
        document.querySelector('.modal')?.classList.remove('wide-modal');
        return result;
      };
      window.__vivaOpenFormWrapped = true;
    }
    migrateRewardPrizeToMenu();
    migrateRewardClaimHistoryV16();
    startFortuInteractions();
    // Elimina los listeners heredados del filtro antiguo (v4) y usa un filtro único para todas las tarjetas.
    const dashApplyOld = $('#dashApply'),
      dashTodayOld = $('#dashToday');
    if (dashApplyOld) {
      const b = dashApplyOld.cloneNode(true);
      dashApplyOld.replaceWith(b);
      b.onclick = () => {
        const from = $('#dashFrom').value,
          to = $('#dashTo').value;
        if (!from || !to) return notify('Selecciona las fechas Desde y Hasta.');
        if (from > to) return notify('La fecha Desde no puede ser posterior a Hasta.');
        renderDashboardV7(from, to);
      };
    }
    if (dashTodayOld) {
      const b = dashTodayOld.cloneNode(true);
      dashTodayOld.replaceWith(b);
      b.onclick = () => {
        const d = today();
        $('#dashFrom').value = d;
        $('#dashTo').value = d;
        renderDashboardV7(d, d);
      };
    }
    const dashFrom = $('#dashFrom'),
      dashTo = $('#dashTo'),
      initialDay = today();
    if (dashFrom && !dashFrom.value) dashFrom.value = initialDay;
    if (dashTo && !dashTo.value) dashTo.value = initialDay;
    const newOrderButton = $('#newOrderBtn');
    if (newOrderButton && !newOrderButton.dataset.v17Bound) {
      const b = newOrderButton.cloneNode(true);
      newOrderButton.replaceWith(b);
      b.dataset.v17Bound = '1';
      b.onclick = () => newOrderWide();
    }
    window.addEventListener('storage', e => {
      if (e.key === 'viva_orders') {
        refreshOrders();
        renderDashboardV7();
        renderOrderNavBadge();
        customerActions();
        renderRewardsStats();
        renderRulesV13();
        renderAlerts();
      }
    });
    const ruleBtn = $('#rewardRules');
    if (ruleBtn && !ruleBtn.dataset.v13Bound) {
      ruleBtn.dataset.v13Bound = '1';
      ruleBtn.onclick = e => {
        e.preventDefault();
        openRewardRuleFormV13();
      };
    }
    renderDashboardV7();
    refreshOrders();
    customerActions();
    renderRewardsStats();
    renderRulesV13();
    renderOrderNavBadge();
    renderAlerts();
    const customerRows = $('#customerRows');
    if (customerRows && !customerRows.dataset.rewardObserver) {
      customerRows.dataset.rewardObserver = '1';
      new MutationObserver(() => customerActions()).observe(customerRows, { childList: true });
    }
    document
      .querySelectorAll('.nav-item[data-view="customers"]')
      .forEach(b => b.addEventListener('click', () => setTimeout(customerActions, 0)));
    document.querySelectorAll('.view').forEach(v =>
      v.addEventListener('click', () => {
        if (v.id === 'dashboard') renderDashboardV7();
        if (v.id === 'orders') refreshOrders();
      }),
    );
    window.addEventListener('viva-update', () => {
      renderDashboardV7();
      refreshOrders();
      renderOrderNavBadge();
    });
  }
  const v7style = document.createElement('style');
  v7style.textContent = `
.recommendation-manager{display:grid;gap:10px}.recommendation-manager h4{margin:14px 0 4px}.recommendation-manager label{display:grid;gap:5px}.recommendation-manager select,.recommendation-manager input,.recommendation-manager textarea{padding:10px 12px;border:1px solid #dfd2c3;border-radius:9px;background:#fffdf9;color:#604832;font:inherit;outline:none}.recommendation-manager select:focus,.recommendation-manager input:focus,.recommendation-manager textarea:focus{border-color:#a9855a;box-shadow:0 0 0 3px #a9855a20}.rec-product-suggestions{display:grid;gap:5px;max-height:180px;overflow:auto}.rec-product-suggestions:empty{display:none}.rec-days{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;border:1px solid #e5dacf;border-radius:9px;padding:12px}.rec-days label{display:flex;align-items:center;gap:6px}.customer-create-suggestion{background:#f7f0e7;border-color:#cbb69c}.recommendation-row{display:grid;gap:5px;padding:10px;border-bottom:1px solid #eee6dc}.recommendation-row small{color:#8d7b69}.recommendation-actions{display:flex;gap:16px;flex-wrap:wrap;margin-top:10px}.customer-suggestions{position:relative;display:grid;gap:4px;max-height:180px;overflow:auto;z-index:3}.customer-suggestion{display:flex;justify-content:space-between;gap:10px;padding:8px 10px;border:1px solid #e9dfd3;border-radius:7px;background:#fffdf9;color:#665342;text-align:left;font:inherit;cursor:pointer}.customer-suggestion small,.customer-suggest-hint{color:#9b8a79;font-size:11px;padding:6px}.v7-history-tools{display:flex;align-items:end;gap:12px;flex-wrap:wrap;margin-bottom:16px}.v7-history-tools label{display:grid;gap:5px;font-size:11px;color:#8d7b69}.v7-history-tools input{padding:10px;border:1px solid #e5dacf;border-radius:8px;background:#fffdf9}.v7-history-tools strong{margin-left:auto;font-size:12px;color:#806b55}.v7-table-wrap{overflow:auto;max-height:60vh}.v7-history-table{width:100%;border-collapse:collapse;min-width:950px}.v7-history-table th,.v7-history-table td{padding:11px 9px;border-bottom:1px solid #eee6dc;text-align:left;font-size:11px;vertical-align:top}.v7-history-table th{color:#887663;background:#f8f3ed;position:sticky;top:0}.v7-compact-ticket{display:flex;gap:10px;align-items:center;padding:12px 10px;font-size:12px;background:#fffdf9;border:1px solid #e9dfd3;border-radius:10px;box-shadow:0 1px 3px #6b4d3210;margin:7px 8px;color:#665342}.v7-compact-ticket span{font-weight:600}.v7-archive{margin:4px 8px 8px}.v7-reward-alert{font:inherit;border-radius:7px;padding:7px 10px;cursor:pointer;animation:v7pulse 1.3s infinite;border:1px solid #b58b55!important;color:#6e4a28!important}@keyframes v7pulse{0%,100%{box-shadow:0 0 0 0 #c8a87855;background:#f5eadb}50%{box-shadow:0 0 0 5px #c8a87822;background:#ead5b8}}.v7-progress{height:9px;background:#eee5da;border-radius:9px;overflow:hidden}.v7-progress span{display:block;height:100%;background:#a9855a;border-radius:9px}.v7-image-preview{margin:10px 0;min-height:60px;color:#9a8877;font-size:12px}.v7-image-preview img{max-width:160px;max-height:120px;object-fit:contain;border-radius:8px}.v5-kanban{grid-template-columns:repeat(5,minmax(190px,1fr))}@media(max-width:1100px){.v5-kanban{grid-template-columns:repeat(5,240px)}}`;
  document.head.append(v7style);

  const v13RewardStyle = document.createElement('style');
  v13RewardStyle.textContent = `
.v13-rule-form{display:grid;gap:12px}.v13-rule-form label{display:grid;gap:6px}
.v13-rule-form input,.v13-rule-form select{padding:10px 12px;border:1px solid #e4d8ca;border-radius:8px;background:#fffdf9;color:#604832}
.v13-reward-product-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;max-height:260px;overflow:auto;padding:3px}
.v13-reward-product{display:flex;align-items:center;gap:8px;text-align:left;border:1px solid #e8ded3;border-radius:9px;background:#fffdf9;padding:8px;cursor:pointer;color:#604832;min-width:0}
.v13-reward-product img{width:44px;height:44px;object-fit:cover;border-radius:7px;background:#f2eade}
.v13-reward-product span{min-width:0}.v13-reward-product b,.v13-reward-product small{display:block}.v13-reward-product b{font-size:11px}.v13-reward-product small{font-size:10px;color:#9a8877;margin-top:3px}
.v13-reward-product.selected{border-color:#ab8b65;background:#f7efe5;box-shadow:0 0 0 2px #ab8b6520}
.rule-item{align-items:center}.rule-item>div:first-child{min-width:0}.rule-item .qualified-names{display:block;margin-top:5px;color:#887665;font-size:10px}
.alert-card.reward{border-left:4px solid #b99b73;background:#fffaf3}.alert-card.reward .alert-type{color:#99754c}
@media(max-width:700px){.v13-reward-product-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;
  document.head.append(v13RewardStyle);

  setTimeout(initV7, 150);
})();
