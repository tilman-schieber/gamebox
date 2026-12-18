/* Pourtion — rules and browser UI.
 *
 * Glass vials each hold up to CAP layers of coloured potion. A vial is an array
 * of colour numbers, bottom first. Pouring moves the top run of one colour onto
 * another vial that is empty or shows the same colour on top, as much as fits.
 * The puzzle is solved when every vial is empty or full of a single colour.
 */
(function () {
  'use strict';

  const CAP = 4;
  const MAX_COLORS = 12;

  /** Small seeded random generator (mulberry32). */
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  class SearchLimit extends Error {}

  const Pour = {
    CAP,
    MAX_COLORS,
    rng,

    /**
     * How hard a level is: more colours as levels go on, and every fifth level
     * from 10 on is a "tight" level with a single spare vial.
     */
    difficulty(level) {
      const lv = Math.max(1, Math.floor(level));
      const colors = Math.min(MAX_COLORS, 3 + Math.floor((lv - 1) / 3));
      let spares = 2;
      if (lv <= 2) spares = 3;
      else if (lv >= 10 && lv % 5 === 0) spares = 1;
      return { colors, spares };
    },

    /** Colour on top of the vial, or -1 if empty. */
    top(tube) {
      return tube.length ? tube[tube.length - 1] : -1;
    },

    /** Number of layers of the top colour sitting together on top. */
    topRun(tube) {
      const n = tube.length;
      if (!n) return 0;
      let k = 1;
      while (k < n && tube[n - 1 - k] === tube[n - 1]) k++;
      return k;
    },

    isUniform(tube) {
      return tube.length > 0 && tube.every((c) => c === tube[0]);
    },

    /** Full of one colour: done, cannot be poured from any more in play. */
    isComplete(tube, cap = CAP) {
      return tube.length === cap && Pour.isUniform(tube);
    },

    /** Layers that would move from `from` to `to`, 0 if the pour is not allowed. */
    pourAmount(tubes, from, to, cap = CAP) {
      if (from === to) return 0;
      const a = tubes[from];
      const b = tubes[to];
      if (!a || !b || !a.length || b.length >= cap) return 0;
      if (b.length && Pour.top(b) !== Pour.top(a)) return 0;
      return Math.min(Pour.topRun(a), cap - b.length);
    },

    canPour(tubes, from, to, cap = CAP) {
      return Pour.pourAmount(tubes, from, to, cap) > 0;
    },

    /** New vials after pouring, plus the amount moved; null if not allowed. */
    pour(tubes, from, to, cap = CAP) {
      const amount = Pour.pourAmount(tubes, from, to, cap);
      if (!amount) return null;
      const next = tubes.map((t) => t.slice());
      const color = Pour.top(next[from]);
      next[from].length -= amount;
      for (let k = 0; k < amount; k++) next[to].push(color);
      return { tubes: next, amount, color };
    },

    isSolved(tubes, cap = CAP) {
      return tubes.every((t) => t.length === 0 || Pour.isComplete(t, cap));
    },

    /** Every allowed pour as [from, to]. */
    legalMoves(tubes, cap = CAP) {
      const out = [];
      for (let i = 0; i < tubes.length; i++) {
        for (let j = 0; j < tubes.length; j++) {
          if (Pour.canPour(tubes, i, j, cap)) out.push([i, j]);
        }
      }
      return out;
    },

    /** Same key for states that differ only in vial order. */
    key(tubes) {
      return tubes.map((t) => String.fromCharCode(...t.map((c) => 97 + c))).sort().join('|');
    },

    /**
     * Useful pours, best first. Leaves out pours that cannot help: emptying a
     * one-colour vial into an empty one, and all but the first empty target.
     */
    usefulMoves(tubes, cap = CAP) {
      const out = [];
      const firstEmpty = tubes.findIndex((t) => t.length === 0);
      for (let i = 0; i < tubes.length; i++) {
        const a = tubes[i];
        if (!a.length || Pour.isComplete(a, cap)) continue;
        const run = Pour.topRun(a);
        const uniform = run === a.length;
        const c = Pour.top(a);
        for (let j = 0; j < tubes.length; j++) {
          if (j === i) continue;
          const b = tubes[j];
          if (b.length >= cap) continue;
          let score;
          if (!b.length) {
            if (uniform || j !== firstEmpty) continue;
            score = 3;
          } else {
            if (Pour.top(b) !== c) continue;
            const fits = Math.min(run, cap - b.length);
            if (b.length + fits === cap && Pour.isUniform(b)) score = 0;
            else if (fits === run) score = uniform && !Pour.isUniform(b) ? 2 : 1;
            else score = 4;
          }
          out.push([score, i, j]);
        }
      }
      out.sort((x, y) => x[0] - y[0]);
      return out.map(([, i, j]) => [i, j]);
    },

    /**
     * Depth-first search for a way to finish. Returns the list of [from, to]
     * pours, or null when there is none (or the search gave up after `limit`
     * states, which `solve.lastExhausted` then reports as false).
     */
    solve(tubes, { cap = CAP, limit = 60000 } = {}) {
      const seen = new Set();
      const path = [];
      const dfs = (state) => {
        if (Pour.isSolved(state, cap)) return true;
        const k = Pour.key(state);
        if (seen.has(k)) return false;
        seen.add(k);
        if (seen.size > limit) throw new SearchLimit();
        for (const [f, t] of Pour.usefulMoves(state, cap)) {
          path.push([f, t]);
          if (dfs(Pour.pour(state, f, t, cap).tubes)) return true;
          path.pop();
        }
        return false;
      };
      try {
        const found = dfs(tubes.map((t) => t.slice()));
        Pour.lastSearch = { states: seen.size, exhausted: true };
        return found ? path : null;
      } catch (e) {
        if (!(e instanceof SearchLimit)) throw e;
        Pour.lastSearch = { states: seen.size, exhausted: false };
        return null;
      }
    },

    /** The next pour of a known way to finish, or null. */
    hint(tubes, cap = CAP) {
      const path = Pour.solve(tubes, { cap, limit: 80000 });
      return path && path.length ? path[0] : null;
    },

    /** Mixed-up vials: every colour cap times, no vial already done. */
    shuffle(colors, spares, random, cap = CAP) {
      const layers = [];
      for (let c = 0; c < colors; c++) for (let k = 0; k < cap; k++) layers.push(c);
      for (let i = layers.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [layers[i], layers[j]] = [layers[j], layers[i]];
      }
      const tubes = [];
      for (let c = 0; c < colors; c++) tubes.push(layers.slice(c * cap, c * cap + cap));
      for (let s = 0; s < spares; s++) tubes.push([]);
      return tubes;
    },

    /** Too easy or broken shuffles: a done vial, or three alike stacked on top. */
    acceptable(tubes, cap = CAP) {
      for (const t of tubes) {
        if (t.length && Pour.isUniform(t)) return false;
        if (t.length === cap && Pour.topRun(t) >= cap - 1) return false;
      }
      return true;
    },

    /**
     * A solver-checked puzzle of `colors` colours from a random source. If no
     * shuffle with this many spare vials is found, one more spare is added.
     */
    build(colors, spares, random) {
      for (;;) {
        const tries = spares === 1 ? 300 : 400;
        for (let n = 0; n < tries; n++) {
          const tubes = Pour.shuffle(colors, spares, random);
          if (!Pour.acceptable(tubes)) continue;
          const solution = Pour.solve(tubes, { limit: spares === 1 ? 6000 : 40000 });
          if (solution) return { colors, spares, tubes, solution };
        }
        spares++;
      }
    },

    /** The puzzle for a level number: always the same for the same number. */
    generate(level) {
      const lv = Math.max(1, Math.floor(level));
      const { colors, spares } = Pour.difficulty(lv);
      return { level: lv, ...Pour.build(colors, spares, rng(lv * 2654435761 + 12345)) };
    },

    /** The daily puzzle: middle difficulty (like levels 13-15), from the day's seeded random. */
    DAILY: { colors: 7, spares: 2 },
    daily(random) {
      return { level: 0, ...Pour.build(Pour.DAILY.colors, Pour.DAILY.spares, random) };
    },

    /**
     * Stars for a solve: three, minus one for any hint and one for the extra vial.
     * `penalty` is { hint, extra } for the level and outlives restarts, so a
     * restart cannot wash a hint away.
     */
    stars(penalty) {
      return 3 - (penalty && penalty.hint ? 1 : 0) - (penalty && penalty.extra ? 1 : 0);
    },

    /** Penalties map { [level]: { hint, extra } } with one more noted. Returns a new map. */
    notePenalty(map, level, kind) {
      const cur = Object.assign({ hint: false, extra: false }, map && map[level]);
      cur[kind] = true;
      return { ...map, [level]: cur };
    },

    /** Penalties map without a level's entry: called when the level is solved. */
    clearPenalty(map, level) {
      const next = { ...map };
      delete next[level];
      return next;
    },

    /**
     * Fold a solve into the per-level records { [level]: { best, stars } }:
     * fewest pours and most stars, kept separately. Returns { levels, newBest, prevBest }.
     */
    recordLevel(levels, level, pours, stars) {
      const prev = (levels && levels[level]) || {};
      const prevBest = Number.isFinite(prev.best) ? prev.best : null;
      const newBest = prevBest === null || pours < prevBest;
      const rec = { best: newBest ? pours : prevBest, stars: Math.max(prev.stars || 0, stars) };
      return { levels: { ...levels, [level]: rec }, newBest, prevBest };
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Pour;
  if (typeof document === 'undefined') return;

  // ---------- palette: Okabe–Ito based, plus a symbol per colour

  const SYMBOLS = [
    '<circle cx="10" cy="10" r="5.5"/>',
    '<path d="M10 3.5 16.5 15.5H3.5z"/>',
    '<rect x="4.5" y="4.5" width="11" height="11" rx="1.5"/>',
    '<path d="M10 2.8l2.1 4.6 5 .5-3.8 3.4 1.1 4.9L10 13.7l-4.4 2.5 1.1-4.9L2.9 7.9l5-.5z"/>',
    '<path d="M10 2.5 17.5 10 10 17.5 2.5 10z"/>',
    '<path d="M8 3.5h4V8h4.5v4H12v4.5H8V12H3.5V8H8z"/>',
    '<path d="M10 16.5 3.6 10.3A3.7 3.7 0 0 1 10 5.6a3.7 3.7 0 0 1 6.4 4.7z"/>',
    '<path d="M12.5 3A7.2 7.2 0 1 0 17 13.4 5.8 5.8 0 0 1 12.5 3z"/>',
    '<path d="M5 3.6l5 5 5-5L16.4 5l-5 5 5 5-1.4 1.4-5-5-5 5L3.6 15l5-5-5-5z"/>',
    '<circle cx="10" cy="6" r="3.1"/><circle cx="10" cy="14" r="3.1"/><circle cx="6" cy="10" r="3.1"/><circle cx="14" cy="10" r="3.1"/>',
    '<circle cx="10" cy="10" r="5" fill="none" stroke="currentColor" stroke-width="2.6"/>',
    '<path d="M3 8q2.3-2.5 4.7 0t4.6 0 4.7 0M3 13q2.3-2.5 4.7 0t4.6 0 4.7 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  ];
  const DARK_INK = 'rgb(20 20 30)';
  const LIGHT_INK = '#fff';
  const COLORS = [
    { hex: '#e69f00', ink: DARK_INK, name: 'amber' },
    { hex: '#56b4e9', ink: DARK_INK, name: 'sky' },
    { hex: '#009e73', ink: LIGHT_INK, name: 'green' },
    { hex: '#f0e442', ink: DARK_INK, name: 'yellow' },
    { hex: '#0072b2', ink: LIGHT_INK, name: 'blue' },
    { hex: '#d55e00', ink: LIGHT_INK, name: 'vermilion' },
    { hex: '#cc79a7', ink: DARK_INK, name: 'orchid' },
    { hex: '#7b61c9', ink: LIGHT_INK, name: 'violet' },
    { hex: '#bbcc33', ink: DARK_INK, name: 'lime' },
    { hex: '#ffaabb', ink: DARK_INK, name: 'pink' },
    { hex: '#8c5a2b', ink: LIGHT_INK, name: 'cocoa' },
    { hex: '#4d4d66', ink: LIGHT_INK, name: 'slate' },
  ];

  const store = Gamebox.init({
    id: 'pour',
    title: 'Pourtion',
    metric: { label: 'Fewest pours', better: 'low', format: String },
    modes: { levels: 'Levels cleared', daily: 'Daily' },
    daily: true,
    hideMetric: ['levels'], // a count of levels cleared; per-level bests are in the level picker
  });

  // Old keys from before Gamebox. The best pours per level move into one map.
  (function migrate() {
    store.migrate('pour-level', 'unlocked', (raw) => Math.max(1, parseInt(raw, 10) || 1));
    store.migrate('pour-save', 'save', (raw) => (raw ? JSON.parse(raw) : null));
    let keys = [];
    try { keys = Object.keys(localStorage).filter((k) => /^pour-best-\d+$/.test(k)); } catch (_) { /* no storage */ }
    if (!keys.length) return;
    const levels = store.get('levels', {});
    for (const k of keys) {
      const lv = Number(k.slice('pour-best-'.length));
      const v = parseInt(Gamebox.readRaw(k), 10);
      if (Number.isFinite(v) && !(levels[lv] && levels[lv].best <= v)) levels[lv] = { ...levels[lv], best: v };
      Gamebox.removeRaw(k);
    }
    store.set('levels', levels);
  })();

  const $ = (id) => document.getElementById(id);
  const els = {
    board: $('board'), rack: $('rack'), fx: $('fx'), status: $('status'),
    levelLabel: $('level-label'), level: $('level'), moves: $('moves'), best: $('best'), bestStat: $('best-stat'),
    starsStat: $('stars-stat'), stars: $('stars'), tight: $('tight'),
    undo: $('undo'), restart: $('restart'), add: $('add'), hint: $('hint'), pick: $('pick'),
    tabs: [...document.querySelectorAll('.tab')],
  };
  const reduced = () => Gamebox.reducedMotion;

  let mode = 'levels';    // 'levels' | 'daily'
  let dailyDate = null;
  let puzzle = null;      // generated level: { level, colors, spares, tubes }
  let game = null;        // { level, tubes, moves, history, extraUsed, hintsUsed, penalty, won }
  let tubeEls = [];
  let perRow = 1;
  let selected = -1;
  let focusIdx = 0;
  let busy = false;
  let combo = 0;
  let hintMove = null;
  let resultEl = null;
  let hideResult = () => {};
  let doneBefore = new Set();

  // ---------- storage

  const levelRecords = () => store.get('levels', {}) || {};
  const unlocked = () => Math.max(1, Number(store.get('unlocked')) || 1);

  /** Hints and extra vials of the level being played; kept until it is solved. */
  function penalty() {
    if (mode === 'daily') return game.penalty;
    return (store.get('penalty', {}) || {})[game.level] || { hint: false, extra: false };
  }

  function notePenalty(kind) {
    if (mode === 'daily') { game.penalty = { ...game.penalty, [kind]: true }; return; }
    store.set('penalty', Pour.notePenalty(store.get('penalty', {}) || {}, game.level, kind));
  }

  function persist() {
    const data = {
      level: game.level, tubes: game.tubes, moves: game.moves, history: game.history.slice(-200),
      extraUsed: game.extraUsed, hintsUsed: game.hintsUsed,
    };
    if (mode === 'daily') store.set('daily', { ...data, date: dailyDate, penalty: game.penalty, won: game.won });
    else store.set('save', game.won ? null : data);
  }

  function validTubes(t) {
    return Array.isArray(t) && t.length >= 2 && t.length <= 20 && t.every((v) => Array.isArray(v) &&
      v.length <= Pour.CAP && v.every((c) => Number.isInteger(c) && c >= 0 && c < Pour.MAX_COLORS));
  }

  // ---------- level setup

  /** Show a puzzle: a level number, or the daily (puzzle given). `restore` is a saved game. */
  function startPuzzle(p, restore) {
    puzzle = p;
    game = {
      level: p.level, tubes: p.tubes.map((t) => t.slice()), moves: 0, history: [],
      extraUsed: false, hintsUsed: 0, penalty: { hint: false, extra: false }, won: false,
    };
    // A saved game is resumed only if it is the same set of colours (a solved state is the daily's end).
    if (restore && restore.level === p.level && validTubes(restore.tubes) && restore.tubes.flat().length === p.tubes.flat().length) {
      game.tubes = restore.tubes;
      game.moves = Number(restore.moves) || 0;
      game.history = Array.isArray(restore.history) ? restore.history.filter(validTubes) : [];
      game.extraUsed = !!restore.extraUsed;
      game.hintsUsed = Number(restore.hintsUsed) || 0;
      if (restore.penalty) game.penalty = { hint: !!restore.penalty.hint, extra: !!restore.penalty.extra };
      game.won = Pour.isSolved(game.tubes);
    }
    selected = -1;
    combo = 0;
    hintMove = null;
    busy = false;
    focusIdx = 0;
    els.fx.innerHTML = '';
    hideResult();
    if (resultEl) resultEl.hidden = true;
    doneBefore = new Set(game.tubes.map((t, i) => (Pour.isComplete(t) ? i : -1)).filter((i) => i >= 0));
    lastWidth = els.board.clientWidth;
    build();
    if (game.won) {
      setStatus('');
      showResult({});
      return;
    }
    persist();
    if (mode === 'daily') setStatus(`Daily brew: ${p.colors} potions, the same for everyone today.`);
    else setStatus(puzzle.spares === 1 ? 'Tight brew: just one spare vial!' : `Level ${p.level}: ${p.colors} potions to sort.`);
  }

  function startLevel(lv, restore = null) {
    store.set('level', lv);
    startPuzzle(Pour.generate(lv), restore);
  }

  function startDaily() {
    const today = Gamebox.today();
    dailyDate = today;
    const saved = store.get('daily');
    const p = Pour.daily(Gamebox.rng(Gamebox.dailySeed('pour', today)));
    startPuzzle(p, saved && saved.date === today ? saved : null);
  }

  function setMode(m) {
    if (busy) return;
    if (game && !game.won) persist();
    mode = m;
    store.set('mode', m);
    for (const t of els.tabs) t.setAttribute('aria-pressed', String(t.dataset.mode === m));
    els.pick.hidden = m === 'daily';
    if (m === 'daily') { startDaily(); return; }
    const saved = store.get('save');
    const lv = Math.max(1, Number(saved && saved.level) || Number(store.get('level')) || unlocked());
    startLevel(lv, saved);
  }

  /** Leaving a level with pours made loses them: ask first. */
  async function okToLeave(title = 'Leave this level?') {
    if (!game || game.won || !game.moves) return true;
    return Gamebox.confirm({ title, message: 'Your pours on this level will be lost.', ok: 'Leave' });
  }

  // ---------- level map

  function starText(n) {
    return '★'.repeat(n) + '☆'.repeat(3 - n);
  }

  async function pickLevel() {
    if (busy) return;
    const records = levelRecords();
    const top = unlocked();
    const grid = document.createElement('div');
    grid.className = 'level-grid';
    let close = null;
    for (let lv = 1; lv <= top; lv++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'level-btn' + (lv === game.level ? ' current' : '');
      const r = records[lv];
      const num = document.createElement('strong');
      num.textContent = lv;
      const st = document.createElement('span');
      st.className = 'level-stars';
      st.textContent = r && r.stars ? starText(r.stars) : (r ? '✓' : (lv === top ? 'New' : ''));
      b.append(num, st);
      b.setAttribute('aria-label', `Level ${lv}${r && r.stars ? `, ${r.stars} stars` : ''}`);
      b.addEventListener('click', async () => {
        close();
        if (lv === game.level && !game.won) return;
        if (await okToLeave()) {
          store.set('save', null);
          startLevel(lv);
        }
      });
      grid.appendChild(b);
    }
    close = Gamebox.modal('Levels', grid, [{ label: 'Close' }]);
    const cur = grid.querySelector('.current');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  }

  // ---------- layout & rendering

  function layout() {
    const n = game.tubes.length;
    const W = els.board.clientWidth - 24;
    const min = W > 480 ? 40 : 31;
    const GAP = 0.32;
    let rows = 1;
    let tw = 0;
    for (rows = 1; rows <= 4; rows++) {
      perRow = Math.ceil(n / rows);
      tw = W / (perRow * (1 + GAP) - GAP);
      if (tw >= min) break;
    }
    tw = Math.max(24, Math.min(54, Math.floor(tw)));
    els.board.style.setProperty('--tw', `${tw}px`);
    els.board.style.setProperty('--lh', `${Math.round(tw * 0.92)}px`);
    els.board.style.setProperty('--gap', `${Math.floor(tw * GAP)}px`);
    return rows;
  }

  function build() {
    const rows = layout();
    els.rack.innerHTML = '';
    tubeEls = [];
    const n = game.tubes.length;
    const base = Math.floor(n / rows);
    let extra = n % rows;
    let i = 0;
    for (let r = 0; r < rows; r++) {
      const row = document.createElement('div');
      row.className = 'row';
      const count = base + (extra > 0 ? 1 : 0);
      extra--;
      for (let k = 0; k < count; k++, i++) {
        const t = document.createElement('button');
        t.type = 'button';
        t.className = 'tube';
        t.dataset.i = i;
        t.innerHTML = '<div class="cork"></div><div class="glass"><div class="liquid"></div><div class="bubbles"></div><div class="shine"></div></div>';
        row.appendChild(t);
        tubeEls.push(t);
      }
      els.rack.appendChild(row);
    }
    if (!resultEl) {
      resultEl = document.createElement('div');
      resultEl.className = 'result-card';
      resultEl.setAttribute('role', 'dialog');
      resultEl.hidden = true;
      els.board.appendChild(resultEl);
    }
    for (let k = 0; k < n; k++) renderTube(k);
    renderMeta();
  }

  function layerEl(c) {
    const d = document.createElement('div');
    d.className = 'layer';
    d.style.setProperty('--c', COLORS[c].hex);
    d.style.setProperty('--ink', COLORS[c].ink);
    d.innerHTML = `<svg class="sym" viewBox="0 0 20 20" aria-hidden="true">${SYMBOLS[c]}</svg>`;
    return d;
  }

  function describe(tube) {
    if (!tube.length) return 'empty';
    return tube.map((c) => COLORS[c].name).join(', ') + (Pour.isComplete(tube) ? ' (sealed)' : '');
  }

  function renderTube(i) {
    const tube = game.tubes[i];
    const el = tubeEls[i];
    const liquid = el.querySelector('.liquid');
    liquid.innerHTML = '';
    tube.forEach((c, k) => {
      const l = layerEl(c);
      if (k + 1 < tube.length && tube[k + 1] !== c) l.classList.add('seam');
      if (k === tube.length - 1) l.classList.add('surface');
      liquid.appendChild(l);
    });
    const bubbles = el.querySelector('.bubbles');
    bubbles.innerHTML = '';
    const lh = parseFloat(getComputedStyle(els.board).getPropertyValue('--lh')) || 44;
    bubbles.style.height = `${tube.length * lh}px`;
    bubbles.style.setProperty('--fill-px', `${tube.length * lh + 8}px`);
    const done = Pour.isComplete(tube);
    if (tube.length && !done && !reduced()) {
      for (let b = 0; b < 2; b++) {
        const s = document.createElement('span');
        s.className = 'bubble';
        s.style.left = `${25 + ((i * 37 + b * 41) % 50)}%`;
        s.style.animationDelay = `${-((i * 1.3 + b * 1.7) % 3.2)}s`;
        bubbles.appendChild(s);
      }
    }
    el.classList.toggle('done', done);
    if (done) el.style.setProperty('--done-c', COLORS[tube[0]].hex);
    el.classList.toggle('lifted', i === selected);
    el.classList.toggle('hint-from', !!hintMove && hintMove[0] === i);
    el.classList.toggle('hint-to', !!hintMove && hintMove[1] === i);
    el.dataset.hint = hintMove ? (hintMove[0] === i ? 'from' : 'into') : '';
    el.tabIndex = i === focusIdx ? 0 : -1;
    el.setAttribute('aria-label', `Vial ${i + 1}: ${describe(tube)}`);
    el.setAttribute('aria-pressed', String(i === selected));
  }

  function renderAll() {
    for (let i = 0; i < tubeEls.length; i++) renderTube(i);
    renderMeta();
  }

  function setNum(el, v) {
    if (el.textContent === String(v)) return;
    el.textContent = v;
    if (reduced()) return;
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  function renderMeta() {
    if (mode === 'daily') {
      els.levelLabel.textContent = 'Daily';
      setNum(els.level, `#${Gamebox.dayNumber(dailyDate)}`);
    } else {
      els.levelLabel.textContent = 'Level';
      setNum(els.level, game.level);
    }
    setNum(els.moves, game.moves);
    const rec = mode === 'daily' ? null : levelRecords()[game.level];
    const best = rec && Number.isFinite(rec.best) ? rec.best : null;
    els.bestStat.hidden = best === null;
    if (best !== null) els.best.textContent = best;
    els.starsStat.hidden = !(rec && rec.stars);
    if (rec && rec.stars) {
      els.stars.textContent = starText(rec.stars);
      els.starsStat.setAttribute('aria-label', `Best ${rec.stars} of 3 stars`);
    }
    els.tight.hidden = puzzle.spares !== 1;
    els.undo.disabled = busy || game.won || !game.history.length;
    els.restart.disabled = busy || game.won || (!game.moves && !game.extraUsed);
    els.add.disabled = busy || game.won || game.extraUsed;
    els.hint.disabled = busy || game.won;
  }

  function setStatus(text) {
    els.status.textContent = text;
  }

  // ---------- geometry helpers (board coordinates, ignoring transforms)

  function pos(el) {
    let x = 0;
    let y = 0;
    for (let e = el; e && e !== els.board; e = e.offsetParent) {
      x += e.offsetLeft;
      y += e.offsetTop;
    }
    return { x, y, w: el.offsetWidth, h: el.offsetHeight };
  }

  function lhPx() {
    return parseFloat(els.board.style.getPropertyValue('--lh')) || 44;
  }

  // ---------- effects

  function particle(cls, color, x, y, anim, duration, delay = 0) {
    const p = document.createElement('span');
    p.className = `particle ${cls}`;
    p.style.setProperty('--c', color);
    els.fx.appendChild(p);
    const a = p.animate(anim.map((f) => ({ ...f, transform: `translate(${x + f.x}px, ${y + f.y}px) rotate(${f.r || 0}deg) scale(${f.s ?? 1})` })),
      { duration, delay, easing: 'cubic-bezier(.2,.7,.4,1)', fill: 'both' });
    a.onfinish = () => p.remove();
  }

  function burst(x, y, color, n, { spread = 60, up = 40, cls = '', duration = 650 } = {}) {
    if (reduced()) return;
    for (let k = 0; k < n; k++) {
      const ang = (Math.PI * 2 * k) / n + Math.random() * 0.6;
      const dist = spread * (0.5 + Math.random() * 0.6);
      const dx = Math.cos(ang) * dist;
      const dy = Math.sin(ang) * dist - up;
      const c = cls === 'spark' && k % 3 === 0 ? '#fff6c8' : color;
      particle(cls, c, x, y, [
        { x: 0, y: 0, s: 0.4, opacity: 1 },
        { x: dx * 0.8, y: dy * 0.8, s: 1.1, opacity: 1, offset: 0.5, r: 90 },
        { x: dx, y: dy + 30, s: 0.3, opacity: 0, r: 180 },
      ], duration);
    }
  }

  function popText(x, y, text, big) {
    if (reduced()) return;
    const p = document.createElement('div');
    p.className = `pop${big ? ' big' : ''}`;
    p.textContent = text;
    els.fx.appendChild(p);
    const a = p.animate([
      { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(0.4)`, opacity: 0 },
      { transform: `translate(${x}px, ${y - 22}px) translate(-50%, -50%) scale(1.15)`, opacity: 1, offset: 0.25 },
      { transform: `translate(${x}px, ${y - 34}px) translate(-50%, -50%) scale(1)`, opacity: 1, offset: 0.7 },
      { transform: `translate(${x}px, ${y - 54}px) translate(-50%, -50%) scale(0.95)`, opacity: 0 },
    ], { duration: 1100, easing: 'ease-out', fill: 'both' });
    a.onfinish = () => p.remove();
  }

  function restartAnim(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
  }

  function wait(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  // ---------- the pour animation

  async function animatePour(from, to, before, amount) {
    const src = tubeEls[from];
    const tgt = tubeEls[to];
    const s = pos(src);
    const t = pos(tgt);
    const lh = lhPx();
    const color = COLORS[Pour.top(before[from])].hex;
    const W = els.board.clientWidth;
    const h = s.h;
    const w = s.w;
    const tMove = 240;
    const tPour = 200 + 120 * amount;
    const tBack = 240;

    const n0 = before[from].length;
    // Tilt past horizontal so the mouth ends up below the base; emptier vials tip further.
    const a0 = 92 + (Pour.CAP - n0) * 5;
    const a1 = Math.min(122, a0 + 8 + amount * 5);
    const mid = ((a0 + a1) / 2) * (Math.PI / 180);
    const rad = (a) => (a * Math.PI) / 180;
    const tcx = t.x + t.w / 2;
    // dir +1: turn clockwise, body trails to the left of the mouth.
    let dir = s.x < t.x ? 1 : -1;
    const reach = h * Math.sin(rad(Math.min(a1, 90))) + w;
    const fits = (d) => (d === 1 ? tcx - reach >= 0 : tcx + reach <= W);
    if (!fits(dir)) dir = fits(-dir) || tcx > W - tcx ? (fits(-dir) ? -dir : 1) : -1;

    const lipY = t.y - w * 0.3;
    const mouthX = tcx - dir * (w / 2) * Math.cos(mid);
    const mouthY = lipY - (w / 2) * Math.sin(mid);
    const dx = mouthX - (s.x + w / 2);
    const dy = mouthY - s.y;
    const lift = w * 0.5;

    src.classList.remove('lifted');
    src.classList.add('pouring');
    const total = tMove + tPour + tBack;
    const swing = src.animate([
      { transform: `translate(0px, ${-lift}px) rotate(0deg)`, offset: 0, easing: 'cubic-bezier(.45,0,.2,1)' },
      { transform: `translate(${dx}px, ${dy}px) rotate(${dir * a0}deg)`, offset: tMove / total, easing: 'ease-in-out' },
      { transform: `translate(${dx}px, ${dy}px) rotate(${dir * a1}deg)`, offset: (tMove + tPour) / total, easing: 'cubic-bezier(.45,0,.2,1)' },
      { transform: 'translate(0px, 0px) rotate(0deg)', offset: 1 },
    ], { duration: total });

    await wait(tMove);

    // Stream from the lip down to where the potion surface will end up.
    const surfaceY = t.y + t.h - 2.5 - (before[to].length + amount) * lh;
    const sw = Math.max(5, w * 0.2);
    const stream = document.createElement('div');
    stream.className = 'stream';
    stream.style.setProperty('--c', color);
    stream.style.left = `${tcx - sw / 2}px`;
    stream.style.top = `${lipY}px`;
    stream.style.width = `${sw}px`;
    stream.style.height = `${Math.max(10, surfaceY - lipY + lh * amount * 0.6)}px`;
    els.fx.appendChild(stream);
    stream.animate([{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], { duration: 110, easing: 'ease-in', fill: 'both' });

    // Levels fall in the source and rise in the target.
    const srcLayers = src.querySelectorAll('.layer');
    for (let k = n0 - amount; k < n0; k++) {
      srcLayers[k].style.setProperty('--pour-ms', `${tPour}ms`);
      srcLayers[k].style.height = '0px';
    }
    const liquid = tgt.querySelector('.liquid');
    const prevTop = liquid.lastElementChild;
    if (prevTop) prevTop.classList.remove('surface');
    const grown = [];
    for (let k = 0; k < amount; k++) {
      const l = layerEl(Pour.top(before[from]));
      l.style.setProperty('--pour-ms', `${tPour - 80}ms`);
      l.style.height = '0px';
      if (k === amount - 1) l.classList.add('surface');
      liquid.appendChild(l);
      grown.push(l);
    }
    tgt.querySelector('.bubbles').innerHTML = '';
    await wait(90);
    for (const l of grown) l.style.height = `${lh}px`;
    burst(tcx, surfaceY + lh * amount * 0.6, color, 7, { spread: w * 0.7, up: 18, duration: 480 });

    await wait(tPour - 90);
    stream.style.transformOrigin = '50% 100%';
    stream.animate([{ transform: 'scaleY(1)' }, { transform: 'scaleY(0)' }], { duration: 140, easing: 'ease-in', fill: 'both' })
      .onfinish = () => stream.remove();
    tgt.animate([
      { transform: 'scale(1, 1)' }, { transform: 'scale(1.07, 0.95)', offset: 0.35 }, { transform: 'scale(0.97, 1.03)', offset: 0.7 }, { transform: 'scale(1, 1)' },
    ], { duration: 320, easing: 'ease-out' });

    await swing.finished.catch(() => {});
    src.classList.remove('pouring');
  }

  // ---------- moves

  function clearHint() {
    if (!hintMove) return;
    hintMove = null;
    for (const el of tubeEls) el.classList.remove('hint-from', 'hint-to');
  }

  async function pourMove(from, to) {
    const before = game.tubes;
    const res = Pour.pour(before, from, to);
    if (!res) return;
    busy = true;
    clearHint();
    game.history.push(before.map((t) => t.slice()));
    game.tubes = res.tubes;
    game.moves++;
    selected = -1;
    persist();
    renderMeta();
    Gamebox.sound('move');
    if (!reduced()) await animatePour(from, to, before, res.amount);
    busy = false;
    if (needsLayout) {
      needsLayout = false;
      lastWidth = els.board.clientWidth;
      build();
    } else {
      renderAll();
    }
    afterPour(to);
  }

  function afterPour(to) {
    const tube = game.tubes[to];
    const t = pos(tubeEls[to]);
    const solved = Pour.isSolved(game.tubes);
    if (Pour.isComplete(tube) && !doneBefore.has(to)) {
      doneBefore.add(to);
      combo++;
      if (!solved) Gamebox.sound('clear');
      restartAnim(tubeEls[to], 'just-done');
      const c = COLORS[tube[0]].hex;
      burst(t.x + t.w / 2, t.y, c, 16, { spread: t.w * 1.6, up: 30, cls: 'spark', duration: 800 });
      const left = game.tubes.filter((x) => x.length && !Pour.isComplete(x)).length;
      if (combo > 1) popText(t.x + t.w / 2, t.y - t.w * 0.6, `Combo ×${combo}!`, true);
      else popText(t.x + t.w / 2, t.y - t.w * 0.6, left ? 'Sealed!' : 'Brewed!');
    } else {
      combo = 0;
    }
    if (solved) {
      win();
      return;
    }
    if (!Pour.legalMoves(game.tubes).length) {
      setStatus(game.extraUsed ? 'No pours left. Undo or restart.' : 'No pours left. Undo, restart or add a vial.');
    } else {
      setStatus('');
    }
  }

  function tap(i) {
    if (busy || game.won || i < 0 || i >= game.tubes.length) return;
    const tube = game.tubes[i];
    if (selected < 0) {
      if (!tube.length || Pour.isComplete(tube)) {
        restartAnim(tubeEls[i], 'shake');
        Gamebox.sound('error');
        return;
      }
      selected = i;
      Gamebox.sound('tap');
      renderTube(i);
      return;
    }
    if (selected === i) {
      selected = -1;
      renderTube(i);
      return;
    }
    if (Pour.canPour(game.tubes, selected, i)) {
      pourMove(selected, i);
      return;
    }
    // Not allowed: shake the target, and lift the tapped vial instead if it can pour.
    const prev = selected;
    restartAnim(tubeEls[i], 'shake');
    Gamebox.sound('error');
    selected = tube.length && !Pour.isComplete(tube) ? i : -1;
    renderTube(prev);
    renderTube(i);
    const full = tube.length >= Pour.CAP;
    setStatus(full ? 'That vial is full.' : 'Potion only lands on the same colour.');
  }

  function undo() {
    if (busy || game.won || !game.history.length) return;
    game.tubes = game.history.pop();
    Gamebox.sound('tap');
    game.moves = Math.max(0, game.moves - 1);
    selected = -1;
    combo = 0;
    clearHint();
    doneBefore = new Set(game.tubes.map((t, i) => (Pour.isComplete(t) ? i : -1)).filter((i) => i >= 0));
    persist();
    renderAll();
    setStatus('');
    if (!reduced()) {
      for (const el of tubeEls) el.animate([{ filter: 'brightness(1.25)' }, { filter: 'none' }], { duration: 300 });
    }
  }

  /** Start the level over. Asks first when pours would be lost; hints and the extra vial still count. */
  async function restart() {
    if (busy || game.won || (!game.moves && !game.extraUsed)) return;
    if (game.moves && !(await Gamebox.confirm({ title: 'Restart this level?', message: 'Your pours so far will be lost.', ok: 'Restart' }))) return;
    if (mode === 'daily') {
      const pen = game.penalty;
      store.set('daily', null);
      startDaily();
      game.penalty = pen;
      persist();
    } else {
      store.set('save', null);
      startLevel(game.level);
    }
  }

  function addVial() {
    if (busy || game.won || game.extraUsed) return;
    game.extraUsed = true;
    notePenalty('extra');
    game.tubes.push([]);
    for (const h of game.history) h.push([]);
    clearHint();
    selected = -1;
    persist();
    build();
    const el = tubeEls[tubeEls.length - 1];
    if (!reduced()) restartAnim(el, 'dropin');
    Gamebox.sound('place');
    setStatus('An extra vial! One per level, and it costs a star.');
  }

  function hint() {
    if (busy || game.won) return;
    const move = Pour.hint(game.tubes);
    selected = -1;
    if (!move) {
      hintMove = null;
      renderAll();
      setStatus(game.extraUsed ? 'No way out from here. Undo or restart.' : 'No way out from here. Undo, restart or add a vial.');
      return;
    }
    game.hintsUsed++;
    notePenalty('hint');
    hintMove = move;
    persist();
    renderAll();
    setStatus(`Pour vial ${move[0] + 1} into vial ${move[1] + 1}.`);
  }

  // ---------- winning

  function shareText(stars, streak) {
    return `Pourtion #${Gamebox.dayNumber(dailyDate)} ${'⭐'.repeat(stars)} ${game.moves} pours${streak ? ` 🔥${streak}` : ''}`;
  }

  async function win() {
    game.won = true;
    busy = true;
    const pen = penalty();
    const stars = Pour.stars(pen);
    let info;
    if (mode === 'daily') {
      const after = Gamebox.applyResult(Gamebox.loadStats(), { mode: 'daily', won: true, value: game.moves, daily: Gamebox.today() });
      const text = shareText(stars, Gamebox.currentDailyStreak(after.stats));
      const rec = Gamebox.record({ mode: 'daily', won: true, value: game.moves, daily: true, text, noBest: pen.hint });
      game.stars = stars;
      info = { newBest: rec.newBest, stars };
    } else {
      Gamebox.record({ mode: 'levels', won: true });
      const res = Pour.recordLevel(levelRecords(), game.level, game.moves, stars);
      store.set('levels', res.levels);
      store.set('penalty', Pour.clearPenalty(store.get('penalty', {}) || {}, game.level));
      store.set('unlocked', Math.max(unlocked(), game.level + 1));
      info = { newBest: res.newBest, prevBest: res.prevBest, stars };
    }
    persist();
    renderMeta();
    setStatus('');
    Gamebox.sound('win');
    if (!reduced()) {
      tubeEls.forEach((el, i) => {
        el.style.setProperty('--d', `${i * 60}ms`);
        restartAnim(el, 'hop');
      });
      const W = els.board.clientWidth;
      const palette = COLORS.slice(0, Math.max(4, puzzle.colors)).map((c) => c.hex);
      for (let k = 0; k < 46; k++) {
        const x = W * (0.1 + 0.8 * Math.random());
        const fall = 260 + Math.random() * 260;
        particle('confetti', palette[k % palette.length], x, -10, [
          { x: 0, y: 0, r: 0, opacity: 1 },
          { x: (Math.random() - 0.5) * 120, y: fall, r: 360 + Math.random() * 540, opacity: 0 },
        ], 1300 + Math.random() * 700, Math.random() * 300);
      }
      await wait(1000);
    }
    showResult(info);
  }

  /** The result card. `info` is { newBest, prevBest } right after a win, {} when shown again. */
  function showResult(info) {
    const daily = mode === 'daily';
    const n = info.stars != null ? info.stars : Pour.stars(penalty());
    const st = document.createElement('div');
    st.className = 'stars';
    st.setAttribute('role', 'img');
    st.setAttribute('aria-label', `${n} of 3 stars`);
    for (let k = 0; k < 3; k++) {
      const s = document.createElement('span');
      s.className = `star${k < n ? ' on' : ''}`;
      s.textContent = '★';
      st.appendChild(s);
    }
    const lines = [`${game.moves} pours`];
    if (!daily && info.prevBest != null && !info.newBest) lines.push(`Best ${info.prevBest} pours`);
    lines.push(n === 3 ? 'No hints, no extra vial. Perfect!' : 'Three stars: no hints and no extra vial.');
    if (daily) lines.push('A new brew arrives tomorrow.');
    const today = daily && Gamebox.dailyToday();
    const actions = daily
      ? [{ label: 'Play levels', primary: true, onClick: () => setMode('levels') }]
      : [
        { label: 'Next level', primary: true, onClick: () => startLevel(game.level + 1) },
        { label: 'Replay', onClick: () => startLevel(game.level) },
        { label: 'Levels', onClick: pickLevel },
      ];
    hideResult = Gamebox.showResult(resultEl, {
      title: daily ? `Daily #${Gamebox.dayNumber(dailyDate)} brewed!` : `Level ${game.level} brewed!`,
      content: st,
      lines,
      newBest: !!info.newBest,
      newBestText: !daily && info.prevBest == null ? 'First brew of this level!' : 'New best!',
      share: daily ? (today && today.text) || shareText(n, 0) : null,
      actions,
    });
    busy = false;
    renderMeta();
  }

  // ---------- input

  function tubeIndex(target) {
    const t = target.closest && target.closest('.tube');
    return t ? Number(t.dataset.i) : -1;
  }

  function setFocus(i) {
    const n = tubeEls.length;
    focusIdx = ((i % n) + n) % n;
    tubeEls.forEach((el, k) => { el.tabIndex = k === focusIdx ? 0 : -1; });
    tubeEls[focusIdx].focus();
  }

  els.rack.addEventListener('click', (e) => {
    const i = tubeIndex(e.target);
    if (i < 0) return;
    focusIdx = i;
    tap(i);
  });

  els.rack.addEventListener('keydown', (e) => {
    const i = tubeIndex(e.target);
    if (i < 0 || Gamebox.ignoreKey(e)) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -perRow, ArrowDown: perRow }[e.key];
    if (step) {
      e.preventDefault();
      setFocus(i + step);
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      tap(i);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e)) return;
    const k = e.key.toLowerCase();
    if (game.won) {
      if (k === 'n' && mode === 'levels' && !busy) startLevel(game.level + 1);
      return;
    }
    if (/^[1-9]$/.test(k) || k === '0') {
      const i = k === '0' ? 9 : Number(k) - 1;
      if (i < tubeEls.length) {
        e.preventDefault();
        setFocus(i);
        tap(i);
      }
    } else if (k === 'u' || k === 'z' || k === 'backspace') {
      e.preventDefault();
      undo();
    } else if (k === 'r') {
      restart();
    } else if (k === 'h') {
      hint();
    } else if (k === 'v' || k === '+') {
      addVial();
    } else if (k === 'escape' && selected >= 0) {
      const prev = selected;
      selected = -1;
      renderTube(prev);
    }
  });

  els.undo.addEventListener('click', undo);
  els.restart.addEventListener('click', restart);
  els.add.addEventListener('click', addVial);
  els.hint.addEventListener('click', hint);
  els.pick.addEventListener('click', pickLevel);
  for (const t of els.tabs) t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); });

  // A new day: bring in the new daily unless yesterday's brew is still under way.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || mode !== 'daily' || busy || dailyDate === Gamebox.today()) return;
    if (game.won || !game.moves) startDaily();
  });

  // Re-flow the vials when the board width changes (rotation, window resize).
  // A zero-height sentinel is observed so rebuilding never feeds back into the observer.
  let lastWidth = 0;
  let needsLayout = false;
  function onResize() {
    const w = els.board.clientWidth;
    if (!game || Math.abs(w - lastWidth) < 2) return;
    if (busy || game.won) {
      needsLayout = !game.won;
      return;
    }
    lastWidth = w;
    build();
  }
  const sentinel = document.createElement('div');
  sentinel.style.cssText = 'position:absolute;left:0;right:0;top:0;height:0;pointer-events:none';
  sentinel.setAttribute('aria-hidden', 'true');
  els.board.appendChild(sentinel);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(onResize).observe(sentinel);
  window.addEventListener('resize', onResize);

  // ---------- start

  const param = Gamebox.param('mode');
  setMode(param === 'daily' || param === 'levels' ? param : (store.get('mode') === 'daily' ? 'daily' : 'levels'));
})();
