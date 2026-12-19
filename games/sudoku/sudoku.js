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

  // Three dailies a day, one per difficulty, all 9×9.
  const DAILY_LEVELS = ['easy', 'medium', 'hard'];

  const UNITS = {}; // units(n) cache

  const Sudoku = {
    BOX,
    CLUES,
    DAILY_LEVELS,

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

    /**
     * Unit lists for size n, cached: rows, columns and boxes as arrays of cell
     * indexes (r * n + c), plus each cell's peers and the units it belongs to.
     */
    units(n) {
      if (UNITS[n]) return UNITS[n];
      const [br, bc] = BOX[n];
      const rows = [], cols = [], boxes = [];
      for (let i = 0; i < n; i++) {
        rows.push(Array.from({ length: n }, (_, j) => i * n + j));
        cols.push(Array.from({ length: n }, (_, j) => j * n + i));
      }
      for (let r0 = 0; r0 < n; r0 += br) {
        for (let c0 = 0; c0 < n; c0 += bc) {
          const box = [];
          for (let i = 0; i < br; i++) for (let j = 0; j < bc; j++) box.push((r0 + i) * n + c0 + j);
          boxes.push(box);
        }
      }
      const peers = Array.from({ length: n * n }, (_, a) => {
        const out = [];
        for (let b = 0; b < n * n; b++) {
          if (a !== b && Sudoku.isPeer(n, Math.floor(a / n), a % n, Math.floor(b / n), b % n)) out.push(b);
        }
        return out;
      });
      UNITS[n] = { rows, cols, boxes, all: [...rows, ...cols, ...boxes], peers };
      return UNITS[n];
    },

    /**
     * Solve the way a person would, without guessing. Techniques by level:
     * 1 = naked and hidden singles, 2 = also naked pairs and pointing /
     * box-line reduction. Returns { solved, level, grid } where level is the
     * hardest technique that was needed (0 if nothing was left to do).
     * A puzzle this solves has exactly one solution.
     */
    logicSolve(puzzle, maxLevel = 2) {
      const n = puzzle.length;
      const { all, boxes, rows, cols, peers } = Sudoku.units(n);
      const g = puzzle.flat();
      const full = (1 << (n + 1)) - 2; // bits 1..n
      const cand = g.map(() => full);
      const bits = (m) => { let k = 0; while (m) { m &= m - 1; k++; } return k; };
      const valueOf = (m) => 31 - Math.clz32(m);
      let ok = true;
      const place = (i, v) => {
        g[i] = v;
        cand[i] = 0;
        for (const p of peers[i]) cand[p] &= ~(1 << v);
      };
      for (let i = 0; i < g.length; i++) {
        if (g[i]) { const v = g[i]; g[i] = 0; place(i, v); }
      }
      let level = 0;

      const step = () => {
        // Naked single: a cell with one candidate left.
        for (let i = 0; i < g.length; i++) {
          if (g[i]) continue;
          if (!cand[i]) { ok = false; return 0; }
          if (bits(cand[i]) === 1) { place(i, valueOf(cand[i])); return 1; }
        }
        // Hidden single: a number with one place left in a unit.
        for (const unit of all) {
          for (let v = 1; v <= n; v++) {
            let spot = -1, count = 0, present = false;
            for (const i of unit) {
              if (g[i] === v) { present = true; break; }
              if (cand[i] & (1 << v)) { spot = i; count++; }
            }
            if (present) continue;
            if (count === 0) { ok = false; return 0; }
            if (count === 1) { place(spot, v); return 1; }
          }
        }
        if (maxLevel < 2) return 0;
        let changed = false;
        // Naked pair: two cells in a unit with the same two candidates.
        for (const unit of all) {
          for (let a = 0; a < unit.length; a++) {
            const m = cand[unit[a]];
            if (g[unit[a]] || bits(m) !== 2) continue;
            for (let b = a + 1; b < unit.length; b++) {
              if (cand[unit[b]] !== m || g[unit[b]]) continue;
              for (const i of unit) {
                if (i !== unit[a] && i !== unit[b] && (cand[i] & m)) { cand[i] &= ~m; changed = true; }
              }
            }
          }
        }
        // Pointing / box-line: if a number's spots in one unit all lie in a
        // second unit, it can't go anywhere else in that second unit.
        const lines = [...rows, ...cols];
        const pairsOf = [];
        for (const box of boxes) for (const line of lines) pairsOf.push([box, line], [line, box]);
        for (const [from, to] of pairsOf) {
          const inTo = new Set(to);
          if (!from.some((i) => inTo.has(i))) continue;
          for (let v = 1; v <= n; v++) {
            const bit = 1 << v;
            const spots = from.filter((i) => !g[i] && (cand[i] & bit));
            if (spots.length < 2 || !spots.every((i) => inTo.has(i))) continue;
            const inFrom = new Set(from);
            for (const i of to) {
              if (!inFrom.has(i) && !g[i] && (cand[i] & bit)) { cand[i] &= ~bit; changed = true; }
            }
          }
        }
        return changed ? 2 : 0;
      };

      for (;;) {
        if (!g.includes(0)) break;
        const used = step();
        if (!ok || !used) break;
        level = Math.max(level, used);
      }
      const grid = [];
      for (let r = 0; r < n; r++) grid.push(g.slice(r * n, r * n + n));
      return { solved: ok && !g.includes(0), level, grid };
    },

    /**
     * Difficulty of a puzzle by the technique it needs: 1 singles only,
     * 2 pairs or pointing, 3 more than that (or not uniquely solvable by logic).
     */
    grade(puzzle) {
      if (Sudoku.logicSolve(puzzle, 1).solved) return 1;
      return Sudoku.logicSolve(puzzle, 2).solved ? 2 : 3;
    },

    /**
     * A puzzle of size n for `difficulty`, with a unique solution:
     * easy and medium are solvable with singles alone (medium with fewer
     * clues), hard needs naked pairs or pointing. Cells are removed one by one
     * as long as the logic solver at the allowed level still finishes the
     * puzzle, which also guarantees uniqueness.
     */
    makePuzzle(n, difficulty, rng = Math.random) {
      const target = CLUES[n][difficulty];
      const maxLevel = difficulty === 'hard' ? 2 : 1;
      // Only 9×9 insists on pairs for hard: small boards rarely need them,
      // so there hard just means fewer clues with pairs allowed.
      const needPairs = maxLevel === 2 && n === 9;
      let last = null;
      for (let attempt = 0; attempt < 12; attempt++) {
        const solution = Sudoku.generate(n, rng);
        const puzzle = Sudoku.clone(solution);
        const cells = [];
        for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) cells.push([r, c]);
        let clues = n * n;
        let level = 1;
        for (const [r, c] of Sudoku.shuffle(cells, rng)) {
          // Stop at the target; a 9×9 hard puzzle keeps going until it needs pairs.
          if (clues <= target && (!needPairs || level === 2)) break;
          const v = puzzle[r][c];
          puzzle[r][c] = 0;
          if (Sudoku.logicSolve(puzzle, maxLevel).solved) {
            clues--;
            if (needPairs && clues <= target) level = Sudoku.grade(puzzle);
          } else {
            puzzle[r][c] = v;
          }
        }
        last = { puzzle, solution, clues, level: Sudoku.grade(puzzle) };
        if (!needPairs || last.level === 2) return last;
      }
      return last;
    },

    /** A 9×9 daily of `difficulty`; `rng` comes from the day's seed for that difficulty. */
    daily(rng, difficulty) {
      return { ...Sudoku.makePuzzle(9, difficulty, rng), difficulty };
    },

    /** Cells [r, c] whose entered value differs from the solution. */
    mistakes(grid, solution) {
      const out = [];
      grid.forEach((row, r) => row.forEach((v, c) => { if (v && v !== solution[r][c]) out.push([r, c]); }));
      return out;
    },

    /**
     * The next cell to reveal and why. Wrong entries come first; then a
     * naked single, then a hidden single; failing those, the cell with the
     * fewest candidates is simply revealed. Returns
     * { r, c, v, kind: 'wrong'|'naked'|'hidden'|'reveal', unit } or null when solved.
     */
    hint(grid, solution) {
      const n = grid.length;
      const wrong = Sudoku.mistakes(grid, solution);
      if (wrong.length) {
        const [r, c] = wrong[0];
        return { r, c, v: solution[r][c], kind: 'wrong' };
      }
      let fewest = null;
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (grid[r][c]) continue;
          const cands = Sudoku.candidates(grid, r, c);
          if (cands.length === 1) return { r, c, v: cands[0], kind: 'naked' };
          if (!fewest || cands.length < fewest.len) fewest = { r, c, len: cands.length };
        }
      }
      if (!fewest) return null;
      const { rows, cols, boxes } = Sudoku.units(n);
      const named = [['row', rows], ['column', cols], ['box', boxes]];
      for (const [unit, list] of named) {
        for (const cellsOf of list) {
          for (let v = 1; v <= n; v++) {
            const spots = [];
            let present = false;
            for (const i of cellsOf) {
              const r = Math.floor(i / n), c = i % n;
              if (grid[r][c] === v) { present = true; break; }
              if (!grid[r][c] && Sudoku.candidates(grid, r, c).includes(v)) spots.push([r, c]);
            }
            if (!present && spots.length === 1) {
              const [r, c] = spots[0];
              return { r, c, v, kind: 'hidden', unit };
            }
          }
        }
      }
      return { r: fewest.r, c: fewest.c, v: solution[fewest.r][fewest.c], kind: 'reveal' };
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
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Sudoku;
  }

  if (typeof document === 'undefined') return;




  // ---------------------------------------------------------------- UI

  const DIFF_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
  const LEVELS = Sudoku.DAILY_LEVELS;
  const modeId = (size, diff) => `${size}-${diff}`;
  const modeLabel = (id) => {
    if (id === 'daily') return 'Daily';
    const daily = /^daily-(\w+)$/.exec(id);
    if (daily) return `Daily ${daily[1]}`;
    const [size, diff] = id.split('-');
    return `${size}×${size} ${diff}`;
  };

  const store = Gamebox.init({
    id: 'sudoku',
    title: 'Sudoku',
    metric: { label: 'Best time', better: 'low', format: Gamebox.formatTime },
    modes: modeLabel,
    daily: true,
  });

  // Old best times (ms, one key per size and difficulty) become stats bests (s).
  (function migrateBests() {
    const stats = store.get('stats', null) || Gamebox.emptyStats();
    let changed = false;
    for (const size of [4, 6, 9]) {
      for (const diff of Object.keys(DIFF_LABEL)) {
        const key = `sudoku-best-${size}-${diff}`;
        const ms = Number(Gamebox.readRaw(key));
        Gamebox.removeRaw(key);
        if (!(ms > 0)) continue;
        const id = modeId(size, diff);
        const m = Object.assign({ played: 0, won: 0, streak: 0, maxStreak: 0, best: null, total: 0, last: null }, stats.modes[id]);
        const secs = Math.floor(ms / 1000);
        if (m.best == null || secs < m.best) m.best = secs;
        stats.modes[id] = m;
        changed = true;
      }
    }
    if (changed) store.set('stats', stats);
  })();

  // The single weekday daily of earlier versions is replaced by three a day.
  store.remove('daily');

  const els = {
    board: document.getElementById('board'),
    result: document.getElementById('result'),
    size: document.getElementById('size'),
    sizeLabel: document.getElementById('size-label'),
    difficulty: document.getElementById('difficulty'),
    difficultyLabel: document.getElementById('difficulty-label'),
    newGame: document.getElementById('new-game'),
    tabs: [...document.querySelectorAll('.tab[data-mode]')],
    levels: document.getElementById('levels'),
    levelTabs: [...document.querySelectorAll('.tab[data-level]')],
    pad: document.getElementById('pad'),
    status: document.getElementById('status'),
    name: document.getElementById('name'),
    time: document.getElementById('time'),
    best: document.getElementById('best'),
    bestStat: document.getElementById('best-stat'),
    notes: document.getElementById('notes'),
    notesLabel: document.getElementById('notes-label'),
    erase: document.getElementById('erase'),
    check: document.getElementById('check'),
    hint: document.getElementById('hint'),
    undo: document.getElementById('undo'),
  };

  const HISTORY_KEEP = 200; // undo steps kept in saved games
  const LONG_PRESS_MS = 450;

  let mode = 'daily';  // 'daily' or 'practice'
  let level = 'medium'; // the daily difficulty on show
  let game = null;     // { key, n, difficulty, puzzle, solution, assisted, solved }
  let n = 9;
  let grid = null;     // current values, 0 = empty
  let notes = null;    // notes[r][c] is an array of pencil marks
  let history = [];    // earlier { grid, notes } states, for undo
  let selected = null; // [r, c] or null
  let cellEls = null;  // cellEls[r][c] is the DOM element for that cell
  let padEls = null;   // padEls[v - 1] is the pad key for v
  let notesMode = false;
  let wrong = new Set(); // cells marked by Check, until the next change
  let hideResult = () => {};

  const timer = Gamebox.timer((s) => { els.time.textContent = Gamebox.formatTime(s); });
  const given = (r, c) => game.puzzle[r][c] !== 0;
  const started = () => !!game && !game.solved && (history.length > 0 || timer.seconds() >= 1);
  const setStatus = (text) => { els.status.textContent = text; };
  const dailyName = (d) => `daily-${d}`;

  // ---------- saving

  /** Store name of the current game: one per daily difficulty, one for practice. */
  function slot() {
    return mode === 'daily' ? dailyName(game.difficulty) : 'practice';
  }

  function save() {
    if (!game) return;
    store.set(slot(), {
      ...game,
      grid,
      notes,
      history: history.slice(-HISTORY_KEEP),
      elapsed: timer.seconds(),
    });
  }

  function load(saved) {
    const { grid: g, notes: no, history: h, elapsed, ...rest } = saved;
    game = rest;
    n = game.n;
    grid = g;
    notes = no;
    history = h || [];
    selected = null;
    wrong = new Set();
    hideResult();
    setStatus('');
    timer.reset(elapsed || 0);
    buildBoard();
    buildPad();
    renderHeader();
    render();
  }

  // ---------- games

  function fresh(p, extra) {
    return {
      ...extra,
      n: p.puzzle.length,
      puzzle: p.puzzle,
      solution: p.solution,
      assisted: false,
      solved: false,
      grid: Sudoku.clone(p.puzzle),
      notes: Sudoku.emptyNotes(p.puzzle.length),
      history: [],
      elapsed: 0,
    };
  }

  function newPractice() {
    const size = Number(els.size.value);
    const difficulty = els.difficulty.value;
    store.set('settings', { size, difficulty });
    load(fresh(Sudoku.makePuzzle(size, difficulty), { difficulty }));
    save();
  }

  /** True if the daily of difficulty d for date key has been solved. */
  function dailySolved(d, key = Gamebox.today()) {
    const day = Gamebox.dailyResult(Gamebox.loadStats(), key);
    if (day && day.variants && day.variants[d] && day.variants[d].won) return true;
    const saved = store.get(dailyName(d));
    return !!(saved && saved.key === key && saved.solved);
  }

  function loadDaily() {
    const key = Gamebox.today();
    const saved = store.get(dailyName(level));
    renderLevels();
    if (saved && saved.key === key && saved.n === 9 && saved.grid) {
      load(saved);
      if (game.solved) showSolved();
      return;
    }
    const p = Sudoku.daily(Gamebox.rng(Gamebox.dailySeed('sudoku', key, level)), level);
    load(fresh(p, { key, difficulty: level }));
    save();
  }

  function loadPractice() {
    const saved = store.get('practice');
    if (saved && !saved.solved && saved.n) {
      els.size.value = String(saved.n);
      els.difficulty.value = saved.difficulty;
      load(saved);
    } else {
      newPractice();
    }
  }

  function setMode(m) {
    if (game && mode !== m) save();
    mode = m;
    store.set('mode', m);
    els.tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.mode === m)));
    const daily = m === 'daily';
    els.levels.hidden = !daily;
    els.sizeLabel.hidden = daily;
    els.difficultyLabel.hidden = daily;
    els.newGame.hidden = daily;
    if (daily) loadDaily(); else loadPractice();
  }

  function setLevel(d) {
    if (mode !== 'daily') { level = d; store.set('daily-level', d); setMode('daily'); return; }
    if (d === level && game && game.key === Gamebox.today()) return;
    save();
    level = d;
    store.set('daily-level', d);
    loadDaily();
  }

  async function confirmDiscard() {
    if (!started()) return true;
    return Gamebox.confirm({ title: 'Start a new game?', message: 'Your current game will be lost.', ok: 'New game' });
  }

  async function requestNewGame() {
    if (mode !== 'practice') return;
    if (await confirmDiscard()) newPractice();
  }

  async function changeSettings() {
    if (await confirmDiscard()) {
      newPractice();
    } else {
      els.size.value = String(game.n);
      els.difficulty.value = game.difficulty;
    }
  }

  // ---------- moves

  function begin() {
    if (!timer.running && !game.solved) timer.start();
  }

  function commit(next) {
    history.push({ grid, notes });
    grid = next.grid;
    notes = next.notes;
    wrong = new Set();
    begin();
    render();
    save();
  }

  /** Put v (0 = erase) into the selected cell, as a note if asNote. */
  /** A long press on a pad key: a note, or a word on why none can go there. */
  function noteByPress(v) {
    if (!selected || game.solved) return;
    const [r, c] = selected;
    if (given(r, c) || grid[r][c]) {
      setStatus('Notes go into empty cells.');
      Gamebox.sound('error');
      return;
    }
    enter(v, true);
  }

  function enter(v, asNote = notesMode) {
    if (!selected || game.solved) return;
    const [r, c] = selected;
    if (given(r, c)) return;
    if (asNote && v) {
      if (grid[r][c]) return; // notes only go into empty cells
      commit({ grid, notes: Sudoku.toggleNote(notes, r, c, v) });
      Gamebox.sound('tap');
    } else {
      if (grid[r][c] === v && notes[r][c].length === 0) return; // nothing would change
      commit(Sudoku.placeValue(grid, notes, r, c, v));
      if (game.solved) return;
      if (v && Sudoku.conflicts(grid)[r][c]) Gamebox.sound('error');
      else Gamebox.sound(v ? 'place' : 'tap');
    }
  }

  function undo() {
    if (!history.length || game.solved) return;
    ({ grid, notes } = history.pop());
    wrong = new Set();
    render();
    save();
  }

  function toggleNotesMode() {
    if (game.solved) return;
    notesMode = !notesMode;
    render();
  }

  function hint() {
    if (game.solved) return;
    const h = Sudoku.hint(grid, game.solution);
    if (!h) return;
    game.assisted = true;
    selected = [h.r, h.c];
    const why = {
      wrong: `This cell was wrong; it is ${h.v}.`,
      naked: `${h.v} is the only number that fits here: the others are in its row, column or box.`,
      hidden: `This is the only place for ${h.v} in its ${h.unit}.`,
      reveal: `No single step is left, so this cell was revealed: ${h.v}.`,
    }[h.kind];
    commit(Sudoku.placeValue(grid, notes, h.r, h.c, h.v));
    if (game.solved) return;
    Gamebox.sound('place');
    setStatus(`Hint: ${why}`);
    const el = cellEls[h.r][h.c];
    if (document.activeElement && document.activeElement.classList.contains('cell')) el.focus({ preventScroll: true });
    el.classList.remove('hinted');
    void el.offsetWidth; // restart the flash animation
    el.classList.add('hinted');
  }

  function check() {
    if (game.solved) return;
    const bad = Sudoku.mistakes(grid, game.solution);
    game.assisted = true;
    wrong = new Set(bad.map(([r, c]) => r * n + c));
    render();
    save();
    if (bad.length) Gamebox.sound('error');
    setStatus(bad.length ? `${bad.length} ${bad.length === 1 ? 'number is' : 'numbers are'} wrong.` : 'No mistakes so far.');
  }

  function select(r, c) {
    selected = [r, c];
    render();
  }

  function moveSelection(dr, dc) {
    selected = selected
      ? [Math.min(n - 1, Math.max(0, selected[0] + dr)), Math.min(n - 1, Math.max(0, selected[1] + dc))]
      : [0, 0];
    render();
    cellEls[selected[0]][selected[1]].focus({ preventScroll: true });
  }

  // ---------- drawing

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

  /**
   * One key per number. A tap enters it (as a note in notes mode); a long
   * press always pencils it in as a note.
   */
  function buildPad() {
    els.pad.innerHTML = '';
    els.pad.style.setProperty('--n', n);
    els.pad.style.setProperty('--box-cols', Sudoku.BOX[n][1]);
    padEls = [];
    for (let v = 1; v <= n; v++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'key';
      const digit = document.createElement('span');
      digit.className = 'key-digit';
      digit.textContent = v;
      b.append(digit);

      // Long press: a note whatever the mode. The key captures the pointer, so a
      // finger that wobbles a little (or a browser that starts a pan) doesn't
      // cancel it; only a real slide away does.
      let pressTimer = null;
      let longPressed = false;
      let start = null;
      const cancel = () => {
        clearTimeout(pressTimer);
        pressTimer = null;
        b.classList.remove('pressing');
      };
      b.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || b.disabled) return;
        longPressed = false;
        cancel();
        start = [e.clientX, e.clientY];
        try { b.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        b.classList.add('pressing');
        pressTimer = setTimeout(() => {
          pressTimer = null;
          longPressed = true;
          b.classList.remove('pressing');
          if (navigator.vibrate) navigator.vibrate(12);
          noteByPress(v);
        }, LONG_PRESS_MS);
      });
      b.addEventListener('pointermove', (e) => {
        if (pressTimer && start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 16) cancel();
      });
      for (const ev of ['pointerup', 'pointercancel']) b.addEventListener(ev, cancel);
      b.addEventListener('click', () => {
        if (longPressed) { longPressed = false; return; } // the long press already entered a note
        enter(v);
      });
      els.pad.appendChild(b);
      padEls.push(b);
    }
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

  function renderLevels() {
    const key = Gamebox.today();
    for (const t of els.levelTabs) {
      const d = t.dataset.level;
      const done = dailySolved(d, key);
      t.setAttribute('aria-pressed', String(d === level));
      t.classList.toggle('done', done);
      t.textContent = DIFF_LABEL[d];
      if (done) {
        const tick = document.createElement('span');
        tick.className = 'tick';
        tick.setAttribute('aria-hidden', 'true');
        tick.textContent = '✓';
        t.appendChild(tick);
      }
      t.setAttribute('aria-label', `${DIFF_LABEL[d]}${done ? ', solved' : ''}`);
    }
  }

  function renderHeader() {
    const diff = DIFF_LABEL[game.difficulty];
    els.name.textContent = mode === 'daily'
      ? `Daily #${Gamebox.dayNumber(game.key)} · ${diff}`
      : `${n}×${n} · ${diff}`;
    const best = Gamebox.best(mode === 'daily' ? dailyName(game.difficulty) : modeId(n, game.difficulty));
    els.bestStat.hidden = best == null;
    els.best.textContent = best == null ? '' : Gamebox.formatTime(best);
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
        el.classList.toggle('given', given(r, c));
        el.classList.toggle('conflict', bad[r][c]);
        el.classList.toggle('wrong', wrong.has(r * n + c));
        el.classList.toggle('selected', !!selected && sr === r && sc === c);
        // Light highlight for the selected cell's row, column and box, and for matching numbers.
        el.classList.toggle('peer', !!selected && Sudoku.isPeer(n, r, c, sr, sc));
        el.classList.toggle('same', !!selValue && v === selValue);
        el.setAttribute('aria-label', `Row ${r + 1}, column ${c + 1}: ${v || 'empty'}`);
      }
    }

    const over = game.solved;
    const counts = Sudoku.countValues(grid);
    padEls.forEach((b, i) => {
      const v = i + 1;
      const left = Math.max(0, n - counts[v]);
      b.classList.toggle('done', left === 0);
      b.disabled = over || left === 0;
      b.setAttribute('aria-label', left ? `${v}, ${left} left` : `${v}, all placed`);
    });
    els.pad.classList.toggle('notes-mode', notesMode);
    els.notes.setAttribute('aria-pressed', String(notesMode));
    els.notesLabel.textContent = notesMode ? 'Notes on' : 'Notes off';
    els.undo.disabled = !history.length || over;
    const canErase = !!selected && !given(sr, sc) && (grid[sr][sc] !== 0 || notes[sr][sc].length > 0);
    els.erase.disabled = over || !canErase;
    for (const b of [els.notes, els.check, els.hint]) b.disabled = over;

    if (!over && Sudoku.isSolved(grid)) finish();
  }

  // ---------- the end

  function shareText(secs, streak) {
    return `Sudoku #${Gamebox.dayNumber(game.key)} ${DIFF_LABEL[game.difficulty]} ⏱ ${Gamebox.formatTime(secs)}${streak ? ` 🔥${streak}` : ''}`;
  }

  function finish() {
    game.solved = true;
    timer.stop();
    const secs = Math.floor(timer.seconds());
    const daily = mode === 'daily';
    const res = Gamebox.record({
      mode: daily ? dailyName(game.difficulty) : modeId(n, game.difficulty),
      won: true,
      value: secs,
      daily: daily ? game.key : undefined,
      variant: daily ? game.difficulty : undefined,
      // A function, so the text carries the streak this very solve produced.
      text: daily ? (info) => shareText(secs, info.dailyStreak) : undefined,
      noBest: game.assisted,
    });
    selected = null;
    notesMode = false;
    render();
    renderHeader();
    save();
    if (daily) renderLevels(); else store.remove('practice');
    Gamebox.sound('win');
    showCard(secs, res.best, res.newBest, daily ? res.dailyStreak : 0, res.text);
  }

  /** The card for a daily solved earlier (after a reload or a switch). */
  function showSolved() {
    const day = Gamebox.dailyResult(Gamebox.loadStats(), game.key);
    const entry = day && day.variants && day.variants[game.difficulty];
    const secs = entry && entry.value != null ? entry.value : Math.floor(timer.seconds());
    const streak = Gamebox.currentDailyStreak(Gamebox.loadStats());
    showCard(secs, Gamebox.best(dailyName(game.difficulty)), false, streak,
      (entry && entry.text) || shareText(secs, streak), 0);
  }

  /** The next daily difficulty of today still to solve, after the current one. */
  function nextLevel() {
    const key = Gamebox.today();
    const i = LEVELS.indexOf(game.difficulty);
    for (let k = 1; k < LEVELS.length; k++) {
      const d = LEVELS[(i + k) % LEVELS.length];
      if (!dailySolved(d, key)) return d;
    }
    return null;
  }

  function showCard(secs, best, newBest, streak, share, delay = 400) {
    const daily = mode === 'daily';
    const lines = [`Time ${Gamebox.formatTime(secs)}`];
    if (game.assisted) lines.push('Solved with help, so no best time.');
    else if (best != null && !newBest && best < secs) lines.push(`Best ${Gamebox.formatTime(best)}`);
    if (daily && streak) lines.push(`Daily streak: ${streak} ${streak === 1 ? 'day' : 'days'}`);
    let primary;
    if (!daily) {
      primary = { label: 'New game', primary: true, onClick: () => newPractice() };
    } else {
      const next = game.key === Gamebox.today() ? nextLevel() : LEVELS.find((d) => !dailySolved(d));
      primary = next
        ? { label: `Play ${DIFF_LABEL[next]}`, primary: true, onClick: () => setLevel(next) }
        : { label: 'Play practice', primary: true, onClick: () => setMode('practice') };
      if (!next) setStatus('All three dailies solved. New ones arrive tomorrow.');
    }
    hideResult = Gamebox.showResult(els.result, {
      title: daily ? `${DIFF_LABEL[game.difficulty]} solved!` : 'Solved!',
      lines,
      newBest,
      share: daily ? share : undefined,
      delay,
      actions: [primary, { label: 'View board', onClick: () => hideResult() }],
    });
  }

  // ---------- input

  /**
   * A typed digit goes in at once. Held down like a long press on the pad, it
   * turns into a note instead: once the key repeats after LONG_PRESS_MS, the
   * placed number is taken back and noted.
   */
  let held = null;
  function typeDigit(v, repeat) {
    if (!repeat) {
      const before = history.length;
      enter(v);
      held = { v, at: performance.now(), placed: history.length > before, done: false };
      return;
    }
    if (!held || held.v !== v || held.done || notesMode || game.solved) return;
    if (performance.now() - held.at < LONG_PRESS_MS) return;
    held.done = true;
    if (held.placed) undo();
    noteByPress(v);
  }
  document.addEventListener('keyup', () => { held = null; });

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    const key = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && key === 'z') {
      e.preventDefault();
      undo();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[e.key]) {
      e.preventDefault();
      moveSelection(...arrows[e.key]);
    } else if (/^Digit[1-9]$/.test(e.code) && e.shiftKey && Number(e.code.slice(5)) <= n) {
      // Shift + digit: a note whatever the mode.
      if (!e.repeat) noteByPress(Number(e.code.slice(5)));
    } else if (/^[1-9]$/.test(e.key) && Number(e.key) <= n) {
      typeDigit(Number(e.key), e.repeat);
    } else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
      enter(0);
    } else if (key === 'n') {
      toggleNotesMode();
    } else if (key === 'u') {
      undo();
    } else if (key === 'h') {
      hint();
    } else if (e.key === 'Escape' && selected) {
      selected = null;
      render();
    }
  });

  els.newGame.addEventListener('click', requestNewGame);
  els.size.addEventListener('change', changeSettings);
  els.difficulty.addEventListener('change', changeSettings);
  els.notes.addEventListener('click', toggleNotesMode);
  els.erase.addEventListener('click', () => enter(0));
  els.check.addEventListener('click', check);
  els.hint.addEventListener('click', hint);
  els.undo.addEventListener('click', undo);
  els.tabs.forEach((t) => t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); }));
  els.levelTabs.forEach((t) => t.addEventListener('click', () => setLevel(t.dataset.level)));
  // No long-press menu or text selection on the number keys.
  els.pad.addEventListener('contextmenu', (e) => e.preventDefault());

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { save(); return; }
    if (mode !== 'daily' || !game) return;
    // Midnight rollover: a finished or untouched daily moves on to today's.
    if (game.key !== Gamebox.today() && !started()) loadDaily();
    else renderLevels();
  });
  window.addEventListener('pagehide', save);

  const settings = store.get('settings');
  if (settings) {
    els.size.value = String(settings.size);
    els.difficulty.value = settings.difficulty;
  }
  const urlLevel = Gamebox.param('level');
  const savedLevel = store.get('daily-level');
  level = LEVELS.includes(urlLevel) ? urlLevel : LEVELS.includes(savedLevel) ? savedLevel : 'medium';
  const urlMode = Gamebox.param('mode');
  setMode(urlMode === 'daily' || urlMode === 'practice' ? urlMode : LEVELS.includes(urlLevel) ? 'daily'
    : store.get('mode') === 'practice' ? 'practice' : 'daily');
})();
