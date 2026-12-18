/* 2048 — game logic and browser UI.
 *
 * The rules live in `Logic` (pure functions, no DOM) so they can be tested
 * in Node. The UI at the bottom only runs when a document exists.
 */
(function () {
  'use strict';

  const SIZE = 4;
  const WIN_TILE = 2048;

  const Logic = {
    SIZE,
    WIN_TILE,

    emptyGrid() {
      return Array.from({ length: SIZE }, () => Array(SIZE).fill(0));
    },

    cloneGrid(grid) {
      return grid.map((row) => row.slice());
    },

    /**
     * Slide one line towards index 0, merging equal neighbours once per move.
     * Returns the new values, the score gained, and for each output position
     * the input indices of the tiles that end up there (two for a merge).
     */
    slideLine(line) {
      const tiles = [];
      line.forEach((v, idx) => { if (v !== 0) tiles.push({ v, idx }); });
      const out = [];
      let score = 0;
      for (let i = 0; i < tiles.length; i++) {
        if (i + 1 < tiles.length && tiles[i].v === tiles[i + 1].v) {
          const merged = tiles[i].v * 2;
          out.push({ value: merged, sources: [tiles[i].idx, tiles[i + 1].idx] });
          score += merged;
          i++; // both tiles are consumed by the merge
        } else {
          out.push({ value: tiles[i].v, sources: [tiles[i].idx] });
        }
      }
      while (out.length < SIZE) out.push({ value: 0, sources: [] });
      return {
        line: out.map((o) => o.value),
        sources: out.map((o) => o.sources),
        score,
      };
    },

    /** Map (line index i, position j) to a grid cell, where j = 0 is the cell the tiles slide towards. */
    cell(dir, i, j) {
      switch (dir) {
        case 'left': return [i, j];
        case 'right': return [i, SIZE - 1 - j];
        case 'up': return [j, i];
        case 'down': return [SIZE - 1 - j, i];
        default: throw new Error('Unknown direction: ' + dir);
      }
    },

    /**
     * Returns { grid, score, moved, moves } for a move in the given direction.
     * `moves` lists every occupied destination cell as { to, from } where `from`
     * holds one or two source cells (two when tiles merge). Does not mutate input.
     */
    move(grid, dir) {
      const next = Logic.emptyGrid();
      const moves = [];
      let score = 0;
      for (let i = 0; i < SIZE; i++) {
        const coords = [];
        for (let j = 0; j < SIZE; j++) coords.push(Logic.cell(dir, i, j));
        const values = coords.map(([r, c]) => grid[r][c]);
        const result = Logic.slideLine(values);
        score += result.score;
        result.line.forEach((v, j) => {
          const [r, c] = coords[j];
          next[r][c] = v;
        });
        result.sources.forEach((src, j) => {
          if (src.length) moves.push({ to: coords[j], from: src.map((k) => coords[k]) });
        });
      }
      const moved = grid.some((row, r) => row.some((v, c) => v !== next[r][c]));
      return { grid: next, score, moved, moves };
    },

    /** Adds a 2 (90%) or 4 (10%) in a random empty cell. Returns the new grid and placed position. */
    addRandomTile(grid, rng = Math.random) {
      const empty = [];
      grid.forEach((row, r) => row.forEach((v, c) => { if (v === 0) empty.push([r, c]); }));
      if (empty.length === 0) return { grid, placed: null };
      const [r, c] = empty[Math.floor(rng() * empty.length)];
      const next = Logic.cloneGrid(grid);
      next[r][c] = rng() < 0.9 ? 2 : 4;
      return { grid: next, placed: [r, c] };
    },

    hasWon(grid) {
      return grid.some((row) => row.some((v) => v >= WIN_TILE));
    },

    /** True if at least one move would change the board. */
    canMove(grid) {
      for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
          const v = grid[r][c];
          if (v === 0) return true;
          if (c + 1 < SIZE && grid[r][c + 1] === v) return true;
          if (r + 1 < SIZE && grid[r + 1][c] === v) return true;
        }
      }
      return false;
    },

    newGame(rng = Math.random) {
      let grid = Logic.emptyGrid();
      grid = Logic.addRandomTile(grid, rng).grid;
      grid = Logic.addRandomTile(grid, rng).grid;
      return { grid, score: 0, won: false, keepGoing: false, over: false, placed: null, moves: [] };
    },

    /** Highest tile on the board. */
    maxTile(grid) {
      return Math.max(0, ...grid.flat());
    },

    /**
     * Wrap a PRNG so the number of draws is known. A saved daily stores that
     * count; resuming replays the seed and skips as many draws, so the spawns
     * after a reload are the same ones the player would have seen anyway.
     */
    counted(rng, skip = 0) {
      let n = 0;
      const f = () => { n++; return rng(); };
      while (n < skip) f();
      f.count = () => n;
      return f;
    },

    /** Share line of a finished daily. */
    shareText(day, score, tile, streak = 0) {
      return `2048 #${day} 🧱 ${score} (best tile ${tile})` + (streak > 1 ? ` 🔥${streak}` : '');
    },

    /** Applies a move to a game state. Returns the new state (or the same object if nothing changed). */
    applyMove(state, dir, rng = Math.random) {
      if (state.over || (state.won && !state.keepGoing)) return state;
      const result = Logic.move(state.grid, dir);
      if (!result.moved) return state;

      const added = Logic.addRandomTile(result.grid, rng);
      const grid = added.grid;
      const won = state.won || Logic.hasWon(grid);
      const over = !Logic.canMove(grid);
      return {
        grid,
        score: state.score + result.score,
        won,
        keepGoing: state.keepGoing,
        over,
        placed: added.placed,
        moves: result.moves,
      };
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Logic;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const store = Gamebox.init({
    id: '2048',
    title: '2048',
    metric: { label: 'Best score', better: 'high', noWins: true, format: String },
    modes: { free: 'Free play', daily: 'Daily' },
    daily: true,
    onReset: () => { storedBest = 0; updateScores(); },
  });

  const KEY_TO_DIR = {
    ArrowLeft: 'left', a: 'left', A: 'left',
    ArrowRight: 'right', d: 'right', D: 'right',
    ArrowUp: 'up', w: 'up', W: 'up',
    ArrowDown: 'down', s: 'down', S: 'down',
  };

  // Must match the `transition` duration in style.css.
  const SLIDE_MS = Gamebox.reducedMotion ? 0 : 120;
  const POP_MS = 200;

  const $ = (id) => document.getElementById(id);
  const els = {
    tiles: $('tiles'),
    score: $('score'),
    scoreStat: $('score-stat'),
    best: $('best'),
    name: $('mode-name'),
    newGame: $('new-game'),
    undo: $('undo'),
    result: $('result'),
    board: $('board'),
    tabs: [...document.querySelectorAll('.tab')],
    themeColor: $('theme-color'),
  };

  let mode = 'free';
  let state = null;
  let turns = 0;         // moves made in this game
  let prev = null;       // snapshot before the last move, for one-step undo
  let rng = Math.random; // spawn source; counted and seeded in the daily
  let dailyKey = null;   // date of the daily being played
  let ended = false;     // the game is over and recorded
  let ending = null;     // saved result of a finished daily, to show it again
  let storedBest = 0;    // best of the mode from the stats
  let hideResult = null;

  // Each cell holds the tile element currently displayed there (or null).
  // Tile elements persist across moves so they can slide instead of being redrawn.
  let elGrid = null;
  let busy = false;      // a slide animation is running
  let queued = null;     // one key press received while busy, played afterwards
  let generation = 0;    // bumped on new game so stale timers do nothing

  // ---------- storage

  // The old best score becomes the free-play best in the stats, once.
  (function migrate() {
    const raw = Gamebox.readRaw('2048-best-score');
    if (raw == null) return;
    const old = Number(raw) || 0;
    if (old > 0) {
      const s = store.get('stats') || Gamebox.emptyStats();
      s.modes = s.modes || {};
      const m = Object.assign({ played: 0, won: 0, streak: 0, maxStreak: 0, best: null, total: 0, last: null }, s.modes.free);
      if (m.best == null || old > m.best) m.best = old;
      s.modes.free = m;
      store.set('stats', s);
    }
    Gamebox.removeRaw('2048-best-score');
  })();

  const snap = () => ({
    grid: Logic.cloneGrid(state.grid), score: state.score, won: state.won,
    keepGoing: state.keepGoing, over: state.over, turns,
  });

  function save() {
    if (mode === 'daily') {
      store.set('daily', { date: dailyKey, ...snap(), draws: rng.count(), done: ended, ending });
    } else if (ended || !turns) {
      store.remove('game');
    } else {
      store.set('game', { ...snap(), prev });
    }
  }

  // ---------- drawing

  const nullGrid = () => Logic.emptyGrid().map((row) => row.map(() => null));

  function setTileValue(el, value) {
    // Keep transient animation classes that are still running.
    const transient = ['tile-new', 'tile-merge'].filter((cls) => el.classList.contains(cls));
    el.className = 'tile tile-' + (value > WIN_TILE ? 'super' : value);
    if (String(value).length >= 4) el.classList.add('tile-small');
    el.classList.add(...transient);
    el.textContent = value;
  }

  function placeTile(el, r, c) {
    el.style.setProperty('--r', r);
    el.style.setProperty('--c', c);
  }

  function makeTile(value, r, c, cls) {
    const el = document.createElement('div');
    el.className = 'tile';
    setTileValue(el, value);
    placeTile(el, r, c);
    if (cls) flash(el, cls, POP_MS);
    els.tiles.appendChild(el);
    return el;
  }

  function flash(el, cls, ms) {
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), ms);
  }

  /** Draws the board from scratch; `pop` grows the tiles in. */
  function fullRender(pop = true) {
    els.tiles.innerHTML = '';
    elGrid = nullGrid();
    state.grid.forEach((row, r) => {
      row.forEach((value, c) => {
        if (value !== 0) elGrid[r][c] = makeTile(value, r, c, pop ? 'tile-new' : null);
      });
    });
    updateScores();
  }

  /** A "+N" that rises from the score pill and fades. */
  function floatScore(points) {
    if (Gamebox.reducedMotion) return;
    const el = document.createElement('span');
    el.className = 'score-float';
    el.textContent = `+${points}`;
    el.addEventListener('animationend', () => el.remove());
    els.scoreStat.appendChild(el);
  }

  function updateScores() {
    els.score.textContent = state.score;
    els.best.textContent = Math.max(storedBest, state.score);
    els.undo.disabled = !prev || ended;
  }

  function closeResult() {
    if (hideResult) hideResult();
    hideResult = null;
  }

  // ---------- game end

  /** The daily streak the stats will show once this daily is recorded. */
  function streakAfter(value) {
    const r = { mode: 'daily', won: true, value, better: 'high', daily: dailyKey };
    return Gamebox.currentDailyStreak(Gamebox.applyResult(Gamebox.loadStats(), r).stats, dailyKey);
  }

  function finish() {
    ended = true;
    const tile = Logic.maxTile(state.grid);
    if (mode === 'daily') {
      const text = Logic.shareText(Gamebox.dayNumber(dailyKey), state.score, tile, streakAfter(state.score));
      // A finished daily counts as played and keeps the streak going.
      const r = Gamebox.record({ mode: 'daily', won: true, value: state.score, daily: dailyKey, text });
      ending = { score: state.score, tile, best: r.best, newBest: r.newBest, text };
    } else {
      const r = Gamebox.record({ mode: 'free', won: state.won, value: state.score });
      ending = { score: state.score, tile, best: r.best, newBest: r.newBest };
    }
    storedBest = Gamebox.best(mode) || 0;
    prev = null;
    save();
    updateScores();
    Gamebox.sound('lose');
    showEnd(true);
  }

  function showEnd(animate) {
    const e = ending;
    const daily = mode === 'daily';
    closeResult();
    hideResult = Gamebox.showResult(els.result, {
      title: 'Game over',
      tone: 'lose',
      lines: [
        `Score ${e.score} · best tile ${e.tile}`,
        e.newBest || e.best === e.score ? null : `Best ${e.best}`,
        daily ? `Daily #${Gamebox.dayNumber(dailyKey)} is done. A new one comes tomorrow.` : null,
      ],
      newBest: e.newBest,
      share: daily ? e.text : null,
      actions: daily
        ? [{ label: 'Free play', primary: true, onClick: () => setMode('free') }]
        : [{ label: 'New game', primary: true, onClick: () => startFree() }],
      delay: animate ? 500 : 0,
    });
  }

  function showWin(fresh = true) {
    if (fresh) Gamebox.sound('win');
    const actions = [{ label: 'Keep going', primary: true, onClick: keepGoing }];
    if (mode !== 'daily') {
      actions.push({ label: 'New game', onClick: () => { abandon(); startFree(); } });
    }
    closeResult();
    hideResult = Gamebox.showResult(els.result, {
      badge: '🎉',
      title: 'You made 2048!',
      lines: [`Score ${state.score}`, mode === 'daily' ? 'The daily goes on until no moves are left.' : null],
      actions,
      delay: fresh ? 300 : 0,
    });
  }

  function keepGoing() {
    state = { ...state, keepGoing: true };
    closeResult();
    save();
  }

  /** After a move has settled (or after loading): end the game or show the win. */
  function checkEnd(animate = true) {
    if (ended) { if (ending) showEnd(false); return; }
    if (state.over) finish();
    else if (state.won && !state.keepGoing) showWin(animate);
  }

  // ---------- moves

  /** Starts sliding the existing tile elements to their destinations. */
  function slideTiles(next) {
    const newEls = nullGrid();
    const absorbed = [];  // elements that vanish into a merge
    const merged = [];    // surviving elements of a merge
    for (const m of next.moves) {
      const [tr, tc] = m.to;
      const [sr, sc] = m.from[0];
      const survivor = elGrid[sr][sc];
      placeTile(survivor, tr, tc);
      newEls[tr][tc] = survivor;
      if (m.from.length === 2) {
        const [ar, ac] = m.from[1];
        const other = elGrid[ar][ac];
        placeTile(other, tr, tc);
        absorbed.push(other);
        merged.push(survivor);
      }
    }
    return { newEls, absorbed, merged };
  }

  /** Runs once the slide has finished: swap in merged values, remove absorbed tiles, spawn the new one. */
  function settle(next, gen, pending) {
    if (gen !== generation) return;
    const { newEls, absorbed, merged } = pending;

    absorbed.forEach((el) => el.remove());
    newEls.forEach((row, r) => row.forEach((el, c) => {
      if (el) setTileValue(el, next.grid[r][c]);
    }));
    merged.forEach((el) => flash(el, 'tile-merge', POP_MS));

    if (next.placed) {
      const [r, c] = next.placed;
      newEls[r][c] = makeTile(next.grid[r][c], r, c, 'tile-new');
    }

    elGrid = newEls;
    busy = false;
    checkEnd();

    if (queued) {
      const dir = queued;
      queued = null;
      play(dir);
    }
  }

  function play(dir) {
    if (busy) {
      queued = dir;
      return;
    }
    if (ended) return;
    const before = snap();
    const next = Logic.applyMove(state, dir, rng);
    if (next === state) return;

    const pending = slideTiles(next);
    const gained = next.score - state.score;
    const bigMerge = Logic.maxTile(next.grid) > Logic.maxTile(state.grid) && Logic.maxTile(next.grid) >= 128;
    state = next;
    turns++;
    prev = mode === 'daily' ? null : before; // no undo in the daily: one attempt each day
    if (gained > 0) floatScore(gained);
    if (bigMerge && !(state.won && !before.won)) Gamebox.sound('merge');
    updateScores();
    save();

    busy = true;
    const gen = generation;
    setTimeout(() => settle(next, gen, pending), SLIDE_MS);
  }

  function undo() {
    if (!prev || ended || mode === 'daily') return;
    generation++;
    busy = false;
    queued = null;
    state = { grid: prev.grid, score: prev.score, won: prev.won, keepGoing: prev.keepGoing, over: false, placed: null, moves: [] };
    turns = prev.turns;
    prev = null;
    closeResult();
    fullRender(false);
    save();
    Gamebox.sound('tap');
    if (state.won && !state.keepGoing) showWin(false);
  }

  // ---------- games and modes

  function load(s, opts) {
    generation++;
    busy = false;
    queued = null;
    closeResult();
    state = { grid: s.grid, score: s.score, won: s.won, keepGoing: s.keepGoing, over: s.over, placed: null, moves: [] };
    turns = s.turns || 0;
    prev = opts.prev || null;
    ended = !!opts.ended;
    ending = opts.ending || null;
    storedBest = Gamebox.best(mode) || 0;
    fullRender();
    checkEnd(false);
  }

  /** Free play: resume the saved game, or start a fresh one. */
  function loadFree() {
    rng = Math.random;
    const saved = store.get('game');
    if (saved && saved.grid && !saved.over) load(saved, { prev: saved.prev });
    else startFree();
  }

  function startFree() {
    mode = 'free';
    rng = Math.random;
    load(Logic.newGame(rng), {});
    save();
  }

  /** Today's daily: the same spawns for everyone, resumed after a reload. */
  function loadDaily() {
    dailyKey = Gamebox.today();
    const seed = Gamebox.dailySeed('2048', dailyKey);
    const saved = store.get('daily');
    if (saved && saved.date === dailyKey && saved.grid) {
      rng = Logic.counted(Gamebox.rng(seed), saved.draws || 0);
      load(saved, { ended: saved.done, ending: saved.ending });
    } else {
      rng = Logic.counted(Gamebox.rng(seed));
      load(Logic.newGame(rng), {});
      save();
    }
  }

  /** Record a started free-play game the player walks away from. */
  function abandon() {
    if (mode !== 'free' || ended || !turns) return;
    Gamebox.record({ mode: 'free', won: state.won, value: state.score });
    ended = true;
    store.remove('game');
  }

  async function requestNewGame() {
    if (mode === 'daily') return;
    if (turns && !ended) {
      const ok = await Gamebox.confirm({ title: 'Start a new game?', message: 'Your current game will be lost.', ok: 'New game' });
      if (!ok) return;
    }
    abandon();
    startFree();
  }

  function setMode(m) {
    mode = m;
    store.set('mode', m);
    for (const t of els.tabs) t.setAttribute('aria-pressed', String(t.dataset.mode === m));
    els.newGame.hidden = m === 'daily';
    els.undo.hidden = m === 'daily';
    els.name.textContent = m === 'daily' ? `Daily #${Gamebox.dayNumber()}` : 'Free play';
    if (m === 'daily') loadDaily(); else loadFree();
  }

  // ---------- input

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    const mod = e.ctrlKey || e.metaKey || e.altKey;
    if (mod) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); undo(); }
      return;
    }
    if (e.key === 'n' || e.key === 'N') { requestNewGame(); return; }
    if (e.key === 'u' || e.key === 'U' || e.key === 'z' || e.key === 'Z') { undo(); return; }
    const dir = KEY_TO_DIR[e.key];
    if (!dir) return;
    e.preventDefault();
    play(dir);
  });

  function swipe(dx, dy) {
    const MIN = 24;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < MIN) return;
    if (Math.abs(dx) > Math.abs(dy)) play(dx > 0 ? 'right' : 'left');
    else play(dy > 0 ? 'down' : 'up');
  }

  // Touch swipes.
  let touchStart = null;
  els.board.addEventListener('touchstart', (e) => {
    const t = e.changedTouches[0];
    touchStart = { x: t.clientX, y: t.clientY };
  }, { passive: true });

  els.board.addEventListener('touchend', (e) => {
    if (!touchStart) return;
    const t = e.changedTouches[0];
    swipe(t.clientX - touchStart.x, t.clientY - touchStart.y);
    touchStart = null;
  }, { passive: true });

  // Mouse drags work like swipes on the desktop; touch is handled above.
  let dragStart = null;
  els.board.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.button !== 0 || e.target.closest('.result-card')) return;
    dragStart = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointerup', (e) => {
    if (!dragStart || e.pointerType === 'touch') return;
    swipe(e.clientX - dragStart.x, e.clientY - dragStart.y);
    dragStart = null;
  });

  els.newGame.addEventListener('click', requestNewGame);
  els.undo.addEventListener('click', undo);
  for (const t of els.tabs) t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); });

  // A new day while the finished (or untouched) daily is open: load the new one.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || mode !== 'daily') return;
    if (Gamebox.today() !== dailyKey && (ended || !turns)) setMode('daily');
  });

  // The browser bar follows the page colour in both themes.
  function syncThemeColor() {
    if (els.themeColor) els.themeColor.content = getComputedStyle(document.body).backgroundColor;
  }
  new MutationObserver(syncThemeColor).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  syncThemeColor();

  const wanted = Gamebox.param('mode');
  setMode(wanted === 'daily' || wanted === 'free' ? wanted : store.get('mode') === 'daily' ? 'daily' : 'free');
})();
