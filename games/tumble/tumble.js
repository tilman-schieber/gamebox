/* Tumble — rules, solver and browser UI.
 *
 * A small well of coloured blocks under gravity. A move slides one row one step
 * left or right; the block pushed off one side comes back in on the other. Then
 * every block with a gap below it falls. Goal: gather each colour into a single
 * column of its own (the other columns end up empty).
 *
 * Blocks only ever fall, never rise, so most random boards cannot be solved.
 * Puzzles therefore come from a full backward search: starting from every solved
 * layout, we list every board that can lead to it and how many moves it needs at
 * best. That table is small (a few thousand boards per size), so it gives the
 * par, the hint and "no way out from here" exactly.
 *
 * A board is an array of columns, left to right; a column is an array of colour
 * numbers 1..k from the bottom up.
 */
(function () {
  'use strict';

  // Board shapes: width, height, colours, blocks per colour and par range.
  // Each shape has its own solver table; a level deals from one or more shapes.
  const LEVELS = {
    easy: { w: 4, h: 5, k: 3, per: 3, min: 3, max: 5 },
    'easy-tall': { w: 4, h: 6, k: 3, per: 3, min: 3, max: 5 },
    'easy-pairs': { w: 5, h: 4, k: 4, per: 2, min: 3, max: 5 },
    medium: { w: 5, h: 5, k: 4, per: 3, min: 6, max: 9 },
    hard: { w: 5, h: 6, k: 4, per: 4, min: 10, max: 12 },
  };
  // Easy alone has only about 100 boards, so it mixes three shapes.
  const SHAPES = {
    easy: ['easy', 'easy-tall', 'easy-pairs'],
    medium: ['medium'],
    hard: ['hard'],
  };
  const DAILY_LEVEL = 'medium';
  // Bump when the rules or the search change, so saved tables are rebuilt.
  const TABLE_VERSION = 1;

  const Tumble = {
    LEVELS,
    SHAPES,
    DAILY_LEVEL,
    TABLE_VERSION,

    /** The shape a new game of a level uses. */
    pickShape(levelName, rng = Math.random) {
      const list = SHAPES[levelName];
      return list[Math.floor(rng() * list.length)];
    },

    /** The board after sliding row r by d (+1 right, -1 left), or null if nothing changes. */
    slide(cols, r, d) {
      const w = cols.length;
      const row = new Array(w);
      let any = false;
      for (let c = 0; c < w; c++) {
        row[c] = cols[c].length > r ? cols[c][r] : 0;
        if (row[c]) any = true;
      }
      if (!any) return null;
      const rot = new Array(w);
      for (let c = 0; c < w; c++) rot[(c + d + w) % w] = row[c];
      let same = true;
      for (let c = 0; c < w; c++) if (rot[c] !== row[c]) { same = false; break; }
      if (same) return null;
      // Below the row nothing moves; the row's block (if any) sits on top of
      // that, and everything that was above the row falls onto it.
      return cols.map((col, c) => {
        if (col.length < r && !rot[c]) return col;
        const out = col.slice(0, r);
        if (rot[c]) out.push(rot[c]);
        for (let i = r + 1; i < col.length; i++) out.push(col[i]);
        return out;
      });
    },

    /** Every move that changes the board, as [r, d] pairs. */
    moves(cols) {
      let top = 0;
      for (const col of cols) top = Math.max(top, col.length);
      const out = [];
      for (let r = 0; r < top; r++) {
        for (const d of [-1, 1]) if (Tumble.slide(cols, r, d)) out.push([r, d]);
      }
      return out;
    },

    /** Each colour fills exactly one column; every other column is empty. */
    isSolved(cols, k) {
      let used = 0;
      for (const col of cols) {
        if (!col.length) continue;
        used++;
        for (const v of col) if (v !== col[0]) return false;
      }
      return used === k;
    },

    /** The board as a string, with colours renamed in order of appearance (so equal shapes match). */
    key(cols) {
      const map = [];
      let next = 1;
      let s = '';
      for (const col of cols) {
        for (const v of col) {
          if (!map[v]) map[v] = next++;
          s += map[v];
        }
        s += '|';
      }
      return s;
    },

    /**
     * The key shared by a board and its copies turned round (columns shifted,
     * since rows wrap) or mirrored: they all need the same number of moves.
     */
    canon(cols) {
      const w = cols.length;
      let best = null;
      for (let m = 0; m < 2; m++) {
        for (let shift = 0; shift < w; shift++) {
          const map = [];
          let next = 1;
          let s = '';
          for (let i = 0; i < w; i++) {
            const col = cols[m ? (w - 1 - i + shift) % w : (i + shift) % w];
            for (const v of col) {
              if (!map[v]) map[v] = next++;
              s += map[v];
            }
            s += '|';
          }
          if (best === null || s < best) best = s;
        }
      }
      return best;
    },

    fromKey(key) {
      return key.split('|').slice(0, -1).map((s) => [...s].map(Number));
    },

    /**
     * Every board S with slide(S, r, d) equal to T. A slide is decided by which
     * columns had a block in row r, so try each such set and rebuild S from T.
     */
    preds(T, r, d, h) {
      const w = T.length;
      const out = [];
      const inO = (O, c) => (O >> (((c % w) + w) % w)) & 1;
      for (let O = 1; O < (1 << w); O++) {
        // The value each sliding block carries: find it where it landed.
        const v = new Array(w).fill(0);
        let ok = true;
        for (let c = 0; c < w && ok; c++) {
          if (!inO(O, c)) continue;
          const t = (c + d + w) % w;
          const col = T[t];
          if (inO(O, t)) {
            if (col.length <= r) ok = false; else v[c] = col[r];
          } else if (col.length < 1 || col.length > r + 1) ok = false;
          else v[c] = col[col.length - 1];
        }
        if (!ok) continue;
        const S = [];
        for (let c = 0; c < w && ok; c++) {
          const src = inO(O, c - d);
          const me = inO(O, c);
          const col = T[c];
          let s;
          if (src && me) {
            if (col.length <= r) { ok = false; break; }
            s = col.slice();
            s[r] = v[c];
          } else if (src) {
            if (col.length < 1 || col.length > r + 1) { ok = false; break; }
            s = col.slice(0, -1);
          } else if (me) {
            if (col.length < r) { ok = false; break; }
            s = col.slice(0, r);
            s.push(v[c]);
            for (let i = r; i < col.length; i++) s.push(col[i]);
          } else {
            if (col.length > r) { ok = false; break; }
            s = col;
          }
          if (s.length > h) { ok = false; break; }
          S.push(s);
        }
        if (!ok) continue;
        out.push(S);
      }
      return out;
    },

    /** Every solved board of a level: k of the w columns hold one colour each. */
    goals(level) {
      const { w, k, per } = level;
      const out = [];
      for (let mask = 0; mask < (1 << w); mask++) {
        let bits = 0;
        for (let c = 0; c < w; c++) bits += (mask >> c) & 1;
        if (bits !== k) continue;
        let colour = 0;
        out.push(Array.from({ length: w }, (_, c) => ((mask >> c) & 1 ? new Array(per).fill(++colour) : [])));
      }
      return out;
    },

    /**
     * Backward search from every solved board. Returns a Map from key to the
     * fewest moves that solve it; it holds every solvable board of the level.
     * Work is done in steps so a browser can spread it over frames:
     * call `step()` until it returns true, then read `.dist`.
     */
    tableBuilder(level) {
      const dist = new Map();
      let frontier = [];
      for (const g of Tumble.goals(level)) {
        const k = Tumble.canon(g);
        if (!dist.has(k)) { dist.set(k, 0); frontier.push(g); }
      }
      let depth = 0;
      let next = [];
      let i = 0;
      const b = {
        dist,
        done: false,
        /** Expand up to `budget` boards; true when the search is complete. */
        step(budget = Infinity) {
          while (!b.done && budget > 0) {
            if (i >= frontier.length) {
              if (!next.length) { b.done = true; break; }
              frontier = next;
              next = [];
              i = 0;
              depth++;
              continue;
            }
            const t = frontier[i++];
            budget--;
            for (let r = 0; r < level.h; r++) {
              for (const d of [-1, 1]) {
                for (const s of Tumble.preds(t, r, d, level.h)) {
                  const k = Tumble.canon(s);
                  if (!dist.has(k)) { dist.set(k, depth + 1); next.push(s); }
                }
              }
            }
          }
          return b.done;
        },
      };
      return b;
    },

    table(level) {
      const b = Tumble.tableBuilder(level);
      b.step();
      return b.dist;
    },

    /** Fewest moves to solve `cols`, or -1 if it cannot be solved any more. */
    par(table, cols) {
      const d = table.get(Tumble.canon(cols));
      return d === undefined ? -1 : d;
    },

    /** A best next move [r, d], or null when solved or stuck. */
    hint(table, cols) {
      const here = Tumble.par(table, cols);
      if (here <= 0) return null;
      for (const [r, d] of Tumble.moves(cols)) {
        if (Tumble.par(table, Tumble.slide(cols, r, d)) === here - 1) return [r, d];
      }
      return null;
    },

    /** Moves [r, d] that leave a board that can no longer be sorted. */
    deadMoves(table, cols) {
      return Tumble.moves(cols).filter(([r, d]) => Tumble.par(table, Tumble.slide(cols, r, d)) < 0);
    },

    /**
     * How many boards back in `history` (oldest first) the last one that can
     * still be sorted is, counting `cols` itself as 0; -1 if none is.
     */
    stepsBack(table, cols, history) {
      if (Tumble.par(table, cols) >= 0) return 0;
      for (let i = history.length - 1; i >= 0; i--) {
        if (Tumble.par(table, history[i].cols) >= 0) return history.length - i;
      }
      return -1;
    },

    /** A table as plain data for storage: the keys at each depth, comma-joined. */
    packTable(table, level) {
      const byDepth = [];
      for (const [k, d] of table) (byDepth[d] = byDepth[d] || []).push(k);
      return { v: Tumble.tableTag(level), n: table.size, d: Array.from(byDepth, (ks) => (ks || []).join(',')) };
    },

    /** The table back from packTable's data, or null if it is stale or broken. */
    unpackTable(data, level) {
      if (!data || data.v !== Tumble.tableTag(level) || !Array.isArray(data.d)) return null;
      const table = new Map();
      data.d.forEach((s, d) => {
        if (typeof s === 'string' && s) for (const k of s.split(',')) table.set(k, d);
      });
      if (table.size !== data.n) return null;
      for (const g of Tumble.goals(level)) if (table.get(Tumble.canon(g)) !== 0) return null;
      return table;
    },

    tableTag(level) {
      return `${TABLE_VERSION}:${level.w}x${level.h}:${level.k}x${level.per}`;
    },

    /** A full shortest solution as a list of [r, d]. */
    solve(table, cols) {
      const out = [];
      let s = cols;
      for (let m = Tumble.hint(table, s); m; m = Tumble.hint(table, s)) {
        out.push(m);
        s = Tumble.slide(s, m[0], m[1]);
      }
      return Tumble.par(table, s) === 0 ? out : null;
    },

    /** Solvable keys of a level with par in [min, max], sorted so picks are deterministic. */
    candidates(table, level) {
      const out = [];
      for (const [k, d] of table) {
        if (d < level.min || d > level.max) continue;
        // A colour already finished in its own column makes the board look half done.
        if (Tumble.doneColours(Tumble.fromKey(k), level.per) > 0) continue;
        out.push(k);
      }
      return out.sort();
    },

    /** Colours whose blocks already stand together in one column. */
    doneColours(cols, per) {
      let n = 0;
      for (const col of cols) if (col.length === per && col.every((v) => v === col[0])) n++;
      return n;
    },

    /**
     * A puzzle from a seeded rng: a board from the table, turned round, maybe
     * mirrored and with its colours shuffled (none of which changes its par).
     */
    generate(table, level, rng = Math.random) {
      const list = Tumble.candidates(table, level);
      const base = Tumble.fromKey(list[Math.floor(rng() * list.length)]);
      const w = level.w;
      const shift = Math.floor(rng() * w);
      const mirror = rng() < 0.5;
      const colours = Array.from({ length: level.k }, (_, i) => i + 1);
      for (let i = colours.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [colours[i], colours[j]] = [colours[j], colours[i]];
      }
      const out = new Array(w);
      for (let c = 0; c < w; c++) {
        const target = ((mirror ? w - 1 - c : c) + shift) % w;
        out[target] = base[c].map((v) => colours[v - 1]);
      }
      return { cols: out, par: Tumble.par(table, out) };
    },

    /** A saved board, checked: right shape, colour counts, heights. */
    validBoard(cols, level) {
      if (!Array.isArray(cols) || cols.length !== level.w) return false;
      const count = new Array(level.k + 1).fill(0);
      for (const col of cols) {
        if (!Array.isArray(col) || col.length > level.h) return false;
        for (const v of col) {
          if (!Number.isInteger(v) || v < 1 || v > level.k) return false;
          count[v]++;
        }
      }
      return count.slice(1).every((n) => n === level.per);
    },

    /** Stars: 3 at par, 2 within a few extra moves, else 1. */
    stars(moves, par) {
      if (moves <= par) return 3;
      if (moves <= par + Math.max(2, Math.ceil(par / 3))) return 2;
      return 1;
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Tumble;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const LEVEL_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
  const SLIDE_MS = 150;
  const HISTORY_MAX = 200;

  const store = Gamebox.init({
    id: 'tumble',
    title: 'Tumble',
    metric: { label: 'Best time', better: 'low', format: Gamebox.formatTime },
    modes: { daily: 'Daily', easy: 'Easy', medium: 'Medium', hard: 'Hard' },
    daily: true,
  });

  const $ = (id) => document.getElementById(id);
  const els = {
    level: $('level'),
    levelLabel: $('level-label'),
    newGame: $('new-game'),
    name: $('name'),
    moves: $('moves'),
    par: $('par'),
    time: $('time'),
    best: $('best'),
    bestStat: $('best-stat'),
    well: $('well'),
    cols: $('cols'),
    blocks: $('blocks'),
    rowMark: $('row-mark'),
    arrowsLeft: $('arrows-left'),
    arrowsRight: $('arrows-right'),
    result: $('result'),
    status: $('status'),
    play: $('play'),
    undo: $('undo'),
    restart: $('restart'),
    hint: $('hint'),
    symbols: $('symbols'),
    tabs: [...document.querySelectorAll('.tab')],
  };

  let mode = 'practice';   // 'daily' | 'practice'
  let game = null;         // { level, shape, start, cols, par, moves, hints, status, history: [{ cols, moves }] }
  let ids = null;          // a block id for every block, same shape as game.cols
  let blockEls = new Map();
  let selRow = 0;
  let keyRow = false;      // the row marker is showing for the arrow keys
  let dailyDate = null;
  let token = 0;           // bumps on every load, so a slow table cannot load a stale game
  let anims = [];
  let ghosts = [];
  let drag = null;
  let doneBefore = 0;
  let hideResult = () => {};
  let pendingHint = null;  // the hint shown by a first press of Hint: { type: 'move', r, d } | { type: 'back', steps }
  const timer = Gamebox.timer(renderTime);

  // ---------- solver tables: built once per shape, a few milliseconds per frame,
  // and kept in storage so later visits skip the build (hard takes seconds on a slow phone)

  const tables = {};
  const ready = {};
  const CACHE_MIN = 1000;  // smaller tables build in a blink

  function tableFor(name) {
    if (!tables[name]) {
      const L = LEVELS[name];
      const saved = Tumble.unpackTable(store.get(`table-${name}`), L);
      if (saved) {
        ready[name] = saved;
        tables[name] = Promise.resolve(saved);
        return tables[name];
      }
      tables[name] = new Promise((resolve) => {
        const b = Tumble.tableBuilder(L);
        const run = () => {
          const t0 = performance.now();
          while (!b.step(30)) {
            if (performance.now() - t0 > 12) { setTimeout(run, 0); return; }
          }
          ready[name] = b.dist;
          if (b.dist.size >= CACHE_MIN) store.set(`table-${name}`, Tumble.packTable(b.dist, L));
          resolve(b.dist);
        };
        run();
      });
    }
    return tables[name];
  }

  const level = () => LEVELS[game.shape];
  const table = () => (game ? ready[game.shape] : null);

  // ---------- storage

  function persist() {
    if (!game) return;
    const data = { ...game, history: game.history.slice(-60), secs: Math.floor(timer.seconds()) };
    if (mode === 'daily') store.set('daily', { ...data, date: dailyDate });
    else store.set('game', data);
  }

  function started() {
    return !!game && game.status === 'playing' && (game.moves > 0 || game.history.length > 0);
  }

  function newGame(levelName, shape, cols, par) {
    return { level: levelName, shape, start: cols, cols, par, moves: 0, hints: 0, status: 'playing', history: [] };
  }

  function fromSave(s) {
    if (!s || !SHAPES[s.level]) return null;
    // Saves from before easy had several shapes carry no shape: it was the level's own.
    const shape = s.shape === undefined ? s.level : s.shape;
    if (!SHAPES[s.level].includes(shape)) return null;
    const L = LEVELS[shape];
    if (!Tumble.validBoard(s.start, L) || !Tumble.validBoard(s.cols, L)) return null;
    if (!Number.isInteger(s.par) || s.par < 0) return null;
    const history = (Array.isArray(s.history) ? s.history : [])
      .filter((h) => h && Tumble.validBoard(h.cols, L) && Number.isInteger(h.moves));
    const g = {
      level: s.level, shape, start: s.start, cols: s.cols, par: s.par,
      moves: Number(s.moves) || 0, hints: Number(s.hints) || 0, status: 'playing', history,
    };
    if (Tumble.isSolved(g.cols, L.k)) g.status = 'won';
    return g;
  }

  // ---------- board

  function pos(c, h) {
    return `translate(${c * 100}%, ${(level().h - 1 - h) * 100}%)`;
  }

  function build() {
    const L = level();
    finishAnims();
    pendingHint = null;
    keyRow = false;
    els.well.style.setProperty('--w', L.w);
    els.well.style.setProperty('--h', L.h);
    els.well.classList.remove('won');
    els.cols.innerHTML = '';
    for (let c = 0; c < L.w; c++) {
      const col = document.createElement('div');
      col.className = 'col';
      els.cols.appendChild(col);
    }
    for (const [side, d] of [[els.arrowsLeft, -1], [els.arrowsRight, 1]]) {
      side.innerHTML = '';
      side.style.setProperty('--h', L.h);
      for (let r = L.h - 1; r >= 0; r--) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'arrow';
        b.dataset.r = r;
        b.dataset.d = d;
        b.dataset.label = `Slide row ${L.h - r} from the top ${d < 0 ? 'left' : 'right'}`;
        b.setAttribute('aria-label', b.dataset.label);
        b.innerHTML = d < 0
          ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6 8.5 12l6 6"/></svg>'
          : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 6l6 6-6 6"/></svg>';
        side.appendChild(b);
      }
    }
    selRow = Math.min(selRow, L.h - 1);
    buildBlocks();
    doneBefore = Tumble.doneColours(game.cols, L.per);
    hideResult();
    els.result.hidden = true;
  }

  function buildBlocks() {
    els.blocks.innerHTML = '';
    blockEls = new Map();
    let n = 1;
    ids = game.cols.map((col) => col.map(() => n++));
    game.cols.forEach((col, c) => col.forEach((v, h) => {
      const el = document.createElement('div');
      el.className = 'block';
      el.dataset.c = v;
      el.innerHTML = '<span class="face"></span>';
      el.style.transform = pos(c, h);
      els.blocks.appendChild(el);
      blockEls.set(ids[c][h], el);
    }));
  }

  function render() {
    const L = level();
    els.moves.textContent = game.moves;
    els.par.textContent = game.par;
    els.name.textContent = mode === 'daily' ? `Daily #${Gamebox.dayNumber(dailyDate)}` : LEVEL_NAMES[game.level];
    renderTime();
    const best = Gamebox.best(game.level);
    els.bestStat.hidden = best == null || mode === 'daily';
    if (best != null) els.best.textContent = Gamebox.formatTime(best);

    // Finished columns glow softly.
    game.cols.forEach((col, c) => {
      const done = col.length === L.per && col.every((v) => v === col[0]);
      els.cols.children[c].classList.toggle('done', done);
      col.forEach((_, h) => {
        const el = blockEls.get(ids[c][h]);
        el.classList.toggle('done', done);
        // The win wave runs left to right and bottom to top.
        el.style.setProperty('--delay', `${c * 70 + h * 40}ms`);
      });
    });

    const playing = game.status === 'playing';
    const t = table();
    const top = topRow();
    selRow = Math.min(selRow, top - 1);
    // Easy dims the arrows whose slide would leave a board that cannot be sorted.
    const dead = new Set(playing && t && game.level === 'easy'
      ? Tumble.deadMoves(t, game.cols).map(([r, d]) => `${r},${d}`)
      : []);
    const hinted = pendingHint && pendingHint.type === 'move' ? `${pendingHint.r},${pendingHint.d}` : '';
    for (const b of [...els.arrowsLeft.children, ...els.arrowsRight.children]) {
      const r = Number(b.dataset.r);
      const id = `${r},${b.dataset.d}`;
      b.disabled = !playing || r >= top;
      const doomed = !b.disabled && dead.has(id);
      b.classList.toggle('doomed', doomed);
      b.classList.toggle('hinted', id === hinted);
      b.setAttribute('aria-label', `${b.dataset.label}${doomed ? ' (no way to sort after it)' : ''}`);
    }
    els.well.classList.toggle('show-row', !!hinted || keyRow);
    els.rowMark.style.setProperty('--r', L.h - 1 - selRow);
    els.undo.disabled = !playing || !game.history.length;
    els.restart.disabled = !playing || game.moves === 0;
    els.hint.disabled = !playing || !t;
    els.hint.classList.toggle('pending', !!pendingHint);

    renderStatus(playing && t && Tumble.par(t, game.cols) < 0);
  }

  /** The highest row with a block in it, plus one (at least 1). */
  function topRow() {
    let top = 1;
    for (const col of game.cols) top = Math.max(top, col.length);
    return top;
  }

  function renderStatus(stuck) {
    const text = pendingHint ? pendingHint.text : stuck ? 'stuck' : '';
    // Rebuild only on change, so the Undo button keeps focus and nothing is read out twice.
    if (els.status.dataset.text === text) return;
    els.status.dataset.text = text;
    els.status.textContent = '';
    if (text !== 'stuck') {
      els.status.textContent = text;
      return;
    }
    // A one-tap way out, right where the bad news is.
    els.status.append('No way to sort this any more. ');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn status-undo';
    b.textContent = 'Undo';
    b.addEventListener('click', undo);
    els.status.append(b);
  }

  function renderTime() {
    els.time.textContent = Gamebox.formatTime(timer.seconds());
  }

  // ---------- animation

  function finishAnims() {
    for (const a of anims) a.finish();
    anims = [];
    for (const g of ghosts) g.remove();
    ghosts = [];
  }

  function fallMs(dist) {
    return dist > 0 ? 70 + 70 * Math.sqrt(dist) : 0;
  }

  /** Slide the row, then let blocks fall; returns the time until everything lands. */
  function animate(before, after, r, d) {
    const old = new Map();
    before.forEach((col, c) => col.forEach((id, h) => old.set(id, [c, h])));
    let longest = 0;
    after.forEach((col, c) => col.forEach((id, h) => {
      const el = blockEls.get(id);
      el.style.transform = pos(c, h);
      const [oc, oh] = old.get(id);
      if (oc === c && oh === h) return;
      if (Gamebox.reducedMotion) return;
      let frames;
      let total;
      if (oh === r) {
        const wrap = oc + d !== c;
        const fall = fallMs(r - h);
        total = SLIDE_MS + fall;
        const f = SLIDE_MS / total;
        frames = [
          { transform: pos(wrap ? c - d : oc, r), offset: 0, easing: 'ease-out' },
          { transform: pos(c, r), offset: f, easing: 'cubic-bezier(0.5, 0, 1, 0.6)' },
          { transform: pos(c, h), offset: 1 },
        ];
        if (fall === 0) frames.splice(2, 1);
        if (wrap) {
          // The part leaving one side: a copy slides out while the block comes in.
          const ghost = el.cloneNode(true);
          ghost.style.transform = pos(oc + d, r);
          els.blocks.appendChild(ghost);
          ghosts.push(ghost);
          const a = ghost.animate([{ transform: pos(oc, r) }, { transform: pos(oc + d, r) }], { duration: SLIDE_MS, easing: 'ease-out' });
          a.onfinish = () => ghost.remove();
          anims.push(a);
        }
      } else {
        // A block above the row drops once the gap under it opens.
        const wait = SLIDE_MS * 0.55;
        total = wait + fallMs(oh - h);
        frames = [
          { transform: pos(oc, oh), offset: 0 },
          { transform: pos(oc, oh), offset: wait / total, easing: 'cubic-bezier(0.5, 0, 1, 0.6)' },
          { transform: pos(c, h), offset: 1 },
        ];
      }
      longest = Math.max(longest, total);
      anims.push(el.animate(frames, { duration: total }));
    }));
    return longest;
  }

  // ---------- moves

  function play(r, d) {
    if (!game || game.status !== 'playing') return false;
    const next = Tumble.slide(game.cols, r, d);
    if (!next) { Gamebox.sound('error'); return false; }
    finishAnims();
    pendingHint = null;
    const nextIds = Tumble.slide(ids, r, d);
    const landed = animate(ids, nextIds, r, d);
    game.history.push({ cols: game.cols, moves: game.moves });
    if (game.history.length > HISTORY_MAX) game.history.shift();
    game.cols = next;
    ids = nextIds;
    game.moves++;
    if (!timer.running) timer.start();
    Gamebox.sound('move');
    const L = level();
    const done = Tumble.doneColours(game.cols, L.per);
    const fell = landed > SLIDE_MS + 1;
    const solved = Tumble.isSolved(game.cols, L.k);
    if (!solved) {
      const later = Gamebox.reducedMotion ? 0 : landed;
      if (done > doneBefore) setTimeout(() => Gamebox.sound('clear'), later);
      else if (fell) setTimeout(() => Gamebox.sound('step'), later);
    }
    doneBefore = done;
    if (solved) finish(landed);
    else persist();
    render();
    return true;
  }

  function restore(snap) {
    pendingHint = null;
    game.cols = snap.cols;
    game.moves = snap.moves;
    buildBlocks();
    doneBefore = Tumble.doneColours(game.cols, level().per);
  }

  function undo() {
    if (!game || game.status !== 'playing' || !game.history.length) return;
    finishAnims();
    restore(game.history.pop());
    Gamebox.sound('move');
    persist();
    render();
  }

  function restart() {
    if (!game || game.status !== 'playing' || game.moves === 0) return;
    finishAnims();
    // Undo can bring the old board back, so nothing is lost.
    game.history.push({ cols: game.cols, moves: game.moves });
    restore({ cols: game.start, moves: 0 });
    Gamebox.sound('deal');
    persist();
    render();
  }

  /** Hint in two steps: the first press shows what to do, the second does it. */
  function hint() {
    const t = table();
    if (!game || game.status !== 'playing' || !t) return;
    if (pendingHint) {
      const h = pendingHint;
      pendingHint = null;
      if (h.type === 'move') {
        // Only a hint that is played counts (no best time).
        game.hints++;
        selRow = h.r;
        play(h.r, h.d);
      } else {
        // Stepping back is only undo, so it costs nothing.
        finishAnims();
        while (game.history.length && Tumble.par(t, game.cols) < 0) restore(game.history.pop());
        Gamebox.sound('move');
        persist();
        render();
      }
      return;
    }
    const m = Tumble.hint(t, game.cols);
    if (m) {
      const [r, d] = m;
      selRow = r;
      pendingHint = { type: 'move', r, d, text: `Slide the marked row ${d < 0 ? 'left' : 'right'}. Press Hint again to do it.` };
    } else {
      const n = Tumble.stepsBack(t, game.cols, game.history);
      if (n <= 0) return;
      pendingHint = {
        type: 'back',
        text: `No way to sort this any more. Press Hint again to go back ${n} move${n === 1 ? '' : 's'}, to the last board that can.`,
      };
    }
    Gamebox.sound('pop');
    render();
  }

  // ---------- the end

  function finish(landed) {
    timer.stop();
    game.status = 'won';
    const secs = Math.floor(timer.seconds());
    const daily = mode === 'daily';
    const rec = Gamebox.record({
      mode: daily ? 'daily' : game.level,
      won: true,
      value: secs,
      daily,
      noBest: game.hints > 0,
      text: daily ? (info) => shareText(info.dailyStreak) : null,
    });
    game.history = [];
    persist();
    const wait = Gamebox.reducedMotion ? 0 : landed;
    setTimeout(() => {
      els.well.classList.add('won');
      Gamebox.sound('win');
    }, wait);
    showEnd(rec, Gamebox.reducedMotion ? 0 : wait + 900);
  }

  function starText(n) {
    return '★'.repeat(n) + '☆'.repeat(3 - n);
  }

  function shareText(streak) {
    const st = Tumble.stars(game.moves, game.par);
    return `Tumble #${Gamebox.dayNumber(dailyDate)} ${starText(st)} ${game.moves}/${game.par} moves${game.hints ? ' 💡' : ''}${streak ? ` 🔥${streak}` : ''}`;
  }

  /** The result card; `rec` is the record() result, or null when shown again after a reload. */
  function showEnd(rec, delay = 0) {
    const daily = mode === 'daily';
    const st = Tumble.stars(game.moves, game.par);
    const secs = Math.floor(timer.seconds());
    const extra = game.moves - game.par;
    const lines = [
      `${game.moves} moves in ${Gamebox.formatTime(secs)}`,
      extra <= 0 ? 'Par! The fewest moves possible.' : `Par is ${game.par}: ${extra} move${extra === 1 ? '' : 's'} to spare.`,
    ];
    if (game.hints) lines.push(`${game.hints} hint${game.hints === 1 ? '' : 's'} used, so no best time`);
    if (daily) lines.push('A new puzzle arrives tomorrow.');
    const actions = daily
      ? [{ label: 'Play practice', primary: true, onClick: () => setMode('practice') }]
      : [{ label: 'New game', primary: true, onClick: () => newPractice() }];
    actions.push({ label: 'View board', onClick: () => hideResult() });
    const today = daily && Gamebox.dailyToday();
    hideResult = Gamebox.showResult(els.result, {
      badge: starText(st),
      title: extra <= 0 ? 'Perfectly sorted!' : 'Sorted!',
      lines,
      newBest: !!(rec && rec.newBest),
      newBestText: 'New best time!',
      share: daily ? (today && today.text) || shareText(0) : null,
      actions,
      delay,
    });
  }

  // ---------- games and modes

  function load(g, secs = 0) {
    game = g;
    timer.reset(secs);
    build();
    if (game.status === 'won') els.well.classList.add('won');
    render();
    if (!ready[game.shape]) tableFor(game.shape).then(() => { if (game === g) render(); });
  }

  function waiting() {
    game = null;
    finishAnims();
    hideResult();
    els.result.hidden = true;
    els.status.textContent = 'Stacking blocks…';
    els.status.dataset.text = 'Stacking blocks…';
  }

  async function newPractice() {
    if (mode === 'practice' && started()) {
      const ok = await Gamebox.confirm({ title: 'Start a new game?', message: 'Your current game will be lost.', ok: 'New game' });
      if (!ok) {
        els.level.value = game.level;
        return;
      }
    }
    const name = els.level.value;
    store.set('level', name);
    const my = ++token;
    const rng = Gamebox.rng((Math.random() * 4294967296) >>> 0);
    const shape = Tumble.pickShape(name, rng);
    if (!ready[shape]) waiting();
    const t = await tableFor(shape);
    if (my !== token || mode !== 'practice') return;
    const p = Tumble.generate(t, LEVELS[shape], rng);
    load(newGame(name, shape, p.cols, p.par));
    Gamebox.sound('deal');
    persist();
  }

  async function loadDaily() {
    const today = Gamebox.today();
    dailyDate = today;
    const my = ++token;
    const saved = store.get('daily');
    const g = saved && saved.date === today && fromSave(saved);
    if (g) {
      load(g, saved.secs || 0);
      if (g.status === 'won') showEnd(null);
      return;
    }
    if (!ready[DAILY_LEVEL]) waiting();
    const t = await tableFor(DAILY_LEVEL);
    if (my !== token || mode !== 'daily') return;
    const p = Tumble.generate(t, LEVELS[DAILY_LEVEL], Gamebox.rng(Gamebox.dailySeed('tumble', today)));
    load(newGame(DAILY_LEVEL, DAILY_LEVEL, p.cols, p.par));
    persist();
  }

  function loadPractice() {
    const saved = store.get('game');
    const g = saved && fromSave(saved);
    if (g && g.status === 'playing') {
      ++token;
      els.level.value = g.level;
      load(g, saved.secs || 0);
      return;
    }
    newPractice();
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

  function setSymbols(on) {
    document.body.classList.toggle('symbols', on);
    els.symbols.setAttribute('aria-pressed', String(on));
    store.set('symbols', on);
  }

  // ---------- input: drag a row, tap its arrows, or use the keys

  function rowAt(clientY) {
    const rect = els.well.getBoundingClientRect();
    const h = level().h;
    const r = h - 1 - Math.floor(((clientY - rect.top) / rect.height) * h);
    return r >= 0 && r < h ? r : -1;
  }

  function rowEls(r) {
    const out = [];
    ids.forEach((col) => { if (col.length > r) out.push(blockEls.get(col[r])); });
    return out;
  }

  function nudge(r, px) {
    for (const el of rowEls(r)) el.style.translate = px ? `${px}px 0` : '';
  }

  els.well.addEventListener('pointerdown', (e) => {
    if (!game || game.status !== 'playing' || e.button > 0) return;
    const r = rowAt(e.clientY);
    if (r < 0 || !game.cols.some((col) => col.length > r)) return;
    drag = { id: e.pointerId, r, x0: e.clientX, y0: e.clientY, moved: false, steps: 0, cell: els.well.getBoundingClientRect().width / level().w };
    els.well.setPointerCapture(e.pointerId);
  });

  els.well.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0;
    const dy = e.clientY - drag.y0;
    if (!drag.moved) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
      if (Math.abs(dx) < 4) return;
      drag.moved = true;
      els.well.classList.add('dragging');
    }
    // The row follows the finger a little; past half a block it slides for real.
    if (Math.abs(dx) >= drag.cell * 0.55) {
      const d = Math.sign(dx);
      nudge(drag.r, 0);
      selRow = drag.r;
      if (play(drag.r, d)) { drag.x0 += d * drag.cell; drag.steps++; }
      else drag.x0 = e.clientX;
      return;
    }
    nudge(drag.r, dx * 0.6);
  });

  function endDrag(e, cancelled) {
    if (!drag || e.pointerId !== drag.id) return;
    const { r, moved, x0, cell, steps } = drag;
    drag = null;
    els.well.classList.remove('dragging');
    nudge(r, 0);
    if (cancelled || !game) return;
    const dx = e.clientX - x0;
    // A short flick slides too; after a slide in this drag the remainder is just slack.
    if (moved && !steps && Math.abs(dx) >= cell * 0.25) {
      selRow = r;
      play(r, Math.sign(dx));
    } else if (!moved) {
      selRow = r;
      render();
    }
  }

  els.well.addEventListener('pointerup', (e) => endDrag(e, false));
  els.well.addEventListener('pointercancel', (e) => endDrag(e, true));

  for (const side of [els.arrowsLeft, els.arrowsRight]) {
    side.addEventListener('click', (e) => {
      const b = e.target.closest('.arrow');
      if (!b || b.disabled) return;
      selRow = Number(b.dataset.r);
      play(selRow, Number(b.dataset.d));
    });
  }

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.altKey) { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (game && game.status === 'playing' && e.key.startsWith('Arrow')) {
      // Arrow keys on the mode tabs or buttons stay with the board.
      e.preventDefault();
      // The marker stays on rows that have blocks, even after the top row empties.
      const top = topRow();
      selRow = Math.min(selRow, top - 1);
      // The first up or down press only shows the marker.
      const shown = keyRow || els.well.classList.contains('show-row');
      if (e.key === 'ArrowUp') { if (shown) selRow = Math.min(top - 1, selRow + 1); }
      else if (e.key === 'ArrowDown') { if (shown) selRow = Math.max(0, selRow - 1); }
      else if (e.key === 'ArrowLeft') play(selRow, -1);
      else if (e.key === 'ArrowRight') play(selRow, 1);
      keyRow = true;
      render();
      return;
    }
    if (k === 'u' || k === 'z') undo();
    else if (k === 'h') hint();
    else if (k === 'r') restart();
    else if (k === 'n' && mode === 'practice') newPractice();
    else if (k === 'escape') {
      if (pendingHint) { pendingHint = null; render(); }
      hideRow();
    }
  });

  function hideRow() {
    if (!keyRow) return;
    keyRow = false;
    if (game) render();
  }

  // A tap or click hides the keyboard row marker again.
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || !e.target.closest('.arrow')) hideRow();
  });

  els.newGame.addEventListener('click', newPractice);
  els.level.addEventListener('change', newPractice);
  els.undo.addEventListener('click', undo);
  els.restart.addEventListener('click', restart);
  els.hint.addEventListener('click', hint);
  els.symbols.addEventListener('click', () => setSymbols(!document.body.classList.contains('symbols')));
  // Each mode keeps its own game, so switching loses nothing.
  for (const t of els.tabs) t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { persist(); return; }
    // A new day: bring in the new daily, unless yesterday's is still being played.
    if (mode === 'daily' && dailyDate !== Gamebox.today() && !started()) loadDaily();
  });
  window.addEventListener('pagehide', persist);

  // ---------- start

  setSymbols(store.get('symbols') === true);
  const savedLevel = store.get('level');
  if (SHAPES[savedLevel]) els.level.value = savedLevel;
  const param = Gamebox.param('mode');
  setMode(param === 'daily' || param === 'practice' ? param : (store.get('mode') === 'daily' ? 'daily' : 'practice'));
})();
