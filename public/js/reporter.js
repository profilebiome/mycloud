/* Reporta errores del navegador al registro de la plataforma (pestaña Registro). */

let sent = 0;

function send(payload) {
  if (sent >= 8) return;
  sent += 1;
  const body = JSON.stringify(payload);
  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon('/api/client-errors', blob)) return;
    }
    fetch('/api/client-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* si falla el reporte, no hacemos nada */
  }
}

export function installErrorReporter() {
  window.addEventListener('error', (event) => {
    const message = event?.message || event?.error?.message || 'Error de JavaScript';
    send({
      message,
      source: event?.filename || '',
      line: event?.lineno || 0,
      column: event?.colno || 0,
      stack: event?.error?.stack || '',
      url: location.pathname,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason;
    send({
      message: reason?.message || String(reason || 'Promesa rechazada sin gestionar'),
      stack: reason?.stack || '',
      url: location.pathname,
    });
  });
}
