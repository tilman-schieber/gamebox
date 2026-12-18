/* Popgrid — rules and browser UI.
 *
 * An 8 x 8 board with no gravity. Three pieces wait in the tray; drop them
 * anywhere they fit. A full row or column clears. Clearing on consecutive
 * turns builds a combo multiplier. When none of the pieces left in the tray
 * fit anywhere, the game is over. Cells are numbered row by row, i = r * 8 + c;
 * 0 is empty, 1..COLORS is a block colour.
 */
(function () {
  'use strict';

  const SIZE = 8;
  const COLORS = 8;
  const TRAY = 3;
  const PERFECT_BONUS = 300;
  /** Placements without a clear that a combo survives. */
  const COMBO_GRACE = 3;

  // ---------- shapes

  /** 'XX/X.' -> [[0,0],[0,1],[1,0]] */
  function parse(pat) {
    const cells = [];
    pat.split('/').forEach((row, r) => {
      [...row].forEach((ch, c) => { if (ch === 'X') cells.push([r, c]); });
    });
    return cells;
  }

  function normalize(cells) {
    const r0 = Math.min(...cells.map((p) => p[0]));
    const c0 = Math.min(...cells.map((p) => p[1]));
    return cells.map(([r, c]) => [r - r0, c - c0]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }

  const keyOf = (cells) => cells.map((p) => p.join(',')).join(';');

  function variants(cells, mirror) {
    const out = new Map();
    let base = [cells];
    if (mirror) base.push(cells.map(([r, c]) => [r, -c]));
    for (let cur of base) {
      for (let k = 0; k < 4; k++) {
        const n = normalize(cur);
        out.set(keyOf(n), n);
        cur = cur.map(([r, c]) => [c, -r]);
      }
    }
    return [...out.values()];
  }

  // Families and how often they are dealt; a family's weight is shared by its orientations.
  const FAMILIES = [
    { name: 'dot', pat: 'X', w: 1.2 },
    { name: 'duo', pat: 'XX', w: 2.5 },
    { name: 'trio', pat: 'XXX', w: 3 },
    { name: 'quad', pat: 'XXXX', w: 2.5 },
    { name: 'quint', pat: 'XXXXX', w: 1.6 },
    { name: 'square', pat: 'XX/XX', w: 3 },
    { name: 'big', pat: 'XXX/XXX/XXX', w: 1 },
    { name: 'rect', pat: 'XXX/XXX', w: 1.4 },
    { name: 'corner', pat: 'XX/X.', w: 3 },
    { name: 'ell', pat: 'X./X./XX', w: 2.6, mirror: true },
    { name: 'tee', pat: 'XXX/.X.', w: 2 },
    { name: 'zig', pat: 'XX./.XX', w: 1.6, mirror: true },
    { name: 'arch', pat: 'XXX/X../X..', w: 1.5 },
  ];

  const SHAPES = [];
  for (const fam of FAMILIES) {
    const vs = variants(parse(fam.pat), fam.mirror);
    for (const cells of vs) {
      SHAPES.push({
        id: SHAPES.length,
        family: fam.name,
        cells,
        h: Math.max(...cells.map((p) => p[0])) + 1,
        w: Math.max(...cells.map((p) => p[1])) + 1,
        weight: fam.w / vs.length,
      });
    }
  }

  // ---------- board rules

  function fits(board, cells, r, c) {
    for (const [dr, dc] of cells) {
      const rr = r + dr;
      const cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= SIZE || cc >= SIZE) return false;
      if (board[rr * SIZE + cc] !== 0) return false;
    }
    return true;
  }

  function fitsAnywhere(board, shape) {
    for (let r = 0; r <= SIZE - shape.h; r++) {
      for (let c = 0; c <= SIZE - shape.w; c++) {
        if (fits(board, shape.cells, r, c)) return true;
      }
    }
    return false;
  }

  function place(board, cells, r, c, color) {
    const next = board.slice();
    for (const [dr, dc] of cells) next[(r + dr) * SIZE + c + dc] = color;
    return next;
  }

  function fullLines(board) {
    const rows = [];
    const cols = [];
    for (let k = 0; k < SIZE; k++) {
      let row = true;
      let col = true;
      for (let j = 0; j < SIZE; j++) {
        if (board[k * SIZE + j] === 0) row = false;
        if (board[j * SIZE + k] === 0) col = false;
      }
      if (row) rows.push(k);
      if (col) cols.push(k);
    }
    return { rows, cols };
  }

  /** Empty every full row and column. `cells` lists each cleared cell once. */
  function clearLines(board) {
    const { rows, cols } = fullLines(board);
    const set = new Set();
    for (const r of rows) for (let j = 0; j < SIZE; j++) set.add(r * SIZE + j);
    for (const c of cols) for (let j = 0; j < SIZE; j++) set.add(j * SIZE + c);
    const next = board.slice();
    for (const i of set) next[i] = 0;
    return { board: next, rows, cols, cells: [...set].sort((a, b) => a - b) };
  }

  /** Points for clearing `lines` lines in one move, before the combo multiplier. */
  function linePoints(lines) {
    return 10 * lines * (lines + 1) / 2;
  }

  function canPlaceAny(board, tray) {
    return tray.some((p) => p && fitsAnywhere(board, SHAPES[p.shape]));
  }

  function pickWeighted(items, weights, rng) {
    const total = weights.reduce((a, b) => a + b, 0);
    let x = rng() * total;
    for (let k = 0; k < items.length; k++) {
      x -= weights[k];
      if (x < 0) return items[k];
    }
    return items[items.length - 1];
  }

  /**
   * Three new pieces. On a crowded board, pieces that fit somewhere are
   * favoured, and if any shape fits at all, at least one dealt piece does.
   */
  function dealTray(board, rng = Math.random) {
    const filled = board.filter((v) => v !== 0).length / board.length;
    const fitFlags = SHAPES.map((s) => fitsAnywhere(board, s));
    const boost = filled > 0.3 ? 1 + filled * 10 : 1;
    const weights = SHAPES.map((s, k) => s.weight * (fitFlags[k] ? boost : 1));
    const picks = [];
    for (let k = 0; k < TRAY; k++) picks.push(pickWeighted(SHAPES, weights, rng));
    if (!picks.some((s) => fitFlags[s.id]) && fitFlags.some(Boolean)) {
      const fitting = SHAPES.filter((s) => fitFlags[s.id]);
      picks[Math.floor(rng() * TRAY)] = pickWeighted(fitting, fitting.map((s) => s.weight), rng);
    }
    // Different colours within one tray.
    const colors = [];
    while (colors.length < TRAY) {
      const col = 1 + Math.floor(rng() * COLORS);
      if (!colors.includes(col)) colors.push(col);
    }
    return picks.map((s, k) => ({ shape: s.id, color: colors[k] }));
  }

  function newGame(rng = Math.random) {
    const board = new Array(SIZE * SIZE).fill(0);
    return { board, tray: dealTray(board, rng), score: 0, streak: 0, misses: 0, moves: 0, deals: 1, over: false };
  }

  /**
   * Seed of the n-th tray of a daily (n from 1). Each deal gets its own seed,
   * so the trays do not depend on how many random numbers earlier deals used,
   * and a resumed or undone game deals exactly what it would have anyway.
   */
  function dealSeed(seed, n) {
    return (seed ^ Math.imul(n, 0x9e3779b1)) >>> 0;
  }

  /** Share line of a finished daily. */
  function shareText(day, score, streak = 0) {
    return `Popgrid #${day} 🟪 ${score}` + (streak > 1 ? ` 🔥${streak}` : '');
  }

  /**
   * Drop tray piece `slot` with its top-left cell at (r, c).
   * Returns { state, events } or null if the move is not allowed.
   */
  function applyMove(state, slot, r, c, rng = Math.random) {
    if (state.over) return null;
    const piece = state.tray[slot];
    if (!piece) return null;
    const shape = SHAPES[piece.shape];
    if (!fits(state.board, shape.cells, r, c)) return null;

    const placed = place(state.board, shape.cells, r, c, piece.color);
    const cl = clearLines(placed);
    const lines = cl.rows.length + cl.cols.length;

    let streak = state.streak;
    let misses = state.misses;
    if (lines > 0) {
      streak += 1;
      misses = 0;
    } else if (streak > 0) {
      misses += 1;
      if (misses >= COMBO_GRACE) { streak = 0; misses = 0; }
    }
    const multiplier = lines > 0 ? Math.max(1, streak) : 0;
    const perfect = lines > 0 && cl.board.every((v) => v === 0);
    const clearPoints = linePoints(lines) * multiplier;
    const points = shape.cells.length + clearPoints + (perfect ? PERFECT_BONUS : 0);

    let tray = state.tray.slice();
    tray[slot] = null;
    let dealt = false;
    if (tray.every((p) => !p)) {
      tray = dealTray(cl.board, rng);
      dealt = true;
    }
    const next = {
      board: cl.board,
      tray,
      score: state.score + points,
      streak,
      misses,
      moves: state.moves + 1,
      deals: (state.deals || 1) + (dealt ? 1 : 0),
      over: false,
    };
    if (state.undoUsed) next.undoUsed = true; // undo is once per game
    next.over = !canPlaceAny(next.board, next.tray);
    return {
      state: next,
      events: {
        placed: shape.cells.map(([dr, dc]) => (r + dr) * SIZE + c + dc),
        color: piece.color,
        rows: cl.rows,
        cols: cl.cols,
        cleared: cl.cells,
        lines,
        multiplier,
        clearPoints,
        perfect,
        points,
        dealt,
      },
    };
  }

  /** True if `s` looks like a saved game this version can continue. */
  function isValidState(s) {
    return !!s && Array.isArray(s.board) && s.board.length === SIZE * SIZE &&
      s.board.every((v) => Number.isInteger(v) && v >= 0 && v <= COLORS) &&
      Array.isArray(s.tray) && s.tray.length === TRAY &&
      s.tray.every((p) => p === null || (p && SHAPES[p.shape] && p.color >= 1 && p.color <= COLORS)) &&
      s.tray.some(Boolean) &&
      Number.isFinite(s.score) && Number.isInteger(s.streak) && Number.isInteger(s.misses) && !s.over;
  }

  const Blocks = {
    SIZE, COLORS, TRAY, PERFECT_BONUS, COMBO_GRACE, SHAPES, FAMILIES,
    parse, variants, fits, fitsAnywhere, place, fullLines, clearLines, linePoints,
    canPlaceAny, dealTray, newGame, applyMove, isValidState, dealSeed, shareText,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Blocks;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const store = Gamebox.init({
    id: 'blocks',
    title: 'Popgrid',
    metric: { label: 'Best score', better: 'high', noWins: true, format: String },
    modes: { free: 'Free play', daily: 'Daily' },
    daily: true,
    onReset: () => { storedBest = 0; renderStats(); },
  });

  const reduceMotion = Gamebox.reducedMotion;
  const PALETTE = ['', '#ff6b6b', '#ff9f43', '#fcc419', '#51cf66', '#20c997', '#339af0', '#845ef7', '#f06595'];

  const $ = (id) => document.getElementById(id);
  const els = {
    stage: $('stage'),
    board: $('board'),
    tray: $('tray'),
    fx: $('fx'),
    pops: $('pops'),
    score: $('score'),
    best: $('best'),
    name: $('mode-name'),
    combo: $('combo'),
    comboX: $('combo-x'),
    comboLives: $('combo-lives'),
    status: $('status'),
    newGame: $('new-game'),
    undo: $('undo'),
    tabs: [...document.querySelectorAll('.tab')],
  };

  let state = null;
  let prev = null;        // the game before the last placement, for the one undo
  let mode = 'free';
  let dailyKey = null;
  let dailySeed = 0;
  let ended = false;      // over and recorded
  let ending = null;      // what the result card shows
  let hideResult = null;
  let cellEls = [];
  let slotEls = [];
  let resultEl = null;
  let storedBest = 0;
  let shownScore = 0;
  let drag = null;        // { slot, el, pitch, ... } while a piece is dragged
  let kb = null;          // { slot, r, c } while a piece is moved with the keyboard
  let ghost = null;       // { cells, ok, clear } currently previewed
  let overTimer = null;
  let clearToken = 0;

  // ---------- storage

  // Old keys: the best becomes the free-play best in the stats, the saved
  // game moves into the store. Both once.
  (function migrate() {
    const raw = Gamebox.readRaw('blocks-best');
    if (raw != null) {
      const old = parseInt(raw, 10) || 0;
      if (old > 0) {
        const st = store.get('stats') || Gamebox.emptyStats();
        st.modes = st.modes || {};
        const m = Object.assign({ played: 0, won: 0, streak: 0, maxStreak: 0, best: null, total: 0, last: null }, st.modes.free);
        if (m.best == null || old > m.best) m.best = old;
        st.modes.free = m;
        store.set('stats', st);
      }
      Gamebox.removeRaw('blocks-best');
    }
    store.migrate('blocks-state', 'game', (v) => ({ state: JSON.parse(v), prev: null }));
  })();

  /** Random source for the next tray: Math.random, or the daily's seed for that deal. */
  function rngFor(s) {
    return mode === 'daily' ? Gamebox.rng(dealSeed(dailySeed, (s ? s.deals || 1 : 0) + 1)) : Math.random;
  }

  function saveGame() {
    if (mode === 'daily') {
      store.set('daily', { date: dailyKey, state, prev, done: ended, ending });
    } else if (ended || !state.moves) {
      store.remove('game');
    } else {
      store.set('game', { state, prev });
    }
  }

  // ---------- building

  function buildBoard() {
    els.board.innerHTML = '';
    cellEls = [];
    for (let i = 0; i < SIZE * SIZE; i++) {
      const el = document.createElement('div');
      el.className = 'cell';
      els.board.appendChild(el);
      cellEls.push(el);
    }
    resultEl = document.createElement('div');
    resultEl.className = 'result-card';
    resultEl.id = 'result';
    resultEl.setAttribute('role', 'status');
    resultEl.hidden = true;
    els.stage.appendChild(resultEl);

    els.tray.innerHTML = '';
    slotEls = [];
    for (let k = 0; k < TRAY; k++) {
      const el = document.createElement('div');
      el.className = 'slot';
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.dataset.slot = String(k);
      el.addEventListener('pointerdown', onPointerDown);
      el.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        // With this piece already picked, Enter drops it: leave that to the document handler.
        if (kb && kb.slot === k) return;
        e.preventDefault();
        e.stopPropagation();
        startKeyboard(k);
      });
      els.tray.appendChild(el);
      slotEls.push(el);
    }
  }

  function geometry() {
    const a = cellEls[0].getBoundingClientRect();
    const b = cellEls[1].getBoundingClientRect();
    return { x: a.left, y: a.top, size: a.width, pitch: b.left - a.left };
  }

  /** A piece drawn with absolutely placed blocks at the given cell pitch. */
  function pieceEl(shape, color, pitch, size) {
    const el = document.createElement('div');
    el.className = 'piece';
    el.style.width = `${(shape.w - 1) * pitch + size}px`;
    el.style.height = `${(shape.h - 1) * pitch + size}px`;
    el.style.setProperty('--c', PALETTE[color]);
    for (const [r, c] of shape.cells) {
      const b = document.createElement('span');
      b.className = 'blk';
      b.style.left = `${c * pitch}px`;
      b.style.top = `${r * pitch}px`;
      b.style.width = b.style.height = `${size}px`;
      el.appendChild(b);
    }
    return el;
  }

  function miniPitch() {
    const g = geometry();
    const slotW = slotEls[0].clientWidth;
    return Math.min(g.pitch * 0.56, (slotW - 14) / 5);
  }

  function renderTray(deal = false) {
    const m = miniPitch();
    const fitsNow = state.tray.map((p) => p && fitsAnywhere(state.board, SHAPES[p.shape]));
    state.tray.forEach((p, k) => {
      const slot = slotEls[k];
      slot.innerHTML = '';
      slot.classList.remove('nofit', 'dragging', 'deal');
      if (!p) {
        slot.classList.add('empty');
        slot.setAttribute('aria-label', 'Empty');
        slot.tabIndex = -1;
        return;
      }
      const shape = SHAPES[p.shape];
      slot.classList.remove('empty');
      slot.tabIndex = state.over ? -1 : 0;
      slot.appendChild(pieceEl(shape, p.color, m, m * 0.9));
      slot.setAttribute('aria-label', `Piece ${k + 1}: ${shape.cells.length} blocks${fitsNow[k] ? '' : ', does not fit'}`);
      if (!fitsNow[k]) slot.classList.add('nofit');
      if (deal && !reduceMotion) {
        slot.style.setProperty('--d', `${k * 70}ms`);
        void slot.offsetWidth;
        slot.classList.add('deal');
      }
    });
    const stuck = !state.over && fitsNow.some((f, k) => state.tray[k] && !f);
    els.status.textContent = stuck ? 'A greyed piece has no room — place the others first.' : '';
  }

  function paintCell(i) {
    const el = cellEls[i];
    const v = state.board[i];
    el.classList.remove('clearing');
    if (v) {
      el.classList.add('filled');
      el.style.setProperty('--c', PALETTE[v]);
    } else {
      el.classList.remove('filled');
      el.style.removeProperty('--c');
    }
  }

  function renderBoard() {
    for (let i = 0; i < cellEls.length; i++) paintCell(i);
  }

  function renderStats() {
    els.best.textContent = String(Math.max(storedBest, state.score));
    els.undo.disabled = !prev || ended || state.over || !!state.undoUsed;
    const on = state.streak >= 2;
    els.combo.hidden = !on;
    if (on) {
      els.comboX.textContent = `×${state.streak}`;
      els.comboLives.innerHTML = '';
      for (let k = 0; k < COMBO_GRACE; k++) {
        const d = document.createElement('i');
        if (k >= COMBO_GRACE - state.misses) d.className = 'used';
        els.comboLives.appendChild(d);
      }
    }
    tweenScore();
  }

  let scoreRaf = 0;
  function tweenScore() {
    cancelAnimationFrame(scoreRaf);
    const target = state.score;
    if (reduceMotion || target <= shownScore) {
      shownScore = target;
      els.score.textContent = String(target);
      return;
    }
    const from = shownScore;
    const t0 = performance.now();
    const dur = Math.min(700, 250 + (target - from) * 4);
    const step = (t) => {
      const k = Math.max(0, Math.min(1, (t - t0) / dur));
      shownScore = Math.round(from + (target - from) * (1 - Math.pow(1 - k, 3)));
      els.score.textContent = String(shownScore);
      if (k < 1) scoreRaf = requestAnimationFrame(step);
    };
    scoreRaf = requestAnimationFrame(step);
    els.score.parentElement.classList.remove('bump');
    void els.score.offsetWidth;
    els.score.parentElement.classList.add('bump');
  }

  // ---------- ghost preview

  function clearGhost() {
    if (!ghost) return;
    for (const i of ghost.cells) cellEls[i].classList.remove('ghost', 'bad');
    for (const i of ghost.clear) cellEls[i].classList.remove('will-clear');
    for (const i of ghost.cells.concat(ghost.clear)) cellEls[i].style.removeProperty('--g');
    ghost = null;
  }

  /** Preview the piece in `slot` at (r, c); out-of-board parts are left out and the preview is red. */
  function showGhost(slot, r, c) {
    clearGhost();
    const p = state.tray[slot];
    const shape = SHAPES[p.shape];
    const ok = fits(state.board, shape.cells, r, c);
    const cells = [];
    for (const [dr, dc] of shape.cells) {
      const rr = r + dr;
      const cc = c + dc;
      if (rr >= 0 && cc >= 0 && rr < SIZE && cc < SIZE) cells.push(rr * SIZE + cc);
    }
    let clear = [];
    if (ok) clear = clearLines(place(state.board, shape.cells, r, c, p.color)).cells;
    ghost = { cells, clear, ok, r, c };
    for (const i of cells) {
      cellEls[i].classList.add('ghost');
      if (!ok) cellEls[i].classList.add('bad');
      cellEls[i].style.setProperty('--g', PALETTE[p.color]);
    }
    for (const i of clear) {
      cellEls[i].classList.add('will-clear');
      cellEls[i].style.setProperty('--g', PALETTE[p.color]);
    }
  }

  // ---------- dragging

  function onPointerDown(e) {
    if (e.button > 0 || drag || state.over) return;
    const slot = Number(e.currentTarget.dataset.slot);
    const p = state.tray[slot];
    if (!p) return;
    e.preventDefault();
    cancelKeyboard();
    const g = geometry();
    const shape = SHAPES[p.shape];
    const el = pieceEl(shape, p.color, g.pitch, g.size);
    el.classList.add('drag');
    const w = (shape.w - 1) * g.pitch + g.size;
    const h = (shape.h - 1) * g.pitch + g.size;
    const touch = e.pointerType !== 'mouse';
    const m = miniPitch();
    el.style.setProperty('--s', String(m / g.pitch));
    document.body.appendChild(el);
    drag = { slot, el, g, shape, w, h, lift: touch ? h / 2 + g.pitch * 1.1 : 0, x: e.clientX, y: e.clientY, id: e.pointerId };
    slotEls[slot].classList.add('dragging');
    try { slotEls[slot].setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    slotEls[slot].addEventListener('pointermove', onPointerMove);
    slotEls[slot].addEventListener('pointerup', onPointerUp);
    slotEls[slot].addEventListener('pointercancel', onPointerUp);
    moveDrag();
    requestAnimationFrame(() => el.classList.add('lifted'));
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    moveDrag();
  }

  /** Board cell under the dragged piece's top-left block, or null when it is off the board. */
  function dragTarget() {
    const { g, shape, w, h } = drag;
    const left = drag.x - w / 2;
    const top = drag.y - h / 2 - drag.lift;
    const fc = (left - g.x) / g.pitch;
    const fr = (top - g.y) / g.pitch;
    const slack = 0.65;
    if (fc < -slack || fr < -slack || fc > SIZE - shape.w + slack || fr > SIZE - shape.h + slack) {
      return { left, top, cell: null };
    }
    const c = Math.max(0, Math.min(SIZE - shape.w, Math.round(fc)));
    const r = Math.max(0, Math.min(SIZE - shape.h, Math.round(fr)));
    return { left, top, cell: [r, c] };
  }

  function moveDrag() {
    const t = dragTarget();
    drag.el.style.transform = `translate(${t.left}px, ${t.top}px)`;
    const prev = ghost && `${ghost.r},${ghost.c}`;
    if (!t.cell) { clearGhost(); return; }
    if (prev !== `${t.cell[0]},${t.cell[1]}`) showGhost(drag.slot, t.cell[0], t.cell[1]);
  }

  function endDragListeners(slotEl) {
    slotEl.removeEventListener('pointermove', onPointerMove);
    slotEl.removeEventListener('pointerup', onPointerUp);
    slotEl.removeEventListener('pointercancel', onPointerUp);
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    const slotEl = slotEls[d.slot];
    endDragListeners(slotEl);
    const target = e.type === 'pointerup' && ghost && ghost.ok ? [ghost.r, ghost.c] : null;
    clearGhost();
    if (target && play(d.slot, target[0], target[1])) {
      d.el.remove();
      return;
    }
    // Fly back to the tray.
    if (!reduceMotion) {
      const mini = slotEl.querySelector('.piece');
      const r = (mini || slotEl).getBoundingClientRect();
      const s = Number(d.el.style.getPropertyValue('--s')) || 0.5;
      d.el.classList.add('return');
      d.el.classList.remove('lifted');
      d.el.style.transform = `translate(${r.left - d.w * (1 - s) / 2}px, ${r.top - d.h * (1 - s) / 2}px)`;
      setTimeout(() => { d.el.remove(); slotEl.classList.remove('dragging'); }, 200);
    } else {
      d.el.remove();
      slotEl.classList.remove('dragging');
    }
  }

  // ---------- keyboard

  function startKeyboard(slot) {
    if (state.over || !state.tray[slot] || drag) return;
    const shape = SHAPES[state.tray[slot].shape];
    const keep = kb && kb.slot !== slot ? kb : null;
    cancelKeyboard();
    kb = {
      slot,
      r: Math.min(SIZE - shape.h, keep ? keep.r : Math.floor((SIZE - shape.h) / 2)),
      c: Math.min(SIZE - shape.w, keep ? keep.c : Math.floor((SIZE - shape.w) / 2)),
    };
    slotEls[slot].classList.add('picked');
    showGhost(kb.slot, kb.r, kb.c);
  }

  function cancelKeyboard() {
    if (!kb) return;
    slotEls[kb.slot].classList.remove('picked');
    kb = null;
    clearGhost();
  }

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); undo(); }
      return;
    }
    if (e.target.closest && e.target.closest('button, .result-card')) return;
    if (e.key === 'n' || e.key === 'N') { requestNewGame(); return; }
    if (e.key === 'u' || e.key === 'U' || e.key === 'z' || e.key === 'Z') { undo(); return; }
    if (['1', '2', '3'].includes(e.key)) { startKeyboard(Number(e.key) - 1); e.preventDefault(); return; }
    if (!kb) return;
    const shape = SHAPES[state.tray[kb.slot].shape];
    const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (moves[e.key]) {
      e.preventDefault();
      kb.r = Math.max(0, Math.min(SIZE - shape.h, kb.r + moves[e.key][0]));
      kb.c = Math.max(0, Math.min(SIZE - shape.w, kb.c + moves[e.key][1]));
      showGhost(kb.slot, kb.r, kb.c);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const { slot, r, c } = kb;
      if (fits(state.board, shape.cells, r, c)) {
        cancelKeyboard();
        play(slot, r, c);
        const next = state.tray.findIndex(Boolean);
        if (!state.over && next >= 0) slotEls[next].focus();
      } else {
        els.board.classList.remove('nope');
        void els.board.offsetWidth;
        els.board.classList.add('nope');
      }
    } else if (e.key === 'Escape') {
      cancelKeyboard();
    }
  });

  // ---------- playing

  function play(slot, r, c) {
    if (ended) return false;
    const res = applyMove(state, slot, r, c, rngFor(state));
    if (!res) return false;
    const before = state;
    state = res.state;
    prev = state.undoUsed ? null : before;
    const ev = res.events;
    saveGame();
    Gamebox.sound(ev.lines > 0 ? 'clear' : 'place');

    // Placed blocks drop in; cleared ones keep their colour while they sweep away.
    const token = ++clearToken;
    for (const i of ev.placed) {
      paintCell(i);
      if (state.board[i] === 0) {
        cellEls[i].classList.add('filled');
        cellEls[i].style.setProperty('--c', PALETTE[ev.color]);
      }
      if (!reduceMotion) {
        cellEls[i].classList.remove('pop');
        void cellEls[i].offsetWidth;
        cellEls[i].classList.add('pop');
      }
    }
    const placedCenter = centerOf(ev.placed);
    if (ev.lines > 0) sweep(ev, before, placedCenter, token);
    popups(ev, placedCenter);

    renderStats();
    renderTray(ev.dealt);
    if (state.over) {
      finish();
      clearTimeout(overTimer);
      overTimer = setTimeout(gameOver, ev.lines ? 900 : 450);
    }
    return true;
  }

  function centerOf(cells) {
    let r = 0;
    let c = 0;
    for (const i of cells) { r += Math.floor(i / SIZE); c += i % SIZE; }
    return [r / cells.length, c / cells.length];
  }

  function sweep(ev, before, [cr, cc], token) {
    const g = geometry();
    const sr = els.stage.getBoundingClientRect();
    const STEP = 34;
    let longest = 0;
    for (const i of ev.cleared) {
      const r = Math.floor(i / SIZE);
      const c = i % SIZE;
      // The sweep runs outward from where the piece landed.
      const dist = ev.rows.includes(r) && ev.cols.includes(c)
        ? Math.min(Math.abs(c - cc), Math.abs(r - cr))
        : ev.rows.includes(r) ? Math.abs(c - cc) : Math.abs(r - cr);
      const delay = Math.round(dist * STEP) + 60;
      longest = Math.max(longest, delay);
      const el = cellEls[i];
      const color = before.board[i] || ev.color;
      el.classList.add('filled');
      el.style.setProperty('--c', PALETTE[color]);
      el.style.setProperty('--d', `${delay}ms`);
      el.dataset.ct = String(token);
      el.classList.remove('pop');
      el.classList.add('clearing');
      if (!reduceMotion) {
        const x = g.x - sr.left + c * g.pitch + g.size / 2;
        const y = g.y - sr.top + r * g.pitch + g.size / 2;
        burst(x, y, PALETTE[color], delay + 120, 5 + Math.min(4, ev.lines));
      }
    }
    setTimeout(() => {
      for (const i of ev.cleared) {
        if (cellEls[i].classList.contains('clearing') && cellEls[i].dataset.ct === String(token)) {
          cellEls[i].style.removeProperty('--d');
          paintCell(i);
        }
      }
    }, reduceMotion ? 120 : longest + 380);
    if (!reduceMotion && (ev.lines >= 2 || ev.multiplier >= 3 || ev.perfect)) {
      els.stage.classList.remove('shake');
      void els.stage.offsetWidth;
      els.stage.classList.add('shake');
    }
    if (ev.perfect && !reduceMotion) {
      setTimeout(() => {
        const w = els.stage.clientWidth;
        for (let k = 0; k < 70; k++) {
          burst(w / 2, els.stage.clientHeight / 2, PALETTE[1 + (k % COLORS)], 0, 1, 9);
        }
      }, longest + 200);
    }
  }

  function popups(ev, [cr, cc]) {
    const g = geometry();
    const sr = els.stage.getBoundingClientRect();
    const x = g.x - sr.left + cc * g.pitch + g.size / 2;
    const y = g.y - sr.top + cr * g.pitch;
    const pts = document.createElement('div');
    pts.className = 'pop-score' + (ev.lines ? ' big' : '');
    pts.textContent = `+${ev.points}`;
    pts.style.left = `${Math.max(44, Math.min(els.stage.clientWidth - 44, x))}px`;
    pts.style.top = `${y}px`;
    if (ev.lines) pts.style.setProperty('--c', PALETTE[ev.color]);
    addPop(pts, 1100);

    if (!ev.lines) return;
    const words = ['', 'Nice!', 'Double!', 'Triple!', 'Quad!', 'Mega!', 'Ultra!'];
    const lines = [];
    if (ev.perfect) lines.push(['Board clear!', 'hot'], [`+${PERFECT_BONUS}`, 'sub']);
    else if (ev.lines >= 2) lines.push([words[Math.min(6, ev.lines)], '']);
    if (ev.multiplier >= 2) lines.push([`Combo ×${ev.multiplier}!`, ev.multiplier >= 4 ? 'hot' : 'cmb']);
    if (!lines.length) return;
    const banner = document.createElement('div');
    banner.className = 'banner';
    banner.style.setProperty('--c', PALETTE[ev.color]);
    banner.style.setProperty('--k', String(Math.min(1.5, 1 + (Math.max(ev.lines, ev.multiplier) - 2) * 0.12)));
    for (const [text, cls] of lines) {
      const s = document.createElement('span');
      s.textContent = text;
      if (cls) s.className = cls;
      banner.appendChild(s);
    }
    els.pops.querySelectorAll('.banner').forEach((b) => b.remove());
    addPop(banner, 1400);
  }

  function addPop(el, ms) {
    els.pops.appendChild(el);
    setTimeout(() => el.remove(), reduceMotion ? Math.min(ms, 900) : ms);
  }

  // ---------- particles

  const particles = [];
  let fxRaf = 0;
  let fxCtx = null;

  function sizeFx() {
    const dpr = window.devicePixelRatio || 1;
    const w = els.fx.clientWidth;
    const h = els.fx.clientHeight;
    els.fx.width = Math.round(w * dpr);
    els.fx.height = Math.round(h * dpr);
    fxCtx = els.fx.getContext('2d');
    fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Particles at a stage point; the canvas covers the stage and clips them there. */
  const FX_PAD = 0;
  function burst(x, y, color, delay, count, speed = 4.5) {
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2;
      const v = (0.4 + Math.random()) * speed;
      particles.push({
        x: x + FX_PAD, y: y + FX_PAD,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2.2,
        size: 3 + Math.random() * 5,
        rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
        life: 0, max: 38 + Math.random() * 26,
        wait: delay / 16.7,
        color: Math.random() < 0.25 ? '#ffffff' : color,
      });
    }
    if (!fxRaf) fxRaf = requestAnimationFrame(tickFx);
  }

  function tickFx() {
    if (!fxCtx) sizeFx();
    const ctx = fxCtx;
    ctx.clearRect(0, 0, els.fx.clientWidth, els.fx.clientHeight);
    for (let k = particles.length - 1; k >= 0; k--) {
      const p = particles[k];
      if (p.wait > 0) { p.wait -= 1; continue; }
      p.life += 1;
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.22;
      p.vx *= 0.985;
      p.rot += p.vr;
      const t = p.life / p.max;
      if (t >= 1) { particles.splice(k, 1); continue; }
      ctx.save();
      ctx.globalAlpha = 1 - t * t;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      const s = p.size * (1 - t * 0.5);
      ctx.fillRect(-s / 2, -s / 2, s, s);
      ctx.restore();
    }
    fxRaf = particles.length ? requestAnimationFrame(tickFx) : 0;
  }

  // ---------- game flow

  /** The daily streak the stats will show once this daily is recorded. */
  function streakAfter(value) {
    const r = { mode: 'daily', won: true, value, better: 'high', daily: dailyKey };
    return Gamebox.currentDailyStreak(Gamebox.applyResult(Gamebox.loadStats(), r).stats, dailyKey);
  }

  /** No room left: record the game at once, so a quick reload cannot lose it. */
  function finish() {
    if (!ended) {
      ended = true;
      prev = null;
      let r;
      if (mode === 'daily') {
        const text = shareText(Gamebox.dayNumber(dailyKey), state.score, streakAfter(state.score));
        // A finished daily counts as played and keeps the streak going.
        r = Gamebox.record({ mode: 'daily', won: true, value: state.score, daily: dailyKey, text });
        ending = { text };
      } else {
        r = Gamebox.record({ mode: 'free', won: false, value: state.score });
        ending = {};
      }
      Object.assign(ending, { score: state.score, moves: state.moves, best: r.best, newBest: r.newBest });
      storedBest = Gamebox.best(mode) || 0;
      saveGame();
      renderStats();
      Gamebox.sound('lose');
    }
  }

  /** Grey the board, then show the card. */
  function gameOver() {
    finish();
    els.board.classList.add('over');
    cellEls.forEach((el, i) => el.style.setProperty('--w', `${(Math.floor(i / SIZE) + (i % SIZE)) * 35}ms`));
    els.status.textContent = 'No room left for any piece.';
    showResult();
  }

  function showResult() {
    const e = ending;
    const daily = mode === 'daily';
    if (hideResult) hideResult();
    hideResult = Gamebox.showResult(resultEl, {
      title: 'Out of room!',
      lines: [
        `${e.score} points · ${e.moves} pieces placed`,
        e.newBest || e.best === e.score ? null : `Best ${e.best}`,
        daily ? `Daily #${Gamebox.dayNumber(dailyKey)} is done. A new one comes tomorrow.` : null,
      ],
      newBest: e.newBest,
      newBestText: '★ New best score!',
      share: daily ? e.text : null,
      actions: daily
        ? [{ label: 'Free play', primary: true, onClick: () => setMode('free') }]
        : [{ label: 'New game', primary: true, onClick: () => start(null) }],
      delay: reduceMotion ? 200 : 900,
    });
  }

  /** Show a game: a fresh one (saved = null) or a saved one. */
  function start(saved, opts = {}) {
    clearTimeout(overTimer);
    cancelKeyboard();
    clearGhost();
    if (hideResult) hideResult();
    hideResult = null;
    state = saved || newGame(rngFor(null));
    prev = opts.prev || null;
    ended = !!opts.ended;
    ending = opts.ending || null;
    storedBest = Gamebox.best(mode) || 0;
    shownScore = state.score;
    els.score.textContent = String(state.score);
    els.board.classList.remove('over');
    els.status.textContent = '';
    renderBoard();
    renderStats();
    renderTray(!saved);
    if (!saved) saveGame();
    if (state.over) gameOver();
  }

  function undo() {
    if (!prev || ended || state.over || state.undoUsed || drag) return;
    clearTimeout(overTimer);
    cancelKeyboard();
    clearGhost();
    state = Object.assign({}, prev, { undoUsed: true });
    prev = null;
    shownScore = state.score;
    els.score.textContent = String(state.score);
    renderBoard();
    renderStats();
    renderTray(false);
    saveGame();
    Gamebox.sound('tap');
    els.status.textContent = 'Last piece taken back. That was your one undo.';
  }

  function loadFree() {
    const saved = store.get('game');
    const s = saved && saved.state;
    if (isValidState(s) && canPlaceAny(s.board, s.tray)) start(s, { prev: isValidState(saved.prev) ? saved.prev : null });
    else start(null);
  }

  /** Today's daily: the same trays for everyone, one game a day. */
  function loadDaily() {
    dailyKey = Gamebox.today();
    dailySeed = Gamebox.dailySeed('blocks', dailyKey);
    const saved = store.get('daily');
    if (saved && saved.date === dailyKey && saved.state) {
      start(saved.state, { prev: saved.prev, ended: saved.done, ending: saved.ending });
    } else {
      start(null);
    }
  }

  /** A started free-play game the player walks away from still counts. */
  function abandon() {
    if (mode !== 'free' || ended || !state.moves) return;
    Gamebox.record({ mode: 'free', won: false, value: state.score });
    ended = true;
    store.remove('game');
  }

  async function requestNewGame() {
    if (mode === 'daily') return;
    if (state.moves && !ended && !state.over) {
      const ok = await Gamebox.confirm({ title: 'Start a new game?', message: 'Your current game will be lost.', ok: 'New game' });
      if (!ok) return;
    }
    abandon();
    start(null);
  }

  function setMode(m) {
    mode = m;
    store.set('mode', m);
    for (const t of els.tabs) t.setAttribute('aria-pressed', String(t.dataset.mode === m));
    els.newGame.hidden = m === 'daily';
    els.name.hidden = m !== 'daily';
    els.name.textContent = `Daily #${Gamebox.dayNumber()}`;
    if (m === 'daily') loadDaily(); else loadFree();
  }

  function init() {
    buildBoard();
    els.newGame.addEventListener('click', requestNewGame);
    els.undo.addEventListener('click', undo);
    for (const t of els.tabs) t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); });
    window.addEventListener('resize', () => {
      fxCtx = null;
      if (state) renderTray(false);
    });
    // A new day while the finished (or untouched) daily is open: deal the new one.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || mode !== 'daily') return;
      if (Gamebox.today() !== dailyKey && (ended || !state.moves)) setMode('daily');
    });
    const wanted = Gamebox.param('mode');
    setMode(wanted === 'daily' || wanted === 'free' ? wanted : store.get('mode') === 'daily' ? 'daily' : 'free');
  }

  init();
})();
