/**
 * The download choices, shown both in the popup and on the file list, kept in step.
 */

const BCD = { options: { mode: 'zip', pdf: false, pageButton: true, quickDownload: true, recordingButton: true } };

/** Connects #mode radios, the #pdf switch and (in the popup) the #page-button switch to storage. */
BCD.bindOptions = async function (onChange) {
  const radios = [...document.querySelectorAll('input[name="mode"]')];
  const pdf = document.getElementById('pdf');
  const pageButton = document.getElementById('page-button');
  const quick = document.getElementById('quick-download');
  const recording = document.getElementById('recording-button');

  const show = () => {
    radios.forEach((radio) => (radio.checked = radio.value === BCD.options.mode));
    pdf.checked = BCD.options.pdf;
    if (pageButton) pageButton.checked = BCD.options.pageButton;
    if (quick) quick.checked = BCD.options.quickDownload;
    if (recording) recording.checked = BCD.options.recordingButton;
    onChange?.();
  };

  radios.forEach((radio) =>
    radio.addEventListener('change', () => chrome.storage.local.set({ mode: radio.value })),
  );
  pageButton?.addEventListener('change', () =>
    chrome.storage.local.set({ pageButton: pageButton.checked }),
  );
  quick?.addEventListener('change', () => chrome.storage.local.set({ quickDownload: quick.checked }));
  recording?.addEventListener('change', () => chrome.storage.local.set({ recordingButton: recording.checked }));
  pdf.addEventListener('change', () => chrome.storage.local.set({ pdf: pdf.checked }));

  chrome.storage.onChanged.addListener((changes) => {
    for (const key of Object.keys(BCD.options)) {
      if (changes[key]) BCD.options[key] = changes[key].newValue;
    }
    show();
  });
  Object.assign(BCD.options, await chrome.storage.local.get(BCD.options));
  show();
};
