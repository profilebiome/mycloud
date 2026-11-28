/* Botones «Copiar» de la página de instalación (CSP: script externo). */
document.querySelectorAll('.copy').forEach((button) => {
  button.addEventListener('click', async () => {
    const text = button.getAttribute('data-copy') || '';
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.append(helper);
      helper.select();
      try {
        document.execCommand('copy');
      } catch {
        /* sin portapapeles */
      }
      helper.remove();
    }
    button.textContent = 'Copiado';
    button.classList.add('done');
    setTimeout(() => {
      button.textContent = 'Copiar';
      button.classList.remove('done');
    }, 1600);
  });
});
