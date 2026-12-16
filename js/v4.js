(() => {
  'use strict';
  const $ = s => document.querySelector(s),
    $$ = s => [...document.querySelectorAll(s)];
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
  const money = n => 'S/ ' + Number(n || 0).toFixed(2),
    esc = s =>
      String(s ?? '').replace(
        /[&<>"']/g,
        c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
      );
  const today = () => new Date().toLocaleDateString('en-CA');
  const notify = m => (window.notify ? window.notify(m) : alert(m));
  const modal = (t, h, fn) => window.openForm(t, h, 'Guardar cambios', fn);
  const close = () => window.closeModal?.();
  const setDefaults = () => {
    if (!localStorage.getItem('viva_productsV3')) write('productsV3', []);
    [
      'categoriesV3',
      'customers',
      'orders',
      'rules',
      'ingredients',
      'stock',
      'expenses',
      'workers',
      'goals',
    ].forEach(k => {
      if (!localStorage.getItem('viva_' + k)) write(k, []);
    });
  };
  setDefaults();
  function period(prefix) {
    let f = $('#' + prefix + 'From')?.value || '0000-01-01',
      t = $('#' + prefix + 'To')?.value || '9999-12-31';
    return [f, t];
  }
  function ordersIn(f, t) {
    return read('orders', []).filter(o => o.state !== 'cancelled' && o.date >= f && o.date <= t);
  }
  function sales(o) {
    return Number(o.productTotal ?? Number(o.total || 0) - Number(o.deliveryFee || 0));
  }
  function updateDisplay() {
    let os = read('orders', []).filter(o => ['received', 'preparing', 'ready'].includes(o.state));
    localStorage.setItem('viva_display_orders', JSON.stringify(os));
  }
  function renderOrders() {
    const root = $('#orders');
    if (!root) return;
    let os = read('orders', [])
      .slice()
      .sort((a, b) => b.id - a.id);
    let cols = [
      ['received', 'Recibidos'],
      ['preparing', 'En preparación'],
      ['ready', 'Listos para entregar'],
      ['delivered', 'Entregados'],
    ];
    let kan = root.querySelector('.kanban');
    if (!kan) return;
    kan.innerHTML = cols
      .map(
        ([st, label]) =>
          `<div class="kanban-col"><div class="kanban-head"><span>${label}</span><b>${os.filter(o => o.state === st).length}</b></div>${
            os
              .filter(o => o.state === st)
              .map(
                o =>
                  `<article class="ticket ${st === 'ready' ? 'ready-ticket' : ''}"><small>#${o.id} · ${esc(o.date || '')}</small><h4>${esc(o.customerName || 'Cliente')}</h4>${(o.items || []).map(i => `<p>${Number(i.qty) || 1} × ${esc(i.name)}</p>`).join('')}<div class="ticket-foot"><b>${money(o.total)}</b><span>${st === 'received' ? `<button class="small-btn" data-state="${o.id}" data-next="preparing">Preparar</button>` : st === 'preparing' ? `<button class="small-btn ready-action" data-state="${o.id}" data-next="ready">Marcar listo</button>` : st === 'ready' ? `<button class="small-btn dark" data-state="${o.id}" data-next="delivered">Entregado</button>` : '<span class="pill neutral-pill">Finalizado</span>'}</span></div></article>`,
              )
              .join('') || '<p class="empty-state">Sin pedidos en esta etapa.</p>'
          }</div>`,
      )
      .join('');
    kan.querySelectorAll('[data-state]').forEach(
      b =>
        (b.onclick = () => {
          let a = read('orders', []),
            o = a.find(x => String(x.id) === b.dataset.state);
          if (o) {
            o.state = b.dataset.next;
            write('orders', a);
            updateDisplay();
            renderOrders();
            renderDash();
            notify('Estado del pedido actualizado.');
          }
        }),
    );
    updateDisplay();
  }
  function renderCustomers() {
    let cs = read('customers', []),
      os = read('orders', []),
      tb = $('#customerRows');
    if (!tb) return;
    let q = ($('#customerSearch')?.value || '').toLowerCase(),
      m = today().slice(0, 7);
    tb.innerHTML =
      cs
        .filter(c => (c.name + ' ' + (c.phone || '') + ' ' + (c.email || '')).toLowerCase().includes(q))
        .map(c => {
          let all = os.filter(o => o.customerId === c.id && o.state !== 'cancelled'),
            mo = all.filter(o => (o.date || '').startsWith(m)),
            sum = mo.reduce((s, o) => s + sales(o), 0),
            last = all.sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
          return `<tr><td><b>${esc(c.name)}</b><small>${esc(c.phone || c.email || 'Sin contacto')}</small></td><td>${mo.length}</td><td><b>${money(sum)}</b></td><td>${last?.date || 'Sin compras'}</td><td><span class="pill ${sum >= 250 ? 'ready' : 'neutral-pill'}">${sum >= 250 ? 'Meta alcanzada' : 'En progreso'}</span></td><td><button class="small-btn" data-customer-edit="${c.id}">Editar</button> <button class="small-btn danger" data-customer-del="${c.id}">Eliminar</button></td></tr>`;
        })
        .join('') || '<tr><td colspan="6">No hay clientes para mostrar.</td></tr>';
    tb.querySelectorAll('[data-customer-edit]').forEach(
      b => (b.onclick = () => customerForm(Number(b.dataset.customerEdit))),
    );
    tb.querySelectorAll('[data-customer-del]').forEach(
      b =>
        (b.onclick = () => {
          if (confirm('¿Eliminar este cliente? Sus pedidos históricos se conservarán.')) {
            write(
              'customers',
              cs.filter(c => c.id !== Number(b.dataset.customerDel)),
            );
            renderCustomers();
          }
        }),
    );
  }
  function customerForm(id) {
    let a = read('customers', []),
      c = a.find(x => x.id === id) || {};
    modal(
      id ? 'Editar cliente' : 'Registrar cliente',
      `<label>Nombre completo<input id="cName" value="${esc(c.name || '')}" required></label><label>Teléfono<input id="cPhone" value="${esc(c.phone || '')}"></label><label>Correo<input id="cEmail" type="email" value="${esc(c.email || '')}"></label><label><input id="cConsent" type="checkbox" ${c.consent ? 'checked' : ''}> Acepta recibir promociones</label>`,
      b => {
        let name = b.querySelector('#cName').value.trim();
        if (!name) return notify('Ingresa el nombre del cliente.');
        let obj = {
          ...c,
          id: id || Date.now(),
          name,
          phone: b.querySelector('#cPhone').value.trim(),
          email: b.querySelector('#cEmail').value.trim(),
          consent: b.querySelector('#cConsent').checked,
        };
        write('customers', id ? a.map(x => (x.id === id ? obj : x)) : [...a, obj]);
        close();
        renderCustomers();
        renderDash();
        notify('Cliente guardado.');
      },
    );
  }
  if ($('#addCustomerBtn')) {
    const b = $('#addCustomerBtn'),
      c = b.cloneNode(true);
    b.replaceWith(c);
    c.addEventListener('click', () => customerForm());
  }
  $('#customerSearch')?.addEventListener('input', renderCustomers);
  function renderStock() {
    let ins = read('ingredients', []),
      moves = read('stock', []),
      tb = $('#stockRows');
    if (!tb) return;
    let totals = ins.map(i => {
      let ms = moves.filter(m => m.ingredientId === i.id || m.name === i.name),
        qty = ms.reduce((s, m) => s + (m.kind === 'Salida' ? -Number(m.qty) : Number(m.qty)), 0);
      return { ...i, qty };
    });
    tb.innerHTML =
      totals
        .map(
          i =>
            `<tr><td><b>${esc(i.name)}</b><small>${esc(i.unit || '')}</small></td><td>${i.qty.toFixed(2)} ${esc(i.unit || '')}</td><td>${money(i.cost || 0)}</td><td><span class="pill ${i.qty <= (i.min || 0) ? 'preparing' : 'ready'}">${i.qty <= (i.min || 0) ? 'Stock bajo' : 'Disponible'}</span></td><td><button class="small-btn" data-ins-edit="${i.id}">Editar</button> <button class="small-btn danger" data-ins-del="${i.id}">Eliminar</button></td></tr>`,
        )
        .join('') || '<tr><td colspan="5">Aún no hay insumos registrados.</td></tr>';
    tb.querySelectorAll('[data-ins-edit]').forEach(
      b => (b.onclick = () => ingredientForm(Number(b.dataset.insEdit))),
    );
    tb.querySelectorAll('[data-ins-del]').forEach(
      b =>
        (b.onclick = () => {
          if (confirm('¿Eliminar insumo? Se conservarán sus movimientos.')) {
            write(
              'ingredients',
              ins.filter(x => x.id !== Number(b.dataset.insDel)),
            );
            renderStock();
          }
        }),
    );
    let value = totals.reduce((s, i) => s + i.qty * Number(i.cost || 0), 0),
      low = totals.filter(i => i.qty <= (i.min || 0)).length;
    $('#stockValue').textContent = money(value);
    $('#lowStockCount').textContent = low;
    $('#stockPurchases').textContent = moves.length;
  }
  function ingredientForm(id) {
    let a = read('ingredients', []),
      i = a.find(x => x.id === id) || {};
    modal(
      id ? 'Editar insumo' : 'Nuevo insumo',
      `<label>Nombre<input id="inName" value="${esc(i.name || '')}"></label><label>Unidad (kg, g, litros, unidades)<input id="inUnit" value="${esc(i.unit || '')}"></label><label>Costo unitario aproximado (S/ por unidad)<input id="inCost" type="number" step=".01" min="0" value="${i.cost ?? ''}"></label><label>Stock mínimo para alerta<input id="inMin" type="number" step=".01" min="0" value="${i.min ?? ''}"></label><label>Imagen referencial (URL)<input id="inImage" value="${esc(i.image || '')}" placeholder="https://..."></label>`,
      b => {
        let name = b.querySelector('#inName').value.trim();
        if (!name) return notify('Ingresa el nombre del insumo.');
        let obj = {
          ...i,
          id: id || Date.now(),
          name,
          unit: b.querySelector('#inUnit').value.trim(),
          cost: Number(b.querySelector('#inCost').value) || 0,
          min: Number(b.querySelector('#inMin').value) || 0,
          image: b.querySelector('#inImage').value.trim(),
        };
        write('ingredients', id ? a.map(x => (x.id === id ? obj : x)) : [...a, obj]);
        close();
        renderStock();
        notify('Insumo guardado.');
      },
    );
  }
  function movementForm() {
    let a = read('ingredients', []);
    modal(
      'Registrar movimiento de inventario',
      `<label>Insumo<select id="mvIng"><option value="">Seleccionar</option>${a.map(i => `<option value="${i.id}">${esc(i.name)} (${esc(i.unit)})</option>`).join('')}</select></label><label>Movimiento<select id="mvKind"><option>Compra</option><option>Consumo / salida</option></select></label><label>Cantidad<input id="mvQty" type="number" step=".01" min=".01"></label><label>Costo total (S/) — para compras<input id="mvCost" type="number" step=".01" min="0" value="0"></label><label>Fecha<input id="mvDate" type="date" value="${today()}"></label><p class="demo-note">Si el insumo no existe, créalo primero desde «Agregar insumo».</p>`,
      b => {
        let i = a.find(x => x.id === Number(b.querySelector('#mvIng').value)),
          qty = Number(b.querySelector('#mvQty').value);
        if (!i || qty <= 0) return notify('Selecciona un insumo y una cantidad válida.');
        let kind = b.querySelector('#mvKind').value;
        let mv = read('stock', []);
        mv.push({
          id: Date.now(),
          ingredientId: i.id,
          name: i.name,
          kind,
          qty,
          cost: Number(b.querySelector('#mvCost').value) || 0,
          date: b.querySelector('#mvDate').value,
          unit: i.unit,
        });
        write('stock', mv);
        close();
        renderStock();
        notify('Movimiento registrado.');
      },
    );
  }
  const addStock = $('#addStockBtn');
  if (addStock) {
    let p = addStock.parentElement;
    if (p && !$('#addIngredientBtn')) {
      let x = document.createElement('button');
      x.id = 'addIngredientBtn';
      x.className = 'primary-btn';
      x.textContent = '＋ Agregar insumo';
      p.append(x);
      x.onclick = () => ingredientForm();
    }
    let c = addStock.cloneNode(true);
    addStock.replaceWith(c);
    c.textContent = '＋ Registrar movimiento';
    c.onclick = movementForm;
  }
  function renderExpenses() {
    let a = read('expenses', []),
      tb = $('#expenseRows');
    if (tb)
      tb.innerHTML =
        a
          .map(
            x =>
              `<tr><td><b>${esc(x.name)}</b><small>${esc(x.date || '')}</small></td><td>${esc(x.category || '')}</td><td>${money(x.amount)}</td><td>${esc(x.frequency || 'Único')} ${x.day ? '· día ' + x.day : ''}</td><td><button class="small-btn" data-exp-edit="${x.id}">Editar</button> <button class="small-btn danger" data-exp-del="${x.id}">Eliminar</button></td></tr>`,
          )
          .join('') || '<tr><td colspan="5">Sin gastos registrados.</td></tr>';
    tb?.querySelectorAll('[data-exp-edit]').forEach(
      b => (b.onclick = () => expenseForm(Number(b.dataset.expEdit))),
    );
    tb?.querySelectorAll('[data-exp-del]').forEach(
      b =>
        (b.onclick = () => {
          write(
            'expenses',
            a.filter(x => x.id !== Number(b.dataset.expDel)),
          );
          renderExpenses();
        }),
    );
    $('#fixedExpenseTotal').textContent = money(a.reduce((s, x) => s + Number(x.amount || 0), 0));
    let due = a.filter(
      x => x.day && Number(x.day) >= new Date().getDate() && Number(x.day) <= new Date().getDate() + 5,
    );
    let old = $('#expenseReminders');
    if (old)
      old.innerHTML =
        due
          .map(x => `<p class="reminder">⏰ ${esc(x.name)}: ${money(x.amount)} · día ${x.day}</p>`)
          .join('') || '<p class="demo-note">No hay pagos próximos configurados.</p>';
  }
  function expenseForm(id) {
    let a = read('expenses', []),
      x = a.find(y => y.id === id) || {};
    modal(
      id ? 'Editar gasto' : 'Registrar gasto y recordatorio',
      `<label>Concepto<input id="eName" value="${esc(x.name || '')}"></label><label>Categoría<select id="eCat">${['Alquiler', 'Servicios', 'Insumos', 'Planilla / personal', 'Mantenimiento', 'Otros'].map(c => `<option ${x.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label>Importe (S/)<input id="eAmount" type="number" step=".01" min=".01" value="${x.amount ?? ''}"></label><label>Frecuencia<select id="eFreq">${['Único', 'Mensual', 'Quincenal', 'Semanal'].map(c => `<option ${x.frequency === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label>Día de pago (1-31)<input id="eDay" type="number" min="1" max="31" value="${x.day || ''}"></label><label>Fecha del gasto<input id="eDate" type="date" value="${x.date || today()}"></label>`,
      b => {
        let name = b.querySelector('#eName').value.trim(),
          amount = Number(b.querySelector('#eAmount').value);
        if (!name || amount <= 0) return notify('Completa concepto e importe.');
        let obj = {
          ...x,
          id: id || Date.now(),
          name,
          category: b.querySelector('#eCat').value,
          amount,
          frequency: b.querySelector('#eFreq').value,
          day: Number(b.querySelector('#eDay').value) || null,
          date: b.querySelector('#eDate').value,
        };
        write('expenses', id ? a.map(y => (y.id === id ? obj : y)) : [...a, obj]);
        close();
        renderExpenses();
        notify('Gasto guardado.');
      },
    );
  }
  let exbtn = $('#addExpenseBtn');
  if (exbtn) {
    let c = exbtn.cloneNode(true);
    exbtn.replaceWith(c);
    c.onclick = () => expenseForm();
  }
  let fixed = $('#addFixedBtn');
  if (fixed) {
    let c = fixed.cloneNode(true);
    fixed.replaceWith(c);
    c.onclick = () => expenseForm();
  }
  function renderWorkers() {
    let a = read('workers', []),
      root = $('#workerList');
    if (!root) return;
    root.innerHTML =
      a
        .map(
          w =>
            `<div class="worker-row"><div><b>${esc(w.name)}</b><small>${esc(w.role || '')} · ${esc(w.frequency || 'Mensual')}</small></div><strong>${money(w.pay)}</strong><button class="small-btn" data-worker-edit="${w.id}">Editar</button><button class="small-btn danger" data-worker-del="${w.id}">Eliminar</button></div>`,
        )
        .join('') || '<p class="demo-note">Aún no hay trabajadores registrados.</p>';
    root
      .querySelectorAll('[data-worker-edit]')
      .forEach(b => (b.onclick = () => workerForm(Number(b.dataset.workerEdit))));
    root.querySelectorAll('[data-worker-del]').forEach(
      b =>
        (b.onclick = () => {
          write(
            'workers',
            a.filter(x => x.id !== Number(b.dataset.workerDel)),
          );
          renderWorkers();
        }),
    );
  }
  function workerForm(id) {
    let a = read('workers', []),
      w = a.find(x => x.id === id) || {};
    modal(
      id ? 'Editar trabajador' : 'Registrar trabajador',
      `<label>Nombre<input id="wName" value="${esc(w.name || '')}"></label><label>Puesto<input id="wRole" value="${esc(w.role || '')}"></label><label>Pago (S/)<input id="wPay" type="number" step=".01" min="0" value="${w.pay ?? ''}"></label><label>Frecuencia<select id="wFreq">${['Mensual', 'Quincenal', 'Semanal'].map(c => `<option ${w.frequency === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>`,
      b => {
        let name = b.querySelector('#wName').value.trim(),
          pay = Number(b.querySelector('#wPay').value);
        if (!name || pay <= 0) return notify('Completa nombre y pago.');
        let obj = {
          ...w,
          id: id || Date.now(),
          name,
          role: b.querySelector('#wRole').value,
          pay,
          frequency: b.querySelector('#wFreq').value,
        };
        write('workers', id ? a.map(x => (x.id === id ? obj : x)) : [...a, obj]);
        close();
        renderWorkers();
      },
    );
  }
  if ($('#addWorkerBtn')) {
    const b = $('#addWorkerBtn'),
      c = b.cloneNode(true);
    b.replaceWith(c);
    c.addEventListener('click', () => workerForm());
  }
  function renderGoals() {
    let a = read('goals', []),
      root = $('#goals .goal-panel') || $('#goals .panel');
    if (!root) return;
    let old = $('#goalListV4');
    if (!old) {
      old = document.createElement('div');
      old.id = 'goalListV4';
      root.append(old);
    }
    old.innerHTML =
      a
        .map(g => {
          let [f, t] = [g.from || '0000-01-01', g.to || '9999-12-31'],
            os = ordersIn(f, t),
            actual =
              g.metric === 'Ventas'
                ? os.reduce((s, o) => s + sales(o), 0)
                : g.metric === 'Pedidos'
                  ? os.length
                  : read('customers', []).filter(c => c.created >= f && c.created <= t).length,
            pct = Math.min(100, (actual / Math.max(1, g.target)) * 100);
          return `<div class="goal-row"><div><b>${esc(g.name)}</b><small>${esc(g.metric)} · ${f} al ${t} · Meta ${g.metric === 'Ventas' ? money(g.target) : g.target}</small></div><div class="goal-progress"><div><i style="width:${pct}%"></i></div><small>${g.metric === 'Ventas' ? money(actual) : actual} / ${g.target} · ${pct.toFixed(0)}%</small></div><button class="small-btn" data-goal-edit="${g.id}">Editar</button><button class="small-btn danger" data-goal-del="${g.id}">Eliminar</button></div>`;
        })
        .join('') || '<p class="demo-note">Crea una meta para medir el avance del negocio.</p>';
    old
      .querySelectorAll('[data-goal-edit]')
      .forEach(b => (b.onclick = () => goalForm(Number(b.dataset.goalEdit))));
    old.querySelectorAll('[data-goal-del]').forEach(
      b =>
        (b.onclick = () => {
          write(
            'goals',
            a.filter(x => x.id !== Number(b.dataset.goalDel)),
          );
          renderGoals();
        }),
    );
  }
  function goalForm(id) {
    let a = read('goals', []),
      g = a.find(x => x.id === id) || {};
    modal(
      id ? 'Editar meta' : 'Nueva meta',
      `<label>Nombre de la meta<input id="gName" value="${esc(g.name || '')}"></label><label>Indicador<select id="gMetric">${['Ventas', 'Pedidos', 'Clientes nuevos'].map(c => `<option ${g.metric === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label>Objetivo<input id="gTarget" type="number" min="1" step=".01" value="${g.target || ''}"></label><label>Desde<input id="gFrom" type="date" value="${g.from || today()}"></label><label>Hasta<input id="gTo" type="date" value="${g.to || today().slice(0, 7) + '-31'}"></label>`,
      b => {
        let name = b.querySelector('#gName').value.trim(),
          target = Number(b.querySelector('#gTarget').value),
          from = b.querySelector('#gFrom').value,
          to = b.querySelector('#gTo').value;
        if (!name || target <= 0 || from > to) return notify('Revisa nombre, objetivo y fechas.');
        let obj = { id: id || Date.now(), name, metric: b.querySelector('#gMetric').value, target, from, to };
        write('goals', id ? a.map(x => (x.id === id ? obj : x)) : [...a, obj]);
        close();
        renderGoals();
      },
    );
  }
  $('#addGoalBtn')?.addEventListener('click', () => goalForm());
  function renderDash() {
    let [f, t] = period('dash'),
      os = ordersIn(f, t),
      income = os.reduce((s, o) => s + sales(o), 0),
      cost =
        read('expenses', [])
          .filter(x => x.date >= f && x.date <= t)
          .reduce((s, x) => s + Number(x.amount), 0) +
        read('stock', [])
          .filter(x => x.kind === 'Compra' && x.date >= f && x.date <= t)
          .reduce((s, x) => s + Number(x.cost), 0);
    let stats = $$('#dashboard .stat-card strong');
    if (stats[0]) stats[0].textContent = money(income);
    if (stats[1]) stats[1].textContent = os.length;
    if (stats[2]) stats[2].textContent = money(os.length ? income / os.length : 0);
    if (stats[3]) stats[3].textContent = new Set(os.map(o => o.customerId).filter(Boolean)).size;
    let recent = $('#dashboard .orders-panel .order-list');
    if (recent)
      recent.innerHTML =
        os
          .slice()
          .reverse()
          .slice(0, 6)
          .map(
            o =>
              `<div class="order-row"><div class="order-number">#${o.id}</div><div class="order-info"><b>${esc(o.customerName || 'Cliente')}</b><small>${(o.items || []).length} productos · ${esc(o.date)}</small></div><div class="order-total">${money(o.total)}</div><span class="pill ${o.state === 'ready' ? 'ready' : 'preparing'}">${esc(o.state)}</span></div>`,
          )
          .join('') || '<p class="demo-note">Sin pedidos en este periodo.</p>';
    let counts = {};
    os.forEach(o =>
      (o.items || []).forEach(i => (counts[i.name] = (counts[i.name] || 0) + Number(i.qty || 1))),
    );
    let popular = $('#dashboard .popular-panel');
    if (popular)
      popular.innerHTML =
        '<div class="panel-head"><div><span class="kicker">LO MÁS PEDIDO</span><h3>Favoritos del periodo</h3></div></div>' +
          Object.entries(counts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(
              ([n, c]) =>
                `<div class="popular-item"><div><b>${esc(n)}</b><small>${c} unidades</small></div></div>`,
            )
            .join('') || '<p class="demo-note">Sin ventas en el periodo.</p>';
  }
  function renderReports() {
    let [f, t] = period('report'),
      os = ordersIn(f, t),
      income = os.reduce((s, o) => s + sales(o), 0),
      expenseRows = read('expenses', []).filter(x => x.date >= f && x.date <= t),
      exp = expenseRows.reduce((s, x) => s + Number(x.amount), 0),
      payroll = expenseRows
        .filter(x =>
          String(x.category || '')
            .toLowerCase()
            .includes('planilla'),
        )
        .reduce((s, x) => s + Number(x.amount || 0), 0),
      operational = exp - payroll,
      purchases = read('stock', [])
        .filter(x => x.kind === 'Compra' && x.date >= f && x.date <= t)
        .reduce((s, x) => s + Number(x.cost), 0),
      net = income - exp - purchases;
    $('#reportIncome').textContent = money(income);
    $('#reportIncome2').textContent = money(income);
    $('#reportCosts').textContent = money(exp + purchases);
    $('#reportNet').textContent = money(net);
    $('#reportNet2').textContent = money(net);
    $('#reportOrders').textContent = os.length;
    $('#reportTicket').textContent = money(os.length ? income / os.length : 0);
    $('#reportCustomers').textContent = read('customers', []).length;
    $('#reportActive').textContent = new Set(os.map(o => o.customerId).filter(Boolean)).size;
    $('#reportExpenses').textContent = money(operational);
    $('#reportInventory').textContent = money(purchases);
    $('#reportPayroll').textContent = money(payroll);
    let area = $('#reportChartsV4');
    if (!area) {
      area = document.createElement('div');
      area.id = 'reportChartsV4';
      area.className = 'panel';
      $('#reports').append(area);
    }
    let days = {};
    os.forEach(o => (days[o.date] = (days[o.date] || 0) + sales(o)));
    let max = Math.max(1, ...Object.values(days));
    area.innerHTML = `<div class="panel-head"><div><span class="kicker">ANÁLISIS DEL PERIODO</span><h3>Ventas por día</h3></div></div><div class="bars">${
      Object.entries(days)
        .sort()
        .map(
          ([d, v]) =>
            `<div class="bar-col"><b>${money(v)}</b><i style="height:${Math.max(4, (v / max) * 150)}px"></i><small>${d.slice(5)}</small></div>`,
        )
        .join('') || '<p class="demo-note">No hay ventas en este periodo.</p>'
    }</div><p class="demo-note">Ingresos por productos; el delivery no se considera consumo del cliente.</p>`;
  }
  $('#dashApply')?.addEventListener('click', renderDash);
  $('#dashToday')?.addEventListener('click', () => {
    $('#dashFrom').value = today();
    $('#dashTo').value = today();
    renderDash();
  });
  $('#reportApply')?.addEventListener('click', renderReports);
  $('#reportToday')?.addEventListener('click', () => {
    $('#reportFrom').value = today();
    $('#reportTo').value = today();
    renderReports();
  });
  function refresh() {
    renderOrders();
    renderCustomers();
    renderStock();
    renderExpenses();
    renderWorkers();
    renderGoals();
    renderDash();
    renderReports();
  }
  window.addEventListener('storage', refresh);
  window.addEventListener('viva-update', refresh);
  const navInventory = $('#inventory');
  if (navInventory) {
    let h = navInventory.querySelector('.section-heading');
    if (h && !$('#addIngredientBtn')) {
      let b = document.createElement('button');
      b.id = 'addIngredientBtn';
      b.className = 'primary-btn';
      b.textContent = '＋ Agregar insumo';
      h.append(b);
      b.onclick = () => ingredientForm();
    }
  }
  const staff = $('#staff');
  if (staff && !$('#expenseReminders')) {
    let p = document.createElement('article');
    p.className = 'panel';
    p.innerHTML =
      '<span class="kicker">RECORDATORIOS</span><h3>Próximos pagos</h3><div id="expenseReminders"></div>';
    staff.append(p);
  }
  // Make date filtering work with current-day defaults and actual data.
  ['dash', 'report'].forEach(p => {
    if ($('#' + p + 'From') && !$('#' + p + 'From').value) $('#' + p + 'From').value = today();
    if ($('#' + p + 'To') && !$('#' + p + 'To').value) $('#' + p + 'To').value = today();
  });
  refresh();

  // Category management: edit/delete controls beside the category filter.
  function categoryAdmin() {
    const chips = $('#categoryChips');
    if (!chips || $('#categoryAdminV4')) return;
    const wrap = document.createElement('div');
    wrap.id = 'categoryAdminV4';
    wrap.className = 'category-admin';
    wrap.innerHTML =
      '<span class="kicker">ADMINISTRAR CATEGORÍAS</span><div class="category-admin-list"></div>';
    chips.after(wrap);
  }
  function drawCategoryAdmin() {
    categoryAdmin();
    let root = $('#categoryAdminV4 .category-admin-list');
    if (!root) return;
    let cats = read('categoriesV3', []);
    root.innerHTML = cats
      .map(
        (c, i) =>
          `<span class="category-admin-item">${esc(c)} <button type="button" data-cat-edit="${i}" aria-label="Editar">✎</button><button type="button" data-cat-del="${i}" aria-label="Eliminar">×</button></span>`,
      )
      .join('');
    root.querySelectorAll('[data-cat-edit]').forEach(
      b =>
        (b.onclick = () => {
          let a = read('categoriesV3', []),
            i = Number(b.dataset.catEdit),
            n = prompt('Nuevo nombre de categoría:', a[i]);
          if (n && n.trim()) {
            let old = a[i];
            a[i] = n.trim();
            write('categoriesV3', a);
            let ps = read('productsV3', []);
            ps.forEach(p => {
              if (p.category === old) p.category = n.trim();
            });
            write('productsV3', ps);
            window.VivaDB ? window.VivaDB.saveThenReload() : location.reload();
          }
        }),
    );
    root.querySelectorAll('[data-cat-del]').forEach(
      b =>
        (b.onclick = () => {
          let a = read('categoriesV3', []),
            i = Number(b.dataset.catDel),
            name = a[i];
          if (read('productsV3', []).some(p => p.category === name)) {
            notify('Primero reasigna o elimina los productos de esta categoría.');
            return;
          }
          if (confirm('¿Eliminar la categoría ' + name + '?')) {
            a.splice(i, 1);
            write('categoriesV3', a);
            window.VivaDB ? window.VivaDB.saveThenReload() : location.reload();
          }
        }),
    );
  }
  $('#addCategoryV3')?.addEventListener('click', () => setTimeout(drawCategoryAdmin, 80));
  // Add visible names of customers qualifying for each saved reward rule.
  function drawQualifiedCustomers() {
    const panel = $('#loyalty .rule-panel');
    if (!panel) return;
    panel.querySelectorAll('.rule-item').forEach((node, i) => {
      if (node.querySelector('.qualified-names')) return;
      let r = read('rules', [])[i];
      if (!r) return;
      let cs = read('customers', []),
        os = read('orders', []),
        m = today().slice(0, 7),
        claims = read('claimedRewards', []),
        ruleId = r.id;
      let names = cs
        .filter(c => {
          let co = os.filter(
            o => o.customerId === c.id && o.state === 'delivered' && (o.date || '').startsWith(m),
          );
          let spend = co.reduce(
              (s, o) => s + Number(o.productTotal ?? o.total ?? 0) - Number(o.deliveryFee || 0),
              0,
            ),
            earned =
              r.type === 'Consumo mensual'
                ? Math.floor(spend / Number(r.target))
                : Math.floor(co.length / Number(r.target)),
            used = claims.filter(
              x =>
                x.customerId === c.id &&
                (x.month || String(x.date || '').slice(0, 7)) === m &&
                (x.ruleId === ruleId || (!x.ruleId && Number(x.ruleIndex) === i)),
            ).length;
          return earned > used;
        })
        .map(c => c.name);
      let p = document.createElement('small');
      p.className = 'qualified-names';
      p.textContent = 'Clientes que cumplen: ' + (names.join(', ') || 'Ninguno por ahora');
      node.append(p);
    });
  }
  // Customer detail history button opens the full order trail for that customer.
  function addCustomerHistory() {
    const tb = $('#customerRows');
    if (!tb) return;
    tb.querySelectorAll('tr').forEach((tr, i) => {
      let c = read('customers', []).filter(x =>
        (x.name + ' ' + (x.phone || '') + ' ' + (x.email || ''))
          .toLowerCase()
          .includes(($('#customerSearch')?.value || '').toLowerCase()),
      )[i];
      if (!c || tr.querySelector('[data-customer-history]')) return;
      let cell = tr.lastElementChild;
      if (!cell) return;
      let b = document.createElement('button');
      b.className = 'small-btn';
      b.textContent = 'Historial';
      b.dataset.customerHistory = c.id;
      b.onclick = () => {
        let os = read('orders', [])
          .filter(o => o.customerId === c.id)
          .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        modal(
          'Historial · ' + c.name,
          os
            .map(
              o =>
                `<div class="history-row"><b>#${o.id} · ${esc(o.date || '')}</b><span>${(o.items || []).map(i => `${i.qty}× ${esc(i.name)}`).join(', ')}</span><strong>${money(sales(o))}</strong></div>`,
            )
            .join('') || '<p class="demo-note">Este cliente aún no tiene pedidos.</p>',
          () => close(),
        );
      };
      cell.append(b);
    });
  }
  const refreshBase = refresh;
  refresh = function () {
    refreshBase();
    if (typeof renderRules === 'function') renderRules();
    drawCategoryAdmin();
    drawQualifiedCustomers();
    addCustomerHistory();
  };
  window.addEventListener('viva-update', refresh);
  window.addEventListener('storage', refresh);
})();
