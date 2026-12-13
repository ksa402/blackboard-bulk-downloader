/**
 * blackboard-bulk-downloader: the page that lists a course's files and downloads them.
 */

(async function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const origin = params.get('origin') || '';
  const course = params.get('course') || '';

  let phase = 'scanning'; // scanning | ready | working | finished | error
  let data = { name: '', files: [], links: [] };
  let found = 0;
  let problem = 'scanFailed';
  let progress = { done: 0, total: 0, step: '', file: null };
  let summary = null; // { saved, failed, kept, stopped }
  let abort = null;
  let pdfProblem = ''; // why some files could not become PDF

  const selected = () => data.files.filter((file) => file.selected);

  function render() {
    const status = {
      scanning: () => `${UI.t('scanning')} ${found || ''}`,
      ready: () => (data.files.length ? UI.t('found', data.files.length) : UI.t('none')),
      working: () => `${Math.round((100 * progress.done) / (progress.total || 1))}%`,
      finished: () => (summary.stopped ? UI.t('stopped') : UI.t('done', summary.saved)),
      error: () => UI.t(problem),
    };
    $('state-text').textContent = status[phase]();
    $('state').dataset.state = phase === 'error' ? 'warn' : phase === 'scanning' ? 'idle' : 'on';
    $('course').textContent = data.name || 'Blackboard';

    const listed = phase !== 'scanning' && phase !== 'error' && data.files.length > 0;
    $('list-section').hidden = !listed;
    $('choose').hidden = !listed || phase === 'working';
    $('download').hidden = !listed || phase === 'working';
    $('download').textContent = UI.t('download', selected().length);
    $('download').disabled = !selected().length;
    $('stop').hidden = phase !== 'working';
    $('retry').hidden = phase !== 'error';
    // the working panel: count, share done, the file, and what is being done to it
    const working = phase === 'working';
    const share = Math.round((100 * progress.done) / (progress.total || 1));
    $('now').hidden = !working;
    $('now-count').textContent = UI.t('nowCount', Math.min(progress.done + 1, progress.total), progress.total);
    $('now-percent').textContent = `${share}%`;
    $('now-bar').style.width = `${Math.max(share, 3)}%`;
    $('now-file').textContent = progress.file?.label.textContent || '';
    $('now-step').textContent = progress.step ? UI.t(progress.step) : '';
    document.title = working ? `(${share}%) ${UI.t('title')}` : UI.t('title');

    // the chosen files cannot change once the download has started
    $('list-section').toggleAttribute('data-locked', working);
    $('all').disabled = working;
    data.files.forEach((file) => file.box && (file.box.disabled = working));
    folderBoxes.forEach(({ box }) => (box.disabled = working));

    const notes = [];
    if (phase === 'finished') {
      if (summary.failed) notes.push(UI.t('failed', summary.failed));
      if (summary.kept) notes.push(UI.t('kept', summary.kept));
      if (summary.kept && pdfProblem) notes.push(UI.t(pdfProblem));
    }
    if (listed && data.links.length) notes.push(UI.t('links', data.links.length));
    $('notice').hidden = !notes.length;
    $('notice').textContent = notes.join('. ');
    $('notice').dataset.kind = summary?.failed ? 'error' : '';

    for (const file of data.files) {
      if (!file.mark) continue;
      const kind = { failed: 'error', done: 'success', busy: 'busy' }[file.state] || '';
      file.mark.dataset.kind = kind;
      file.mark.textContent = { done: '✓', failed: UI.t('rowFailed'), kept: UI.t('rowKept') }[file.state] || '';
    }
  }

  // the instructor's page (a CV and a photo) is rarely wanted: it starts unticked
  const INSTRUCTOR = /about\s+(the\s+)?instructors?|instructor\s+info|معلومات\s+عضو\s+هيئة\s+التدريس|عن\s+(المحاضر|الأستاذ|المدرس)/i;
  const folderBoxes = [];

  /** A folder's box is ticked when all its files are, half-ticked when some are. */
  function syncFolders() {
    for (const { box, files } of folderBoxes) {
      const on = files.filter((file) => file.selected).length;
      box.checked = on === files.length;
      box.indeterminate = on > 0 && on < files.length;
    }
    $('all').checked = data.files.every((one) => one.selected);
  }

  function drawList() {
    const rows = [];
    let folder = null;
    folderBoxes.length = 0;
    for (const file of data.files) {
      const path = file.folder.join(' / ');
      if (path !== folder) {
        folder = path;
        const heading = document.createElement('li');
        heading.className = 'folder';
        heading.innerHTML = '<label><input type="checkbox" /><span dir="auto"></span></label>';
        heading.querySelector('span').textContent = path || data.name;
        // the folder and every folder inside it
        const inside = data.files.filter(
          (one) => one.folder.length >= file.folder.length && file.folder.every((part, i) => one.folder[i] === part),
        );
        const box = heading.querySelector('input');
        folderBoxes.push({ box, files: inside });
        box.addEventListener('change', () => {
          if (phase === 'working') return;
          inside.forEach((one) => (one.selected = one.box.checked = box.checked));
          syncFolders();
          render();
        });
        rows.push(heading);
      }
      const row = document.createElement('li');
      row.innerHTML = '<label class="file"><input type="checkbox" /><span dir="auto"></span><em></em></label>';
      row.querySelector('span').textContent = file.name || '…';
      file.box = row.querySelector('input');
      file.label = row.querySelector('span');
      file.mark = row.querySelector('em');
      file.selected = !file.folder.some((part) => INSTRUCTOR.test(part));
      file.box.checked = file.selected;
      file.box.addEventListener('change', () => {
        if (phase === 'working') return;
        file.selected = file.box.checked;
        syncFolders();
        render();
      });
      rows.push(row);
    }
    $('list').replaceChildren(...rows);
    syncFolders();
  }

  async function scan() {
    phase = 'scanning';
    found = 0;
    render();
    try {
      // only Blackboard's own addresses are ever read with the person's session
      if (!/^https:\/\/[\w.-]+(:\d+)?$/.test(origin) || !/^_\d+_\d+$/.test(course)) {
        throw new Error('address');
      }
      data = await BCD.scan(origin, course, (count) => {
        found = count;
        render();
      });
      data.files.sort((a, b) => a.folder.join('/').localeCompare(b.folder.join('/')));
      drawList();
      phase = 'ready';
    } catch (error) {
      problem = error.status === 401 ? 'signIn' : 'scanFailed';
      phase = 'error';
    }
    render();
  }

  /** "name (2).pdf" when the same name is already taken in that folder. */
  function unique(taken, path) {
    const dot = path.lastIndexOf('.');
    const [stem, ext] = dot > path.lastIndexOf('/') ? [path.slice(0, dot), path.slice(dot)] : [path, ''];
    let name = path;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${stem} (${i})${ext}`;
    taken.add(name.toLowerCase());
    return name;
  }

  async function save(blob, filename) {
    const url = URL.createObjectURL(blob);
    // noted for the background, which insists on this name (see background.js)
    await chrome.storage.session.set({ [`name:${url}`]: filename });
    try {
      await chrome.downloads.download({ url, filename, conflictAction: 'uniquify' });
    } catch {
      // a character the browser refuses in a name: keep the ending, lose the rest
      const ext = /\.\w{1,8}$/.exec(filename)?.[0] || '';
      await chrome.downloads.download({ url, filename: `course-file${ext}`, conflictAction: 'uniquify' });
    }
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
  }

  async function download() {
    const files = selected();
    const { mode, pdf, keepPictures } = BCD.options;
    const zip = mode === 'zip' ? new JSZip() : null;
    const taken = new Set();
    const courseFolder = BCD.clean(data.name) || 'course';
    abort = new AbortController();
    summary = { saved: 0, failed: 0, kept: 0, stopped: false };
    progress = { done: 0, total: files.length, step: '' };
    phase = 'working';
    data.files.forEach((file) => (file.state = ''));
    render();

    for (const file of files) {
      if (abort.signal.aborted) break;
      file.state = 'busy';
      progress.file = file;
      progress.step = 'fetching';
      render();
      file.mark.closest('li').scrollIntoView({ block: 'nearest' });
      try {
        let { blob, name, allyId } = await BCD.fetchFile(file, abort.signal);
        let kept = false;
        // a file that is already a PDF is saved as it is, as if the PDF option were off,
        // even when its name does not say so ("Lecture 1.2"): known by its type or its first bytes
        const isPdf =
          /\.pdf$/i.test(name) ||
          /^application\/(x-)?pdf/i.test(blob.type) ||
          (await blob.slice(0, 1024).text()).includes('%PDF-');
        if (isPdf && !/\.pdf$/i.test(name)) name += '.pdf';
        const picture = /\.(jpe?g|png|gif|webp|bmp)$/i.test(name);
        if (pdf && !isPdf && !(keepPictures && picture)) {
          const kind = BCD.pdf.kind(name);
          if (kind) {
            progress.step = kind === 'local' ? 'convertingHere' : 'converting';
            render();
            const converted = await BCD.pdf.convert(blob, name, { origin, course, file, allyId, signal: abort.signal });
            if (converted) [blob, name] = [converted, name.replace(/\.\w{1,8}$/, '') + '.pdf'];
            else kept = true;
            progress.step = '';
          } else {
            kept = true;
          }
        }
        file.label.textContent = name;
        const path = unique(taken, [...file.folder, name].join('/'));
        if (zip) zip.file(path, blob);
        else await save(blob, `${courseFolder}/${path}`);
        file.state = kept ? 'kept' : 'done';
        summary.saved++;
        if (kept) summary.kept++;
      } catch {
        if (abort.signal.aborted) break;
        file.state = 'failed';
        summary.failed++;
      }
      progress.done++;
      render();
    }

    summary.stopped = abort.signal.aborted;
    pdfProblem = BCD.pdf.takeProblem();

    // what was gathered before a stop is still worth having
    if (summary.saved) {
      if (data.links.length) {
        const text = data.links.map((link) => `${link.title}\r\n${link.url}\r\n`).join('\r\n');
        const blob = new Blob([`﻿${text}`], { type: 'text/plain' });
        const name = `${UI.t('linksFile')}.txt`;
        if (zip) zip.file(unique(taken, name), blob);
        else await save(blob, `${courseFolder}/${name}`);
      }
      if (zip) {
        progress.step = 'packing';
        progress.file = null;
        progress.done = progress.total - 1;
        render();
        // lecture files are already compressed, so they are only stored
        await save(await zip.generateAsync({ type: 'blob', compression: 'STORE' }), `${courseFolder}.zip`);
      }
    }
    phase = 'finished';
    render();
  }

  $('all').addEventListener('change', () => {
    data.files.forEach((file) => (file.selected = file.box.checked = $('all').checked));
    syncFolders();
    render();
  });
  $('download').addEventListener('click', download);
  $('stop').addEventListener('click', () => abort?.abort());
  $('retry').addEventListener('click', scan);
  window.addEventListener('beforeunload', (event) => {
    if (phase === 'working') event.preventDefault();
  });

  UI.start(WORDS, render);
  await BCD.bindOptions(() => {
    render();
  });
  scan();
})();
