const views = [...document.querySelectorAll('.view')],
  nav = [...document.querySelectorAll('.nav-item[data-view]')];
const titles = {
  dashboard: 'Buenos días',
  orders: 'Pedidos',
  customers: 'Clientes',
  menu: 'Carta y productos',
  loyalty: 'VIVA Rewards',
  reports: 'Finanzas y reportes',
  inventory: 'Inventario e insumos',
  staff: 'Personal y gastos',
  goals: 'Metas y KPIs',
};
function showView(id) {
  views.forEach(v => v.classList.toggle('active', v.id === id));
  nav.forEach(n => n.classList.toggle('active', n.dataset.view === id));
  document.getElementById('pageTitle').innerHTML =
    (titles[id] || 'VIVA CAFÉ') + (id === 'dashboard' ? ' <span>☀</span>' : '');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
nav.forEach(n => n.addEventListener('click', () => showView(n.dataset.view)));
document
  .querySelectorAll('[data-go]')
  .forEach(b => b.addEventListener('click', () => showView(b.dataset.go)));
const toast = document.getElementById('toast');
let toastTimer;
function notify(msg) {
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}
const modal = document.getElementById('modal'),
  modalBox = modal.querySelector('.modal');
function openForm(title, body, submitLabel, handler) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalText').innerHTML = body;
  const old = modalBox.querySelector('.dynamic-form-actions');
  if (old) old.remove();
  const actions = document.createElement('div');
  actions.className = 'dynamic-form-actions';
  actions.innerHTML = `<button class="primary-btn" type="button">${submitLabel}</button>`;
  modalBox.append(actions);
  actions.querySelector('button').onclick = () => handler(modalBox);
  modal.classList.add('show');
}
function closeModal() {
  modal.classList.remove('show');
}
document.getElementById('modalClose').onclick = closeModal;
document.getElementById('modalOk').onclick = closeModal;
modal.addEventListener('click', e => {
  if (e.target === modal) closeModal();
});
const read = (k, d = []) => {
    try {
      return JSON.parse(localStorage.getItem('viva_' + k)) ?? d;
    } catch {
      return d;
    }
  },
  write = (k, v) => {
    localStorage.setItem('viva_' + k, JSON.stringify(v));
    window.dispatchEvent(new Event('viva-update'));
  };
