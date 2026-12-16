/* VIVA CAFÉ Demo 20 — reloj local y saludos por franja horaria. */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const timeGreeting = () => {
    const h = new Date().getHours();
    if (h >= 8 && h < 12) return 'Buenos días';
    if (h >= 12 && h < 18) return 'Buenas tardes';
    if (h >= 18 && h < 24) return 'Buenas noches';
    return '¡Hola!';
  };
  const greetingIcon = () => {
    const h = new Date().getHours();
    return h >= 8 && h < 12 ? '☀' : h >= 12 && h < 18 ? '☼' : h >= 18 ? '☾' : '✧';
  };
  window.greeting = timeGreeting;
  const update = () => {
    const now = new Date(),
      clock = $('#v19LiveClock');
    if (clock) {
      clock.textContent = [now.getHours(), now.getMinutes(), now.getSeconds()]
        .map(x => String(x).padStart(2, '0'))
        .join(':');
      clock.dateTime = now.toISOString();
    }
    if ($('#dashboard')?.classList.contains('active')) {
      const title = $('#pageTitle');
      if (title)
        title.innerHTML = `${timeGreeting()} <span class="v19-greeting-icon">${greetingIcon()}</span>`;
    }
  };
  const base = window.showView;
  if (typeof base === 'function' && !window.__v20ClockShowView) {
    window.showView = function (id, ...args) {
      const result = base.call(this, id, ...args);
      update();
      return result;
    };
    window.__v20ClockShowView = true;
  }
  const init = () => {
    update();
    window.setInterval(update, 1000);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
