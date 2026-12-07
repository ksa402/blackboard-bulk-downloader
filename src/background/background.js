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

// the download icon on a file: the original file, as Blackboard's "Download Original File" gives it
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'QUICK_DOWNLOAD' || !sender.tab?.url) return;
  try {
    const page = new URL(sender.tab.url);
    const file = new URL(message.url, page.origin);
    if (file.origin !== page.origin || !file.pathname.startsWith('/bbcswebdav/')) return;
    file.search = '';
    file.searchParams.set('xythos-download', 'true');
    chrome.downloads.download({ url: file.href, conflictAction: 'uniquify' });
  } catch {
    /* not a Blackboard file */
  }
});

// Download managers and other extensions can rename a download; a file of the extension's own (a blob)
// would then get a random name such as "a589ca13-....zip". The name the extension chose is insisted on.
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (item.byExtensionId !== chrome.runtime.id || !item.url.startsWith('blob:')) return false;
  const key = `name:${item.url}`;
  chrome.storage.session.get(key).then((saved) => {
    chrome.storage.session.remove(key);
    if (saved[key]) suggest({ filename: saved[key], conflictAction: 'uniquify' });
    else suggest();
  });
  return true; // the name comes later
});
