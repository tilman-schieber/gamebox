/* Spans — rules, solver, generator and browser UI.
 *
 * Islands sit on an n × n grid, each showing how many bridges end there.
 * Bridges run straight between two islands (at most two per pair), may not
 * cross each other, and must join all islands into one group.
 *
 * A puzzle is { n, islands: [{ r, c, v }] } with islands sorted row by row.
 * analyze() turns it into the possible links ("edges") between neighbouring
 * islands; a position is then just an array of bridge counts, one per edge.
 */
(function () {
  'use strict';

  // loop: chance to close a loop; double: chance of a double bridge.
  // Medium and Hard look through up to `pick` puzzles for one that needs
  // `want` look-ahead steps (trying a bridge and seeing it fail).
  const LEVELS = {
    easy: { n: 7, islands: [9, 12], trial: false, loop: 0.35, double: 0.4, label: 'Easy' },
    medium: { n: 9, islands: [16, 20], trial: true, loop: 0.35, double: 0.25, label: 'Medium', pick: 60, want: 1 },
    hard: { n: 12, islands: [26, 32], trial: true, loop: 0.35, double: 0.2, label: 'Hard', pick: 50, want: 3 },
  };
  const LEVEL_IDS = Object.keys(LEVELS);
  // Directions in the order up, right, down, left.
  const DR = [-1, 0, 1, 0];
  const DC = [0, 1, 0, -1];

  /**
   * The possible links of a puzzle. Returns
   *   { n, islands, at: Map(cell -> island), edges: [{ a, b, h, cross: [edge] }],
   *     inc: [[edge]] per island, nb: [[up, right, down, left] edge or -1] }
   * a is always the upper/left island of an edge.
   */
  function analyze(puzzle) {
    const { n } = puzzle;
    const islands = puzzle.islands.slice().sort((x, y) => x.r - y.r || x.c - y.c);
    const at = new Map();
    islands.forEach((s, i) => at.set(s.r * n + s.c, i));
    const edges = [];
    const inc = islands.map(() => []);
    const nb = islands.map(() => [-1, -1, -1, -1]);
    islands.forEach((s, i) => {
      for (const d of [1, 2]) {
        for (let r = s.r + DR[d], c = s.c + DC[d]; r < n && c < n; r += DR[d], c += DC[d]) {
          const j = at.get(r * n + c);
          if (j === undefined) continue;
          const e = edges.length;
          edges.push({ a: i, b: j, h: d === 1, cross: [] });
          inc[i].push(e);
          inc[j].push(e);
          nb[i][d] = e;
          nb[j][(d + 2) % 4] = e;
          break;
        }
      }
    });
    // A horizontal and a vertical edge cross when each passes strictly between
    // the other's ends.
    for (let e = 0; e < edges.length; e++) {
      const E = edges[e];
      if (!E.h) continue;
      const r = islands[E.a].r;
      const c1 = islands[E.a].c;
      const c2 = islands[E.b].c;
      for (let f = 0; f < edges.length; f++) {
        const F = edges[f];
        if (F.h) continue;
        const c = islands[F.a].c;
        if (c > c1 && c < c2 && r > islands[F.a].r && r < islands[F.b].r) {
          E.cross.push(f);
          F.cross.push(e);
        }
      }
    }
    return { n, islands, at, edges, inc, nb };
  }

  /** Bridges at each island for a position. */
  function degrees(P, bridges) {
    const deg = new Array(P.islands.length).fill(0);
    P.edges.forEach((E, e) => {
      deg[E.a] += bridges[e];
      deg[E.b] += bridges[e];
    });
    return deg;
  }

  /** Islands reachable from island 0 over bridges (count). */
  function reach(P, bridges) {
    const N = P.islands.length;
    if (!N) return 0;
    const seen = new Uint8Array(N);
    const stack = [0];
    seen[0] = 1;
    let count = 1;
    while (stack.length) {
      const i = stack.pop();
      for (const e of P.inc[i]) {
        if (!bridges[e]) continue;
        const j = P.edges[e].a === i ? P.edges[e].b : P.edges[e].a;
        if (!seen[j]) { seen[j] = 1; count++; stack.push(j); }
      }
    }
    return count;
  }

  /** Edges that may not get another bridge because a crossing edge is in use. */
  function blockedBy(P, bridges, e) {
    return P.edges[e].cross.filter((f) => bridges[f] > 0);
  }

  /** True when the position satisfies every rule. */
  function isSolved(P, bridges) {
    if (bridges.length !== P.edges.length) return false;
    if (bridges.some((b) => b < 0 || b > 2)) return false;
    for (let e = 0; e < P.edges.length; e++) {
      if (bridges[e] && blockedBy(P, bridges, e).length) return false;
    }
    const deg = degrees(P, bridges);
    if (P.islands.some((s, i) => deg[i] !== s.v)) return false;
    return reach(P, bridges) === P.islands.length;
  }

  // ---------------------------------------------------------------- solver
  //
  // The solver keeps an interval lo..hi of bridge counts per edge and narrows
  // it with sound rules only, so whatever it fixes is forced. When it fixes
  // every edge the puzzle has exactly one solution.

  function startBounds(P) {
    const lo = new Int8Array(P.edges.length);
    const hi = new Int8Array(P.edges.length);
    const many = P.islands.length > 2;
    P.edges.forEach((E, e) => {
      const va = P.islands[E.a].v;
      const vb = P.islands[E.b].v;
      hi[e] = Math.min(2, va, vb);
      // Two 1s (or two 2s doubly linked) would close off a group of two.
      if (many && va === vb && va === hi[e]) hi[e] = va - 1;
    });
    return { lo, hi };
  }

  /** Union-find helper. */
  function groups(N) {
    const parent = Array.from({ length: N }, (_, i) => i);
    const find = (x) => {
      while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
      return x;
    };
    return { find, join: (a, b) => { parent[find(a)] = find(b); } };
  }

  /**
   * Narrow lo/hi in place. Returns false on a contradiction.
   * Rules: island sums, crossings, a single-path link must be used (cut edge),
   * and no group may close itself off from the rest.
   */
  function propagate(P, lo, hi) {
    const { islands, edges, inc } = P;
    const N = islands.length;
    let changed = true;
    while (changed) {
      changed = false;
      // Island sums.
      for (let i = 0; i < N; i++) {
        let sLo = 0;
        let sHi = 0;
        for (const e of inc[i]) { sLo += lo[e]; sHi += hi[e]; }
        const v = islands[i].v;
        if (sLo > v || sHi < v) return false;
        if (sLo === sHi) continue;
        for (const e of inc[i]) {
          const nlo = Math.max(lo[e], v - (sHi - hi[e]));
          const nhi = Math.min(hi[e], v - (sLo - lo[e]));
          if (nlo > nhi) return false;
          if (nlo !== lo[e] || nhi !== hi[e]) {
            sLo += nlo - lo[e];
            sHi += nhi - hi[e];
            lo[e] = nlo;
            hi[e] = nhi;
            changed = true;
          }
        }
      }
      // Crossings.
      for (let e = 0; e < edges.length; e++) {
        if (!lo[e]) continue;
        for (const f of edges[e].cross) {
          if (lo[f]) return false;
          if (hi[f]) { hi[f] = 0; changed = true; }
        }
      }
      if (changed) continue;
      const r = connectivity(P, lo, hi);
      if (r === false) return false;
      if (r) changed = true;
    }
    return true;
  }

  // Connectivity rules. Returns false (contradiction), true (narrowed) or 0.
  function connectivity(P, lo, hi) {
    const { islands, edges, inc } = P;
    const N = islands.length;
    if (N < 2) return 0;
    let changed = false;

    // 1. Everything must still be joinable, and a link that is the only way
    //    between two parts (a cut edge of the possible graph) must be used.
    const disc = new Int32Array(N).fill(-1);
    const low = new Int32Array(N);
    let time = 0;
    let seen = 0;
    const cut = [];
    // Iterative Tarjan bridge finding from island 0.
    const stack = [[0, -1, 0]];
    disc[0] = low[0] = time++;
    seen++;
    while (stack.length) {
      const top = stack[stack.length - 1];
      const [i, via] = top;
      if (top[2] < inc[i].length) {
        const e = inc[i][top[2]++];
        if (e === via || !hi[e]) continue;
        const j = edges[e].a === i ? edges[e].b : edges[e].a;
        if (disc[j] < 0) {
          disc[j] = low[j] = time++;
          seen++;
          stack.push([j, e, 0]);
        } else {
          low[i] = Math.min(low[i], disc[j]);
        }
      } else {
        stack.pop();
        if (stack.length) {
          const p = stack[stack.length - 1][0];
          low[p] = Math.min(low[p], low[i]);
          if (low[i] > disc[p]) cut.push(via);
        }
      }
    }
    if (seen < N) return false;
    for (const e of cut) {
      if (!lo[e]) { lo[e] = 1; changed = true; }
    }
    if (changed) return true;

    // 2. Groups already joined by fixed bridges: a group with no spare
    //    bridge ends left is closed, which is only fine if it is everything.
    const g = groups(N);
    for (let e = 0; e < edges.length; e++) if (lo[e]) g.join(edges[e].a, edges[e].b);
    const spare = new Map();
    const size = new Map();
    for (let i = 0; i < N; i++) {
      let s = islands[i].v;
      for (const e of inc[i]) s -= lo[e];
      const k = g.find(i);
      spare.set(k, (spare.get(k) || 0) + s);
      size.set(k, (size.get(k) || 0) + 1);
    }
    for (const [k, s] of spare) if (s === 0 && size.get(k) < N) return false;
    // Adding bridges to an edge uses two spare ends; if that would close a
    // group smaller than everything, the edge cannot take that many.
    for (let e = 0; e < edges.length; e++) {
      if (lo[e] === hi[e]) continue;
      const ka = g.find(edges[e].a);
      const kb = g.find(edges[e].b);
      const s = ka === kb ? spare.get(ka) : spare.get(ka) + spare.get(kb);
      const n = ka === kb ? size.get(ka) : size.get(ka) + size.get(kb);
      if (n >= N) continue;
      // Spare left after raising this edge to x: s - 2 * (x - lo).
      while (hi[e] > lo[e] && s - 2 * (hi[e] - lo[e]) <= 0) { hi[e]--; changed = true; }
    }
    return changed ? true : 0;
  }

  function full(lo, hi) {
    for (let e = 0; e < lo.length; e++) if (lo[e] !== hi[e]) return false;
    return true;
  }

  /**
   * Solve by deduction. With `trial`, also tries each remaining value of each
   * edge and rules it out if the basic rules then hit a contradiction.
   * `start` (optional) gives lower bounds, e.g. the player's bridges.
   * Returns { ok, solved, lo, hi, trials }, trials counting the look-ahead
   * steps that were needed (0 when the basic rules alone get there).
   */
  function deduce(P, opts = {}) {
    const { lo, hi } = startBounds(P);
    if (opts.start) {
      for (let e = 0; e < lo.length; e++) lo[e] = Math.max(lo[e], Math.min(opts.start[e] || 0, hi[e]));
    }
    if (!propagate(P, lo, hi)) return { ok: false, solved: false, lo, hi, trials: 0 };
    let trials = 0;
    if (opts.trial) {
      let progress = true;
      while (progress && !full(lo, hi)) {
        progress = false;
        for (let e = 0; e < lo.length; e++) {
          if (lo[e] === hi[e]) continue;
          for (const x of [lo[e], hi[e]]) {
            const l = lo.slice();
            const h = hi.slice();
            l[e] = h[e] = x;
            if (propagate(P, l, h)) continue;
            if (x === lo[e]) lo[e]++; else hi[e]--;
            trials++;
            if (!propagate(P, lo, hi)) return { ok: false, solved: false, lo, hi, trials };
            progress = true;
            break;
          }
        }
      }
    }
    const solved = full(lo, hi) && isSolved(P, Array.from(lo));
    return { ok: true, solved, lo, hi, trials };
  }

  /**
   * Number of solutions, counting no further than `limit`. With a `budget`
   * (search steps), returns -1 if the search would take longer than that.
   */
  function countSolutions(P, limit = 2, budget = Infinity) {
    let found = 0;
    let steps = 0;
    const go = (lo, hi) => {
      if (found >= limit || steps > budget) return;
      steps++;
      if (!propagate(P, lo, hi)) return;
      let pick = -1;
      for (let e = 0; e < lo.length; e++) if (lo[e] !== hi[e]) { pick = e; break; }
      if (pick < 0) {
        if (isSolved(P, Array.from(lo))) found++;
        return;
      }
      for (let x = lo[pick]; x <= hi[pick]; x++) {
        const l = lo.slice();
        const h = hi.slice();
        l[pick] = h[pick] = x;
        go(l, h);
      }
    };
    const { lo, hi } = startBounds(P);
    go(lo, hi);
    return steps > budget && found < limit ? -1 : found;
  }

  // ---------------------------------------------------------------- generator

  /**
   * Grow a random connected set of islands and bridges, then keep it if the
   * deduction solver can work it out alone (which also proves it unique).
   */
  function generateOnce(level, rand) {
    const L = LEVELS[level];
    const n = L.n;
    const want = L.islands[0] + Math.floor(rand() * (L.islands[1] - L.islands[0] + 1));
    const ISLAND = -1;
    // 0 empty, -1 island, 1 horizontal bridge, 2 vertical bridge.
    const grid = new Int8Array(n * n);
    const isl = [];
    const links = new Map(); // "i,j" -> count
    const idAt = new Map();
    const inside = (r, c) => r >= 0 && c >= 0 && r < n && c < n;
    const lonely = (r, c) => {
      for (let d = 0; d < 4; d++) {
        const rr = r + DR[d];
        const cc = c + DC[d];
        if (inside(rr, cc) && grid[rr * n + cc] === ISLAND) return false;
      }
      return true;
    };
    const add = (r, c) => {
      grid[r * n + c] = ISLAND;
      idAt.set(r * n + c, isl.length);
      isl.push({ r, c });
    };
    add(Math.floor(rand() * n), Math.floor(rand() * n));
    for (let tries = 0; isl.length < want && tries < want * 60; tries++) {
      const i = Math.floor(rand() * isl.length);
      const d = Math.floor(rand() * 4);
      const { r, c } = isl[i];
      const options = [];
      for (let k = 1; ; k++) {
        const rr = r + DR[d] * k;
        const cc = c + DC[d] * k;
        if (!inside(rr, cc)) break;
        const cell = grid[rr * n + cc];
        if (cell === ISLAND) {
          const j = idAt.get(rr * n + cc);
          const key = i < j ? `${i},${j}` : `${j},${i}`;
          // Closing a loop now and then makes for less tree-like puzzles.
          if (k >= 2 && !links.has(key) && rand() < L.loop) options.push({ k, j });
          break;
        }
        if (cell) break;
        if (k >= 2 && lonely(rr, cc)) options.push({ k, j: -1 });
      }
      if (!options.length) continue;
      // Favour shorter bridges so the islands stay spread over the board.
      const o = options[Math.floor(rand() * rand() * options.length)];
      for (let k = 1; k < o.k; k++) grid[(r + DR[d] * k) * n + c + DC[d] * k] = d % 2 ? 1 : 2;
      let j = o.j;
      if (j < 0) {
        j = isl.length;
        add(r + DR[d] * o.k, c + DC[d] * o.k);
      }
      links.set(i < j ? `${i},${j}` : `${j},${i}`, rand() < L.double ? 2 : 1);
    }
    if (isl.length < L.islands[0]) return null;
    const v = new Array(isl.length).fill(0);
    for (const [key, count] of links) {
      const [i, j] = key.split(',').map(Number);
      v[i] += count;
      v[j] += count;
    }
    const puzzle = { n, islands: isl.map((s, i) => ({ r: s.r, c: s.c, v: v[i] })) };
    const P = analyze(puzzle);
    let res = deduce(P);
    if (!res.solved) {
      // Most layouts the basic rules cannot finish have several solutions;
      // a quick count rules those out before the slower look-ahead solver.
      if (!L.trial || countSolutions(P, 2, 400) !== 1) return null;
      res = deduce(P, { trial: true });
      if (!res.solved) return null;
    }
    return {
      puzzle: { n, level, islands: P.islands.map(({ r, c, v: val }) => ({ r, c, v: val })), solution: Array.from(res.lo) },
      trials: res.trials,
    };
  }

  /** A new puzzle: { n, level, islands, solution } (solution per edge of analyze()). */
  function generate(level = 'medium', rand = Math.random) {
    if (!LEVELS[level]) level = 'medium';
    const { pick = 1, want = 0 } = LEVELS[level];
    // Look through up to `pick` puzzles and keep the one needing the most
    // look-ahead steps, stopping early once one needs `want` of them.
    let found = null;
    for (let attempt = 0, kept = 0; attempt < 5000 && kept < pick; attempt++) {
      const p = generateOnce(level, rand);
      if (!p) continue;
      kept++;
      if (!found || p.trials > found.trials) found = p;
      if (found.trials >= want) break;
    }
    if (!found) throw new Error('no puzzle');
    return found.puzzle;
  }

  // ---------------------------------------------------------------- game state

  function newGame(level, rand = Math.random) {
    const puzzle = generate(level, rand);
    return fromPuzzle(puzzle);
  }

  function fromPuzzle(puzzle, bridges) {
    const P = analyze(puzzle);
    return {
      puzzle,
      P,
      bridges: bridges ? bridges.slice() : new Array(P.edges.length).fill(0),
      moves: 0,
      status: 'playing',
    };
  }

  /** Next bridge count for a tap on an edge: 0 → 1 → 2 → 0, or null if blocked. */
  function cycleValue(P, bridges, e) {
    const next = (bridges[e] + 1) % 3;
    if (next > 0 && blockedBy(P, bridges, e).length) return null;
    return next;
  }

  /**
   * A hint: { e, value, kind } — 'wrong' if a bridge is more than the
   * solution has, else 'add' for a bridge the rules force from the current
   * (correct) bridges, falling back to any missing bridge. Null if solved.
   */
  function hint(P, solution, bridges) {
    for (let e = 0; e < bridges.length; e++) {
      if (bridges[e] > solution[e]) return { e, value: solution[e], kind: 'wrong' };
    }
    for (const trial of [false, true]) {
      const res = deduce(P, { start: bridges, trial });
      if (!res.ok) break;
      let best = -1;
      for (let e = 0; e < bridges.length; e++) {
        if (res.lo[e] > bridges[e] && (best < 0 || res.lo[e] - bridges[e] > res.lo[best] - bridges[best])) best = e;
      }
      if (best >= 0) return { e: best, value: solution[best], kind: 'add' };
    }
    for (let e = 0; e < bridges.length; e++) {
      if (bridges[e] < solution[e]) return { e, value: solution[e], kind: 'add' };
    }
    return null;
  }

  /** A saved puzzle that is safe to load, or null. */
  function validPuzzle(p) {
    if (!p || !Number.isInteger(p.n) || p.n < 3 || p.n > 16 || !Array.isArray(p.islands) || !Array.isArray(p.solution)) return null;
    const seen = new Set();
    for (const s of p.islands) {
      if (!s || ![s.r, s.c, s.v].every(Number.isInteger)) return null;
      if (s.r < 0 || s.c < 0 || s.r >= p.n || s.c >= p.n || s.v < 1 || s.v > 8) return null;
      if (seen.has(s.r * p.n + s.c)) return null;
      seen.add(s.r * p.n + s.c);
    }
    const P = analyze(p);
    if (p.solution.length !== P.edges.length || !isSolved(P, p.solution)) return null;
    return p;
  }

  /** True when a position has valid counts and no crossing bridges. */
  function validPosition(P, bridges) {
    if (!Array.isArray(bridges) || bridges.length !== P.edges.length) return false;
    for (let e = 0; e < bridges.length; e++) {
      const b = bridges[e];
      if (b !== 0 && b !== 1 && b !== 2) return false;
      if (b && blockedBy(P, bridges, e).length) return false;
    }
    return true;
  }

  /**
   * The part of a saved undo history that leads to `bridges`: steps are
   * { e, from, to } (with an optional hint flag) or { clear: [bridges] }.
   * Walking back from the current position, every step must undo cleanly to
   * a valid position; anything older than a step that does not is dropped.
   */
  function validHistory(P, h, bridges) {
    if (!Array.isArray(h) || !validPosition(P, bridges)) return [];
    const cur = bridges.slice();
    let k = h.length;
    while (k > 0) {
      const s = h[k - 1];
      if (!s || typeof s !== 'object') break;
      if (Array.isArray(s.clear)) {
        if (cur.some((b) => b) || !validPosition(P, s.clear)) break;
        for (let e = 0; e < cur.length; e++) cur[e] = s.clear[e];
      } else {
        const { e, from, to } = s;
        if (!Number.isInteger(e) || e < 0 || e >= cur.length) break;
        if (![0, 1, 2].includes(from) || to !== cur[e] || from === to) break;
        cur[e] = from;
        if (from && blockedBy(P, cur, e).length) break;
      }
      k--;
    }
    return h.slice(k).map((s) => (Array.isArray(s.clear)
      ? { clear: s.clear.slice() }
      : { e: s.e, from: s.from, to: s.to, ...(s.hint ? { hint: true } : {}) }));
  }

  /** Text for a screen reader after a bridge between islands a and b changed. */
  function describeChange(P, bridges, e) {
    const E = P.edges[e];
    const deg = degrees(P, bridges);
    const name = (i) => `${P.islands[i].v} (row ${P.islands[i].r + 1}, column ${P.islands[i].c + 1})`;
    const count = bridges[e];
    let text = `Bridge between ${name(E.a)} and ${name(E.b)}: ${count ? `${count} bridge${count === 1 ? '' : 's'}` : 'none'}.`;
    for (const i of [E.a, E.b]) {
      const v = P.islands[i].v;
      if (deg[i] === v) text += ` Island ${v} complete.`;
      else if (deg[i] > v) text += ` Island ${v} has too many.`;
    }
    return text;
  }

  const Bridges = {
    LEVELS, LEVEL_IDS, analyze, degrees, reach, blockedBy, isSolved,
    startBounds, propagate, deduce, countSolutions, generate, newGame, fromPuzzle,
    cycleValue, hint, validPuzzle, validPosition, validHistory, describeChange,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Bridges;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CELL = 10;          // SVG units per grid cell
  const R = 4.1;            // island radius
  const GAP = 1.2;          // half the distance between double bridges
  const DRAG_MIN = 4.5;     // units a drag must travel before it aims somewhere
  const HIT = 7;            // a touch this close to an island's centre picks it
  const HISTORY_KEEP = 200;

  const store = Gamebox.init({
    id: 'bridges',
    title: 'Spans',
    metric: { label: 'Best time', better: 'low', format: Gamebox.formatTime },
    modes: (id) => (id === 'daily' ? 'Daily' : LEVELS[id] ? `${LEVELS[id].label} · ${LEVELS[id].n} × ${LEVELS[id].n}` : id),
    daily: true,
  });

  const $ = (id) => document.getElementById(id);
  const els = {
    board: $('board'),
    level: $('level'),
    levelLabel: $('level-label'),
    newGame: $('new-game'),
    undo: $('undo'),
    restart: $('restart'),
    hint: $('hint'),
    name: $('name'),
    time: $('time'),
    done: $('done'),
    best: $('best'),
    bestStat: $('best-stat'),
    result: $('result'),
    status: $('status'),
    announce: $('announce'),
    tabs: [...document.querySelectorAll('.tab')],
  };

  let mode = 'practice';    // 'daily' | 'practice'
  let game = null;          // { puzzle, P, bridges, moves, status }
  let history = [];         // { e, from, to } or { clear: [bridges before] }
  let hints = 0;
  let dailyDate = null;
  let focus = 0;            // keyboard focus island
  let selected = -1;        // island tapped first, waiting for a neighbour
  let armed = false;        // Enter pressed: the next arrow builds
  let drag = null;
  let fresh = -1;           // edge to animate on the next render
  let flash = null;         // { edges, cls } to flash on the next render
  let pendingHint = null;   // a hint shown but not applied yet: { e, value, kind }
  let hideResult = () => {};
  let svg = null;
  let layers = {};
  let islandEls = [];
  const timer = Gamebox.timer(renderTime);

  // ---------- storage

  function persist() {
    if (!game) return;
    const data = {
      puzzle: game.puzzle,
      bridges: game.bridges,
      moves: game.moves,
      status: game.status,
      secs: Math.floor(timer.seconds()),
      history: history.slice(-HISTORY_KEEP),
      hints,
    };
    if (mode === 'daily') store.set('daily', { ...data, date: dailyDate });
    else store.set('game', data);
  }

  function started() {
    return game && game.status === 'playing' && game.moves > 0;
  }

  function fromSave(s) {
    if (!s || !Bridges.validPuzzle(s.puzzle)) return null;
    const g = Bridges.fromPuzzle(s.puzzle);
    const b = s.bridges;
    if (!Bridges.validPosition(g.P, b)) return null;
    g.bridges = b.slice();
    g.moves = Number(s.moves) || 0;
    if (Bridges.isSolved(g.P, g.bridges)) g.status = 'won';
    return g;
  }

  // ---------- drawing

  function el(name, attrs, parent) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (parent) parent.appendChild(node);
    return node;
  }

  const cx = (s) => s.c * CELL + CELL / 2;
  const cy = (s) => s.r * CELL + CELL / 2;

  function build() {
    const { P } = game;
    const n = P.n;
    els.board.innerHTML = '';
    els.board.classList.remove('won');
    svg = el('svg', { viewBox: `0 0 ${n * CELL} ${n * CELL}`, 'aria-hidden': 'true' }, els.board);
    const dots = el('g', {}, svg);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!P.at.has(r * n + c)) el('circle', { cx: c * CELL + CELL / 2, cy: r * CELL + CELL / 2, r: 0.55, class: 'dot' }, dots);
      }
    }
    layers = {
      bridges: el('g', {}, svg),
      hint: el('g', { class: 'hint-mark' }, svg),
      preview: el('g', { class: 'preview' }, svg),
      islands: el('g', {}, svg),
    };
    islandEls = P.islands.map((s, i) => {
      const g = el('g', { class: 'island' }, layers.islands);
      g.style.setProperty('--delay', `${Math.round((s.r + s.c) * 35)}ms`);
      const pulse = el('g', { class: 'pulse' }, g);
      el('circle', { cx: cx(s), cy: cy(s), r: R + 1.1, class: 'ring' }, pulse);
      el('circle', { cx: cx(s), cy: cy(s), r: R, class: 'body' }, pulse);
      const t = el('text', { x: cx(s), y: cy(s) + 0.15 }, pulse);
      t.textContent = s.v;
      g.dataset.i = i;
      return g;
    });
    focus = 0;
    selected = -1;
    armed = false;
    hideResult();
    els.result.hidden = true;
  }

  // The bridge (or bridges) of edge e as lines between the island rims.
  function bridgeLines(e, count, parent) {
    const { P } = game;
    const E = P.edges[e];
    const a = P.islands[E.a];
    const b = P.islands[E.b];
    const x1 = cx(a) + (E.h ? R : 0);
    const y1 = cy(a) + (E.h ? 0 : R);
    const x2 = cx(b) - (E.h ? R : 0);
    const y2 = cy(b) - (E.h ? 0 : R);
    const offs = count === 2 ? [-GAP, GAP] : [0];
    for (const o of offs) {
      el('line', {
        x1: x1 + (E.h ? 0 : o), y1: y1 + (E.h ? o : 0),
        x2: x2 + (E.h ? 0 : o), y2: y2 + (E.h ? o : 0),
        pathLength: 1,
      }, parent);
    }
  }

  function render() {
    const { P, bridges } = game;
    layers.bridges.innerHTML = '';
    bridges.forEach((count, e) => {
      if (!count) return;
      const g = el('g', { class: 'bridge' }, layers.bridges);
      if (e === fresh && !Gamebox.reducedMotion) g.classList.add('fresh');
      if (flash && flash.edges.includes(e)) g.classList.add(flash.cls);
      if (pendingHint && pendingHint.kind === 'wrong' && pendingHint.e === e) g.classList.add('wrong');
      bridgeLines(e, count, g);
    });
    fresh = -1;
    // A hint waiting for a second press: the bridge it means, dashed.
    layers.hint.innerHTML = '';
    if (pendingHint && pendingHint.kind === 'add') bridgeLines(pendingHint.e, pendingHint.value, layers.hint);
    const hintEnds = pendingHint ? [P.edges[pendingHint.e].a, P.edges[pendingHint.e].b] : [];
    const deg = Bridges.degrees(P, bridges);
    let done = 0;
    islandEls.forEach((g, i) => {
      const v = P.islands[i].v;
      g.classList.toggle('done', deg[i] === v);
      g.classList.toggle('over', deg[i] > v);
      g.classList.toggle('focus', i === focus);
      g.classList.toggle('armed', i === focus && armed);
      g.classList.toggle('selected', i === selected);
      g.classList.toggle('hinted', !!(flash && flash.islands && flash.islands.includes(i)));
      g.classList.toggle('hint-end', hintEnds.includes(i));
      if (deg[i] === v) done++;
    });
    flash = null;
    els.done.textContent = `${done}/${P.islands.length}`;
    els.name.textContent = mode === 'daily'
      ? `Daily #${Gamebox.dayNumber(dailyDate)}`
      : LEVELS[game.puzzle.level] ? `${LEVELS[game.puzzle.level].label} ${P.n}×${P.n}` : 'Practice';
    renderTime();
    const best = mode === 'practice' ? Gamebox.best(game.puzzle.level) : null;
    els.bestStat.hidden = best == null;
    if (best != null) els.best.textContent = Gamebox.formatTime(best);
    const playing = game.status === 'playing';
    els.undo.disabled = !playing || !history.length;
    els.restart.disabled = !playing || !bridges.some((b) => b);
    els.hint.disabled = !playing;
    els.board.setAttribute('aria-label', boardLabel(deg));
    return { deg, done };
  }

  // A short spoken summary of the focused island for screen readers.
  function boardLabel(deg) {
    const s = game.P.islands[focus];
    if (!s) return 'Spans board';
    return `Spans board. Island ${s.v} at row ${s.r + 1}, column ${s.c + 1}, ${deg[focus]} of ${s.v} bridges.`;
  }

  function renderTime() {
    els.time.textContent = Gamebox.formatTime(timer.seconds());
  }

  function say(text) {
    els.status.textContent = text || '';
  }

  // Bridge changes are spoken through a hidden live region, so the visible
  // status line stays free for messages.
  let announceTimer = 0;
  function announce(text) {
    clearTimeout(announceTimer);
    els.announce.textContent = '';
    // Set after a tick so the same words twice are still read out.
    announceTimer = setTimeout(() => { els.announce.textContent = text; }, 30);
  }

  function clearHint() {
    if (!pendingHint) return false;
    pendingHint = null;
    return true;
  }

  // ---------- moves

  function setBridge(e, to, step) {
    const { P, bridges } = game;
    const from = bridges[e];
    if (from === to) return;
    if (!timer.running) timer.start();
    pendingHint = null;
    const before = Bridges.degrees(P, bridges);
    bridges[e] = to;
    game.moves++;
    history.push(step || { e, from, to });
    if (to > from) fresh = e;
    const { deg } = render();
    const E = P.edges[e];
    const completes = [E.a, E.b].some((i) => deg[i] === P.islands[i].v && before[i] !== P.islands[i].v);
    if (Bridges.isSolved(P, bridges)) { finish(); return; }
    if (!step || !step.hint) Gamebox.sound(completes ? 'pop' : to > from ? 'tap' : 'move');
    const all = P.islands.every((s, i) => deg[i] === s.v);
    if (!step || !step.hint) say(all ? 'Every number is met, but the islands are not all joined yet.' : '');
    announce(Bridges.describeChange(P, bridges, e));
    persist();
  }

  function cycle(e) {
    if (!game || game.status !== 'playing' || e < 0) return;
    const next = Bridges.cycleValue(game.P, game.bridges, e);
    if (next === null) {
      // A crossing bridge is in the way: show it.
      flash = { edges: Bridges.blockedBy(game.P, game.bridges, e), cls: 'blocked' };
      Gamebox.sound('error');
      say('Bridges cannot cross.');
      render();
      return;
    }
    setBridge(e, next);
  }

  function undo() {
    if (!game || game.status !== 'playing' || !history.length) return;
    const step = history.pop();
    if (step.clear) game.bridges = step.clear.slice();
    else game.bridges[step.e] = step.from;
    game.moves = Math.max(0, game.moves - 1);
    pendingHint = null;
    Gamebox.sound('move');
    say('');
    render();
    announce(step.clear ? 'Undo: bridges back.' : `Undo. ${Bridges.describeChange(game.P, game.bridges, step.e)}`);
    persist();
  }

  // Restart clears the bridges but stays undoable, so it needs no confirm.
  function restart() {
    if (!game || game.status !== 'playing' || !game.bridges.some((b) => b)) return;
    history.push({ clear: game.bridges.slice() });
    game.bridges = game.bridges.map(() => 0);
    game.moves++;
    pendingHint = null;
    Gamebox.sound('clear');
    say('Board cleared. Undo brings it back.');
    render();
    persist();
  }

  // Hint in two steps: the first press shows what the hint is about, the
  // second applies it. Only an applied hint counts.
  function showHint() {
    if (!game || game.status !== 'playing') return;
    if (pendingHint) {
      const h = pendingHint;
      pendingHint = null;
      hints++;
      const E = game.P.edges[h.e];
      flash = h.kind === 'wrong' ? { edges: [], islands: [E.a, E.b] } : { edges: [h.e], cls: 'hinted', islands: [] };
      Gamebox.sound('pop');
      say('');
      setBridge(h.e, h.value, { e: h.e, from: game.bridges[h.e], to: h.value, hint: true });
      return;
    }
    const h = Bridges.hint(game.P, game.puzzle.solution, game.bridges);
    if (!h) return;
    pendingHint = h;
    const { P } = game;
    const E = P.edges[h.e];
    const a = P.islands[E.a].v;
    const b = P.islands[E.b].v;
    let text;
    if (h.kind === 'wrong') {
      text = h.value
        ? `Too many bridges between this ${a} and ${b}.`
        : `No bridge belongs between this ${a} and ${b}.`;
    } else {
      text = `This ${a} and ${b} need ${h.value === 2 ? 'two bridges' : 'a bridge'} between them.`;
    }
    say(`${text} Press Hint again to ${h.kind === 'wrong' ? 'fix it' : 'build it'}.`);
    Gamebox.sound('tap');
    render();
  }

  // ---------- the end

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
      noBest: hints > 0,
      text: daily ? (info) => shareText(secs, info.dailyStreak) : null,
    });
    history = [];
    pendingHint = null;
    selected = -1;
    armed = false;
    layers.preview.innerHTML = '';
    say('');
    render();
    els.board.classList.add('won');
    Gamebox.sound('win');
    persist();
    showEnd(rec, 900);
  }

  function shareText(secs, streak) {
    return `Spans #${Gamebox.dayNumber(dailyDate)} 🌉 ${Gamebox.formatTime(secs)}${hints ? ' 💡' : ''}${streak ? ` 🔥${streak}` : ''}`;
  }

  /** The result card; `rec` is the record() result, or null when shown again after a reload. */
  function showEnd(rec, delay = 0) {
    const secs = Math.floor(timer.seconds());
    const daily = mode === 'daily';
    const lines = [`${game.P.islands.length} islands joined in ${Gamebox.formatTime(secs)}`];
    if (hints) lines.push(`${hints} hint${hints === 1 ? '' : 's'} used, so no best time`);
    if (daily) lines.push('A new puzzle arrives tomorrow.');
    const actions = daily
      ? [{ label: 'Play practice', primary: true, onClick: () => setMode('practice') }]
      : [{ label: 'New game', primary: true, onClick: () => newPractice() }];
    actions.push({ label: 'View board', onClick: () => hideResult() });
    const today = daily && Gamebox.dailyToday();
    hideResult = Gamebox.showResult(els.result, {
      badge: '🌉',
      title: 'All joined!',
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
    say('');
    build();
    if (game.status === 'won') els.board.classList.add('won');
    render();
  }

  function level() {
    return LEVELS[els.level.value] ? els.level.value : 'medium';
  }

  async function newPractice() {
    if (mode === 'practice' && started()) {
      const ok = await Gamebox.confirm({ title: 'Start a new game?', message: 'Your current game will be lost.', ok: 'New game' });
      if (!ok) {
        els.level.value = game.puzzle.level;
        return;
      }
    }
    if (mode !== 'practice') { setMode('practice'); return; }
    store.set('level', level());
    load(Bridges.newGame(level()));
    Gamebox.sound('deal');
    persist();
  }

  function loadDaily() {
    const today = Gamebox.today();
    dailyDate = today;
    const saved = store.get('daily');
    const g = saved && saved.date === today && fromSave(saved);
    if (g) {
      load(g, Bridges.validHistory(g.P, saved.history, g.bridges), saved.secs || 0, saved.hints || 0);
      if (g.status === 'won') showEnd(null);
      return;
    }
    const puzzle = Bridges.generate('medium', Gamebox.rng(Gamebox.dailySeed('bridges', today)));
    load(Bridges.fromPuzzle(puzzle));
    persist();
  }

  function loadPractice() {
    const saved = store.get('game');
    const g = saved && fromSave(saved);
    if (g && g.status === 'playing' && LEVELS[g.puzzle.level]) {
      els.level.value = g.puzzle.level;
      load(g, Bridges.validHistory(g.P, saved.history, g.bridges), saved.secs || 0, saved.hints || 0);
      return;
    }
    load(Bridges.newGame(level()));
    persist();
  }

  function setMode(m) {
    if (game) persist();
    mode = m;
    store.set('mode', m);
    for (const t of els.tabs) t.setAttribute('aria-pressed', String(t.dataset.mode === m));
    els.levelLabel.hidden = m === 'daily';
    els.newGame.hidden = m === 'daily';
    if (m === 'daily') loadDaily(); else loadPractice();
  }

  // ---------- pointer input

  function toUnits(e) {
    const rect = svg.getBoundingClientRect();
    const size = game.P.n * CELL;
    return { x: ((e.clientX - rect.left) / rect.width) * size, y: ((e.clientY - rect.top) / rect.height) * size };
  }

  // The island under a point: the nearest one within HIT of it, which is a
  // little more than a cell, so small islands on big boards are easy to hit.
  function islandAt(pt) {
    const { P } = game;
    const r0 = Math.floor(pt.y / CELL);
    const c0 = Math.floor(pt.x / CELL);
    let best = -1;
    let bestD = HIT * HIT;
    for (let r = r0 - 1; r <= r0 + 1; r++) {
      for (let c = c0 - 1; c <= c0 + 1; c++) {
        const i = r >= 0 && c >= 0 && r < P.n && c < P.n ? P.at.get(r * P.n + c) : undefined;
        if (i === undefined) continue;
        const s = P.islands[i];
        const d = (pt.x - cx(s)) ** 2 + (pt.y - cy(s)) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    return best;
  }

  // The possible link whose gap the point lies in (closest to its line).
  function edgeAt(pt) {
    const { P } = game;
    let best = -1;
    let bestD = CELL * 0.45;
    P.edges.forEach((E, e) => {
      const a = P.islands[E.a];
      const b = P.islands[E.b];
      const along = E.h ? pt.x : pt.y;
      const lo = (E.h ? cx(a) : cy(a)) + R * 0.9;
      const hi = (E.h ? cx(b) : cy(b)) - R * 0.9;
      if (along < lo || along > hi) return;
      let d = Math.abs(E.h ? pt.y - cy(a) : pt.x - cx(a));
      // Prefer the link that already has bridges where two cross.
      if (game.bridges[e]) d -= 0.5;
      if (d < bestD) { bestD = d; best = e; }
    });
    return best;
  }

  // Direction (0 up, 1 right, 2 down, 3 left) of a drag from `start`
  // (where it began, on or near an island) to a point.
  function aim(start, pt) {
    const dx = pt.x - start.x;
    const dy = pt.y - start.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_MIN) return -1;
    if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 1 : 3;
    return dy > 0 ? 2 : 0;
  }

  function otherEnd(e, i) {
    const E = game.P.edges[e];
    return E.a === i ? E.b : E.a;
  }

  function showPreview(e, from) {
    layers.preview.innerHTML = '';
    islandEls.forEach((g) => g.classList.remove('target'));
    if (e < 0) return;
    bridgeLines(e, 1, layers.preview);
    islandEls[otherEnd(e, from)].classList.add('target');
  }

  function tapIsland(i) {
    focus = i;
    if (selected >= 0 && selected !== i) {
      const e = game.P.nb[selected].find((x) => x >= 0 && otherEnd(x, selected) === i);
      if (e !== undefined) {
        selected = -1;
        cycle(e);
        return;
      }
    }
    selected = selected === i ? -1 : i;
    Gamebox.sound('tap');
    render();
  }

  els.board.addEventListener('pointerdown', (e) => {
    if (!game || game.status !== 'playing' || e.button > 0 || drag) return;
    els.board.classList.remove('keys');
    const pt = toUnits(e);
    drag = { id: e.pointerId, from: islandAt(pt), start: pt, edge: -1, moved: false };
    try { els.board.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
  });

  els.board.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id || drag.from < 0) return;
    const d = aim(drag.start, toUnits(e));
    if (d >= 0) drag.moved = true;
    const edge = d >= 0 ? game.P.nb[drag.from][d] : -1;
    if (edge !== drag.edge) {
      drag.edge = edge;
      showPreview(edge, drag.from);
    }
  });

  function endDrag(e, cancel) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    showPreview(-1);
    if (cancel || !game || game.status !== 'playing') return;
    if (d.from >= 0) {
      if (d.edge >= 0) {
        focus = d.from;
        selected = -1;
        cycle(d.edge);
      } else if (!d.moved) {
        tapIsland(d.from);
      }
      return;
    }
    const edge = edgeAt(toUnits(e));
    if (edge >= 0) {
      selected = -1;
      cycle(edge);
    } else if (selected >= 0) {
      selected = -1;
      render();
    }
  }

  els.board.addEventListener('pointerup', (e) => endDrag(e, false));
  els.board.addEventListener('pointercancel', (e) => endDrag(e, true));
  els.board.addEventListener('contextmenu', (e) => e.preventDefault());
  // The board lets the page scroll up and down (touch-action: pan-y), except
  // when a touch starts on an island: that drag builds a bridge instead.
  els.board.addEventListener('touchstart', (e) => {
    if (!game || game.status !== 'playing' || !svg || e.touches.length !== 1) return;
    if (islandAt(toUnits(e.touches[0])) >= 0) e.preventDefault();
  }, { passive: false });

  // ---------- keyboard

  const ARROWS = { ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3 };

  // The island a focus move lands on: the linked neighbour if there is one,
  // else the nearest island on that side.
  function step(i, d) {
    const { P } = game;
    const e = P.nb[i][d];
    if (e >= 0) return otherEnd(e, i);
    const s = P.islands[i];
    let best = -1;
    let bestScore = Infinity;
    P.islands.forEach((t, j) => {
      const along = d === 0 ? s.r - t.r : d === 2 ? t.r - s.r : d === 1 ? t.c - s.c : s.c - t.c;
      const side = d % 2 ? Math.abs(t.r - s.r) : Math.abs(t.c - s.c);
      if (along <= 0) return;
      const score = along + side * 2;
      if (score < bestScore) { bestScore = score; best = j; }
    });
    return best;
  }

  els.board.addEventListener('keydown', (e) => {
    if (!game || Gamebox.ignoreKey(e)) return;
    const d = ARROWS[e.key];
    if (d !== undefined) {
      e.preventDefault();
      els.board.classList.add('keys');
      if (game.status !== 'playing') return;
      if (e.shiftKey || armed) {
        armed = false;
        const edge = game.P.nb[focus][d];
        if (edge >= 0) cycle(edge);
        else { Gamebox.sound('error'); render(); }
        return;
      }
      const j = step(focus, d);
      if (j >= 0) focus = j;
      render();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.board.classList.add('keys');
      if (game.status !== 'playing') return;
      armed = !armed;
      render();
    } else if (e.key === 'Escape') {
      if (armed || selected >= 0) {
        armed = false;
        selected = -1;
        render();
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.altKey) { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'u' || k === 'z') undo();
    else if (k === 'h') showHint();
    else if (k === 'r') restart();
    else if (k === 'n' && mode === 'practice') newPractice();
  });

  els.board.addEventListener('blur', () => {
    if (armed) { armed = false; render(); }
  });

  els.newGame.addEventListener('click', newPractice);
  els.level.addEventListener('change', newPractice);
  els.undo.addEventListener('click', undo);
  els.restart.addEventListener('click', restart);
  els.hint.addEventListener('click', showHint);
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

  // For tests and automation: the current game.
  window.Spans = { get game() { return game; }, Bridges };
})();
