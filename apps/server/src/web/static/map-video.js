/* global document, fetch, FormData, XMLHttpRequest */
// The Ligo admin's video forms (pages/ligo-admin.ts): the file goes straight to the storage by a
// link signed for it, then the form is sent with the file's key alone.

/** Sends the file, saying how far it is; resolves to whether the storage took it. */
const put = (link, file, onProgress) =>
  new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open(link.method, link.url);
    for (const [name, value] of Object.entries(link.headers)) request.setRequestHeader(name, value);
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress(Math.floor((event.loaded / event.total) * 100));
    });
    request.addEventListener('load', () => resolve(request.status >= 200 && request.status < 300));
    request.addEventListener('error', () => resolve(false));
    request.send(file);
  });

for (const form of document.querySelectorAll('form[data-map-video]')) {
  const button = form.querySelector('button');
  const status = form.querySelector('[data-status]');
  const key = form.querySelector('input[name="key"]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const file = form.querySelector('input[type="file"]').files[0];
    if (!file || button.disabled) return;
    button.disabled = true;
    const fail = () => {
      status.textContent = form.dataset.failed;
      button.disabled = false;
    };
    try {
      const body = new FormData();
      body.set('_csrf', form.querySelector('input[name="_csrf"]').value);
      body.set('name', file.name);
      body.set('size', String(file.size));
      const answer = await fetch(`${form.action}/sign`, { method: 'POST', body });
      const link = await answer.json();
      if (!answer.ok) {
        status.textContent = link.message;
        button.disabled = false;
        return;
      }
      const sent = await put(link, file, (percent) => {
        status.textContent = `${percent} %`;
      });
      if (!sent) return fail();
      key.value = link.key;
      // The form itself, not its submit button: this handler is done.
      form.submit();
    } catch {
      fail();
    }
  });
}