const money = n => 'S/ ' + Number(n || 0).toFixed(2);
const esc = s =>
  String(s ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
let customers = read('customers', [
  { id: 1, name: 'María Fernanda', phone: '999 111 222', email: 'maria@email.com', created: '2026-11-01' },
  { id: 2, name: 'Diego Ramírez', phone: '987 654 321', email: '', created: '2026-11-04' },
  { id: 3, name: 'Camila Torres', phone: '988 222 333', email: 'camila@email.com', created: '2026-11-15' },
]);
let orders = read('orders', []),
  expenses = read('expenses', []),
  workers = read('workers', []),
  stock = read('stock', []),
  goals = read('goals', []);
function persistSeed() {
  if (!localStorage.getItem('viva_customers')) write('customers', customers);
  if (!localStorage.getItem('viva_orders')) write('orders', orders);
  if (!localStorage.getItem('viva_expenses')) write('expenses', expenses);
}
persistSeed();
function renderCustomers() {
  customers = read('customers', customers);
  const rows = document.getElementById('customerRows');
  if (!rows) return;
  rows.innerHTML =
    customers
      .map(c => {
        const co = orders.filter(o => o.customerId === c.id),
          sum = co.reduce((a, o) => a + o.total, 0);
        return `<tr><td><b>${esc(c.name)}</b><small>${esc(c.phone || c.email || 'Sin contacto')}</small></td><td>${co.length}</td><td><b>${money(sum)}</b></td><td>${co.length ? 'Registrada' : 'Sin compras'}</td><td><span class="pill ${sum >= 250 ? 'ready' : 'neutral-pill'}">${sum >= 250 ? 'Meta alcanzada' : 'En progreso'}</span></td></tr>`;
      })
      .join('') || '<tr><td colspan="5">Aún no hay clientes registrados.</td></tr>';
}
function renderOrders() {
  orders = read('orders', []);
  const cols = {
    received: document.querySelector('#orders .kanban-col:nth-child(1)'),
    preparing: document.querySelector('#orders .kanban-col:nth-child(2)'),
    ready: document.querySelector('#orders .kanban-col:nth-child(3)'),
  };
  Object.entries(cols).forEach(([state, col]) => {
    if (!col) return;
    const name = { received: 'Recibidos', preparing: 'En preparación', ready: 'Listos para entregar' }[state];
    const list = orders.filter(o => o.state === state);
    col.querySelector('.kanban-head').innerHTML = `<span>${name}</span><b>${list.length}</b>`;
    col.querySelectorAll('.ticket').forEach(e => e.remove());
    list
      .slice()
      .reverse()
      .forEach(o => {
        const card = document.createElement('div');
        card.className = 'ticket dynamic ' + (state === 'ready' ? 'ready-ticket' : '');
        card.innerHTML = `<small>#${String(o.id).padStart(3, '0')} · ${esc(o.time)}</small><h4>${esc(o.customerName)}</h4>${o.items.map(i => `<p>${i.qty} × ${esc(i.name)}</p>`).join('')}<div class="ticket-foot"><b>${money(o.total)}</b><button class="small-btn ${state === 'ready' ? 'dark' : ''}" data-order-id="${o.id}">${state === 'received' ? 'Preparar' : state === 'preparing' ? 'Marcar listo' : 'Entregado'}</button></div>`;
        card.querySelector('button').onclick = () => {
          if (state === 'ready') {
            orders = orders.filter(x => x.id !== o.id);
            write('orders', orders);
            notify('Pedido entregado.');
          } else {
            o.state = state === 'received' ? 'preparing' : 'ready';
            write('orders', orders);
            notify(o.state === 'ready' ? 'Pedido listo para entregar.' : 'Pedido en preparación.');
          }
          renderOrders();
          renderDisplayData();
        };
        col.append(card);
      });
  });
}
function renderDisplayData() {
  localStorage.setItem(
    'viva_display_orders',
    JSON.stringify(
      orders.filter(o => o.state === 'received' || o.state === 'preparing' || o.state === 'ready'),
    ),
  );
  renderReports();
}
function addCustomerForm(prefill = {}) {
  openForm(
    'Registrar cliente',
    `<label>Nombre completo<input id="fName" value="${esc(prefill.name || '')}" placeholder="Nombre y apellidos" required></label><label>Teléfono<input id="fPhone" value="${esc(prefill.phone || '')}" placeholder="9XXXXXXXX"></label><label>Correo electrónico<input id="fEmail" type="email" value="${esc(prefill.email || '')}" placeholder="cliente@correo.com"></label><label class="check-label"><input id="fConsent" type="checkbox"> Acepta recibir promociones y novedades</label>`,
    'Guardar cliente',
    box => {
      const name = box.querySelector('#fName').value.trim();
      if (!name) {
        notify('Ingresa el nombre del cliente.');
        return;
      }
      customers = read('customers', customers);
      const c = {
        id: Date.now(),
        name,
        phone: box.querySelector('#fPhone').value.trim(),
        email: box.querySelector('#fEmail').value.trim(),
        consent: box.querySelector('#fConsent').checked,
        created: new Date().toLocaleDateString('en-CA'),
      };
      customers.push(c);
      write('customers', customers);
      closeModal();
      renderCustomers();
      notify('Cliente registrado correctamente.');
    },
  );
}
function addOrderForm() {
  customers = read('customers', customers);
  openForm(
    'Nuevo pedido',
    `<label>Cliente<select id="oCustomer"><option value="">Consumidor ocasional / sin registro</option>${customers.map(c => `<option value="${c.id}">${esc(c.name)} · ${esc(c.phone || 'sin teléfono')}</option>`).join('')}</select></label><div class="inline-check"><label class="check-label"><input id="oNewCustomer" type="checkbox"> Registrar un cliente nuevo</label></div><div id="newCustomerFields" class="hidden-fields"><label>Nombre<input id="oName" placeholder="Nombre completo"></label><label>Teléfono<input id="oPhone" placeholder="9XXXXXXXX"></label><label>Correo<input id="oEmail" type="email" placeholder="cliente@correo.com"></label><label class="check-label"><input id="oConsent" type="checkbox"> Acepta recibir promociones</label></div><label>Productos y detalle<input id="oItems" placeholder="Ej. 1 Capuccino, 2 waffles"></label><label>Total del pedido (S/)<input id="oTotal" type="number" min="0.1" step="0.1" placeholder="0.00"></label><label>Estado inicial<select id="oState"><option value="received">Recibido</option><option value="preparing">En preparación</option></select></label>`,
    'Registrar pedido',
    box => {
      let customerId = Number(box.querySelector('#oCustomer').value) || null,
        customerName = 'Cliente ocasional';
      if (box.querySelector('#oNewCustomer').checked) {
        const name = box.querySelector('#oName').value.trim();
        if (!name) {
          notify('Completa el nombre del nuevo cliente.');
          return;
        }
        const c = {
          id: Date.now(),
          name,
          phone: box.querySelector('#oPhone').value.trim(),
          email: box.querySelector('#oEmail').value.trim(),
          consent: box.querySelector('#oConsent').checked,
          created: new Date().toLocaleDateString('en-CA'),
        };
        customers = read('customers', customers);
        customers.push(c);
        write('customers', customers);
        customerId = c.id;
        customerName = c.name;
      } else if (customerId) {
        const c = customers.find(x => x.id === customerId);
        customerName = c?.name || customerName;
      }
      const raw = box.querySelector('#oItems').value.trim(),
        total = Number(box.querySelector('#oTotal').value);
      if (!raw || !total || total <= 0) {
        notify('Completa el detalle y el total del pedido.');
        return;
      }
      const items = raw.split(',').map(x => {
        const m = x.trim().match(/^(\d+)\s*[x×]\s*(.+)$/i);
        return m ? { qty: Number(m[1]), name: m[2].trim() } : { qty: 1, name: x.trim() };
      });
      orders = read('orders', []);
      orders.push({
        id: orders.reduce((m, o) => Math.max(m, o.id), 28) + 1,
        customerId,
        customerName,
        items,
        total,
        state: box.querySelector('#oState').value,
        date: new Date().toLocaleDateString('en-CA'),
        time: new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }),
      });
      write('orders', orders);
      closeModal();
      renderOrders();
      renderCustomers();
      renderDisplayData();
      notify('Pedido registrado. Consumo asociado al cliente cuando corresponda.');
    },
  );
  setTimeout(() => {
    const chk = document.getElementById('oNewCustomer');
    chk.onchange = () =>
      document.getElementById('newCustomerFields').classList.toggle('visible', chk.checked);
  }, 0);
}
document.getElementById('newOrderBtn').onclick = addOrderForm;
document.getElementById('addCustomerBtn').onclick = () => addCustomerForm();
document.getElementById('customerSearch').addEventListener('input', e => {
  const q = e.target.value.toLowerCase();
  document
    .querySelectorAll('#customerRows tr')
    .forEach(r => (r.style.display = r.textContent.toLowerCase().includes(q) ? '' : 'none'));
});
document.getElementById('rewardRules').onclick = () =>
  openForm(
    'Configurar VIVA Rewards',
    `<label>Tipo de meta<select id="rType"><option>Consumo mensual</option><option>Número de visitas</option><option>Compra de producto</option></select></label><label>Objetivo (S/ o cantidad)<input id="rGoal" type="number" min="1" value="300"></label><label>Recompensa<input id="rPrize" placeholder="Ej. Bebida de cortesía"></label>`,
    'Guardar regla',
    box => {
      const rules = read('rules', []);
      rules.push({
        type: box.querySelector('#rType').value,
        target: Number(box.querySelector('#rGoal').value),
        prize: box.querySelector('#rPrize').value,
      });
      write('rules', rules);
      closeModal();
      notify('Regla guardada en este navegador.');
    },
  );
