/* Lanterns — rules, solver, generator and browser UI.
 *
 * A square grid of white cells and black walls; some walls carry a number 0-4.
 * Place lanterns in white cells so that every white cell is lit (a lantern
 * lights its row and column up to the next wall), no lantern shines on
 * another, and every numbered wall touches exactly that many lanterns.
 *
 * Cells are numbered row by row, i = r * n + c. A puzzle's `cells[i]` is
 * WHITE (-2), WALL (-1, no number) or the wall's number 0-4. The player's
 * `marks[i]` are EMPTY (0), LANTERN (1) or DOT (2, "no lantern here").
 */
(function () {
  'use strict';

  const WHITE = -2;
  const WALL = -1;
  const EMPTY = 0;
  const LANTERN = 1;
  const DOT = 2;

  // Difficulty: board size and how much logic the solve may take.
  // depth 0: direct rules only; depth 1: also "if a lantern went here, it would break".
  // rounds / steps: the least depth-1 work a puzzle must need (see grade()), zeros:
  // the most 0 walls; the generator keeps the best of `tries` puzzles if none fits.
  const LEVELS = {
    easy: { n: 7, depth: 0, walls: 0.2, rounds: 0, steps: 0, tries: 1 },
    medium: { n: 10, depth: 1, walls: 0.2, rounds: 1, steps: 2, zeros: 3, tries: 6 },
    hard: { n: 14, depth: 1, walls: 0.21, rounds: 2, steps: 12, zeros: 4, tries: 6 },
  };
  const DAILY_LEVEL = 'medium';

  // Solver cell states.
  const UNKNOWN = 0;
  const LAMP = 1;
  const NOLAMP = 2;

  /** Deterministic PRNG (mulberry32), the same as Gamebox.rng, so tests need no browser. */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(a, rand) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  const isWall = (v) => v !== WHITE;

  /**
   * Precomputed neighbourhoods of a board: for each white cell the white cells
   * it sees along its row (`row`) and column (`col`), and for each numbered
   * wall its white orthogonal neighbours.
   */
  function geometry(n, cells) {
    const row = [];
    const col = [];
    const vis = [];
    const adj = [];
    for (let i = 0; i < n * n; i++) {
      row.push(null); col.push(null); vis.push(null); adj.push(null);
      const r = Math.floor(i / n);
      const c = i % n;
      if (isWall(cells[i])) {
        const a = [];
        if (r > 0 && !isWall(cells[i - n])) a.push(i - n);
        if (r < n - 1 && !isWall(cells[i + n])) a.push(i + n);
        if (c > 0 && !isWall(cells[i - 1])) a.push(i - 1);
        if (c < n - 1 && !isWall(cells[i + 1])) a.push(i + 1);
        adj[i] = a;
        continue;
      }
      const h = [];
      const v = [];
      for (let k = c - 1; k >= 0 && !isWall(cells[r * n + k]); k--) h.push(r * n + k);
      for (let k = c + 1; k < n && !isWall(cells[r * n + k]); k++) h.push(r * n + k);
      for (let k = r - 1; k >= 0 && !isWall(cells[k * n + c]); k--) v.push(k * n + c);
      for (let k = r + 1; k < n && !isWall(cells[k * n + c]); k++) v.push(k * n + c);
      row[i] = h;
      col[i] = v;
      vis[i] = h.concat(v);
    }
    const whites = [];
    const numbered = [];
    for (let i = 0; i < n * n; i++) {
      if (!isWall(cells[i])) whites.push(i);
      else if (cells[i] >= 0) numbered.push(i);
    }
    return { n, cells, row, col, vis, adj, whites, numbered };
  }

  // ---------------------------------------------------------------- rules

  /**
   * Everything the board shows about a set of marks:
   *   litH / litV: cell lit along its row / column (a lantern's own cell is both),
   *   conflicts: lanterns that shine on another lantern,
   *   walls: { [i]: 'ok' | 'under' | 'over' } for numbered walls,
   *   unlit: white cells still dark, lanterns: lanterns placed,
   *   solved: every rule holds.
   */
  function check(puzzle, marks, geo = geometry(puzzle.n, puzzle.cells)) {
    const total = puzzle.n * puzzle.n;
    const litH = new Array(total).fill(false);
    const litV = new Array(total).fill(false);
    const conflicts = new Set();
    let lanterns = 0;
    for (const i of geo.whites) {
      if (marks[i] !== LANTERN) continue;
      lanterns++;
      litH[i] = litV[i] = true;
      for (const j of geo.row[i]) {
        litH[j] = true;
        if (marks[j] === LANTERN) conflicts.add(i);
      }
      for (const j of geo.col[i]) {
        litV[j] = true;
        if (marks[j] === LANTERN) conflicts.add(i);
      }
    }
    const walls = {};
    let wallsOk = true;
    for (const w of geo.numbered) {
      const k = geo.adj[w].filter((j) => marks[j] === LANTERN).length;
      const want = puzzle.cells[w];
      walls[w] = k === want ? 'ok' : k > want ? 'over' : 'under';
      if (k !== want) wallsOk = false;
    }
    let unlit = 0;
    for (const i of geo.whites) if (!litH[i] && !litV[i]) unlit++;
    return { litH, litV, conflicts, walls, unlit, lanterns, solved: unlit === 0 && conflicts.size === 0 && wallsOk };
  }

  // ---------------------------------------------------------------- solver

  /**
   * Solver state: st[i] per cell (UNKNOWN / LAMP / NOLAMP; walls stay UNKNOWN
   * and are never looked at) and lit[i], the number of lamps lighting i.
   * Invariant: an UNKNOWN cell is never lit, since a lamp turns every cell it
   * sees into NOLAMP.
   */
  function newState(geo) {
    return { st: new Int8Array(geo.n * geo.n), lit: new Int16Array(geo.n * geo.n) };
  }

  function copyState(s) {
    return { st: s.st.slice(), lit: s.lit.slice() };
  }

  /** Put a lamp on an UNKNOWN cell. False if it would shine on another lamp. */
  function setLamp(geo, s, i) {
    s.st[i] = LAMP;
    s.lit[i]++;
    for (const j of geo.vis[i]) {
      if (s.st[j] === LAMP) return false;
      s.st[j] = NOLAMP;
      s.lit[j]++;
    }
    return true;
  }

  /**
   * Apply the direct rules until nothing changes: numbered walls that are full
   * or can only just be filled, and dark cells with a single cell left that
   * could light them. False on a contradiction.
   */
  function propagate(geo, s) {
    const { st, lit } = s;
    let changed = true;
    while (changed) {
      changed = false;
      for (const w of geo.numbered) {
        const want = geo.cells[w];
        if (want < 0) continue; // a number the generator has just taken away
        let lamps = 0;
        let open = 0;
        for (const j of geo.adj[w]) {
          if (st[j] === LAMP) lamps++;
          else if (st[j] === UNKNOWN) open++;
        }
        if (lamps > want || lamps + open < want) return false;
        if (!open) continue;
        if (lamps === want) {
          for (const j of geo.adj[w]) if (st[j] === UNKNOWN) st[j] = NOLAMP;
          changed = true;
        } else if (lamps + open === want) {
          for (const j of geo.adj[w]) if (st[j] === UNKNOWN && !setLamp(geo, s, j)) return false;
          changed = true;
        }
      }
      for (const i of geo.whites) {
        if (lit[i]) continue;
        let only = -1;
        let count = 0;
        if (st[i] === UNKNOWN) { only = i; count = 1; }
        for (const j of geo.vis[i]) {
          if (st[j] === UNKNOWN) { only = j; if (++count > 1) break; }
        }
        if (count === 0) return false;
        if (count === 1) {
          if (!setLamp(geo, s, only)) return false;
          changed = true;
        }
      }
    }
    return true;
  }

  function complete(geo, s) {
    for (const i of geo.whites) if (!s.lit[i]) return false;
    return true;
  }

  /**
   * Solve by logic alone, without guessing. depth 0 uses the direct rules;
   * depth 1 also tries each open cell both ways and keeps what does not break.
   * Returns the state (complete or stuck), or null on a contradiction.
   */
  function deduce(geo, s, depth) {
    if (!propagate(geo, s)) return null;
    if (depth < 1) return s;
    let progress = true;
    while (progress && !complete(geo, s)) {
      progress = false;
      for (const i of geo.whites) {
        if (s.st[i] !== UNKNOWN) continue;
        const a = copyState(s);
        if (!setLamp(geo, a, i) || !propagate(geo, a)) {
          s.st[i] = NOLAMP;
        } else {
          const b = copyState(s);
          b.st[i] = NOLAMP;
          if (propagate(geo, b)) continue;
          if (!setLamp(geo, s, i)) return null;
        }
        if (!propagate(geo, s)) return null;
        progress = true;
      }
    }
    return s;
  }

  /**
   * Count solutions up to `limit` by propagation and backtracking on the dark
   * cell with the fewest ways to be lit. Calls onSolution(st) for each.
   */
  function countSolutions(geo, s, limit = 2, onSolution = null) {
    if (!propagate(geo, s)) return 0;
    let best = -1;
    let bestCount = Infinity;
    for (const i of geo.whites) {
      if (s.lit[i]) continue;
      let count = s.st[i] === UNKNOWN ? 1 : 0;
      for (const j of geo.vis[i]) if (s.st[j] === UNKNOWN) count++;
      if (count < bestCount) { best = i; bestCount = count; if (count <= 2) break; }
    }
    if (best < 0) {
      if (onSolution) onSolution(s.st);
      return 1;
    }
    // Either the first open candidate holds the lamp, or it stays dark.
    const j = s.st[best] === UNKNOWN ? best : geo.vis[best].find((k) => s.st[k] === UNKNOWN);
    const t = copyState(s);
    let found = setLamp(geo, t, j) ? countSolutions(geo, t, limit, onSolution) : 0;
    if (found >= limit) return found;
    s.st[j] = NOLAMP;
    found += countSolutions(geo, s, limit - found, onSolution);
    return found;
  }

  /** All solutions up to `limit`, as arrays of lantern cell indices. */
  function solve(puzzle, limit = 2) {
    const geo = geometry(puzzle.n, puzzle.cells);
    const out = [];
    countSolutions(geo, newState(geo), limit, (st) => {
      const lamps = [];
      for (const i of geo.whites) if (st[i] === LAMP) lamps.push(i);
      out.push(lamps);
    });
    return out;
  }

  /** True if logic up to `depth` solves the puzzle with no guessing. */
  function solvableBy(puzzle, depth, geo = geometry(puzzle.n, puzzle.cells)) {
    const s = deduce(geo, newState(geo), depth);
    return !!s && complete(geo, s);
  }

  // ---------------------------------------------------------------- generator

  /** Walls placed in pairs, point-symmetric about the centre. */
  function wallPattern(n, density, rand) {
    const cells = new Array(n * n).fill(WHITE);
    const total = n * n;
    for (let i = 0; i < Math.ceil(total / 2); i++) {
      if (rand() < density) {
        cells[i] = WALL;
        cells[total - 1 - i] = WALL;
      }
    }
    // A white cell boxed in on all sides is a free lantern; open one side.
    for (let i = 0; i < total; i++) {
      if (isWall(cells[i])) continue;
      const r = Math.floor(i / n);
      const c = i % n;
      const nb = [];
      if (r > 0) nb.push(i - n);
      if (r < n - 1) nb.push(i + n);
      if (c > 0) nb.push(i - 1);
      if (c < n - 1) nb.push(i + 1);
      if (nb.every((j) => isWall(cells[j]))) {
        const j = nb[Math.floor(rand() * nb.length)];
        cells[j] = WHITE;
        cells[total - 1 - j] = WHITE;
      }
    }
    return cells;
  }

  /** Light every cell: pick a dark cell, put a lantern on it or on a dark cell it sees. */
  function placeLanterns(geo, rand) {
    const lamps = new Array(geo.n * geo.n).fill(false);
    const lit = new Array(geo.n * geo.n).fill(false);
    const order = shuffle(geo.whites.slice(), rand);
    for (const u of order) {
      if (lit[u]) continue;
      const options = [u, ...geo.vis[u]].filter((j) => !lit[j]);
      const j = options[Math.floor(rand() * options.length)];
      lamps[j] = true;
      lit[j] = true;
      for (const k of geo.vis[j]) lit[k] = true;
    }
    return lamps;
  }

  /**
   * How much depth-1 logic a puzzle needs, or null if logic up to depth 1
   * cannot solve it. Each time the direct rules get stuck:
   *   steps counts one probe ("a lantern here would break", or "no lantern
   *   here would break") applied before the direct rules go on;
   *   rounds counts the stalls when every probe found at once is applied.
   * So steps is how often the player must reason a step deeper, rounds how
   * many layers of such reasoning stack on each other. Counting stops at
   * `enough` ({ rounds, steps }), when given, to save time.
   */
  function grade(puzzle, enough = { rounds: Infinity, steps: Infinity }) {
    const geo = geometry(puzzle.n, puzzle.cells);
    const probe = (s, i) => {
      const a = copyState(s);
      if (!setLamp(geo, a, i) || !propagate(geo, a)) return NOLAMP;
      const b = copyState(s);
      b.st[i] = NOLAMP;
      return propagate(geo, b) ? UNKNOWN : LAMP;
    };
    const apply = (s, i, v) => (v === LAMP ? setLamp(geo, s, i) : ((s.st[i] = NOLAMP), true));
    // Steps: one probe at a time.
    let s = newState(geo);
    if (!propagate(geo, s)) return null;
    let steps = 0;
    while (steps < enough.steps && !complete(geo, s)) {
      let done = false;
      for (const i of geo.whites) {
        if (s.st[i] !== UNKNOWN) continue;
        const v = probe(s, i);
        if (v === UNKNOWN) continue;
        if (!apply(s, i, v) || !propagate(geo, s)) return null;
        steps++;
        done = true;
        break;
      }
      if (!done) return null;
    }
    // Rounds: every probe of a stall at once.
    s = newState(geo);
    propagate(geo, s);
    let rounds = 0;
    while (rounds < enough.rounds && !complete(geo, s)) {
      const found = [];
      for (const i of geo.whites) {
        if (s.st[i] !== UNKNOWN) continue;
        const v = probe(s, i);
        if (v !== UNKNOWN) found.push([i, v]);
      }
      for (const [i, v] of found) if (s.st[i] === UNKNOWN && !apply(s, i, v)) return null;
      if (!propagate(geo, s)) return null;
      rounds++;
    }
    return { rounds, steps };
  }

  /**
   * One candidate puzzle (cells only), or null if this wall and lantern layout
   * has no logical solve. Numbers are removed one by one as long as logic up
   * to `depth` still solves the board, so the solution is unique. The 0s go
   * first: they are the cheapest clues, and a board full of them is dull.
   */
  function candidate(n, level, depth, walls, rand) {
    const cells = wallPattern(n, walls, rand);
    const geo = geometry(n, cells);
    const lamps = placeLanterns(geo, rand);
    for (let i = 0; i < n * n; i++) {
      if (!isWall(cells[i]) || !geo.adj[i].length) continue;
      cells[i] = geo.adj[i].filter((j) => lamps[j]).length;
    }
    const puzzle = { n, level, cells };
    // Taking numbers away keeps the walls, so one geometry serves every check.
    const numbered = geometry(n, cells);
    if (!solvableBy(puzzle, depth, numbered)) return null;
    const order = shuffle(numbered.numbered.slice(), rand);
    const zeros = order.filter((w) => cells[w] === 0);
    for (const w of zeros.concat(order.filter((w) => cells[w] !== 0))) {
      const v = cells[w];
      cells[w] = WALL;
      if (!solvableBy(puzzle, depth, numbered)) cells[w] = v;
    }
    return puzzle;
  }

  /**
   * A new puzzle: { n, level, cells, solution } where solution[i] is true for
   * the lanterns. Takes the first candidate that needs the level's depth-1
   * work and has few 0s (see LEVELS), else the best of `tries` candidates.
   */
  function generate(level, seed) {
    const L = LEVELS[level] || LEVELS.medium;
    const rand = rng(seed);
    const n = L.n;
    let best = null;
    let bestScore = -1;
    let found = 0;
    for (let attempt = 0; attempt < 200 && found < L.tries; attempt++) {
      // Wide open boards often have no logical solve; add walls if tries keep failing.
      const puzzle = candidate(n, level, L.depth, L.walls + Math.floor(attempt / 10) * 0.01, rand);
      if (!puzzle) continue;
      found++;
      if (L.depth < 1) { best = puzzle; break; }
      const g = grade(puzzle, L);
      const zeros = puzzle.cells.filter((v) => v === 0).length;
      if (!g) continue;
      const score = Math.min(g.rounds, L.rounds) * 1000 + Math.min(g.steps, L.steps) * 10 - Math.max(0, zeros - L.zeros) * 5;
      if (score > bestScore) { best = puzzle; bestScore = score; }
      if (g.rounds >= L.rounds && g.steps >= L.steps && zeros <= L.zeros) break;
    }
    if (!best) throw new Error('lanterns: no puzzle found');
    const { cells } = best;
    const geo = geometry(n, cells);
    // The logic solve lands on the one solution; read it back.
    const s = deduce(geo, newState(geo), L.depth);
    const solution = new Array(n * n).fill(false);
    for (const i of geo.whites) solution[i] = s.st[i] === LAMP;
    return { n, level, cells: cells.slice(), solution };
  }

  // ---------------------------------------------------------------- moves and hints

  /** The next mark when a cell is tapped: empty -> lantern -> dot -> empty. */
  function cycle(mark) {
    return mark === EMPTY ? LANTERN : mark === LANTERN ? DOT : EMPTY;
  }

  /**
   * One step towards the solution, or null when solved: { i, mark, fix }.
   * Mistakes come first (a wrong lantern, or a dot where a lantern belongs);
   * otherwise a lantern that follows from what is on the board, if any.
   */
  function hint(puzzle, marks) {
    const { n, cells, solution } = puzzle;
    const geo = geometry(n, cells);
    for (const i of geo.whites) if (marks[i] === LANTERN && !solution[i]) return { i, mark: EMPTY, fix: true };
    for (const i of geo.whites) if (marks[i] === DOT && solution[i]) return { i, mark: LANTERN, fix: true };
    const missing = geo.whites.filter((i) => solution[i] && marks[i] !== LANTERN);
    if (!missing.length) return null;
    // Start from the player's (correct) lanterns and dots and see what follows.
    const s = newState(geo);
    for (const i of geo.whites) if (marks[i] === LANTERN) setLamp(geo, s, i);
    for (const i of geo.whites) if (marks[i] === DOT && s.st[i] === UNKNOWN) s.st[i] = NOLAMP;
    for (const depth of [0, 1]) {
      const t = deduce(geo, copyState(s), depth);
      if (!t) break;
      const forced = missing.find((i) => t.st[i] === LAMP);
      if (forced !== undefined) return { i: forced, mark: LANTERN, fix: false };
    }
    return { i: missing[0], mark: LANTERN, fix: false };
  }

  /** A saved puzzle that is safe to load, or null. */
  function validPuzzle(p) {
    if (!p || !LEVELS[p.level] || p.n !== LEVELS[p.level].n) return null;
    const total = p.n * p.n;
    if (!Array.isArray(p.cells) || p.cells.length !== total) return null;
    if (!p.cells.every((v) => Number.isInteger(v) && v >= WHITE && v <= 4)) return null;
    if (!Array.isArray(p.solution) || p.solution.length !== total) return null;
    const puzzle = { n: p.n, level: p.level, cells: p.cells.slice(), solution: p.solution.map(Boolean) };
    const marks = puzzle.solution.map((b) => (b ? LANTERN : EMPTY));
    return check(puzzle, marks).solved ? puzzle : null;
  }

  function validMarks(puzzle, marks) {
    if (!Array.isArray(marks) || marks.length !== puzzle.cells.length) return null;
    return marks.map((m, i) => (isWall(puzzle.cells[i]) || ![EMPTY, LANTERN, DOT].includes(m) ? EMPTY : m));
  }

  /**
   * Saved undo steps that are safe to replay, or null if any is broken. A step
   * is { i, prev } for one cell, or { marks } for a whole board (Restart).
   */
  function validHistory(puzzle, history) {
    if (!Array.isArray(history)) return null;
    const total = puzzle.cells.length;
    const ok = history.every((h) => {
      if (!h || typeof h !== 'object') return false;
      if ('marks' in h) {
        const m = validMarks(puzzle, h.marks);
        return !!m && m.every((v, i) => v === h.marks[i]);
      }
      return Number.isInteger(h.i) && h.i >= 0 && h.i < total && !isWall(puzzle.cells[h.i]) && [EMPTY, LANTERN, DOT].includes(h.prev);
    });
    return ok ? history.map((h) => ('marks' in h ? { marks: h.marks.slice() } : { i: h.i, prev: h.prev })) : null;
  }

  const Lanterns = {
    WHITE, WALL, EMPTY, LANTERN, DOT, LEVELS, DAILY_LEVEL,
    rng, geometry, check, solve, solvableBy, grade, generate, cycle, hint, validPuzzle, validMarks, validHistory,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Lanterns;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const LONG_PRESS_MS = 450;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const LEVEL_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

  const store = Gamebox.init({
    id: 'lanterns',
    title: 'Lanterns',
    metric: { label: 'Best time', better: 'low', format: Gamebox.formatTime },
    modes: (id) => (id === 'daily' ? 'Daily' : `${LEVEL_NAMES[id] || id} · ${LEVELS[id] ? LEVELS[id].n : '?'} × ${LEVELS[id] ? LEVELS[id].n : '?'}`),
    daily: true,
  });

  const $ = (id) => document.getElementById(id);
  const els = {
    board: $('board'),
    result: $('result'),
    level: $('level'),
    levelLabel: $('level-label'),
    newGame: $('new-game'),
    undo: $('undo'),
    restart: $('restart'),
    hint: $('hint'),
    dotMode: $('dot-mode'),
    name: $('name'),
    time: $('time'),
    dark: $('dark'),
    best: $('best'),
    bestStat: $('best-stat'),
    status: $('status'),
    tabs: [...document.querySelectorAll('.tab')],
  };

  let mode = 'practice'; // 'daily' | 'practice'
  let dailyDate = null;
  // game: { puzzle, marks, moves, status: 'playing' | 'won' }
  let game = null;
  let geo = null;
  let history = [];      // undo steps: { i, prev } for one cell, { marks } for Restart
  let hints = 0;
  let pendingHint = null; // a hint shown but not applied yet: { i, mark, fix }
  let cellEls = [];
  let focus = 0;
  let dotMode = false;
  let pressTimer = null;
  let longPressed = false;
  let hideResult = () => {};
  const timer = Gamebox.timer(renderTime);

  // ---------- storage

  function persist() {
    if (!game) return;
    const data = { ...game, secs: Math.floor(timer.seconds()), history: history.slice(-200), hints };
    if (mode === 'daily') store.set('daily', { ...data, date: dailyDate });
    else store.set('game', data);
  }

  function fromSave(s) {
    const puzzle = s && validPuzzle(s.puzzle);
    const marks = puzzle && validMarks(puzzle, s.marks);
    if (!marks) return null;
    const g = { puzzle, marks, moves: Number(s.moves) || 0, status: 'playing' };
    if (check(puzzle, marks).solved) g.status = 'won';
    return g;
  }

  /** The saved undo steps, or none if any of them is broken (the board itself still loads). */
  function historyFromSave(s, g) {
    return validHistory(g.puzzle, s.history) || [];
  }

  function started() {
    return game && game.status === 'playing' && game.moves > 0;
  }

  // ---------- board

  function el(name, attrs, parent) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (parent) parent.appendChild(node);
    return node;
  }

  // A paper lantern: glow, hanger, caps, a round ribbed body and a tassel.
  function lanternSvg() {
    const svg = el('svg', { viewBox: '0 0 100 100', class: 'lantern', 'aria-hidden': 'true' });
    el('circle', { cx: 50, cy: 52, r: 48, class: 'glow', fill: 'url(#lt-glow)' }, svg);
    el('path', { d: 'M44 20 Q50 9 56 20', class: 'hanger' }, svg);
    el('rect', { x: 36, y: 21, width: 28, height: 8, rx: 3, class: 'cap' }, svg);
    el('ellipse', { cx: 50, cy: 51, rx: 27, ry: 24, class: 'body' }, svg);
    el('path', { d: 'M50 27 V75 M38 29 Q30 51 38 73 M62 29 Q70 51 62 73', class: 'rib' }, svg);
    el('rect', { x: 39, y: 73, width: 22, height: 7, rx: 3, class: 'cap' }, svg);
    el('path', { d: 'M50 80 V91', class: 'tassel' }, svg);
    return svg;
  }

  function build() {
    const { n, cells } = game.puzzle;
    geo = geometry(n, cells);
    els.board.innerHTML = '';
    els.board.style.setProperty('--n', n);
    els.board.classList.remove('won');
    cellEls = [];
    focus = Math.min(focus, n * n - 1);
    for (let i = 0; i < n * n; i++) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cell';
      cell.dataset.i = i;
      cell.tabIndex = i === focus ? 0 : -1;
      if (isWall(cells[i])) {
        cell.classList.add('wall');
        if (cells[i] >= 0) {
          cell.classList.add('numbered');
          const num = document.createElement('span');
          num.className = 'num';
          num.textContent = cells[i];
          cell.appendChild(num);
        }
      } else {
        cell.appendChild(lanternSvg());
        // Wave delay for the win animation: by distance from the top left.
        cell.style.setProperty('--wave', `${(Math.floor(i / n) + (i % n)) * 35}ms`);
      }
      els.board.appendChild(cell);
      cellEls.push(cell);
    }
    hideResult();
    els.result.hidden = true;
  }

  function cellLabel(i, r) {
    const { n, cells } = game.puzzle;
    const where = `row ${Math.floor(i / n) + 1}, column ${(i % n) + 1}`;
    if (isWall(cells[i])) {
      if (cells[i] < 0) return `Wall, ${where}`;
      const state = { ok: 'satisfied', over: 'too many lanterns', under: 'needs more' }[r.walls[i]];
      return `Wall ${cells[i]}, ${state}, ${where}`;
    }
    const m = game.marks[i];
    const what = m === LANTERN ? (r.conflicts.has(i) ? 'lantern, clashes' : 'lantern') : m === DOT ? 'dot' : 'empty';
    return `${what}, ${r.litH[i] || r.litV[i] ? 'lit' : 'dark'}, ${where}`;
  }

  function render() {
    const r = check(game.puzzle, game.marks, geo);
    for (let i = 0; i < cellEls.length; i++) {
      const cell = cellEls[i];
      if (isWall(game.puzzle.cells[i])) {
        if (game.puzzle.cells[i] >= 0) {
          // A 0 is satisfied before any move, so it never glows; it only turns red.
          cell.classList.toggle('ok', r.walls[i] === 'ok' && game.puzzle.cells[i] > 0);
          cell.classList.toggle('over', r.walls[i] === 'over');
        }
      } else {
        const m = game.marks[i];
        cell.classList.toggle('lit-h', r.litH[i]);
        cell.classList.toggle('lit-v', r.litV[i]);
        cell.classList.toggle('has-lantern', m === LANTERN);
        cell.classList.toggle('dot', m === DOT);
        cell.classList.toggle('clash', r.conflicts.has(i));
      }
      cell.classList.toggle('hint-target', !!pendingHint && pendingHint.i === i);
      cell.setAttribute('aria-label', cellLabel(i, r));
    }
    els.dark.textContent = r.unlit;
    els.name.textContent = mode === 'daily'
      ? `Daily #${Gamebox.dayNumber(dailyDate)}`
      : `${LEVEL_NAMES[game.puzzle.level]} ${game.puzzle.n}×${game.puzzle.n}`;
    renderTime();
    const best = mode === 'daily' ? null : Gamebox.best(game.puzzle.level);
    els.bestStat.hidden = best == null;
    if (best != null) els.best.textContent = Gamebox.formatTime(best);
    els.dotMode.setAttribute('aria-pressed', String(dotMode));
    const playing = game.status === 'playing';
    els.undo.disabled = !playing || !history.length;
    els.hint.disabled = !playing;
    els.restart.disabled = !playing || game.marks.every((m) => m === EMPTY);
    els.status.classList.toggle('hinting', !!pendingHint);
    return r;
  }

  function renderTime() {
    els.time.textContent = Gamebox.formatTime(timer.seconds());
  }

  function setStatus(text) {
    els.status.textContent = text;
  }

  // ---------- moves

  function badness(r) {
    return r.conflicts.size + Object.values(r.walls).filter((w) => w === 'over').length;
  }

  /** Set cell i to `mark` as one undoable move. */
  function mark(i, next, { hinted = false } = {}) {
    if (game.status !== 'playing' || isWall(game.puzzle.cells[i])) return;
    const prev = game.marks[i];
    if (prev === next) return;
    if (!timer.running) timer.start();
    const before = badness(check(game.puzzle, game.marks, geo));
    game.marks = game.marks.slice();
    game.marks[i] = next;
    game.moves++;
    history.push({ i, prev });
    pendingHint = null;
    setStatus('');
    const r = render();
    if (r.solved) { finish(); return; }
    if (!hinted) {
      if (badness(r) > before) Gamebox.sound('error');
      else Gamebox.sound(next === LANTERN ? 'place' : next === DOT ? 'tap' : 'move');
    }
    persist();
  }

  function tap(i) {
    const m = game.marks[i];
    if (dotMode) mark(i, m === DOT ? EMPTY : DOT);
    else mark(i, cycle(m));
  }

  function undo() {
    if (game.status !== 'playing' || !history.length) return;
    const step = history.pop();
    if (step.marks) {
      game.marks = step.marks.slice();
    } else {
      game.marks = game.marks.slice();
      game.marks[step.i] = step.prev;
    }
    pendingHint = null;
    setStatus('');
    Gamebox.sound('move');
    render();
    persist();
  }

  /** Clear the board as one undoable step; the clock keeps running. */
  function restart() {
    if (game.status !== 'playing' || game.marks.every((m) => m === EMPTY)) return;
    history.push({ marks: game.marks.slice() });
    game.marks = game.marks.map(() => EMPTY);
    game.moves++;
    pendingHint = null;
    setStatus('Board cleared. Undo brings it back.');
    Gamebox.sound('clear');
    render();
    persist();
  }

  /**
   * Two steps: the first press marks the cell and says why; pressing Hint
   * again makes the move. Only an applied hint counts against a best time.
   */
  function giveHint() {
    if (game.status !== 'playing') return;
    if (pendingHint) {
      const h = pendingHint;
      hints++;
      const cell = cellEls[h.i];
      cell.classList.remove('hinted');
      void cell.offsetWidth;
      cell.classList.add('hinted');
      Gamebox.sound('pop');
      mark(h.i, h.mark, { hinted: true });
      return;
    }
    const h = hint(game.puzzle, game.marks);
    if (!h) return;
    pendingHint = h;
    if (focus !== h.i) setFocus(h.i, false);
    setStatus(`${h.fix
      ? (h.mark === EMPTY ? 'This lantern does not belong here.' : 'A lantern belongs under this dot.')
      : 'This cell needs a lantern.'} Press Hint again to ${h.mark === EMPTY ? 'remove it' : 'place it'}.`);
    Gamebox.sound('tap');
    render();
  }

  // ---------- the end

  function shareText(secs, streak) {
    return `Lanterns #${Gamebox.dayNumber(dailyDate)} 🏮 ${Gamebox.formatTime(secs)}${hints ? ' 💡' : ''}${streak ? ` 🔥${streak}` : ''}`;
  }

  function finish() {
    timer.stop();
    game.status = 'won';
    const secs = Math.floor(timer.seconds());
    const daily = mode === 'daily';
    const rec = Gamebox.record({
      mode: daily ? 'daily' : game.puzzle.level,
      won: true,
      value: secs,
      daily,
      text: daily ? (info) => shareText(secs, info.dailyStreak) : null,
      noBest: hints > 0,
    });
    history = [];
    setStatus('');
    persist();
    els.board.classList.add('won');
    Gamebox.sound('win');
    render();
    const n = game.puzzle.n;
    showEnd(rec, Gamebox.reducedMotion ? 0 : (2 * n - 2) * 35 + 900);
  }

  /** The result card; `rec` is the record() result, or null when shown again after a reload. */
  function showEnd(rec, delay = 0) {
    const secs = Math.floor(timer.seconds());
    const daily = mode === 'daily';
    const lines = [`Solved in ${Gamebox.formatTime(secs)}`];
    if (hints) lines.push(`${hints} hint${hints === 1 ? '' : 's'} used, so no best time`);
    if (daily) lines.push('A new puzzle arrives tomorrow.');
    const actions = daily
      ? [{ label: 'Play practice', primary: true, onClick: () => setMode('practice') }]
      : [{ label: 'New game', primary: true, onClick: () => newPractice() }];
    actions.push({ label: 'View board', onClick: () => hideResult() });
    const today = daily && Gamebox.dailyToday();
    hideResult = Gamebox.showResult(els.result, {
      badge: '🏮',
      title: 'All lit!',
      lines,
      newBest: !!(rec && rec.newBest),
      newBestText: 'New best time!',
      share: daily ? (rec && rec.text) || (today && today.text) || shareText(secs, 0) : null,
      actions,
      delay,
    });
  }

  // ---------- games and modes

  function load(g, h = [], secs = 0, usedHints = 0) {
    game = g;
    history = h;
    hints = usedHints;
    pendingHint = null;
    timer.reset(secs);
    setStatus('');
    build();
    if (game.status === 'won') els.board.classList.add('won');
    render();
  }

  function fresh(puzzle) {
    return { puzzle, marks: puzzle.cells.map(() => EMPTY), moves: 0, status: 'playing' };
  }

  function randomSeed() {
    return Math.floor(Math.random() * 4294967296);
  }

  async function newPractice() {
    if (mode === 'practice' && started()) {
      const ok = await Gamebox.confirm({ title: 'Start a new game?', message: 'Your current game will be lost.', ok: 'New game' });
      if (!ok) {
        els.level.value = game.puzzle.level;
        return;
      }
    }
    store.set('level', els.level.value);
    if (mode !== 'practice') {
      mode = 'practice';
      setTabs();
    }
    load(fresh(generate(els.level.value, randomSeed())));
    Gamebox.sound('deal');
    persist();
  }

  function loadDaily() {
    const today = Gamebox.today();
    dailyDate = today;
    const saved = store.get('daily');
    const g = saved && saved.date === today && fromSave(saved);
    if (g) {
      load(g, historyFromSave(saved, g), saved.secs || 0, saved.hints || 0);
      if (g.status === 'won') showEnd(null);
      return;
    }
    load(fresh(generate(DAILY_LEVEL, Gamebox.dailySeed('lanterns', today))));
    persist();
  }

  function loadPractice() {
    const saved = store.get('game');
    const g = saved && fromSave(saved);
    if (g && g.status === 'playing') {
      els.level.value = g.puzzle.level;
      load(g, historyFromSave(saved, g), saved.secs || 0, saved.hints || 0);
      return;
    }
    load(fresh(generate(els.level.value, randomSeed())));
    persist();
  }

  function setTabs() {
    store.set('mode', mode);
    for (const t of els.tabs) t.setAttribute('aria-pressed', String(t.dataset.mode === mode));
    els.levelLabel.hidden = mode === 'daily';
    els.newGame.hidden = mode === 'daily';
  }

  function setMode(m) {
    if (game) persist();
    mode = m;
    setTabs();
    if (m === 'daily') loadDaily(); else loadPractice();
  }

  function setFocus(i, move = true) {
    if (cellEls[focus]) cellEls[focus].tabIndex = -1;
    focus = i;
    cellEls[focus].tabIndex = 0;
    if (move) cellEls[focus].focus();
  }

  function cellIndex(target) {
    const cell = target.closest('.cell');
    return cell ? Number(cell.dataset.i) : -1;
  }

  // ---------- input

  els.board.addEventListener('click', (e) => {
    const i = cellIndex(e.target);
    if (i < 0) return;
    // The click that ends a long press must not also cycle the cell.
    if (longPressed) {
      longPressed = false;
      return;
    }
    if (focus !== i) setFocus(i);
    tap(i);
  });

  function toggleDot(i) {
    mark(i, game.marks[i] === DOT ? EMPTY : DOT);
  }

  els.board.addEventListener('contextmenu', (e) => {
    const i = cellIndex(e.target);
    if (i < 0) return;
    e.preventDefault();
    // Touch browsers also fire contextmenu on a long press, which already placed the dot.
    if (longPressed) return;
    toggleDot(i);
  });

  // Touch: a long press toggles a dot.
  els.board.addEventListener('pointerdown', (e) => {
    longPressed = false;
    const i = cellIndex(e.target);
    if (i < 0 || e.pointerType === 'mouse') return;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      longPressed = true;
      toggleDot(i);
    }, LONG_PRESS_MS);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    els.board.addEventListener(type, () => clearTimeout(pressTimer));
  }

  function moveFocus(key) {
    const n = game.puzzle.n;
    const r = Math.floor(focus / n);
    const c = focus % n;
    const [nr, nc] = {
      ArrowUp: [r - 1, c], ArrowDown: [r + 1, c], ArrowLeft: [r, c - 1], ArrowRight: [r, c + 1],
    }[key];
    setFocus(((nr + n) % n) * n + ((nc + n) % n));
  }

  els.board.addEventListener('keydown', (e) => {
    const i = cellIndex(e.target);
    if (i < 0 || Gamebox.ignoreKey(e)) return;
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      moveFocus(e.key);
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault(); // handled here, not as a button click
      mark(i, game.marks[i] === LANTERN ? EMPTY : LANTERN);
    } else if (e.key === 'x' || e.key === 'X' || e.key === '.') {
      toggleDot(i);
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      mark(i, EMPTY);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.altKey) { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Arrows from outside the board bring the cursor back to it.
    if (e.key.startsWith('Arrow') && !els.board.contains(e.target) && (e.target === document.body || !e.target.closest)) {
      e.preventDefault();
      setFocus(focus);
      return;
    }
    if (els.board.contains(e.target) && ['x', '.', ' ', 'enter', 'backspace', 'delete'].includes(k)) return;
    if (k === 'u' || k === 'z') undo();
    else if (k === 'h') giveHint();
    else if (k === 'r') restart();
    else if (k === 'n' && mode === 'practice') newPractice();
  });

  els.newGame.addEventListener('click', newPractice);
  els.level.addEventListener('change', newPractice);
  els.undo.addEventListener('click', undo);
  els.restart.addEventListener('click', restart);
  els.hint.addEventListener('click', giveHint);
  els.dotMode.addEventListener('click', () => {
    dotMode = !dotMode;
    render();
  });
  // Each mode keeps its own game, so switching loses nothing.
  for (const t of els.tabs) t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { persist(); return; }
    // A new day: bring in the new daily, unless yesterday's is still being played.
    if (mode === 'daily' && dailyDate !== Gamebox.today() && !started()) loadDaily();
  });
  window.addEventListener('pagehide', persist);

  // ---------- start

  const savedLevel = store.get('level');
  if (LEVELS[savedLevel]) els.level.value = savedLevel;
  const param = Gamebox.param('mode');
  setMode(param === 'daily' || param === 'practice' ? param : (store.get('mode') === 'daily' ? 'daily' : 'practice'));
})();
