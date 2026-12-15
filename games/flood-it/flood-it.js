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
    status: document.getElementById('status'),
  };

  let state = null;
  let cellEls = null;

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

  function render() {
    const n = state.grid.length;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        cellEls[r][c].style.background = FloodIt.PALETTE[state.grid[r][c]];
      }
    }
    els.moves.textContent = `${state.movesLeft} of ${state.maxMoves} moves left`;
    if (state.status === 'won') els.status.textContent = 'Flooded! You win.';
    else if (state.status === 'lost') els.status.textContent = 'Out of moves.';
    else els.status.textContent = '';
    els.palette.querySelectorAll('.swatch').forEach((b, i) => {
      b.disabled = state.status !== 'playing';
      b.classList.toggle('current', state.grid[0][0] === i);
    });
  }

  function play(colour) {
    state = FloodIt.play(state, colour);
    render();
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
