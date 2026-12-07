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

// The permission is asked for by the PDF switch only, and the popup may close while the browser asks:
// whoever notices the answer first turns the option on.
chrome.permissions.onAdded.addListener(({ permissions }) => {
  if (permissions?.includes('nativeMessaging')) chrome.storage.local.set({ pdf: true });
});
