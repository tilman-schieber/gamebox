/* Beamwork — rules, solver, generator and browser UI.
 *
 * An n × n grid sits inside a ring of border slots. Emitters in the ring shoot a
 * coloured beam into the grid; targets are crystals inside the grid (a beam
 * passes through and lights them) or receivers in the ring (a beam leaving the
 * grid there lights them). Walls stop beams, mirrors (/ and \) turn them. The
 * player places a limited supply of mirrors so that every target is lit by its
 * own colour and none by another colour.
 *
 * Positions use an "extended" grid of m = n + 2 rows and columns: the ring is
 * row 0, row m-1, column 0 and column m-1; inner cell (r, c) is ext index
 * (r + 1) * m + (c + 1). Directions: 0 up, 1 right, 2 down, 3 left.
 * The board is an array of n*n chars: '.' empty, '#' wall, '/' or '\\' a fixed
 * mirror, '0'..'2' a crystal of that colour.
 */
(function () {
  'use strict';

  const DR = [-1, 0, 1, 0];
  const DC = [0, 1, 0, -1];
  // '/': right -> up, up -> right, left -> down, down -> left. '\': the other diagonal.
  const REFLECT = { '/': [1, 0, 3, 2], '\\': [3, 2, 1, 0] };
  const MIRRORS = ['/', '\\'];

  const LEVELS = {
    easy:   { n: 6,  colors: [1, 2], walls: [2, 4],   fixed: [0, 0], minPar: 3, aim: 4, maxPar: 4, slack: 1, crystal: 0.5, turns: [1, 3] },
    medium: { n: 8,  colors: [2, 3], walls: [4, 7],   fixed: [0, 0], minPar: 4, aim: 5, maxPar: 7, slack: 1, crystal: 0.7, turns: [1, 3] },
    hard:   { n: 10, colors: [3, 3], walls: [6, 10],  fixed: [3, 5], minPar: 6, aim: 8, maxPar: 10, slack: 1, crystal: 0.85, turns: [2, 4] },
  };
  const LEVEL_IDS = Object.keys(LEVELS);
  const COLOR_NAMES = ['red', 'yellow', 'blue'];

  const isCrystal = (ch) => ch >= '0' && ch <= '9';
  const isRing = (m, R, C) => R === 0 || C === 0 || R === m - 1 || C === m - 1;

  /** Inner cell index from ext coordinates, or -1 in the ring. */
  function cellOf(n, R, C) {
    if (R < 1 || C < 1 || R > n || C > n) return -1;
    return (R - 1) * n + (C - 1);
  }

  /** The direction an emitter in ring slot (R, C) shoots: into the grid. */
  function inward(m, R, C) {
    if (R === 0) return 2;
    if (R === m - 1) return 0;
    if (C === 0) return 1;
    return 3;
  }

  /** All usable ring slots (no corners) as [R, C]. */
  function ringSlots(n) {
    const m = n + 2;
    const out = [];
    for (let k = 1; k <= n; k++) out.push([0, k], [m - 1, k], [k, 0], [k, m - 1]);
    return out;
  }

  /** The mirror at a cell: a fixed one from the board, else the player's. */
  function mirrorAt(p, placed, i) {
    const ch = p.board[i];
    if (ch === '/' || ch === '\\') return ch;
    return placed[i] || '';
  }

  /**
   * Follow every beam. `placed` is an array of n*n entries '' | '/' | '\\'.
   * Returns { beams: [{ color, points: [[R, C]...], end }], hits: Map targetKey -> Set(colors) }.
   * Target keys: 'c<i>' for a crystal at cell i, 'r<R>,<C>' for a receiver slot.
   * Points are ext coordinates of the turns (a wall stop is half a cell short).
   */
  function trace(p, placed) {
    const n = p.n;
    const m = n + 2;
    const hits = new Map();
    const hit = (key, color) => {
      if (!hits.has(key)) hits.set(key, new Set());
      hits.get(key).add(color);
    };
    const beams = p.emitters.map((e) => {
      let [R, C] = e.slot;
      let d = inward(m, R, C);
      const points = [[R, C]];
      let end = 'lost';
      for (let steps = 0; steps < 4 * m * m; steps++) {
        R += DR[d];
        C += DC[d];
        if (isRing(m, R, C)) {
          points.push([R, C]);
          const rec = p.receivers.find((r) => r.slot[0] === R && r.slot[1] === C);
          if (rec) hit(`r${R},${C}`, e.color);
          end = rec ? 'receiver' : 'exit';
          break;
        }
        const i = cellOf(n, R, C);
        const ch = p.board[i];
        if (ch === '#') {
          points.push([R - DR[d] / 2, C - DC[d] / 2]);
          end = 'wall';
          break;
        }
        if (isCrystal(ch)) hit(`c${i}`, e.color);
        const mir = mirrorAt(p, placed, i);
        if (mir) {
          points.push([R, C]);
          d = REFLECT[mir][d];
        }
      }
      return { color: e.color, points, end };
    });
    return { beams, hits };
  }

  /** Every target with its colour: [{ key, color, cell?, slot? }]. */
  function targets(p) {
    const out = [];
    for (let i = 0; i < p.board.length; i++) {
      if (isCrystal(p.board[i])) out.push({ key: `c${i}`, color: Number(p.board[i]), cell: i });
    }
    for (const r of p.receivers) out.push({ key: `r${r.slot[0]},${r.slot[1]}`, color: r.color, slot: r.slot });
    return out;
  }

  /**
   * Status of every target: 'lit' (own colour only), 'error' (another colour
   * reaches it) or 'dark'. Returns { status: Map key -> state, lit, errors, total, solved, trace }.
   */
  function evaluate(p, placed) {
    const t = trace(p, placed);
    const status = new Map();
    let lit = 0;
    let errors = 0;
    const all = targets(p);
    for (const tg of all) {
      const cols = t.hits.get(tg.key);
      let s = 'dark';
      if (cols && [...cols].some((c) => c !== tg.color)) s = 'error';
      else if (cols && cols.has(tg.color)) s = 'lit';
      status.set(tg.key, s);
      if (s === 'lit') lit++;
      if (s === 'error') errors++;
    }
    return { status, lit, errors, total: all.length, solved: lit === all.length && errors === 0, trace: t };
  }

  function countPlaced(placed) {
    let k = 0;
    for (const v of placed) if (v) k++;
    return k;
  }

  /** Can the player put a mirror on cell i? Only on empty floor. */
  function placeable(p, i) {
    return p.board[i] === '.';
  }

  /** Next state of a tap: empty -> / -> \ -> empty. */
  function cycle(v) {
    return v === '' ? '/' : v === '/' ? '\\' : '';
  }

  // ---------------------------------------------------------------- solver

  // Cell kinds in the solver's ext grid.
  const K_OPEN = 0;    // empty floor, not decided yet
  const K_WALL = 1;
  const K_SLASH = 2;   // '/'
  const K_BACK = 3;    // '\'
  const K_CRYSTAL = 4;
  const K_EMPTY = 5;   // floor decided to stay empty
  const K_RING = 6;
  const REF = [null, null, REFLECT['/'], REFLECT['\\']];

  /**
   * Find a set of mirrors that solves the puzzle with at most `budget` mirrors
   * (counting `forced`, a Map cell -> '/'|'\\' that must stay). Depth-first over
   * the cells the beams pass, with a 0-1 BFS bound on the turns each beam still
   * needs. Returns { mirrors: [[cell, '/'|'\\']...], count } or null; `aborted`
   * on the result object `stats` tells whether the node limit was hit.
   */
  function solve(p, opts = {}) {
    const n = p.n;
    const m = n + 2;
    const budget = opts.budget == null ? Infinity : opts.budget;
    const forced = opts.forced || new Map();
    const nodeLimit = opts.nodeLimit || 400000;
    const stats = opts.stats || {};
    stats.nodes = 0;
    stats.aborted = false;

    const kind = new Int8Array(m * m);
    const ccol = new Int8Array(m * m).fill(-1);   // crystal or receiver colour
    const lit = new Int16Array(m * m);
    for (let R = 0; R < m; R++) {
      for (let C = 0; C < m; C++) {
        const e = R * m + C;
        if (isRing(m, R, C)) { kind[e] = K_RING; continue; }
        const i = cellOf(n, R, C);
        const ch = p.board[i];
        if (ch === '#') kind[e] = K_WALL;
        else if (ch === '/') kind[e] = K_SLASH;
        else if (ch === '\\') kind[e] = K_BACK;
        else if (isCrystal(ch)) { kind[e] = K_CRYSTAL; ccol[e] = Number(ch); }
        else if (forced.has(i)) kind[e] = forced.get(i) === '/' ? K_SLASH : K_BACK;
        else kind[e] = K_OPEN;
      }
    }
    for (const r of p.receivers) ccol[r.slot[0] * m + r.slot[1]] = r.color;
    const step = [-m, 1, m, -1];
    const beams = p.emitters.map((e) => ({
      color: e.color,
      start: e.slot[0] * m + e.slot[1],
      dir: inward(m, e.slot[0], e.slot[1]),
      targets: [],
    }));
    for (let e = 0; e < m * m; e++) {
      if (ccol[e] < 0) continue;
      const b = beams.find((x) => x.color === ccol[e]);
      if (b) b.targets.push(e);
      else return null; // a target no beam of its colour could ever reach
    }

    // ---- bound: fewest new mirrors one beam needs to reach all its dark targets
    const S = m * m * 4;
    const dist = new Int16Array(S);
    const dq = new Int32Array(2 * S + 4);
    const INF = 32000;
    function need(b, pos, d) {
      dist.fill(INF);
      let head = S + 2;
      let tail = S + 2;
      const s0 = pos * 4 + d;
      dist[s0] = 0;
      dq[tail++] = s0;
      while (head < tail) {
        const s = dq[head++];
        const e = s >> 2;
        const dd = s & 3;
        const ds = dist[s];
        const k = kind[e];
        if (k === K_RING || k === K_WALL) continue;
        if (k === K_CRYSTAL && ccol[e] !== b.color) continue;
        if (k === K_OPEN) {
          for (let t = 0; t < 3; t++) {
            const nd = t === 0 ? dd : REF[t + 1][dd];
            const cost = t === 0 ? 0 : 1;
            const ns = (e + step[nd]) * 4 + nd;
            if (ds + cost < dist[ns]) {
              dist[ns] = ds + cost;
              if (cost) dq[tail++] = ns; else dq[--head] = ns;
            }
          }
        } else {
          const nd = k === K_SLASH || k === K_BACK ? REF[k][dd] : dd;
          const ns = (e + step[nd]) * 4 + nd;
          if (ds < dist[ns]) { dist[ns] = ds; dq[--head] = ns; }
        }
      }
      let worst = 0;
      for (const t of b.targets) {
        if (lit[t] > 0) continue;
        const best = Math.min(dist[t * 4], dist[t * 4 + 1], dist[t * 4 + 2], dist[t * 4 + 3]);
        if (best > worst) worst = best;
      }
      return worst;
    }

    let found = null;
    let forcedCount = forced.size;

    function collect() {
      const out = [];
      for (let R = 1; R <= n; R++) {
        for (let C = 1; C <= n; C++) {
          const i = cellOf(n, R, C);
          const k = kind[R * m + C];
          if ((k === K_SLASH || k === K_BACK) && p.board[i] === '.') out.push([i, k === K_SLASH ? '/' : '\\']);
        }
      }
      return out;
    }

    function beamDone(b) {
      for (const t of b.targets) if (lit[t] <= 0) return false;
      return true;
    }

    // Mirrors the beams still to come need. Summing them assumes beams don't
    // share mirrors they have yet to place: rare, and it makes the search far
    // faster. So par is "fewest the solver finds", which a player may tie or beat.
    function later(k) {
      let sum = 0;
      for (let j = k + 1; j < beams.length; j++) {
        const bj = beams[j];
        sum += need(bj, bj.start + step[bj.dir], bj.dir);
      }
      return sum;
    }

    function startBeam(k, used) {
      if (k === beams.length) {
        found = collect();
        return true;
      }
      const b = beams[k];
      const first = b.start + step[b.dir];
      if (used + need(b, first, b.dir) + later(k) > budget) return false;
      return run(k, b.start, b.dir, used);
    }

    // Move beam k on from `pos` (already handled) in direction d.
    function run(k, pos, d, used) {
      if (++stats.nodes > nodeLimit) { stats.aborted = true; return false; }
      const b = beams[k];
      const trail = [];
      let ok = false;
      for (;;) {
        pos += step[d];
        const kd = kind[pos];
        if (kd === K_RING) {
          const c = ccol[pos];
          if (c >= 0) {
            if (c !== b.color) break;
            lit[pos]++;
            trail.push(pos);
          }
          ok = beamDone(b) && startBeam(k + 1, used);
          break;
        }
        if (kd === K_WALL) {
          ok = beamDone(b) && startBeam(k + 1, used);
          break;
        }
        if (kd === K_CRYSTAL) {
          if (ccol[pos] !== b.color) break;
          lit[pos]++;
          trail.push(pos);
          continue;
        }
        if (kd === K_SLASH || kd === K_BACK) { d = REF[kd][d]; continue; }
        if (kd === K_EMPTY) continue;
        // An open cell: leave it empty, or turn here with either mirror.
        if (used + need(b, pos, d) + later(k) > budget) break;
        kind[pos] = K_EMPTY;
        if (run(k, pos, d, used)) { ok = true; kind[pos] = K_OPEN; break; }
        if (used + 1 <= budget && !stats.aborted) {
          for (const km of [K_SLASH, K_BACK]) {
            kind[pos] = km;
            if (run(k, pos, REF[km][d], used + 1)) { ok = true; break; }
            if (stats.aborted) break;
          }
        }
        kind[pos] = K_OPEN;
        break;
      }
      for (const t of trail) lit[t]--;
      return ok;
    }

    startBeam(0, forcedCount);
    if (!found) return null;
    for (const [i, v] of forced) {
      if (!found.some(([j]) => j === i)) found.push([i, v]);
    }
    found.sort((a, b) => a[0] - b[0]);
    return { mirrors: found, count: found.length };
  }

  /** Fewest mirrors that solve the puzzle (iterative deepening), or null. */
  function minimal(p, maxBudget = 12, opts = {}) {
    for (let b = 0; b <= maxBudget; b++) {
      const stats = {};
      const r = solve(p, Object.assign({}, opts, { budget: b, stats }));
      if (r) return r;
      if (stats.aborted) return null;
    }
    return null;
  }

  // ---------------------------------------------------------------- generator

  const randInt = (rand, lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

  function shuffle(rand, a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /**
   * Build a candidate: walls, fixed mirrors, then one beam per colour traced
   * with random turns; where it ends (and somewhere along it) go its targets.
   * Returns { puzzle, mirrors } with the generating mirrors, or null.
   */
  function build(cfg, rand) {
    const n = cfg.n;
    const m = n + 2;
    const board = new Array(n * n).fill('.');
    const nWalls = randInt(rand, cfg.walls[0], cfg.walls[1]);
    const cells = shuffle(rand, [...board.keys()]);
    let ci = 0;
    for (let w = 0; w < nWalls; w++) board[cells[ci++]] = '#';
    const nFixed = randInt(rand, cfg.fixed[0], cfg.fixed[1]);
    for (let f = 0; f < nFixed; f++) board[cells[ci++]] = MIRRORS[Math.floor(rand() * 2)];

    const K = randInt(rand, cfg.colors[0], cfg.colors[1]);
    const sol = new Array(n * n).fill('');
    const visits = new Int16Array(n * n);   // beams of earlier colours through each cell
    const usedSlot = new Set();
    const emitters = [];
    const receivers = [];
    const slots = ringSlots(n);

    for (let k = 0; k < K; k++) {
      let done = false;
      for (let tries = 0; tries < 40 && !done; tries++) {
        const [R0, C0] = slots[Math.floor(rand() * slots.length)];
        if (usedSlot.has(R0 * m + C0)) continue;
        const d0 = inward(m, R0, C0);
        const first = cellOf(n, R0 + DR[d0], C0 + DC[d0]);
        if (board[first] !== '.') continue;
        const want = randInt(rand, cfg.turns[0], cfg.turns[1]);
        let R = R0;
        let C = C0;
        let d = d0;
        let turns = 0;
        let run = 0;
        const placedHere = [];
        const path = [];           // cells this beam passes, in order
        const mine = new Int16Array(n * n);
        let end = null;
        for (let steps = 0; steps < 4 * m * m; steps++) {
          R += DR[d];
          C += DC[d];
          if (isRing(m, R, C)) { end = usedSlot.has(R * m + C) ? null : 'exit'; break; }
          const i = cellOf(n, R, C);
          const ch = board[i];
          if (ch === '#') { end = 'wall'; break; }
          if (isCrystal(ch)) { end = null; break; } // another colour's target: no good
          const mir = ch === '/' || ch === '\\' ? ch : sol[i];
          path.push(i);
          mine[i]++;
          run++;
          if (mir) { d = REFLECT[mir][d]; run = 0; continue; }
          // Turn now and then on fresh floor, more eagerly when turns are still owed.
          const fresh = visits[i] === 0 && mine[i] === 1;
          const pTurn = turns < want ? (run >= 2 ? 0.45 : 0.15) : 0.04;
          if (fresh && rand() < pTurn) {
            const mm = MIRRORS[Math.floor(rand() * 2)];
            sol[i] = mm;
            placedHere.push(i);
            d = REFLECT[mm][d];
            turns++;
            run = 0;
          }
        }
        const rollback = () => { for (const i of placedHere) sol[i] = ''; };
        if (!end || turns < cfg.turns[0]) { rollback(); continue; }
        // Crystals may only sit where this beam alone passes, once, straight through.
        const solo = path.filter((i) => visits[i] === 0 && mine[i] === 1 && !sol[i] && board[i] === '.');
        const crystals = [];
        if (end === 'wall') {
          const last = path[path.length - 1];
          if (last === undefined || !solo.includes(last)) { rollback(); continue; }
          crystals.push(last);
        }
        if (rand() < cfg.crystal || end === 'wall') {
          // A crystal after the first turn makes the beam's route matter.
          const firstTurn = path.findIndex((i) => sol[i] || board[i] === '/' || board[i] === '\\');
          const options = solo.filter((i) => path.indexOf(i) > firstTurn && !crystals.includes(i));
          if (options.length) crystals.push(options[Math.floor(rand() * options.length)]);
        }
        if (!crystals.length && end !== 'exit') { rollback(); continue; }
        for (const i of crystals) board[i] = String(k);
        for (const i of path) visits[i]++;
        usedSlot.add(R0 * m + C0);
        emitters.push({ slot: [R0, C0], color: k });
        if (end === 'exit') {
          usedSlot.add(R * m + C);
          receivers.push({ slot: [R, C], color: k });
        }
        done = true;
      }
      if (!done) return null;
    }
    const puzzle = { n, board: board.join(''), emitters, receivers };
    // The trace must agree with what was built (a later beam could cross a crystal).
    if (!evaluate(puzzle, sol).solved) return null;
    return { puzzle, mirrors: sol };
  }

  /**
   * A new puzzle for a level ('easy' | 'medium' | 'hard') from a random source.
   * par = fewest mirrors the solver needs; supply = par + the level's slack.
   */
  function generate(level, rand = Math.random) {
    const g = generator(level, rand);
    let r;
    while ((r = g.step(Infinity)) === undefined);
    return r;
  }

  /**
   * The same search as generate, in slices: step(k) runs up to k more attempts
   * and returns the puzzle (or null) once done, undefined while still searching.
   * A browser can run a few attempts per frame and stay responsive.
   */
  function generator(level, rand = Math.random) {
    const cfg = LEVELS[level] || LEVELS.medium;
    // Aim for a par somewhere between the level's minimum and its aim, so
    // puzzles of one level vary in depth.
    const target = randInt(rand, cfg.minPar, cfg.aim);
    let fallback = null;
    let attempt = 0;
    const ATTEMPTS = 600;
    let result;
    function one() {
      const b = build(cfg, rand);
      if (!b) return null;
      // No target may already be hit by the wrong colour before the first move.
      if (evaluate(b.puzzle, b.mirrors.map(() => '')).errors) return null;
      const genCount = countPlaced(b.mirrors);
      const best = minimal(b.puzzle, genCount, { nodeLimit: 15000 });
      if (!best) return null;
      const p = Object.assign(b.puzzle, {
        level,
        par: best.count,
        supply: best.count + cfg.slack,
        solution: best.mirrors,
      });
      if (best.count >= target && best.count <= cfg.maxPar) return p;
      if (best.count >= cfg.minPar && best.count <= cfg.maxPar && (!fallback || best.count > fallback.par)) fallback = p;
      return null;
    }
    return {
      step(k) {
        if (result !== undefined) return result;
        for (let j = 0; j < k && attempt < ATTEMPTS; j++, attempt++) {
          const p = one();
          if (p) { result = p; return p; }
        }
        if (attempt >= ATTEMPTS) result = fallback;
        return result;
      },
    };
  }

  /** Today's daily: a medium puzzle from the day's seed. */
  function daily(rand) {
    return generate('medium', rand);
  }

  /**
   * A hint: one change towards a solution that keeps as many of the player's
   * mirrors as possible. Returns { cell, mirror: '/'|'\\'|'' } or null.
   */
  function hint(p, placed) {
    const mine = [];
    for (let i = 0; i < placed.length; i++) if (placed[i]) mine.push(i);
    // Mirrors the beams actually reach first: those are the ones that matter.
    const reached = new Set();
    for (const b of trace(p, placed).beams) {
      for (const [R, C] of b.points) {
        const i = cellOf(p.n, R, C);
        if (i >= 0) reached.add(i);
      }
    }
    // A mirror no beam touches does nothing: it is never worth keeping.
    const useful = mine.filter((i) => reached.has(i));
    // Keep as many useful mirrors as a solution within `budget` allows.
    const within = (budget) => {
      const tryWith = (forced) => solve(p, { budget, forced, nodeLimit: 80000 });
      const all = tryWith(new Map(useful.map((i) => [i, placed[i]])));
      if (all) return all;
      const keep = new Map();
      let sol = tryWith(keep);
      if (!sol) return null;
      for (const i of useful) {
        keep.set(i, placed[i]);
        const s = tryWith(keep);
        if (s) sol = s; else keep.delete(i);
      }
      return sol;
    };
    // Aim for par first, so following hints ends in a perfect solve.
    const sol = within(p.par) || within(p.supply) || { mirrors: p.solution };
    const want = new Map(sol.mirrors);
    // First fix a wrong mirror: turn it if the solution has the other one there, else remove it.
    for (const i of mine) {
      if (want.get(i) !== placed[i]) return { cell: i, mirror: want.get(i) || '' };
    }
    // Then add a missing one, preferring a cell a beam already passes.
    const missing = sol.mirrors.filter(([i]) => !placed[i]);
    if (!missing.length) return null;
    const onPath = missing.find(([i]) => reached.has(i));
    const [cell, mirror] = onPath || missing[0];
    return { cell, mirror };
  }

  /** A saved puzzle, checked; null if it doesn't look like one. */
  function validPuzzle(p) {
    if (!p || typeof p !== 'object') return null;
    const n = p.n;
    if (!Number.isInteger(n) || n < 3 || n > 16) return null;
    if (typeof p.board !== 'string' || p.board.length !== n * n || /[^.#/\\0-9]/.test(p.board)) return null;
    if (!Array.isArray(p.emitters) || !p.emitters.length || !Array.isArray(p.receivers)) return null;
    const m = n + 2;
    const okSlot = (s) => Array.isArray(s) && s.length === 2 && s.every(Number.isInteger) && isRing(m, s[0], s[1])
      && s[0] >= 0 && s[1] >= 0 && s[0] < m && s[1] < m;
    if (!p.emitters.every((e) => okSlot(e.slot) && Number.isInteger(e.color))) return null;
    if (!p.receivers.every((e) => okSlot(e.slot) && Number.isInteger(e.color))) return null;
    if (!Number.isInteger(p.supply) || !Number.isInteger(p.par) || !Array.isArray(p.solution)) return null;
    return p;
  }

  const Beams = {
    DR, DC, REFLECT, LEVELS, LEVEL_IDS, COLOR_NAMES,
    cellOf, inward, ringSlots, trace, targets, evaluate, countPlaced, placeable, cycle,
    solve, minimal, build, generate, generator, daily, hint, validPuzzle,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Beams;
  if (typeof document === 'undefined') {
    // Run as a Web Worker, the page has puzzles generated here so it never stalls.
    if (typeof importScripts === 'function' && typeof self !== 'undefined') {
      self.onmessage = (e) => {
        const { level, seed } = e.data;
        let rand = Math.random;
        if (seed != null) {
          if (!self.Gamebox) importScripts('../shared/gamebox.js');
          rand = self.Gamebox.rng(seed);
        }
        self.postMessage({ puzzle: generate(level, rand) });
      };
    }
    return;
  }

  // ---------------------------------------------------------------- UI

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SCRIPT_URL = (document.currentScript && document.currentScript.src) || 'beams.js';
  const S = 10;       // svg units per cell
  const RW = 9;       // width of the ring of emitter and receiver slots
  const COLORS = ['#ff4f64', '#ffc83a', '#3cb6ff'];
  const LEVEL_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

  const store = Gamebox.init({
    id: 'beams',
    title: 'Beamwork',
    metric: { label: 'Best time', better: 'low', format: Gamebox.formatTime },
    modes: (id) => (id === 'daily' ? 'Daily' : `${LEVEL_LABEL[id] || id} · ${LEVELS[id] ? `${LEVELS[id].n} × ${LEVELS[id].n}` : ''}`),
    daily: true,
  });

  const $ = (id) => document.getElementById(id);
  const els = {
    board: $('board'), level: $('level'), levelLabel: $('level-label'), newGame: $('new-game'),
    undo: $('undo'), restart: $('restart'), hint: $('hint'),
    name: $('name'), time: $('time'), left: $('left'), leftStat: $('left-stat'), par: $('par'),
    best: $('best'), bestStat: $('best-stat'), status: $('status'), result: $('result'), building: $('building'),
    tabs: [...document.querySelectorAll('.tab')],
  };

  let mode = 'practice';
  let puzzle = null;
  let placed = [];
  let history = [];
  let hints = 0;
  let won = false;
  let dailyDate = null;
  let cursor = 0;
  let lastEval = null;
  let lastBeams = [];
  let genToken = 0;
  let pendingHint = null;   // a hint shown but not applied yet: { cell, mirror, text }
  let hideResult = () => {};
  const timer = Gamebox.timer(() => { els.time.textContent = Gamebox.formatTime(timer.seconds()); });
  const layers = {};

  // ---------- storage

  function persist() {
    if (!puzzle) return;
    const data = { puzzle, placed, history: history.slice(-200), hints, won, secs: Math.floor(timer.seconds()) };
    if (mode === 'daily') store.set('daily', { ...data, date: dailyDate });
    else store.set('game', data);
  }

  const used = () => countPlaced(placed);
  const started = () => !!puzzle && !won && (history.length > 0 || used() > 0);
  // Errors only show once the player has made a move.
  const moved = () => history.length > 0 || used() > 0;

  // ---------- svg helpers

  function el(name, attrs, parent) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
    if (parent) parent.appendChild(node);
    return node;
  }

  /** Ext coordinate (row or column, may be fractional) to svg units; the ring is narrower. */
  function at(v) {
    const n = puzzle.n;
    if (v <= 0.5) return RW * (v + 0.5);
    if (v >= n + 0.5) return RW + n * S + (v - n - 0.5) * RW;
    return RW + (v - 0.5) * S;
  }

  // A small shape per colour, so colours are told apart without seeing them.
  function glyph(color, cx, cy, r, parent, cls) {
    if (color === 0) return el('circle', { cx, cy, r: r * 0.8, class: cls }, parent);
    if (color === 1) {
      return el('path', { d: `M${cx} ${cy - r} L${cx + r * 0.95} ${cy + r * 0.72} L${cx - r * 0.95} ${cy + r * 0.72} Z`, class: cls }, parent);
    }
    return el('rect', { x: cx - r * 0.72, y: cy - r * 0.72, width: r * 1.44, height: r * 1.44, rx: r * 0.15, class: cls }, parent);
  }

  function mirrorShape(kind, cx, cy, fixed, parent) {
    const g = el('g', { class: `mirror${fixed ? ' fixed' : ''}` }, parent);
    if (fixed) {
      el('rect', { x: cx - 4.3, y: cy - 4.3, width: 8.6, height: 8.6, rx: 1.4, class: 'plate' }, g);
      for (const [dx, dy] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
        if ((kind === '/' && dx === dy) || (kind === '\\' && dx !== dy)) el('circle', { cx: cx + dx, cy: cy + dy, r: 0.55, class: 'screw' }, g);
      }
    }
    const h = fixed ? 3.3 : 3.7;
    const [x1, y1, x2, y2] = kind === '/' ? [cx - h, cy + h, cx + h, cy - h] : [cx - h, cy - h, cx + h, cy + h];
    el('line', { x1, y1, x2, y2, class: 'm-back' }, g);
    el('line', { x1, y1, x2, y2, class: 'm-face' }, g);
    if (!fixed) el('circle', { cx, cy, r: 0.75, class: 'pivot' }, g);
    return g;
  }

  // A red ring round a target hit by the wrong colour, with a small x badge:
  // the target's own colour and shape stay in plain view.
  function errorMark(cx, cy, r) {
    const g = el('g', { class: 'err' }, layers.errs);
    el('circle', { cx, cy, r, class: 'err-ring' }, g);
    const bx = cx + r * 0.72;
    const by = cy - r * 0.72;
    el('circle', { cx: bx, cy: by, r: 1.55, class: 'err-badge' }, g);
    el('path', { d: `M${bx - 0.7} ${by - 0.7} L${bx + 0.7} ${by + 0.7} M${bx + 0.7} ${by - 0.7} L${bx - 0.7} ${by + 0.7}`, class: 'err-x' }, g);
    return g;
  }

  // ---------- build the board (static parts)

  function buildBoard() {
    const n = puzzle.n;
    const m = n + 2;
    const size = 2 * RW + n * S;
    els.board.innerHTML = '';
    els.board.classList.remove('won');
    const svg = el('svg', { viewBox: `0 0 ${size} ${size}`, class: 'scene', role: 'img', 'aria-label': `Beamwork board, ${n} by ${n}` });
    const defs = el('defs', {}, svg);
    const blur = el('filter', { id: 'bw-glow', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
    el('feGaussianBlur', { stdDeviation: '1.4' }, blur);
    const soft = el('filter', { id: 'bw-soft', x: '-100%', y: '-100%', width: '300%', height: '300%' }, defs);
    el('feGaussianBlur', { stdDeviation: '2.2' }, soft);
    const wg = el('linearGradient', { id: 'bw-wall', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el('stop', { offset: '0', class: 'wall-top' }, wg);
    el('stop', { offset: '1', class: 'wall-bottom' }, wg);
    const mg = el('linearGradient', { id: 'bw-silver', x1: 0, y1: 0, x2: 1, y2: 1 }, defs);
    el('stop', { offset: '0', 'stop-color': '#f4f8ff' }, mg);
    el('stop', { offset: '0.5', 'stop-color': '#a9b8d0' }, mg);
    el('stop', { offset: '1', 'stop-color': '#e3ebf8' }, mg);

    el('rect', { x: 0, y: 0, width: size, height: size, class: 'panel' }, svg);
    el('rect', { x: RW - 0.6, y: RW - 0.6, width: n * S + 1.2, height: n * S + 1.2, rx: 2, class: 'field' }, svg);

    const floor = el('g', { class: 'floor' }, svg);
    for (let i = 0; i < n * n; i++) {
      const r = Math.floor(i / n);
      const c = i % n;
      const x = RW + c * S;
      const y = RW + r * S;
      const ch = puzzle.board[i];
      if (ch === '#') {
        el('rect', { x: x + 0.5, y: y + 0.5, width: S - 1, height: S - 1, rx: 1.6, class: 'wall' }, floor);
        el('path', { d: `M${x + 2} ${y + 1.4} H${x + S - 2}`, class: 'wall-shine' }, floor);
      } else {
        el('rect', { x: x + 0.45, y: y + 0.45, width: S - 0.9, height: S - 0.9, rx: 1.2, class: 'tile' }, floor);
      }
    }
    // Ring slots that hold something get a socket.
    const ring = el('g', { class: 'ring' }, svg);
    for (const e of puzzle.emitters) {
      const cx = at(e.slot[1]);
      const cy = at(e.slot[0]);
      const d = inward(m, e.slot[0], e.slot[1]);
      const g = el('g', { class: `emitter c${e.color}`, style: `--beam:${COLORS[e.color]}` }, ring);
      const rot = [0, 90, 180, 270][d];
      const body = el('g', { transform: `rotate(${rot} ${cx} ${cy})` }, g);
      // A housing with its lens on the side that faces the grid.
      el('path', { d: `M${cx - 3.1} ${cy + 3.2} L${cx - 3.1} ${cy - 0.6} L${cx - 1.5} ${cy - 3} L${cx + 1.5} ${cy - 3} L${cx + 3.1} ${cy - 0.6} L${cx + 3.1} ${cy + 3.2} Z`, class: 'housing' }, body);
      el('rect', { x: cx - 1.4, y: cy - 3.8, width: 2.8, height: 1.3, rx: 0.6, class: 'lens' }, body);
      glyph(e.color, cx + DC[d] * 0.5, cy + DR[d] * 0.5, 2.1, g, 'emit-glyph');
    }
    layers.receivers = el('g', { class: 'receivers' }, svg);
    layers.crystals = el('g', { class: 'crystals' }, svg);
    layers.beams = el('g', { class: 'beams' }, svg);
    layers.fixed = el('g', { class: 'fixed-mirrors' }, svg);
    for (let i = 0; i < n * n; i++) {
      const ch = puzzle.board[i];
      if (ch === '/' || ch === '\\') mirrorShape(ch, RW + (i % n) * S + S / 2, RW + Math.floor(i / n) * S + S / 2, true, layers.fixed);
    }
    layers.mirrors = el('g', { class: 'player-mirrors' }, svg);
    layers.targetEls = new Map();
    layers.errEls = new Map();
    // Error marks sit above the beams, so a beam crossing a target never hides one.
    layers.errs = el('g', { class: 'errs' });
    for (const t of targets(puzzle)) {
      let g;
      if (t.cell != null) {
        const cx = RW + (t.cell % n) * S + S / 2;
        const cy = RW + Math.floor(t.cell / n) * S + S / 2;
        g = el('g', { class: `target crystal c${t.color}`, style: `--beam:${COLORS[t.color]}` }, layers.crystals);
        el('circle', { cx, cy, r: 4.2, class: 'halo' }, g);
        el('path', { d: `M${cx} ${cy - 4} L${cx + 4} ${cy} L${cx} ${cy + 4} L${cx - 4} ${cy} Z`, class: 'gem' }, g);
        el('path', { d: `M${cx - 2.2} ${cy - 1.8} L${cx} ${cy - 4} L${cx + 1} ${cy - 3}`, class: 'glint' }, g);
        glyph(t.color, cx, cy, 1.9, g, 'tglyph');
        layers.errEls.set(t.key, errorMark(cx, cy, 4.6));
      } else {
        const cx = at(t.slot[1]);
        const cy = at(t.slot[0]);
        g = el('g', { class: `target receiver c${t.color}`, style: `--beam:${COLORS[t.color]}` }, layers.receivers);
        el('circle', { cx, cy, r: 4.4, class: 'halo' }, g);
        el('circle', { cx, cy, r: 3.9, class: 'socket' }, g);
        el('circle', { cx, cy, r: 3, class: 'gem' }, g);
        glyph(t.color, cx, cy, 1.9, g, 'tglyph');
        layers.errEls.set(t.key, errorMark(cx, cy, 4.2));
      }
      layers.targetEls.set(t.key, g);
    }
    svg.appendChild(layers.errs);
    layers.cursor = el('rect', { width: S - 0.4, height: S - 0.4, rx: 1.8, class: 'cursor' }, svg);
    layers.hintMark = el('rect', { width: S - 0.8, height: S - 0.8, rx: 1.8, class: 'hint-mark' }, svg);
    layers.flash = el('g', { class: 'flashes' }, svg);
    const hits = el('g', { class: 'hits' }, svg);
    for (let i = 0; i < n * n; i++) {
      el('rect', {
        x: RW + (i % n) * S, y: RW + Math.floor(i / n) * S, width: S, height: S,
        class: `hit${placeable(puzzle, i) ? ' open' : ''}`, 'data-i': i,
      }, hits);
    }
    els.board.appendChild(svg);
    lastBeams = [];
    lastEval = null;
    hideResult();
  }

  // ---------- render (the parts that change)

  function render(fromMove = false) {
    const n = puzzle.n;
    const ev = evaluate(puzzle, placed);
    // Player mirrors.
    layers.mirrors.textContent = '';
    for (let i = 0; i < n * n; i++) {
      if (placed[i]) mirrorShape(placed[i], RW + (i % n) * S + S / 2, RW + Math.floor(i / n) * S + S / 2, false, layers.mirrors);
    }
    // Beams: redraw; a beam whose path changed draws itself in.
    layers.beams.textContent = '';
    const keys = ev.trace.beams.map((b) => b.points.map((p) => p.join(',')).join(' '));
    ev.trace.beams.forEach((b, k) => {
      const pts = b.points.map(([R, C]) => `${at(C).toFixed(2)},${at(R).toFixed(2)}`).join(' ');
      const g = el('g', { class: `beam c${b.color}${fromMove && keys[k] !== lastBeams[k] ? ' fresh' : ''}`, style: `--beam:${COLORS[b.color]}` }, layers.beams);
      // 'pat' cuts each colour's own dash pattern into the core (no pathLength, so it keeps its scale).
      for (const cls of ['glow', 'core', 'hot', 'pat', 'flow']) {
        el('polyline', cls === 'flow' || cls === 'pat' ? { points: pts, class: cls } : { points: pts, class: cls, pathLength: 100 }, g);
      }
    });
    lastBeams = keys;
    // Targets.
    let newlyLit = false;
    let newError = false;
    const showErrors = moved();
    const shown = (st) => (st === 'error' && !showErrors ? 'dark' : st);
    for (const [key, raw] of ev.status) {
      const s = shown(raw);
      const g = layers.targetEls.get(key);
      const before = lastEval ? shown(lastEval.status.get(key)) : s;
      g.classList.toggle('lit', s === 'lit');
      g.classList.toggle('error', s === 'error');
      layers.errEls.get(key).classList.toggle('on', s === 'error');
      if (s === 'lit' && before !== 'lit') newlyLit = true;
      if (s === 'error' && before !== 'error') newError = true;
    }
    lastEval = ev;
    // Cursor and the pending hint's cell.
    layers.cursor.setAttribute('x', RW + (cursor % n) * S + 0.2);
    layers.cursor.setAttribute('y', RW + Math.floor(cursor / n) * S + 0.2);
    layers.hintMark.classList.toggle('on', !!pendingHint);
    if (pendingHint) {
      layers.hintMark.setAttribute('x', RW + (pendingHint.cell % n) * S + 0.4);
      layers.hintMark.setAttribute('y', RW + Math.floor(pendingHint.cell / n) * S + 0.4);
    }
    // Pills and buttons.
    els.name.textContent = mode === 'daily' ? `Daily #${Gamebox.dayNumber(dailyDate)}` : `${LEVEL_LABEL[puzzle.level] || ''} ${n}×${n}`;
    els.left.textContent = String(puzzle.supply - used());
    els.leftStat.classList.toggle('empty', puzzle.supply - used() === 0);
    els.par.textContent = String(puzzle.par);
    const best = mode === 'daily' ? null : Gamebox.best(puzzle.level);
    els.bestStat.hidden = best == null;
    if (best != null) els.best.textContent = Gamebox.formatTime(best);
    els.time.textContent = Gamebox.formatTime(timer.seconds());
    els.undo.disabled = won || !history.length;
    els.restart.disabled = won || !used();
    els.hint.disabled = won;
    const errText = !won && showErrors && ev.errors
      ? `${ev.errors === 1 ? 'A target is' : `${ev.errors} targets are`} hit by the wrong colour.`
      : '';
    els.status.textContent = pendingHint && !won ? pendingHint.text : errText;
    els.status.classList.toggle('bad', !pendingHint && !!errText);
    els.board.setAttribute('aria-label', `Board, ${ev.lit} of ${ev.total} targets lit, ${puzzle.supply - used()} mirrors left`);
    return { ev, newlyLit, newError };
  }

  // ---------- moves

  function setCell(i, to, opts = {}) {
    if (won || !placeable(puzzle, i)) return false;
    const from = placed[i] || '';
    if (from === to) return false;
    if (!from && to && used() >= puzzle.supply) {
      Gamebox.sound('error');
      Gamebox.toast('No mirrors left: take one away first');
      els.leftStat.classList.remove('shake');
      void els.leftStat.offsetWidth;
      els.leftStat.classList.add('shake');
      return false;
    }
    if (!timer.running) timer.start();
    pendingHint = null;
    placed[i] = to;
    history.push({ i, from, to, hint: !!opts.hint });
    const { ev, newlyLit, newError } = render(true);
    if (ev.solved) { finish(); return true; }
    if (newError) Gamebox.sound('error');
    else if (newlyLit) Gamebox.sound('pop');
    else if (!opts.hint) Gamebox.sound(to ? (from ? 'tap' : 'place') : 'step');
    persist();
    return true;
  }

  function tap(i) {
    if (!placeable(puzzle, i)) return;
    setCell(i, cycle(placed[i] || ''));
  }

  function undo() {
    if (won || !history.length) return;
    const step = history.pop();
    pendingHint = null;
    if (step.restart) placed = step.prev.slice();
    else placed[step.i] = step.from;
    Gamebox.sound('move');
    render(true);
    persist();
  }

  // Restart clears every mirror at once; Undo brings them back.
  function restart() {
    if (won || !used()) return;
    pendingHint = null;
    history.push({ restart: true, prev: placed.slice() });
    placed = placed.map(() => '');
    Gamebox.sound('clear');
    render(true);
    persist();
  }

  // Two steps: the first press marks the cell and says what is wrong there,
  // the second applies it. Only an applied hint counts.
  function giveHint() {
    if (won || !puzzle) return;
    if (pendingHint) {
      const h = pendingHint;
      moveCursor(h.cell, false);
      flash(h.cell);
      // Counted before the move, so a hint that solves the puzzle already counts.
      hints++;
      if (setCell(h.cell, h.mirror, { hint: true })) {
        if (!won) Gamebox.sound('flag');
      } else {
        hints--;
        pendingHint = null;
        render();
      }
      return;
    }
    const h = Beams.hint(puzzle, placed);
    if (!h) return;
    const cur = placed[h.cell] || '';
    h.text = !h.mirror ? 'The marked mirror is in the way. Press Hint again to remove it.'
      : cur ? 'The marked mirror faces the wrong way. Press Hint again to flip it.'
      : 'A mirror belongs on the marked cell. Press Hint again to place it.';
    pendingHint = h;
    Gamebox.sound('tap');
    moveCursor(h.cell, false);
  }

  function flash(i) {
    const n = puzzle.n;
    const ring = el('rect', { x: RW + (i % n) * S + 0.4, y: RW + Math.floor(i / n) * S + 0.4, width: S - 0.8, height: S - 0.8, rx: 1.8, class: 'flash' }, layers.flash);
    setTimeout(() => ring.remove(), 1200);
  }

  function moveCursor(i, show = true) {
    cursor = i;
    els.board.classList.toggle('kbd', show);
    render();
  }

  // ---------- the end

  function shareText(secs, perfect, streak) {
    const res = perfect ? `⭐ ${Gamebox.formatTime(secs)}` : `✨ ${Gamebox.formatTime(secs)} (${used()} mirrors, par ${puzzle.par})`;
    return `Beamwork #${Gamebox.dayNumber(dailyDate)} ${res}${hints ? ' 💡' : ''}${streak ? ` 🔥${streak}` : ''}`;
  }

  function finish() {
    timer.stop();
    won = true;
    const secs = Math.floor(timer.seconds());
    const daily = mode === 'daily';
    const perfect = used() <= puzzle.par;
    const rec = Gamebox.record({
      mode: daily ? 'daily' : puzzle.level,
      won: true,
      value: secs,
      daily,
      noBest: hints > 0,
      text: daily ? (info) => shareText(secs, perfect, info.dailyStreak) : null,
    });
    persist();
    render();
    els.board.classList.add('won');
    Gamebox.sound('win');
    showEnd(rec, 900);
  }

  function showEnd(rec, delay = 0) {
    const secs = Math.floor(timer.seconds());
    const daily = mode === 'daily';
    const perfect = used() <= puzzle.par;
    const lines = [
      perfect ? `${used()} mirror${used() === 1 ? '' : 's'}, right on par` : `${used()} mirrors, par is ${puzzle.par}`,
      `Time ${Gamebox.formatTime(secs)}`,
    ];
    if (hints) lines.push(`${hints} hint${hints === 1 ? '' : 's'} used, so no best time`);
    if (daily) lines.push('A new puzzle arrives tomorrow.');
    const actions = daily
      ? [{ label: 'Play practice', primary: true, onClick: () => setMode('practice') }]
      : [{ label: 'New game', primary: true, onClick: () => newPractice(true) }];
    actions.push({ label: 'View board', onClick: () => hideResult() });
    const today = daily && Gamebox.dailyToday();
    hideResult = Gamebox.showResult(els.result, {
      badge: perfect ? '⭐' : '✨',
      title: perfect ? 'Perfect!' : 'All lit!',
      lines,
      newBest: !!(rec && rec.newBest),
      newBestText: 'New best time!',
      share: daily ? (today && today.text) || shareText(secs, perfect, 0) : null,
      actions,
      delay,
    });
  }

  // ---------- games and modes

  function load(data) {
    puzzle = data.puzzle;
    const size = puzzle.n * puzzle.n;
    placed = Array.from({ length: size }, (_, i) => (Array.isArray(data.placed) && ['/', '\\'].includes(data.placed[i]) && placeable(puzzle, i) ? data.placed[i] : ''));
    history = Array.isArray(data.history) ? data.history : [];
    hints = data.hints || 0;
    won = false;
    pendingHint = null;
    cursor = Math.min(cursor, size - 1);
    timer.reset(data.secs || 0);
    buildBoard();
    render();
    if (data.won && evaluate(puzzle, placed).solved) {
      won = true;
      els.board.classList.add('won');
      render();
      showEnd(null);
    }
  }

  // Generating a hard puzzle can take a second on a slow phone. A worker (this
  // same script) does it off the page's thread; without workers the search runs
  // here in slices of about a frame. Either way "Building puzzle…" shows meanwhile.
  let genWorker = null;
  function generateThen(level, seed, done) {
    const token = ++genToken;
    if (genWorker) { genWorker.terminate(); genWorker = null; }
    els.board.classList.add('busy');
    const shown = setTimeout(() => { if (token === genToken) els.building.hidden = false; }, 120);
    const finish = (p) => {
      if (token !== genToken) return;
      clearTimeout(shown);
      els.board.classList.remove('busy');
      els.building.hidden = true;
      done(p);
    };
    const inPage = () => {
      if (token !== genToken) return;
      const gen = Beams.generator(level, seed == null ? Math.random : Gamebox.rng(seed));
      const slice = () => {
        if (token !== genToken) return;
        const t0 = performance.now();
        let r;
        do r = gen.step(1); while (r === undefined && performance.now() - t0 < 12);
        if (r === undefined) setTimeout(slice, 0); else finish(r);
      };
      setTimeout(slice, 30);
    };
    let w = null;
    try { w = new Worker(SCRIPT_URL); } catch (_) { w = null; }
    if (!w) { inPage(); return; }
    genWorker = w;
    const drop = () => { w.terminate(); if (genWorker === w) genWorker = null; };
    w.onmessage = (e) => { drop(); finish(e.data.puzzle); };
    w.onerror = (e) => { e.preventDefault(); drop(); inPage(); };
    w.postMessage({ level, seed });
  }

  async function newPractice(skipConfirm = false) {
    if (mode !== 'practice') return;
    if (!skipConfirm && started()) {
      const ok = await Gamebox.confirm({ title: 'Start a new game?', message: 'Your current game will be lost.', ok: 'New game' });
      if (!ok) { els.level.value = puzzle.level; return; }
    }
    const level = els.level.value;
    store.set('level', level);
    generateThen(level, null, (p) => {
      if (mode !== 'practice') return;
      load({ puzzle: p });
      persist();
    });
  }

  function loadDaily() {
    const today = Gamebox.today();
    dailyDate = today;
    const saved = store.get('daily');
    if (saved && saved.date === today && validPuzzle(saved.puzzle)) { load(saved); return; }
    generateThen('medium', Gamebox.dailySeed('beams', today), (p) => {
      if (mode !== 'daily') return;
      p.level = 'medium';
      load({ puzzle: p });
      persist();
    });
  }

  function loadPractice() {
    const saved = store.get('game');
    if (saved && validPuzzle(saved.puzzle) && !saved.won) {
      if (LEVELS[saved.puzzle.level]) els.level.value = saved.puzzle.level;
      load(saved);
      return;
    }
    newPractice(true);
  }

  function setMode(m) {
    if (puzzle) persist();
    mode = m;
    store.set('mode', m);
    for (const t of els.tabs) t.setAttribute('aria-pressed', String(t.dataset.mode === m));
    els.levelLabel.hidden = m === 'daily';
    els.newGame.hidden = m === 'daily';
    if (m === 'daily') loadDaily(); else loadPractice();
  }

  // ---------- input

  els.board.addEventListener('click', (e) => {
    const hit = e.target.closest && e.target.closest('.hit');
    if (!hit || !puzzle) return;
    const i = Number(hit.dataset.i);
    cursor = i;
    els.board.classList.remove('kbd');
    tap(i);
  });

  document.addEventListener('keydown', (e) => {
    if (!puzzle || Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    const k = e.key;
    // '/' and '\' may need Shift or AltGr on some layouts, so modifiers are allowed for them.
    if (k === '/' || k === '\\') {
      if (e.ctrlKey && !e.altKey) return;
      e.preventDefault();
      els.board.classList.add('kbd');
      setCell(cursor, placed[cursor] === k ? '' : k);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z' && !e.altKey) { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const n = puzzle.n;
    const r = Math.floor(cursor / n);
    const c = cursor % n;
    const arrows = { ArrowUp: [r - 1, c], ArrowDown: [r + 1, c], ArrowLeft: [r, c - 1], ArrowRight: [r, c + 1] };
    if (arrows[k]) {
      // Arrows inside the mode tabs or the level menu keep their own meaning.
      if (e.target.closest && e.target.closest('.tabs, select')) return;
      e.preventDefault();
      const [nr, nc] = arrows[k];
      moveCursor(Math.max(0, Math.min(n - 1, nr)) * n + Math.max(0, Math.min(n - 1, nc)));
      return;
    }
    if ((k === ' ' || k === 'Enter') && (e.target === document.body || e.target === els.board)) {
      e.preventDefault();
      els.board.classList.add('kbd');
      tap(cursor);
      return;
    }
    if (k === 'Backspace' || k === 'Delete') { setCell(cursor, ''); return; }
    const lk = k.toLowerCase();
    if (lk === 'u' || lk === 'z') undo();
    else if (lk === 'h') giveHint();
    else if (lk === 'r') restart();
    else if (lk === 'n' && mode === 'practice') newPractice();
    else if (k === 'Escape') els.board.classList.remove('kbd');
  });

  els.newGame.addEventListener('click', () => newPractice());
  els.level.addEventListener('change', () => newPractice());
  els.undo.addEventListener('click', undo);
  els.restart.addEventListener('click', restart);
  els.hint.addEventListener('click', giveHint);
  for (const t of els.tabs) t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { persist(); return; }
    if (mode === 'daily' && dailyDate !== Gamebox.today() && !started()) loadDaily();
  });
  window.addEventListener('pagehide', persist);

  // ---------- start

  if (LEVELS[store.get('level')]) els.level.value = store.get('level');
  const param = Gamebox.param('mode');
  setMode(param === 'daily' || param === 'practice' ? param : (store.get('mode') === 'daily' ? 'daily' : 'practice'));
})();
