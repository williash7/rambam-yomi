'use strict';

(() => {
  const panel = document.getElementById('install-panel');
  const button = document.getElementById('install-button');
  const help = document.getElementById('install-help');
  const standalone = window.matchMedia('(display-mode: standalone)');
  let pending;
  let installed = false;

  function render() {
    panel.hidden = installed || standalone.matches || navigator.standalone === true;
    if (pending) {
      button.removeAttribute('aria-expanded');
      help.hidden = true;
    } else {
      button.setAttribute('aria-expanded', String(!help.hidden));
    }
  }

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    pending = event;
    render();
  });

  window.addEventListener('appinstalled', () => {
    installed = true;
    pending = undefined;
    render();
  });

  standalone.addEventListener('change', render);

  button.addEventListener('click', async () => {
    if (!pending) {
      help.hidden = !help.hidden;
      render();
      return;
    }
    const promptEvent = pending;
    pending = undefined;
    button.disabled = true;
    try {
      await promptEvent.prompt();
      const result = await promptEvent.userChoice;
      if (result?.outcome === 'accepted') installed = true;
    } catch {
      help.hidden = false;
    } finally {
      button.disabled = false;
      render();
    }
  });

  render();

  if (window.isSecureContext && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Browser installation help remains available even if registration is denied.
    });
  }
})();
