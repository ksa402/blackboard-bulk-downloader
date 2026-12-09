/**
 * blackboard-bulk-downloader: toolbar popup.
 */

(async function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let found;

  function render() {
    $('state-text').textContent = found === undefined ? '…' : UI.t(found ? 'ready' : 'away');
    $('state').dataset.state = found ? 'on' : 'idle';
    $('start').disabled = !found;
  }

  UI.start(WORDS, render);
  BCD.bindOptions();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  found = courseOf(tab?.url || '');
  render();

  $('start').addEventListener('click', async () => {
    await chrome.tabs.create({
      url: `app/app.html?origin=${encodeURIComponent(found.origin)}&course=${found.course}`,
      index: tab.index + 1,
    });
    window.close();
  });
})();
