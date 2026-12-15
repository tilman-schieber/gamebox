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

  function labels() {
    const next = root.dataset.theme === 'dark' ? 'Light' : 'Dark';
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.textContent = next + ' mode';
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
