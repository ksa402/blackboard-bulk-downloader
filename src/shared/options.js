/**
 * The download choices, shown both in the popup and on the file list, kept in step.
 */

const BCD = { options: { mode: 'zip', pdf: false, pageButton: true } };

/** Connects #mode radios, the #pdf switch and (in the popup) the #page-button switch to storage. */
BCD.bindOptions = async function (onChange) {
  const radios = [...document.querySelectorAll('input[name="mode"]')];
  const pdf = document.getElementById('pdf');
  const pageButton = document.getElementById('page-button');

  const show = () => {
    radios.forEach((radio) => (radio.checked = radio.value === BCD.options.mode));
    pdf.checked = BCD.options.pdf;
    if (pageButton) pageButton.checked = BCD.options.pageButton;
    onChange?.();
  };

  radios.forEach((radio) =>
    radio.addEventListener('change', () => chrome.storage.local.set({ mode: radio.value })),
  );
  pageButton?.addEventListener('change', () =>
    chrome.storage.local.set({ pageButton: pageButton.checked }),
  );
  pdf.addEventListener('change', async () => {
    // Word and PowerPoint are converted by Blackboard Ally; saying no still converts pictures and text
    if (pdf.checked) {
      await chrome.permissions
        .request({ origins: ['https://*.ally.ac/*', 'https://*.amazonaws.com/*'] })
        .catch(() => {});
    }
    chrome.storage.local.set({ pdf: pdf.checked });
  });

  chrome.storage.onChanged.addListener((changes) => {
    for (const key of Object.keys(BCD.options)) {
      if (changes[key]) BCD.options[key] = changes[key].newValue;
    }
    show();
  });
  Object.assign(BCD.options, await chrome.storage.local.get(BCD.options));
  show();
};