document.getElementById('addStockBtn').onclick = () =>
  openForm(
    'Registrar movimiento de inventario',
    `<label>Insumo<input id="sName" placeholder="Ej. Leche fresca"></label><label>Tipo<select id="sType"><option>Compra / ingreso</option><option>Consumo / salida</option></select></label><label>Cantidad<input id="sQty" type="number" min="0.01" step="0.01"></label><label>Unidad<input id="sUnit" placeholder="kg, litros, unidades"></label><label>Costo total (S/)<input id="sCost" type="number" min="0" step="0.01"></label>`,
    'Guardar movimiento',
    box => {
      const name = box.querySelector('#sName').value.trim(),
        qty = Number(box.querySelector('#sQty').value);
      if (!name || !qty) {
        notify('Completa insumo y cantidad.');
        return;
      }
      stock = read('stock', []);
      stock.push({
        name,
        type: box.querySelector('#sType').value,
        qty,
        unit: box.querySelector('#sUnit').value,
        cost: Number(box.querySelector('#sCost').value) || 0,
        date: new Date().toLocaleDateString('es-PE'),
      });
      write('stock', stock);
      closeModal();
      renderStock();
      renderReports();
      notify('Movimiento registrado localmente.');
    },
  );
document.getElementById('addExpenseBtn').onclick = () => expenseForm();
document.getElementById('addFixedBtn').onclick = () => expenseForm(true);
function expenseForm(fixed = false) {
  openForm(
    fixed ? 'Agregar gasto fijo' : 'Registrar gasto',
    `<label>Concepto<input id="eName" placeholder="Ej. Alquiler, luz, compra de insumos"></label><label>Categoría<select id="eCat"><option>Insumos</option><option>Alquiler</option><option>Servicios</option><option>Planilla / personal</option><option>Mantenimiento</option><option>Otros</option></select></label><label>Importe (S/)<input id="eAmount" type="number" min="0.01" step="0.01"></label><label>Frecuencia<select id="eFreq"><option>Único</option><option>Mensual fijo</option></select></label>`,
    'Guardar gasto',
    box => {
      const name = box.querySelector('#eName').value.trim(),
        amount = Number(box.querySelector('#eAmount').value);
      if (!name || !amount) {
        notify('Completa concepto e importe.');
        return;
      }
      expenses = read('expenses', []);
      expenses.push({
        name,
        category: box.querySelector('#eCat').value,
        amount,
        frequency: fixed ? 'Mensual fijo' : box.querySelector('#eFreq').value,
        date: new Date().toLocaleDateString('es-PE'),
      });
      write('expenses', expenses);
      closeModal();
      renderExpenses();
      notify('Gasto registrado.');
    },
  );
}
function renderStock() {
  stock = read('stock', []);
  const tb = document.getElementById('stockRows');
  if (tb)
    tb.innerHTML =
      stock
        .slice()
        .reverse()
        .map(
          s =>
            `<tr><td><b>${esc(s.name)}</b></td><td><span class="pill ${s.type === 'Compra / ingreso' ? 'ready' : 'preparing'}">${esc(s.type)}</span></td><td>${s.qty}</td><td>${esc(s.unit || '')}</td><td>${esc(s.date)}</td><td>${money(s.cost)}</td></tr>`,
        )
        .join('') || '<tr><td colspan="6">Aún no hay movimientos registrados.</td></tr>';
  const purchases = stock
    .filter(s => s.type === 'Compra / ingreso')
    .reduce((a, s) => a + Number(s.cost || 0), 0);
  const put = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };
  put('stockValue', money(purchases));
  put('stockPurchases', money(purchases));
  put('lowStockCount', stock.length);
}
function renderExpenses() {
  expenses = read('expenses', []);
  const tb = document.getElementById('expenseRows');
  if (tb)
    tb.innerHTML =
      expenses
        .map(
          e =>
            `<tr><td>${esc(e.date)}</td><td>${esc(e.name)}</td><td>${esc(e.category)}${e.frequency === 'Mensual fijo' ? ' · Fijo' : ''}</td><td>${money(e.amount)}</td></tr>`,
        )
        .join('') || '<tr><td colspan="4">Sin gastos registrados.</td></tr>';
}
document.getElementById('addWorkerBtn').onclick = () =>
  openForm(
    'Agregar trabajador',
    `<label>Nombre completo<input id="wName"></label><label>Puesto<input id="wRole" placeholder="Barista, atención, cocina..."></label><label>Pago mensual (S/)<input id="wPay" type="number" min="0"></label>`,
    'Guardar trabajador',
    box => {
      const name = box.querySelector('#wName').value.trim();
      if (!name) {
        notify('Ingresa el nombre.');
        return;
      }
      workers = read('workers', []);
      workers.push({
        name,
        role: box.querySelector('#wRole').value,
        pay: Number(box.querySelector('#wPay').value) || 0,
      });
      write('workers', workers);
      renderWorkers();
      closeModal();
      notify('Trabajador registrado.');
    },
  );
