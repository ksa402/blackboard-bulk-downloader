/**
 * Turns files into PDF without installing anything. Word and PowerPoint files are converted by
 * Blackboard's own Ally service (its "Tagged PDF" alternative format); pictures and plain text are
 * drawn into a PDF here in the browser.
 */

(function () {
  'use strict';

  const PICTURE = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'];
  const TEXT = ['txt', 'csv', 'md', 'log', 'c', 'cpp', 'h', 'java', 'py', 'js', 'sql', 'json', 'xml'];
  const VIEWER = ['doc', 'docx', 'ppt', 'pptx', 'pps', 'ppsx', 'pot', 'potx', 'xls', 'xlsx', 'odt', 'odp', 'ods', 'rtf'];
  const ALLY = ['doc', 'docx', 'ppt', 'pptx', 'pps', 'ppsx', 'pot', 'potx', 'odt', 'odp', 'rtf', 'html', 'htm'];

  /* ---------- a small PDF made of one JPEG per page ---------- */

  async function writePdf(pages) {
    const encoder = new TextEncoder();
    const parts = [];
    const offsets = [];
    let length = 0;
    const push = (data) => {
      const bytes = typeof data === 'string' ? encoder.encode(data) : data;
      parts.push(bytes);
      length += bytes.length;
    };
    const object = (id, body, stream) => {
      offsets[id] = length;
      push(`${id} 0 obj\n${body}\n`);
      if (stream) {
        push('stream\n');
        push(stream);
        push('\nendstream\n');
      }
      push('endobj\n');
    };

    push('%PDF-1.4\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
    object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
    for (let i = 0; i < pages.length; i++) {
      const { jpeg, width, height } = pages[i];
      const id = 3 + i * 3;
      // pages are as wide as A4
      const w = 595;
      const h = Math.round((595 * height) / width);
      const draw = `q ${w} 0 0 ${h} 0 0 cm /I Do Q`;
      object(
        id,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /I ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`,
      );
      object(id + 1, `<< /Length ${draw.length} >>`, encoder.encode(draw));
      object(
        id + 2,
        `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`,
        jpeg,
      );
    }
    const start = length;
    const total = 3 + pages.length * 3;
    push(`xref\n0 ${total}\n0000000000 65535 f \n`);
    for (let id = 1; id < total; id++) push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
    push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  async function page(canvas) {
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
  }

  async function fromPicture(blob) {
    const image = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, image.width, image.height);
    context.drawImage(image, 0, 0);
    return writePdf([await page(canvas)]);
  }

  async function fromText(blob) {
    const text = (await blob.text()).replace(/\r/g, '').replace(/\t/g, '    ');
    const [width, height, margin, step] = [1240, 1754, 90, 34];
    const probe = new OffscreenCanvas(1, 1).getContext('2d');
    const font = "22px Consolas, 'Segoe UI', Tahoma, monospace";
    probe.font = font;

    const lines = [];
    for (const raw of text.split('\n')) {
      let rest = raw;
      do {
        let cut = rest.length;
        while (cut > 1 && probe.measureText(rest.slice(0, cut)).width > width - margin * 2) {
          cut = Math.floor(cut * 0.9);
        }
        const space = rest.lastIndexOf(' ', cut);
        if (cut < rest.length && space > cut / 2) cut = space + 1;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      } while (rest);
    }

    const perPage = Math.floor((height - margin * 2) / step);
    const pages = [];
    for (let at = 0; at < lines.length && pages.length < 300; at += perPage) {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      context.fillStyle = '#111';
      context.font = font;
      lines.slice(at, at + perPage).forEach((line, i) => {
        const arabic = /[֐-ࣿ]/.test(line);
        context.direction = arabic ? 'rtl' : 'ltr';
        context.textAlign = arabic ? 'right' : 'left';
        context.fillText(line, arabic ? width - margin : margin, margin + step * (i + 1));
      });
      pages.push(await page(canvas));
    }
    return writePdf(pages);
  }

  /* ---------- Office files, through Blackboard's inline preview (fast), with Ally fallback ---------- */

  const VIEWER_TIMEOUT_MS = 45_000;
  const MAX_CONVERSION_MS = 45_000;
  const REQUEST_TIMEOUT_MS = 25_000;
  const DOWNLOAD_TIMEOUT_MS = 60_000;
  const POLL_INTERVAL_MS = 1500;

  let problem = ''; // '' | 'allyMissing'
  let allyConfig = null; // { origin, base, clientId } | { origin, missing: true } | null

  function abortError() {
    return new DOMException('Aborted', 'AbortError');
  }

  function sleep(ms, signal) {
    if (signal?.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(abortError());
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  async function fetchWithTimeout(url, options, timeoutMs, signal) {
    if (signal?.aborted) throw abortError();
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal.reason);
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /** A Blackboard tab of this site, used only as a fallback if direct API calls are blocked. */
  async function courseTab(origin, course) {
    const tabs = await chrome.tabs.query({ url: `${origin}/*` });
    return tabs.find((tab) => tab.url.includes(course)) || tabs[0] || null;
  }

  async function tabJson(origin, course, path, signal) {
    const tab = await courseTab(origin, course);
    if (!tab) throw new Error('no tab');
    let timer;
    let onAbort;
    try {
      const answer = await Promise.race([
        chrome.tabs.sendMessage(tab.id, { type: 'ALLY_JSON', path }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), 15_000);
          if (signal) {
            onAbort = () => reject(abortError());
            if (signal.aborted) onAbort();
            else signal.addEventListener('abort', onAbort, { once: true });
          }
        }),
      ]);
      if (!answer || answer.error) throw new Error(answer?.error || 'failed');
      return answer.data;
    } finally {
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener('abort', onAbort);
    }
  }

  /** Reads a Blackboard JSON endpoint directly (avoiding background-tab throttling), with tab fallback. */
  async function bbJson(origin, course, path, signal) {
    try {
      const response = await fetchWithTimeout(
        new URL(path, origin),
        { credentials: 'include', headers: { Accept: 'application/json' } },
        REQUEST_TIMEOUT_MS,
        signal,
      );
      if (response.ok) return await response.json();
      if (response.status !== 401 && response.status !== 403) {
        throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
      }
    } catch (error) {
      if (signal?.aborted || error.status) throw error;
    }
    return tabJson(origin, course, path, signal);
  }

  async function getAllyConfig(origin, course, signal) {
    if (allyConfig?.origin === origin) {
      if (allyConfig.missing) throw new Error('no ally');
      return allyConfig;
    }
    const config = await bbJson(origin, course, '/learn/api/v1/ally/config', signal).catch((error) => {
      if (signal?.aborted) throw error;
      if (error.status === 404) return { serviceAvailable: false };
      throw error;
    });
    if (!config?.serviceAvailable || !config.javascriptUrl) {
      allyConfig = { origin, missing: true };
      throw new Error('no ally');
    }
    const base = new URL(config.javascriptUrl).origin;
    const clientId = String(config.clientId || '');
    if (!/^https:\/\/[\w-]+\.ally\.ac$/.test(base) || !/^\d+$/.test(clientId)) {
      allyConfig = { origin, missing: true };
      throw new Error('no ally');
    }
    allyConfig = { origin, base, clientId };
    return allyConfig;
  }

  async function getAllyToken(origin, course, file, signal) {
    const ids = [file.contentId, file.parentContentId].filter(
      (id, i, list) => id && /^_\d+_\d+$/.test(id) && list.indexOf(id) === i,
    );
    let lastError = new Error('no contentId');
    for (const id of ids) {
      try {
        const data = await bbJson(origin, course, `/learn/api/v1/courses/${course}/ally/content/${id}/token`, signal);
        if (data?.authToken) return data.authToken;
      } catch (error) {
        if (signal?.aborted) throw error;
        lastError = error;
      }
    }
    throw lastError;
  }

  function decodeJwtFileIds(token) {
    try {
      const raw = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = raw.padEnd(raw.length + ((4 - (raw.length % 4)) % 4), '=');
      const payload = JSON.parse(atob(padded));
      return Array.isArray(payload.fileIds) ? payload.fileIds : [];
    } catch {
      return [];
    }
  }

  /** Polls Ally's process status endpoint (as Ally's own UI does) until Succeeded, Failed, or deadline. */
  async function waitForProcess(base, processId, deadline, signal) {
    const statusUrl = `${base}/api/v1/processes/${encodeURIComponent(processId)}`;
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now();
      await sleep(Math.min(POLL_INTERVAL_MS, remaining), signal);
      if (Date.now() >= deadline) throw new Error('timeout');
      const response = await fetchWithTimeout(
        statusUrl,
        { headers: { Accept: 'application/json' } },
        Math.min(REQUEST_TIMEOUT_MS, Math.max(5000, deadline - Date.now())),
        signal,
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const state = await response.json().catch(() => ({}));
      if (state.status === 'Succeeded') return;
      if (/fail|error/i.test(String(state.status || ''))) throw new Error('ally process failed');
    }
    throw new Error('timeout');
  }

  function toInlineUrl(rawUrl, origin) {
    try {
      const url = new URL(rawUrl, origin);
      if (url.origin !== origin || !/\/bbcswebdav\//i.test(url.pathname)) return '';
      url.searchParams.set('locale', 'en_US');
      url.searchParams.set('isInlineRender', 'true');
      url.searchParams.set('xythos-download', 'true');
      url.searchParams.set('render', 'inline');
      return url.href;
    } catch {
      return '';
    }
  }

  /** Finds the Blackboard /bbcswebdav/ inline-preview URL for a course file. */
  async function resolveViewerUrl(origin, course, file, allyId, signal) {
    const direct = toInlineUrl(file.url, origin);
    if (direct) return direct;

    if (/^_\d+_\d+$/.test(course) && /^_\d+_\d+$/.test(file.contentId || '')) {
      try {
        const res = await fetchWithTimeout(
          new URL(`/learn/api/v1/courses/${course}/contents/${file.contentId}`, origin),
          { credentials: 'include', headers: { Accept: 'application/json' } },
          15_000,
          signal,
        );
        if (res.ok) {
          const item = await res.json().catch(() => ({}));
          const detail = item?.contentDetail?.['resource/x-bb-file']?.file;
          const fromItem = toInlineUrl(detail?.viewerUrl || detail?.permanentUrl || '', origin);
          if (fromItem) return fromItem;
        }
      } catch (error) {
        if (signal?.aborted) throw error;
      }
    }

    const pid = /^_(\d+)_\d+$/.exec(file.contentId || '')?.[1];
    const rid = /^_(\d+_\d+)$/.exec(allyId || file.attachmentId || '')?.[1];
    if (pid && rid) return toInlineUrl(`/bbcswebdav/pid-${pid}-dt-content-rid-${rid}/xid-${rid}`, origin);
    if (rid) return toInlineUrl(`/bbcswebdav/xid-${rid}`, origin);
    return '';
  }

  /**
   * Blackboard's own inline document viewer (basic-doc-viewer): converts Word, PowerPoint, Excel and
   * OpenOffice files to PDF in ~0.5-3 seconds without waiting for Ally.
   */
  async function fromDocViewer(origin, course, file, allyId, signal) {
    const inlineUrl = await resolveViewerUrl(origin, course, file, allyId, signal);
    if (!inlineUrl) return null;

    const preview = await fetchWithTimeout(inlineUrl, { credentials: 'include' }, REQUEST_TIMEOUT_MS, signal);
    if (!preview.ok) return null;

    if (/^application\/(x-)?pdf/i.test(preview.headers.get('content-type') || '')) {
      const direct = await preview.blob();
      if ((await direct.slice(0, 1024).text()).includes('%PDF-')) {
        return new Blob([direct], { type: 'application/pdf' });
      }
      return null;
    }

    let finalUrl;
    try {
      finalUrl = new URL(preview.url);
    } catch {
      return null;
    }
    const params = finalUrl.searchParams;
    if (params.get('status') === 'failed') return null;
    const tenantId = params.get('tenantId');
    const hash = params.get('hash');
    const rawOriginalUrl = (
      finalUrl.search
        .slice(1)
        .split('&')
        .find((part) => part.startsWith('originalUrl=')) || ''
    ).slice('originalUrl='.length);
    if (!tenantId || !hash || !rawOriginalUrl) return null;

    let pdfUrl = params.get('pdfUrl') || '';
    if (!pdfUrl) {
      const deadline = Date.now() + VIEWER_TIMEOUT_MS;
      let checkUrl = `${finalUrl.origin}/api/v1/tenants/${encodeURIComponent(tenantId)}/documents/${encodeURIComponent(hash)}?url=${rawOriginalUrl}`;
      for (let attempt = 0; attempt < 30 && Date.now() < deadline; attempt++) {
        const response = await fetchWithTimeout(
          checkUrl,
          { headers: { Accept: 'application/json' } },
          Math.min(REQUEST_TIMEOUT_MS, Math.max(5000, deadline - Date.now())),
          signal,
        );
        if (response.status !== 200) return null;
        const info = await response.json().catch(() => ({}));
        if (info.status === 'done') {
          pdfUrl = info.urls?.pdf || '';
          break;
        }
        if (info.status === 'failed') return null;
        if (info.status === 'converting') {
          if (info.urls?.poll) checkUrl = new URL(info.urls.poll, finalUrl.origin).href;
          const remaining = deadline - Date.now();
          if (remaining <= 0) break;
          await sleep(Math.min(1000, remaining), signal);
          continue;
        }
        return null;
      }
    }

    if (!pdfUrl || !/^https:\/\//i.test(pdfUrl)) return null;
    const pdfResponse = await fetchWithTimeout(pdfUrl, {}, DOWNLOAD_TIMEOUT_MS, signal);
    if (!pdfResponse.ok) return null;
    const pdfBlob = await pdfResponse.blob();
    if (!(await pdfBlob.slice(0, 1024).text()).includes('%PDF-')) return null;
    return new Blob([pdfBlob], { type: 'application/pdf' });
  }

  /** Ally's Tagged PDF version of one course file, requested directly from the active extension page; or null. */
  async function fromAlly(origin, course, file, allyId, signal) {
    if (!/^_\d+_\d+$/.test(course) || (!file.contentId && !file.parentContentId)) return null;
    let base;
    let clientId;
    try {
      ({ base, clientId } = await getAllyConfig(origin, course, signal));
    } catch (error) {
      if (signal?.aborted) throw error;
      if (/no ally/.test(error.message)) problem ||= 'allyMissing';
      return null;
    }

    const authToken = await getAllyToken(origin, course, file, signal);
    const files = decodeJwtFileIds(authToken);
    const hint = /^_\d+_\d+$/.test(allyId) ? allyId : '';
    const fileId = files.includes(hint) ? hint : files.length === 1 ? files[0] : hint;
    if (!fileId) return null;

    const formatUrl = `${base}/api/v1/${clientId}/formats/${encodeURIComponent(course)}/${encodeURIComponent(fileId)}/Pdf?acceptTOU=true&formatParam=&asAttachment=true`;
    const deadline = Date.now() + MAX_CONVERSION_MS;
    let deferrals = 0;
    let pdfUrl = '';

    for (let attempt = 0; attempt < 20 && Date.now() < deadline; attempt++) {
      const response = await fetchWithTimeout(
        formatUrl,
        { headers: { Authorization: `Bearer ${authToken}`, Accept: 'application/json' } },
        Math.min(REQUEST_TIMEOUT_MS, Math.max(5000, deadline - Date.now())),
        signal,
      );
      if (!response.ok && response.status !== 202) throw new Error(`HTTP ${response.status}`);
      const answer = await response.json().catch(() => ({}));
      if (answer.url) {
        pdfUrl = answer.url;
        break;
      }
      if (/fail|error/i.test(String(answer.status || ''))) throw new Error('ally failed');
      if (answer.processId) {
        if (++deferrals > 3) throw new Error('too many deferrals');
        await waitForProcess(base, answer.processId, deadline, signal);
        continue;
      }
      if (response.status === 202 || answer.status) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await sleep(Math.min(3000, remaining), signal);
        continue;
      }
      throw new Error('unexpected ally response');
    }
    if (!pdfUrl || !/^https:\/\//i.test(pdfUrl)) return null;

    const pdfResponse = await fetchWithTimeout(pdfUrl, {}, DOWNLOAD_TIMEOUT_MS, signal);
    if (!pdfResponse.ok) throw new Error(`HTTP ${pdfResponse.status}`);
    const pdfBlob = await pdfResponse.blob();
    if (!(await pdfBlob.slice(0, 1024).text()).includes('%PDF-')) return null;
    return new Blob([pdfBlob], { type: 'application/pdf' });
  }

  BCD.pdf = {
    /** How this file is converted to PDF: 'local', 'viewer', 'ally', or '' when it stays as it is. */
    kind(name) {
      const ext = String(name || '').split('.').pop().toLowerCase();
      if (PICTURE.includes(ext) || TEXT.includes(ext)) return 'local';
      if (VIEWER.includes(ext)) return 'viewer';
      if (ALLY.includes(ext)) return 'ally';
      return '';
    },
    /** The PDF, or null when this file has to stay as it is. */
    async convert(blob, name, { origin, course, file, allyId, signal }) {
      const ext = name.split('.').pop().toLowerCase();
      try {
        if (PICTURE.includes(ext)) return await fromPicture(blob);
        if (TEXT.includes(ext)) return await fromText(blob);
        if (VIEWER.includes(ext)) {
          const fast = await fromDocViewer(origin, course, file, allyId, signal).catch((error) => {
            if (signal?.aborted) throw error;
            return null;
          });
          if (fast) return fast;
        }
        if (ALLY.includes(ext)) return await fromAlly(origin, course, file, allyId, signal);
      } catch (error) {
        if (signal?.aborted) throw error;
      }
      return null;
    },
    /** Why files were left as they are, once the download is over. */
    takeProblem() {
      const found = problem;
      problem = '';
      allyConfig = null;
      return found;
    },
  };
})();
