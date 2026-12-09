/**
 * blackboard-bulk-downloader: a download button on Blackboard Collaborate lecture recordings.
 *
 * Collaborate plays a recording from a plain MP4 file with a signed, short-lived address. The button saves
 * that same file, so the lecture can be watched in any player, at any speed, offline. It is on by default
 * and can be turned off in the popup ("Download button on recordings").
 */

(function () {
  'use strict';

  if (!/(^|\.)bbcollab\.com$/.test(location.hostname)) return;

  let language = '';
  let wanted = true;
  let host = null;

  const code = () => {
    const chosen = (language || document.documentElement.lang || navigator.language || 'en').toLowerCase();
    const base = chosen.split(/[-_]/)[0];
    return WORDS[chosen] ? chosen : WORDS[base] ? base : 'en';
  };
  const say = (key) => WORDS[code()][key] ?? WORDS.en[key];

  /** The recording's own file: only Collaborate's MP4 addresses are taken, never a stream or anything else. */
  function videoAddress() {
    for (const video of document.querySelectorAll('video')) {
      const address = video.currentSrc || video.src || '';
      try {
        const url = new URL(address);
        if (url.protocol === 'https:' && /(^|\.)bbcollab\.com$/.test(url.hostname) && /\.mp4$/i.test(url.pathname)) {
          return url.href;
        }
      } catch {
        /* a blob or an empty source */
      }
    }
    return '';
  }

  /** A readable file name: the recording's title when the page shows one, else its date. */
  function recordingName(address) {
    const selectors = [
      '#recording-name',
      '[class*="recording-name"]',
      '[class*="recording-title"]',
      '[class*="recordingName"]',
      '[class*="recordingTitle"]',
      '#playback-title',
      '.session-name',
      'header h1',
      'h1',
    ];
    for (const selector of selectors) {
      const text = document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
      if (text && text.length > 1 && text.length < 150) return text;
    }
    const title = document.title.replace(/blackboard|collaborate|ultra|[-|–]/gi, ' ').replace(/\s+/g, ' ').trim();
    if (title.length > 1) return title;
    // the file's address carries the time it was recorded: .../yy/mm/dd/hh/..._yymmddThhmm...
    const time = /_(\d{2})(\d{2})(\d{2})T(\d{2})(\d{2})/.exec(address);
    return time ? `Recording 20${time[1]}-${time[2]}-${time[3]} ${time[4]}-${time[5]}` : 'Recording';
  }

  function build() {
    host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        button {
          position: fixed; bottom: 84px; inset-inline-end: 20px; z-index: 2147483000;
          display: flex; align-items: center; gap: 8px; padding: 11px 16px;
          border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 10px;
          background: #454c7b; color: #fff; cursor: pointer;
          font: 600 13px 'Segoe UI', system-ui, Tahoma, sans-serif;
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
        }
        button:hover { filter: brightness(1.12); }
        button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
        button[data-done] { background: #2e7d4f; }
        svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 2.2;
              stroke-linecap: round; stroke-linejoin: round; }
      </style>
      <button type="button">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14"/></svg>
        <span></span>
      </button>`;
    const button = root.querySelector('button');
    host.button = button;
    host.label = root.querySelector('span');
    button.addEventListener('click', () => {
      const url = videoAddress();
      if (!url) return;
      chrome.runtime.sendMessage({ type: 'DOWNLOAD_RECORDING', url, name: recordingName(url) });
      button.dataset.done = '';
      host.label.textContent = say('recordingStarted');
      setTimeout(() => {
        delete button.dataset.done;
        update();
      }, 4000);
    });
  }

  /** The button shows only while a recording's file is playing on the page. */
  function update() {
    if (!wanted || !videoAddress()) {
      host?.remove();
      return;
    }
    if (!host) build();
    if (!('done' in host.button.dataset)) host.label.textContent = say('recording');
    host.dir = ['ar', 'ur', 'fa'].includes(code()) ? 'rtl' : 'ltr';
    if (!host.isConnected && document.body) document.body.appendChild(host);
  }

  chrome.storage.local.get({ uiLang: '', recordingButton: true }).then((saved) => {
    language = saved.uiLang;
    wanted = saved.recordingButton !== false;
    update();
  });
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.uiLang) language = changes.uiLang.newValue || '';
    if (changes.recordingButton) wanted = changes.recordingButton.newValue !== false;
    update();
  });
  // the player sets its video a moment after the page loads
  setInterval(update, 1500);
})();
