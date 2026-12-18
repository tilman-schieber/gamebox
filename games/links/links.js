/* Glowline — rules, puzzle generator, solver and browser UI.
 *
 * A square grid holds pairs of coloured dots. Draw a line from each dot to its
 * partner through orthogonally adjacent cells. Lines never cross, and a level is
 * solved when every pair is joined and every cell is filled. Cells are numbered
 * row by row, i = r * n + c. A pair k owns the endpoints pairs[k] = [a, b]; the
 * player's line for it is paths[k], a list of cells starting at one of its dots.
 */
(function () {
  'use strict';

  const SIZES = [5, 6, 7, 8, 9];
  const LEVELS = 60;
  // How many pairs a board of each size gets, as [min, max].
  const PAIRS = { 5: [4, 5], 6: [5, 6], 7: [7, 8], 8: [8, 9], 9: [10, 11] };

  const Links = {
    SIZES, LEVELS, PAIRS,

    /** Small seeded generator (mulberry32): the same seed always gives the same level. */
    rng(seed) {
      let s = seed >>> 0;
      return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    },

    levelSeed(n, level) {
      return (Math.imul(n, 0x9e3779b1) ^ Math.imul(level + 1, 0x85ebca6b) ^ 0x1234567) >>> 0;
    },

    neighbors(n, i) {
      const r = Math.floor(i / n);
      const c = i % n;
      const out = [];
      if (r > 0) out.push(i - n);
      if (c < n - 1) out.push(i + 1);
      if (r < n - 1) out.push(i + n);
      if (c > 0) out.push(i - 1);
      return out;
    },

    adjacent(n, a, b) {
      const dr = Math.abs(Math.floor(a / n) - Math.floor(b / n));
      const dc = Math.abs((a % n) - (b % n));
      return dr + dc === 1;
    },

    /** Does a line touch itself (two non-consecutive cells side by side)? */
    selfTouching(n, line) {
      const at = new Map(line.map((c, i) => [c, i]));
      for (let i = 0; i < line.length; i++) {
        for (const nb of Links.neighbors(n, line[i])) {
          const j = at.get(nb);
          if (j !== undefined && Math.abs(j - i) > 1) return true;
        }
      }
      return false;
    },

    /**
     * Cover the grid with about k lines of 3+ cells. Every cell starts as its own
     * line; lines are joined end to end, shortest first. While possible a join must
     * not make a line touch itself (such covers nearly always have one solution);
     * after that any join is allowed until no short line is left and k is reached.
     * Returns the lines, or null when a line shorter than 3 is left over.
     */
    cover(n, k, rand) {
      const N = n * n;
      const lines = [];
      const lineOf = new Int32Array(N);
      for (let i = 0; i < N; i++) {
        lines.push([i]);
        lineOf[i] = i;
      }
      let count = N;
      const shuffle = (a) => {
        for (let i = a.length - 1; i > 0; i--) {
          const j = Math.floor(rand() * (i + 1));
          const t = a[i];
          a[i] = a[j];
          a[j] = t;
        }
        return a;
      };
      const touches = (A, B, e, f) => {
        const inB = new Set(B);
        for (const a of A) {
          for (const x of Links.neighbors(n, a)) if (inB.has(x) && !(a === e && x === f)) return true;
        }
        return false;
      };
      const join = (allowTouch, onlyShort) => {
        const alive = shuffle(lines.filter(Boolean)).sort((a, b) => a.length - b.length);
        for (const line of alive) {
          if (onlyShort && line.length >= 3) break;
          const id = lineOf[line[0]];
          const ends = line.length === 1 ? [line[0]] : [line[0], line[line.length - 1]];
          const cands = [];
          for (const e of ends) {
            for (const f of Links.neighbors(n, e)) {
              const B = lines[lineOf[f]];
              if (lineOf[f] !== id && (B[0] === f || B[B.length - 1] === f)) cands.push([e, f]);
            }
          }
          for (const [e, f] of shuffle(cands)) {
            const A = lines[id][lines[id].length - 1] === e ? lines[id] : lines[id].slice().reverse();
            const j = lineOf[f];
            const B = lines[j][0] === f ? lines[j] : lines[j].slice().reverse();
            if (!allowTouch && touches(A, B, e, f)) continue;
            lines[id] = A.concat(B);
            lines[j] = null;
            for (const c of B) lineOf[c] = id;
            count--;
            return true;
          }
        }
        return false;
      };
      while (count > k && join(false, false));
      while (lines.some((l) => l && l.length < 3) && join(true, true));
      while (count > k && join(true, false));
      const out = lines.filter(Boolean);
      return out.some((l) => l.length < 3) ? null : out;
    },

    /**
     * A puzzle with exactly one solution: random covers are made until the
     * solver finds just one way to fill the board.
     */
    generate(n, rand = Math.random) {
      const [lo, hi] = PAIRS[n] || [Math.round(n * 1.1), Math.round(n * 1.3)];
      for (let attempt = 0; attempt < 5000; attempt++) {
        const k = lo + Math.floor(rand() * (hi - lo + 1));
        const lines = Links.cover(n, k, rand);
        if (!lines || lines.length > hi + 2) continue;
        const puzzle = { n, pairs: lines.map((l) => [l[0], l[l.length - 1]]) };
        const res = Links.solve(puzzle, 2, 20000);
        if (res.count === 1 && !res.aborted) {
          puzzle.solution = res.solutions[0];
          return puzzle;
        }
      }
      throw new Error('no puzzle found');
    },

    /** Numbered level `level` (0-based) for size n; always the same puzzle. */
    level(n, level) {
      const key = `${n}:${level}`;
      if (!Links.cache.has(key)) Links.cache.set(key, Links.generate(n, Links.rng(Links.levelSeed(n, level))));
      return Links.cache.get(key);
    },
    cache: new Map(),

    /**
     * Count solutions up to `limit` by growing each line from its first dot.
     * Returns { count, solutions, aborted } where a solution is a list of lines.
     */
    solve(puzzle, limit = 2, maxNodes = 200000) {
      const { n, pairs } = puzzle;
      const N = n * n;
      const K = pairs.length;
      const nb = [];
      for (let i = 0; i < N; i++) nb.push(Links.neighbors(n, i));
      const owner = new Int8Array(N).fill(-1);
      const head = [];
      const target = [];
      const done = new Array(K).fill(false);
      const lines = [];
      pairs.forEach(([a, b], k) => {
        owner[a] = k;
        owner[b] = k;
        head.push(a);
        target.push(b);
        lines.push([a]);
      });
      let empty = N - 2 * K;
      const solutions = [];
      let nodes = 0;
      let aborted = false;
      const region = new Int16Array(N);
      const queue = new Int16Array(N);
      const isEnd = new Int32Array(N); // bit k: an open head or target of pair k

      function feasible() {
        isEnd.fill(0);
        for (let k = 0; k < K; k++) {
          if (done[k]) continue;
          isEnd[head[k]] |= 1 << k;
          isEnd[target[k]] |= 1 << k;
        }
        // Every empty cell needs two ways out.
        for (let i = 0; i < N; i++) {
          if (owner[i] !== -1) continue;
          let exits = 0;
          for (const j of nb[i]) if (owner[j] === -1 || isEnd[j]) exits++;
          if (exits < 2) return false;
        }
        // Each empty region must be fillable by a pair whose ends both touch it,
        // and each open pair needs its two ends in one region (or side by side).
        region.fill(-1);
        let okPairs = 0;
        for (let k = 0; k < K; k++) {
          if (!done[k] && nb[head[k]].includes(target[k])) okPairs |= 1 << k;
        }
        let r = 0;
        for (let s = 0; s < N; s++) {
          if (owner[s] !== -1 || region[s] !== -1) continue;
          let hm = 0;
          let tm = 0;
          let qh = 0;
          let qt = 0;
          queue[qt++] = s;
          region[s] = r;
          while (qh < qt) {
            const i = queue[qh++];
            for (const j of nb[i]) {
              if (owner[j] === -1) {
                if (region[j] === -1) {
                  region[j] = r;
                  queue[qt++] = j;
                }
              } else if (isEnd[j]) {
                const k = owner[j];
                if (head[k] === j) hm |= 1 << k;
                if (target[k] === j) tm |= 1 << k;
              }
            }
          }
          const both = hm & tm;
          if (!both) return false;
          okPairs |= both;
          r++;
        }
        for (let k = 0; k < K; k++) if (!done[k] && !(okPairs & (1 << k))) return false;
        return true;
      }

      function movesOf(k) {
        const out = [];
        for (const c of nb[head[k]]) if (owner[c] === -1 || c === target[k]) out.push(c);
        return out;
      }

      function rec() {
        if (++nodes > maxNodes) {
          aborted = true;
          return;
        }
        let best = -1;
        let bestMoves = null;
        for (let k = 0; k < K; k++) {
          if (done[k]) continue;
          const m = movesOf(k);
          if (m.length === 0) return;
          if (!bestMoves || m.length < bestMoves.length) {
            best = k;
            bestMoves = m;
            if (m.length === 1) break;
          }
        }
        if (best < 0) {
          if (empty === 0) solutions.push(lines.map((l) => l.slice()));
          return;
        }
        const k = best;
        const from = head[k];
        for (const c of bestMoves) {
          lines[k].push(c);
          if (c === target[k]) {
            done[k] = true;
            if (feasible()) rec();
            done[k] = false;
          } else {
            owner[c] = k;
            head[k] = c;
            empty--;
            if (feasible()) rec();
            empty++;
            head[k] = from;
            owner[c] = -1;
          }
          lines[k].pop();
          if (solutions.length >= limit || aborted) return;
        }
      }

      if (feasible()) rec();
      return { count: solutions.length, solutions, aborted };
    },

    // ---------- play

    newGame(puzzle) {
      return { n: puzzle.n, pairs: puzzle.pairs, solution: puzzle.solution, paths: puzzle.pairs.map(() => []) };
    },

    /** Pair whose dot sits on cell i, or -1. */
    endpointOf(game, i) {
      return game.pairs.findIndex(([a, b]) => a === i || b === i);
    },

    /** Pair whose line covers cell i, or -1. */
    ownerOf(game, i) {
      return game.paths.findIndex((p) => p.includes(i));
    },

    isConnected(game, k) {
      const p = game.paths[k];
      if (p.length < 2) return false;
      const [a, b] = game.pairs[k];
      return (p[0] === a && p[p.length - 1] === b) || (p[0] === b && p[p.length - 1] === a);
    },

    connectedCount(game) {
      let c = 0;
      for (let k = 0; k < game.pairs.length; k++) if (Links.isConnected(game, k)) c++;
      return c;
    },

    /** Cells covered by a line of at least two cells. */
    filledCount(game) {
      const seen = new Set();
      for (const p of game.paths) if (p.length >= 2) for (const c of p) seen.add(c);
      return seen.size;
    },

    isSolved(game) {
      return Links.connectedCount(game) === game.pairs.length && Links.filledCount(game) === game.n * game.n;
    },

    /**
     * Start drawing at cell i: a dot starts its pair's line afresh; a cell on a
     * line picks that line up there. Returns a drag { color, path } or null.
     */
    beginDrag(game, i) {
      const e = Links.endpointOf(game, i);
      if (e >= 0) {
        // Picking up the free end of an unfinished line carries on drawing it.
        const p = game.paths[e];
        if (p.length > 1 && p[p.length - 1] === i && !Links.isConnected(game, e)) return { color: e, path: p.slice() };
        return { color: e, path: [i] };
      }
      const k = Links.ownerOf(game, i);
      if (k < 0) return null;
      const p = game.paths[k];
      return { color: k, path: p.slice(0, p.indexOf(i) + 1) };
    },

    /** Move the drawing end to the neighbouring cell i. Returns the new drag (or the same one). */
    stepDrag(game, drag, i) {
      const { color, path } = drag;
      const last = path[path.length - 1];
      if (i === last || i < 0 || i >= game.n * game.n || !Links.adjacent(game.n, last, i)) return drag;
      const back = path.indexOf(i);
      if (back >= 0) return { color, path: path.slice(0, back + 1) };
      const [a, b] = game.pairs[color];
      // A line that has reached its partner stops there.
      if (path.length > 1 && (last === a || last === b)) return drag;
      const e = Links.endpointOf(game, i);
      if (e >= 0 && e !== color) return drag;
      return { color, path: [...path, i] };
    },

    /** The lines with the drag applied: other lines are cut back where the drag crosses them. */
    applyDrag(game, drag) {
      const used = new Set(drag.path);
      const paths = game.paths.map((p, k) => {
        if (k === drag.color) return drag.path.length > 1 ? drag.path.slice() : [];
        const cut = p.findIndex((c) => used.has(c));
        return cut < 0 ? p : p.slice(0, cut);
      });
      return { ...game, paths };
    },

    /** Lay one line of the solution, preferring pairs not yet joined. Returns { game, color } or null. */
    hint(game) {
      if (!game.solution) return null;
      const same = (k) => {
        const p = game.paths[k];
        const s = game.solution[k];
        return p.length === s.length && (p.every((c, i) => c === s[i]) || p.every((c, i) => c === s[s.length - 1 - i]));
      };
      let pick = -1;
      for (let k = 0; k < game.pairs.length && pick < 0; k++) if (!Links.isConnected(game, k)) pick = k;
      for (let k = 0; k < game.pairs.length && pick < 0; k++) if (!same(k)) pick = k;
      if (pick < 0) return null;
      return { game: Links.applyDrag(game, { color: pick, path: game.solution[pick].slice() }), color: pick };
    },

    // ---------- daily, progress, symbols

    /** Board size of the daily by weekday (0 = Sunday): small early in the week, big at the weekend. */
    DAILY_SIZES: [9, 5, 6, 7, 7, 8, 9],
    dailySize(weekday) {
      return Links.DAILY_SIZES[((weekday % 7) + 7) % 7];
    },

    /** The daily level: a size picked by weekday, generated from the day's random stream. */
    dailyPuzzle(weekday, rand) {
      return Links.generate(Links.dailySize(weekday), rand);
    },

    /** The first unsolved level after idx (wrapping round), or simply the next one if all are solved. */
    nextUnsolved(idx, solved, total = LEVELS) {
      for (let s = 1; s <= total; s++) {
        const j = (idx + s) % total;
        if (!solved.has(j)) return j;
      }
      return (idx + 1) % total;
    },

    /** Letter drawn on a pair's dots for players who cannot tell the colours apart. */
    symbol(k) {
      return String.fromCharCode(65 + (k % 26));
    },

    /** Did two sets of lines differ? Used to keep no-op drags out of the undo history. */
    samePaths(a, b) {
      return a.length === b.length && a.every((p, k) => p.length === b[k].length && p.every((c, i) => c === b[k][i]));
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Links;
  if (typeof document === 'undefined') return;

  // ---------- browser UI

  const store = Gamebox.init({
    id: 'links',
    title: 'Glowline',
    metric: { label: 'Best time', better: 'low', format: Gamebox.formatTime },
    modes: (id) => (id === 'daily' ? 'Daily' : `${id}×${id}`),
    daily: true,
    // "Reset statistics" also forgets the per-level best times.
    onReset: () => { store.remove('bests'); render(); },
  });

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const U = 100; // board units per cell
  const PAD = 10;
  // Pair colours are the same in both themes so a level always looks the same.
  const COLORS = ['#ff3b5c', '#2f80ff', '#1fc46b', '#ffc21a', '#ff7a1a', '#9b5cff', '#12c8e0',
    '#ff5cc8', '#8fd01a', '#0fa89a', '#b5784a', '#5b5bf0', '#c0174e', '#7d8aa0'];
  const reduceMotion = Gamebox.reducedMotion;
  const HISTORY_MAX = 60;

  const $ = (id) => document.getElementById(id);
  const els = {
    size: $('size'), level: $('level'), prev: $('prev'), next: $('next'), hint: $('hint'), reset: $('reset'),
    undo: $('undo'), symbols: $('symbols'), progress: $('progress'), dailyName: $('daily-name'),
    pairs: $('pairs'), fill: $('fill'), fillBar: $('fill-bar'), time: $('time'), best: $('best'), bestStat: $('best-stat'),
    wrap: $('board-wrap'), board: $('board'), fx: $('fx'), loupe: $('loupe'), status: $('status'), result: $('result'),
    tabs: [...document.querySelectorAll('.tab[data-mode]')],
  };

  let mode = 'practice'; // or 'daily'
  let dailyKey = null;   // date of the daily on the board
  let n = 7;
  let levelIdx = 0;
  let game = null; // committed state
  let view = null; // state shown (committed + drag in progress)
  let drag = null;
  let dragPointer = null;
  let cursor = 0;
  let lastCell = 0; // where the last line ended: the win ripple starts here
  let keyDrawing = false;
  let showCursor = false;
  let won = false;
  let hintsUsed = 0;
  let history = []; // earlier paths, for undo
  let combo = 0;
  let lastLinkAt = 0;
  let resultTimer = null;
  let hideResult = null;
  const shapes = {}; // svg elements
  const timer = Gamebox.timer((secs) => { els.time.textContent = Gamebox.formatTime(secs); });

  // ---------- storage

  // Old un-namespaced keys from before Gamebox: fold them into this game's store once.
  (function migrate() {
    store.migrate('links-size', 'size', (v) => parseInt(v, 10) || null);
    const solved = store.get('solved', {});
    const levels = store.get('levels', {});
    const bests = store.get('bests', {});
    let stats = null;
    for (const size of SIZES) {
      const rawSolved = Gamebox.readRaw(`links-solved-${size}`);
      if (rawSolved != null) {
        try { solved[size] = [...new Set([...(solved[size] || []), ...JSON.parse(rawSolved)])].sort((a, b) => a - b); } catch { /* broken: skip */ }
        Gamebox.removeRaw(`links-solved-${size}`);
      }
      const rawLevel = Gamebox.readRaw(`links-level-${size}`);
      if (rawLevel != null) {
        if (levels[size] == null && Number.isFinite(parseInt(rawLevel, 10))) levels[size] = parseInt(rawLevel, 10);
        Gamebox.removeRaw(`links-level-${size}`);
      }
      for (let lv = 0; lv < LEVELS; lv++) {
        const raw = Gamebox.readRaw(`links-best-${size}-${lv}`);
        if (raw == null) continue;
        const v = parseInt(raw, 10);
        const key = `${size}-${lv}`;
        if (Number.isFinite(v) && (bests[key] == null || v < bests[key])) bests[key] = v;
        Gamebox.removeRaw(`links-best-${size}-${lv}`);
        // The fastest level of a size becomes that size's best time in the stats.
        if (Number.isFinite(v)) {
          stats = stats || Gamebox.loadStats();
          const m = stats.modes[size] || (stats.modes[size] = { played: 0, won: 0, streak: 0, maxStreak: 0, best: null, total: 0, last: null });
          if (m.best == null || v < m.best) m.best = v;
        }
      }
    }
    store.set('solved', solved);
    store.set('levels', levels);
    store.set('bests', bests);
    if (stats) store.set('stats', stats);
  })();

  function solvedSet(size) {
    return new Set(store.get('solved', {})[size] || []);
  }
  function markSolved(size, idx) {
    const all = store.get('solved', {});
    const s = new Set(all[size] || []);
    s.add(idx);
    all[size] = [...s].sort((a, b) => a - b);
    store.set('solved', all);
  }
  const bestKey = () => `${n}-${levelIdx}`;
  function loadBest() {
    if (mode === 'daily') return null;
    const v = store.get('bests', {})[bestKey()];
    return Number.isFinite(v) ? v : null;
  }
  function saveBest(secs) {
    const all = store.get('bests', {});
    all[bestKey()] = secs;
    store.set('bests', all);
  }

  const progressName = () => (mode === 'daily' ? 'daily-progress' : 'practice-progress');
  /** Keep the board, time, hints and undo history so a reload carries on. */
  function saveProgress() {
    if (!game) return;
    const data = {
      n, level: levelIdx, date: dailyKey, paths: game.paths, secs: Math.floor(timer.seconds()),
      hints: hintsUsed, history: history.slice(-20), won, last: lastCell,
    };
    // An untouched practice level needs no saving; the daily always keeps its date.
    if (mode === 'practice' && !won && !started()) store.remove(progressName());
    else store.set(progressName(), data);
  }

  /** Has the player done anything on this board? */
  const started = () => timer.seconds() > 0 || game.paths.some((p) => p.length) || history.length > 0;
  const inProgress = () => !won && started();

  // ---------- svg helpers

  function el(name, attrs, parent) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (parent) parent.appendChild(node);
    return node;
  }
  const cx = (i) => (i % n) * U + U / 2;
  const cy = (i) => Math.floor(i / n) * U + U / 2;
  function lineD(path) {
    if (path.length < 2) return '';
    return path.map((c, k) => `${k ? 'L' : 'M'}${cx(c)} ${cy(c)}`).join(' ');
  }
  const colorOf = (k) => COLORS[k % COLORS.length];
  // Dark letters on light dots, white on dark ones.
  function inkOn(hex) {
    const v = parseInt(hex.slice(1), 16);
    const lum = 0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255);
    return lum > 150 ? '#1b1b1b' : '#ffffff';
  }

  // ---------- build and render

  function build() {
    const svg = els.board;
    svg.innerHTML = '';
    const size = n * U;
    svg.setAttribute('viewBox', `${-PAD} ${-PAD} ${size + 2 * PAD} ${size + 2 * PAD}`);
    const defs = el('defs', {}, svg);
    const f = el('filter', { id: 'lk-glow', x: '-20%', y: '-20%', width: '140%', height: '140%' }, defs);
    el('feGaussianBlur', { stdDeviation: 9 }, f);
    const scene = el('g', { id: 'lk-scene' }, svg);
    el('rect', { x: -PAD, y: -PAD, width: size + 2 * PAD, height: size + 2 * PAD, rx: 26, class: 'bg' }, scene);
    const cellsG = el('g', { class: 'cells' }, scene);
    shapes.cells = [];
    for (let i = 0; i < n * n; i++) {
      const r = el('rect', { x: (i % n) * U + 4, y: Math.floor(i / n) * U + 4, width: U - 8, height: U - 8, rx: 16, class: 'cell' }, cellsG);
      shapes.cells.push(r);
    }
    const glowG = el('g', { class: 'glows', filter: 'url(#lk-glow)' }, scene);
    const linesG = el('g', { class: 'lines' }, scene);
    shapes.glow = [];
    shapes.line = [];
    shapes.shine = [];
    shapes.dots = [];
    game.pairs.forEach((_, k) => {
      const color = colorOf(k);
      shapes.glow.push(el('path', { class: 'glow', stroke: color }, glowG));
      const g = el('g', { class: 'line' }, linesG);
      shapes.line.push(el('path', { class: 'body', stroke: color }, g));
      shapes.shine.push(el('path', { class: 'shine' }, g));
    });
    shapes.pulse = el('g', { class: 'pulses' }, scene);
    const dotsG = el('g', { class: 'dots' }, scene);
    game.pairs.forEach(([a, b], k) => {
      const color = colorOf(k);
      for (const c of [a, b]) {
        const g = el('g', { class: 'dot', transform: `translate(${cx(c)} ${cy(c)})` }, dotsG);
        const inner = el('g', { class: 'dot-inner' }, g);
        el('circle', { r: 36, class: 'dot-ring', stroke: color }, inner);
        el('circle', { r: 27, fill: color, class: 'dot-core' }, inner);
        el('circle', { r: 8, cx: -8, cy: -9, class: 'dot-shine' }, inner);
        el('text', { class: 'dot-symbol', fill: inkOn(color), y: 1 }, inner).textContent = Links.symbol(k);
        shapes.dots[c] = { g, inner, k };
      }
    });
    shapes.head = el('circle', { r: 44, class: 'head', visibility: 'hidden' }, scene);
    shapes.cursor = el('rect', { width: U, height: U, rx: 18, class: 'cursor', visibility: 'hidden' }, svg);

    els.loupe.innerHTML = '';
    shapes.loupeSvg = el('svg', { viewBox: '0 0 100 100' }, els.loupe);
    el('use', { href: '#lk-scene' }, shapes.loupeSvg);
  }

  function render() {
    const owner = new Array(n * n).fill(-1);
    view.paths.forEach((p, k) => { if (p.length > 1) for (const c of p) owner[c] = k; });
    shapes.cells.forEach((r, i) => {
      const k = owner[i];
      if (k >= 0) {
        r.style.fill = colorOf(k);
        r.classList.add('owned');
      } else {
        r.style.fill = '';
        r.classList.remove('owned');
      }
    });
    view.paths.forEach((p, k) => {
      const d = lineD(p);
      shapes.glow[k].setAttribute('d', d);
      shapes.line[k].setAttribute('d', d);
      shapes.shine[k].setAttribute('d', d);
      const linked = Links.isConnected(view, k);
      for (const c of game.pairs[k]) shapes.dots[c].g.classList.toggle('linked', linked);
    });
    if (drag) {
      const end = drag.path[drag.path.length - 1];
      shapes.head.setAttribute('cx', cx(end));
      shapes.head.setAttribute('cy', cy(end));
      shapes.head.setAttribute('fill', colorOf(drag.color));
      shapes.head.setAttribute('visibility', 'visible');
    } else {
      shapes.head.setAttribute('visibility', 'hidden');
    }
    shapes.cursor.setAttribute('x', (cursor % n) * U);
    shapes.cursor.setAttribute('y', Math.floor(cursor / n) * U);
    shapes.cursor.setAttribute('visibility', showCursor ? 'visible' : 'hidden');
    shapes.cursor.classList.toggle('drawing', keyDrawing);

    const linked = Links.connectedCount(view);
    const fill = Math.round((100 * Links.filledCount(view)) / (n * n));
    els.pairs.textContent = `${linked}/${game.pairs.length}`;
    els.fill.textContent = `${fill}%`;
    els.fillBar.style.width = `${fill}%`;
    const best = loadBest();
    els.bestStat.hidden = best === null;
    if (best !== null) els.best.textContent = Gamebox.formatTime(best);
    els.hint.disabled = won;
    els.reset.disabled = won || !game.paths.some((p) => p.length);
    els.undo.disabled = won || history.length === 0;
  }

  // ---------- juice

  function boardPoint(i) {
    // Cell centre in pixels relative to the board wrapper.
    const box = els.board.getBoundingClientRect();
    const wrapBox = els.wrap.getBoundingClientRect();
    const scale = box.width / (n * U + 2 * PAD);
    return { x: box.left - wrapBox.left + (cx(i) + PAD) * scale, y: box.top - wrapBox.top + (cy(i) + PAD) * scale, scale };
  }

  function burst(i, color, count = 12, spread = 1) {
    if (reduceMotion) return;
    const { x, y, scale } = boardPoint(i);
    for (let q = 0; q < count; q++) {
      const p = document.createElement('span');
      p.className = 'spark';
      p.style.background = color;
      p.style.color = color;
      p.style.left = `${x}px`;
      p.style.top = `${y}px`;
      const size = 4 + Math.random() * 6;
      p.style.width = p.style.height = `${size}px`;
      els.fx.appendChild(p);
      const ang = Math.random() * Math.PI * 2;
      const dist = (40 + Math.random() * 70) * scale * 1.3 * spread;
      const anim = p.animate([
        { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
        { transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) scale(0.2)`, opacity: 0 },
      ], { duration: 500 + Math.random() * 400, easing: 'cubic-bezier(.2,.7,.3,1)' });
      anim.onfinish = () => p.remove();
    }
  }

  function popText(i, text, color, big = false) {
    const { x, y } = boardPoint(i);
    const t = document.createElement('span');
    t.className = big ? 'pop big' : 'pop';
    t.textContent = text;
    t.style.left = `${x}px`;
    t.style.top = `${y}px`;
    t.style.color = color;
    els.fx.appendChild(t);
    if (reduceMotion) {
      setTimeout(() => t.remove(), 900);
      return;
    }
    const anim = t.animate([
      { transform: 'translate(-50%, -30%) scale(0.5)', opacity: 0 },
      { transform: 'translate(-50%, -110%) scale(1.15)', opacity: 1, offset: 0.25 },
      { transform: 'translate(-50%, -220%) scale(1)', opacity: 0 },
    ], { duration: 1000, easing: 'ease-out' });
    anim.onfinish = () => t.remove();
  }

  function bounce(node, scale = 1.35, duration = 380) {
    if (reduceMotion || !node) return;
    node.animate([
      { transform: 'scale(1)' },
      { transform: `scale(${scale}, ${2 - scale})`, offset: 0.35 },
      { transform: `scale(${2 - scale * 0.85}, ${scale * 0.92})`, offset: 0.65 },
      { transform: 'scale(1)' },
    ], { duration, easing: 'ease-out' });
  }

  function pulseAlong(k) {
    if (reduceMotion) return;
    const p = el('path', { d: lineD(view.paths[k]), class: 'pulse', pathLength: 1 }, shapes.pulse);
    const anim = p.animate([
      { strokeDashoffset: 0.25 },
      { strokeDashoffset: -1 },
    ], { duration: 650, easing: 'ease-in-out' });
    anim.onfinish = () => p.remove();
  }

  function tick(i) {
    if (reduceMotion) return;
    shapes.cells[i].animate([
      { transform: 'scale(0.78)' }, { transform: 'scale(1.06)', offset: 0.6 }, { transform: 'scale(1)' },
    ], { duration: 220, easing: 'ease-out' });
  }

  function say(text) {
    els.status.textContent = text;
  }

  function onLinked(k, now) {
    const [a, b] = game.pairs[k];
    const p = view.paths[k];
    const end = p[p.length - 1];
    const color = colorOf(k);
    pulseAlong(k);
    bounce(shapes.dots[a].inner, 1.4);
    bounce(shapes.dots[b].inner, 1.4);
    burst(end, color, 14);
    combo = now - lastLinkAt < 3500 ? combo + 1 : 1;
    lastLinkAt = now;
    popText(end, combo > 1 ? `Combo ×${combo}` : 'Linked!', color, combo > 1);
    Gamebox.sound('pop');
    if (navigator.vibrate && dragPointer === 'touch') navigator.vibrate(15);
  }

  // ---------- drawing

  function cellAt(clientX, clientY) {
    const box = els.board.getBoundingClientRect();
    const total = n * U + 2 * PAD;
    const ux = ((clientX - box.left) / box.width) * total - PAD;
    const uy = ((clientY - box.top) / box.height) * total - PAD;
    const c = Math.min(n - 1, Math.max(0, Math.floor(ux / U)));
    const r = Math.min(n - 1, Math.max(0, Math.floor(uy / U)));
    return { cell: r * n + c, ux, uy };
  }

  function begin(i) {
    if (won) return false;
    const d = Links.beginDrag(game, i);
    if (!d) return false;
    drag = d;
    timer.start();
    say('');
    const dot = shapes.dots[d.path[d.path.length - 1]];
    if (dot) bounce(dot.inner, 1.25, 300);
    update();
    return true;
  }

  // Walk the line toward cell `to` one neighbour at a time.
  function moveTo(to) {
    if (!drag) return;
    for (let guard = 0; guard < 4 * n; guard++) {
      const last = drag.path[drag.path.length - 1];
      if (last === to) break;
      const dr = Math.floor(to / n) - Math.floor(last / n);
      const dc = (to % n) - (last % n);
      const vertical = dr ? last + Math.sign(dr) * n : -1;
      const horizontal = dc ? last + Math.sign(dc) : -1;
      const order = Math.abs(dr) > Math.abs(dc) ? [vertical, horizontal] : [horizontal, vertical];
      let moved = false;
      for (const t of order) {
        if (t < 0) continue;
        const nd = Links.stepDrag(game, drag, t);
        if (nd !== drag) {
          const grew = nd.path.length > drag.path.length;
          drag = nd;
          if (grew) tick(t);
          moved = true;
          break;
        }
      }
      if (!moved) break;
      if (update()) return;
    }
  }

  // Show the drag; returns true when the move solved the level.
  function update() {
    const before = view;
    view = drag ? Links.applyDrag(game, drag) : game;
    render();
    const now = performance.now();
    let cut = false;
    for (let k = 0; k < game.pairs.length; k++) {
      if (Links.isConnected(view, k) && !Links.isConnected(before, k)) onLinked(k, now);
      // The drag cut through another finished line.
      else if (drag && k !== drag.color && Links.isConnected(before, k) && !Links.isConnected(view, k)) cut = true;
    }
    if (cut) Gamebox.sound('error');
    if (drag && Links.isSolved(view)) {
      commit();
      finish();
      return true;
    }
    return false;
  }

  function pushHistory() {
    history.push(game.paths);
    if (history.length > HISTORY_MAX) history.shift();
  }

  function commit() {
    if (!drag) return;
    const next = Links.applyDrag(game, drag);
    lastCell = drag.path[drag.path.length - 1];
    if (!Links.samePaths(next.paths, game.paths)) pushHistory();
    game = next;
    view = game;
    drag = null;
    keyDrawing = false;
    hideLoupe();
    render();
    saveProgress();
    if (!won && Links.connectedCount(game) === game.pairs.length && !Links.isSolved(game)) {
      say('Every pair is linked — now fill the empty cells.');
    }
  }

  function cancel() {
    if (!drag) return;
    drag = null;
    keyDrawing = false;
    view = game;
    hideLoupe();
    render();
  }

  function showLoupe(ux, uy, clientX, clientY) {
    const wrapBox = els.wrap.getBoundingClientRect();
    const span = U * 2.2;
    const vx = Math.min(n * U + PAD - span / 2, Math.max(-PAD + span / 2, ux));
    const vy = Math.min(n * U + PAD - span / 2, Math.max(-PAD + span / 2, uy));
    shapes.loupeSvg.setAttribute('viewBox', `${vx - span / 2} ${vy - span / 2} ${span} ${span}`);
    const size = els.loupe.offsetWidth || 104;
    let x = clientX - wrapBox.left - size / 2;
    let y = clientY - wrapBox.top - size - 46;
    if (y < -size / 2) y = clientY - wrapBox.top + 46; // near the top: show below the finger
    x = Math.max(0, Math.min(wrapBox.width - size, x));
    els.loupe.style.transform = `translate(${x}px, ${y}px)`;
    els.loupe.hidden = false;
  }
  function hideLoupe() {
    els.loupe.hidden = true;
  }

  els.board.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const { cell, ux, uy } = cellAt(e.clientX, e.clientY);
    showCursor = false;
    cursor = cell;
    keyDrawing = false;
    if (drag) cancel();
    dragPointer = e.pointerType;
    if (!begin(cell)) return;
    e.preventDefault();
    try { els.board.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    if (e.pointerType !== 'mouse') showLoupe(ux, uy, e.clientX, e.clientY);
  });
  els.board.addEventListener('pointermove', (e) => {
    if (!drag || keyDrawing) return;
    const { cell, ux, uy } = cellAt(e.clientX, e.clientY);
    moveTo(cell);
    if (drag && e.pointerType !== 'mouse') showLoupe(ux, uy, e.clientX, e.clientY);
  });
  for (const type of ['pointerup', 'pointercancel']) {
    els.board.addEventListener(type, () => {
      if (!keyDrawing) commit();
    });
  }
  els.board.addEventListener('contextmenu', (e) => e.preventDefault());

  els.board.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e)) return;
    const r = Math.floor(cursor / n);
    const c = cursor % n;
    const moves = { ArrowUp: [r - 1, c], ArrowDown: [r + 1, c], ArrowLeft: [r, c - 1], ArrowRight: [r, c + 1] };
    if (moves[e.key]) {
      e.preventDefault();
      const [nr, nc] = moves[e.key];
      if (nr < 0 || nc < 0 || nr >= n || nc >= n) return;
      const next = nr * n + nc;
      showCursor = true;
      if (keyDrawing && drag) {
        moveTo(next);
        if (drag) cursor = drag.path[drag.path.length - 1];
        else cursor = next;
      } else {
        cursor = next;
      }
      render();
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      showCursor = true;
      if (keyDrawing) commit();
      else if (begin(cursor)) keyDrawing = true;
      render();
    } else if (e.key === 'Escape') {
      cancel();
    }
  });
  els.board.addEventListener('blur', () => {
    if (keyDrawing) commit();
    showCursor = false;
    render();
  });
  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true }) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      // Only Ctrl/Cmd+Z is ours; Ctrl+C must stay copy, not clear.
      if (key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      return;
    }
    if (key === 'h') hint();
    else if (key === 'c') clearBoard();
    else if (key === 'u' || key === 'z') undo();
  });

  // ---------- hint, clear, undo, win

  function hint() {
    if (won) return;
    cancel();
    const res = Links.hint(game);
    if (!res) return;
    hintsUsed++;
    timer.start();
    pushHistory();
    const before = view;
    game = res.game;
    view = game;
    render();
    const now = performance.now();
    for (let k = 0; k < game.pairs.length; k++) {
      if (k !== res.color && Links.isConnected(view, k) && !Links.isConnected(before, k)) onLinked(k, now);
    }
    pulseAlong(res.color);
    const p = game.paths[res.color];
    lastCell = p[p.length - 1];
    for (const c of p) tick(c);
    for (const c of game.pairs[res.color]) bounce(shapes.dots[c].inner, 1.3);
    popText(p[Math.floor(p.length / 2)], 'Hint', colorOf(res.color));
    Gamebox.sound('pop');
    say(`Hints used: ${hintsUsed}`);
    if (Links.isSolved(game)) finish();
    else saveProgress();
  }

  function clearBoard() {
    if (won || !game.paths.some((p) => p.length)) return;
    cancel();
    pushHistory();
    game = { ...game, paths: game.pairs.map(() => []) };
    view = game;
    say('Board cleared — Undo brings it back.');
    render();
    Gamebox.sound('tap');
    saveProgress();
  }

  function undo() {
    if (won || !history.length) return;
    cancel();
    game = { ...game, paths: history.pop() };
    view = game;
    say('');
    render();
    Gamebox.sound('tap');
    saveProgress();
  }

  function finish() {
    won = true;
    timer.stop();
    const secs = Math.floor(timer.seconds());
    let levelBest = false;
    if (mode === 'practice') {
      const best = loadBest();
      levelBest = hintsUsed === 0 && best !== null && secs < best;
      if (hintsUsed === 0 && (best === null || secs < best)) saveBest(secs);
      markSolved(n, levelIdx);
      fillLevels();
    }
    const share = mode === 'daily'
      ? `Glowline #${Gamebox.dayNumber(dailyKey)} ✨ ${Gamebox.formatTime(secs)}${hintsUsed ? ` 💡${hintsUsed}` : ''}`
      : null;
    const rec = Gamebox.record({
      mode: mode === 'daily' ? 'daily' : String(n),
      won: true,
      value: secs,
      daily: mode === 'daily' ? dailyKey : undefined,
      text: share,
      noBest: hintsUsed > 0,
    });
    saveProgress();
    render();
    Gamebox.sound('win');
    // Ripple outward from the last cell drawn.
    const origin = lastCell;
    const delays = [];
    shapes.cells.forEach((r, i) => {
      const d = Math.abs(Math.floor(i / n) - Math.floor(origin / n)) + Math.abs((i % n) - (origin % n));
      delays.push(d);
      if (!reduceMotion) {
        r.animate([
          { transform: 'scale(1)', filter: 'brightness(1)' },
          { transform: 'scale(0.72)', filter: 'brightness(1.6)', offset: 0.4 },
          { transform: 'scale(1)', filter: 'brightness(1)' },
        ], { duration: 520, delay: d * 55, easing: 'ease-in-out' });
      }
    });
    els.board.classList.add('won');
    const far = Math.max(...delays);
    if (!reduceMotion) {
      setTimeout(() => {
        for (let q = 0; q < 6; q++) {
          const i = Math.floor(Math.random() * n * n);
          const k = view.paths.findIndex((p) => p.includes(i));
          burst(i, colorOf(Math.max(0, k)), 10, 1.4);
        }
      }, far * 55 + 200);
    }
    say('');
    resultTimer = setTimeout(() => showResult({ secs, newBest: rec.newBest, levelBest, streak: rec.dailyStreak, share }),
      reduceMotion ? 200 : far * 55 + 800);
  }

  function showResult({ secs, newBest, levelBest, streak, share }) {
    const hints = hintsUsed ? `${hintsUsed} hint${hintsUsed > 1 ? 's' : ''} used` : '';
    if (mode === 'daily') {
      hideResult = Gamebox.showResult(els.result, {
        title: hintsUsed ? 'Linked up!' : 'Perfect flow!',
        lines: [
          `Daily #${Gamebox.dayNumber(dailyKey)} · ${n}×${n} in ${Gamebox.formatTime(secs)}`,
          [hints, streak ? `🔥 ${streak} day streak` : ''].filter(Boolean).join(' · '),
          'Come back tomorrow for a new one.',
        ],
        newBest,
        share: share && streak ? `${share} 🔥${streak}` : share,
        actions: [{ label: 'Practice', primary: true, onClick: () => setMode('practice') }],
      });
      return;
    }
    const best = loadBest();
    const next = Links.nextUnsolved(levelIdx, solvedSet(n));
    hideResult = Gamebox.showResult(els.result, {
      title: hintsUsed ? 'Linked up!' : 'Perfect flow!',
      lines: [
        `Level ${levelIdx + 1} · ${n}×${n} in ${Gamebox.formatTime(secs)}`,
        hints || (levelBest && !newBest ? 'New best time for this level' : best !== null && !newBest ? `Level best ${Gamebox.formatTime(best)}` : ''),
      ],
      newBest,
      newBestText: `New best for ${n}×${n}!`,
      actions: [
        { label: next === levelIdx + 1 ? 'Next level' : `Next unsolved (level ${next + 1})`, primary: true, onClick: () => startLevel(next) },
        { label: 'Replay', onClick: () => startLevel(levelIdx) },
      ],
    });
  }

  // ---------- levels and modes

  function fillLevels() {
    const solved = solvedSet(n);
    els.level.innerHTML = '';
    for (let i = 0; i < LEVELS; i++) {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = `${i + 1}${solved.has(i) ? ' ✓' : ''}`;
      els.level.appendChild(o);
    }
    els.level.value = String(levelIdx);
    els.progress.textContent = `${solved.size}/${LEVELS} solved`;
  }

  /** Put a puzzle on the board, restoring saved progress if it is for this puzzle. */
  function load(puzzle, saved) {
    clearTimeout(resultTimer);
    if (hideResult) hideResult();
    els.result.hidden = true;
    game = Links.newGame(puzzle);
    drag = null;
    keyDrawing = false;
    won = false;
    hintsUsed = 0;
    history = [];
    combo = 0;
    lastCell = 0;
    let secs = 0;
    if (saved && Array.isArray(saved.paths) && saved.paths.length === game.pairs.length) {
      game = { ...game, paths: saved.paths };
      history = Array.isArray(saved.history) ? saved.history.filter((h) => h.length === game.pairs.length) : [];
      hintsUsed = saved.hints || 0;
      secs = saved.secs || 0;
      lastCell = saved.last || 0;
      won = !!saved.won && Links.isSolved(game);
    }
    view = game;
    timer.reset(secs);
    cursor = Math.min(cursor, n * n - 1);
    els.board.classList.toggle('won', won);
    els.fx.innerHTML = '';
    say(hintsUsed && !won ? `Hints used: ${hintsUsed}` : '');
    build();
    render();
  }

  function startLevel(idx) {
    mode = 'practice';
    levelIdx = Math.max(0, Math.min(LEVELS - 1, idx));
    store.set('size', n);
    const levels = store.get('levels', {});
    levels[n] = levelIdx;
    store.set('levels', levels);
    const saved = store.get('practice-progress');
    const match = saved && saved.n === n && saved.level === levelIdx && !saved.won;
    if (!match) store.remove('practice-progress');
    fillLevels();
    els.prev.disabled = levelIdx === 0;
    els.next.disabled = levelIdx === LEVELS - 1;
    load(Links.level(n, levelIdx), match ? saved : null);
  }

  function startSize(size) {
    n = SIZES.includes(size) ? size : 7;
    els.size.value = String(n);
    const saved = store.get('levels', {})[n];
    startLevel(Number.isFinite(saved) ? saved : 0);
  }

  let dailyCache = null;
  function startDaily() {
    mode = 'daily';
    dailyKey = Gamebox.today();
    let saved = store.get('daily-progress');
    if (!saved || saved.date !== dailyKey) { saved = null; store.remove('daily-progress'); }
    if (!dailyCache || dailyCache.key !== dailyKey) {
      dailyCache = { key: dailyKey, puzzle: Links.dailyPuzzle(Gamebox.weekday(dailyKey), Gamebox.rng(Gamebox.dailySeed('links', dailyKey))) };
    }
    n = dailyCache.puzzle.n;
    els.dailyName.textContent = `Daily #${Gamebox.dayNumber(dailyKey)}`;
    load(dailyCache.puzzle, saved);
    if (won) {
      // Solved already today: show the result again rather than a fresh board.
      const s = Gamebox.dailyToday();
      const streak = Gamebox.currentDailyStreak(Gamebox.loadStats());
      showResult({ secs: Math.floor(timer.seconds()), newBest: false, streak, share: s && s.text });
    }
  }

  /** Swap between daily and practice; each keeps its own board, so nothing is lost. */
  function setMode(m) {
    if (game) saveProgress();
    timer.stop();
    store.set('mode', m);
    document.body.classList.toggle('daily', m === 'daily');
    for (const t of els.tabs) t.setAttribute('aria-pressed', String(t.dataset.mode === m));
    els.dailyName.hidden = m !== 'daily';
    if (m === 'daily') startDaily();
    else startSize(store.get('size', 5));
  }

  /** Leaving an unfinished level loses it: ask first. */
  async function leaveOk() {
    if (!game || !inProgress()) return true;
    return Gamebox.confirm({ title: 'Start a new level?', message: 'Your current level will be lost.', ok: 'New level' });
  }

  async function goLevel(idx) {
    if (idx === levelIdx || !(await leaveOk())) { els.level.value = String(levelIdx); return; }
    store.remove('practice-progress');
    startLevel(idx);
  }

  els.size.addEventListener('change', async () => {
    if (!(await leaveOk())) { els.size.value = String(n); return; }
    store.remove('practice-progress');
    startSize(Number(els.size.value));
  });
  els.level.addEventListener('change', () => goLevel(Number(els.level.value)));
  els.prev.addEventListener('click', () => goLevel(levelIdx - 1));
  els.next.addEventListener('click', () => goLevel(levelIdx + 1));
  els.hint.addEventListener('click', hint);
  els.reset.addEventListener('click', clearBoard);
  els.undo.addEventListener('click', undo);
  for (const t of els.tabs) t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); });

  function setSymbols(on) {
    els.board.classList.toggle('symbols', on);
    els.symbols.setAttribute('aria-pressed', String(on));
    store.set('symbols', on);
  }
  els.symbols.addEventListener('click', () => setSymbols(els.symbols.getAttribute('aria-pressed') !== 'true'));
  setSymbols(!!store.get('symbols', false));

  // Keep the time when the page goes away; after midnight, an idle daily becomes the new one.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { saveProgress(); return; }
    if (mode === 'daily' && dailyKey !== Gamebox.today() && !inProgress()) startDaily();
  });
  window.addEventListener('pagehide', saveProgress);

  const urlMode = Gamebox.param('mode');
  setMode(urlMode === 'daily' || urlMode === 'practice' ? urlMode : store.get('mode', 'practice'));
})();
