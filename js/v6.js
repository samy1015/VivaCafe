/* DEMO 13 · compras de inventario, edición de insumos y exportación */
(() => {
  'use strict';
  const $ = s => document.querySelector(s),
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
    today = () => new Date().toLocaleDateString('en-CA'),
    money = n => 'S/ ' + Number(n || 0).toFixed(2),
    notify = m => window.notify?.(m);
  const units = [
    'Kilogramos (kg)',
    'Gramos (g)',
    'Litros (L)',
    'Mililitros (ml)',
    'Unidades',
    'Paquetes',
    'Cajas',
    'Botellas',
    'Bolsas',
    'Latas',
    'Porciones',
    'Docenas',
    'Rollos',
    'Piezas',
  ];
  const norm = s =>
    String(s || '')
      .trim()
      .toLocaleLowerCase('es');
  function csv(name, headers, rows) {
    const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"',
      data = '\ufeff' + [headers, ...rows].map(r => r.map(q).join(';')).join('\r\n'),
      blob = new Blob([data], { type: 'text/csv;charset=utf-8;' }),
      url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function exportFinance() {
    const from = $('#reportFrom')?.value || '0000-01-01',
      to = $('#reportTo')?.value || '9999-12-31';
    const orders = read('orders', []).filter(o => o.state === 'delivered' && o.date >= from && o.date <= to);
    const entries = read('expenses', []).filter(x => x.date >= from && x.date <= to);
    const expenses = entries.filter(
      x =>
        !String(x.category || '')
          .toLowerCase()
          .includes('planilla'),
    );
    const payroll = entries.filter(x =>
      String(x.category || '')
        .toLowerCase()
        .includes('planilla'),
    );
    const stock = read('stock', []).filter(
      x =>
        String(x.kind || '')
          .toLowerCase()
          .includes('compra') &&
        x.date >= from &&
        x.date <= to,
    );
    let days = {};
    const day = d => days[d] ?? (days[d] = { income: 0, expenses: 0, payroll: 0, purchases: 0, orders: 0 });
    orders.forEach(o => {
      day(o.date).income += Number(o.total || 0);
      day(o.date).orders++;
    });
    expenses.forEach(x => (day(x.date).expenses += Number(x.amount || 0)));
    payroll.forEach(x => (day(x.date).payroll += Number(x.amount || 0)));
    stock.forEach(x => (day(x.date).purchases += Number(x.cost || 0)));
    const rows = Object.entries(days)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([d, x]) => [
        d,
        x.income,
        x.expenses,
        x.payroll,
        x.purchases,
        x.income - x.expenses - x.payroll - x.purchases,
        x.orders,
      ]);
    csv(
      `VIVA_CAFE_Finanzas_${from}_a_${to}.csv`,
      [
        'Fecha',
        'Ingresos entregados (S/)',
        'Gastos operativos (S/)',
        'Planilla pagada (S/)',
        'Compras insumos (S/)',
        'Utilidad preliminar (S/)',
        'Pedidos entregados',
      ],
      rows,
    );
  }
  function addFinanceExport() {
    const head = $('#reports .section-heading');
    if (head && !$('#v6FinanceExport')) {
      const b = document.createElement('button');
      b.id = 'v6FinanceExport';
      b.className = 'small-btn';
      b.textContent = 'Descargar Excel';
      b.onclick = exportFinance;
      head.append(b);
    }
  }
  function renderInventory() {
    window.renderStockV5?.();
  }
  function normalizePurchaseDate(value) {
    const s = String(value || '').trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
    if (m) return `${m[3]}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function purchaseRecords() {
    return read('stock', [])
      .filter(m => norm(m.kind || m.type).includes('compra'))
      .map(m => {
        const raw = String(m.qty ?? ''),
          numeric = Number.isFinite(Number(m.qtyNumber))
            ? Number(m.qtyNumber)
            : parseFloat(raw.replace(',', '.')) || 0;
        const inferred = raw.match(/[a-zA-ZáéíóúÁÉÍÓÚ]+(?:\s*\([^)]*\))?/);
        return {
          ...m,
          _date: normalizePurchaseDate(m.date),
          _quantity: numeric,
          _unit: m.unit || inferred?.[0] || '—',
        };
      })
      .sort((a, b) => (b._date || '').localeCompare(a._date || '') || Number(b.id || 0) - Number(a.id || 0));
  }
  function openPurchaseHistoryV14() {
    const t = today();
    window.__vivaReturnView = 'inventory';
    const html = `<div class="v14-purchase-history">
  <div class="v14-purchase-history-tools">
   <button type="button" class="small-btn" id="v14PurchaseToday">Hoy</button>
   <label>Desde<input type="date" id="v14PurchaseFrom" value="${t}"></label>
   <label>Hasta<input type="date" id="v14PurchaseTo" value="${t}"></label>
   <button type="button" class="primary-btn" id="v14PurchaseApply">Filtrar</button>
   <button type="button" class="small-btn" id="v14PurchaseExport">Descargar Excel</button>
   <strong id="v14PurchaseCount">0 registros</strong>
  </div>
  <div class="v14-purchase-table-wrap"><table class="v14-purchase-table"><thead><tr><th>Producto / insumo</th><th>Fecha de compra</th><th>Cantidad</th><th>Magnitud</th><th>Costo total (S/)</th></tr></thead><tbody id="v14PurchaseRows"></tbody></table></div>
  <p class="demo-note">El historial conserva todas las compras. Los filtros solo afectan la consulta y la descarga; no eliminan movimientos.</p>
 </div>`;
    window.openForm('Historial de compras de insumos', html, 'Cerrar', () => window.closeModal?.());
    const box = $('.modal');
    box?.classList.add('wide-modal', 'v14-history-wide');
    const from = box.querySelector('#v14PurchaseFrom'),
      to = box.querySelector('#v14PurchaseTo'),
      body = box.querySelector('#v14PurchaseRows'),
      count = box.querySelector('#v14PurchaseCount');
    let visible = [];
    const draw = () => {
      const a = from.value,
        b = to.value;
      if (a && b && a > b) {
        notify('La fecha inicial no puede ser posterior a la fecha final.');
        return false;
      }
      visible = purchaseRecords().filter(x => (!a || x._date >= a) && (!b || x._date <= b));
      body.innerHTML =
        visible
          .map(
            x =>
              `<tr><td><b>${esc(x.name || 'Insumo')}</b></td><td>${esc(x._date || x.date || '—')}</td><td>${Number(x._quantity || 0).toLocaleString('es-PE', { maximumFractionDigits: 3 })}</td><td>${esc(x._unit)}</td><td>${money(x.cost)}</td></tr>`,
          )
          .join('') ||
        '<tr><td colspan="5" class="v14-purchase-empty">No hay compras en el periodo seleccionado.</td></tr>';
      count.textContent = `${visible.length} registro(s)`;
      return true;
    };
    box.querySelector('#v14PurchaseToday').onclick = () => {
      from.value = t;
      to.value = t;
      draw();
    };
    box.querySelector('#v14PurchaseApply').onclick = draw;
    box.querySelector('#v14PurchaseExport').onclick = () => {
      if (!draw()) return;
      csv(
        `VIVA_CAFE_Compras_Insumos_${from.value || 'inicio'}_a_${to.value || 'hoy'}.csv`,
        ['Insumo', 'Fecha de compra', 'Cantidad', 'Magnitud', 'Costo total (S/)'],
        visible.map(x => [x.name, x._date || x.date, x._quantity, x._unit, Number(x.cost || 0)]),
      );
      notify('Historial de compras descargado en formato compatible con Excel.');
    };
    draw();
  }
  // Alta y edición de insumos comparten exactamente el mismo formulario.
  function ingredientFormV6(id) {
    const a = read('ingredients', []),
      i = a.find(x => String(x.id) === String(id)) || {},
      selected = i.unit || 'Kilogramos (kg)';
    window.__vivaReturnView = 'inventory';
    window.openForm(
      id ? 'Editar insumo' : 'Nuevo insumo',
      `<div class="ingredient-form-grid">
 <label>Nombre del insumo<input id="v6InName" value="${esc(i.name || '')}" placeholder="Ej. Limón"></label>
 <label>Magnitud / unidad<select id="v6InUnit">${units.map(u => `<option value="${esc(u)}" ${u === selected ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></label>
 <label>Stock mínimo para alerta<input id="v6InMin" type="number" min="0" step=".01" value="${i.min ?? ''}"></label>
 <label>Costo unitario aproximado (S/)<input id="v6InCost" type="number" min="0" step=".01" value="${i.cost ?? ''}"></label>
 <label class="full">Imagen del insumo<input id="v6InFile" type="file" accept="image/*"></label>
 <div class="full v7-image-preview" id="v6InPreview">${i.image ? `<img src="${esc(i.image)}" alt="Imagen del insumo">` : 'Selecciona una imagen desde tu computadora.'}</div>
 </div>`,
      id ? 'Guardar cambios' : 'Agregar insumo',
      box => {
        const name = box.querySelector('#v6InName').value.trim();
        if (!name) return notify('Ingresa el nombre del insumo.');
        const duplicate = a.find(x => norm(x.name) === norm(name) && String(x.id) !== String(id || ''));
        if (duplicate) return notify(`Ya existe el insumo «${duplicate.name}» en tu inventario.`);
        const file = box.querySelector('#v6InFile').files[0];
        const save = image => {
          const obj = {
            ...i,
            id: i.id || Date.now(),
            name,
            unit: box.querySelector('#v6InUnit').value,
            min: Number(box.querySelector('#v6InMin').value) || 0,
            cost: Number(box.querySelector('#v6InCost').value) || 0,
            image: image ?? i.image ?? '',
          };
          try {
            write('ingredients', id ? a.map(x => (String(x.id) === String(id) ? obj : x)) : [...a, obj]);
          } catch (err) {
            return notify('No se pudo guardar. La imagen puede superar el espacio disponible.');
          }
          window.closeModal?.();
          renderInventory();
          notify(id ? 'Insumo actualizado.' : 'Insumo agregado al inventario.');
        };
        if (!file) return save(i.image);
        if (!file.type.startsWith('image/')) return notify('Selecciona un archivo de imagen válido.');
        const rd = new FileReader();
        rd.onerror = () => notify('No se pudo leer la imagen seleccionada.');
        rd.onload = () => {
          const im = new Image();
          im.onerror = () => notify('No se pudo procesar la imagen.');
          im.onload = () => {
            const scale = Math.min(1, 700 / Math.max(im.width, im.height)),
              c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(im.width * scale));
            c.height = Math.max(1, Math.round(im.height * scale));
            c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
            save(c.toDataURL('image/jpeg', 0.75));
          };
          im.src = rd.result;
        };
        rd.readAsDataURL(file);
      },
    );
    $('.modal')?.classList.remove('wide-modal', 'v13-wide');
    const file = $('#v6InFile');
    file?.addEventListener('change', () => {
      const f = file.files[0];
      if (!f) return;
      const u = URL.createObjectURL(f);
      $('#v6InPreview').innerHTML = `<img src="${u}" alt="Vista previa">`;
    });
  }
  // Compra única con catálogo visual, edición de cantidad/costo por insumo y resumen lateral.
  function bulkPurchaseV6() {
    const ingredients = read('ingredients', []);
    if (!ingredients.length) {
      notify('Primero registra al menos un insumo.');
      return;
    }
    window.__vivaReturnView = 'inventory';
    const html = `<div class="bulk-purchase-layout v13-purchase-layout">
  <section class="v13-purchase-main">
   <label>Buscar insumo<input id="v6BuySearch" placeholder="Escribe el nombre del insumo…"></label>
   <div class="v13-ingredient-picker" id="v6BuyMatches"></div>
   <div class="v13-selected-editor" id="v6BuyEditor"><p class="demo-note">Selecciona un insumo del catálogo para indicar la cantidad y el costo de compra.</p></div>
  </section>
  <aside class="bulk-purchase-aside v13-purchase-summary">
   <label>Fecha de compra<input id="v6BuyDate" type="date" value="${today()}"></label>
   <h4>Insumos agregados</h4>
   <div id="v6BuyLines" class="v13-purchase-lines"><p class="demo-note">Aún no agregas insumos a esta compra.</p></div>
   <div class="bulk-purchase-total"><small>Total de la compra</small><strong id="v6BuyTotal">S/ 0.00</strong></div>
   <p class="demo-note">Puedes agregar varios insumos. Se registrarán juntos cuando guardes la compra.</p>
  </aside>
 </div>`;
    window.openForm('Registrar compra de insumos', html, 'Guardar compra', box => {
      if (!added.length) return notify('Agrega al menos un insumo a la compra.');
      const date = box.querySelector('#v6BuyDate').value || today(),
        stock = read('stock', []),
        purchaseId = 'purchase-' + Date.now().toString(36);
      for (const line of added) {
        const i = ingredients.find(x => String(x.id) === String(line.id));
        if (!i) continue;
        stock.push({
          id: Date.now() + Math.floor(Math.random() * 10000),
          purchaseId,
          ingredientId: i.id,
          name: i.name,
          kind: 'Compra',
          qty: line.qty,
          qtyNumber: line.qty,
          cost: line.cost,
          date,
          unit: i.unit || line.unit,
        });
      }
      try {
        write('stock', stock);
      } catch (err) {
        return notify('No se pudo guardar la compra. Revisa el espacio disponible.');
      }
      window.closeModal?.();
      renderInventory();
      notify(`Compra registrada: ${added.length} insumo(s) en una sola operación.`);
    });
    const box = $('.modal');
    box?.classList.add('wide-modal', 'v13-wide');
    const search = box.querySelector('#v6BuySearch'),
      matches = box.querySelector('#v6BuyMatches'),
      editor = box.querySelector('#v6BuyEditor'),
      lines = box.querySelector('#v6BuyLines'),
      total = box.querySelector('#v6BuyTotal');
    const added = [];
    let selectedId = null;
    function drawMatches() {
      const q = norm(search.value);
      const list = ingredients.filter(i => !q || norm(i.name).includes(q));
      matches.innerHTML =
        list
          .map(i => {
            const id = String(i.id),
              isAdded = added.some(x => String(x.id) === id);
            return `<button type="button" class="v13-ingredient-card ${isAdded ? 'is-added' : ''}" data-buy-select="${esc(id)}" ${isAdded ? 'disabled' : ''}>
   ${i.image ? `<img src="${esc(i.image)}" alt="${esc(i.name)}" onerror="this.style.display='none'">` : '<span class="v13-ingredient-placeholder">✧</span>'}
   <span><b>${esc(i.name)}</b><small>${esc(i.unit || 'Unidad sin definir')}</small></span>
   <strong>${isAdded ? 'Agregado' : 'Seleccionar'}</strong>
  </button>`;
          })
          .join('') || '<p class="demo-note">No hay insumos que coincidan con la búsqueda.</p>';
      matches
        .querySelectorAll('[data-buy-select]')
        .forEach(b => (b.onclick = () => selectIngredient(b.dataset.buySelect)));
    }
    function selectIngredient(id) {
      const i = ingredients.find(x => String(x.id) === String(id));
      if (!i) return;
      if (added.some(x => String(x.id) === String(i.id))) {
        notify(`«${i.name}» ya está agregado a esta compra.`);
        return;
      }
      selectedId = String(i.id);
      editor.innerHTML = `<div class="v13-selected-heading">${i.image ? `<img src="${esc(i.image)}" alt="${esc(i.name)}">` : '<span class="v13-ingredient-placeholder">✧</span>'}<div><small>Insumo seleccionado</small><b>${esc(i.name)}</b><span>${esc(i.unit || 'Unidad sin definir')}</span></div></div>
   <div class="v13-selected-fields">
    <label>Cantidad comprada (${esc(i.unit || 'unidades')})<input id="v6BuyQty" type="number" min=".01" step=".01" placeholder="Ej. 2"></label>
    <label>Costo total (S/)<input id="v6BuyCost" type="number" min="0" step=".01" placeholder="Ej. 35.00"></label>
   </div>
   <button type="button" class="primary-btn" id="v6AddBuyLine">＋ Agregar insumo</button>`;
      editor.querySelector('#v6AddBuyLine').onclick = () => {
        const qtyRaw = editor.querySelector('#v6BuyQty').value,
          costRaw = editor.querySelector('#v6BuyCost').value,
          qty = Number(qtyRaw),
          cost = Number(costRaw);
        if (!qtyRaw || !Number.isFinite(qty) || qty <= 0) return notify('Ingresa una cantidad válida.');
        if (costRaw === '' || !Number.isFinite(cost) || cost < 0)
          return notify('Ingresa el costo total de la compra.');
        if (added.some(x => String(x.id) === String(i.id))) {
          notify(`«${i.name}» ya está agregado a esta compra.`);
          return;
        }
        added.push({ id: i.id, qty, cost, unit: i.unit || 'Unidades' });
        selectedId = null;
        editor.innerHTML =
          '<p class="demo-note">Insumo agregado. Selecciona otro del catálogo para continuar.</p>';
        drawMatches();
        drawLines();
      };
    }
    function drawLines() {
      lines.innerHTML =
        added
          .map((x, idx) => {
            const i = ingredients.find(y => String(y.id) === String(x.id));
            return `<div class="v13-purchase-line"><div class="v13-purchase-line-main">${i?.image ? `<img src="${esc(i.image)}" alt="${esc(i.name)}">` : '<span class="v13-ingredient-placeholder">✧</span>'}<div><b>${esc(i?.name || 'Insumo')}</b><small>${x.qty} ${esc(x.unit)}</small></div></div><div class="v13-purchase-line-cost">${money(x.cost)}</div><button type="button" class="small-btn danger" data-buy-remove="${idx}">Quitar</button></div>`;
          })
          .join('') || '<p class="demo-note">Aún no agregas insumos a esta compra.</p>';
      total.textContent = money(added.reduce((s, x) => s + x.cost, 0));
      lines.querySelectorAll('[data-buy-remove]').forEach(
        b =>
          (b.onclick = () => {
            added.splice(Number(b.dataset.buyRemove), 1);
            drawLines();
            drawMatches();
          }),
      );
    }
    search.oninput = drawMatches;
    drawMatches();
    drawLines();
  }
  function init() {
    addFinanceExport();
    const add = $('#addIngredientBtn');
    if (add) {
      const b = add.cloneNode(true);
      add.replaceWith(b);
      b.onclick = () => ingredientFormV6();
    }
    const old = $('#addStockBtn');
    if (old) {
      const b = old.cloneNode(true);
      old.replaceWith(b);
      b.textContent = '＋ Registrar compra';
      b.onclick = bulkPurchaseV6;
    }
    const heading = $('#inventory .section-heading');
    if (heading && !$('#v14PurchaseHistoryBtn')) {
      const b = document.createElement('button');
      b.id = 'v14PurchaseHistoryBtn';
      b.className = 'small-btn';
      b.textContent = 'Historial de compras';
      b.type = 'button';
      b.onclick = openPurchaseHistoryV14;
      const register = $('#addStockBtn');
      if (register) register.after(b);
      else heading.append(b);
    }
    // El listado de Demo 12 genera botones data-v5-edit; interceptarlos antes de su handler antiguo.
    document.addEventListener(
      'click',
      e => {
        const b = e.target.closest('[data-v5-edit],[data-ins-edit]');
        if (b) {
          e.preventDefault();
          e.stopImmediatePropagation();
          ingredientFormV6(b.dataset.v5Edit ?? b.dataset.insEdit);
        }
      },
      true,
    );
    renderInventory();
  }
  function styleV13() {
    const st = document.createElement('style');
    st.textContent = `
 #modal .modal.wide-modal.v13-wide{max-width:1180px!important;width:min(1180px,96vw)!important;max-height:94vh!important;overflow:auto!important}
 #modal .modal.wide-modal.v14-history-wide{max-width:1120px!important;width:min(1120px,96vw)!important;max-height:92vh!important;overflow:auto!important}
 .v14-purchase-history-tools{display:flex;align-items:end;gap:10px;flex-wrap:wrap;margin:8px 0 16px}
 .v14-purchase-history-tools label{display:grid;gap:5px;color:#887663;font-size:11px}
 .v14-purchase-history-tools input{padding:10px 11px;border:1px solid #e5dacf;border-radius:8px;background:#fffdf9;color:#604832;font:inherit}
 .v14-purchase-history-tools strong{margin-left:auto;color:#806b55;font-size:12px}
 .v14-purchase-table-wrap{max-height:58vh;overflow:auto;border:1px solid #eee6dc;border-radius:10px}
 .v14-purchase-table{width:100%;min-width:720px;border-collapse:collapse}
 .v14-purchase-table th,.v14-purchase-table td{padding:12px 13px;text-align:left;border-bottom:1px solid #eee6dc;font-size:12px;vertical-align:middle}
 .v14-purchase-table th{position:sticky;top:0;background:#f8f3ed;color:#887663;z-index:1;font-size:11px;letter-spacing:.03em}
 .v14-purchase-table td b{color:#594332}.v14-purchase-empty{text-align:center!important;color:#998776;padding:28px!important}
 #modal .modal.wide-modal .v13-purchase-layout{display:grid;grid-template-columns:minmax(0,1.65fr) minmax(340px,.85fr);gap:24px;align-items:start}
 .v13-purchase-main{min-width:0}.v13-ingredient-picker{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;max-height:42vh;overflow:auto;padding:4px;margin:10px 0}
 .v13-ingredient-card{display:flex;align-items:center;gap:10px;min-width:0;text-align:left;padding:10px;border:1px solid #e9dfd3;border-radius:10px;background:#fffdf9;color:#604832;cursor:pointer}
 .v13-ingredient-card img,.v13-ingredient-placeholder{width:54px;height:54px;flex:0 0 54px;object-fit:cover;border-radius:8px;background:#f2eade}
 .v13-ingredient-placeholder{display:grid;place-items:center;color:#a68b6b;font-size:22px}
 .v13-ingredient-card span:nth-child(2){flex:1;min-width:0}.v13-ingredient-card b,.v13-ingredient-card small{display:block}.v13-ingredient-card b{font-size:12px}.v13-ingredient-card small{font-size:10px;color:#9b8977;margin-top:3px}.v13-ingredient-card strong{font-size:10px;white-space:nowrap;color:#947657}
 .v13-ingredient-card:hover:not(:disabled){border-color:#b99b77;background:#fbf5ed}.v13-ingredient-card:disabled{opacity:.62;cursor:not-allowed;background:#f7f1e9}
 .v13-selected-editor{border:1px solid #e9dfd3;border-radius:11px;padding:14px;background:#fffdf9;margin-top:12px}
 .v13-selected-heading{display:flex;align-items:center;gap:11px;margin-bottom:13px}.v13-selected-heading img,.v13-selected-heading .v13-ingredient-placeholder{width:52px;height:52px;object-fit:cover;border-radius:8px}.v13-selected-heading small,.v13-selected-heading b,.v13-selected-heading span{display:block}.v13-selected-heading small,.v13-selected-heading span{font-size:10px;color:#998776}.v13-selected-heading b{font-size:14px;color:#5b4634;margin:3px 0}
 .v13-selected-fields{display:grid;grid-template-columns:1fr 1fr;gap:12px}.v13-selected-editor>.primary-btn{margin-top:12px}
 .v13-purchase-summary{position:sticky;top:8px;max-height:70vh;overflow:auto}.v13-purchase-summary h4{font:600 17px 'Playfair Display';color:#594332;margin:16px 0 8px}
 .v13-purchase-lines{display:grid;gap:7px}.v13-purchase-line{display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #e9dfd3}
 .v13-purchase-line-main{display:flex;align-items:center;gap:8px;min-width:0}.v13-purchase-line-main img,.v13-purchase-line-main .v13-ingredient-placeholder{width:38px;height:38px;flex:0 0 38px;object-fit:cover;border-radius:7px}.v13-purchase-line-main b,.v13-purchase-line-main small{display:block}.v13-purchase-line-main b{font-size:11px}.v13-purchase-line-main small{font-size:10px;color:#9b8977;margin-top:2px}.v13-purchase-line-cost{font-size:11px;font-weight:700;white-space:nowrap;color:#604832}
 .v13-purchase-summary .bulk-purchase-total{margin-top:12px}.v13-purchase-summary .demo-note{line-height:1.55}
 @media(max-width:850px){#modal .modal.wide-modal .v13-purchase-layout{grid-template-columns:1fr}.v13-purchase-summary{position:static;max-height:none}.v13-ingredient-picker{grid-template-columns:1fr}}
 @media(max-width:520px){.v13-selected-fields{grid-template-columns:1fr}.v13-purchase-line{grid-template-columns:1fr auto}.v13-purchase-line .small-btn{grid-column:2}}
 `;
    document.head.append(st);
  }
  styleV13();
  setTimeout(init, 180);
  window.addEventListener('viva-update', () => {
    addFinanceExport();
    renderInventory();
  });
})();
