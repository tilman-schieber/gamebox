/* Gamebox — shared helpers for every game: storage, stats, daily seeds, timer,
 * result card, confirm dialog, toast, sound and the header buttons.
 *
 * Load it in <head> after theme.js. A game calls Gamebox.init({...}) once from
 * its own script; everything else is plain functions. The pure parts (storage,
 * stats maths, dates, rng, formatting) also run in Node for tests.
 *
 * Storage keys are "gamebox:<game id>:<name>", JSON encoded. Stats for a game
 * live in "gamebox:<id>:stats" and are read by the lobby:
 *   { modes: { [mode]: { played, won, streak, maxStreak, best, total, last } },
 *     daily: { last, streak, maxStreak, played, won, days: { [date]: { won, value, text } } } }
 */
(function (root) {
  'use strict';

  const PREFIX = 'gamebox:';
  const DAILY_EPOCH = Date.UTC(2026, 0, 1); // daily #1
  const DAILY_KEEP = 60;                    // days of daily results kept

  // ---------------------------------------------------------------- storage

  function memoryStorage() {
    const m = new Map();
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => { m.set(k, String(v)); },
      removeItem: (k) => { m.delete(k); },
    };
  }

  let backend = null;
  function storage() {
    if (backend) return backend;
    try {
      backend = root.localStorage;
      const probe = PREFIX + '__probe';
      backend.setItem(probe, '1');
      backend.removeItem(probe);
    } catch (_) {
      backend = memoryStorage(); // private mode or blocked: play on without saving
    }
    return backend;
  }

  /** Raw access to any key (for migrating old keys). */
  function readRaw(key) {
    try { return storage().getItem(key); } catch (_) { return null; }
  }
  function removeRaw(key) {
    try { storage().removeItem(key); } catch (_) { /* ignore */ }
  }

  /** A namespaced JSON store for one game. */
  function store(id) {
    const full = (name) => `${PREFIX}${id}:${name}`;
    const api = {
      get(name, fallback = null) {
        const raw = readRaw(full(name));
        if (raw == null) return fallback;
        try { return JSON.parse(raw); } catch (_) { return fallback; }
      },
      set(name, value) {
        try { storage().setItem(full(name), JSON.stringify(value)); } catch (_) { /* full or blocked */ }
      },
      remove(name) { removeRaw(full(name)); },
      /**
       * Move an old un-namespaced key into this store once. `convert` turns the
       * old raw string into the new value (default: JSON.parse, else the string).
       */
      migrate(oldKey, name, convert) {
        const raw = readRaw(oldKey);
        if (raw == null) return;
        if (readRaw(full(name)) == null) {
          let value;
          try { value = convert ? convert(raw) : JSON.parse(raw); } catch (_) { value = raw; }
          if (value != null) api.set(name, value);
        }
        removeRaw(oldKey);
      },
    };
    return api;
  }

  // ---------------------------------------------------------------- dates, rng

  /** Local calendar date as YYYY-MM-DD. */
  function today(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function dayUTC(key) {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  }

  function addDays(key, n) {
    const t = new Date(dayUTC(key) + n * 86400000);
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
  }

  /** Running number of a daily puzzle: 2026-01-01 is #1. */
  function dayNumber(key = today()) {
    return Math.round((dayUTC(key) - DAILY_EPOCH) / 86400000) + 1;
  }

  /** Day of the week of a date key, 0 = Sunday. */
  function weekday(key = today()) {
    return new Date(dayUTC(key)).getUTCDay();
  }

  /** FNV-1a hash of a string to an unsigned 32-bit int. */
  function hash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  /** Deterministic PRNG (mulberry32) returning floats in [0, 1). */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Seed of a game's daily puzzle; `salt` separates variants (e.g. size). */
  function dailySeed(id, key = today(), salt = '') {
    return hash(`gamebox-daily:${id}:${key}:${salt}`);
  }

  // ---------------------------------------------------------------- formatting

  /** Seconds as m:ss, or h:mm:ss from an hour on. */
  function formatTime(secs) {
    const s = Math.max(0, Math.floor(secs || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  }

  // ---------------------------------------------------------------- stats (pure)

  function emptyStats() {
    return { modes: {}, daily: null };
  }

  function emptyMode() {
    return { played: 0, won: 0, streak: 0, maxStreak: 0, best: null, total: 0, last: null };
  }

  /**
   * Fold one finished game into a stats object (returns a new object).
   * result: { mode, won, value, better: 'low'|'high', daily: dateKey|null, variant, text }
 * `variant` names one of several dailies of the same day (say 'hard'): each
 * counts once, and the day counts as solved for the streak once any is.
   * `value` is the game's metric (time, moves, score); it is a best candidate
   * only if the game was won, or always when better is 'high' (score games).
   * Returns { stats, newBest, best, prevBest }.
   */
  function applyResult(stats, result, now = today()) {
    const s = JSON.parse(JSON.stringify(stats || emptyStats()));
    if (!s.modes) s.modes = {};
    const mode = result.mode || 'default';
    // A daily counts once: replaying a recorded day changes nothing. Games with
    // several dailies a day (result.variant, e.g. a difficulty) count each once.
    const seen = result.daily && s.daily && s.daily.days && s.daily.days[result.daily];
    if (seen && (!result.variant || (seen.variants && seen.variants[result.variant]))) {
      const m = s.modes[mode];
      return { stats: s, newBest: false, best: m ? m.best : null, prevBest: m ? m.best : null };
    }
    const m = Object.assign(emptyMode(), s.modes[mode]);
    const won = !!result.won;
    const better = result.better || 'low';
    const hasValue = typeof result.value === 'number' && Number.isFinite(result.value);

    m.played += 1;
    if (won) {
      m.won += 1;
      m.streak += 1;
      m.maxStreak = Math.max(m.maxStreak, m.streak);
    } else {
      m.streak = 0;
    }
    if (hasValue) {
      m.total += result.value;
      m.last = result.value;
    }

    const prevBest = m.best;
    let newBest = false;
    const counts = hasValue && !result.noBest && (won || better === 'high');
    if (counts) {
      if (prevBest == null || (better === 'high' ? result.value > prevBest : result.value < prevBest)) {
        m.best = result.value;
        newBest = prevBest != null; // the first result is a best, but not a "new" one
      }
    }
    s.modes[mode] = m;

    if (result.daily) {
      const key = result.daily;
      const d = Object.assign({ last: null, streak: 0, maxStreak: 0, played: 0, won: 0, days: {} }, s.daily);
      const variantEntry = { won, value: hasValue ? result.value : null, text: result.text || null };
      const day = d.days[key];
      if (day && result.variant) {
        // Another daily of a day already played: the day turns won once any is solved.
        day.variants = Object.assign({}, day.variants, { [result.variant]: variantEntry });
        if (won && !day.won) {
          d.won += 1;
          d.streak = d.last === addDays(key, -1) ? d.streak + 1 : d.last === key ? d.streak : 1;
          d.last = key;
          d.maxStreak = Math.max(d.maxStreak, d.streak);
          Object.assign(day, { won: true, value: variantEntry.value, text: variantEntry.text });
        }
      }
      if (!day) {
        d.played += 1;
        if (won) d.won += 1;
        // A streak counts days in a row on which the daily was solved.
        if (won) {
          d.streak = d.last === addDays(key, -1) ? d.streak + 1 : d.last === key ? d.streak : 1;
          d.last = key;
          d.maxStreak = Math.max(d.maxStreak, d.streak);
        } else if (!result.variant) {
          // With several dailies a day another may still be solved; a day
          // without a win ends the streak through d.last anyway.
          d.streak = 0;
        }
        d.days[key] = Object.assign({}, variantEntry,
          result.variant ? { variants: { [result.variant]: variantEntry } } : null);
        const keys = Object.keys(d.days).sort();
        for (const k of keys.slice(0, Math.max(0, keys.length - DAILY_KEEP))) delete d.days[k];
      }
      s.daily = d;
    }
    return { stats: s, newBest, best: m.best, prevBest };
  }

  /** The daily streak as it stands today: it lapses if yesterday was missed. */
  function currentDailyStreak(stats, now = today()) {
    const d = stats && stats.daily;
    if (!d || !d.last) return 0;
    return d.last === now || d.last === addDays(now, -1) ? d.streak : 0;
  }

  /** Today's daily result of a stats object, or null. */
  function dailyResult(stats, key = today()) {
    return (stats && stats.daily && stats.daily.days && stats.daily.days[key]) || null;
  }

  const Gamebox = {
    store, readRaw, removeRaw, today, addDays, dayNumber, weekday, hash, rng, dailySeed,
    formatTime, emptyStats, applyResult, currentDailyStreak, dailyResult,
    _setStorage(s) { backend = s; },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Gamebox;
  root.Gamebox = Gamebox;
  if (typeof document === 'undefined') return;

  // ================================================================ browser

  // Offline support: one service worker at the site root caches every game.
  // Not on file:// (service workers need http/https).
  const here = document.currentScript && document.currentScript.src;
  if (here && 'serviceWorker' in navigator && /^https?:$/.test(root.location.protocol)) {
    root.addEventListener('load', () => {
      navigator.serviceWorker.register(new URL('../../sw.js', here), { scope: new URL('../../', here).href })
        .catch(() => { /* offline support is optional */ });
    });
  }

  const reducedMotion = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  Gamebox.reducedMotion = reducedMotion;

  let game = null; // { id, title, store, metric, modeLabel }

  const ICONS = {
    stats: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V11M12 20V4M19 20v-6"/></svg>',
    soundOn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
    soundOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>',
  };

  /**
   * Set up the page for a game.
   * opts: {
   *   id, title,
   *   metric: { label: 'Best time', better: 'low'|'high', format: (v) => string,
   *             noWins: true for score games where every game simply ends (shows averages, not win %) },
   *   modes: { [modeId]: 'Label' } or a function modeId => label,
   *   daily: true if the game has a daily puzzle (shows the daily row in stats),
   *   stats: false to hide the stats button,
   *   hideMetric: [modeId] — modes whose stats card shows no best (e.g. a "levels cleared" count),
   * }
   * Returns the game's store.
   */
  function init(opts) {
    game = Object.assign({ modes: {}, daily: false }, opts);
    game.metric = Object.assign({ label: 'Best', better: 'low', format: String }, opts.metric);
    game.store = store(game.id);
    game.hideMetric = game.hideMetric || [];
    game.modeLabel = typeof game.modes === 'function' ? game.modes : (id) => game.modes[id] || id;
    buildHeaderButtons();
    foldHelp();
    // Close the sound context politely when the page goes away; nothing else to do.
    return game.store;
  }

  function buildHeaderButtons() {
    const toggle = document.querySelector('[data-theme-toggle]');
    if (!toggle || toggle.parentElement.classList.contains('header-buttons')) return;
    const wrap = document.createElement('div');
    wrap.className = 'header-buttons';
    toggle.replaceWith(wrap);

    if (game.stats !== false) {
      const statsBtn = iconButton('stats', 'Statistics');
      statsBtn.addEventListener('click', () => showStats());
      wrap.appendChild(statsBtn);
    }
    const soundBtn = iconButton('sound', '');
    const renderSound = () => {
      soundBtn.innerHTML = soundEnabled() ? ICONS.soundOn : ICONS.soundOff;
      const label = soundEnabled() ? 'Turn sound off' : 'Turn sound on';
      soundBtn.setAttribute('aria-label', label);
      soundBtn.title = label;
      soundBtn.setAttribute('aria-pressed', String(soundEnabled()));
    };
    soundBtn.addEventListener('click', () => {
      setSound(!soundEnabled());
      renderSound();
      if (soundEnabled()) sound('tap');
    });
    renderSound();
    wrap.appendChild(soundBtn);
    wrap.appendChild(toggle);
  }

  /**
   * Put the game's help paragraphs (.help) into a "How to play" section.
   * It is open on the first visit and then remembers whether it was left open.
   */
  function foldHelp() {
    const helps = [...document.querySelectorAll('.container > .help')];
    if (!helps.length) return;
    const details = document.createElement('details');
    details.className = 'how-to';
    const summary = document.createElement('summary');
    summary.textContent = 'How to play';
    helps[0].before(details);
    details.append(summary, ...helps);
    details.open = game.store.get('help-open', true);
    details.addEventListener('toggle', () => game.store.set('help-open', details.open));
  }

  function iconButton(kind, label) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-toggle icon-btn';
    b.dataset.kind = kind;
    if (ICONS[kind]) b.innerHTML = ICONS[kind];
    if (label) { b.setAttribute('aria-label', label); b.title = label; }
    return b;
  }

  // ---------------------------------------------------------------- stats (browser)

  function loadStats(id = game && game.id) {
    return store(id).get('stats', null) || emptyStats();
  }

  /**
   * Record a finished game. result: { mode, won, value, daily: true|dateKey, text, noBest }.
   * `text` (the daily share text) may be a function (info) => string, called with the
   * returned info, so it can mention the new streak.
   * `better` comes from init's metric unless given.
   * Returns { newBest, best, prevBest, streak, dailyStreak, text }.
   */
  function record(result) {
    const r = Object.assign({ better: game.metric.better }, result);
    if (r.daily === true) r.daily = today();
    const textFn = typeof r.text === 'function' ? r.text : null;
    if (textFn) r.text = null;
    const out = applyResult(loadStats(), r);
    const m = out.stats.modes[r.mode || 'default'];
    const info = {
      newBest: out.newBest,
      best: out.best,
      prevBest: out.prevBest,
      streak: m.streak,
      dailyStreak: currentDailyStreak(out.stats),
    };
    // A text callback can use the streak that this very result produced.
    if (textFn) {
      info.text = textFn(info);
      const day = r.daily && out.stats.daily.days[r.daily];
      if (day && day.text == null) day.text = info.text;
      const v = day && r.variant && day.variants && day.variants[r.variant];
      if (v && v.text == null) v.text = info.text;
    } else {
      info.text = r.text || null;
    }
    game.store.set('stats', out.stats);
    return info;
  }

  /**
   * Put a best carried over from an older save into the stats, if it beats
   * what is stored (played counts are left alone). For key migrations.
   */
  function seedBest(mode, value, better = game.metric.better) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
    const s = loadStats();
    const m = Object.assign(emptyMode(), s.modes[mode]);
    if (m.best == null || (better === 'high' ? value > m.best : value < m.best)) {
      m.best = value;
      s.modes[mode] = m;
      game.store.set('stats', s);
    }
  }

  /** Best value of a mode, or null. */
  function best(mode = 'default') {
    const m = loadStats().modes[mode];
    return m ? m.best : null;
  }

  /** Today's daily result for this game, or null. */
  function dailyToday() {
    return dailyResult(loadStats());
  }

  function showStats() {
    const s = loadStats();
    const body = document.createElement('div');
    body.className = 'gb-stats';

    if (game.daily) {
      const d = s.daily || { played: 0, won: 0, maxStreak: 0 };
      body.appendChild(statsSection(`Daily #${dayNumber()}`, [
        ['Played', d.played || 0],
        ...(game.metric.noWins ? [] : [['Solved', d.won || 0]]),
        ['Streak', currentDailyStreak(s)],
        ['Max streak', d.maxStreak || 0],
        // Games with several dailies a day show their bests per daily below.
        ...(s.modes.daily || !Object.keys(s.modes).some((id) => id.startsWith('daily-'))
          ? [[game.metric.label, s.modes.daily && s.modes.daily.best != null ? game.metric.format(s.modes.daily.best) : '–']]
          : []),
      ], dailyShare(dailyResult(s))));
    }

    // Daily games record their dailies under mode "daily"; that is shown above.
    const modes = Object.keys(s.modes || {}).filter((id) => !(game.daily && id === 'daily'));
    if (!modes.length && !game.daily) {
      const p = document.createElement('p');
      p.className = 'gb-empty';
      p.textContent = 'No games finished yet.';
      body.appendChild(p);
    }
    for (const id of modes) {
      const m = s.modes[id];
      const cells = [['Played', m.played]];
      if (game.metric.better === 'high' && game.metric.noWins) {
        cells.push(['Average', m.played && m.total ? game.metric.format(Math.round(m.total / m.played)) : '–']);
      } else {
        cells.push(['Won', m.played ? `${Math.round((100 * m.won) / m.played)}%` : '–']);
        cells.push(['Streak', m.streak], ['Max streak', m.maxStreak]);
      }
      if (!game.hideMetric.includes(id)) cells.push([game.metric.label, m.best == null ? '–' : game.metric.format(m.best)]);
      body.appendChild(statsSection(game.modeLabel(id), cells));
    }

    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'btn ghost gb-reset';
    reset.textContent = 'Reset statistics';
    reset.addEventListener('click', async () => {
      close();
      const ok = await confirm({ title: 'Reset statistics?', message: `All ${game.title} statistics and best results are deleted.`, ok: 'Reset', danger: true });
      if (ok) { game.store.remove('stats'); if (game.onReset) game.onReset(); toast('Statistics reset'); }
    });
    body.appendChild(reset);

    const close = modal(`${game.title} statistics`, body, [{ label: 'Close', primary: true }]);
  }

  /** Share text of a day: every daily of it when the game has several. */
  function dailyShare(day) {
    if (!day) return null;
    const texts = day.variants ? Object.values(day.variants).map((v) => v.text).filter(Boolean) : [];
    return texts.length ? texts.join('\n') : day.text;
  }

  function statsSection(title, cells, share) {
    const sec = document.createElement('section');
    const h = document.createElement('h3');
    h.textContent = title;
    const grid = document.createElement('div');
    grid.className = 'gb-stat-grid';
    for (const [label, value] of cells) {
      const c = document.createElement('div');
      const v = document.createElement('strong');
      v.textContent = value;
      const l = document.createElement('span');
      l.textContent = label;
      c.append(v, l);
      grid.appendChild(c);
    }
    sec.append(h, grid);
    if (share) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn ghost gb-share';
      b.textContent = 'Copy today’s result';
      b.addEventListener('click', () => copyText(share));
      sec.appendChild(b);
    }
    return sec;
  }

  // ---------------------------------------------------------------- modal, confirm, toast

  let openModal = null;

  /** True while a Gamebox dialog is open; game key handlers should then do nothing. */
  function modalOpen() { return !!openModal; }

  /**
   * Show a dialog. buttons: [{ label, primary, danger, value }]. Returns a close function;
   * `onClose(value)` gets the value of the button pressed (undefined for Escape/backdrop).
   */
  function modal(title, content, buttons, onClose) {
    if (openModal) openModal.close();
    const dlg = document.createElement('dialog');
    dlg.className = 'gb-dialog';
    const h = document.createElement('h2');
    h.textContent = title;
    dlg.appendChild(h);
    if (typeof content === 'string') {
      const p = document.createElement('p');
      p.textContent = content;
      dlg.appendChild(p);
    } else if (content) {
      dlg.appendChild(content);
    }
    const row = document.createElement('div');
    row.className = 'gb-dialog-buttons';
    let result;
    for (const b of buttons) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'btn' + (b.primary ? '' : ' ghost') + (b.danger ? ' danger' : '');
      el.textContent = b.label;
      el.addEventListener('click', () => { result = b.value; dlg.close(); });
      row.appendChild(el);
    }
    dlg.appendChild(row);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // backdrop
    dlg.addEventListener('keydown', (e) => e.stopPropagation()); // keep game keys out
    const handle = { close: () => dlg.open && dlg.close() };
    dlg.addEventListener('close', () => {
      dlg.remove();
      if (openModal === handle) openModal = null;
      if (onClose) onClose(result);
    });
    document.body.appendChild(dlg);
    openModal = handle;
    dlg.showModal();
    const primary = row.querySelector('.btn:not(.ghost)') || row.querySelector('.btn');
    if (primary) primary.focus();
    return handle.close;
  }

  /**
   * Ask before something destructive. Resolves true if confirmed.
   * opts: { title, message, ok = 'OK', cancel = 'Cancel', danger }
   */
  function confirm(opts) {
    const o = Object.assign({ ok: 'OK', cancel: 'Cancel' }, typeof opts === 'string' ? { title: opts } : opts);
    return new Promise((resolve) => {
      modal(o.title, o.message || null, [
        { label: o.cancel, value: false },
        { label: o.ok, value: true, primary: true, danger: o.danger },
      ], (v) => resolve(v === true));
    });
  }

  let toastEl = null;
  let toastTimer = null;
  function toast(text) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'gb-toast';
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Result copied');
    } catch (_) {
      // Clipboard blocked (file:// or old browser): fall back to a selectable prompt.
      root.prompt('Copy your result:', text);
    }
  }

  // ---------------------------------------------------------------- result card

  /**
   * Fill a .result-card element and show it.
   * opts: {
   *   title, lines: [string], newBest: bool, tone: 'win'|'lose',
   *   share: text (adds a Copy result button),
   *   actions: [{ label, onClick, primary }], delay: ms before showing,
   * }
   * The first primary action gets focus. Returns a function that hides the card.
   */
  function showResult(el, opts) {
    const o = Object.assign({ lines: [], actions: [], delay: 0 }, opts);
    el.innerHTML = '';
    el.classList.toggle('lose', o.tone === 'lose');
    const inner = document.createElement('div');
    inner.className = 'result-inner';
    if (o.badge) {
      const b = document.createElement('div');
      b.className = 'result-badge';
      b.textContent = o.badge;
      inner.appendChild(b);
    }
    const h = document.createElement('h2');
    h.textContent = o.title;
    inner.appendChild(h);
    for (const line of o.lines.filter(Boolean)) {
      const p = document.createElement('p');
      p.textContent = line;
      inner.appendChild(p);
    }
    if (o.newBest) {
      const p = document.createElement('p');
      p.className = 'new-best';
      p.textContent = o.newBestText || 'New best!';
      inner.appendChild(p);
    }
    if (o.content) inner.appendChild(o.content);
    const row = document.createElement('div');
    row.className = 'result-actions';
    let focusBtn = null;
    for (const a of o.actions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn' + (a.primary ? '' : ' ghost');
      btn.textContent = a.label;
      btn.addEventListener('click', a.onClick);
      if (a.primary && !focusBtn) focusBtn = btn;
      row.appendChild(btn);
    }
    if (o.share) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn ghost';
      btn.textContent = 'Share';
      btn.addEventListener('click', () => copyText(o.share));
      row.appendChild(btn);
    }
    if (row.children.length) inner.appendChild(row);
    el.appendChild(inner);

    let timer = null;
    const show = () => {
      el.hidden = false;
      if (focusBtn) focusBtn.focus({ preventScroll: true });
    };
    if (o.delay) timer = setTimeout(show, reducedMotion ? 0 : o.delay); else show();
    return () => { clearTimeout(timer); el.hidden = true; };
  }

  // ---------------------------------------------------------------- timer

  /**
   * A play timer that pauses while the tab is hidden.
   * onTick(seconds) is called a few times a second while running.
   */
  function timer(onTick) {
    let banked = 0;
    let startedAt = 0;
    let running = false;
    let pausedByHide = false;
    let iv = null;
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const t = {
      get running() { return running; },
      seconds() { return banked + (running ? (now() - startedAt) / 1000 : 0); },
      start() {
        if (running) return;
        running = true;
        startedAt = now();
        iv = setInterval(() => onTick && onTick(t.seconds()), 250);
        if (onTick) onTick(t.seconds());
      },
      stop() {
        if (!running) return;
        banked += (now() - startedAt) / 1000;
        running = false;
        clearInterval(iv);
        iv = null;
        if (onTick) onTick(t.seconds());
      },
      reset(secs = 0) {
        t.stop();
        banked = secs;
        pausedByHide = false;
        if (onTick) onTick(banked);
      },
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && running) { t.stop(); pausedByHide = true; }
      else if (!document.hidden && pausedByHide) { pausedByHide = false; t.start(); }
    });
    return t;
  }

  // ---------------------------------------------------------------- keys

  /**
   * True if a keydown should be left alone by game shortcuts: a dialog is open,
   * a modifier is held, or the focus is in a form field.
   * Pass { allowModifiers: true } to let Ctrl/Cmd through (e.g. for Ctrl+Z).
   */
  function ignoreKey(e, opts = {}) {
    if (openModal) return true;
    if (!opts.allowModifiers && (e.ctrlKey || e.metaKey || e.altKey)) return true;
    const t = e.target;
    if (t && t.closest && t.closest('input, select, textarea, [contenteditable="true"]')) return true;
    return false;
  }

  // ---------------------------------------------------------------- sound

  const SOUND_KEY = PREFIX + 'sound';
  function soundEnabled() { return readRaw(SOUND_KEY) === 'on'; }
  function setSound(on) {
    try { storage().setItem(SOUND_KEY, on ? 'on' : 'off'); } catch (_) { /* ignore */ }
  }

  let audio = null;
  function ctx() {
    if (!audio) {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      audio = new AC();
    }
    if (audio.state === 'suspended') audio.resume();
    return audio;
  }

  // Each sound: list of [type, startFreq, endFreq, startTime, duration, gain].
  // Type 'noise' plays white noise through a lowpass filter whose cutoff sweeps
  // from startFreq to endFreq.
  const SOUNDS = {
    tap:    [['triangle', 660, 620, 0, 0.05, 0.12]],
    move:   [['triangle', 420, 380, 0, 0.06, 0.10]],
    place:  [['sine', 300, 180, 0, 0.09, 0.22]],
    pop:    [['sine', 520, 980, 0, 0.08, 0.18]],
    merge:  [['sine', 440, 660, 0, 0.07, 0.18], ['sine', 660, 880, 0.06, 0.08, 0.14]],
    clear:  [['triangle', 523, 523, 0, 0.07, 0.14], ['triangle', 659, 659, 0.06, 0.07, 0.14], ['triangle', 784, 784, 0.12, 0.1, 0.14]],
    deal:   [['square', 1200, 900, 0, 0.025, 0.04]],
    error:  [['square', 160, 120, 0, 0.12, 0.06]],
    win:    [['triangle', 523, 523, 0, 0.12, 0.16], ['triangle', 659, 659, 0.1, 0.12, 0.16], ['triangle', 784, 784, 0.2, 0.12, 0.16], ['triangle', 1047, 1047, 0.3, 0.3, 0.16]],
    lose:   [['triangle', 392, 370, 0, 0.18, 0.14], ['triangle', 330, 311, 0.16, 0.18, 0.14], ['triangle', 262, 233, 0.32, 0.35, 0.14]],
    step:   [['sine', 190, 140, 0, 0.035, 0.035]],
    push:   [['noise', 700, 250, 0, 0.11, 0.07], ['triangle', 110, 70, 0, 0.12, 0.08]],
    boom:   [['noise', 2400, 120, 0, 0.4, 0.28], ['sine', 95, 40, 0, 0.32, 0.22]],
    flag:   [['triangle', 1250, 1150, 0, 0.03, 0.07]],
  };

  let noiseBuf = null;
  function noise(ac) {
    if (!noiseBuf) {
      noiseBuf = ac.createBuffer(1, Math.ceil(ac.sampleRate * 0.5), ac.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    return noiseBuf;
  }

  /** Play a short sound by name, if the player switched sound on. */
  function sound(name) {
    if (!soundEnabled()) return;
    const parts = SOUNDS[name];
    const ac = parts && ctx();
    if (!ac) return;
    const t0 = ac.currentTime + 0.005;
    for (const [type, f0, f1, at, dur, gain] of parts) {
      const g = ac.createGain();
      let osc;
      if (type === 'noise') {
        osc = ac.createBufferSource();
        osc.buffer = noise(ac);
        const lp = ac.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(f0, t0 + at);
        lp.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + at + dur);
        osc.connect(lp).connect(g);
      } else {
        osc = ac.createOscillator();
        osc.type = type;
        osc.frequency.setValueAtTime(f0, t0 + at);
        osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + at + dur);
        osc.connect(g);
      }
      g.gain.setValueAtTime(0.0001, t0 + at);
      g.gain.exponentialRampToValueAtTime(gain, t0 + at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
      g.connect(ac.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + dur + 0.02);
    }
  }

  // ---------------------------------------------------------------- mode from URL

  /** Value of a query parameter, e.g. param('mode') for links like ?mode=daily. */
  function param(name) {
    try { return new URLSearchParams(root.location.search).get(name); } catch (_) { return null; }
  }

  Object.assign(Gamebox, {
    init, record, seedBest, best, loadStats, dailyToday, showStats,
    modal, modalOpen, confirm, toast, copyText, showResult, timer, ignoreKey,
    sound, soundEnabled, setSound, param,
  });
})(typeof window !== 'undefined' ? window : globalThis);