function renderWorkers() {
  workers = read('workers', []);
  const el = document.getElementById('workerList');
  if (el && workers.length)
    el.innerHTML = workers
      .map(
        w =>
          `<div class="popular-item"><div class="avatar">${esc(
            w.name
              .split(' ')
              .map(x => x[0])
              .slice(0, 2)
              .join(''),
          )}</div><div><b>${esc(w.name)}</b><small>${esc(w.role || 'Personal')} · Pago mensual</small></div><strong>${money(w.pay)}</strong></div>`,
      )
      .join('');
}
document.getElementById('addGoalBtn').onclick = () =>
  openForm(
    'Nueva meta del negocio',
    `<label>Nombre de la meta<input id="gName" placeholder="Ej. Ventas enero 2027"></label><label>Periodo<input id="gPeriod" type="month" value="2027-01"></label><label>Indicador<select id="gMetric"><option>Ventas (S/)</option><option>Pedidos</option><option>Clientes nuevos</option><option>Clientes recurrentes</option></select></label><label>Objetivo<input id="gTarget" type="number" min="1"></label>`,
    'Guardar meta',
    box => {
      const name = box.querySelector('#gName').value.trim(),
        target = Number(box.querySelector('#gTarget').value);
      if (!name || !target) {
        notify('Completa nombre y objetivo.');
        return;
      }
      goals = read('goals', []);
      goals.push({
        name,
        period: box.querySelector('#gPeriod').value,
        metric: box.querySelector('#gMetric').value,
        target,
      });
      write('goals', goals);
      closeModal();
      notify('Meta registrada. Se incorporará al tablero de KPIs.');
    },
  );
