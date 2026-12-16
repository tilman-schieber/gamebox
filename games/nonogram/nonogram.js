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

    /** Milliseconds as m:ss. */
    formatTime(ms) {
      const s = Math.floor(ms / 1000);
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Nonogram;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const PUZZLES = window.NONOGRAM_PUZZLES || [];
  const SIZES = [5, 10, 15];
  const STORE_KEY = 'nonogram-progress';
  const MAX_CELL = { 5: 52, 10: 36, 15: 28 };

  const els = {
    board: document.getElementById('board'),
    size: document.getElementById('size'),
    puzzle: document.getElementById('puzzle'),
    timer: document.getElementById('timer'),
    best: document.getElementById('best'),
    undo: document.getElementById('undo'),
    mark: document.getElementById('mark'),
    restart: document.getElementById('restart'),
    status: document.getElementById('status'),
  };

  const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const bySize = (n) => PUZZLES.filter((p) => p.rows.length === n);

  // ---- saved progress: { solved: {id: true}, best: {id: ms}, boards: {id: {cells, elapsed}}, last }

  function loadStore() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY)) || {};
      return { solved: s.solved || {}, best: s.best || {}, boards: s.boards || {}, last: s.last || null };
    } catch {
      return { solved: {}, best: {}, boards: {}, last: null };
    }
  }

  function saveStore() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch {
      // Storage unavailable (e.g. private mode): progress just isn't kept.
    }
  }

  let store = loadStore();

  // ---- game state

  let n = 10;
  let puzzle = null;    // { id, name, rows, palette, random }
  let solution = null;  // 0/1 grid
  let rowClues = null;
  let colClues = null;
  let board = null;     // player's grid: 0 blank, 1 filled, 2 cross
  let history = [];     // earlier boards, for undo
  let markMode = false;
  let solved = false;
  let startTime = 0;    // Date.now() minus the time already played
  let timerId = null;
  let lastCell = null;  // [r, c] of the last change, where the reveal ripple starts
  let cursor = null;    // keyboard cursor [r, c], or null when not used
  let hover = null;     // [r, c] under the pointer

  let cellEls = null;
  let rowClueEls = null;
  let colClueEls = null;
  let gridEl = null;
  let resultEl = null;

  const cloneBoard = (b) => b.map((row) => row.slice());
  const encode = (b) => b.map((row) => row.join('')).join('');
  const decode = (s) => Array.from({ length: n }, (_, r) => Array.from(s.slice(r * n, r * n + n), Number));

  function colourOf(r, c) {
    if (puzzle.random) return `hsl(${Math.round(((r + c) / (2 * n - 2)) * 280 + 190) % 360} 62% 55%)`;
    const ch = puzzle.rows[r][c];
    return (puzzle.palette && puzzle.palette[ch]) || 'var(--text-strong)';
  }

  // ---- picker

  function fillPuzzleSelect(selected) {
    els.puzzle.innerHTML = '';
    bySize(n).forEach((p, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      const id = `${n}-${slug(p.name)}`;
      o.textContent = store.solved[id] ? `✓ ${p.name}` : `Puzzle ${i + 1}`;
      els.puzzle.appendChild(o);
    });
    const o = document.createElement('option');
    o.value = 'random';
    o.textContent = 'Random';
    els.puzzle.appendChild(o);
    els.puzzle.value = selected;
  }

  // ---- timer and best time

  function elapsed() {
    return Date.now() - startTime;
  }

  function tick() {
    els.timer.textContent = Nonogram.formatTime(elapsed());
  }

  function showBest() {
    const best = store.best[puzzle.id];
    els.best.textContent = best ? `Best ${Nonogram.formatTime(best)}` : '';
  }

  function saveBoard() {
    if (puzzle.random || solved) return;
    store.boards[puzzle.id] = { cells: encode(board), elapsed: elapsed() };
    saveStore();
  }

  // ---- building the board

  function buildBoard() {
    els.board.innerHTML = '';
    els.board.style.setProperty('--n', n);
    els.board.classList.remove('reveal');

    const corner = document.createElement('div');
    corner.className = 'corner';

    const colWrap = document.createElement('div');
    colWrap.className = 'col-clues';
    colClueEls = colClues.map((clue) => {
      const el = document.createElement('div');
      el.className = 'clue col';
      for (const v of clue.length ? clue : [0]) {
        const s = document.createElement('span');
        s.textContent = v;
        el.appendChild(s);
      }
      colWrap.appendChild(el);
      return el;
    });

    const rowWrap = document.createElement('div');
    rowWrap.className = 'row-clues';
    rowClueEls = rowClues.map((clue) => {
      const el = document.createElement('div');
      el.className = 'clue row';
      for (const v of clue.length ? clue : [0]) {
        const s = document.createElement('span');
        s.textContent = v;
        el.appendChild(s);
      }
      rowWrap.appendChild(el);
      return el;
    });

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

    resultEl = document.createElement('div');
    resultEl.className = 'result-card';
    resultEl.setAttribute('role', 'status');
    resultEl.hidden = true;

    els.board.append(corner, colWrap, rowWrap, gridEl, resultEl);
    attachPointer();
    layout();
  }

  /** Sizes the cells so clues plus grid fit the available width. */
  function layout() {
    if (!gridEl) return;
    const avail = els.board.parentElement.clientWidth;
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
        el.classList.toggle('hl', !!hover && (hover[0] === r || hover[1] === c));
        el.classList.toggle('cursor', !!cursor && cursor[0] === r && cursor[1] === c);
      }
    }
    rowClues.forEach((clue, r) => renderClue(rowClueEls[r], board[r], clue, !!hover && hover[0] === r));
    colClues.forEach((clue, c) => renderClue(colClueEls[c], Nonogram.column(board, c), clue, !!hover && hover[1] === c));
    els.undo.disabled = !history.length || solved;
    els.restart.disabled = solved;
    els.mark.classList.toggle('active', markMode);
    els.mark.setAttribute('aria-pressed', markMode);
  }

  function renderClue(el, line, clue, hl) {
    const done = clue.length ? Nonogram.clueDone(line, clue) : [!line.includes(FILLED)];
    const spans = el.children;
    for (let i = 0; i < spans.length; i++) spans[i].classList.toggle('done', done[i]);
    el.classList.toggle('done', done.every(Boolean));
    el.classList.toggle('hl', hl);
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
      return;
    }
    history.push(before);
    board = next;
    render();
    checkWin();
    saveBoard();
  }

  function undo() {
    if (!history.length || solved) return;
    board = history.pop();
    render();
    saveBoard();
  }

  function restart() {
    if (solved || !board.some((row) => row.some((v) => v !== 0))) return;
    const before = board;
    commit(board.map((row) => row.map(() => 0)), before);
  }

  function toggleMark() {
    markMode = !markMode;
    render();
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
      const before = drag.before;
      drag = null;
      if (e.pointerType !== 'mouse') hover = null;
      commit(board, before);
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
    commit(paint(before, [cursor], before[r][c], targetFor(before[r][c], cross || markMode)), before);
  }

  document.addEventListener('keydown', (e) => {
    const tag = e.target && e.target.tagName;
    if (tag === 'SELECT' || tag === 'INPUT') return;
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
    }
  });

  // ---- winning

  function checkWin() {
    if (solved || !Nonogram.isSolved(board, rowClues, colClues)) return;
    solved = true;
    clearInterval(timerId);
    const time = elapsed();
    els.timer.textContent = Nonogram.formatTime(time);
    const best = store.best[puzzle.id];
    const newBest = !best || time < best;
    if (newBest) store.best[puzzle.id] = time;
    if (!puzzle.random) {
      store.solved[puzzle.id] = true;
      delete store.boards[puzzle.id];
      fillPuzzleSelect(els.puzzle.value);
    }
    saveStore();
    showBest();
    hover = null;
    cursor = null;
    render();
    els.status.textContent = `Solved: ${puzzle.name}!`;
    reveal(() => showResult(time, best, newBest));
  }

  /** Crosses fade out and the filled cells ripple into the picture's colours. */
  function reveal(done) {
    const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const [r0, c0] = lastCell || [(n - 1) / 2, (n - 1) / 2];
    let maxDist = 1;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) maxDist = Math.max(maxDist, Math.hypot(r - r0, c - c0));
    const step = Math.min(60, 700 / maxDist);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const el = cellEls[r][c];
        el.style.setProperty('--pic', solution[r][c] ? colourOf(r, c) : 'transparent');
        el.style.setProperty('--delay', reduced ? '0ms' : `${Math.round(Math.hypot(r - r0, c - c0) * step)}ms`);
      }
    }
    els.board.classList.add('reveal');
    setTimeout(done, reduced ? 300 : Math.round(maxDist * step) + 1300);
  }

  function thumbnail() {
    const scale = Math.max(4, Math.floor(84 / n));
    const cv = document.createElement('canvas');
    cv.className = 'thumb';
    cv.width = cv.height = n * scale;
    const ctx = cv.getContext('2d');
    const ink = getComputedStyle(document.documentElement).getPropertyValue('--text-strong').trim();
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!solution[r][c]) continue;
        const col = colourOf(r, c);
        ctx.fillStyle = col.startsWith('var(') ? ink : col;
        ctx.fillRect(c * scale, r * scale, scale, scale);
      }
    }
    return cv;
  }

  function showResult(time, oldBest, newBest) {
    if (!solved) return; // a new puzzle was picked meanwhile
    resultEl.innerHTML = '';
    const h = document.createElement('h2');
    h.textContent = puzzle.name;
    const p = document.createElement('p');
    p.textContent = `Time ${Nonogram.formatTime(time)}`;
    const q = document.createElement('p');
    q.className = 'result-best';
    q.textContent = newBest
      ? (oldBest ? `New best time! (was ${Nonogram.formatTime(oldBest)})` : 'First solve!')
      : `Best ${Nonogram.formatTime(oldBest)}`;
    const buttons = document.createElement('div');
    buttons.className = 'result-buttons';
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'btn';
    next.textContent = 'Next puzzle';
    next.addEventListener('click', nextPuzzle);
    const view = document.createElement('button');
    view.type = 'button';
    view.className = 'btn ghost';
    view.textContent = 'View picture';
    view.addEventListener('click', () => { resultEl.hidden = true; });
    buttons.append(next, view);
    resultEl.append(h, thumbnail(), p, q, buttons);
    resultEl.hidden = false;
    next.focus({ preventScroll: true });
  }

  // ---- choosing puzzles

  function load(size, choice) {
    n = size;
    els.size.value = String(n);
    clearInterval(timerId);
    let saved = null;
    if (choice === 'random') {
      const grid = Nonogram.randomPuzzle(n);
      puzzle = { id: `random-${n}`, name: `Random ${n}×${n}`, random: true, rows: grid.map((row) => row.map((v) => (v ? '#' : '.')).join('')) };
    } else {
      const list = bySize(n);
      const i = Math.max(0, Math.min(list.length - 1, Number(choice) || 0));
      choice = String(i);
      puzzle = { ...list[i], id: `${n}-${slug(list[i].name)}`, random: false };
      saved = store.boards[puzzle.id] || null;
    }
    fillPuzzleSelect(choice);
    store.last = { size: n, puzzle: choice };
    saveStore();

    solution = Nonogram.parse(puzzle.rows);
    ({ rows: rowClues, cols: colClues } = Nonogram.clues(solution));
    board = saved && saved.cells.length === n * n ? decode(saved.cells) : solution.map((row) => row.map(() => 0));
    history = [];
    solved = false;
    lastCell = null;
    cursor = null;
    hover = null;
    els.status.textContent = '';
    startTime = Date.now() - (saved ? saved.elapsed || 0 : 0);
    tick();
    timerId = setInterval(tick, 1000);
    showBest();
    buildBoard();
    render();
  }

  function nextPuzzle() {
    if (puzzle.random) {
      load(n, 'random');
      return;
    }
    const i = Number(els.puzzle.value);
    if (i + 1 < bySize(n).length) {
      load(n, String(i + 1));
    } else {
      load(SIZES[(SIZES.indexOf(n) + 1) % SIZES.length], '0');
    }
  }

  els.size.addEventListener('change', () => {
    const size = Number(els.size.value);
    // Open the first unsolved puzzle of the new size.
    const list = bySize(size);
    const i = list.findIndex((p) => !store.solved[`${size}-${slug(p.name)}`]);
    load(size, String(i < 0 ? 0 : i));
  });
  els.puzzle.addEventListener('change', () => load(n, els.puzzle.value));
  els.undo.addEventListener('click', undo);
  els.mark.addEventListener('click', toggleMark);
  els.restart.addEventListener('click', restart);
  window.addEventListener('resize', layout);
  window.addEventListener('pagehide', saveBoard);

  // Start with ?size=10&puzzle=3 (1-based, or "random") if given, else where the player left off.
  const params = new URLSearchParams(location.search);
  const qSize = Number(params.get('size'));
  const qPuzzle = params.get('puzzle');
  const last = store.last;
  if (SIZES.includes(qSize)) load(qSize, qPuzzle === 'random' ? 'random' : String(Math.max(0, (Number(qPuzzle) || 1) - 1)));
  else if (last && SIZES.includes(last.size)) load(last.size, last.puzzle === 'random' ? 'random' : last.puzzle);
  else load(5, '0');
})();
