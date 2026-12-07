/**
 * Course Files Downloader: toolbar popup.
 */

(async function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let found;
  let allowed = false;

  function render() {
    const key = found === undefined ? '' : !found ? 'away' : allowed ? 'ready' : 'needAccess';
    $('state-text').textContent = key ? UI.t(key) : '…';
    $('state').dataset.state = found && allowed ? 'on' : found ? 'warn' : 'idle';
    $('start').disabled = !found;
    $('start').textContent = UI.t(found && !allowed ? 'allowSite' : 'start');
  }

  UI.start(WORDS, render);
  BCD.bindOptions();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  found = courseOf(tab?.url || '');
  allowed = found ? await hasAccess(found.origin) : false;
  render();

  $('start').addEventListener('click', async () => {
    if (!allowed) {
      // asked straight from the click, as the browser requires
      allowed = await chrome.permissions.request({ origins: [`${found.origin}/*`] }).catch(() => false);
      render();
      if (!allowed) return;
      // the button on the page appears after a reload
      chrome.tabs.reload(tab.id);
    }
    await chrome.tabs.create({
      url: `app/app.html?origin=${encodeURIComponent(found.origin)}&course=${found.course}`,
      index: tab.index + 1,
    });
    window.close();
  });
})();
