/* Nonogram (picross) — rules, line solver, generator and browser UI.
 *
 * Cells are 1 (filled), 0 (empty) or -1 (unknown, only in the solver). The
 * player's board also uses 2 for a cell marked with a cross (known empty).
 * The rules live in `Nonogram` (pure functions, no DOM) so they can be tested
 * in Node.
 */
(function () {
  'use strict';

  const FILLED = 1;
  const EMPTY = 0;
  const UNKNOWN = -1;
  const CROSS = 2;

  const Nonogram = {
    FILLED,
    EMPTY,
    UNKNOWN,
    CROSS,

    /** A puzzle's rows ('.' empty, anything else filled) as a 0/1 grid. */
    parse(rows) {
      return rows.map((row) => Array.from(row, (ch) => (ch === '.' ? 0 : 1)));
    },

    /** Run lengths of filled cells in a line; [] for a line with none. */
    lineClue(line) {
      const out = [];
      let run = 0;
      for (const v of line) {
        if (v === FILLED) {
          run++;
        } else if (run) {
          out.push(run);
          run = 0;
        }
      }
      if (run) out.push(run);
      return out;
    },

    column(grid, c) {
      return grid.map((row) => row[c]);
    },

    /** { rows, cols }: the clue of every row and column of a solution grid. */
    clues(grid) {
      const w = grid[0].length;
      return {
        rows: grid.map((row) => Nonogram.lineClue(row)),
        cols: Array.from({ length: w }, (_, c) => Nonogram.lineClue(Nonogram.column(grid, c))),
      };
    },

    sameClue(a, b) {
      return a.length === b.length && a.every((v, i) => v === b[i]);
    },

    /**
     * Line logic for one line: given what is known (-1 unknown, 0 empty,
     * 1 filled), returns the line with every cell decided that is the same in
     * all placements of the clue that fit, or null if no placement fits.
     */
    solveLine(line, clue) {
      const n = line.length;
      const k = clue.length;
      // fits[j][i]: blocks j.. can be placed in cells i.. (i may be n).
      const fits = Array.from({ length: k + 1 }, () => Array(n + 2).fill(false));
      fits[k][n] = true;
      fits[k][n + 1] = true;
      for (let i = n - 1; i >= 0; i--) fits[k][i] = fits[k][i + 1] && line[i] !== FILLED;
      // Can a block of length len start at i (no empty cell inside, and not
      // directly followed by a filled cell)?
      const blockAt = (i, len) => {
        if (i + len > n) return false;
        for (let x = i; x < i + len; x++) if (line[x] === EMPTY) return false;
        return i + len === n || line[i + len] !== FILLED;
      };
      for (let j = k - 1; j >= 0; j--) {
        for (let i = n - 1; i >= 0; i--) {
          let ok = line[i] !== FILLED && fits[j][i + 1];
          if (!ok && blockAt(i, clue[j])) {
            const end = i + clue[j];
            ok = end === n ? j === k - 1 : fits[j + 1][end + 1];
          }
          fits[j][i] = ok;
        }
      }
      if (!fits[0][0]) return null;

      // Walk forward through the reachable states, recording what each cell
      // can be in some full placement.
      const canFill = Array(n).fill(false);
      const canEmpty = Array(n).fill(false);
      const seen = Array.from({ length: k + 1 }, () => Array(n + 2).fill(false));
      seen[0][0] = true;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j <= k; j++) {
          if (!seen[j][i]) continue;
          if (line[i] !== FILLED && fits[j][i + 1]) {
            canEmpty[i] = true;
            seen[j][i + 1] = true;
          }
          if (j < k && blockAt(i, clue[j])) {
            const end = i + clue[j];
            const ok = end === n ? j === k - 1 : fits[j + 1][end + 1];
            if (ok) {
              for (let x = i; x < end; x++) canFill[x] = true;
              if (end < n) canEmpty[end] = true;
              seen[j + 1][Math.min(end + 1, n)] = true;
            }
          }
        }
      }
      const out = line.slice();
      for (let i = 0; i < n; i++) {
        if (canFill[i] && !canEmpty[i]) out[i] = FILLED;
        else if (canEmpty[i] && !canFill[i]) out[i] = EMPTY;
        else if (!canFill[i] && !canEmpty[i]) return null;
      }
      return out;
    },

    /**
     * Solves by line logic only: rows and columns are re-solved until nothing
     * changes. Returns { grid, solved, contradiction }. When `solved` is true
     * the solution is unique, since every step only fixes what all solutions share.
     */
    solve(rowClues, colClues) {
      const h = rowClues.length;
      const w = colClues.length;
      const grid = Array.from({ length: h }, () => Array(w).fill(UNKNOWN));
      const rowDirty = Array(h).fill(true);
      const colDirty = Array(w).fill(true);
      let changed = true;
      while (changed) {
        changed = false;
        for (let r = 0; r < h; r++) {
          if (!rowDirty[r]) continue;
          rowDirty[r] = false;
          const next = Nonogram.solveLine(grid[r], rowClues[r]);
          if (!next) return { grid, solved: false, contradiction: true };
          for (let c = 0; c < w; c++) {
            if (next[c] !== grid[r][c]) {
              grid[r][c] = next[c];
              colDirty[c] = true;
              changed = true;
            }
          }
        }
        for (let c = 0; c < w; c++) {
          if (!colDirty[c]) continue;
          colDirty[c] = false;
          const next = Nonogram.solveLine(Nonogram.column(grid, c), colClues[c]);
          if (!next) return { grid, solved: false, contradiction: true };
          for (let r = 0; r < h; r++) {
            if (next[r] !== grid[r][c]) {
              grid[r][c] = next[r];
              rowDirty[r] = true;
              changed = true;
            }
          }
        }
      }
      const solved = grid.every((row) => row.every((v) => v !== UNKNOWN));
      return { grid, solved, contradiction: false };
    },

    /** True when the solution grid can be found by line logic alone (so it is unique). */
    isLineSolvable(solution) {
      const { rows, cols } = Nonogram.clues(solution);
      const res = Nonogram.solve(rows, cols);
      return res.solved && res.grid.every((row, r) => row.every((v, c) => v === solution[r][c]));
    },

    /** A random n x n grid with about `density` filled cells. */
    randomGrid(n, density = 0.55, rng = Math.random) {
      return Array.from({ length: n }, () => Array.from({ length: n }, () => (rng() < density ? 1 : 0)));
    },

    /** A random grid that line logic solves uniquely. Tries up to `tries` grids. */
    randomPuzzle(n, rng = Math.random, density = 0.55, tries = 500) {
      for (let t = 0; t < tries; t++) {
        const grid = Nonogram.randomGrid(n, density, rng);
        if (Nonogram.isLineSolvable(grid)) return grid;
      }
      return null;
    },

    /** True when the filled cells of `board` match every row and column clue. */
    isSolved(board, rowClues, colClues) {
      const filled = board.map((row) => row.map((v) => (v === FILLED ? 1 : 0)));
      const got = Nonogram.clues(filled);
      return got.rows.every((cl, r) => Nonogram.sameClue(cl, rowClues[r])) &&
        got.cols.every((cl, c) => Nonogram.sameClue(cl, colClues[c]));
    },

    /**
     * Which numbers of a clue are clearly done on a player's line (1 filled,
     * 2 cross, anything else blank). A whole line that matches its clue is
     * done; otherwise blocks are matched from each end while the cells before
     * them are filled or crossed and each block is closed by a cross or the edge.
     */
    clueDone(line, clue) {
      const done = clue.map(() => false);
      const filled = line.map((v) => (v === FILLED ? 1 : 0));
      if (Nonogram.sameClue(Nonogram.lineClue(filled), clue)) return clue.map(() => true);
      const scan = (cells, order) => {
        let b = 0;
        let i = 0;
        const n = cells.length;
        while (b < order.length) {
          while (i < n && cells[i] === CROSS) i++;
          if (i >= n || cells[i] !== FILLED) return;
          let run = 0;
          while (i < n && cells[i] === FILLED) { run++; i++; }
          if (i < n && cells[i] !== CROSS) return; // the block could still grow
          if (run !== clue[order[b]]) return;
          done[order[b]] = true;
          b++;
        }
      };
      const idx = clue.map((_, i) => i);
      scan(line, idx);
      scan(line.slice().reverse(), idx.slice().reverse());
      return done;
    },

    /** Cells from (r0, c0) to (r1, c1) along the drag's locked axis ('row' or 'col'). */
    dragLine(r0, c0, r1, c1, axis) {
      const out = [];
      if (axis === 'row') {
        const step = c1 >= c0 ? 1 : -1;
        for (let c = c0; c !== c1 + step; c += step) out.push([r0, c]);
      } else {
        const step = r1 >= r0 ? 1 : -1;
        for (let r = r0; r !== r1 + step; r += step) out.push([r, c0]);
      }
      return out;
    },

    /** Cells [r, c] the player got wrong: filled where the picture is empty, or crossed where it is filled. */
    mistakes(board, solution) {
      const out = [];
      board.forEach((row, r) => row.forEach((v, c) => {
        if ((v === FILLED && !solution[r][c]) || (v === CROSS && solution[r][c])) out.push([r, c]);
      }));
      return out;
    },

    /**
     * The next cell to fill or cross, and why. A wrong cell comes first;
     * otherwise a cell that line logic on one row or column decides from what
     * is on the board now; failing that, a filled cell of the picture.
     * Returns { r, c, v: FILLED|CROSS, kind: 'wrong'|'line'|'reveal', line, index } or null.
     */
    hint(board, solution) {
      const wrong = Nonogram.mistakes(board, solution);
      if (wrong.length) {
        const [r, c] = wrong[0];
        return { r, c, v: solution[r][c] ? FILLED : CROSS, kind: 'wrong' };
      }
      const h = board.length;
      const w = board[0].length;
      const { rows, cols } = Nonogram.clues(solution);
      const known = (v) => (v === FILLED ? FILLED : v === CROSS ? EMPTY : UNKNOWN);
      const fromLine = (line, clue) => {
        const next = Nonogram.solveLine(line, clue);
        if (!next) return -1;
        // Prefer a filled cell: it shows more of the picture than a cross.
        let empty = -1;
        for (let i = 0; i < line.length; i++) {
          if (line[i] !== UNKNOWN || next[i] === UNKNOWN) continue;
          if (next[i] === FILLED) return i;
          if (empty < 0) empty = i;
        }
        return empty;
      };
      for (let r = 0; r < h; r++) {
        const c = fromLine(board[r].map(known), rows[r]);
        if (c >= 0) return { r, c, v: solution[r][c] ? FILLED : CROSS, kind: 'line', line: 'row', index: r };
      }
      for (let c = 0; c < w; c++) {
        const r = fromLine(Nonogram.column(board, c).map(known), cols[c]);
        if (r >= 0) return { r, c, v: solution[r][c] ? FILLED : CROSS, kind: 'line', line: 'column', index: c };
      }
      for (let r = 0; r < h; r++) {
        for (let c = 0; c < w; c++) {
          if (solution[r][c] && board[r][c] !== FILLED) return { r, c, v: FILLED, kind: 'reveal' };
        }
      }
      return null;
    },

    /** The daily picture: a random 10×10 grid that line logic solves, from `rng`. */
    daily(rng) {
      return Nonogram.randomPuzzle(10, rng, 0.55, 2000);
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Nonogram;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const PUZZLES = window.NONOGRAM_PUZZLES || [];
  const SIZES = [5, 10, 15];
  const MAX_CELL = { 5: 52, 10: 36, 15: 28 };
  const HISTORY_KEEP = 200; // undo steps kept in saved boards

  const store = Gamebox.init({
    id: 'nonogram',
    title: 'Nonogram',
    metric: { label: 'Best time', better: 'low', format: Gamebox.formatTime },
    modes: (id) => (id === 'daily' ? 'Daily' : `${id}×${id}`),
    daily: true,
  });

  const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const bySize = (size) => PUZZLES.filter((p) => p.rows.length === size);
  const idOf = (p) => `${p.rows.length}-${slug(p.name)}`;

  // Old progress (times in ms) moves into the store (times in s). The best of
  // each size also becomes that size's best in the stats.
  store.migrate('nonogram-progress', 'progress', (raw) => {
    const old = JSON.parse(raw) || {};
    const secs = (ms) => Math.floor((ms || 0) / 1000);
    const best = {};
    for (const [id, ms] of Object.entries(old.best || {})) if (!id.startsWith('random')) best[id] = secs(ms);
    const boards = {};
    for (const [id, b] of Object.entries(old.boards || {})) boards[id] = { cells: b.cells, elapsed: secs(b.elapsed) };
    const stats = store.get('stats', null) || Gamebox.emptyStats();
    for (const [id, s] of Object.entries(best)) {
      const size = id.split('-')[0];
      const m = Object.assign({ played: 0, won: 0, streak: 0, maxStreak: 0, best: null, total: 0, last: null }, stats.modes[size]);
      if (m.best == null || s < m.best) m.best = s;
      stats.modes[size] = m;
    }
    if (Object.keys(best).length) store.set('stats', stats);
    return { solved: old.solved || {}, best, boards, last: old.last || null };
  });

  // { solved: {id: true}, best: {id: secs}, boards: {id: saved}, random: saved, last: {size, puzzle} }
  const progress = Object.assign({ solved: {}, best: {}, boards: {}, random: null, last: null }, store.get('progress', {}));
  const saveProgress = () => store.set('progress', progress);

  const els = {
    board: document.getElementById('board'),
    wrap: document.getElementById('board-wrap'),
    result: document.getElementById('result'),
    size: document.getElementById('size'),
    sizeLabel: document.getElementById('size-label'),
    puzzle: document.getElementById('puzzle'),
    puzzleLabel: document.getElementById('puzzle-label'),
    solvedCount: document.getElementById('solved-count'),
    gallery: document.getElementById('gallery'),
    tabs: [...document.querySelectorAll('.tab[data-mode]')],
    name: document.getElementById('name'),
    time: document.getElementById('time'),
    best: document.getElementById('best'),
    bestStat: document.getElementById('best-stat'),
    undo: document.getElementById('undo'),
    mark: document.getElementById('mark'),
    restart: document.getElementById('restart'),
    check: document.getElementById('check'),
    hint: document.getElementById('hint'),
    status: document.getElementById('status'),
  };

  // ---- game state

  let mode = 'daily';   // 'daily' or 'practice'
  let n = 10;
  let puzzle = null;    // { id, name, rows, palette, random, daily, key, index }
  let solution = null;  // 0/1 grid
  let rowClues = null;
  let colClues = null;
  let board = null;     // player's grid: 0 blank, 1 filled, 2 cross
  let history = [];     // earlier boards, for undo
  let markMode = false;
  let solved = false;
  let assisted = false; // a hint or check was used: no best time
  let wrong = new Set(); // cells marked by Check, until the next change
  let lastCell = null;  // [r, c] of the last change, where the reveal ripple starts
  let cursor = null;    // keyboard cursor [r, c], or null when not used
  let hover = null;     // [r, c] under the pointer
  let hideResult = () => {};

  let cellEls = null;
  let rowClueEls = null;
  let colClueEls = null;
  let gridEl = null;

  const timer = Gamebox.timer((s) => { els.time.textContent = Gamebox.formatTime(s); });
  const cloneBoard = (b) => b.map((row) => row.slice());
  const encode = (b) => b.map((row) => row.join('')).join('');
  const decode = (s, size = n) => Array.from({ length: size }, (_, r) => Array.from(s.slice(r * size, r * size + size), Number));
  const setStatus = (text) => { els.status.textContent = text; };
  const started = () => !solved && (history.length > 0 || board.some((row) => row.some((v) => v !== 0)));
  const toRows = (grid) => grid.map((row) => row.map((v) => (v ? '#' : '.')).join(''));

  /** Colour of a filled cell of picture p in the reveal. */
  function colourOf(p, r, c) {
    const size = p.rows.length;
    if (p.random) return `hsl(${Math.round(((r + c) / (2 * size - 2)) * 280 + 190) % 360} 62% 55%)`;
    const ch = p.rows[r][c];
    return (p.palette && p.palette[ch]) || 'var(--text-strong)';
  }

  // ---- picker

  function fillPuzzleSelect(selected) {
    els.puzzle.innerHTML = '';
    const list = bySize(n);
    list.forEach((p, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = progress.solved[idOf(p)] ? `✓ ${p.name}` : `Puzzle ${i + 1}`;
      els.puzzle.appendChild(o);
    });
    const o = document.createElement('option');
    o.value = 'random';
    o.textContent = 'Random';
    els.puzzle.appendChild(o);
    els.puzzle.value = selected;
    const done = list.filter((p) => progress.solved[idOf(p)]).length;
    els.solvedCount.textContent = `${done}/${list.length} solved`;
  }

  // ---- saving

  function snapshot() {
    return {
      cells: encode(board),
      elapsed: timer.seconds(),
      history: history.slice(-HISTORY_KEEP).map(encode),
      assisted,
    };
  }

  function saveBoard() {
    if (!puzzle) return;
    if (puzzle.daily) {
      store.set('daily', { key: puzzle.key, ...snapshot(), solved });
      return;
    }
    if (solved) return;
    if (puzzle.random) progress.random = { n, rows: puzzle.rows, ...snapshot() };
    else if (started()) progress.boards[puzzle.id] = snapshot();
    saveProgress();
  }

  // ---- building the board

  function buildBoard() {
    els.board.innerHTML = '';
    els.board.style.setProperty('--n', n);
    els.board.classList.remove('reveal');

    const corner = document.createElement('div');
    corner.className = 'corner';

    const clueEl = (clue, cls, wrapEl) => {
      const el = document.createElement('div');
      el.className = `clue ${cls}`;
      for (const v of clue.length ? clue : [0]) {
        const s = document.createElement('span');
        s.textContent = v;
        el.appendChild(s);
      }
      wrapEl.appendChild(el);
      return el;
    };
    const colWrap = document.createElement('div');
    colWrap.className = 'col-clues';
    colClueEls = colClues.map((clue) => clueEl(clue, 'col', colWrap));
    const rowWrap = document.createElement('div');
    rowWrap.className = 'row-clues';
    rowClueEls = rowClues.map((clue) => clueEl(clue, 'row', rowWrap));

    gridEl = document.createElement('div');
    gridEl.className = 'grid';
    gridEl.tabIndex = 0;
    gridEl.setAttribute('role', 'grid');
    gridEl.setAttribute('aria-label', `${n} by ${n} picture grid`);
    cellEls = [];
    for (let r = 0; r < n; r++) {
      cellEls.push([]);
      for (let c = 0; c < n; c++) {
        const el = document.createElement('div');
        el.className = 'cell';
        if (c % 5 === 4 && c < n - 1) el.classList.add('thick-right');
        if (r % 5 === 4 && r < n - 1) el.classList.add('thick-bottom');
        gridEl.appendChild(el);
        cellEls[r].push(el);
      }
    }

    els.board.append(corner, colWrap, rowWrap, gridEl);
    attachPointer();
    layout();
  }

  /** Sizes the cells so clues plus grid fit the available width. */
  function layout() {
    if (!gridEl) return;
    const avail = els.wrap.clientWidth;
    const maxRowNums = Math.max(...rowClues.map((cl) => Math.max(cl.length, 1)));
    // First guess with the clue font at its smallest, then measure the real clue width.
    let cell = Math.min(MAX_CELL[n], Math.floor((avail - 4 - maxRowNums * 14) / n));
    for (let pass = 0; pass < 2; pass++) {
      const font = Math.max(10, Math.min(16, Math.round(cell * 0.5)));
      els.board.style.setProperty('--cell', `${cell}px`);
      els.board.style.setProperty('--clue-font', `${font}px`);
      const clueW = els.board.querySelector('.row-clues').offsetWidth;
      cell = Math.max(12, Math.min(MAX_CELL[n], Math.floor((avail - clueW - 6) / n)));
    }
    els.board.style.setProperty('--cell', `${cell}px`);
  }

  // ---- rendering

  function render() {
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const el = cellEls[r][c];
        const v = board[r][c];
        el.classList.toggle('filled', v === FILLED);
        el.classList.toggle('cross', v === CROSS);
        el.classList.toggle('wrong', wrong.has(r * n + c));
        el.classList.toggle('hl', !!hover && (hover[0] === r || hover[1] === c));
        el.classList.toggle('cursor', !!cursor && cursor[0] === r && cursor[1] === c);
      }
    }
    rowClues.forEach((clue, r) => renderClue(rowClueEls[r], board[r], clue, !!hover && hover[0] === r));
    colClues.forEach((clue, c) => renderClue(colClueEls[c], Nonogram.column(board, c), clue, !!hover && hover[1] === c));
    els.undo.disabled = !history.length || solved;
    els.restart.disabled = solved;
    els.mark.disabled = solved;
    els.check.disabled = solved;
    els.hint.disabled = solved;
    els.mark.setAttribute('aria-pressed', String(markMode && !solved));
  }

  function renderClue(el, line, clue, hl) {
    const done = clue.length ? Nonogram.clueDone(line, clue) : [!line.includes(FILLED)];
    const spans = el.children;
    for (let i = 0; i < spans.length; i++) spans[i].classList.toggle('done', done[i]);
    el.classList.toggle('done', done.every(Boolean));
    el.classList.toggle('hl', hl);
  }

  function renderHeader() {
    if (puzzle.daily) els.name.textContent = `Daily #${Gamebox.dayNumber(puzzle.key)}`;
    else if (puzzle.random) els.name.textContent = `Random ${n}×${n}`;
    else els.name.textContent = solved || progress.solved[puzzle.id] ? puzzle.name : `Puzzle ${puzzle.index + 1}`;
    // Random practice pictures have no best: each one is different.
    const best = puzzle.daily ? Gamebox.best('daily') : puzzle.random ? null : progress.best[puzzle.id];
    els.bestStat.hidden = best == null;
    els.best.textContent = best == null ? '' : Gamebox.formatTime(best);
  }

  // ---- changing the board

  /** Cells along `cells` that are in the start cell's state get `target`. */
  function paint(base, cells, from, target) {
    const next = cloneBoard(base);
    for (const [r, c] of cells) if (next[r][c] === from) next[r][c] = target;
    return next;
  }

  function commit(next, before) {
    if (encode(next) === encode(before)) {
      board = before;
      render();
      return false;
    }
    history.push(before);
    board = next;
    wrong = new Set();
    if (!timer.running) timer.start();
    render();
    checkWin();
    saveBoard();
    return true;
  }

  function undo() {
    if (!history.length || solved) return;
    board = history.pop();
    Gamebox.sound('tap');
    wrong = new Set();
    render();
    saveBoard();
  }

  function restart() {
    if (solved || !board.some((row) => row.some((v) => v !== 0))) return;
    const before = board;
    commit(board.map((row) => row.map(() => 0)), before);
  }

  function toggleMark() {
    if (solved) return;
    markMode = !markMode;
    render();
  }

  function hint() {
    if (solved) return;
    const h = Nonogram.hint(board, solution);
    if (!h) return;
    assisted = true;
    const what = h.v === FILLED ? 'filled' : 'empty';
    const why = {
      wrong: `this cell was wrong; it is ${what}.`,
      line: `the clue of ${h.line} ${h.index + 1} only works if this cell is ${what}.`,
      reveal: `no single line decides a cell, so one was revealed.`,
    }[h.kind];
    lastCell = [h.r, h.c];
    cursor = [h.r, h.c];
    const before = board;
    commit(paint(before, [[h.r, h.c]], before[h.r][h.c], h.v), before);
    if (solved) return;
    Gamebox.sound('tap');
    setStatus(`Hint: ${why}`);
  }

  function check() {
    if (solved) return;
    const bad = Nonogram.mistakes(board, solution);
    assisted = true;
    wrong = new Set(bad.map(([r, c]) => r * n + c));
    render();
    saveBoard();
    if (bad.length) Gamebox.sound('error');
    setStatus(bad.length ? `${bad.length} ${bad.length === 1 ? 'cell is' : 'cells are'} wrong.` : 'No mistakes so far.');
  }

  /** The state a tap on a cell turns it into, for fill or cross. */
  function targetFor(v, cross) {
    if (cross) return v === CROSS ? 0 : CROSS;
    return v === FILLED ? 0 : FILLED;
  }

  // ---- pointer input: tap, right-click, drag along a row or column

  let drag = null; // { id, r0, c0, from, target, axis, before }

  function cellAt(e, clamp) {
    const rect = gridEl.getBoundingClientRect();
    const size = rect.width / n;
    let c = Math.floor((e.clientX - rect.left) / size);
    let r = Math.floor((e.clientY - rect.top) / size);
    if (clamp) {
      r = Math.max(0, Math.min(n - 1, r));
      c = Math.max(0, Math.min(n - 1, c));
    } else if (r < 0 || c < 0 || r >= n || c >= n) {
      return null;
    }
    return [r, c];
  }

  function setHover(cell) {
    const same = hover && cell && hover[0] === cell[0] && hover[1] === cell[1];
    if (same || (!hover && !cell)) return;
    hover = cell;
    render();
  }

  function attachPointer() {
    gridEl.addEventListener('contextmenu', (e) => e.preventDefault());

    gridEl.addEventListener('pointerdown', (e) => {
      if (solved || drag) return;
      if (e.button !== 0 && e.button !== 2) return;
      const cell = cellAt(e, false);
      if (!cell) return;
      e.preventDefault();
      gridEl.focus({ preventScroll: true });
      try {
        gridEl.setPointerCapture(e.pointerId);
      } catch {
        // Not an active pointer (e.g. a synthetic event): dragging still works over the grid.
      }
      const [r, c] = cell;
      const cross = e.button === 2 || markMode;
      const from = board[r][c];
      drag = { id: e.pointerId, r0: r, c0: c, from, target: targetFor(from, cross), axis: null, before: board };
      cursor = null;
      lastCell = cell;
      hover = cell;
      board = paint(drag.before, [cell], from, drag.target);
      render();
    });

    gridEl.addEventListener('pointermove', (e) => {
      if (!drag) {
        if (e.pointerType === 'mouse') setHover(cellAt(e, false));
        return;
      }
      if (e.pointerId !== drag.id) return;
      const [r, c] = cellAt(e, true);
      const dr = r - drag.r0;
      const dc = c - drag.c0;
      if (!drag.axis) {
        if (!dr && !dc) return;
        drag.axis = Math.abs(dc) >= Math.abs(dr) ? 'row' : 'col';
      }
      const end = drag.axis === 'row' ? [drag.r0, c] : [r, drag.c0];
      const cells = Nonogram.dragLine(drag.r0, drag.c0, end[0], end[1], drag.axis);
      lastCell = end;
      hover = end;
      board = paint(drag.before, cells, drag.from, drag.target);
      render();
    });

    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { before, target } = drag;
      drag = null;
      if (e.pointerType !== 'mouse') hover = null;
      if (commit(board, before) && !solved && target === FILLED) Gamebox.sound('tap');
    };
    gridEl.addEventListener('pointerup', endDrag);
    gridEl.addEventListener('pointercancel', endDrag);
    gridEl.addEventListener('pointerleave', (e) => {
      if (!drag && e.pointerType === 'mouse') setHover(null);
    });
  }

  // ---- keyboard

  function keyAct(cross) {
    if (solved) return;
    if (!cursor) cursor = [0, 0];
    const [r, c] = cursor;
    lastCell = cursor;
    const before = board;
    const target = targetFor(before[r][c], cross || markMode);
    if (commit(paint(before, [cursor], before[r][c], target), before) && !solved && target === FILLED) Gamebox.sound('tap');
  }

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key.toLowerCase();
    const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[e.key] && document.activeElement === gridEl) {
      e.preventDefault();
      const [dr, dc] = arrows[e.key];
      cursor = cursor
        ? [Math.min(n - 1, Math.max(0, cursor[0] + dr)), Math.min(n - 1, Math.max(0, cursor[1] + dc))]
        : [0, 0];
      hover = cursor;
      render();
    } else if ((e.key === ' ' || e.key === 'Enter') && document.activeElement === gridEl) {
      e.preventDefault();
      keyAct(false);
    } else if (key === 'x') {
      if (document.activeElement === gridEl && cursor) keyAct(true);
      else toggleMark();
    } else if (key === 'm') {
      toggleMark();
    } else if (key === 'u') {
      undo();
    } else if (key === 'h') {
      hint();
    } else if (e.key === 'Escape' && cursor) {
      cursor = null;
      render();
    }
  });

  // ---- winning

  function shareText(secs, streak) {
    return `Nonogram #${Gamebox.dayNumber(puzzle.key)} 🖼 ${Gamebox.formatTime(secs)}${streak ? ` 🔥${streak}` : ''}`;
  }

  function checkWin() {
    if (solved || !Nonogram.isSolved(board, rowClues, colClues)) return;
    solved = true;
    timer.stop();
    const secs = Math.floor(timer.seconds());
    let res;
    let best = null;
    let newBest = false;
    if (puzzle.daily) {
      // The streak after this solve: yesterday's streak plus today.
      const streak = Gamebox.currentDailyStreak(Gamebox.loadStats()) + 1;
      res = Gamebox.record({ mode: 'daily', won: true, value: secs, daily: puzzle.key, text: shareText(secs, streak), noBest: assisted });
      ({ best, newBest } = res);
    } else if (puzzle.random) {
      Gamebox.record({ mode: String(n), won: true, value: secs, noBest: true });
      progress.random = null;
    } else {
      Gamebox.record({ mode: String(n), won: true, value: secs, noBest: assisted });
      // Built-in pictures keep their own best, separate from the size's best.
      const old = progress.best[puzzle.id];
      if (!assisted && (old == null || secs < old)) {
        progress.best[puzzle.id] = secs;
        newBest = old != null;
      }
      best = progress.best[puzzle.id] ?? null;
      progress.solved[puzzle.id] = true;
      delete progress.boards[puzzle.id];
      fillPuzzleSelect(els.puzzle.value);
    }
    saveProgress();
    saveBoard();
    hover = null;
    cursor = null;
    render();
    renderHeader();
    Gamebox.sound('win');
    reveal(() => showCard(secs, best, newBest, puzzle.daily ? res.dailyStreak : 0));
  }

  /** Crosses fade out and the filled cells ripple into the picture's colours. */
  function reveal(done) {
    const [r0, c0] = lastCell || [(n - 1) / 2, (n - 1) / 2];
    let maxDist = 1;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) maxDist = Math.max(maxDist, Math.hypot(r - r0, c - c0));
    const step = Math.min(60, 700 / maxDist);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const el = cellEls[r][c];
        el.style.setProperty('--pic', solution[r][c] ? colourOf(puzzle, r, c) : 'transparent');
        el.style.setProperty('--delay', Gamebox.reducedMotion ? '0ms' : `${Math.round(Math.hypot(r - r0, c - c0) * step)}ms`);
      }
    }
    els.board.classList.add('reveal');
    const current = puzzle;
    setTimeout(() => { if (puzzle === current && solved) done(); }, Gamebox.reducedMotion ? 300 : Math.round(maxDist * step) + 1300);
  }

  /** A small picture of p (its solution) on a canvas. */
  function thumbnail(p, px = 84) {
    const size = p.rows.length;
    const scale = Math.max(2, Math.floor(px / size));
    const cv = document.createElement('canvas');
    cv.className = 'thumb';
    cv.width = cv.height = size * scale;
    const ctx = cv.getContext('2d');
    const ink = getComputedStyle(document.documentElement).getPropertyValue('--text-strong').trim();
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (p.rows[r][c] === '.') continue;
        const col = colourOf(p, r, c);
        ctx.fillStyle = col.startsWith('var(') ? ink : col;
        ctx.fillRect(c * scale, r * scale, scale, scale);
      }
    }
    return cv;
  }

  function showCard(secs, best, newBest, streak) {
    const lines = [];
    if (!puzzle.random) lines.push(puzzle.name);
    lines.push(`Time ${Gamebox.formatTime(secs)}`);
    if (assisted) lines.push('Solved with help, so no best time.');
    else if (best != null && !newBest && best < secs) lines.push(`Best ${Gamebox.formatTime(best)}`);
    if (puzzle.daily && streak) lines.push(`Daily streak: ${streak} ${streak === 1 ? 'day' : 'days'}`);
    const content = document.createElement('div');
    content.appendChild(thumbnail(puzzle));
    hideResult = Gamebox.showResult(els.result, {
      title: 'Solved!',
      lines,
      newBest,
      content,
      share: puzzle.daily ? shareText(secs, streak) : undefined,
      actions: [
        puzzle.daily
          ? { label: 'Play practice', primary: true, onClick: () => setMode('practice') }
          : { label: 'Next puzzle', primary: true, onClick: nextPuzzle },
        { label: 'View picture', onClick: () => hideResult() },
      ],
    });
    setStatus(puzzle.daily ? 'A new daily picture arrives tomorrow. Practice is unlimited.' : '');
  }

  // ---- choosing puzzles

  /** Show puzzle p with a saved board (or a blank one). */
  function open(p, saved) {
    puzzle = p;
    n = p.rows.length;
    solution = Nonogram.parse(p.rows);
    ({ rows: rowClues, cols: colClues } = Nonogram.clues(solution));
    const ok = saved && saved.cells && saved.cells.length === n * n;
    board = ok ? decode(saved.cells) : solution.map((row) => row.map(() => 0));
    history = ok && saved.history ? saved.history.filter((s) => s.length === n * n).map((s) => decode(s)) : [];
    assisted = !!(ok && saved.assisted);
    solved = false;
    wrong = new Set();
    lastCell = null;
    cursor = null;
    hover = null;
    markMode = false;
    hideResult();
    setStatus('');
    timer.reset(ok ? saved.elapsed || 0 : 0);
    buildBoard();
    render();
    renderHeader();
  }

  function load(size, choice, forceNew = false) {
    n = size;
    els.size.value = String(n);
    if (choice === 'random') {
      const saved = progress.random;
      if (!forceNew && saved && saved.n === size && saved.rows) {
        open({ id: `random-${n}`, rows: saved.rows, random: true }, saved);
      } else {
        const rows = toRows(Nonogram.randomPuzzle(n));
        progress.random = null;
        open({ id: `random-${n}`, rows, random: true }, null);
      }
    } else {
      const list = bySize(n);
      const i = Math.max(0, Math.min(list.length - 1, Number(choice) || 0));
      choice = String(i);
      const p = { ...list[i], id: idOf(list[i]), random: false, index: i };
      open(p, progress.boards[p.id] || null);
    }
    fillPuzzleSelect(choice);
    progress.last = { size: n, puzzle: choice };
    saveProgress();
  }

  /** Leaving a started random picture loses it (built-in boards are kept). */
  async function confirmLeave() {
    if (!puzzle || !puzzle.random || puzzle.daily || !started()) return true;
    return Gamebox.confirm({ title: 'Start a new game?', message: 'Your current picture will be lost.', ok: 'New game' });
  }

  async function choose(size, choice) {
    if (!(await confirmLeave())) {
      els.size.value = String(n);
      els.puzzle.value = puzzle.random ? 'random' : String(puzzle.index);
      return;
    }
    saveBoard();
    load(size, choice, true);
  }

  function nextPuzzle() {
    if (puzzle.random) {
      load(n, 'random', true);
      return;
    }
    const i = puzzle.index;
    if (i + 1 < bySize(n).length) load(n, String(i + 1));
    else load(SIZES[(SIZES.indexOf(n) + 1) % SIZES.length], '0');
  }

  function loadDaily() {
    const key = Gamebox.today();
    const rows = toRows(Nonogram.daily(Gamebox.rng(Gamebox.dailySeed('nonogram', key))));
    const saved = store.get('daily');
    const mine = saved && saved.key === key ? saved : null;
    open({ id: 'daily', rows, random: true, daily: true, key }, mine);
    if (mine && mine.solved) {
      // Solved earlier today: show the picture and the card again.
      solved = true;
      render();
      els.board.classList.add('reveal');
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          cellEls[r][c].style.setProperty('--pic', solution[r][c] ? colourOf(puzzle, r, c) : 'transparent');
          cellEls[r][c].style.setProperty('--delay', '0ms');
        }
      }
      const today = Gamebox.dailyToday();
      const secs = today && today.value != null ? today.value : Math.floor(timer.seconds());
      showCard(secs, Gamebox.best('daily'), false, Gamebox.currentDailyStreak(Gamebox.loadStats()));
    } else {
      setStatus(mine && mine.history && mine.history.length
        ? 'Welcome back. Your daily picture is as you left it.'
        : 'Today’s picture is the same for everyone. Good luck!');
      if (!mine) saveBoard();
    }
  }

  function loadPractice() {
    const last = progress.last;
    if (last && SIZES.includes(last.size)) load(last.size, last.puzzle === 'random' ? 'random' : last.puzzle);
    else load(5, '0');
  }

  function setMode(m) {
    if (puzzle && mode !== m) saveBoard();
    mode = m;
    store.set('mode', m);
    els.tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.mode === m)));
    els.sizeLabel.hidden = m === 'daily';
    els.puzzleLabel.hidden = m === 'daily';
    if (m === 'daily') loadDaily(); else loadPractice();
  }

  // ---- gallery of solved pictures

  function showGallery() {
    const body = document.createElement('div');
    body.className = 'gallery';
    let close = () => {};
    for (const size of SIZES) {
      const list = bySize(size);
      const h = document.createElement('h3');
      h.textContent = `${size}×${size} · ${list.filter((p) => progress.solved[idOf(p)]).length}/${list.length}`;
      const grid = document.createElement('div');
      grid.className = 'gallery-grid';
      list.forEach((p, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'gallery-item';
        const done = progress.solved[idOf(p)];
        if (done) b.appendChild(thumbnail({ ...p, random: false }, 56));
        else b.textContent = '?';
        b.title = done ? p.name : `Puzzle ${i + 1}`;
        b.setAttribute('aria-label', done ? `${p.name} (${size}×${size})` : `Puzzle ${i + 1} (${size}×${size}), not solved yet`);
        b.addEventListener('click', async () => {
          close();
          if (!(await confirmLeave())) return;
          saveBoard();
          if (mode !== 'practice') {
            mode = 'practice';
            store.set('mode', mode);
            els.tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.mode === mode)));
            els.sizeLabel.hidden = false;
            els.puzzleLabel.hidden = false;
          }
          load(size, String(i));
        });
        grid.appendChild(b);
      });
      body.append(h, grid);
    }
    close = Gamebox.modal('Gallery', body, [{ label: 'Close', primary: true }]);
  }

  els.size.addEventListener('change', () => {
    const size = Number(els.size.value);
    // Open the first unsolved puzzle of the new size.
    const list = bySize(size);
    const i = list.findIndex((p) => !progress.solved[idOf(p)]);
    choose(size, String(i < 0 ? 0 : i));
  });
  els.puzzle.addEventListener('change', () => choose(n, els.puzzle.value));
  els.undo.addEventListener('click', undo);
  els.mark.addEventListener('click', toggleMark);
  els.restart.addEventListener('click', restart);
  els.check.addEventListener('click', check);
  els.hint.addEventListener('click', hint);
  els.gallery.addEventListener('click', showGallery);
  els.tabs.forEach((t) => t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); }));
  window.addEventListener('resize', layout);
  window.addEventListener('pagehide', saveBoard);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { saveBoard(); return; }
    // Midnight rollover: a finished or untouched daily moves on to today's.
    if (mode === 'daily' && puzzle && puzzle.daily && puzzle.key !== Gamebox.today() && !started()) loadDaily();
  });

  // ?mode=daily opens the daily; ?size=10&puzzle=3 (1-based, or "random") a practice
  // picture; otherwise the last used mode.
  const qMode = Gamebox.param('mode');
  const qSize = Number(Gamebox.param('size'));
  const qPuzzle = Gamebox.param('puzzle');
  if (qMode !== 'daily' && SIZES.includes(qSize)) {
    progress.last = { size: qSize, puzzle: qPuzzle === 'random' ? 'random' : String(Math.max(0, (Number(qPuzzle) || 1) - 1)) };
    setMode('practice');
  } else {
    setMode(qMode === 'daily' || qMode === 'practice' ? qMode : store.get('mode') === 'practice' ? 'practice' : 'daily');
  }
})();
