/* VIVA CAFÉ — usuario con sesión y sección «Usuarios» (solo Gerente).
 * Muestra quién está conectado y su rango, permite cambiar la propia contraseña y cerrar
 * sesión. El Gerente crea usuarios, cambia su rango y los activa o desactiva.
 * Los datos de usuarios viven en Supabase (tabla viva_users), fuera de los datos del café.
 */
(() => {
  'use strict';
  const db = window.VivaDB;
  const me = db?.user;
  if (!me) return; // sin sesión (no debería pasar: db.js pide iniciar sesión antes)

  const $ = s => document.querySelector(s);
  const esc = s =>
    String(s ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const say = msg => (window.notify ? window.notify(msg) : alert(msg));
  const initials = name =>
    String(name || '?')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(w => w[0])
      .join('')
      .toUpperCase();
  const roleOptions = selected =>
    Object.entries(db.users.roles)
      .map(([v, label]) => `<option value="${v}" ${v === selected ? 'selected' : ''}>${label}</option>`)
      .join('');

  // ---------- Usuario conectado (menú lateral y barra superior) ----------
  const chip = $('.sidebar-bottom .user-chip');
  if (chip) {
    chip.querySelector('.avatar').textContent = initials(me.name);
    chip.querySelector('b').textContent = me.name;
    chip.querySelector('small').textContent = me.roleLabel;
    const dots = chip.querySelector('.dots');
    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'dots user-menu-btn';
    menuBtn.title = 'Opciones de la cuenta';
    menuBtn.textContent = '···';
    dots?.replaceWith(menuBtn);
    const menu = document.createElement('div');
    menu.className = 'user-menu';
    menu.innerHTML =
      '<button type="button" data-act="password">Cambiar mi contraseña</button><button type="button" data-act="logout">Cerrar sesión</button>';
    chip.append(menu);
    chip.addEventListener('click', e => {
      e.stopPropagation();
      const act = e.target.closest('[data-act]')?.dataset.act;
      menu.classList.toggle('open', !act && !menu.classList.contains('open'));
      if (act === 'logout') db.logout();
      if (act === 'password') passwordForm();
    });
    document.addEventListener('click', () => menu.classList.remove('open'));
  }
  const topAvatar = $('.top-avatar');
  if (topAvatar) {
    topAvatar.textContent = initials(me.name);
    topAvatar.title = `${me.name} · ${me.roleLabel}`;
  }

  function passwordForm() {
    window.openForm(
      'Cambiar mi contraseña',
      '<label>Nueva contraseña<input id="myNewPass" type="password" autocomplete="new-password" minlength="6"></label><label>Repite la contraseña<input id="myNewPass2" type="password" autocomplete="new-password"></label>',
      'Guardar contraseña',
      async box => {
        const a = box.querySelector('#myNewPass').value,
          b = box.querySelector('#myNewPass2').value;
        if (a !== b) return say('Las contraseñas no coinciden.');
        try {
          await db.users.changeMyPassword(a);
          window.closeModal?.();
          say('Contraseña actualizada.');
        } catch (err) {
          say(err.message);
        }
      },
    );
  }

  // ---------- Sección «Usuarios» (solo Gerente) ----------
  if (me.role !== 'gerente') return;

  const nav = document.createElement('button');
  nav.className = 'nav-item';
  nav.id = 'usersNav';
  nav.dataset.view = 'users';
  nav.innerHTML = '<span>◉</span> Usuarios';
  const label = document.createElement('div');
  label.className = 'nav-label spaced';
  label.textContent = 'ADMINISTRACIÓN';
  const screensLabel = [...document.querySelectorAll('.sidebar .nav-label')].find(l =>
    /PANTALLAS/.test(l.textContent),
  );
  if (screensLabel) screensLabel.before(label, nav);
  else $('.sidebar-bottom')?.before(label, nav);

  const section = document.createElement('section');
  section.className = 'view';
  section.id = 'users';
  section.innerHTML = `<div class="section-heading"><div><span class="kicker">ACCESO AL PANEL</span><h3>Usuarios</h3></div><button class="primary-btn" id="addUserBtn">＋ Nuevo usuario</button></div>
    <div class="panel table-panel"><table><thead><tr><th>Nombre</th><th>Usuario</th><th>Rango</th><th>Estado</th><th>Acciones</th></tr></thead><tbody id="userRows"><tr><td colspan="5">Cargando usuarios…</td></tr></tbody></table></div>
    <p class="demo-note">Cada persona entra con su usuario y contraseña. Un usuario desactivado ya no puede entrar ni ver los datos.</p>`;
  const lastView = [...document.querySelectorAll('main .view')].pop();
  (lastView || $('main')).after(section);

  nav.addEventListener('click', () => {
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v === section));
    document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n === nav));
    $('#pageTitle').textContent = 'Usuarios';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    render();
  });
  // Al ir a otra sección, «Usuarios» deja de verse activo.
  document.addEventListener('click', e => {
    const other = e.target.closest('.nav-item[data-view]');
    if (other && other !== nav) {
      nav.classList.remove('active');
      section.classList.remove('active');
    }
  });

  async function render() {
    const rows = $('#userRows');
    try {
      const list = await db.users.list();
      rows.innerHTML =
        list
          .map(u => {
            const self = u.id === me.id;
            return `<tr class="${u.active ? '' : 'user-inactive'}"><td><b>${esc(u.name)}</b>${self ? '<small>Tú</small>' : ''}</td><td>${esc(u.username)}</td><td><select data-user-role="${u.id}" ${self ? 'disabled title="No puedes cambiar tu propio rango"' : ''}>${roleOptions(u.role)}</select></td><td><span class="pill ${u.active ? 'ready' : 'cancelled'}">${u.active ? 'Activo' : 'Desactivado'}</span></td><td>${self ? '' : `<button class="small-btn ${u.active ? 'danger' : ''}" data-user-toggle="${u.id}" data-active="${u.active}">${u.active ? 'Desactivar' : 'Activar'}</button>`}</td></tr>`;
          })
          .join('') || '<tr><td colspan="5">Aún no hay usuarios.</td></tr>';
    } catch (err) {
      rows.innerHTML = `<tr><td colspan="5">No se pudo cargar la lista: ${esc(err.message)}</td></tr>`;
    }
  }
  section.addEventListener('change', async e => {
    const sel = e.target.closest('[data-user-role]');
    if (!sel) return;
    try {
      await db.users.update(sel.dataset.userRole, { role: sel.value });
      say(`Rango actualizado a ${db.users.roles[sel.value]}.`);
    } catch (err) {
      say(err.message);
    }
    render();
  });
  section.addEventListener('click', async e => {
    const btn = e.target.closest('[data-user-toggle]');
    if (!btn) return;
    const activate = btn.dataset.active !== 'true';
    if (!activate && !confirm('¿Desactivar este usuario? Ya no podrá entrar al panel.')) return;
    try {
      await db.users.update(btn.dataset.userToggle, { active: activate });
      say(activate ? 'Usuario activado.' : 'Usuario desactivado.');
    } catch (err) {
      say(err.message);
    }
    render();
  });

  $('#addUserBtn').addEventListener('click', () =>
    window.openForm(
      'Nuevo usuario',
      `<label>Nombre completo<input id="nuName" placeholder="Ej. Karla Vásquez"></label><label>Usuario (para iniciar sesión)<input id="nuUser" autocapitalize="none" spellcheck="false" placeholder="Ej. karla"></label><label>Rango<select id="nuRole">${roleOptions('vendedor')}</select></label><label>Contraseña inicial<input id="nuPass" type="text" autocomplete="off" placeholder="Mínimo 6 caracteres"></label><p class="demo-note">Entrégale el usuario y la contraseña a la persona. Luego puede cambiarla desde su cuenta.</p>`,
      'Crear usuario',
      async box => {
        const btn = box.querySelector('.dynamic-form-actions button');
        if (btn.disabled) return;
        btn.disabled = true;
        try {
          const r = await db.users.create({
            name: box.querySelector('#nuName').value,
            username: box.querySelector('#nuUser').value,
            role: box.querySelector('#nuRole').value,
            password: box.querySelector('#nuPass').value,
          });
          window.closeModal?.();
          say(
            r.needsConfirm
              ? 'Usuario creado, pero Supabase pide confirmar el correo: desactiva «Confirm email» para que pueda entrar.'
              : 'Usuario creado.',
          );
          render();
        } catch (err) {
          say(err.message);
        } finally {
          btn.disabled = false;
        }
      },
    ),
  );
})();
