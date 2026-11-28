/* Página de instalación servida por MyCloud (CSP: solo scripts externos).
   Se encarga de: pestañas con indicador deslizante, botón de copiar, entrada,
   revelados al hacer scroll, parallax del escenario y progreso de los pasos. */
(function () {
  // Marca el JS desde el principio: sin esta clase el contenido se ve siempre,
  // aunque el script no llegue a correr (nada queda invisible).
  document.documentElement.classList.add('js');
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* -------------------------- volver al panel (app) ----------------------- */
  // Cuando la sirve la propia app en /instalar se ofrece volver al panel; en la
  // web oficial (GitHub Pages) esa ruta no existe y no se añade nada.
  if (/^\/instalar\/?$/.test(window.location.pathname)) {
    var brand = document.querySelector('.brand');
    if (brand) brand.setAttribute('href', '/');
    var actions = document.querySelector('.header-actions');
    if (actions) {
      var panel = document.createElement('a');
      panel.className = 'btn btn-sm';
      panel.href = '/';
      panel.textContent = 'Abrir panel';
      actions.insertBefore(panel, actions.firstChild);
    }
  }

  /* ------------------------------- pestañas ------------------------------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.install-tab'));
  var panels = { win: document.getElementById('cmd-win'), nix: document.getElementById('cmd-nix') };
  var pill = document.querySelector('[data-tab-pill]');

  function movePill() {
    if (!pill) return;
    var active = tabs.find(function (tab) {
      return tab.getAttribute('aria-selected') === 'true';
    });
    if (!active) return;
    var parent = active.parentElement;
    var box = parent.getBoundingClientRect();
    var rect = active.getBoundingClientRect();
    pill.style.width = rect.width + 'px';
    pill.style.transform = 'translateX(' + (rect.left - box.left - 8) + 'px)';
  }

  function selectTab(tab) {
    tabs.forEach(function (other) {
      other.setAttribute('aria-selected', String(other === tab));
      other.tabIndex = other === tab ? 0 : -1;
    });
    Object.keys(panels).forEach(function (os) {
      if (panels[os]) panels[os].hidden = os !== tab.dataset.os;
    });
    movePill();
  }

  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      selectTab(tab);
    });
    tab.addEventListener('keydown', function (event) {
      var index = tabs.indexOf(tab);
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        var next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        next.focus();
        selectTab(next);
      }
    });
  });

  if (tabs.length) {
    selectTab(tabs[0]);
    window.addEventListener('resize', movePill);
    window.addEventListener('load', movePill);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(movePill);
  }

  /* -------------------------------- copiar -------------------------------- */
  function legacyCopy(text) {
    var helper = document.createElement('textarea');
    helper.value = text;
    helper.style.position = 'fixed';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.select();
    try {
      document.execCommand('copy');
    } catch (error) {
      /* sin portapapeles */
    }
    document.body.removeChild(helper);
  }

  Array.prototype.forEach.call(document.querySelectorAll('.copy-btn'), function (button) {
    var label = button.innerHTML;
    button.addEventListener('click', function () {
      var panel = document.getElementById(button.dataset.target);
      var target = panel ? panel.querySelector('.cmd-text') : null;
      var text = target ? target.dataset.copy : '';
      var done = function () {
        button.textContent = 'Copiado';
        button.classList.add('done');
        window.setTimeout(function () {
          button.innerHTML = label;
          button.classList.remove('done');
        }, 1900);
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(done, function () {
          legacyCopy(text);
          done();
        });
      } else {
        legacyCopy(text);
        done();
      }
    });
  });

  /* -------------------------------- revelados ------------------------------ */
  var revealables = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
  if ('IntersectionObserver' in window && !reduceMotion) {
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('in');
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: '0px', threshold: 0.01 }
    );
    revealables.forEach(function (node) {
      // El héroe tiene su propia animación CSS y lo ya visible en la primera
      // pantalla no necesita observador (evita quedarse a medio aparecer).
      if (node.closest('.hero')) return;
      if (node.getBoundingClientRect().top < (window.innerHeight || 0)) {
        node.classList.add('in');
        return;
      }
      observer.observe(node);
    });
    // Red de seguridad: si algo no llegó a intersectar (pestaña en segundo
    // plano, salto con ancla), se muestra igualmente.
    window.setTimeout(function () {
      revealables.forEach(function (node) {
        if (!node.classList.contains('in')) {
          var box = node.getBoundingClientRect();
          if (box.top < (window.innerHeight || 0)) node.classList.add('in');
        }
      });
    }, 2200);
  } else {
    revealables.forEach(function (node) {
      node.classList.add('in');
    });
  }

  /* --------------------------- escenario: parallax ------------------------- */
  var stage = document.querySelector('[data-stage]');
  var layers = stage ? Array.prototype.slice.call(stage.querySelectorAll('[data-depth]')) : [];
  var hero = document.querySelector('.hero');
  var pointer = { x: 0, y: 0 };
  var target = { x: 0, y: 0 };
  var ticking = false;

  function applyTransforms() {
    var rect = stage.getBoundingClientRect();
    var viewport = window.innerHeight || 800;
    // -1 arriba, 0 al centro de la pantalla, 1 abajo.
    var progress = Math.max(-1, Math.min(1, (rect.top + rect.height / 2 - viewport / 2) / (viewport * 0.9)));
    layers.forEach(function (layer) {
      var depth = parseFloat(layer.dataset.depth) || 1;
      var isFloat = layer.classList.contains('float-a') || layer.classList.contains('float-b') || layer.classList.contains('float-c');
      var tx = pointer.x * 14 * depth;
      var ty = pointer.y * 10 * depth + progress * 26 * depth;
      var scale = 1 + Math.max(0, 1 - Math.abs(progress)) * 0.012 * depth;
      var transform = 'translate3d(' + tx.toFixed(2) + 'px,' + ty.toFixed(2) + 'px,0) scale(' + scale.toFixed(4) + ')';
      if (isFloat) {
        // Los flotantes llevan su animación en un <g> interno: aquí solo se
        // aplica el desplazamiento, sin tocar el keyframe.
        layer.style.transform = transform;
      } else {
        layer.style.transform = transform;
      }
    });
    ticking = false;
  }

  function requestFrame() {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(applyTransforms);
  }

  if (stage && layers.length && !reduceMotion) {
    window.addEventListener('scroll', requestFrame, { passive: true });
    window.addEventListener('resize', requestFrame);
    if (hero && window.matchMedia('(pointer: fine)').matches) {
      hero.addEventListener('pointermove', function (event) {
        var rect = hero.getBoundingClientRect();
        target.x = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
        target.y = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
        pointer.x += (target.x - pointer.x) * 0.18;
        pointer.y += (target.y - pointer.y) * 0.18;
        requestFrame();
      });
      hero.addEventListener('pointerleave', function () {
        pointer.x = 0;
        pointer.y = 0;
        requestFrame();
      });
    }
    applyTransforms();
  }

  /* ---------------------------- pasos: línea que se dibuja ----------------- */
  var steps = document.querySelector('[data-steps]');
  var stepsPath = document.querySelector('[data-steps-path]');
  var stepsLine = document.querySelector('.steps-line');
  if (steps && stepsPath && stepsLine) {
    var updateSteps = function () {
      var rect = steps.getBoundingClientRect();
      var viewport = window.innerHeight || 800;
      // Empieza cuando la sección entra por abajo y termina al pasar el centro.
      var start = viewport * 0.82;
      var end = viewport * 0.28;
      var progress = (start - rect.top) / (start - end + rect.height * 0.35);
      progress = Math.max(0, Math.min(1, progress));
      stepsPath.style.strokeDashoffset = String(1000 - 1000 * progress);
    };
    if (!reduceMotion) {
      window.addEventListener('scroll', updateSteps, { passive: true });
      window.addEventListener('resize', updateSteps);
      updateSteps();
    } else {
      stepsPath.style.strokeDashoffset = '0';
    }
  }

  /* ------------------------------- cabecera -------------------------------- */
  var header = document.querySelector('.site-header');
  if (header) {
    var onScroll = function () {
      header.classList.toggle('is-stuck', window.scrollY > 8);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* ------------------------------ fondo listo ----------------------------- */
  document.documentElement.classList.add('is-ready');
})();
