/* VIVA CAFÉ Demo 21 — ajustes finos de la mascota Fortu. Sin cambios operativos. */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const poses = {
    sit: 'assets/fortu-poses/sit.png',
    walkA: 'assets/fortu-poses/walk-a.png',
    walkB: 'assets/fortu-poses/walk-b.png',
    curious: 'assets/fortu-poses/curious.png',
    lie: 'assets/fortu-poses/lie.png',
    yawn: 'assets/fortu-poses/yawn.png',
    sleep: 'assets/fortu-poses/sleep.png',
    stretch: 'assets/fortu-poses/stretch.png',
    play: 'assets/fortu-poses/play.png',
  };
  Object.values(poses).forEach(src => {
    const i = new Image();
    i.src = src;
  });
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function startDashboardFortu() {
    const stage = $('#fortuMascot'),
      avatar = $('#fortuDashboardAvatar'),
      prop = $('#fortuPlayProp'),
      emote = $('#fortuEmote'),
      scene = $('#fortuProductScene');
    if (!stage || !avatar || stage.dataset.v21Started) return;
    stage.dataset.v21Started = '1';
    const all = ['idle', 'sniff', 'walk', 'play', 'stretch', 'lie', 'yawn', 'sleep', 'frappe'];
    const set = (state, pose, product, caption, icon, seconds) => {
      stage.classList.remove(...all.map(x => 'fortu-state-' + x));
      stage.classList.add('fortu-state-' + state);
      avatar.src = poses[pose] || poses.sit;
      avatar.alt = `Fortu: ${caption || state}`;
      if (prop) {
        prop.textContent = icon || '';
        prop.className =
          'fortu-play-prop' +
          (state === 'sleep'
            ? ' prop-sleep'
            : state === 'play'
              ? ' prop-waffle'
              : state === 'frappe'
                ? ' prop-frappe'
                : state === 'sniff'
                  ? ' prop-coffee'
                  : ' prop-paw');
      }
      if (emote) {
        emote.textContent = state === 'sleep' ? 'Zzz' : state === 'yawn' ? '☾' : state === 'play' ? '✦' : '♡';
        emote.classList.remove('emote-visible');
        void emote.offsetWidth;
        emote.classList.add('emote-visible');
      }
      if (scene) {
        scene.classList.remove('fortu-scene-in');
        const e = $('#fortuProductEmoji'),
          n = $('#fortuProductName'),
          c = $('#fortuProductCaption');
        if (e) e.textContent = product || '🐾';
        if (n) n.textContent = caption || 'Fortu';
        if (c)
          c.textContent =
            state === 'sleep'
              ? 'Un descanso merecido'
              : state === 'play'
                ? '¡Hora de jugar!'
                : state === 'frappe'
                  ? 'Una pausa dulce para Fortu'
                  : 'Fortu disfruta el momento';
        void scene.offsetWidth;
        scene.classList.add('fortu-scene-in');
      }
      return seconds;
    };
    const schedule = [
      ['idle', 'sit', '🐾', 'Fortu te saluda', '♡', 4200],
      ['sniff', 'curious', '☕', 'Café recién hecho', '☕', 3600],
      ['walk', 'walkA', '🐾', 'Un paseo por VIVA', '🐾', 4300],
      ['play', 'play', '🧇', 'Waffle de la casa', '🧇', 3900],
      ['stretch', 'stretch', '✧', '¡Qué estiramiento!', '✧', 2700],
      ['frappe', 'curious', '🥤', 'Frappé de moka', '🥤', 3700],
      ['lie', 'lie', '♡', 'Un momento de calma', '♡', 3600],
      ['yawn', 'yawn', 'Zzz', 'Un pequeño bostezo', 'Zzz', 2200],
      ['sleep', 'sleep', 'Zzz', 'Fortu se queda dormida', 'Zzz', 7200],
    ];
    let index = 0,
      walkTimer = null,
      cycleTimer = null,
      walkFrame = 0;
    function next() {
      if (walkTimer) {
        clearInterval(walkTimer);
        walkTimer = null;
      }
      const x = schedule[index];
      set(...x);
      if (x[0] === 'walk' && !reduced) {
        walkFrame = 0;
        walkTimer = setInterval(() => {
          avatar.src = walkFrame++ % 2 ? poses.walkA : poses.walkB;
        }, 560);
      }
      cycleTimer = setTimeout(() => {
        index = (index + 1) % schedule.length;
        next();
      }, x[5]);
    }
    next();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        clearTimeout(cycleTimer);
        clearInterval(walkTimer);
        walkTimer = null;
      } else if (!cycleTimer) {
        index = (index + 1) % schedule.length;
        next();
      }
    });
  }

  function startRewardsFortu() {
    const img = $('#fortuRewardsAvatar');
    if (!img || img.dataset.v21Started) return;
    img.dataset.v21Started = '1';
    const seq = [poses.sit, poses.curious, poses.play, poses.lie, poses.yawn, poses.sleep, poses.stretch];
    let i = 0;
    setInterval(() => {
      if (document.hidden) return;
      img.src = seq[i++ % seq.length];
    }, 3600);
  }

  function startOrdersFortu() {
    const track = $('#ordersFortuTrack'),
      actor = $('#ordersFortuActor'),
      img = $('#ordersFortuAvatar'),
      bubble = $('#ordersFortuBubble'),
      prop = $('#ordersFortuProp'),
      orders = $('#orders');
    if (!track || !actor || !img || track.dataset.v21Started) return;
    track.dataset.v21Started = '1';
    const WALK_MS = 14500,
      FRAME_MS = 560;
    let running = false,
      cycleTimer = null,
      walkTimer = null,
      frameTimer = null,
      rafId = null,
      frame = 0,
      resizeHandler = null;
    const maxLeft = () => Math.max(0, track.clientWidth - actor.offsetWidth - 8);
    const clearTimers = () => {
      if (cycleTimer) {
        clearTimeout(cycleTimer);
        cycleTimer = null;
      }
      if (walkTimer) {
        clearTimeout(walkTimer);
        walkTimer = null;
      }
      if (frameTimer) {
        clearInterval(frameTimer);
        frameTimer = null;
      }
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    const setPose = (pose, msg, emote) => {
      actor.dataset.pose = pose;
      img.alt = `Fortu ${pose === 'sleep' ? 'durmiendo' : pose === 'yawn' ? 'bostezando' : pose === 'sit' ? 'sentada' : pose === 'lie' ? 'echada' : pose.startsWith('walk') ? 'caminando' : 'jugando'}`;
      img.src = poses[pose] || poses.sit;
      if (bubble) bubble.textContent = msg || '';
      if (prop) prop.textContent = emote || '';
    };
    const wait = (fn, ms) => {
      cycleTimer = setTimeout(() => {
        cycleTimer = null;
        if (running) fn();
      }, ms);
    };
    const placeBubble = () => {
      if (!bubble) return;
      const w = track.clientWidth,
        bw = bubble.offsetWidth || 160,
        actorLeft = parseFloat(getComputedStyle(actor).left) || 0,
        actorCenter = actorLeft + actor.offsetWidth / 2;
      let desired = actorCenter - bw / 2;
      /* Al dormir, el globo se coloca a un costado para dejar visibles las Z del sprite. */
      if (actor.dataset.pose === 'sleep') {
        const rightSpace = w - (actorLeft + actor.offsetWidth),
          leftSpace = actorLeft;
        desired = rightSpace >= leftSpace ? actorLeft + actor.offsetWidth + 7 : actorLeft - bw - 7;
      }
      const left = Math.max(5, Math.min(w - bw - 5, desired));
      bubble.style.left = `${left}px`;
      bubble.classList.toggle('bubble-sleep', actor.dataset.pose === 'sleep');
    };
    const followBubble = () => {
      placeBubble();
      if (running) rafId = requestAnimationFrame(followBubble);
    };
    function walk(toRight, done) {
      if (!running) return;
      actor.dataset.direction = toRight ? 'right' : 'left';
      actor.dataset.edge = toRight ? 'start' : 'end';
      frame = 0;
      setPose('walkA', toRight ? '¡Voy hacia Nuevo pedido!' : '¡Vuelvo junto a Pedidos en curso!', '🐾');
      if (frameTimer) clearInterval(frameTimer);
      if (!reduced)
        frameTimer = setInterval(() => {
          if (!running) return;
          img.src = frame++ % 2 ? poses.walkA : poses.walkB;
          actor.dataset.pose = frame % 2 ? 'walkA' : 'walkB';
        }, FRAME_MS);
      actor.style.transition = 'none';
      actor.style.left = (toRight ? 0 : maxLeft()) + 'px';
      void actor.offsetWidth;
      actor.style.transition = reduced ? 'none' : `left ${WALK_MS}ms linear`;
      const target = toRight ? maxLeft() : 0;
      requestAnimationFrame(() => {
        if (!running) return;
        actor.style.left = target + 'px';
      });
      if (rafId) cancelAnimationFrame(rafId);
      followBubble();
      walkTimer = setTimeout(
        () => {
          walkTimer = null;
          if (frameTimer) {
            clearInterval(frameTimer);
            frameTimer = null;
          }
          if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
          placeBubble();
          done?.();
        },
        reduced ? 50 : WALK_MS + 180,
      );
    }
    function loop() {
      if (!running || !orders?.classList.contains('active')) return;
      actor.style.left = '0px';
      actor.dataset.direction = 'right';
      walk(true, () => {
        setPose('sit', '¡Llegué hasta Nuevo pedido!', '♡');
        wait(() => {
          setPose('lie', 'Me voy a echar un ratito…', '♡');
          wait(() => {
            setPose('yawn', '¡Qué sueño tengo!', '☾');
            wait(() => {
              setPose('sleep', 'Me quedo dormida un ratito…', '');
              wait(() => {
                setPose('stretch', '¡A despertar!', '✧');
                wait(
                  () =>
                    walk(false, () => {
                      setPose('sit', 'De vuelta a revisar los pedidos', '🐾');
                      wait(loop, 2600);
                    }),
                  2600,
                );
              }, 6200);
            }, 2500);
          }, 4300);
        }, 2300);
      });
    }
    function start() {
      if (running || !orders?.classList.contains('active')) return;
      running = true;
      actor.style.left = '0px';
      actor.dataset.direction = 'right';
      loop();
    }
    function stop() {
      if (!running) return;
      running = false;
      clearTimers();
      actor.style.transition = 'none';
      actor.style.left = '0px';
      actor.dataset.direction = 'right';
      setPose('sit', 'Fortu está esperando para ayudar', '🐾');
      placeBubble();
    }
    const check = () => {
      if (document.hidden || !orders?.classList.contains('active')) stop();
      else start();
    };
    const obs = new MutationObserver(check);
    if (orders) obs.observe(orders, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', check);
    resizeHandler = () => {
      if (!running) return;
      const nearEnd = actor.dataset.direction === 'left';
      actor.style.transition = 'none';
      actor.style.left = (nearEnd ? maxLeft() : 0) + 'px';
      placeBubble();
    };
    window.addEventListener('resize', resizeHandler);
    check();
  }

  function startDisplayFortu() {
    const img = $('#displayFortuCat');
    if (!img || img.dataset.v21Started) return;
    img.dataset.v21Started = '1';
    const seq = [poses.sit, poses.curious, poses.play, poses.stretch, poses.lie, poses.yawn, poses.sleep];
    let i = 0;
    setInterval(() => {
      if (!document.hidden) img.src = seq[i++ % seq.length];
    }, 3800);
  }
  function init() {
    startDashboardFortu();
    startRewardsFortu();
    startOrdersFortu();
    startDisplayFortu();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
