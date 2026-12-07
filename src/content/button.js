/**
 * Course Files Downloader: the button on a course page.
 */

(function () {
  'use strict';

  if (window !== window.top) return;

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.source !== 'BCD_ALLY') return;
    const { base, clientId, token } = event.data;
    chrome.runtime.sendMessage({ type: 'ALLY', base, clientId, token }).catch(() => {});
  });
  window.postMessage({ source: 'BCD_ASK' }, location.origin);

  let language = '';
  let wanted = true;
  let host = null;

  const text = () => {
    const code = (language || document.documentElement.lang || navigator.language || 'en').slice(0, 2);
    return (WORDS[code] || WORDS.en).pageButton;
  };

  function build() {
    host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        button {
          position: fixed; bottom: 20px; inset-inline-end: 20px; z-index: 2147483000;
          display: flex; align-items: center; gap: 8px; padding: 11px 16px;
          border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 10px;
          background: #454c7b; color: #fff; cursor: pointer;
          font: 600 13px 'Segoe UI', system-ui, Tahoma, sans-serif;
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
        }
        button:hover { filter: brightness(1.12); }
        button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
        svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 2.2;
              stroke-linecap: round; stroke-linejoin: round; }
      </style>
      <button type="button">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14"/></svg>
        <span></span>
      </button>`;
    host.label = root.querySelector('span');
    root.querySelector('button').addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'OPEN_COURSE' });
    });
  }

  /** Blackboard changes pages without reloading, so the address is checked now and then. */
  function update() {
    if (!wanted || !courseOf(location.href)) {
      host?.remove();
      return;
    }
    if (!host) build();
    host.label.textContent = text();
    host.dir = ['ar', 'ur'].includes(language || document.documentElement.lang.slice(0, 2)) ? 'rtl' : 'ltr';
    if (!host.isConnected && document.body) document.body.appendChild(host);
  }

  chrome.storage.local.get({ uiLang: '', pageButton: true }).then((saved) => {
    language = saved.uiLang;
    wanted = saved.pageButton;
    update();
    setInterval(update, 1000);
  });
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.uiLang) language = changes.uiLang.newValue || '';
    if (changes.pageButton) wanted = changes.pageButton.newValue !== false;
    update();
  });
})();
