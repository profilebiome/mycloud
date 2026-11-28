/* Página de instalación servida por MyCloud (CSP: scripts externos). */
(function () {
  // Cuando la sirve la propia app en /instalar se ofrece volver al panel; en la
  // web oficial (GitHub Pages) esa ruta no existe y no se añade nada.
  if (/^\/instalar\/?$/.test(window.location.pathname)) {
    var brand = document.querySelector('.brand');
    if (brand) brand.setAttribute('href', '/');
    var actions = document.querySelector('.header-actions');
    if (actions) {
      var panel = document.createElement('a');
      panel.className = 'btn btn-ghost btn-sm';
      panel.href = '/';
      panel.textContent = 'Abrir panel';
      actions.insertBefore(panel, actions.firstChild);
    }
  }

  // Pestañas Windows / Linux
  var tabs = document.querySelectorAll('.install-tab');
  var panels = { win: document.getElementById('cmd-win'), nix: document.getElementById('cmd-nix') };
  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      tabs.forEach(function (other) {
        other.setAttribute('aria-selected', String(other === tab));
      });
      Object.keys(panels).forEach(function (os) {
        var panel = panels[os];
        if (panel) panel.hidden = os !== tab.dataset.os;
      });
    });
  });

  // Copiar comando
  document.querySelectorAll('.copy-btn').forEach(function (button) {
    button.addEventListener('click', async function () {
      var panel = document.getElementById(button.dataset.target);
      var text = panel && panel.querySelector('.cmd-text') ? panel.querySelector('.cmd-text').dataset.copy : '';
      try {
        await navigator.clipboard.writeText(text);
      } catch (error) {
        var helper = document.createElement('textarea');
        helper.value = text;
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.select();
        try {
          document.execCommand('copy');
        } catch (e) {
          /* sin portapapeles */
        }
        document.body.removeChild(helper);
      }
      button.textContent = 'Copiado';
      button.classList.add('done');
      setTimeout(function () {
        button.textContent = 'Copiar';
        button.classList.remove('done');
      }, 1800);
    });
  });
})();
