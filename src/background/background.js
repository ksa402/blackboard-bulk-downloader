/**
 * blackboard-bulk-downloader: background service worker.
 */

// Firefox loads words.js itself, listed before this file (see tools/package.py)
if (typeof importScripts === 'function') importScripts('../shared/words.js');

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

// the download button on a Collaborate recording: the lecture's own MP4 file, named after the recording
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'DOWNLOAD_RECORDING' || !sender.tab?.url) return;
  try {
    const page = new URL(sender.tab.url);
    const video = new URL(message.url);
    const collab = (host) => /(^|\.)bbcollab\.com$/.test(host);
    if (!collab(page.hostname) || video.protocol !== 'https:' || !collab(video.hostname)) return;
    if (!/\.mp4$/i.test(video.pathname)) return;
    const name =
      String(message.name || 'Recording')
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 120) || 'Recording';
    const filename = `${name}.mp4`;
    chrome.storage.session
      .set({ [`name:${video.href}`]: filename })
      .then(() => chrome.downloads.download({ url: video.href, filename, conflictAction: 'uniquify' }))
      .catch(() => chrome.downloads.download({ url: video.href, conflictAction: 'uniquify' }));
  } catch {
    /* not a recording */
  }
});

// Download managers and other extensions can rename a download; a file of the extension's own (a blob)
// would then get a random name such as "a589ca13-....zip". The name the extension chose is insisted on.
// Firefox has no such event, and keeps the name the extension gives anyway
chrome.downloads.onDeterminingFilename?.addListener((item, suggest) => {
  const ours = item.url.startsWith('blob:') || /^https:\/\/[\w.-]*bbcollab\.com\//.test(item.url);
  if (item.byExtensionId !== chrome.runtime.id || !ours) return false;
  const key = `name:${item.url}`;
  chrome.storage.session.get(key).then((saved) => {
    chrome.storage.session.remove(key);
    if (saved[key]) suggest({ filename: saved[key], conflictAction: 'uniquify' });
    else suggest();
  });
  return true; // the name comes later
});
