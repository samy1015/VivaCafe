(() => {
  const $ = s => document.querySelector(s),
    read = (k, d = []) => {
      try {
        return JSON.parse(localStorage.getItem('viva_' + k)) ?? d;
      } catch {
        return d;
      }
    },
    write = (k, v) => localStorage.setItem('viva_' + k, JSON.stringify(v));
  const money = n => 'S/ ' + Number(n || 0).toFixed(2),
    esc = s =>
      String(s ?? '').replace(
        /[&<>"']/g,
        c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
      );
  let products = read('productsV3', [
    {
      id: 1,
      name: 'Capuccino',
      category: 'Cafés',
      price: 9.5,
      desc: 'Espresso con espuma cremosa de leche.',
      image: 'https://images.unsplash.com/photo-1509042239860-f550ce710b93?w=600&q=85',
      active: true,
    },
    {
      id: 2,
      name: 'Waffles',
      category: 'Waffles & crepes',
      price: 20,
      desc: 'Recién horneados con fruta y topping.',
      image: 'https://images.unsplash.com/photo-1562376552-0d160a2f238d?w=600&q=85',
      active: true,
    },
    {
      id: 3,
      name: 'Frappé de moka',
      category: 'Frappés',
      price: 16,
      desc: 'Bebida helada y cremosa.',
      image: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=600&q=85',
      active: true,
    },
    {
      id: 4,
      name: 'Torta de chocolate',
      category: 'Postres',
      price: 11,
      desc: 'Torta de chocolate con fudge.',
      image: 'https://images.unsplash.com/photo-1578985545062-69928b1d9587?w=600&q=85',
      active: true,
    },
  ]);
  if (!localStorage.getItem('viva_productsV3')) write('productsV3', products);
  // La foto original de Waffles ya no existe en Unsplash: reemplazarla en los datos guardados.
  if (products.some(p => String(p.image || '').includes('photo-1568051243858-533a6078096e'))) {
    products = products.map(p =>
      String(p.image || '').includes('photo-1568051243858-533a6078096e') ? { ...p, image: 'https://images.unsplash.com/photo-1562376552-0d160a2f238d?w=600&q=85' } : p,
    );
    write('productsV3', products);
  }
  let categories = read('categoriesV3', ['Cafés', 'Waffles & crepes', 'Frappés', 'Sándwiches', 'Postres']);
  if (!localStorage.getItem('viva_categoriesV3')) write('categoriesV3', categories);
  let rules = read('rules', []),
    activeCat = 'Todos';
  function modal(title, html, save) {
    openForm(title, html, 'Guardar', box => save(box));
  }
  function renderMenu() {
    products = read('productsV3', products);
    categories = read('categoriesV3', categories);
    const chips = $('#categoryChips'),
      grid = $('#productGrid');
    if (!chips || !grid) return;
    chips.innerHTML = ['Todos', ...categories]
      .map(
        c =>
          `<button class="chip ${activeCat === c ? 'selected' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`,
      )
      .join('');
    chips.querySelectorAll('button').forEach(
      b =>
        (b.onclick = () => {
          activeCat = b.dataset.cat;
          renderMenu();
        }),
    );
    const q = ($('#menuSearch')?.value || '').toLowerCase();
    const list = products.filter(
      p =>
        p.active !== false &&
        (activeCat === 'Todos' || p.category === activeCat) &&
        `${p.name} ${p.category} ${p.desc}`.toLowerCase().includes(q),
    );
    grid.innerHTML =
      list
        .map(
          p =>
            `<article class="product-card"><img src="${esc(p.image || 'https://images.unsplash.com/photo-1509042239860-f550ce710b93?w=600&q=80')}" alt="${esc(p.name)}" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'product-img-missing',textContent:this.alt}))"><div><small>${esc(p.category)}</small><h4>${esc(p.name)}</h4><p>${esc(p.desc || '')}</p><b>${money(p.price)}</b><div class="product-actions"><button class="small-btn" data-edit="${p.id}">Editar</button><button class="small-btn danger" data-del="${p.id}">Eliminar</button></div></div></article>`,
        )
        .join('') || '<p class="demo-note">No hay productos que coincidan con la búsqueda.</p>';
    grid
      .querySelectorAll('[data-edit]')
      .forEach(b => (b.onclick = () => productForm(Number(b.dataset.edit))));
    grid.querySelectorAll('[data-del]').forEach(
      b =>
        (b.onclick = () => {
          if (confirm('¿Eliminar este producto de la carta?')) {
            products = products.filter(p => p.id !== Number(b.dataset.del));
            write('productsV3', products);
            renderMenu();
          }
        }),
    );
  }
  window.renderMenu = renderMenu;
  function productForm(id) {
    const p = products.find(x => x.id === id) || {};
    modal(
      id ? 'Editar producto' : 'Nuevo producto',
      `<label>Nombre<input id="pName" value="${esc(p.name || '')}"></label><label>Categoría<select id="pCat">${categories.map(c => `<option ${p.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label><label>Precio (S/)<input id="pPrice" type="number" step="0.01" min="0" value="${p.price ?? ''}"></label><label>Descripción<textarea id="pDesc">${esc(p.desc || '')}</textarea></label><label>URL de imagen referencial<input id="pImage" value="${esc(p.image || '')}" placeholder="https://..."></label>`,
      b => {
        let name = b.querySelector('#pName').value.trim(),
          price = Number(b.querySelector('#pPrice').value);
        if (!name || price <= 0) {
          notify('Completa nombre y precio válido.');
          return;
        }
        let obj = {
          id: id || Date.now(),
          name,
          category: b.querySelector('#pCat').value,
          price,
          desc: b.querySelector('#pDesc').value.trim(),
          image: b.querySelector('#pImage').value.trim(),
          active: true,
        };
        products = id ? products.map(x => (x.id === id ? obj : x)) : [...products, obj];
        write('productsV3', products);
        closeModal();
        renderMenu();
        notify('Carta actualizada.');
      },
    );
  }
  $('#menuSearch')?.addEventListener('input', renderMenu);
  $('#addProductV3')?.addEventListener('click', () => productForm());
  $('#addCategoryV3')?.addEventListener('click', () =>
    modal(
      'Nueva categoría',
      '<label>Nombre de categoría<input id="catName" placeholder="Ej. Bebidas frías"></label>',
      b => {
        let n = b.querySelector('#catName').value.trim();
        if (!n) return notify('Escribe un nombre.');
        if (!categories.includes(n)) categories.push(n);
        write('categoriesV3', categories);
        closeModal();
        renderMenu();
        notify('Categoría agregada.');
      },
    ),
  );
  // New order: visual catalog/search/cart + quick customer creation
  const oldBtn = $('#newOrderBtn');
  if (oldBtn) {
    const fresh = oldBtn.cloneNode(true);
    oldBtn.replaceWith(fresh);
    fresh.addEventListener('click', newOrder);
  }
  function newOrder() {
    let cart = [];
    customers = read('customers', []);
    products = read('productsV3', products);
    const customerOpts = customers
      .map(c => `<option value="${c.id}">${esc(c.name)} · ${esc(c.phone || '')}</option>`)
      .join('');
    modal(
      'Nuevo pedido · VIVA CAFÉ',
      `<div class="order-form-grid"><div><label>Buscar en la carta<input id="qProduct" placeholder="Escribe el nombre del producto…"></label><div id="orderProductList" class="order-product-list"></div></div><div><label>Cliente<input id="orderCustomerSearch" type="text" placeholder="Buscar cliente por nombre…" autocomplete="off"><div id="orderCustomerSuggest" class="customer-suggestions"></div><select id="orderCustomer" class="hidden-fields"><option value="">Cliente ocasional</option>${customerOpts}</select></label><label class="check-label"><input type="checkbox" id="quickCustomer"> Registrar cliente nuevo</label><div id="quickFields" class="hidden-fields"><label>Nombre<input id="qcName"></label><label>Teléfono<input id="qcPhone"></label><label>Correo<input id="qcEmail" type="email"></label><label class="check-label"><input id="qcConsent" type="checkbox"> Acepta promociones</label></div><label>Modalidad<select id="orderMode"><option>En local</option><option>Recojo</option><option>Delivery</option></select></label><label id="deliveryField" class="hidden-fields">Costo de delivery (S/)<input id="deliveryFee" type="number" min="0" step="0.5" value="0"></label><div class="cart-box"><b>Detalle del pedido</b><div id="cartRows">Aún no agregas productos.</div><div class="cart-total" id="cartTotal">Productos: S/ 0.00</div></div><label>Estado inicial<select id="orderState"><option value="received">Recibido</option><option value="preparing">En preparación</option></select></label></div></div>`,
      b => {
        if (!cart.length) return notify('Agrega al menos un producto.');
        let cid = Number(b.querySelector('#orderCustomer').value) || null,
          cname = 'Cliente ocasional';
        if (b.querySelector('#quickCustomer').checked) {
          let name = b.querySelector('#qcName').value.trim();
          if (!name) return notify('Ingresa el nombre del cliente.');
          let c = {
            id: Date.now(),
            name,
            phone: b.querySelector('#qcPhone').value.trim(),
            email: b.querySelector('#qcEmail').value.trim(),
            consent: b.querySelector('#qcConsent').checked,
            created: new Date().toLocaleDateString('en-CA'),
          };
          customers = read('customers', []);
          customers.push(c);
          write('customers', customers);
          cid = c.id;
          cname = name;
        } else if (cid) cname = customers.find(c => c.id === cid)?.name || cname;
        let productTotal = cart.reduce((a, x) => a + x.price * x.qty, 0),
          deliveryFee =
            b.querySelector('#orderMode').value === 'Delivery'
              ? Number(b.querySelector('#deliveryFee').value || 0)
              : 0;
        let arr = read('orders', []);
        let id = arr.reduce((m, o) => Math.max(m, Number(o.id) || 0), 28) + 1;
        arr.push({
          id,
          customerId: cid,
          customerName: cname,
          items: cart.map(x => ({ name: x.name, qty: x.qty, price: x.price })),
          productTotal,
          total: productTotal + deliveryFee,
          deliveryFee,
          mode: b.querySelector('#orderMode').value,
          state: b.querySelector('#orderState').value,
          date: new Date().toLocaleDateString('en-CA'),
          time: new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }),
        });
        write('orders', arr);
        localStorage.setItem(
          'viva_display_orders',
          JSON.stringify(arr.filter(o => ['received', 'preparing', 'ready'].includes(o.state))),
        );
        closeModal();
        renderOrders();
        renderCustomers();
        renderReports();
        notify('Pedido registrado y enviado a pantalla de clientes.');
      },
    );
    const box = $('.modal');
    setTimeout(() => {
      const csearch = box.querySelector('#orderCustomerSearch'),
        csuggest = box.querySelector('#orderCustomerSuggest'),
        cselect = box.querySelector('#orderCustomer');
      function drawCustomers() {
        const q = csearch.value.trim().toLowerCase();
        const found = customers.filter(c => !q || c.name.toLowerCase().includes(q)).slice(0, 7);
        csuggest.innerHTML =
          (q
            ? found
                .map(
                  c =>
                    `<button type="button" class="customer-suggestion" data-customer="${c.id}"><b>${esc(c.name)}</b><small>${esc(c.phone || '')}</small></button>`,
                )
                .join('')
            : '<small class="customer-suggest-hint">Escribe para buscar un cliente</small>') ||
          '<small class="customer-suggest-hint">No se encontraron clientes</small>';
        csuggest.querySelectorAll('[data-customer]').forEach(
          btn =>
            (btn.onclick = () => {
              cselect.value = btn.dataset.customer;
              csearch.value = customers.find(c => String(c.id) === btn.dataset.customer)?.name || '';
              csuggest.innerHTML = '';
            }),
        );
      }
      csearch.oninput = () => {
        cselect.value = '';
        drawCustomers();
      };
      csearch.onfocus = drawCustomers;
      const list = box.querySelector('#orderProductList'),
        q = box.querySelector('#qProduct');
      function drawProducts() {
        let query = q.value.toLowerCase();
        list.innerHTML =
          products
            .filter(p => p.active !== false && p.name.toLowerCase().includes(query))
            .map(
              p =>
                `<button type="button" class="order-product" data-add="${p.id}"><img src="${esc(p.image)}"><span><b>${esc(p.name)}</b><small>${esc(p.category)}</small></span><strong>${money(p.price)}</strong><i>＋</i></button>`,
            )
            .join('') || '<small>Sin coincidencias.</small>';
        list.querySelectorAll('[data-add]').forEach(
          btn =>
            (btn.onclick = () => {
              let p = products.find(x => x.id === Number(btn.dataset.add)),
                found = cart.find(x => x.id === p.id);
              if (found) found.qty++;
              else cart.push({ ...p, qty: 1 });
              drawCart();
            }),
        );
      }
      function drawCart() {
        box.querySelector('#cartRows').innerHTML =
          cart
            .map(
              (x, i) =>
                `<div class="cart-row"><span>${x.qty} × ${esc(x.name)}</span><b>${money(x.qty * x.price)}</b><button type="button" data-remove="${i}">×</button></div>`,
            )
            .join('') || 'Aún no agregas productos.';
        box.querySelectorAll('[data-remove]').forEach(
          btn =>
            (btn.onclick = () => {
              cart.splice(Number(btn.dataset.remove), 1);
              drawCart();
            }),
        );
        box.querySelector('#cartTotal').textContent =
          'Productos: ' + money(cart.reduce((a, x) => a + x.qty * x.price, 0));
      }
      q.oninput = drawProducts;
      drawProducts();
      box.querySelector('#quickCustomer').onchange = e =>
        box.querySelector('#quickFields').classList.toggle('visible', e.target.checked);
      box.querySelector('#orderMode').onchange = e =>
        box.querySelector('#deliveryField').classList.toggle('visible', e.target.value === 'Delivery');
    }, 30);
  }
  // customer monthly totals exclude delivery fee
  window.renderCustomers = function () {
    let cs = read('customers', []),
      os = read('orders', []),
      tb = $('#customerRows');
    if (!tb) return;
    const month = new Date().toLocaleDateString('en-CA').slice(0, 7);
    tb.innerHTML =
      cs
        .map(c => {
          let co = os.filter(o => o.customerId === c.id && String(o.date || '').startsWith(month)),
            sum = co.reduce(
              (a, o) => a + Number(o.productTotal ?? o.total ?? 0) - Number(o.deliveryFee || 0),
              0,
            );
          return `<tr><td><b>${esc(c.name)}</b><small>${esc(c.phone || c.email || 'Sin contacto')}</small></td><td>${co.length}</td><td><b>${money(sum)}</b></td><td>${co.length ? co.sort((a, b) => b.date.localeCompare(a.date))[0].date : 'Sin compras'}</td><td><span class="pill ${sum >= 250 ? 'ready' : 'neutral-pill'}">${sum >= 250 ? 'Recompensa posible' : 'En progreso'}</span></td></tr>`;
        })
        .join('') || '<tr><td colspan="5">Aún no hay clientes registrados.</td></tr>';
  };
  // rewards management list and CRUD
  function qualifying(r) {
    let cs = read('customers', []),
      os = read('orders', []),
      month = new Date().toLocaleDateString('en-CA').slice(0, 7),
      claims = read('claimedRewards', []),
      rules = read('rules', []),
      idx = rules.indexOf(r);
    return cs
      .filter(c => {
        let co = os.filter(
            o => o.customerId === c.id && o.state === 'delivered' && String(o.date || '').startsWith(month),
          ),
          spend = co.reduce(
            (a, o) => a + Number(o.productTotal ?? o.total ?? 0) - Number(o.deliveryFee || 0),
            0,
          ),
          earned =
            r.type === 'Consumo mensual'
              ? Math.floor(spend / Number(r.target))
              : Math.floor(co.length / Number(r.target)),
          used = claims.filter(
            x =>
              x.customerId === c.id &&
              (x.month || String(x.date || '').slice(0, 7)) === month &&
              (x.ruleId === r.id || (!x.ruleId && Number(x.ruleIndex) === idx)),
          ).length;
        return earned > used;
      })
      .map(c => c.name);
  }
  function renderRules() {
    let panel = $('#loyalty .rule-panel');
    if (!panel) return;
    let list = read('rules', []);
    panel.innerHTML =
      `<div class="panel-head"><div><span class="kicker">REGLAS Y PROMOCIONES</span><h3>Promociones configuradas</h3></div><button class="small-btn" id="addRuleV3">＋ Nueva regla</button></div>` +
      (list.length
        ? list
            .map(
              (r, i) =>
                `<div class="rule-item"><div><b>${esc(r.type)}</b><small>Objetivo: ${esc(r.target)} · Premio: ${esc(r.prize || 'Por definir')} · ${qualifying(r).length} cliente(s) cumplen</small></div><div><button class="small-btn" data-rule-edit="${i}">Editar</button> <button class="small-btn danger" data-rule-del="${i}">Eliminar</button></div></div>`,
            )
            .join('')
        : '<p class="demo-note">Aún no hay reglas guardadas. Crea una promoción para empezar a medir quiénes califican.</p>');
    $('#addRuleV3').onclick = () => ruleForm();
    panel
      .querySelectorAll('[data-rule-edit]')
      .forEach(b => (b.onclick = () => ruleForm(Number(b.dataset.ruleEdit))));
    panel.querySelectorAll('[data-rule-del]').forEach(
      b =>
        (b.onclick = () => {
          let a = read('rules', []);
          a.splice(Number(b.dataset.ruleDel), 1);
          write('rules', a);
          renderRules();
        }),
    );
  }
  function ruleForm(idx) {
    let arr = read('rules', []),
      r = idx !== undefined ? arr[idx] : {};
    modal(
      r ? 'Editar regla' : 'Nueva regla',
      `<label>Tipo de meta<select id="rrType"><option ${r.type === 'Consumo mensual' ? 'selected' : ''}>Consumo mensual</option><option ${r.type === 'Número de visitas' ? 'selected' : ''}>Número de visitas</option></select></label><label>Objetivo (S/ o visitas)<input id="rrTarget" type="number" min="1" value="${r.target || ''}"></label><label>Recompensa<input id="rrPrize" value="${esc(r.prize || '')}" placeholder="Ej. Bebida de cortesía"></label>`,
      b => {
        let obj = {
          type: b.querySelector('#rrType').value,
          target: Number(b.querySelector('#rrTarget').value),
          prize: b.querySelector('#rrPrize').value.trim(),
        };
        if (!obj.target) return notify('Ingresa un objetivo.');
        if (idx === undefined) arr.push(obj);
        else arr[idx] = obj;
        write('rules', arr);
        closeModal();
        renderRules();
        notify('Promoción guardada.');
      },
    );
  }
  const oldReward = $('#rewardRules');
  if (oldReward) {
    const clone = oldReward.cloneNode(true);
    oldReward.replaceWith(clone);
    clone.onclick = () => ruleForm();
  }
  // inventory catalog + movements, stock-on-hand
  function inventoryForm() {
    let ins = read('ingredients', []);
    modal(
      'Registrar compra de insumo',
      `<label>Insumo<select id="iSelect"><option value="">Selecciona un insumo</option>${ins.map(i => `<option>${esc(i.name)}</option>`).join('')}</select></label><label>O registrar nuevo insumo<input id="iNew" placeholder="Ej. Café en grano"></label><label>Cantidad comprada<input id="iQty" type="number" min="0.01" step="0.01"></label><label>Unidad<input id="iUnit" placeholder="kg, g, litros, unidades"></label><label>Costo total (S/)<input id="iCost" type="number" min="0" step="0.01"></label><label>Fecha<input id="iDate" type="date" value="${new Date().toLocaleDateString('en-CA')}"></label>`,
      b => {
        let name = b.querySelector('#iNew').value.trim() || b.querySelector('#iSelect').value,
          qty = Number(b.querySelector('#iQty').value);
        if (!name || qty <= 0) return notify('Completa insumo y cantidad.');
        ins = read('ingredients', []);
        if (!ins.some(i => i.name.toLowerCase() === name.toLowerCase()))
          ins.push({ name, unit: b.querySelector('#iUnit').value });
        write('ingredients', ins);
        let mv = read('stock', []);
        mv.push({
          name,
          type: 'Compra / ingreso',
          qty,
          unit: b.querySelector('#iUnit').value || ins.find(i => i.name === name)?.unit,
          cost: Number(b.querySelector('#iCost').value) || 0,
          date: b.querySelector('#iDate').value,
        });
        write('stock', mv);
        closeModal();
        renderStock();
        notify('Compra de insumo registrada.');
      },
    );
  }
  const oldStock = $('#addStockBtn');
  if (oldStock) {
    const c = oldStock.cloneNode(true);
    oldStock.replaceWith(c);
    c.onclick = inventoryForm;
  }
  // recurring expense reminders
  const addExpense = $('#addExpenseBtn');
  if (addExpense) {
    const c = addExpense.cloneNode(true);
    addExpense.replaceWith(c);
    c.onclick = () =>
      modal(
        'Registrar gasto / recordatorio',
        `<label>Concepto<input id="exName" placeholder="Ej. Alquiler"></label><label>Categoría<select id="exCat"><option>Alquiler</option><option>Servicios</option><option>Insumos</option><option>Planilla / personal</option><option>Otros</option></select></label><label>Importe (S/)<input id="exAmount" type="number" min="0.01" step="0.01"></label><label>Frecuencia<select id="exFreq"><option>Único</option><option>Mensual</option><option>Quincenal</option><option>Semanal</option></select></label><label>Día de pago (1-31)<input id="exDay" type="number" min="1" max="31" placeholder="20"></label>`,
        b => {
          let name = b.querySelector('#exName').value.trim(),
            amount = Number(b.querySelector('#exAmount').value);
          if (!name || amount <= 0) return notify('Completa concepto e importe.');
          let a = read('expenses', []);
          a.push({
            name,
            category: b.querySelector('#exCat').value,
            amount,
            frequency: b.querySelector('#exFreq').value,
            day: Number(b.querySelector('#exDay').value) || null,
            date: new Date().toLocaleDateString('en-CA'),
          });
          write('expenses', a);
          closeModal();
          renderExpenses();
          notify('Gasto y recordatorio registrados.');
        },
      );
  }
  function applyPeriod(prefix) {
    let from = $('#' + prefix + 'From')?.value,
      to = $('#' + prefix + 'To')?.value;
    if (!from && !to) return notify('Selecciona al menos una fecha.');
    let a = read('orders', []).filter(o => (!from || o.date >= from) && (!to || o.date <= to));
    let income = a.reduce((s, o) => s + Number(o.productTotal ?? o.total ?? 0), 0);
    if (prefix === 'dash') {
      $('#dashboardPeriodTitle').textContent = `Resumen: ${from || 'inicio'} al ${to || 'hoy'}`;
      let stats = $$('#dashboard .stat-card strong');
      if (stats[0]) stats[0].textContent = money(income);
      if (stats[1]) stats[1].textContent = a.length;
      let counts = {};
      a.forEach(o =>
        (o.items || []).forEach(i => (counts[i.name] = (counts[i.name] || 0) + Number(i.qty || 1))),
      );
      let fav = Object.entries(counts)
        .sort((x, y) => y[1] - x[1])
        .slice(0, 3);
      $('#dashboard .popular-panel').innerHTML =
        '<div class="panel-head"><div><span class="kicker">LO MÁS PEDIDO</span><h3>Favoritos del periodo</h3></div></div>' +
        (fav
          .map(
            ([n, c]) =>
              `<div class="popular-item"><div><b>${esc(n)}</b><small>${c} unidades</small></div></div>`,
          )
          .join('') || '<p class="demo-note">Sin ventas en este periodo.</p>');
      $('#dashboard .orders-panel .order-list').innerHTML =
        a
          .slice(-5)
          .reverse()
          .map(
            o =>
              `<div class="order-row"><div class="order-number">#${o.id}</div><div class="order-info"><b>${esc(o.customerName)}</b><small>${o.items.length} productos · ${esc(o.date)}</small></div><div class="order-total">${money(o.total)}</div><span class="pill ${o.state === 'ready' ? 'ready' : 'preparing'}">${o.state}</span></div>`,
          )
          .join('') || '<p class="demo-note">No hay pedidos en este periodo.</p>';
    } else {
      let ex = read('expenses', [])
          .filter(e => !e.date || (e.date >= from && e.date <= to))
          .reduce((s, e) => s + Number(e.amount || 0), 0),
        inv = read('stock', [])
          .filter(x => !x.date || (x.date >= from && x.date <= to))
          .reduce((s, x) => s + Number(x.cost || 0), 0);
      $('#reportIncome').textContent = money(income);
      $('#reportIncome2').textContent = money(income);
      $('#reportCosts').textContent = money(ex + inv);
      $('#reportNet').textContent = money(income - ex - inv);
      $('#reportNet2').textContent = money(income - ex - inv);
      $('#reportOrders').textContent = a.length;
      $('#reportTicket').textContent = money(a.length ? income / a.length : 0);
      $('#reportPeriodLabel')?.remove();
      let l = document.createElement('p');
      l.id = 'reportPeriodLabel';
      l.className = 'demo-note';
      l.textContent = `Periodo consultado: ${from || 'inicio'} a ${to || 'hoy'}`;
      $('#reports .section-heading').after(l);
    }
  }
  function $$(s) {
    return [...document.querySelectorAll(s)];
  }
  $('#dashApply')?.addEventListener('click', () => applyPeriod('dash'));
  $('#reportApply')?.addEventListener('click', () => applyPeriod('report'));
  $('#dashToday')?.addEventListener('click', () => {
    let d = new Date().toLocaleDateString('en-CA');
    $('#dashFrom').value = d;
    $('#dashTo').value = d;
    applyPeriod('dash');
  });
  $('#reportToday')?.addEventListener('click', () => {
    let d = new Date().toLocaleDateString('en-CA');
    $('#reportFrom').value = d;
    $('#reportTo').value = d;
    applyPeriod('report');
  });
  // date period on goals
  $('#goalPeriod')?.addEventListener('change', () => {
    let p = $('#goalPeriod').value;
    $('#goals .goal-panel .muted').textContent = 'Periodo: ' + p;
  });
  // display mirror refresh for same-browser tabs
  window.addEventListener('storage', () => {
    localStorage.setItem(
      'viva_display_orders',
      JSON.stringify(read('orders', []).filter(o => ['received', 'preparing', 'ready'].includes(o.state))),
    );
  });
  renderMenu();
  renderRules();
  window.renderCustomers?.();
  let today = new Date().toLocaleDateString('en-CA');
  if ($('#dashFrom')) {
    $('#dashFrom').value = today;
    $('#dashTo').value = today;
    applyPeriod('dash');
  }
  if ($('#reportFrom')) {
    $('#reportFrom').value = today;
    $('#reportTo').value = today;
    applyPeriod('report');
  }
})();
