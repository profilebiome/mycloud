/* Página de instalación servida por MyCloud (CSP: solo scripts externos).
   Pestañas con indicador deslizante, botón de copiar, entrada de la app y
   aparición discreta de las secciones al hacer scroll. */
(function () {
  // Marca el JS desde el principio: sin esta clase el contenido se ve siempre.
  document.documentElement.classList.add('js');
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* -------------------------- volver al panel (app) ----------------------- */
  // Cuando la sirve la propia app en /instalar, el logo vuelve al panel y se
  // añade el botón; en la web oficial (GitHub Pages) no hay nada que añadir.
  if (/^\/instalar\/?$/.test(window.location.pathname)) {
    var brand = document.querySelector('.brand');
    if (brand) brand.setAttribute('href', '/');
    var actions = document.querySelector('.header-actions');
    if (actions) {
      var panel = document.createElement('a');
      panel.className = 'btn btn-sm';
      panel.href = '/';
      panel.textContent = 'Abrir panel';
      actions.append(panel);
    }
  }

  /* ------------------------------- pestañas ------------------------------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.install-tab'));
  var panels = { win: document.getElementById('cmd-win'), nix: document.getElementById('cmd-nix') };
  var pill = document.querySelector('[data-tab-pill]');

  function movePill() {
    if (!pill || !tabs.length) return;
    var active = tabs.filter(function (tab) {
      return tab.getAttribute('aria-selected') === 'true';
    })[0];
    if (!active) return;
    var box = active.parentElement.getBoundingClientRect();
    var rect = active.getBoundingClientRect();
    pill.style.width = rect.width + 'px';
    pill.style.transform = 'translateX(' + (rect.left - box.left - 6) + 'px)';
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
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      var next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      next.focus();
      selectTab(next);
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

  /* -------------------------------- aparición ----------------------------- */
  var items = Array.prototype.slice.call(document.querySelectorAll('.fx'));
  function showNow(node) {
    node.classList.add('in');
  }
  if ('IntersectionObserver' in window && !reduceMotion) {
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          showNow(entry.target);
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: '0px', threshold: 0.01 }
    );
    items.forEach(function (node) {
      if (node.getBoundingClientRect().top < (window.innerHeight || 0)) {
        showNow(node);
        return;
      }
      observer.observe(node);
    });
    // Red de seguridad: nada queda oculto si el observador no llega.
    window.setTimeout(function () {
      items.forEach(function (node) {
        if (!node.classList.contains('in') && node.getBoundingClientRect().top < (window.innerHeight || 0)) {
          showNow(node);
        }
      });
    }, 2200);
  } else {
    items.forEach(showNow);
  }

  /* -------------------- seguridad: aparición en secuencia ----------------- */
  var checks = Array.prototype.slice.call(document.querySelectorAll('.checks li'));
  checks.forEach(function (node, index) {
    node.style.setProperty('--stagger', index * 70 + 'ms');
  });
  if ('IntersectionObserver' in window && !reduceMotion && checks.length) {
    var checkObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('in');
          checkObserver.unobserve(entry.target);
        });
      },
      { rootMargin: '0px 0px -10% 0px', threshold: 0.4 }
    );
    checks.forEach(function (node) {
      checkObserver.observe(node);
    });
  } else {
    checks.forEach(function (node) {
      node.classList.add('in');
    });
  }

  /* ------------------ la línea de los pasos se dibuja al bajar ------------ */
  var steps = document.querySelector('[data-steps]');
  var stepsPath = document.querySelector('[data-steps-path]');
  if (steps && stepsPath) {
    var drawSteps = function () {
      var rect = steps.getBoundingClientRect();
      var viewport = window.innerHeight || 800;
      var start = viewport * 0.86;
      var progress = (start - rect.top) / (viewport * 0.55 + rect.height * 0.4);
      progress = Math.max(0, Math.min(1, progress));
      stepsPath.style.strokeDashoffset = String(1000 - 1000 * progress);
    };
    if (reduceMotion) {
      stepsPath.style.strokeDashoffset = '0';
    } else {
      window.addEventListener('scroll', drawSteps, { passive: true });
      window.addEventListener('resize', drawSteps);
      drawSteps();
    }
  }

  /* ------------------- la escena respira con el ratón y el scroll -------- */
  var stage = document.querySelector('[data-stage]');
  var layers = stage ? Array.prototype.slice.call(stage.querySelectorAll('[data-depth]')) : [];
  var pointer = { x: 0, y: 0 };
  var target = { x: 0, y: 0 };
  var sceneTicking = false;

  function placeScene() {
    var rect = stage.getBoundingClientRect();
    var viewport = window.innerHeight || 800;
    var progress = Math.max(-1, Math.min(1, (rect.top + rect.height / 2 - viewport / 2) / (viewport * 0.9)));
    layers.forEach(function (layer) {
      var depth = parseFloat(layer.dataset.depth) || 1;
      var tx = pointer.x * 12 * depth;
      var ty = pointer.y * 9 * depth + progress * 22 * depth;
      layer.style.transform = 'translate3d(' + tx.toFixed(2) + 'px,' + ty.toFixed(2) + 'px,0)';
    });
    sceneTicking = false;
  }

  function queueScene() {
    if (sceneTicking) return;
    sceneTicking = true;
    window.requestAnimationFrame(placeScene);
  }

  if (stage && layers.length && !reduceMotion) {
    window.addEventListener('scroll', queueScene, { passive: true });
    window.addEventListener('resize', queueScene);
    if (window.matchMedia('(pointer: fine)').matches) {
      stage.addEventListener('pointermove', function (event) {
        var rect = stage.getBoundingClientRect();
        target.x = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
        target.y = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
        pointer.x += (target.x - pointer.x) * 0.16;
        pointer.y += (target.y - pointer.y) * 0.16;
        queueScene();
      });
      stage.addEventListener('pointerleave', function () {
        pointer.x = 0;
        pointer.y = 0;
        queueScene();
      });
    }
    placeScene();
  }

  /* --------------------- la ventana acompaña un poco al scroll ------------ */
  var product = document.querySelector('[data-product]');
  if (product && !reduceMotion && window.matchMedia('(min-width: 961px)').matches) {
    var ticking = false;
    var shift = function () {
      var rect = product.getBoundingClientRect();
      var viewport = window.innerHeight || 800;
      var progress = Math.max(0, Math.min(1, 1 - rect.top / viewport));
      product.style.transform = 'translateY(' + (progress * -18).toFixed(1) + 'px)';
      // La cuota del disco se llena a medida que la ventana entra en pantalla.
      product.style.setProperty('--fill', (0.18 + progress * 0.62).toFixed(3));
      ticking = false;
    };
    window.addEventListener(
      'scroll',
      function () {
        if (ticking) return;
        ticking = true;
        window.requestAnimationFrame(shift);
      },
      { passive: true }
    );
    shift();
  }

  document.documentElement.classList.add('is-ready');
})();
