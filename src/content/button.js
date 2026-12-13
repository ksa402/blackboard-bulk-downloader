/**
 * blackboard-bulk-downloader: the button on a course page.
 */

(function () {
  'use strict';

  if (window !== window.top || !isBlackboard()) return;

  /*
   * Fallback helper for Ally config/token requests if a Blackboard instance blocks direct extension fetches.
   * Conversion polling and PDF download happen in the active extension tab (see app/pdf.js) so background
   * tab throttling never stalls conversions.
   */
  const ALLY_PATH = /^\/learn\/api\/v1\/(?:ally\/config|courses\/_\d+_\d+\/ally\/content\/_\d+_\d+\/token)$/;

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || message?.type !== 'ALLY_JSON') return false;
    const path = String(message.path || '');
    if (!ALLY_PATH.test(path)) return false;
    fetch(`${location.origin}${path}`, { credentials: 'include', headers: { Accept: 'application/json' } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        reply({ data: await response.json() });
      })
      .catch((error) => reply({ error: error.message || 'failed' }));
    return true;
  });

  let language = '';
  let wanted = true;
  let host = null;

  /** The language picked in the popup, else Blackboard's, else the browser's ("pt-BR" is "pt"). */
  const code = () => {
    const wanted = (language || document.documentElement.lang || navigator.language || 'en').toLowerCase();
    const base = wanted.split(/[-_]/)[0];
    return WORDS[wanted] ? wanted : WORDS[base] ? base : 'en';
  };
  const text = () => WORDS[code()].pageButton;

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
    host.dir = ['ar', 'ur', 'fa'].includes(code()) ? 'rtl' : 'ltr';
    if (!host.isConnected && document.body) document.body.appendChild(host);
  }

  /*
   * Quick download: every file Blackboard lists gets a download icon in place of its "..." menu, which
   * saves the original file in one press. Blackboard marks each file with a hidden link to it.
   */
  let quick = true;
  const QUICK = 'bcd-quick';
  const MENU =
    'button[id^="content-item-overflow-menu-button-"], button[aria-haspopup="menu"][aria-label], button[aria-haspopup="true"][aria-label]';

  function quickText() {
    return WORDS[code()].quickDownload;
  }

  function addQuickButtons() {
    if (!quick) return;
    for (const link of document.querySelectorAll('a[data-ally-file-preview-url]')) {
      const url = link.getAttribute('data-ally-file-preview-url');
      if (!url || !/\/bbcswebdav\//.test(url)) continue;
      // the smallest block around this file that has its own "..." menu
      let block = link.parentElement;
      let menu = null;
      for (let i = 0; block && i < 8 && !menu; i++, block = block.parentElement) {
        menu = [...block.querySelectorAll(MENU)].find((button) => !button.closest(`.${QUICK}-box`));
      }
      if (!menu || menu.dataset.bcdQuick) continue;
      menu.dataset.bcdQuick = '1';

      const button = document.createElement('button');
      button.type = 'button';
      button.className = QUICK;
      button.title = button.ariaLabel = quickText();
      button.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14"/></svg>';
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        chrome.runtime.sendMessage({ type: 'QUICK_DOWNLOAD', url });
        button.dataset.done = '1';
      });
      menu.after(button);
    }
  }

  function showQuick() {
    document.documentElement.toggleAttribute('data-bcd-quick', quick);
    if (!document.getElementById(`${QUICK}-style`)) {
      const style = document.createElement('style');
      style.id = `${QUICK}-style`;
      style.textContent = `
        html[data-bcd-quick] [data-bcd-quick] { display: none !important; }
        html:not([data-bcd-quick]) .${QUICK} { display: none !important; }
        .${QUICK} {
          display: inline-grid; place-items: center; flex: none;
          width: 40px; height: 40px; padding: 0; border: 0; border-radius: 50%;
          background: transparent; color: inherit; cursor: pointer;
        }
        .${QUICK}:hover { background: rgba(127, 127, 127, 0.18); }
        .${QUICK}:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
        .${QUICK}[data-done] { color: #2e9e5b; }
        .${QUICK} svg { width: 22px; height: 22px; fill: none; stroke: currentColor;
          stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }`;
      (document.head || document.documentElement).appendChild(style);
    }
  }

  chrome.storage.local.get({ uiLang: '', pageButton: true, quickDownload: true }).then((saved) => {
    language = saved.uiLang;
    wanted = saved.pageButton;
    quick = saved.quickDownload;
    showQuick();
    update();
    addQuickButtons();
    setInterval(update, 1000);
    // Blackboard draws its lists as you open folders
    new MutationObserver(() => {
      clearTimeout(addQuickButtons.timer);
      addQuickButtons.timer = setTimeout(addQuickButtons, 300);
    }).observe(document.documentElement, { childList: true, subtree: true });
  });
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.uiLang) language = changes.uiLang.newValue || '';
    if (changes.pageButton) wanted = changes.pageButton.newValue !== false;
    if (changes.quickDownload) {
      quick = changes.quickDownload.newValue !== false;
      showQuick();
      addQuickButtons();
    }
    update();
  });
})();
