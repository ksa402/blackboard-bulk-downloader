/**
 * Reads a course through Blackboard's own interface, with the signed-in session of this browser.
 * It only reads: nothing in the course is opened, started or changed.
 */

(function () {
  'use strict';

  const FILE_LINK = /\/bbcswebdav\//i;
  const clean = (name) =>
    String(name || '')
      .replace(/[\\/:*?"<>|\u0000-\u001f‎‏‪-‮]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[. ]+|[. ]+$/g, '')
      .slice(0, 120);

  async function api(origin, path) {
    const response = await fetch(new URL(path, origin), {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    return response.json();
  }

  async function list(origin, path) {
    const all = [];
    for (let next = path; next; ) {
      const page = await api(origin, next);
      all.push(...(page.results || []));
      next = page.paging?.nextPage;
    }
    return all;
  }

  /** Every piece of rich text anywhere inside an item. */
  function richText(value, out = []) {
    if (typeof value === 'string') {
      if (/<(a|img)\s/i.test(value)) out.push(value);
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach((inner) => richText(inner, out));
    }
    return out;
  }

  /** Files and outside links written inside a document, an announcement or a description. */
  function readText(html, origin) {
    const files = [];
    const links = [];
    const body = new DOMParser().parseFromString(
      html.replace(/@X@EmbeddedFile\.requestUrlStub@X@/g, `${origin}/`),
      'text/html',
    );
    for (const el of body.querySelectorAll('a[href], a[data-bbfile], img[data-bbfile]')) {
      let info = {};
      try {
        info = JSON.parse(el.getAttribute('data-bbfile') || '{}');
      } catch {
        /* the link still works without it */
      }
      const address = el.getAttribute('href') || el.getAttribute('src') || info.resourceUrl;
      if (!address) continue;
      let url;
      try {
        url = new URL(address, origin);
      } catch {
        continue;
      }
      if (!/^https?:$/.test(url.protocol)) continue;
      const label = info.fileName || info.linkName || info.alternativeText || el.textContent.trim();
      if (url.hostname.endsWith('.blackboard.com') && (FILE_LINK.test(url.pathname) || info.mimeType)) {
        files.push({ url: url.href, name: clean(label) });
      } else if (el.tagName === 'A') {
        links.push({ url: url.href, title: label || url.href });
      }
    }
    return { files, links };
  }

  /**
   * Walks the whole course: folders, learning modules, documents and the files written inside them.
   * Returns { name, files: [{ name, folder, url }], links: [{ title, url, folder }] }.
   */
  async function scan(origin, course, onProgress) {
    const base = `/learn/api/public/v1/courses/${course}`;
    const info = await api(origin, base);
    const files = new Map();
    const links = new Map();
    const visited = new Set();

    const add = (file, folder, contentId) => {
      const key = new URL(file.url).pathname;
      if (!files.has(key)) files.set(key, { contentId, ...file, folder });
      onProgress(files.size);
    };

    async function visit(item, folder) {
      if (!item?.id || visited.has(item.id)) return;
      visited.add(item.id);
      const handler = item.contentHandler?.id || '';
      const title = clean(item.title);
      // a document's text sits in a hidden child with this name
      const hidden = item.title === 'ultraDocumentBody';

      for (const html of richText(item)) {
        const inside = readText(html, origin);
        inside.files.forEach((file) => add(file, folder, item.id));
        inside.links.forEach((link) => links.set(link.url, { ...link, folder }));
      }

      if (handler === 'resource/x-bb-externallink' && item.contentHandler.url) {
        const url = new URL(item.contentHandler.url, origin);
        if (url.hostname.endsWith('.blackboard.com') && FILE_LINK.test(url.pathname)) {
          add({ url: url.href, name: title }, folder, item.id);
        } else {
          links.set(url.href, { url: url.href, title: item.title, folder });
        }
      }

      const container = item.hasChildren || /x-bb-(folder|lesson|module)/.test(handler);
      if (!container || handler === 'resource/x-bb-file') {
        // plain items have no attachments and answer with an error, which is fine
        const attached = await list(origin, `${base}/contents/${item.id}/attachments`).catch(() => []);
        for (const one of attached) {
          add(
            {
              url: `${origin}${base}/contents/${item.id}/attachments/${one.id}/download`,
              name: clean(one.fileName),
            },
            folder,
            item.id,
          );
        }
      }

      if (container) {
        const children = await list(origin, `${base}/contents/${item.id}/children?limit=100`).catch(() => []);
        // an Ultra document is a folder underneath, but the person sees one page
        const page = item.contentHandler?.isBbPage || hidden;
        const inside = page || !title ? folder : [...folder, title];
        for (const child of children) await visit(child, inside);
      }
    }

    for (const item of await list(origin, `${base}/contents?limit=100`)) await visit(item, []);

    return { name: courseName(info.name) || course, files: [...files.values()], links: [...links.values()] };
  }

  /**
   * Only the course's own name, as a student would say it: "CS480-481-20345 Operating Systems_Theoretical_1"
   * becomes "Operating Systems". Codes, terms and section numbers are dropped.
   */
  function courseName(raw) {
    const full = clean(String(raw || '').replace(/_/g, ' '));
    let name = full
      // a leading code such as "CS480", "NET363-481-12345" or "ISLM 301 -"
      .replace(/^(?:[A-Z]{2,6}\s?\d{3}[A-Z]?(?:[-\s]\d{1,6})*\s*[-:|]?\s*)+/i, '')
      // a trailing part such as "Theoretical 1", "Lab 2", "section 3", "481" or "(12345)"
      .replace(/(?:\s*[-:|(]?\s*(?:theoretical|theory|practical|lab|lecture|section|sec|sem|term|نظري|عملي|شعبة)?\s*\d*\)?)+$/i, '')
      .trim();
    // "Course Content|محتويات المقرر": the first part is enough
    name = name.split(/\s*\|\s*/)[0].trim();
    return name.length >= 3 ? name : full;
  }

  /** The name the server gives a download. */
  function serverName(response) {
    const header = response.headers.get('content-disposition') || '';
    const encoded = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header)?.[1];
    const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header)?.[1];
    for (const value of [encoded?.replace(/"/g, ''), plain, new URL(response.url).pathname.split('/').pop()]) {
      if (!value) continue;
      try {
        const name = clean(decodeURIComponent(value));
        if (/\.\w{1,8}$/.test(name)) return name;
      } catch {
        /* try the next one */
      }
    }
    return '';
  }

  const EXTENSIONS = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'application/zip': 'zip',
    'text/plain': 'txt',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  };

  /** One file with its proper name. */
  async function fetchFile(file, signal) {
    const response = await fetch(file.url, { credentials: 'include', signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const named = /\.\w{1,8}$/.test(file.name);
    // a sign-in page or an error page is not the file
    if (blob.type.startsWith('text/html') && !/\.html?$/i.test(file.name)) throw new Error('not a file');
    const type = EXTENSIONS[blob.type.split(';')[0]];
    const name = named
      ? file.name
      : serverName(response) || `${file.name || 'file'}${type ? `.${type}` : ''}`;
    // Ally names a file the way its address does: ".../xid-41770606_1" is "_41770606_1"
    const xid = /\/xid-(\d+_\d+)/.exec(response.url) || /\/xid-(\d+_\d+)/.exec(file.url);
    return { blob, name, allyId: xid ? `_${xid[1]}` : file.allyId || '' };
  }

  BCD.scan = scan;
  BCD.fetchFile = fetchFile;
  BCD.clean = clean;
})();
