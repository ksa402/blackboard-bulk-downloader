/**
 * Turns files into PDF without installing anything. Word and PowerPoint files are converted by
 * Blackboard's own Ally service (its "Tagged PDF" alternative format); pictures and plain text are
 * drawn into a PDF here in the browser.
 */

(function () {
  'use strict';

  const PICTURE = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'];
  const TEXT = ['txt', 'csv', 'md', 'log', 'c', 'cpp', 'h', 'java', 'py', 'js', 'sql', 'json', 'xml'];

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

  /* ---------- everything else, through Blackboard Ally ---------- */

  let problem = ''; // '' | 'allyMissing'

  /** A Blackboard tab of this site: Ally is asked from there, as its own button does. */
  async function courseTab(origin, course) {
    const tabs = await chrome.tabs.query({ url: `${origin}/*` });
    return tabs.find((tab) => tab.url.includes(course)) || tabs[0] || null;
  }

  /** Ally's PDF version of one course file, asked for from the course page; or null. */
  async function fromAlly(origin, course, file, allyId, signal) {
    const tab = await courseTab(origin, course);
    if (!tab || !file.contentId) {
      problem ||= 'allyMissing';
      return null;
    }
    const answer = await chrome.tabs
      .sendMessage(tab.id, { type: 'ALLY_PDF', course, contentId: file.contentId, fileId: allyId })
      .catch(() => ({ error: 'allyMissing' }));
    if (answer?.error === 'allyMissing') problem = 'allyMissing';
    if (!answer?.id) return null;
    const parts = [];
    for (let at = 0; ; ) {
      if (signal?.aborted) return null;
      const piece = await chrome.tabs.sendMessage(tab.id, { type: 'ALLY_PART', id: answer.id, at });
      if (!piece?.chunk && !piece?.last) return null;
      const bytes = Uint8Array.from(atob(piece.chunk), (c) => c.charCodeAt(0));
      parts.push(bytes);
      at += bytes.length;
      if (piece.last) break;
    }
    return new Blob(parts, { type: 'application/pdf' });
  }

  BCD.pdf = {
    /** The PDF, or null when this file has to stay as it is. */
    async convert(blob, name, { origin, course, file, allyId, signal }) {
      const ext = name.split('.').pop().toLowerCase();
      try {
        if (PICTURE.includes(ext)) return await fromPicture(blob);
        if (TEXT.includes(ext)) return await fromText(blob);
        return await fromAlly(origin, course, file, allyId, signal);
      } catch (error) {
        if (signal?.aborted) throw error;
      }
      return null;
    },
    /** Why files were left as they are, once the download is over. */
    takeProblem() {
      const found = problem;
      problem = '';
      return found;
    },
  };
})();
