/**
 * Course Files Downloader: background service worker.
 */

importScripts('../shared/words.js');

// the button on the course page asks for the file list
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'OPEN_COURSE') return;
  const found = courseOf(sender.tab?.url || '');
  if (!found) return;
  chrome.tabs.create({
    url: `app/app.html?origin=${encodeURIComponent(found.origin)}&course=${found.course}`,
    index: sender.tab.index + 1,
  });
});

// Ally's key, noted on a course page, lives in memory only and is gone when the browser closes
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'ALLY' || !/^https:\/\/[\w.-]+\.blackboard\.com\//.test(sender.url || '')) return;
  const { base, clientId, token } = message;
  if (!/^https:\/\/[\w-]+\.ally\.ac$/.test(base) || !/^\d+$/.test(clientId) || typeof token !== 'string') return;
  chrome.storage.session.set({ ally: { base, clientId, token } });
});
