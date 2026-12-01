/* global document, navigator, fetch, File */
// The images page's buttons (design doc section 11, "The free route: the share button"): copy a
// caption, and share an image with its caption through the browser's share sheet where the
// browser can share files (Android, iOS, Chrome on Windows and ChromeOS). Elsewhere the share
// button stays hidden: download and copy remain.

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const field = document.getElementById(button.dataset.copy);
    if (!field) return;
    await navigator.clipboard.writeText(field.value);
    button.classList.add('done');
  });
}

const canShareFiles = () => {
  try {
    return (
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] })
    );
  } catch {
    return false;
  }
};

if (canShareFiles()) {
  for (const button of document.querySelectorAll('[data-share]')) {
    button.hidden = false;
    button.addEventListener('click', async () => {
      const caption = document.getElementById(button.dataset.caption)?.value ?? '';
      const response = await fetch(button.dataset.share, { credentials: 'same-origin' });
      const file = new File([await response.blob()], button.dataset.file, { type: 'image/png' });
      // Instagram drops the text it is given: the caption is copied first.
      await navigator.clipboard.writeText(caption).catch(() => undefined);
      await navigator.share({ files: [file], text: caption }).catch(() => undefined);
    });
  }
}
