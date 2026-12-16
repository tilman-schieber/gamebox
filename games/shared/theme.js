/* Shared theme switch. Load in <head> so the page never flashes the wrong theme.
 *
 * The choice is saved in localStorage. Without a saved choice the system
 * setting is used. Any element with [data-theme-toggle] switches the theme.
 */
(function () {
  'use strict';

  const KEY = 'games-theme';
  const root = document.documentElement;

  function savedChoice() {
    try {
      const v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' ? v : null;
    } catch (_) {
      return null;
    }
  }

  function systemChoice() {
    return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  // The button shows the theme it switches to: a sun in dark mode, a moon in light mode.
  const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/>' +
    '<path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/></svg>';

  function labels() {
    const dark = root.dataset.theme === 'dark';
    const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.innerHTML = dark ? SUN : MOON;
      btn.setAttribute('aria-label', label);
      btn.title = label;
    });
  }

  root.dataset.theme = savedChoice() || systemChoice();

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
        root.dataset.theme = next;
        try { localStorage.setItem(KEY, next); } catch (_) { /* not saved, still applied */ }
        labels();
      });
    });
    labels();
  });
})();
