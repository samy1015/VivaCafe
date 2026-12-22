/* VIVA CAFÉ · Sección «WhatsApp» del panel (Gerente y Supervisor).
   - Chats del bot: quién escribió, quién pidió hablar con una persona y la conversación.
   - Responder (solo dentro de las 24 horas desde su último mensaje: así no cuesta).
   - Mensajes enviados en el mes y límite. El Gerente guarda los ajustes.
   Todo pasa por las funciones de supabase/whatsapp.sql. */
(() => {
  'use strict';
  const db = window.VivaDB;
  const me = db?.user;
  if (!me || !['gerente', 'supervisor'].includes(me.role)) return;

  const $ = s => document.querySelector(s);
  const esc = s =>
    String(s ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const notify = m => (window.notify ? window.notify(m) : null);
  const LIST_MS = 15000,
    OPEN_MS = 5000;
  const phone = t =>
    String(t).startsWith('51') && t.length === 11 ? t.slice(2).replace(/(\d{3})(?=\d)/g, '$1 ') : '+' + t;
  const hour = t => {
    const d = new Date(t),
      today = d.toDateString() === new Date().toDateString();
    return today
      ? d.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('es-PE', { day: 'numeric', month: 'short' }) +
          ' ' +
          d.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
  };
  const linkify = s =>
    esc(s)
      .replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`)
      .replace(/\n/g, '<br>');

  let data = null, // { chats, enviados, ajustes }
    open = null, // teléfono de la conversación abierta
    messages = [],
    missing = false,
    listTimer = null,
    openTimer = null,
    waiting = 0; // chats que esperan a una persona (para el sonido)

  // ---------- Menú lateral y sección ----------
  const nav = document.createElement('button');
  nav.className = 'nav-item';
  nav.id = 'waNav';
  nav.dataset.view = 'whatsapp';
  nav.innerHTML = '<span>✆</span> WhatsApp <i class="nav-count" id="waBadge" hidden>0</i>';
  ($('.nav-item[data-view="customers"]') || $('.nav-item[data-view="orders"]'))?.after(nav);

  const section = document.createElement('section');
  section.className = 'view';
  section.id = 'whatsapp';
  section.innerHTML = `<div class="section-heading"><div><span class="kicker">BOT Y CHAT</span><h3>WhatsApp</h3></div>${me.role === 'gerente' ? '<button class="small-btn" id="waSettingsBtn">Ajustes</button>' : ''}</div>
    <div id="waTop"></div>
    <div class="wa-layout" id="waLayout"><div class="panel wa-list" id="waList"><p class="wa-empty">Cargando…</p></div><div class="panel wa-chat" id="waChat"><p class="wa-empty">Elige un chat.</p></div></div>`;
  const lastView = [...document.querySelectorAll('main .view')].pop();
  (lastView || $('main'))?.after(section);

  const active = () => section.classList.contains('active');
  nav.addEventListener('click', () => {
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v === section));
    document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n === nav));
    const title = $('#pageTitle');
    if (title) title.textContent = 'WhatsApp';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    load();
  });
  document.addEventListener('click', e => {
    const other = e.target.closest('.nav-item[data-view]');
    if (other && other !== nav) {
      nav.classList.remove('active');
      section.classList.remove('active');
      stopOpen();
    }
  });

  // ---------- Datos ----------
  async function load() {
    if (missing) return render();
    try {
      data = await db.rpc('viva_wa_chats');
    } catch (err) {
      if (err.status === 404) missing = true;
      else if (active()) notify('WhatsApp: ' + err.message);
      return render();
    }
    const now = data.chats.filter(c => c.humano && c.no_leidos > 0).length;
    if (now > waiting) chime();
    waiting = now;
    const badge = $('#waBadge');
    badge.hidden = !now;
    badge.textContent = now;
    if (active()) render();
  }

  async function loadOpen() {
    if (!open) return;
    try {
      const rows = await db.rpc('viva_wa_conversacion', { p_tel: open });
      const changed = JSON.stringify(rows) !== JSON.stringify(messages);
      messages = rows || [];
      if (changed) renderChat(true);
    } catch (err) {
      notify(err.message);
    }
  }
  function stopOpen() {
    clearInterval(openTimer);
    openTimer = null;
  }

  function chime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator(),
        g = ctx.createGain();
      o.frequency.value = 660;
      g.gain.setValueAtTime(0.2, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.5);
      setTimeout(() => ctx.close(), 800);
    } catch {
      /* sin sonido */
    }
  }

  // ---------- Pantalla ----------
  function render() {
    if (missing) {
      $('#waTop').innerHTML =
        '<p class="wa-note warn">Falta ejecutar <b>supabase/whatsapp.sql</b> en Supabase. La guía está en <b>docs/guia-whatsapp.md</b>.</p>';
      $('#waLayout').hidden = true;
      return;
    }
    if (!data) return;
    $('#waLayout').hidden = false;
    const a = data.ajustes || {},
      pct = Math.min(100, Math.round((data.enviados / (a.limite || 1000)) * 100));
    $('#waTop').innerHTML = `${
      a.listo
        ? ''
        : `<p class="wa-note warn">${me.role === 'gerente' ? 'Toca <b>Ajustes</b> y guarda una vez para conectar el bot con esta web.' : 'Falta que el Gerente guarde los ajustes de WhatsApp.'}</p>`
    }<div class="panel wa-meter"><div><b>${data.enviados}</b> de ${a.limite || 1000} mensajes enviados este mes</div><div class="wa-bar"><i style="width:${pct}%" class="${pct >= 90 ? 'full' : ''}"></i></div><small>Al llegar al límite, el bot deja de enviar hasta el próximo mes.</small></div>`;
    renderList();
    renderChat();
  }

  function renderList() {
    const chats = data?.chats || [];
    $('#waList').innerHTML = chats.length
      ? chats
          .map(
            c => `<button type="button" class="wa-item ${c.telefono === open ? 'on' : ''}" data-chat="${esc(c.telefono)}">
          <span class="wa-name">${esc(c.nombre || phone(c.telefono))}${c.no_leidos ? `<i class="wa-unread">${c.no_leidos}</i>` : ''}</span>
          <small class="wa-prev">${c.previa ? (c.previa.entrante ? '' : 'Tú: ') + esc(c.previa.texto) : ''}</small>
          <span class="wa-tags">${c.humano ? '<em class="wa-tag need">Quiere hablar con una persona</em>' : ''}${c.ventana ? '' : '<em class="wa-tag off">Más de 24 h</em>'}<small>${c.ultimo ? hour(c.ultimo) : ''}</small></span>
        </button>`,
          )
          .join('')
      : '<p class="wa-empty">Todavía nadie escribió al bot.</p>';
  }

  function renderChat(keepDraft = false) {
    const box = $('#waChat'),
      c = data?.chats.find(x => x.telefono === open);
    $('#waLayout').classList.toggle('chat-open', !!c);
    if (!c) {
      box.innerHTML = '<p class="wa-empty">Elige un chat.</p>';
      return;
    }
    const draft = keepDraft ? $('#waText')?.value || '' : '';
    const body = messages
      .map(m => {
        const out = !m.entrante,
          who = out
            ? m.autor === 'bot'
              ? 'Bot'
              : m.autor === 'aviso'
                ? 'Aviso del pedido'
                : m.autor || ''
            : '',
          status = out
            ? {
                pendiente: 'En cola',
                enviando: 'Enviando…',
                enviado: '✓ Enviado',
                omitido: 'No enviado',
                error: 'Error',
              }[m.estado] || ''
            : '';
        const b = m.botones,
          buttons = Array.isArray(b)
            ? `<div class="wa-btns">${b.map(o => `<span>${esc(o.titulo)}</span>`).join('')}</div>`
            : b?.opciones
              ? `<div class="wa-btns wa-list"><span>☰ ${esc(b.lista)}</span>${b.opciones.map(o => `<small>${esc(o.titulo)}</small>`).join('')}</div>`
              : '';
        return `<div class="wa-msg ${out ? 'out' : 'in'}"><div class="wa-bubble">${linkify(m.texto)}${buttons}</div><small>${esc(who)}${who ? ' · ' : ''}${hour(m.creado)}${status ? ' · ' + status : ''}${m.motivo ? ` — ${esc(m.motivo)}` : ''}</small></div>`;
      })
      .join('');
    box.innerHTML = `<div class="wa-head"><button type="button" class="small-btn wa-back" data-back aria-label="Volver a la lista">←</button>
        <div><b>${esc(c.nombre || phone(c.telefono))}</b><small>${esc(phone(c.telefono))}</small></div>
        ${
          c.humano
            ? '<button type="button" class="small-btn" data-bot="1">Devolver al bot</button>'
            : '<button type="button" class="small-btn" data-human="1">Atender yo</button>'
        }</div>
      <div class="wa-msgs" id="waMsgs">${body || '<p class="wa-empty">Sin mensajes.</p>'}</div>
      ${
        c.ventana
          ? `<form class="wa-send" id="waSend"><textarea id="waText" rows="2" maxlength="1000" placeholder="Escribe tu respuesta…">${esc(draft)}</textarea><button class="primary-btn" type="submit">Enviar</button></form>${c.humano ? '' : '<p class="wa-note">El bot sigue respondiendo a este cliente. Toca «Atender yo» para que se calle mientras hablas con él.</p>'}`
          : '<p class="wa-note">Pasaron más de 24 horas desde su último mensaje. WhatsApp solo deja responder gratis dentro de ese plazo: podrás escribirle cuando vuelva a escribir.</p>'
      }`;
    const list = $('#waMsgs');
    list.scrollTop = list.scrollHeight;
  }

  section.addEventListener('click', async e => {
    const item = e.target.closest('[data-chat]');
    if (item) {
      open = item.dataset.chat;
      messages = [];
      renderList();
      renderChat();
      await loadOpen();
      load();
      stopOpen();
      openTimer = setInterval(() => active() && loadOpen(), OPEN_MS);
      return;
    }
    if (e.target.closest('[data-back]')) {
      open = null;
      stopOpen();
      renderList();
      renderChat();
      return;
    }
    const human = e.target.closest('[data-human]'),
      bot = e.target.closest('[data-bot]');
    if (human || bot) {
      try {
        await db.rpc('viva_wa_atender', { p_tel: open, p_humano: !!human });
        notify(
          human
            ? 'Listo: el bot no responderá a este cliente mientras lo atiendes.'
            : 'El bot vuelve a responder.',
        );
        await load();
      } catch (err) {
        notify(err.message);
      }
    }
  });

  section.addEventListener('submit', async e => {
    if (e.target.id !== 'waSend') return;
    e.preventDefault();
    const input = $('#waText'),
      text = input.value.trim(),
      btn = e.target.querySelector('button');
    if (!text) return;
    btn.disabled = true;
    try {
      await db.rpc('viva_wa_responder', { p_tel: open, p_texto: text });
      input.value = '';
      await loadOpen();
      load();
    } catch (err) {
      notify(err.message);
    } finally {
      btn.disabled = false;
    }
  });
  section.addEventListener('keydown', e => {
    if (e.target.id === 'waText' && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      e.target.form.requestSubmit();
    }
  });

  // ---------- Ajustes (solo Gerente) ----------
  function openSettings() {
    const a = data?.ajustes || {},
      cfg = window.VIVA_DB_CONFIG || {},
      sitio = new URL('.', location.href).href,
      funcionUrl = String(cfg.url || '').replace(/\/+$/, '') + '/functions/v1/whatsapp';
    window.openForm(
      'Ajustes de WhatsApp',
      `<div class="web-link-modal">
        <section><h4>Número del bot</h4><p>Con código de país, sin espacios. Se usa en el botón «Recibir avisos por WhatsApp» de la página del pedido.</p>
          <label>Número<input id="waNum" inputmode="tel" maxlength="20" placeholder="51987654321" value="${esc(a.numero || '')}"></label></section>
        <section><h4>Límite de mensajes al mes</h4><p>Meta da 1000 mensajes de servicio gratis al mes por número. Al llegar a este número, el bot deja de enviar.</p>
          <label>Límite<input id="waLimit" type="number" min="1" max="1000" step="1" value="${esc(a.limite || 1000)}"></label></section>
        <section><h4>Conexión</h4><p>Se guardan solos:</p><p>Web: <b>${esc(sitio)}</b><br>Función: <b>${esc(funcionUrl)}</b></p>
          <p>Guarda estos ajustes desde la web publicada (la que usan los clientes), no desde tu computadora.</p></section>
      </div>`,
      'Guardar',
      async () => {
        if (/^(localhost|127\.|192\.168\.|10\.)/.test(location.hostname) || location.protocol === 'file:')
          return notify(
            'Abre el panel desde la web publicada para guardar: los enlaces del bot usarán esa dirección.',
          );
        try {
          await db.rpc('viva_wa_guardar_ajustes', {
            p: { sitio, funcionUrl, numero: $('#waNum').value, limite: $('#waLimit').value },
          });
          window.closeModal?.();
          notify('Ajustes de WhatsApp guardados.');
          load();
        } catch (err) {
          notify(err.message);
        }
      },
    );
  }
  $('#waSettingsBtn')?.addEventListener('click', openSettings);

  // ---------- Inicio ----------
  load();
  listTimer = setInterval(() => !missing && !document.hidden && load(), LIST_MS);
})();
