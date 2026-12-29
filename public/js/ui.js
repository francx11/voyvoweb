/* Voy Volando — cromo compartido de la cabecera: modo oscuro y menú móvil.
 *
 * Vive aparte de main.js porque lo cargan dos tipos de página muy distintos:
 * la portada, que además pinta la carta desde /api, y las páginas estáticas
 * (/carta/, /contacto/), que no tienen contenido dinámico pero sí la misma
 * barra de navegación. Con un solo fichero las dos se comportan igual —
 * mismo botón de tema, mismo hamburguesa — sin duplicar la lógica.
 *
 * No toca contenido: si esto no carga, la página sigue siendo legible y los
 * enlaces siguen funcionando.
 */
(function () {
  'use strict';

  var root = document.documentElement;

  /* Posición al recargar. Safari restaura el scroll antes de que main.js
     pinte la carta y las ofertas (llegan por fetch y meten ~10 000 px por
     encima), así que al recargar a media página te dejaba casi al final.
     Se restaura a mano, cuando la altura de la página deja de crecer. */
  if ('scrollRestoration' in history) {
    history.scrollRestoration = 'manual';
    var scrollKey = 'vv-scroll:' + location.pathname;
    var jumpTo = function (y) {
      var prev = root.style.scrollBehavior;
      root.style.scrollBehavior = 'auto';
      window.scrollTo(0, y);
      root.style.scrollBehavior = prev;
    };
    // Espera a que el alto se quede quieto (3 lecturas iguales, máx. 3 s).
    var whenSettled = function (fn) {
      var last = -1;
      var same = 0;
      var tries = 0;
      var timer = setInterval(function () {
        var h = root.scrollHeight;
        same = h === last ? same + 1 : 0;
        last = h;
        if (same >= 3 || ++tries > 30) {
          clearInterval(timer);
          fn();
        }
      }, 100);
    };
    window.addEventListener('pagehide', function () {
      try { sessionStorage.setItem(scrollKey, String(Math.round(window.scrollY))); } catch (e) { /* modo privado */ }
    });
    window.addEventListener('load', function () {
      var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      var saved = null;
      try { saved = sessionStorage.getItem(scrollKey); } catch (e) { /* modo privado */ }
      var restoring = nav && (nav.type === 'reload' || nav.type === 'back_forward') && saved !== null;
      // Para recolocar hacen falta los altos reales, no los estimados de
      // content-visibility (ver «Rendimiento» en main.css).
      if (restoring || location.hash.length > 1) root.classList.add('cv-off');
      // Si el visitante ya se ha puesto a mover la página, no se le quita.
      var moved = false;
      ['wheel', 'touchmove', 'keydown'].forEach(function (type) {
        window.addEventListener(type, function () { moved = true; }, { once: true, passive: true });
      });
      if (restoring) {
        whenSettled(function () { if (!moved) jumpTo(Number(saved) || 0); });
      } else if (location.hash.length > 1) {
        // Ancla (/#offers, /#story…): el navegador saltó antes de pintarse
        // la carta; se recoloca cuando el contenido ya está.
        whenSettled(function () {
          var target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
          if (target && !moved) target.scrollIntoView();
        });
      }
    });
  }

  // Un ancla de la misma página (/#story, #offers): con los altos estimados de
  // content-visibility el salto se quedaba corto o largo.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href*="#"]');
    if (a && a.hash.length > 1 && a.pathname === location.pathname) root.classList.add('cv-off');
  }, true);

  /* ── Modo oscuro: sigue al sistema salvo que se fuerce a mano (localStorage) ── */
  var themeBtn = document.getElementById('theme-toggle');
  if (themeBtn) {
    var KEY = 'vv_theme';
    var saved = null;
    try { saved = localStorage.getItem(KEY); } catch (e) { /* storage blocked */ }
    if (saved === 'dark' || saved === 'light') {
      root.setAttribute('data-theme', saved);
      syncToggle(saved === 'dark');
    } else {
      syncToggle(window.matchMedia('(prefers-color-scheme: dark)').matches);
    }
    themeBtn.addEventListener('click', function () {
      var current = root.getAttribute('data-theme') ||
        (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      var next = current === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      syncToggle(next === 'dark');
      try { localStorage.setItem(KEY, next); } catch (e) { /* storage blocked */ }
    });
  }
  function syncToggle(isDark) {
    themeBtn.setAttribute('aria-pressed', String(isDark));
    themeBtn.setAttribute('aria-label', isDark ? 'Activar modo claro' : 'Activar modo oscuro');
  }

  /* ── Menú móvil accesible ───────────────────────────── */
  var navToggle = document.getElementById('nav-toggle');
  var nav = document.getElementById('site-nav');
  if (navToggle && nav) {
    navToggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      navToggle.setAttribute('aria-expanded', String(open));
    });
    var closeNav = function (refocus) {
      if (!nav.classList.contains('open')) return;
      nav.classList.remove('open');
      navToggle.setAttribute('aria-expanded', 'false');
      if (refocus) navToggle.focus();
    };
    nav.addEventListener('click', function (e) {
      if (e.target.tagName === 'A') closeNav(false);
    });
    // Escape y un toque fuera del menú también lo cierran.
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeNav(true);
    });
    document.addEventListener('click', function (e) {
      if (!nav.contains(e.target) && !navToggle.contains(e.target)) closeNav(false);
    });
  }

  /* ── Carrusel de fotos de platos ([data-carousel]) ──────
     Portada (lo pinta main.js después de cargar la carta) y /carta/ (viene en
     el HTML). Por delegación, así vale para los dos. La pista es una lista con
     scroll y snap: se pasa deslizando o con las flechas del teclado (tiene
     tabindex). Los botones avanzan una "página" (1, 2 o 4 fotos según el
     ancho). Nada se mueve solo.
     Accesibilidad: los botones usan aria-disabled (no disabled) para no perder
     el foco al llegar al final; el contador visible dice dónde estás y, tras
     pulsar un botón, una región aria-live lo anuncia una vez; los botones de
     nombre de las fotos que no se ven salen del orden del tabulador. */
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var announceFor = null;
  var announceTimer = 0;
  function carouselOf(el) {
    var box = el.closest('.dish-carousel');
    return box && box.querySelector('[data-carousel]');
  }
  // Qué fotos se ven: primera (desde 0), cuántas caben y cuánto mide un paso.
  function viewOf(track) {
    var slides = track.children;
    var n = slides.length;
    if (!n) return { n: 0, first: 0, per: 1, step: track.clientWidth };
    var gap = parseFloat(getComputedStyle(track).columnGap) || 0;
    var step = slides[0].getBoundingClientRect().width + gap;
    var per = Math.max(1, Math.round((track.clientWidth + gap) / step));
    var first = Math.min(n - 1, Math.max(0, Math.round(track.scrollLeft / step)));
    return { n: n, first: first, per: per, last: Math.min(n, first + per), step: step };
  }
  function rangeText(v) {
    return v.last - v.first <= 1 ? (v.first + 1) + ' de ' + v.n : (v.first + 1) + '–' + v.last + ' de ' + v.n;
  }
  function setDisabled(btn, off) {
    if (btn) btn.setAttribute('aria-disabled', String(off));
  }
  function syncCarousel(track) {
    var box = track.closest('.dish-carousel');
    if (!box) return;
    var v = viewOf(track);
    var max = track.scrollWidth - track.clientWidth - 8;
    setDisabled(box.querySelector('[data-carousel-prev]'), track.scrollLeft <= 8);
    setDisabled(box.querySelector('[data-carousel-next]'), track.scrollLeft >= max);
    // Sin nada que pasar (pocas fotos en pantalla ancha), los botones sobran.
    box.classList.toggle('dish-carousel--static', max <= 0);
    var count = box.querySelector('[data-carousel-count]');
    if (count) count.textContent = rangeText(v);
    for (var i = 0; i < v.n; i++) {
      var b = track.children[i].querySelector('button');
      if (b) b.tabIndex = i >= v.first && i < v.last ? 0 : -1;
    }
    if (announceFor === track) {
      clearTimeout(announceTimer);
      announceTimer = setTimeout(function () { announce(track); }, 300);
    }
  }
  function announce(track, text) {
    announceFor = null;
    var status = track.closest('.dish-carousel').querySelector('[data-carousel-status]');
    if (!status) return;
    var v = viewOf(track);
    var name = track.children[v.first] && track.children[v.first].querySelector('.dish-carousel-name');
    status.textContent = text || (v.last - v.first <= 1 && name
      ? 'Foto ' + rangeText(v) + ': ' + name.textContent
      : 'Fotos ' + rangeText(v).replace('–', ' a '));
  }
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-carousel-prev], [data-carousel-next]');
    if (!btn) return;
    var track = carouselOf(btn);
    if (!track) return;
    var next = btn.hasAttribute('data-carousel-next');
    if (btn.getAttribute('aria-disabled') === 'true') {
      announce(track, next ? 'Ya estás en la última foto.' : 'Ya estás en la primera foto.');
      return;
    }
    var v = viewOf(track);
    announceFor = track;
    track.scrollBy({
      left: (next ? 1 : -1) * v.per * v.step,
      behavior: reduceMotion.matches ? 'auto' : 'smooth',
    });
  });
  // scroll no burbujea: se escucha en captura para las pistas que aún no existen.
  document.addEventListener('scroll', function (e) {
    if (e.target.matches && e.target.matches('[data-carousel]')) syncCarousel(e.target);
  }, true);
  function syncAll() {
    document.querySelectorAll('[data-carousel]').forEach(syncCarousel);
  }
  window.addEventListener('resize', syncAll);
  if ('MutationObserver' in window) {
    new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        if (records[i].target.id === 'dish-carousel') { syncAll(); return; }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }
  window.addEventListener('load', syncAll);
  syncAll();

  /* ── Índice de categorías de /carta/ (.carta-nav) ──────
     Los enlaces funcionan solos (anclas). Esto solo añade dos cosas: la altura
     real de la cabecera en --header-h, para que el índice se pegue justo
     debajo, y marcar con aria-current la categoría que se está leyendo,
     deslizando la fila para que su píldora quede a la vista. */
  var header = document.querySelector('.site-header');
  function syncHeaderHeight() {
    if (header) document.documentElement.style.setProperty('--header-h', header.offsetHeight + 'px');
  }
  syncHeaderHeight();
  window.addEventListener('resize', syncHeaderHeight);

  var cartaNav = document.querySelector('.carta-nav');
  if (cartaNav && 'IntersectionObserver' in window) {
    var pills = {};
    cartaNav.querySelectorAll('a[href^="#"]').forEach(function (a) {
      pills[a.getAttribute('href').slice(1)] = a;
    });
    var current = null;
    var mark = function (id) {
      if (id === current || !pills[id]) return;
      if (current && pills[current]) pills[current].removeAttribute('aria-current');
      current = id;
      var pill = pills[id];
      pill.setAttribute('aria-current', 'true');
      var list = pill.parentNode.parentNode;
      if (list.scrollWidth > list.clientWidth) {
        var offset = pill.getBoundingClientRect().left - list.getBoundingClientRect().left;
        list.scrollTo({ left: list.scrollLeft + offset - (list.clientWidth - pill.offsetWidth) / 2, behavior: 'smooth' });
      }
    };
    // Una sección «se está leyendo» cuando cruza la franja alta de la pantalla.
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) mark(entry.target.getAttribute('aria-labelledby'));
      });
    }, { rootMargin: '-25% 0px -70% 0px' });
    document.querySelectorAll('.carta-group[aria-labelledby]').forEach(function (s) { io.observe(s); });
  }

  /* Vídeos de ambiente (fondo del hero de la portada): sin autoplay en el
     HTML. El fichero va a su resolución original, así que lo que se cuida es
     cuándo se descarga: después de cargar la página (no compite con el póster,
     que es el LCP), solo mientras se ve y con la pestaña delante. Con «reducir
     movimiento», ahorro de datos o una red 2G no se pide y queda el póster. */
  var ambient = document.querySelectorAll('.js-ambient-video');
  if (ambient.length && 'IntersectionObserver' in window) {
    var net = navigator.connection || {};
    var frugal = net.saveData || /2g/.test(net.effectiveType || '');
    var onScreen = [];
    var syncAmbient = function () {
      ambient.forEach(function (v) {
        if (onScreen.indexOf(v) !== -1 && !document.hidden && !reduceMotion.matches && !frugal) {
          var p = v.play();
          if (p && p.catch) p.catch(function () {});
        } else {
          v.pause();
        }
      });
    };
    var vio = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        onScreen = onScreen.filter(function (v) { return v !== entry.target; });
        if (entry.isIntersecting) onScreen.push(entry.target);
      });
      syncAmbient();
    }, { threshold: 0.25 });
    var startAmbient = function () { ambient.forEach(function (v) { vio.observe(v); }); };
    if (document.readyState === 'complete') startAmbient();
    else window.addEventListener('load', startAmbient);
    document.addEventListener('visibilitychange', syncAmbient);
    if (reduceMotion.addEventListener) reduceMotion.addEventListener('change', syncAmbient);
  }

  /* ── Abierto o cerrado ahora ([data-open-status]) ──────
     Con la hora de Madrid, esté donde esté el visitante, y el horario de
     data/ordering.json. Mismas reglas que src/services/ordering-schedule.js:
     un día de closedDates no abre y uno de holidayDates va como un viernes. */
  var DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  var DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  function toMinutes(hhmm) {
    var p = String(hhmm).split(':');
    return Number(p[0]) * 60 + (Number(p[1]) || 0);
  }
  function openStatusText(cfg, now) {
    var parts = {};
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Europe/Madrid', hour12: false, year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(now).forEach(function (p) { parts[p.type] = p.value; });
    var minutes = (Number(parts.hour) % 24) * 60 + Number(parts.minute);
    for (var i = 0; i <= 7; i++) {
      var date = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) + i));
      var iso = date.toISOString().slice(0, 10);
      if ((cfg.closedDates || []).indexOf(iso) !== -1) continue;
      var key = (cfg.holidayDates || []).indexOf(iso) !== -1 ? 'fri' : DAYS[date.getUTCDay()];
      var windows = (cfg.schedule[key] || []).slice().sort(function (a, b) {
        return toMinutes(a[0]) - toMinutes(b[0]);
      });
      for (var j = 0; j < windows.length; j++) {
        var from = toMinutes(windows[j][0]);
        if (i === 0 && minutes >= from && minutes < toMinutes(windows[j][1])) {
          return { open: true, text: 'Abierto hasta las ' + windows[j][1] };
        }
        if (i > 0 || minutes < from) {
          var day = i === 0 ? '' : i === 1 ? 'mañana ' : 'el ' + DAY_NAMES[date.getUTCDay()] + ' ';
          return { open: false, text: 'Abrimos ' + day + 'a las ' + windows[j][0] };
        }
      }
    }
    return null;
  }
  // Also for the ordering menu, whose hours come from the server.
  window.VV = window.VV || {};
  window.VV.openStatus = openStatusText;
  var statusEl = document.querySelector('[data-open-status]');
  if (statusEl) {
    var syncStatus = function () {
      try {
        var status = openStatusText(JSON.parse(statusEl.getAttribute('data-open-status')), new Date());
        statusEl.textContent = status ? status.text : '';
        statusEl.classList.toggle('is-open', !!(status && status.open));
      } catch (e) { statusEl.textContent = ''; }
    };
    syncStatus();
    setInterval(syncStatus, 30000);
  }

  /* ── Barra de llamar (móvil) ───────────────────────────
     Se aparta mientras hay otro botón de pedir a la vista: el de pedir online
     o, sin pedidos online, el de llamar. */
  var callBar = document.querySelector('.call-bar');
  if (callBar) {
    var seen = [];
    var callIo = 'IntersectionObserver' in window && new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        seen = seen.filter(function (el) { return el !== entry.target; });
        if (entry.isIntersecting) seen.push(entry.target);
      });
      callBar.classList.toggle('is-away', seen.length > 0);
    });
    var callButtons = document.querySelectorAll(callBar.querySelector('.btn-primary[href="/carta/"]')
      ? '.hero-order' : 'main .btn[href^="tel:"], .footer-call');
    if (callIo) callButtons.forEach(function (el) { callIo.observe(el); });
    if (!callIo || !callButtons.length) callBar.classList.remove('is-away');
  }

  /* ── Filtro de alérgenos de /carta/ ────────────────────
     Esconde lo que lleva el alérgeno, lo que puede tener trazas y lo que no
     tiene el dato («?»). El carrusel de fotos se quita mientras hay filtro. */
  var filterBox = document.querySelector('[data-allergen-filter]');
  if (filterBox) {
    var filterStatus = document.querySelector('[data-allergen-status]');
    filterBox.hidden = false;
    filterBox.addEventListener('click', function (e) {
      var chip = e.target.closest('[data-allergen]');
      if (!chip) return;
      chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
      var out = [].map.call(filterBox.querySelectorAll('[aria-pressed="true"]'), function (c) {
        return c.getAttribute('data-allergen');
      });
      var shown = 0;
      document.querySelectorAll('.carta-group').forEach(function (group) {
        var left = 0;
        group.querySelectorAll('.carta-item').forEach(function (item) {
          var has = item.getAttribute('data-alerg').split('|');
          item.hidden = out.length > 0 && (has[0] === '?' || out.some(function (a) { return has.indexOf(a) !== -1; }));
          if (!item.hidden) left++;
        });
        group.hidden = !left;
        var pill = document.querySelector('.carta-nav a[href="#' + group.getAttribute('aria-labelledby') + '"]');
        if (pill) pill.parentNode.hidden = !left;
        shown += left;
      });
      var photos = document.querySelector('.dish-carousel');
      if (photos) photos.hidden = out.length > 0;
      filterStatus.textContent = !out.length ? '' : !shown
        ? 'Ningún plato cumple ese filtro. Llámanos y lo vemos contigo.'
        : 'Sin ' + out.join(', ') + ': ' + shown + (shown === 1 ? ' plato.' : ' platos.');
    });
  }

  /* ── Formulario de /contacto/: redacta un correo ─────── */
  var contactForm = document.getElementById('contact-form');
  if (contactForm) {
    contactForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var val = function (name) { return contactForm.elements[name].value.trim(); };
      var reason = val('reason');
      var phone = val('phone');
      var text = 'Hola, soy ' + val('name') + (phone ? ' (' + phone + ')' : '') + '.\n' +
        (reason ? 'Motivo: ' + reason + '.\n' : '') + val('message');
      location.href = 'mailto:' + contactForm.getAttribute('data-email') +
        '?subject=' + encodeURIComponent('Consulta desde la web — ' + (reason || 'general')) +
        '&body=' + encodeURIComponent(text);
    });
  }

  /* Mapa del pie: el iframe de Google Maps se crea solo al pulsar «Ver mapa».
     Así, quien solo mira la web no le pasa su IP a Google sin pedirlo. */
  document.querySelectorAll('.footer-map').forEach(function (box) {
    var btn = box.querySelector('.footer-map-load');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var frame = document.createElement('iframe');
      frame.src = box.getAttribute('data-map-src');
      frame.title = 'Mapa: Pizzería Voy Volando en Santa Fe (Granada)';
      frame.loading = 'lazy';
      frame.referrerPolicy = 'no-referrer-when-downgrade';
      frame.className = 'footer-map-frame';
      box.classList.add('is-loaded');
      box.querySelector('.footer-map-art').replaceWith(frame);
      btn.remove();
      var note = box.querySelector('.footer-map-note');
      if (note) note.remove();
    });
  });

})();
