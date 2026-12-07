/**
 * Course Files Downloader: runs in the Blackboard page itself.
 * Blackboard gives its Ally service a short-lived key, and Ally sends it with every request. The key is
 * noted here so the extension can ask Ally for the PDF version of a file, as the "Alternative formats"
 * button does. It is passed only to this extension and kept in memory until the browser closes.
 */

(function () {
  'use strict';

  let last = null;
  const share = () => last && window.postMessage({ source: 'BCD_ALLY', ...last }, location.origin);

  function note(url, value) {
    const found = /^(https:\/\/[\w-]+\.ally\.ac)\/api\/v[12]\/(?:clients\/)?(\d+)\//.exec(String(url));
    if (!found || !/^Bearer\s+\S/i.test(String(value))) return;
    last = { base: found[1], clientId: found[2], token: String(value).replace(/^Bearer\s+/i, '') };
    share();
  }

  const open = XMLHttpRequest.prototype.open;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.bcdUrl = url;
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    if (/^authorization$/i.test(name) && this.bcdUrl) note(this.bcdUrl, value);
    return setHeader.apply(this, arguments);
  };

  const pageFetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : input?.url;
      const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
      if (headers.has('authorization')) note(url, headers.get('authorization'));
    } catch {
      /* never stand in the page's way */
    }
    return pageFetch.apply(this, arguments);
  };

  // the extension's own script starts later and asks for what was already seen
  window.addEventListener('message', (event) => {
    if (event.source === window && event.data?.source === 'BCD_ASK') share();
  });
})();
