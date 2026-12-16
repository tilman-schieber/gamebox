/* Flood-It — rules and browser UI.
 *
 * Fill the board from the top-left corner with one colour. Each move recolours
 * the connected region that contains the top-left cell. Win by making the whole
 * board one colour before running out of moves.
 */
(function () {
  'use strict';

  const PALETTE = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4'];

  // Number of colours and moves per board cell side, by difficulty.
  const SETTINGS = {
    easy: { colors: 4, movesPerSide: 3 },
    medium: { colors: 5, movesPerSide: 2.5 },
    hard: { colors: 6, movesPerSide: 2 },
  };

  const FloodIt = {
    PALETTE,
    SETTINGS,

    maxMoves(size, difficulty) {
      return Math.round(size * SETTINGS[difficulty].movesPerSide);
    },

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

    newGame(size, difficulty, rng = Math.random) {
      const colors = SETTINGS[difficulty].colors;
      const maxMoves = FloodIt.maxMoves(size, difficulty);
      return {
        grid: FloodIt.randomBoard(size, colors, rng),
        colors,
        maxMoves,
        movesLeft: maxMoves,
        status: 'playing', // 'playing' | 'won' | 'lost'
      };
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
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = FloodIt;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const els = {
    board: document.getElementById('board'),
    size: document.getElementById('size'),
    difficulty: document.getElementById('difficulty'),
    newGame: document.getElementById('new-game'),
    palette: document.getElementById('palette'),
    moves: document.getElementById('moves'),
    movesText: document.getElementById('moves-text'),
  };

  let state = null;
  let cellEls = null;
  let resultEl = null;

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
  }

  function showResult() {
    const won = state.status === 'won';
    resultEl.innerHTML = '';
    const h = document.createElement('h2');
    h.textContent = won ? 'Flooded!' : 'Out of moves';
    const p = document.createElement('p');
    p.textContent = won
      ? (state.movesLeft ? `${state.movesLeft} move${state.movesLeft === 1 ? '' : 's'} to spare` : 'With the very last move!')
      : 'So close. Try another board.';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.textContent = won ? 'Play again' : 'Try again';
    btn.addEventListener('click', newGame);
    resultEl.append(h, p, btn);
    // Let the last wave finish before the card appears.
    setTimeout(() => { resultEl.hidden = false; btn.focus(); }, won ? 650 : 400);
  }

  function buildPalette() {
    els.palette.innerHTML = '';
    for (let i = 0; i < state.colors; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.style.background = FloodIt.PALETTE[i];
      b.title = `Colour ${i + 1}`;
      b.setAttribute('aria-label', `Colour ${i + 1}`);
      b.addEventListener('click', () => play(i));
      els.palette.appendChild(b);
    }
  }

  /** Show the board. `wave` maps cells that just changed to their delay, for the flood animation. */
  function render(wave = null) {
    const n = state.grid.length;
    // The region that the next move recolours: outlined so the board is easy to read.
    const region = new Set(FloodIt.region(state.grid, 0, 0).map(([r, c]) => r * n + c));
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
        // Outline the region as one shape: draw only the edges that face cells outside it.
        const inRegion = state.status === 'playing' && region.has(r * n + c);
        const out = (rr, cc) => rr < 0 || cc < 0 || rr >= n || cc >= n || !region.has(rr * n + cc);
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
    if (state.status === 'playing') resultEl.hidden = true;
    els.palette.querySelectorAll('.swatch').forEach((b, i) => {
      // Picking the corner's own colour would waste a move.
      b.disabled = state.status !== 'playing' || state.grid[0][0] === i;
      b.classList.toggle('current', state.grid[0][0] === i);
    });
  }

  function play(colour) {
    if (state.status !== 'playing' || state.grid[0][0] === colour) return;
    const n = state.grid.length;
    const before = new Set(FloodIt.region(state.grid, 0, 0).map(([r, c]) => r * n + c));
    state = FloodIt.play(state, colour);
    // The new region floods outward from the corner: delay each cell by its distance.
    const wave = new Map();
    for (const [r, c] of FloodIt.region(state.grid, 0, 0)) {
      const k = r * n + c;
      wave.set(k, Math.min((r + c) * 22, 700) + (before.has(k) ? 0 : 40));
    }
    render(wave);
    if (state.status !== 'playing') showResult();
  }

  function newGame() {
    const size = Number(els.size.value);
    state = FloodIt.newGame(size, els.difficulty.value);
    buildBoard();
    buildPalette();
    render();
  }

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const i = Number(e.key) - 1;
    if (Number.isInteger(i) && i >= 0 && i < state.colors) play(i);
  });

  els.newGame.addEventListener('click', newGame);
  els.size.addEventListener('change', newGame);
  els.difficulty.addEventListener('change', newGame);

  newGame();
})();
