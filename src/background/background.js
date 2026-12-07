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

// Sites outside blackboard.com get the course page script once the user allows them in the popup.
const scriptId = (origin) => `site-${new URL(origin).hostname}`;

async function follow(origins = []) {
  for (const pattern of origins) {
    const origin = pattern.replace(/\/\*$/, '');
    if (!/^https:\/\/[^/*]+$/.test(origin) || /\.blackboard\.com$/.test(origin)) continue;
    const id = scriptId(origin);
    const [known] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
    if (known) continue;
    await chrome.scripting
      .registerContentScripts([
        { id, matches: [`${origin}/*`], js: ['shared/words.js', 'content/button.js'], runAt: 'document_idle' },
      ])
      .catch(() => {});
  }
}

chrome.permissions.onAdded.addListener(({ origins }) => follow(origins));
chrome.permissions.onRemoved.addListener(({ origins = [] }) => {
  const ids = origins.map((pattern) => {
    try {
      return scriptId(pattern.replace(/\/\*$/, ''));
    } catch {
      return '';
    }
  });
  chrome.scripting.unregisterContentScripts({ ids: ids.filter(Boolean) }).catch(() => {});
});
chrome.runtime.onInstalled.addListener(async () => follow((await chrome.permissions.getAll()).origins));
