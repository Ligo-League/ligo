/* global document, location */
// The light/dark switch in the top bar (M-65). A choice is kept in a cookie for a year, so the
// server draws the next page in that look from the start (no white flash); "same as the device"
// removes it. The cookie holds only `light` or `dark`, and the server ignores anything else.

const COOKIE = 'ligo_theme';
const root = document.documentElement;

const remember = (choice) => {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie =
    choice === 'auto'
      ? `${COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
      : `${COOKIE}=${choice}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
};

for (const group of document.querySelectorAll('[data-theme-switch]')) {
  const buttons = [...group.querySelectorAll('[data-theme-choice]')];
  for (const button of buttons) {
    button.addEventListener('click', () => {
      const choice = button.dataset.themeChoice;
      if (choice === 'auto') delete root.dataset.theme;
      else root.dataset.theme = choice;
      remember(choice);
      for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
    });
  }
  group.hidden = false;
}
