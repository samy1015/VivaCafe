/* VIVA CAFÉ Demo 18 — gastos programados y registro efectivo de pagos */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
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
  const money = n => 'S/ ' + Number(n || 0).toFixed(2);
  const today = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  const notify = m => (window.notify ? window.notify(m) : alert(m));
  const open = (title, html, label, handler) => window.openForm(title, html, label, handler);
  const close = () => window.closeModal?.();
  const modalBox = () => $('#modal .modal');
  const categories = [
    'Alquiler',
    'Servicios',
    'Insumos',
    'Planilla / personal',
    'Mantenimiento',
    'Reparaciones',
    'Transporte',
    'Otros',
  ];
  // Los estilos de esta capa ahora están en css/styles.css.

  // Los antiguos gastos mensuales pasan a tener una programación futura, sin borrar su registro histórico.
  function migrateLegacyCommitments() {
    const records = read('expenses', []),
      templates = read('expenseTemplates', []);
    let changed = false;
    records.forEach(x => {
      const f = String(x.frequency || '').toLowerCase();
      if (!x.name || !['mensual', 'mensual fijo', 'quincenal', 'semanal', 'anual'].includes(f)) return;
      if (templates.some(t => String(t.legacySourceId) === String(x.id))) return;
      templates.push({
        id: 'legacy-' + String(x.id ?? Date.now()),
        legacySourceId: x.id ?? null,
        name: x.name,
        category: x.category || 'Otros',
        amount: Number(x.amount || 0),
        frequency: x.frequency || 'Mensual',
        day: Number(x.day) || null,
        active: true,
        migrated: true,
      });
      changed = true;
    });
    if (changed) localStorage.setItem('viva_expenseTemplates', JSON.stringify(templates));
  }
  function commitmentList() {
    const root = $('#fixedCommitmentList');
    if (!root) return;
    const list = read('expenseTemplates', []).filter(x => x.active !== false);
    const total = list.reduce((s, x) => s + Number(x.amount || 0), 0);
    const totalEl = $('#fixedExpenseTotal');
    if (totalEl) totalEl.textContent = money(total);
    root.innerHTML =
      list
        .map(
          x => `<div class="v18-commitment-row">
    <div class="v18-commitment-info"><b>${esc(x.name)}</b><small>${esc(x.category || 'Otros')} · ${esc(x.frequency || 'Mensual')}${x.day ? ' · Día ' + x.day : ''}</small><strong>${money(x.amount)}</strong></div>
    <div class="v18-commitment-actions"><button type="button" class="small-btn v18-register-btn" data-template-register="${esc(x.id)}">Registrar</button><button type="button" class="small-btn" data-template-edit="${esc(x.id)}">Editar</button><button type="button" class="small-btn danger" data-template-del="${esc(x.id)}">Eliminar</button></div>
   </div>`,
        )
        .join('') ||
      '<p class="demo-note">Aún no hay compromisos programados. Agenda alquiler, internet, servicios, reparaciones u otros gastos.</p>';
    root
      .querySelectorAll('[data-template-register]')
      .forEach(b => (b.onclick = () => registerTemplate(b.dataset.templateRegister)));
    root
      .querySelectorAll('[data-template-edit]')
      .forEach(b => (b.onclick = () => templateForm(b.dataset.templateEdit)));
    root.querySelectorAll('[data-template-del]').forEach(
      b =>
        (b.onclick = () => {
          const a = read('expenseTemplates', []),
            x = a.find(z => String(z.id) === String(b.dataset.templateDel));
          if (!x) return;
          if (!confirm(`¿Eliminar el compromiso «${x.name}»? Los pagos ya registrados se conservarán.`))
            return;
          write(
            'expenseTemplates',
            a.filter(z => String(z.id) !== String(x.id)),
          );
          renderAll();
        }),
    );
  }
  function templateForm(id) {
    const a = read('expenseTemplates', []),
      x = a.find(z => String(z.id) === String(id)) || {};
    const html = `<div class="v18-form-grid">
   <label class="v18-full">Concepto / compromiso<input id="v18TemplateName" value="${esc(x.name || '')}" placeholder="Ej. Alquiler del local"></label>
   <label>Categoría<select id="v18TemplateCategory">${categories
     .filter(c => c !== 'Planilla / personal')
     .map(c => `<option ${x.category === c ? 'selected' : ''}>${c}</option>`)
     .join('')}</select></label>
   <label>Monto habitual (S/)<input id="v18TemplateAmount" type="number" min="0.01" step="0.01" value="${x.amount ?? ''}" placeholder="Ej. 1000.00"></label>
   <label>Frecuencia<select id="v18TemplateFrequency">${['Mensual', 'Quincenal', 'Semanal', 'Anual'].map(c => `<option ${String(x.frequency || 'Mensual') === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
   <label>Día de pago (1–31)<input id="v18TemplateDay" type="number" min="1" max="31" value="${x.day ?? ''}" placeholder="Ej. 5"></label>
  </div><p class="demo-note">Agendar un compromiso no registra un gasto todavía. Cuando realices el pago, usa «Registrar» para confirmar la fecha y el importe efectivo.</p>`;
    open(
      id ? 'Editar compromiso' : 'Agendar compromiso mensual',
      html,
      id ? 'Guardar cambios' : 'Agendar',
      box => {
        const name = box.querySelector('#v18TemplateName').value.trim(),
          amount = Number(box.querySelector('#v18TemplateAmount').value),
          dayRaw = box.querySelector('#v18TemplateDay').value,
          day = dayRaw ? Number(dayRaw) : null;
        if (!name || !Number.isFinite(amount) || amount <= 0)
          return notify('Ingresa un concepto y un monto habitual válido.');
        if (day !== null && (!Number.isInteger(day) || day < 1 || day > 31))
          return notify('El día de pago debe estar entre 1 y 31.');
        const obj = {
          ...x,
          id: x.id ?? Date.now(),
          name,
          category: box.querySelector('#v18TemplateCategory').value,
          amount,
          frequency: box.querySelector('#v18TemplateFrequency').value,
          day,
          active: true,
        };
        write('expenseTemplates', id ? a.map(z => (String(z.id) === String(id) ? obj : z)) : [...a, obj]);
        close();
        renderAll();
        notify(id ? 'Compromiso actualizado.' : 'Compromiso programado.');
      },
    );
    modalBox()?.classList.add('v18-staff-modal');
  }
  function commitExpense(record) {
    const a = read('expenses', []);
    a.push({ ...record, id: Date.now(), frequency: 'Único', recordedAt: new Date().toISOString() });
    write('expenses', a);
    close();
    renderAll();
    notify('Gasto registrado y enviado a Finanzas y reportes.');
  }
  function recordForm({
    name = '',
    category = 'Otros',
    amount = '',
    source = 'manual',
    workerId = null,
    templateId = null,
    detail = '',
    title = 'Registrar gasto',
  } = {}) {
    const html = `<div class="v18-form-grid">
   <label class="v18-full">Concepto<input id="v18ExpenseName" value="${esc(name)}" ${name ? 'readonly' : ''} placeholder="Ej. Pago de internet"></label>
   <label>Categoría<select id="v18ExpenseCategory" ${category === 'Planilla / personal' ? 'disabled' : ''}>${categories.map(c => `<option ${c === category ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
   <label>Importe a registrar (S/)<input id="v18ExpenseAmount" type="number" min="0.01" step="0.01" value="${amount !== '' ? Number(amount).toFixed(2) : ''}" placeholder="0.00"></label>
   <label>Fecha del gasto / pago<input id="v18ExpenseDate" type="date" value="${today()}"></label>
   <label class="v18-full">Detalle opcional<input id="v18ExpenseDetail" value="${esc(detail)}" placeholder="Ej. Pago de diciembre, mantenimiento de cafetera…"></label>
  </div><p class="v18-prefill-note">${source === 'worker-payment' ? 'Se propone el sueldo configurado del trabajador. Puedes modificar el importe antes de confirmar el pago.' : source === 'commitment-payment' ? 'Se propone el monto habitual del compromiso. Puedes modificar el importe y la fecha según el pago real.' : 'Ingresa la fecha en que se realizó el gasto. Solo al guardar se enviará a Finanzas y reportes.'}</p>`;
    open(title, html, 'Confirmar registro', box => {
      const expenseName = box.querySelector('#v18ExpenseName').value.trim(),
        value = box.querySelector('#v18ExpenseAmount').value,
        expenseAmount = Number(value),
        date = box.querySelector('#v18ExpenseDate').value,
        selectedCategory =
          category === 'Planilla / personal'
            ? 'Planilla / personal'
            : box.querySelector('#v18ExpenseCategory').value;
      if (!expenseName || value === '' || !Number.isFinite(expenseAmount) || expenseAmount <= 0)
        return notify('Completa el concepto y un importe válido.');
      if (!date) return notify('Selecciona la fecha del gasto o pago.');
      const d = new Date(date + 'T12:00:00');
      if (Number.isNaN(d.getTime())) return notify('La fecha no es válida.');
      commitExpense({
        name: expenseName,
        category: selectedCategory,
        amount: expenseAmount,
        date,
        detail: box.querySelector('#v18ExpenseDetail').value.trim(),
        source,
        workerId,
        templateId,
        period: date.slice(0, 7),
      });
    });
    modalBox()?.classList.add('v18-staff-modal');
  }
  function registerTemplate(id) {
    const x = read('expenseTemplates', []).find(z => String(z.id) === String(id));
    if (!x) return;
    recordForm({
      name: x.name,
      category: x.category || 'Otros',
      amount: x.amount,
      source: 'commitment-payment',
      templateId: x.id,
      detail: `Pago de compromiso ${x.frequency || 'Mensual'}`,
      title: 'Registrar pago · ' + x.name,
    });
  }
  function registerWorkerPayment(id) {
    const w = read('workers', []).find(z => String(z.id) === String(id));
    if (!w) return;
    recordForm({
      name: `Pago de personal · ${w.name}`,
      category: 'Planilla / personal',
      amount: w.pay,
      source: 'worker-payment',
      workerId: w.id,
      detail: `${w.role || 'Colaborador'} · ${w.frequency || 'Mensual'}`,
      title: 'Registrar pago de personal',
    });
  }
  function expenseForm(id) {
    const a = read('expenses', []),
      x = a.find(z => String(z.id) === String(id)) || {};
    const html = `<div class="v18-form-grid"><label class="v18-full">Concepto<input id="v18ExpenseName" value="${esc(x.name || '')}" placeholder="Ej. Reparación de cafetera"></label><label>Categoría<select id="v18ExpenseCategory">${categories.map(c => `<option ${x.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label>Importe (S/)<input id="v18ExpenseAmount" type="number" min="0.01" step="0.01" value="${x.amount ?? ''}"></label><label>Fecha del gasto<input id="v18ExpenseDate" type="date" value="${esc(x.date || today())}"></label><label class="v18-full">Detalle opcional<input id="v18ExpenseDetail" value="${esc(x.detail || '')}"></label></div><p class="demo-note">Este registro se enviará a Finanzas y reportes con la fecha seleccionada.</p>`;
    open(
      id ? 'Editar gasto registrado' : 'Registrar gasto',
      html,
      id ? 'Guardar cambios' : 'Registrar gasto',
      box => {
        const name = box.querySelector('#v18ExpenseName').value.trim(),
          raw = box.querySelector('#v18ExpenseAmount').value,
          amount = Number(raw),
          date = box.querySelector('#v18ExpenseDate').value;
        if (!name || raw === '' || !Number.isFinite(amount) || amount <= 0 || !date)
          return notify('Completa concepto, importe y fecha.');
        const obj = {
          ...x,
          id: x.id ?? Date.now(),
          name,
          category: box.querySelector('#v18ExpenseCategory').value,
          amount,
          date,
          detail: box.querySelector('#v18ExpenseDetail').value.trim(),
          frequency: 'Único',
          source: x.source || 'manual',
          period: date.slice(0, 7),
        };
        write('expenses', id ? a.map(z => (String(z.id) === String(id) ? obj : z)) : [...a, obj]);
        close();
        renderAll();
        notify('Gasto guardado.');
      },
    );
    modalBox()?.classList.add('v18-staff-modal');
  }
  function renderExpenses() {
    const body = $('#expenseRows');
    if (!body) return;
    const list = read('expenses', [])
      .slice()
      .sort(
        (a, b) =>
          String(b.date || '').localeCompare(String(a.date || '')) || Number(b.id || 0) - Number(a.id || 0),
      );
    body.innerHTML =
      list
        .map(
          x =>
            `<tr><td>${esc(x.date || '—')}</td><td><b>${esc(x.name)}</b>${x.detail ? `<small>${esc(x.detail)}</small>` : ''}</td><td>${esc(x.category || 'Otros')}</td><td><b>${money(x.amount)}</b></td><td><span class="v18-source-pill">${x.source === 'worker-payment' ? 'Pago de personal' : x.source === 'commitment-payment' ? 'Compromiso pagado' : 'Gasto registrado'}</span></td><td><button type="button" class="small-btn" data-v18-exp-edit="${esc(x.id)}">Editar</button> <button type="button" class="small-btn danger" data-v18-exp-del="${esc(x.id)}">Eliminar</button></td></tr>`,
        )
        .join('') || '<tr><td colspan="6">Aún no hay gastos efectivamente registrados.</td></tr>';
    body
      .querySelectorAll('[data-v18-exp-edit]')
      .forEach(b => (b.onclick = () => expenseForm(b.dataset.v18ExpEdit)));
    body.querySelectorAll('[data-v18-exp-del]').forEach(
      b =>
        (b.onclick = () => {
          const a = read('expenses', []),
            x = a.find(z => String(z.id) === String(b.dataset.v18ExpDel));
          if (!x) return;
          if (!confirm(`¿Eliminar el registro «${x.name}»? Se actualizarán Finanzas y reportes.`)) return;
          write(
            'expenses',
            a.filter(z => String(z.id) !== String(x.id)),
          );
          renderAll();
          notify('Registro de gasto eliminado.');
        }),
    );
  }
  function workerForm(id) {
    const a = read('workers', []),
      w = a.find(x => String(x.id) === String(id)) || {};
    const html = `<div class="v18-form-grid"><label>Nombre completo<input id="v18WorkerName" value="${esc(w.name || '')}" placeholder="Ej. Fernando Villa"></label><label>Puesto<input id="v18WorkerRole" value="${esc(w.role || '')}" placeholder="Ej. Barista"></label><label>Pago habitual (S/)<input id="v18WorkerPay" type="number" min="0.01" step="0.01" value="${w.pay ?? ''}" placeholder="1200.00"></label><label>Frecuencia<select id="v18WorkerFreq">${['Mensual', 'Quincenal', 'Semanal'].map(c => `<option ${String(w.frequency || 'Mensual') === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label></div><p class="demo-note">El monto aquí es una referencia habitual. Cada pago real se registra por separado desde el botón «Registrar pago».</p>`;
    open(
      id ? 'Editar trabajador' : 'Agregar trabajador',
      html,
      id ? 'Guardar cambios' : 'Guardar trabajador',
      box => {
        const name = box.querySelector('#v18WorkerName').value.trim(),
          payRaw = box.querySelector('#v18WorkerPay').value,
          pay = Number(payRaw);
        if (!name || payRaw === '' || !Number.isFinite(pay) || pay <= 0)
          return notify('Ingresa un nombre y un pago habitual válido.');
        const obj = {
          ...w,
          id: w.id ?? Date.now(),
          name,
          role: box.querySelector('#v18WorkerRole').value.trim(),
          pay,
          frequency: box.querySelector('#v18WorkerFreq').value,
        };
        write('workers', id ? a.map(z => (String(z.id) === String(id) ? obj : z)) : [...a, obj]);
        close();
        renderAll();
        notify(id ? 'Trabajador actualizado.' : 'Trabajador agregado.');
      },
    );
    modalBox()?.classList.add('v18-staff-modal');
  }
  function renderWorkers() {
    const root = $('#workerList');
    if (!root) return;
    const list = read('workers', []);
    root.innerHTML =
      list
        .map(
          w =>
            `<div class="worker-row v18-worker-row"><div class="v18-worker-main"><b>${esc(w.name)}</b><small>${esc(w.role || 'Colaborador')} · ${esc(w.frequency || 'Mensual')}</small></div><strong class="v18-worker-pay">${money(w.pay)}</strong><div class="v18-worker-actions"><button type="button" class="small-btn v18-register-btn" data-worker-pay="${esc(w.id)}">Registrar pago</button><button type="button" class="small-btn" data-worker-edit="${esc(w.id)}">Editar</button><button type="button" class="small-btn danger" data-worker-del="${esc(w.id)}">Eliminar</button></div></div>`,
        )
        .join('') ||
      '<p class="demo-note">Aún no hay trabajadores registrados. Usa “Agregar trabajador” para ingresar al equipo.</p>';
    root
      .querySelectorAll('[data-worker-pay]')
      .forEach(b => (b.onclick = () => registerWorkerPayment(b.dataset.workerPay)));
    root
      .querySelectorAll('[data-worker-edit]')
      .forEach(b => (b.onclick = () => workerForm(b.dataset.workerEdit)));
    root.querySelectorAll('[data-worker-del]').forEach(
      b =>
        (b.onclick = () => {
          const w = list.find(x => String(x.id) === String(b.dataset.workerDel));
          if (!w) return;
          if (!confirm(`¿Eliminar a ${w.name} de la lista de personal? Los pagos históricos se conservarán.`))
            return;
          write(
            'workers',
            list.filter(x => String(x.id) !== String(w.id)),
          );
          renderAll();
        }),
    );
  }
  function bindButtons() {
    const bind = (id, fn, text) => {
      const old = $('#' + id);
      if (!old) return;
      const b = old.cloneNode(true);
      old.replaceWith(b);
      if (text) b.textContent = text;
      b.onclick = fn;
    };
    bind('addExpenseBtn', () => recordForm({ title: 'Registrar gasto' }), '＋ Registrar gasto');
    bind('addFixedBtn', () => templateForm(null), '＋ Agendar compromiso');
    bind('addWorkerBtn', () => workerForm(null));
  }
  function renderAll() {
    renderWorkers();
    renderExpenses();
    commitmentList();
  }
  function init() {
    migrateLegacyCommitments();
    bindButtons();
    renderAll();
    // Mantener botones, totales y registros sincronizados con el resto de módulos.
    window.addEventListener('viva-update', () => {
      renderAll();
    });
    window.addEventListener('storage', () => renderAll());
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else setTimeout(init, 220);
  window.VivaCafeStaffV18 = { renderAll, registerWorkerPayment, registerTemplate };
})();
