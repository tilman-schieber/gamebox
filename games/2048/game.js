/* 2048 — game logic and browser UI.
 *
 * The rules live in `Logic` (pure functions, no DOM) so they can be tested
 * in Node. The UI at the bottom only runs when a document exists.
 */
(function () {
  'use strict';

  const SIZE = 4;
  const WIN_TILE = 2048;
  const BEST_KEY = '2048-best-score';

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

  const KEY_TO_DIR = {
    ArrowLeft: 'left', a: 'left', A: 'left',
    ArrowRight: 'right', d: 'right', D: 'right',
    ArrowUp: 'up', w: 'up', W: 'up',
    ArrowDown: 'down', s: 'down', S: 'down',
  };

  // Must match the `transition` duration in style.css.
  const SLIDE_MS = 120;
  const POP_MS = 200;

  const els = {
    tiles: document.getElementById('tiles'),
    score: document.getElementById('score'),
    best: document.getElementById('best'),
    newGame: document.getElementById('new-game'),
    overlay: document.getElementById('overlay'),
    overlayTitle: document.getElementById('overlay-title'),
    overlayText: document.getElementById('overlay-text'),
    keepGoing: document.getElementById('keep-going'),
    tryAgain: document.getElementById('try-again'),
    board: document.getElementById('board'),
  };

  let state = null;
  let best = loadBest();

  // Each cell holds the tile element currently displayed there (or null).
  // Tile elements persist across moves so they can slide instead of being redrawn.
  let elGrid = null;
  let busy = false;      // a slide animation is running
  let queued = null;     // one key press received while busy, played afterwards
  let generation = 0;    // bumped on new game so stale timers do nothing

  function loadBest() {
    try {
      return Number(localStorage.getItem(BEST_KEY)) || 0;
    } catch (_) {
      return 0;
    }
  }

  function saveBest(value) {
    try {
      localStorage.setItem(BEST_KEY, String(value));
    } catch (_) { /* storage unavailable: best score just won't persist */ }
  }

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

  /** Draws the board from scratch, without animation. */
  function fullRender() {
    els.tiles.innerHTML = '';
    elGrid = nullGrid();
    state.grid.forEach((row, r) => {
      row.forEach((value, c) => {
        if (value !== 0) elGrid[r][c] = makeTile(value, r, c, 'tile-new');
      });
    });
    updateScores();
    renderOverlay();
  }

  /** A "+N" that rises from the score box and fades. */
  function floatScore(points) {
    const el = document.createElement('span');
    el.className = 'score-float';
    el.textContent = `+${points}`;
    el.addEventListener('animationend', () => el.remove());
    els.score.parentElement.appendChild(el);
  }

  function updateScores() {
    els.score.textContent = state.score;
    els.best.textContent = best;
  }

  function renderOverlay() {
    if (state.over) {
      showOverlay('Game over', 'No moves left.', false);
    } else if (state.won && !state.keepGoing) {
      showOverlay('You win!', 'You reached 2048.', true);
    } else {
      els.overlay.hidden = true;
    }
  }

  function showOverlay(title, text, canKeepGoing) {
    els.overlayTitle.textContent = title;
    els.overlayText.textContent = text;
    els.keepGoing.hidden = !canKeepGoing;
    els.tryAgain.hidden = canKeepGoing;
    els.overlay.hidden = false;
  }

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
    renderOverlay();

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
    const next = Logic.applyMove(state, dir);
    if (next === state) return;

    const pending = slideTiles(next);
    const gained = next.score - state.score;
    state = next;
    if (gained > 0) floatScore(gained);
    if (state.score > best) {
      best = state.score;
      saveBest(best);
    }
    updateScores();

    busy = true;
    const gen = generation;
    setTimeout(() => settle(next, gen, pending), SLIDE_MS);
  }

  function newGame() {
    generation++;
    busy = false;
    queued = null;
    state = Logic.newGame();
    fullRender();
  }

  // Keyboard
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const dir = KEY_TO_DIR[e.key];
    if (!dir) return;
    e.preventDefault();
    play(dir);
  });

  // Touch / swipe
  let touchStart = null;
  els.board.addEventListener('touchstart', (e) => {
    const t = e.changedTouches[0];
    touchStart = { x: t.clientX, y: t.clientY };
  }, { passive: true });

  els.board.addEventListener('touchend', (e) => {
    if (!touchStart) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStart.x;
    const dy = t.clientY - touchStart.y;
    touchStart = null;
    const MIN = 24;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < MIN) return;
    if (Math.abs(dx) > Math.abs(dy)) play(dx > 0 ? 'right' : 'left');
    else play(dy > 0 ? 'down' : 'up');
  }, { passive: true });

  els.newGame.addEventListener('click', newGame);
  els.tryAgain.addEventListener('click', newGame);
  els.keepGoing.addEventListener('click', () => {
    state = { ...state, keepGoing: true };
    renderOverlay();
  });

  newGame();
})();
