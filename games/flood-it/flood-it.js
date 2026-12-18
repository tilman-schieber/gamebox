/* Flood-It — rules and browser UI.
 *
 * Fill the board from the top-left corner with one colour. Each move recolours
 * the connected region that contains the top-left cell. Win by making the whole
 * board one colour before running out of moves.
 */
(function () {
  'use strict';

  const PALETTE = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4'];

  // Colours, and spare moves on top of the solver's par, by difficulty. The limit
  // comes from solving the actual board, so every board of a difficulty is about
  // as hard as the next one (a fixed moves-per-size rule was not).
  const SETTINGS = {
    easy: { colors: 4, slack: 5 },
    medium: { colors: 5, slack: 2 },
    hard: { colors: 6, slack: 0 },
  };

  const SIZES = [8, 12, 16];
  const DAILY = { size: 12, difficulty: 'medium' };

  const FloodIt = {
    PALETTE,
    SETTINGS,
    SIZES,
    DAILY,

    randomBoard(size, colors, rng = Math.random) {
      return Array.from({ length: size }, () =>
        Array.from({ length: size }, () => Math.floor(rng() * colors)));
    },

    /** Cells connected to (r, c) with the same colour, as [r, c] pairs. */
    region(grid, r, c) {
      const n = grid.length;
      const colour = grid[r][c];
      const seen = Array.from({ length: n }, () => Array(n).fill(false));
      const out = [];
      const stack = [[r, c]];
      seen[r][c] = true;
      while (stack.length) {
        const [y, x] = stack.pop();
        out.push([y, x]);
        for (const [dy, dx] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ny = y + dy;
          const nx = x + dx;
          if (ny < 0 || nx < 0 || ny >= n || nx >= n || seen[ny][nx]) continue;
          if (grid[ny][nx] !== colour) continue;
          seen[ny][nx] = true;
          stack.push([ny, nx]);
        }
      }
      return out;
    },

    /** New grid with the top-left region recoloured, or null if the colour is already there. */
    flood(grid, colour) {
      if (grid[0][0] === colour) return null;
      const next = grid.map((row) => row.slice());
      for (const [y, x] of FloodIt.region(grid, 0, 0)) next[y][x] = colour;
      return next;
    },

    isDone(grid) {
      const first = grid[0][0];
      return grid.every((row) => row.every((v) => v === first));
    },

    /** Colours still on the board. */
    colourCount(grid) {
      return new Set(grid.flat()).size;
    },

    /**
     * Moves of a greedy solve. Strategies: 'elim' plays a colour that disappears
     * from the board when it can, otherwise the biggest gain; a number looks that
     * many moves ahead and plays the start of the best sequence.
     */
    greedy(grid, colors, strategy = 1) {
      const n = grid.length;
      const moves = [];
      let g = grid;
      const score = (b, depth) => {
        if (FloodIt.isDone(b)) return n * n * 10 + depth; // finishing sooner is better
        if (depth === 0) return FloodIt.region(b, 0, 0).length;
        let best = -1;
        for (let c = 0; c < colors; c++) {
          const next = FloodIt.flood(b, c);
          if (next) best = Math.max(best, score(next, depth - 1));
        }
        return best;
      };
      while (!FloodIt.isDone(g) && moves.length < n * n) {
        let pick = -1;
        if (strategy === 'elim') {
          const left = FloodIt.colourCount(g);
          for (let c = 0; c < colors && pick < 0; c++) {
            const next = FloodIt.flood(g, c);
            if (next && FloodIt.colourCount(next) < left) pick = c;
          }
        }
        if (pick < 0) {
          const depth = typeof strategy === 'number' ? strategy - 1 : 0;
          let best = -1;
          for (let c = 0; c < colors; c++) {
            const next = FloodIt.flood(g, c);
            if (!next) continue;
            const s = score(next, depth);
            if (s > best) { best = s; pick = c; }
          }
        }
        g = FloodIt.flood(g, pick);
        moves.push(pick);
      }
      return moves;
    },

    /** Fewest moves found by a few greedy runs: the board's par. */
    par(grid, colors) {
      const runs = [FloodIt.greedy(grid, colors, 1), FloodIt.greedy(grid, colors, 2), FloodIt.greedy(grid, colors, 'elim')];
      return Math.min(...runs.map((m) => m.length));
    },

    newGame(size, difficulty, rng = Math.random) {
      const { colors, slack } = SETTINGS[difficulty];
      const grid = FloodIt.randomBoard(size, colors, rng);
      const par = FloodIt.par(grid, colors);
      const maxMoves = par + slack;
      return {
        size,
        difficulty,
        grid,
        colors,
        par,
        maxMoves,
        movesLeft: maxMoves,
        status: 'playing', // 'playing' | 'won' | 'lost'
      };
    },

    /** Today's board: the same for everyone, from a seeded rng. */
    daily(rng) {
      return FloodIt.newGame(DAILY.size, DAILY.difficulty, rng);
    },

    movesUsed(state) {
      return state.maxMoves - state.movesLeft;
    },

    play(state, colour) {
      if (state.status !== 'playing') return state;
      const grid = FloodIt.flood(state.grid, colour);
      if (!grid) return state;
      const movesLeft = state.movesLeft - 1;
      let status = 'playing';
      if (FloodIt.isDone(grid)) status = 'won';
      else if (movesLeft === 0) status = 'lost';
      return { ...state, grid, movesLeft, status };
    },

    /** A saved state that is safe to resume, or null. */
    validState(s) {
      if (!s || !Array.isArray(s.grid) || !SETTINGS[s.difficulty] || !SIZES.includes(s.size)) return null;
      if (s.grid.length !== s.size || !s.grid.every((row) => Array.isArray(row) && row.length === s.size &&
        row.every((v) => Number.isInteger(v) && v >= 0 && v < s.colors))) return null;
      if (!(s.movesLeft >= 0 && s.movesLeft <= s.maxMoves)) return null;
      return s;
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = FloodIt;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const DIFF_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
  const modeKey = (s) => `${s.size}-${s.difficulty}`;

  const store = Gamebox.init({
    id: 'flood-it',
    title: 'Flood-It',
    metric: { label: 'Fewest moves', better: 'low', format: String },
    modes: (id) => {
      if (id === 'daily') return 'Daily';
      const [size, diff] = id.split('-');
      return `${size} × ${size} · ${DIFF_LABEL[diff] || diff}`;
    },
    daily: true,
  });

  const $ = (id) => document.getElementById(id);
  const els = {
    board: $('board'),
    size: $('size'),
    difficulty: $('difficulty'),
    sizeLabel: $('size-label'),
    diffLabel: $('difficulty-label'),
    newGame: $('new-game'),
    undo: $('undo'),
    symbols: $('symbols'),
    palette: $('palette'),
    moves: $('moves'),
    movesText: $('moves-text'),
    name: $('name'),
    par: $('par'),
    best: $('best'),
    bestStat: $('best-stat'),
    keyMax: $('key-max'),
    tabs: [...document.querySelectorAll('.tab')],
  };

  let mode = 'practice';   // 'daily' | 'practice'
  let state = null;
  let history = [];        // earlier states of this game, for undo
  let dailyDate = null;    // date key of the daily on the board
  let cellEls = null;
  let resultEl = null;
  let hideResult = () => {};

  // ---------- storage

  function persist() {
    if (mode === 'daily') store.set('daily', { date: dailyDate, state, history: history.slice(-60) });
    else store.set('game', { state, history: history.slice(-60) });
  }

  function started() {
    return state && state.status === 'playing' && FloodIt.movesUsed(state) > 0;
  }

  // ---------- board

  function buildBoard() {
    const n = state.grid.length;
    els.board.innerHTML = '';
    els.board.style.setProperty('--n', n);
    cellEls = [];
    for (let r = 0; r < n; r++) {
      cellEls.push([]);
      for (let c = 0; c < n; c++) {
        const el = document.createElement('div');
        el.className = 'cell';
        els.board.appendChild(el);
        cellEls[r].push(el);
      }
    }
    resultEl = document.createElement('div');
    resultEl.className = 'result-card';
    resultEl.setAttribute('role', 'status');
    resultEl.hidden = true;
    els.board.appendChild(resultEl);
    hideResult = () => {};
  }

  function buildPalette() {
    els.palette.innerHTML = '';
    for (let i = 0; i < state.colors; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.dataset.c = i;
      b.style.background = FloodIt.PALETTE[i];
      b.title = `Colour ${i + 1} (key ${i + 1})`;
      b.setAttribute('aria-label', `Colour ${i + 1}`);
      const key = document.createElement('span');
      key.className = 'key';
      key.textContent = i + 1;
      key.setAttribute('aria-hidden', 'true');
      b.appendChild(key);
      b.addEventListener('click', () => play(i));
      els.palette.appendChild(b);
    }
    els.keyMax.textContent = state.colors;
  }

  /** Show the board. `wave` maps cells that just changed to their delay, for the flood animation. */
  function render(wave = null) {
    const n = state.grid.length;
    // The region that the next move recolours: outlined so the board is easy to read.
    const region = new Set(FloodIt.region(state.grid, 0, 0).map(([r, c]) => r * n + c));
    // Outline only towards cells outside the region; the board edge needs no line.
    const out = (rr, cc) => rr >= 0 && cc >= 0 && rr < n && cc < n && !region.has(rr * n + cc);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const el = cellEls[r][c];
        // Set the delay first: the colour change itself waits for the wave (see the CSS transition).
        const delay = wave && wave.get(r * n + c);
        if (delay != null) {
          el.classList.remove('flood');
          void el.offsetWidth; // restart the animation
          el.style.setProperty('--delay', `${delay}ms`);
          el.classList.add('flood');
        }
        el.style.background = FloodIt.PALETTE[state.grid[r][c]];
        el.dataset.c = state.grid[r][c];
        const inRegion = state.status === 'playing' && region.has(r * n + c);
        el.classList.toggle('region', inRegion);
        el.classList.toggle('edge-t', inRegion && out(r - 1, c));
        el.classList.toggle('edge-b', inRegion && out(r + 1, c));
        el.classList.toggle('edge-l', inRegion && out(r, c - 1));
        el.classList.toggle('edge-r', inRegion && out(r, c + 1));
      }
    }
    els.moves.style.setProperty('--left', state.movesLeft / state.maxMoves);
    els.moves.classList.toggle('low', state.movesLeft <= 3);
    els.movesText.textContent = `${state.movesLeft} of ${state.maxMoves} moves left`;
    els.par.textContent = state.par;
    els.name.textContent = mode === 'daily'
      ? `Daily #${Gamebox.dayNumber(dailyDate)}`
      : `${state.size}×${state.size} ${DIFF_LABEL[state.difficulty]}`;
    const best = Gamebox.best(mode === 'daily' ? 'daily' : modeKey(state));
    els.bestStat.hidden = best == null || mode === 'daily';
    if (best != null) els.best.textContent = best;
    els.undo.disabled = state.status !== 'playing' || !history.length;
    els.palette.querySelectorAll('.swatch').forEach((b, i) => {
      // Picking the corner's own colour would waste a move.
      b.disabled = state.status !== 'playing' || state.grid[0][0] === i;
      b.classList.toggle('current', state.grid[0][0] === i);
    });
  }

  function load(s, h) {
    state = s;
    history = h || [];
    buildBoard();
    buildPalette();
    render();
  }

  // ---------- moves

  function play(colour) {
    if (state.status !== 'playing' || state.grid[0][0] === colour) return;
    const n = state.grid.length;
    const before = new Set(FloodIt.region(state.grid, 0, 0).map(([r, c]) => r * n + c));
    history.push(state);
    state = FloodIt.play(state, colour);
    // The new region floods outward from the corner: delay each cell by its distance.
    const wave = new Map();
    for (const [r, c] of FloodIt.region(state.grid, 0, 0)) {
      const k = r * n + c;
      wave.set(k, Math.min((r + c) * 22, 700) + (before.has(k) ? 0 : 40));
    }
    render(Gamebox.reducedMotion ? null : wave);
    if (state.status !== 'playing') {
      history = [];
      finish();
    } else {
      Gamebox.sound(FloodIt.region(state.grid, 0, 0).length > before.size + 3 ? 'merge' : 'tap');
    }
    persist();
  }

  function undo() {
    if (state.status !== 'playing' || !history.length) return;
    state = history.pop();
    Gamebox.sound('move');
    render();
    persist();
  }

  // ---------- end of a game

  function shareText(rec) {
    const streak = rec && rec.dailyStreak ? ` 🔥${rec.dailyStreak}` : '';
    const moves = state.status === 'won' ? FloodIt.movesUsed(state) : 'X';
    return `Flood-It #${Gamebox.dayNumber(dailyDate)} 🌊 ${moves}/${state.maxMoves}${streak}`;
  }

  function finish() {
    const won = state.status === 'won';
    const used = FloodIt.movesUsed(state);
    const daily = mode === 'daily';
    const value = won ? used : undefined;
    let text = null;
    if (daily) {
      // The streak this game makes, for the share line that record() stores.
      const after = Gamebox.applyResult(Gamebox.loadStats(), { mode: 'daily', won, value, daily: Gamebox.today() });
      text = shareText({ dailyStreak: Gamebox.currentDailyStreak(after.stats) });
    }
    const rec = Gamebox.record({ mode: daily ? 'daily' : modeKey(state), won, value, daily, text });
    Gamebox.sound(won ? 'win' : 'lose');
    showEnd(rec, won ? 650 : 400);
  }

  /** The result card; `rec` is the record() result, or null when shown again after a reload. */
  function showEnd(rec, delay = 0) {
    const won = state.status === 'won';
    const used = FloodIt.movesUsed(state);
    const daily = mode === 'daily';
    const lines = [
      won ? `${used} move${used === 1 ? '' : 's'} of ${state.maxMoves} · par ${state.par}` : `The limit was ${state.maxMoves} moves · par ${state.par}`,
      won && used < state.par ? 'Under par!' : (won && used === state.par ? 'Right on par.' : ''),
    ];
    if (daily) lines.push('A new board arrives tomorrow.');
    const actions = daily
      ? [{ label: 'Play practice', primary: true, onClick: () => setMode('practice') }]
      : [{ label: won ? 'New game' : 'Try another', primary: true, onClick: () => newPractice() }];
    actions.push({ label: 'View board', onClick: () => hideResult() });
    hideResult = Gamebox.showResult(resultEl, {
      badge: won ? '🌊' : null,
      title: won ? 'Flooded!' : 'Out of moves',
      tone: won ? 'win' : 'lose',
      lines,
      newBest: !!(rec && rec.newBest),
      share: daily ? (Gamebox.dailyToday() && Gamebox.dailyToday().text) || shareText(rec) : null,
      actions,
      delay,
    });
  }

  // ---------- games and modes

  function practiceSettings() {
    return { size: Number(els.size.value), difficulty: els.difficulty.value };
  }

  /** Start a new practice board; asks first and counts a loss if a game was under way. */
  async function newPractice() {
    if (mode === 'practice' && started()) {
      const ok = await Gamebox.confirm({ title: 'Start a new game?', message: 'Your current game will be lost.', ok: 'New game' });
      if (!ok) {
        els.size.value = String(state.size);
        els.difficulty.value = state.difficulty;
        return;
      }
      Gamebox.record({ mode: modeKey(state), won: false });
    }
    const { size, difficulty } = practiceSettings();
    store.set('size', size);
    store.set('difficulty', difficulty);
    load(FloodIt.newGame(size, difficulty));
    persist();
  }

  function loadDaily() {
    const today = Gamebox.today();
    const saved = store.get('daily');
    dailyDate = today;
    if (saved && saved.date === today && FloodIt.validState(saved.state)) {
      load(saved.state, saved.history);
      if (state.status !== 'playing') showEnd(null);
      return;
    }
    load(FloodIt.daily(Gamebox.rng(Gamebox.dailySeed('flood-it', today))));
    persist();
  }

  function loadPractice(fresh) {
    const saved = store.get('game');
    const s = saved && FloodIt.validState(saved.state);
    if (!fresh && s && s.status === 'playing') {
      els.size.value = String(s.size);
      els.difficulty.value = s.difficulty;
      load(s, saved.history);
      return;
    }
    const { size, difficulty } = practiceSettings();
    load(FloodIt.newGame(size, difficulty));
    persist();
  }

  function setMode(m, fresh = false) {
    mode = m;
    store.set('mode', m);
    for (const t of els.tabs) t.setAttribute('aria-pressed', String(t.dataset.mode === m));
    els.sizeLabel.hidden = m === 'daily';
    els.diffLabel.hidden = m === 'daily';
    els.newGame.hidden = m === 'daily';
    if (m === 'daily') loadDaily(); else loadPractice(fresh);
  }

  // ---------- colour-blind aid

  function setSymbols(on) {
    document.body.classList.toggle('symbols', on);
    els.symbols.setAttribute('aria-pressed', String(on));
    store.set('symbols', on);
  }

  // ---------- input

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const i = Number(e.key) - 1;
    if (Number.isInteger(i) && i >= 0 && i < state.colors) play(i);
    else if (k === 'u' || k === 'z') undo();
    else if (k === 'n' && mode === 'practice') newPractice();
  });

  els.newGame.addEventListener('click', newPractice);
  els.size.addEventListener('change', newPractice);
  els.difficulty.addEventListener('change', newPractice);
  els.undo.addEventListener('click', undo);
  els.symbols.addEventListener('click', () => setSymbols(!document.body.classList.contains('symbols')));
  // Switching tabs keeps each mode's game, so there is nothing to lose.
  for (const t of els.tabs) t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); });

  // A new day: bring in the new daily, unless today's old board is still being played.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || mode !== 'daily' || dailyDate === Gamebox.today()) return;
    if (!started()) loadDaily();
  });

  // ---------- boot

  const savedSize = store.get('size');
  if (FloodIt.SIZES.includes(savedSize)) els.size.value = String(savedSize);
  const savedDiff = store.get('difficulty');
  if (FloodIt.SETTINGS[savedDiff]) els.difficulty.value = savedDiff;
  setSymbols(store.get('symbols') === true);
  const param = Gamebox.param('mode');
  setMode(param === 'daily' || param === 'practice' ? param : (store.get('mode') === 'daily' ? 'daily' : 'practice'));
})();
