/**
 * Course Files Downloader: the button on a course page.
 */

(function () {
  'use strict';

  if (window !== window.top) return;

  /*
   * Blackboard Ally, the service behind the "Download alternative formats" button, turns Word and
   * PowerPoint files into PDF. It is asked from this page, with the student's own Blackboard session,
   * in the same three steps as that button.
   */
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const json = async (url, options) => {
    const response = await fetch(url, { credentials: 'include', ...options });
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    return response.json();
  };
  let allyConfig = null;

  async function allyPdf(course, contentId, fileId) {
    // 1. which Ally server this Blackboard uses
    allyConfig ??= json(`${location.origin}/learn/api/v1/ally/config`).then((config) => {
      if (!config.serviceAvailable) throw new Error('no ally');
      return { base: new URL(config.javascriptUrl).origin, clientId: config.clientId };
    });
    const { base, clientId } = await allyConfig;
    if (!/^https:\/\/[\w-]+\.ally\.ac$/.test(base) || !/^\d+$/.test(clientId)) throw new Error('no ally');

    // 2. a short key that lets this student fetch the files of this one item
    const { authToken } = await json(
      `${location.origin}/learn/api/v1/courses/${course}/ally/content/${contentId}/token`,
      { headers: { Accept: 'application/json' } },
    );
    let files = [];
    try {
      const part = authToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      files = JSON.parse(atob(part)).fileIds || [];
    } catch {
      /* the hint is used instead */
    }
    const file = files.includes(fileId) ? fileId : files.length === 1 ? files[0] : fileId;
    if (!file) throw new Error('no file');

    // 3. the PDF version; Ally makes it the first time anybody asks, which can take a while
    const url = `${base}/api/v1/${clientId}/formats/${course}/${file}/Pdf?acceptTOU=true&formatParam=&asAttachment=true`;
    for (let tries = 0; tries < 60; tries++) {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${authToken}`, Accept: 'application/json' } });
      if (response.ok) {
        const answer = await response.json().catch(() => ({}));
        if (answer.url) return answer.url;
      } else if (response.status !== 202) {
        throw new Error(`HTTP ${response.status}`);
      }
      await wait(3000);
    }
    throw new Error('timeout');
  }

  // A finished PDF is fetched here as well (Ally lets Blackboard's pages read it, so the extension needs no
  // permission of its own), then handed to the download page in pieces, which is what messages can carry.
  const PIECE = 8 * 1024 * 1024;
  const ready = new Map();
  let count = 0;
  const toText = (bytes) => {
    let binary = '';
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return btoa(binary);
  };

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === 'ALLY_PART') {
      const bytes = ready.get(message.id);
      if (!bytes) return reply({ error: 'failed' });
      const at = Number(message.at) || 0;
      const last = at + PIECE >= bytes.length;
      reply({ chunk: toText(bytes.subarray(at, at + PIECE)), last });
      if (last) ready.delete(message.id);
      return false;
    }
    if (message?.type !== 'ALLY_PDF') return false;
    const { course, contentId, fileId } = message;
    if (!/^_\d+_\d+$/.test(course) || !/^_\d+_\d+$/.test(contentId)) return false;
    allyPdf(course, contentId, /^_\d+_\d+$/.test(fileId) ? fileId : '')
      .then(async (url) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const id = `pdf${++count}`;
        ready.set(id, new Uint8Array(await response.arrayBuffer()));
        reply({ id });
      })
      .catch((error) => reply({ error: /no ally/.test(error.message) ? 'allyMissing' : 'failed' }));
    return true; // the answer comes later
  });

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
