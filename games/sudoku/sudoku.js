/* Sudoku — rules, generator and browser UI.
 *
 * Board sizes 4, 6 and 9 with boxes of 2x2, 2x3 and 3x3. The rules live in
 * `Sudoku` (pure functions, no DOM) so they can be tested in Node.
 */
(function () {
  'use strict';

  // Box shape [rows, cols] for each board size.
  const BOX = { 4: [2, 2], 6: [2, 3], 9: [3, 3] };

  // Clues to leave on the board. Generation removes cells while the puzzle
  // keeps a unique solution, so the target may not be reached exactly.
  const CLUES = {
    4: { easy: 10, medium: 8, hard: 6 },
    6: { easy: 22, medium: 18, hard: 14 },
    9: { easy: 40, medium: 32, hard: 26 },
  };

  const Sudoku = {
    BOX,
    CLUES,

    empty(n) {
      return Array.from({ length: n }, () => Array(n).fill(0));
    },

    clone(grid) {
      return grid.map((row) => row.slice());
    },

    shuffle(arr, rng = Math.random) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    },

    /** Values that could be placed at (r, c) without breaking row, column or box. */
    candidates(grid, r, c) {
      const n = grid.length;
      const [br, bc] = BOX[n];
      const used = new Set();
      for (let i = 0; i < n; i++) {
        used.add(grid[r][i]);
        used.add(grid[i][c]);
      }
      const r0 = Math.floor(r / br) * br;
      const c0 = Math.floor(c / bc) * bc;
      for (let i = 0; i < br; i++) {
        for (let j = 0; j < bc; j++) used.add(grid[r0 + i][c0 + j]);
      }
      const out = [];
      for (let v = 1; v <= n; v++) if (!used.has(v)) out.push(v);
      return out;
    },

    /** The empty cell with the fewest candidates, or null if the grid is full. */
    nextCell(grid) {
      let best = null;
      for (let r = 0; r < grid.length; r++) {
        for (let c = 0; c < grid.length; c++) {
          if (grid[r][c] !== 0) continue;
          const cands = Sudoku.candidates(grid, r, c);
          if (!best || cands.length < best.cands.length) {
            best = { r, c, cands };
            if (cands.length <= 1) return best;
          }
        }
      }
      return best;
    },

    /** Counts solutions, stopping at `limit`. Modifies `grid`; pass a clone. */
    countSolutions(grid, limit = 2) {
      const cell = Sudoku.nextCell(grid);
      if (!cell) return 1;
      let total = 0;
      for (const v of cell.cands) {
        grid[cell.r][cell.c] = v;
        total += Sudoku.countSolutions(grid, limit - total);
        grid[cell.r][cell.c] = 0;
        if (total >= limit) break;
      }
      return total;
    },

    /** A random completely filled, valid grid. */
    generate(n, rng = Math.random) {
      const grid = Sudoku.empty(n);
      const fill = () => {
        const cell = Sudoku.nextCell(grid);
        if (!cell) return true;
        for (const v of Sudoku.shuffle(cell.cands, rng)) {
          grid[cell.r][cell.c] = v;
          if (fill()) return true;
          grid[cell.r][cell.c] = 0;
        }
        return false;
      };
      fill();
      return grid;
    },

    /** A puzzle of size n with roughly the clues for `difficulty`, and a unique solution. */
    makePuzzle(n, difficulty, rng = Math.random) {
      const solution = Sudoku.generate(n, rng);
      const puzzle = Sudoku.clone(solution);
      const target = CLUES[n][difficulty];
      const cells = [];
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) cells.push([r, c]);

      let clues = n * n;
      for (const [r, c] of Sudoku.shuffle(cells, rng)) {
        if (clues <= target) break;
        const v = puzzle[r][c];
        puzzle[r][c] = 0;
        if (Sudoku.countSolutions(Sudoku.clone(puzzle), 2) === 1) {
          clues--;
        } else {
          puzzle[r][c] = v;
        }
      }
      return { puzzle, solution, clues };
    },

    /** bad[r][c] is true when the value at (r, c) repeats in its row, column or box. */
    conflicts(grid) {
      const n = grid.length;
      const [br, bc] = BOX[n];
      const bad = Array.from({ length: n }, () => Array(n).fill(false));
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          const v = grid[r][c];
          if (!v) continue;
          for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
              if (i === r && j === c) continue;
              const sameRow = i === r;
              const sameCol = j === c;
              const sameBox = Math.floor(i / br) === Math.floor(r / br) &&
                Math.floor(j / bc) === Math.floor(c / bc);
              if ((sameRow || sameCol || sameBox) && grid[i][j] === v) bad[r][c] = true;
            }
          }
        }
      }
      return bad;
    },

    /** True when every cell is filled and nothing conflicts. */
    isSolved(grid) {
      if (grid.some((row) => row.some((v) => v === 0))) return false;
      return !Sudoku.conflicts(grid).some((row) => row.some(Boolean));
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Sudoku;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const els = {
    board: document.getElementById('board'),
    size: document.getElementById('size'),
    difficulty: document.getElementById('difficulty'),
    newGame: document.getElementById('new-game'),
    pad: document.getElementById('pad'),
    status: document.getElementById('status'),
  };

  let n = 9;
  let given = null;    // given[r][c] is true for clue cells
  let grid = null;     // current values, 0 = empty
  let selected = null; // [r, c] or null
  let cellEls = null;  // cellEls[r][c] is the DOM element for that cell

  function setValue(v) {
    if (!selected) return;
    const [r, c] = selected;
    if (given[r][c]) return;
    grid[r][c] = v;
    render();
  }

  function select(r, c) {
    selected = [r, c];
    render();
  }

  function moveSelection(dr, dc) {
    if (!selected) {
      selected = [0, 0];
    } else {
      selected = [
        Math.min(n - 1, Math.max(0, selected[0] + dr)),
        Math.min(n - 1, Math.max(0, selected[1] + dc)),
      ];
    }
    render();
  }

  function buildBoard() {
    const [br, bc] = Sudoku.BOX[n];
    els.board.innerHTML = '';
    els.board.style.setProperty('--n', n);
    cellEls = [];
    for (let r = 0; r < n; r++) {
      cellEls.push([]);
      for (let c = 0; c < n; c++) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'cell';
        if ((c + 1) % bc === 0 && c + 1 < n) el.classList.add('box-right');
        if ((r + 1) % br === 0 && r + 1 < n) el.classList.add('box-bottom');
        el.addEventListener('click', () => select(r, c));
        els.board.appendChild(el);
        cellEls[r].push(el);
      }
    }
  }

  function buildPad() {
    els.pad.innerHTML = '';
    for (let v = 1; v <= n; v++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pad-btn';
      b.textContent = v;
      b.addEventListener('click', () => setValue(v));
      els.pad.appendChild(b);
    }
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'pad-btn pad-clear';
    clear.textContent = '×';
    clear.title = 'Clear cell';
    clear.addEventListener('click', () => setValue(0));
    els.pad.appendChild(clear);
  }

  function render() {
    const bad = Sudoku.conflicts(grid);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const el = cellEls[r][c];
        const v = grid[r][c];
        el.textContent = v || '';
        el.classList.toggle('given', given[r][c]);
        el.classList.toggle('conflict', bad[r][c]);
        el.classList.toggle('selected', !!selected && selected[0] === r && selected[1] === c);
      }
    }
    if (Sudoku.isSolved(grid)) {
      els.status.textContent = 'Solved!';
    } else {
      els.status.textContent = '';
    }
  }

  function newGame() {
    n = Number(els.size.value);
    const { puzzle } = Sudoku.makePuzzle(n, els.difficulty.value);
    given = puzzle.map((row) => row.map((v) => v !== 0));
    grid = Sudoku.clone(puzzle);
    selected = null;
    buildBoard();
    buildPad();
    render();
  }

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[e.key]) {
      e.preventDefault();
      moveSelection(...arrows[e.key]);
    } else if (/^[1-9]$/.test(e.key) && Number(e.key) <= n) {
      setValue(Number(e.key));
    } else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
      setValue(0);
    }
  });

  els.newGame.addEventListener('click', newGame);
  els.size.addEventListener('change', newGame);
  els.difficulty.addEventListener('change', newGame);

  newGame();
})();
