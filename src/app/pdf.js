/**
 * Turns files into PDF. Pictures and plain text are done here in the browser; Word, PowerPoint and
 * Excel files go to the converter on this computer, which uses the installed Office.
 */

(function () {
  'use strict';

  const PICTURE = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'];
  const TEXT = ['txt', 'csv', 'md', 'log', 'c', 'cpp', 'h', 'java', 'py', 'js', 'sql', 'json', 'xml'];
  const OFFICE = ['doc', 'docx', 'docm', 'rtf', 'ppt', 'pptx', 'pptm', 'pps', 'ppsx', 'xls', 'xlsx', 'xlsm'];
  const HOST = 'com.ksa402.course_pdf';
  const CHUNK = 512 * 1024;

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

  /* ---------- Office files, through the converter ---------- */

  const toText = (bytes) => {
    let binary = '';
    for (let at = 0; at < bytes.length; at += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    }
    return btoa(binary);
  };

  let port = null;
  let job = null; // { id, parts, done, timer }
  let missing = false;
  let count = 0;

  function settle(pdf) {
    if (!job) return;
    clearTimeout(job.timer);
    const { done } = job;
    job = null;
    done(pdf);
  }

  function connect() {
    if (port) return true;
    if (!chrome.runtime.connectNative) return false;
    port = chrome.runtime.connectNative(HOST);
    port.onMessage.addListener((message) => {
      if (message.type === 'error' && message.id === job?.id) return settle(null);
      if (message.type !== 'pdf' || message.id !== job?.id) return;
      job.parts.push(Uint8Array.from(atob(message.chunk), (c) => c.charCodeAt(0)));
      if (message.last) settle(new Blob(job.parts, { type: 'application/pdf' }));
    });
    port.onDisconnect.addListener(() => {
      if (/not found|forbidden/i.test(chrome.runtime.lastError?.message || '')) missing = true;
      port = null;
      settle(null);
    });
    return true;
  }

  function fromOffice(blob, ext) {
    if (missing || !connect()) {
      missing = true;
      return Promise.resolve(null);
    }
    return new Promise((done) => {
      const mine = { id: `f${++count}`, parts: [], done };
      job = mine;
      mine.timer = setTimeout(() => {
        BCD.pdf.stop();
      }, 6 * 60 * 1000);
      (async () => {
        for (let at = 0; at === 0 || at < blob.size; at += CHUNK) {
          const bytes = new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer());
          if (job !== mine || !port) return;
          port.postMessage({
            type: 'file',
            id: mine.id,
            ext,
            chunk: toText(bytes),
            last: at + CHUNK >= blob.size,
          });
        }
      })().catch(() => settle(null));
    });
  }

  /* ---------- the converter's installer, carried inside the extension ---------- */

  /** A zip whose install.bat already knows this copy of the extension: extract and run it once. */
  async function installer() {
    const zip = new JSZip();
    // Windows PowerShell needs the byte order mark kept, and cmd needs Windows line endings
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    const crlf = (text) => text.replace(/\r?\n/g, '\r\n');
    for (const name of ['host.ps1', 'host.bat', 'install.ps1', 'uninstall.bat']) {
      const response = await fetch(chrome.runtime.getURL(`converter/${name}`));
      zip.file(name, crlf(decoder.decode(await response.arrayBuffer())));
    }
    zip.file(
      'install.bat',
      crlf(`@echo off
chcp 65001 >nul
title Course PDF converter
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -ExtensionId ${chrome.runtime.id}
echo.
pause
`),
    );
    return zip.generateAsync({ type: 'blob' });
  }

  /** Does the converter answer? */
  function installed() {
    if (!chrome.runtime.sendNativeMessage) return Promise.resolve(false);
    return new Promise((done) => {
      chrome.runtime.sendNativeMessage(HOST, { type: 'ping' }, (reply) => {
        void chrome.runtime.lastError;
        done(reply?.type === 'pong');
      });
    });
  }

  BCD.pdf = {
    installer,
    installed,
    needsConverter: (name) => OFFICE.includes(String(name).split('.').pop().toLowerCase()),
    /** The PDF, or null when this file has to stay as it is. */
    async convert(blob, name) {
      const ext = name.split('.').pop().toLowerCase();
      try {
        if (PICTURE.includes(ext)) return await fromPicture(blob);
        if (TEXT.includes(ext)) return await fromText(blob);
        if (OFFICE.includes(ext)) return await fromOffice(blob, ext);
      } catch {
        /* the original is kept */
      }
      return null;
    },
    /** The download is over: the converter closes Office and ends. */
    close() {
      try {
        port?.postMessage({ type: 'bye' });
      } catch {
        port = null;
      }
      missing = false;
    },
    stop() {
      const old = port;
      port = null;
      old?.disconnect();
      settle(null);
    },
  };
})();
