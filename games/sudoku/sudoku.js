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

    /** True when (r1, c1) and (r2, c2) share a row, column or box (a cell is its own peer). */
    isPeer(n, r1, c1, r2, c2) {
      const [br, bc] = BOX[n];
      return r1 === r2 || c1 === c2 ||
        (Math.floor(r1 / br) === Math.floor(r2 / br) && Math.floor(c1 / bc) === Math.floor(c2 / bc));
    },

    /** Pencil notes: notes[r][c] is a sorted array of candidate numbers. */
    emptyNotes(n) {
      return Array.from({ length: n }, () => Array.from({ length: n }, () => []));
    },

    /** New notes with v added to or removed from cell (r, c). */
    toggleNote(notes, r, c, v) {
      const out = Sudoku.clone(notes);
      const cell = notes[r][c];
      out[r][c] = cell.includes(v) ? cell.filter((x) => x !== v) : [...cell, v].sort((a, b) => a - b);
      return out;
    },

    /**
     * Puts v (0 = clear) at (r, c). Returns a new grid and new notes: the cell's
     * own notes are cleared and v is removed from the notes of its peers.
     */
    placeValue(grid, notes, r, c, v) {
      const n = grid.length;
      const newGrid = Sudoku.clone(grid);
      newGrid[r][c] = v;
      const newNotes = notes.map((row, i) => row.map((cell, j) => {
        if (i === r && j === c) return [];
        if (v && Sudoku.isPeer(n, r, c, i, j)) return cell.filter((x) => x !== v);
        return cell;
      }));
      return { grid: newGrid, notes: newNotes };
    },

    /** counts[v] is how often v appears on the board. */
    countValues(grid) {
      const counts = Array(grid.length + 1).fill(0);
      for (const v of grid.flat()) counts[v]++;
      return counts;
    },

    /** Milliseconds as m:ss. */
    formatTime(ms) {
      const s = Math.floor(ms / 1000);
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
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
    timer: document.getElementById('timer'),
    best: document.getElementById('best'),
    notes: document.getElementById('notes'),
    undo: document.getElementById('undo'),
  };

  let n = 9;
  let given = null;    // given[r][c] is true for clue cells
  let grid = null;     // current values, 0 = empty
  let notes = null;    // notes[r][c] is an array of pencil marks
  let history = [];    // earlier { grid, notes } states, for undo
  let selected = null; // [r, c] or null
  let cellEls = null;  // cellEls[r][c] is the DOM element for that cell
  let padEls = null;   // padEls[v - 1] is the pad button for v
  let notesMode = false;
  let solved = false;
  let startTime = 0;
  let timerId = null;

  const bestKey = () => `sudoku-best-${n}-${els.difficulty.value}`;

  function loadBest() {
    try {
      const v = Number(localStorage.getItem(bestKey()));
      return v > 0 ? v : null;
    } catch {
      return null;
    }
  }

  function saveBest(ms) {
    try {
      localStorage.setItem(bestKey(), String(ms));
    } catch {
      // Storage unavailable (e.g. private mode): the best time just isn't kept.
    }
  }

  function showBest() {
    const best = loadBest();
    els.best.textContent = best ? `Best ${Sudoku.formatTime(best)}` : '';
  }

  function tick() {
    els.timer.textContent = Sudoku.formatTime(Date.now() - startTime);
  }

  function commit(next) {
    history.push({ grid, notes });
    grid = next.grid;
    notes = next.notes;
    render();
  }

  function enter(v) {
    if (!selected || solved) return;
    const [r, c] = selected;
    if (given[r][c]) return;
    if (notesMode && v) {
      if (grid[r][c]) return; // notes only go into empty cells
      commit({ grid, notes: Sudoku.toggleNote(notes, r, c, v) });
    } else {
      if (grid[r][c] === v && notes[r][c].length === 0) return; // nothing would change
      commit(Sudoku.placeValue(grid, notes, r, c, v));
    }
  }

  function undo() {
    if (!history.length || solved) return;
    ({ grid, notes } = history.pop());
    render();
  }

  function toggleNotesMode() {
    notesMode = !notesMode;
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
    // Notes use a mini grid shaped like a box: 3x3 for 9, 2x3 for 6, 2x2 for 4.
    els.board.style.setProperty('--note-rows', br);
    els.board.style.setProperty('--note-cols', bc);
    cellEls = [];
    for (let r = 0; r < n; r++) {
      cellEls.push([]);
      for (let c = 0; c < n; c++) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'cell';
        el.addEventListener('click', () => select(r, c));
        els.board.appendChild(el);
        cellEls[r].push(el);
      }
    }
    // Thick lines along the box boundaries, drawn over the thin cell grid.
    for (let k = 1; k * bc < n; k++) {
      const line = document.createElement('div');
      line.className = 'box-line vertical';
      line.style.left = `${(k * bc / n) * 100}%`;
      els.board.appendChild(line);
    }
    for (let k = 1; k * br < n; k++) {
      const line = document.createElement('div');
      line.className = 'box-line horizontal';
      line.style.top = `${(k * br / n) * 100}%`;
      els.board.appendChild(line);
    }
  }

  function buildPad() {
    els.pad.innerHTML = '';
    padEls = [];
    for (let v = 1; v <= n; v++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pad-btn';
      b.textContent = v;
      b.addEventListener('click', () => enter(v));
      els.pad.appendChild(b);
      padEls.push(b);
    }
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'pad-btn pad-clear';
    clear.textContent = '×';
    clear.title = 'Clear cell';
    clear.addEventListener('click', () => enter(0));
    els.pad.appendChild(clear);
  }

  function renderCell(el, v, cellNotes) {
    if (v || !cellNotes.length) {
      el.textContent = v || '';
      return;
    }
    const box = document.createElement('span');
    box.className = 'notes';
    for (let k = 1; k <= n; k++) {
      const s = document.createElement('span');
      s.textContent = cellNotes.includes(k) ? k : '';
      box.appendChild(s);
    }
    el.replaceChildren(box);
  }

  function render() {
    const bad = Sudoku.conflicts(grid);
    const [sr, sc] = selected || [-1, -1];
    const selValue = selected ? grid[sr][sc] : 0;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const el = cellEls[r][c];
        const v = grid[r][c];
        renderCell(el, v, notes[r][c]);
        el.classList.toggle('given', given[r][c]);
        el.classList.toggle('conflict', bad[r][c]);
        el.classList.toggle('selected', !!selected && sr === r && sc === c);
        // Light highlight for the selected cell's row, column and box, and for matching numbers.
        el.classList.toggle('peer', !!selected && Sudoku.isPeer(n, r, c, sr, sc));
        el.classList.toggle('same', !!selValue && v === selValue);
      }
    }

    const counts = Sudoku.countValues(grid);
    padEls.forEach((b, i) => b.classList.toggle('done', counts[i + 1] >= n));
    els.pad.classList.toggle('notes-mode', notesMode);
    els.notes.classList.toggle('active', notesMode);
    els.notes.setAttribute('aria-pressed', notesMode);
    els.undo.disabled = !history.length || solved;

    if (!solved && Sudoku.isSolved(grid)) finish();
  }

  function finish() {
    solved = true;
    clearInterval(timerId);
    const time = Date.now() - startTime;
    els.timer.textContent = Sudoku.formatTime(time);
    els.undo.disabled = true;
    const best = loadBest();
    let msg = `Solved in ${Sudoku.formatTime(time)}!`;
    if (!best || time < best) {
      saveBest(time);
      showBest();
      msg += ' New best time!';
    }
    els.status.textContent = msg;
  }

  function newGame() {
    n = Number(els.size.value);
    const { puzzle } = Sudoku.makePuzzle(n, els.difficulty.value);
    given = puzzle.map((row) => row.map((v) => v !== 0));
    grid = Sudoku.clone(puzzle);
    notes = Sudoku.emptyNotes(n);
    history = [];
    selected = null;
    solved = false;
    els.status.textContent = '';
    clearInterval(timerId);
    startTime = Date.now();
    tick();
    timerId = setInterval(tick, 1000);
    showBest();
    buildBoard();
    buildPad();
    render();
  }

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    const key = e.key.toLowerCase();
    if (arrows[e.key]) {
      e.preventDefault();
      moveSelection(...arrows[e.key]);
    } else if (/^[1-9]$/.test(e.key) && Number(e.key) <= n) {
      enter(Number(e.key));
    } else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
      enter(0);
    } else if (key === 'n') {
      toggleNotesMode();
    } else if (key === 'u') {
      undo();
    }
  });

  els.newGame.addEventListener('click', newGame);
  els.size.addEventListener('change', newGame);
  els.difficulty.addEventListener('change', newGame);
  els.notes.addEventListener('click', toggleNotesMode);
  els.undo.addEventListener('click', undo);

  newGame();
})();