document.querySelectorAll('.chip').forEach(chip =>
  chip.addEventListener('click', () => {
    document.querySelectorAll('.chip').forEach(c => c.classList.remove('selected'));
    chip.classList.add('selected');
    notify('Filtro visual: ' + chip.textContent);
  }),
);
const now = new Date();
document.getElementById('dateLabel').textContent = new Intl.DateTimeFormat('es-PE', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})
  .format(now)
  .toUpperCase();
renderCustomers();
renderOrders();
renderStock();
renderExpenses();
renderWorkers();
renderDisplayData();
renderReports();

function renderReports() {
  orders = read('orders', []);
  expenses = read('expenses', []);
  stock = read('stock', []);
  workers = read('workers', []);
  customers = read('customers', customers);
  const income = orders.reduce((a, o) => a + Number(o.total || 0), 0),
    costs = expenses.reduce((a, e) => a + Number(e.amount || 0), 0),
    inventory = stock.filter(s => s.type === 'Compra / ingreso').reduce((a, s) => a + Number(s.cost || 0), 0),
    payroll = workers.reduce((a, w) => a + Number(w.pay || 0), 0),
    net = income - costs - inventory - payroll;
  const put = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };
  put('reportIncome', money(income));
  put('reportIncome2', money(income));
  put('reportCosts', money(costs + inventory + payroll));
  put('reportNet', money(net));
  put('reportNet2', money(net));
  put('reportInventory', money(inventory));
  put('reportExpenses', money(costs));
  put('reportPayroll', money(payroll));
  put('reportOrders', orders.length);
  put('reportTicket', money(orders.length ? income / orders.length : 0));
  put('reportCustomers', customers.length);
  put('reportActive', new Set(orders.map(o => o.customerId).filter(Boolean)).size);
}
