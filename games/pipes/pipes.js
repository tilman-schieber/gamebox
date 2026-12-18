/* Pipes — rules and browser UI.
 *
 * Every cell holds a pipe tile. Rotate the tiles until all pipes join into one
 * network fed by the source, with no open ends. A tile is a bit mask of the
 * sides it connects to: N = 1, E = 2, S = 4, W = 8. Cells are numbered
 * row by row, i = r * n + c.
 */
(function () {
  'use strict';

  const N = 1;
  const E = 2;
  const S = 4;
  const W = 8;
  const DIRS = [N, E, S, W];
  const STEP = { [N]: [-1, 0], [E]: [0, 1], [S]: [1, 0], [W]: [0, -1] };
  const OPPOSITE = { [N]: S, [E]: W, [S]: N, [W]: E };

  const SIZES = [5, 7, 9, 12];

  const Pipes = {
    N, E, S, W, DIRS, OPPOSITE, SIZES,

    /** The mask turned clockwise `times` quarter turns (negative: counter-clockwise). */
    rotate(mask, times = 1) {
      let m = mask;
      for (let k = ((times % 4) + 4) % 4; k > 0; k--) m = ((m << 1) | (m >> 3)) & 15;
      return m;
    },

    degree(mask) {
      return (mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1) + ((mask >> 3) & 1);
    },

    /** 'end' | 'straight' | 'corner' | 'tee' | 'cross' | 'empty'. */
    kind(mask) {
      const d = Pipes.degree(mask);
      if (d === 2) return mask === (N | S) || mask === (E | W) ? 'straight' : 'corner';
      return ['empty', 'end', null, 'tee', 'cross'][d];
    },

    /** The cell next to i in direction dir, or -1 off the board (wrap joins opposite edges). */
    neighbor(n, wrap, i, dir) {
      let r = Math.floor(i / n) + STEP[dir][0];
      let c = (i % n) + STEP[dir][1];
      if (wrap) {
        r = (r + n) % n;
        c = (c + n) % n;
      } else if (r < 0 || c < 0 || r >= n || c >= n) {
        return -1;
      }
      return r * n + c;
    },

    /** Cells joined to the source by matching pipes, as a Map from cell to BFS distance. */
    connected(game) {
      const { n, wrap, tiles, source } = game;
      const dist = new Map([[source, 0]]);
      const queue = [source];
      for (let q = 0; q < queue.length; q++) {
        const i = queue[q];
        for (const d of DIRS) {
          if (!(tiles[i] & d)) continue;
          const j = Pipes.neighbor(n, wrap, i, d);
          if (j < 0 || dist.has(j) || !(tiles[j] & OPPOSITE[d])) continue;
          dist.set(j, dist.get(i) + 1);
          queue.push(j);
        }
      }
      return dist;
    },

    /** Pipe ends that lead nowhere: off the board or into a cell without a matching pipe. */
    openEnds(game) {
      const { n, wrap, tiles } = game;
      const out = [];
      for (let i = 0; i < tiles.length; i++) {
        for (const d of DIRS) {
          if (!(tiles[i] & d)) continue;
          const j = Pipes.neighbor(n, wrap, i, d);
          if (j < 0 || !(tiles[j] & OPPOSITE[d])) out.push({ cell: i, dir: d });
        }
      }
      return out;
    },

    /** Joined pipe pairs, each counted once. */
    edgeCount(game) {
      const { n, wrap, tiles } = game;
      let count = 0;
      for (let i = 0; i < tiles.length; i++) {
        for (const d of [E, S]) {
          const j = Pipes.neighbor(n, wrap, i, d);
          if (j >= 0 && (tiles[i] & d) && (tiles[j] & OPPOSITE[d])) count++;
        }
      }
      return count;
    },

    /** Every cell reached from the source and no open ends. The pipes then form a tree,
     *  because rotating never changes the number of pipe ends (2 * (cells - 1)). */
    isSolved(game) {
      return Pipes.connected(game).size === game.tiles.length && Pipes.openEnds(game).length === 0;
    },

    /** A tree: all cells connected, cells - 1 joins, no open ends (so no loops either). */
    isTree(game) {
      return Pipes.isSolved(game) && Pipes.edgeCount(game) === game.tiles.length - 1;
    },

    /**
     * A random spanning tree by randomized Prim, grown from the source in the middle.
     * No crosses (at most three pipes per tile), and straight runs are made less likely
     * so the board has more corners and tees to think about.
     */
    generate(n, wrap = false, rng = Math.random) {
      const total = n * n;
      const source = Math.floor(n / 2) * n + Math.floor(n / 2);
      for (;;) {
        const tiles = new Array(total).fill(0);
        const inTree = new Array(total).fill(false);
        const frontier = [];
        const grow = (i) => {
          inTree[i] = true;
          for (const d of DIRS) {
            const j = Pipes.neighbor(n, wrap, i, d);
            if (j >= 0 && !inTree[j]) frontier.push([i, d]);
          }
        };
        grow(source);
        let added = 1;
        while (frontier.length && added < total) {
          const k = Math.floor(rng() * frontier.length);
          const [i, d] = frontier[k];
          const j = Pipes.neighbor(n, wrap, i, d);
          if (inTree[j] || Pipes.degree(tiles[i]) >= 3) {
            frontier[k] = frontier[frontier.length - 1];
            frontier.pop();
            continue;
          }
          // Would this turn the tile at i into a straight? Then usually pick another edge.
          if (tiles[i] === OPPOSITE[d] && frontier.length > 1 && rng() < 0.65) continue;
          frontier[k] = frontier[frontier.length - 1];
          frontier.pop();
          tiles[i] |= d;
          tiles[j] |= OPPOSITE[d];
          grow(j);
          added++;
        }
        // Rarely every way in to a cell runs through full tees; start again.
        if (added === total) return { tiles, source };
      }
    },

    newGame(n, { wrap = false, rng = Math.random } = {}) {
      const { tiles: solution, source } = Pipes.generate(n, wrap, rng);
      const game = {
        n,
        wrap,
        source,
        solution,
        tiles: solution.slice(),
        locked: new Array(n * n).fill(false),
        moves: 0,
        status: 'playing', // 'playing' | 'won'
      };
      do {
        game.tiles = solution.map((m) => Pipes.rotate(m, Math.floor(rng() * 4)));
      } while (Pipes.isSolved(game));
      return game;
    },

    /** Turn tile i a quarter clockwise (dir 1) or counter-clockwise (dir -1). Returns a new game. */
    turn(game, i, dir = 1) {
      if (game.status !== 'playing' || game.locked[i]) return game;
      const tiles = game.tiles.slice();
      tiles[i] = Pipes.rotate(tiles[i], dir);
      const next = { ...game, tiles, moves: game.moves + 1 };
      if (Pipes.isSolved(next)) next.status = 'won';
      return next;
    },

    toggleLock(game, i) {
      if (game.status !== 'playing') return game;
      const locked = game.locked.slice();
      locked[i] = !locked[i];
      return { ...game, locked };
    },

    /** Clockwise quarter turns (0-3) that bring tile i to the generated solution. */
    turnsToSolve(game, i) {
      for (let k = 0; k < 4; k++) if (Pipes.rotate(game.tiles[i], k) === game.solution[i]) return k;
      return -1;
    },

    /** Daily board size by weekday (0 = Sunday): small early in the week, big at the weekend. */
    DAILY_SIZES: [12, 7, 7, 9, 9, 9, 12],

    dailySize(weekday) {
      return Pipes.DAILY_SIZES[weekday];
    },

    /** Today's puzzle: walled, sized by weekday, the same for everyone from a seeded rng. */
    daily(weekday, rng) {
      return Pipes.newGame(Pipes.dailySize(weekday), { wrap: false, rng });
    },

    /**
     * A tile to fix for a hint, or -1. Wrongly locked tiles come first (they block
     * the player), then the wrong tile closest to the source along the solution,
     * so hints grow the network outward.
     */
    hintCell(game) {
      const wrong = [];
      for (let i = 0; i < game.tiles.length; i++) if (Pipes.turnsToSolve(game, i) !== 0) wrong.push(i);
      if (!wrong.length) return -1;
      const locked = wrong.find((i) => game.locked[i]);
      if (locked !== undefined) return locked;
      const dist = Pipes.connected({ ...game, tiles: game.solution });
      return wrong.reduce((a, b) => (dist.get(b) < dist.get(a) ? b : a));
    },

    /** Put tile i into its solved place and lock it. Counts as one move. */
    applyHint(game, i) {
      if (game.status !== 'playing' || i < 0) return game;
      const tiles = game.tiles.slice();
      const locked = game.locked.slice();
      tiles[i] = game.solution[i];
      locked[i] = true;
      const next = { ...game, tiles, locked, moves: game.moves + 1 };
      if (Pipes.isSolved(next)) next.status = 'won';
      return next;
    },

    /**
     * Take back one step: { i, dir } for a turn, { i, prev, wasLocked } for a hint.
     * Undoing works on locked tiles too: it restores, it does not play.
     */
    undo(game, step) {
      if (game.status !== 'playing' || !step) return game;
      const tiles = game.tiles.slice();
      let locked = game.locked;
      if (step.prev !== undefined) {
        tiles[step.i] = step.prev;
        locked = locked.slice();
        locked[step.i] = !!step.wasLocked;
      } else {
        tiles[step.i] = Pipes.rotate(tiles[step.i], -step.dir);
      }
      return { ...game, tiles, locked, moves: Math.max(0, game.moves - 1) };
    },

    /** A saved game that is safe to resume, or null. */
    validGame(g) {
      if (!g || !SIZES.includes(g.n) || !Array.isArray(g.tiles) || !Array.isArray(g.solution)) return null;
      const total = g.n * g.n;
      const masks = (a) => Array.isArray(a) && a.length === total && a.every((m) => Number.isInteger(m) && m >= 0 && m < 16);
      if (!masks(g.tiles) || !masks(g.solution) || !Array.isArray(g.locked) || g.locked.length !== total) return null;
      if (!Number.isInteger(g.source) || g.source < 0 || g.source >= total) return null;
      // Rotation never changes a tile's shape.
      if (g.tiles.some((m, i) => Pipes.degree(m) !== Pipes.degree(g.solution[i]))) return null;
      return g;
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Pipes;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const LONG_PRESS_MS = 450;
  const WAVE_STEP_MS = 25;
  const WAVE_MAX_MS = 2000;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const modeKey = (g) => `${g.n}${g.wrap ? '-wrap' : ''}`;

  const store = Gamebox.init({
    id: 'pipes',
    title: 'Pipes',
    metric: { label: 'Best time', better: 'low', format: Gamebox.formatTime },
    modes: (id) => {
      if (id === 'daily') return 'Daily';
      const [n, wrap] = id.split('-');
      return `${n} × ${n}${wrap ? ' · wrap around' : ''}`;
    },
    daily: true,
  });

  // Old keys from before Gamebox: best times per board become the stats' bests.
  (function migrate() {
    const stats = store.get('stats') || Gamebox.emptyStats();
    let changed = false;
    for (const n of SIZES) {
      for (const wrap of ['', '-wrap']) {
        const old = `pipes-best-${n}${wrap}`;
        const v = parseInt(Gamebox.readRaw(old), 10);
        if (Number.isFinite(v)) {
          const m = stats.modes[`${n}${wrap}`] || { played: 0, won: 0, streak: 0, maxStreak: 0, best: null, total: 0, last: null };
          if (m.best == null || v < m.best) m.best = v;
          stats.modes[`${n}${wrap}`] = m;
          changed = true;
        }
        Gamebox.removeRaw(old);
      }
    }
    if (changed) store.set('stats', stats);
    store.migrate('pipes-size', 'size', Number);
    store.migrate('pipes-mode', 'edges', String);
  })();

  const $ = (id) => document.getElementById(id);
  const els = {
    board: $('board'),
    size: $('size'),
    edges: $('edges'),
    sizeLabel: $('size-label'),
    edgesLabel: $('edges-label'),
    newGame: $('new-game'),
    lockMode: $('lock-mode'),
    undo: $('undo'),
    hint: $('hint'),
    name: $('name'),
    moves: $('moves'),
    time: $('time'),
    best: $('best'),
    bestStat: $('best-stat'),
    result: $('result'),
    tabs: [...document.querySelectorAll('.tab')],
  };

  let mode = 'practice';   // 'daily' | 'practice'
  let game = null;
  let history = [];        // undo steps: { i, dir } or { i, prev, wasLocked }
  let hints = 0;
  let dailyDate = null;
  let cellEls = [];
  let angles = [];
  let focus = 0;
  let locking = false;
  let pressTimer = null;
  let longPressed = false;
  let resultTimer = null;
  let hideResult = () => {};
  const timer = Gamebox.timer(renderTime);

  // ---------- storage

  function persist() {
    if (!game) return;
    const data = { ...game, secs: Math.floor(timer.seconds()), history: history.slice(-100), hints };
    if (mode === 'daily') store.set('daily', { ...data, date: dailyDate });
    else store.set('game', data);
  }

  function started() {
    return game && game.status === 'playing' && game.moves > 0;
  }

  // ---------- tile art

  function el(name, attrs, parent) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (parent) parent.appendChild(node);
    return node;
  }

  // Arms run from the edge to the hub; corners are one smooth bend. Drawn once per
  // layer (wall, water/body, shine) so the pipe gets a rim and a highlight.
  function pipePath(mask) {
    const kind = Pipes.kind(mask);
    if (kind === 'corner') {
      // N|E bend, turned to the corner's orientation.
      const turns = { [N | E]: 0, [E | S]: 1, [S | W]: 2, [W | N]: 3 }[mask];
      return { d: 'M50 0 A50 50 0 0 0 100 50', transform: `rotate(${turns * 90} 50 50)` };
    }
    const end = { [N]: '50 0', [E]: '100 50', [S]: '50 100', [W]: '0 50' };
    return { d: DIRS.filter((d) => mask & d).map((d) => `M50 50 L${end[d]}`).join(' ') };
  }

  function tileSvg(mask, isSource) {
    const svg = el('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true', class: 'tile' });
    const { d, transform } = pipePath(mask);
    for (const [cls, width] of [['wall', 34], ['body', 22], ['shine', 6]]) {
      const p = el('path', { d, class: cls, 'stroke-width': width }, svg);
      if (transform) p.setAttribute('transform', transform);
    }
    // Couplings where the pipe meets the next tile.
    for (const dir of DIRS) {
      if (!(mask & dir)) continue;
      const turns = DIRS.indexOf(dir);
      el('rect', { x: 29, y: 0, width: 42, height: 7, rx: 2, class: 'flange', transform: `rotate(${turns * 90} 50 50)` }, svg);
    }
    if (Pipes.kind(mask) === 'tee') {
      el('circle', { cx: 50, cy: 50, r: 13, class: 'hub' }, svg);
    }
    if (Pipes.kind(mask) === 'end' && !isSource) {
      el('circle', { cx: 50, cy: 50, r: 22, class: 'term-rim' }, svg);
      el('circle', { cx: 50, cy: 50, r: 15, class: 'term' }, svg);
      el('circle', { cx: 50, cy: 50, r: 5.5, class: 'term-cap' }, svg);
    }
    return svg;
  }

  // The pump sits on top of the source tile and stays upright while its pipes turn.
  function pumpSvg() {
    const svg = el('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true', class: 'pump-layer' });
    el('circle', { cx: 50, cy: 50, r: 33, class: 'pump-rim' }, svg);
    el('circle', { cx: 50, cy: 50, r: 26, class: 'pump' }, svg);
    el('path', { d: 'M50 33 C57 43 62 49 62 55 A12 12 0 0 1 38 55 C38 49 43 43 50 33 Z', class: 'drop' }, svg);
    return svg;
  }

  // ---------- board

  function build() {
    const n = game.n;
    els.board.innerHTML = '';
    els.board.style.setProperty('--n', n);
    els.board.classList.remove('won');
    els.board.classList.toggle('wrap', game.wrap);
    cellEls = [];
    angles = new Array(n * n).fill(0);
    focus = Math.min(focus, n * n - 1);
    for (let i = 0; i < n * n; i++) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cell';
      cell.dataset.i = i;
      cell.tabIndex = i === focus ? 0 : -1;
      const r = Math.floor(i / n) + 1;
      const c = (i % n) + 1;
      cell.setAttribute('aria-label', `${i === game.source ? 'Source, ' : ''}row ${r}, column ${c}`);
      cell.appendChild(tileSvg(game.tiles[i], i === game.source));
      if (i === game.source) {
        cell.classList.add('source');
        cell.appendChild(pumpSvg());
      }
      els.board.appendChild(cell);
      cellEls.push(cell);
    }
    clearTimeout(resultTimer);
    hideResult();
    els.result.hidden = true;
  }

  function render() {
    const dist = Pipes.connected(game);
    for (let i = 0; i < cellEls.length; i++) {
      const cell = cellEls[i];
      const d = dist.get(i);
      // Water reaches each tile a little later the further it is from the source.
      cell.style.setProperty('--delay', d === undefined ? '0ms' : `${Math.min(d * WAVE_STEP_MS, WAVE_MAX_MS)}ms`);
      cell.classList.toggle('wet', d !== undefined);
      cell.classList.toggle('locked', game.locked[i]);
      cell.setAttribute('aria-pressed', String(game.locked[i]));
      cell.querySelector('.tile').style.transform = `rotate(${angles[i]}deg)`;
    }
    els.moves.textContent = game.moves;
    els.name.textContent = mode === 'daily'
      ? `Daily #${Gamebox.dayNumber(dailyDate)}`
      : `${game.n}×${game.n}${game.wrap ? ' wrap' : ''}`;
    renderTime();
    const best = Gamebox.best(modeKey(game));
    els.bestStat.hidden = best == null || mode === 'daily';
    if (best != null) els.best.textContent = Gamebox.formatTime(best);
    els.lockMode.setAttribute('aria-pressed', String(locking));
    els.undo.disabled = game.status !== 'playing' || !history.length;
    els.hint.disabled = game.status !== 'playing';
    return dist;
  }

  function renderTime() {
    els.time.textContent = Gamebox.formatTime(timer.seconds());
  }

  function play(next, step) {
    if (next === game) return null;
    if (!timer.running && game.status === 'playing') timer.start();
    game = next;
    history.push(step);
    const dist = render();
    if (game.status === 'won') finish(dist);
    else persist();
    return dist;
  }

  function turn(i, dir) {
    if (game.status !== 'playing' || game.locked[i]) return;
    angles[i] += dir * 90;
    if (play(Pipes.turn(game, i, dir), { i, dir })) Gamebox.sound('tap');
  }

  function lock(i) {
    if (game.status !== 'playing') return;
    game = Pipes.toggleLock(game, i);
    render();
    persist();
  }

  function undo() {
    if (game.status !== 'playing' || !history.length) return;
    const step = history.pop();
    if (step.prev !== undefined) {
      // A hint replaced the tile: rebuild its art from the old mask.
      const cell = cellEls[step.i];
      angles[step.i] = 0;
      cell.replaceChild(tileSvg(step.prev, step.i === game.source), cell.querySelector('.tile'));
    } else {
      angles[step.i] -= step.dir * 90;
    }
    game = Pipes.undo(game, step);
    Gamebox.sound('move');
    render();
    persist();
  }

  function hint() {
    if (game.status !== 'playing') return;
    const i = Pipes.hintCell(game);
    if (i < 0) return;
    const k = Pipes.turnsToSolve(game, i);
    const step = { i, prev: game.tiles[i], wasLocked: game.locked[i] };
    hints++;
    // The shortest way round: three turns clockwise is one back.
    angles[i] += k === 3 ? -90 : k * 90;
    if (focus !== i) setFocus(i);
    const cell = cellEls[i];
    cell.classList.remove('hinted');
    void cell.offsetWidth;
    cell.classList.add('hinted');
    play(Pipes.applyHint(game, i), step);
    Gamebox.sound('pop');
  }

  // ---------- the end

  function finish(dist) {
    timer.stop();
    const secs = Math.floor(timer.seconds());
    const daily = mode === 'daily';
    let text = null;
    if (daily) {
      // The streak this solve makes, for the share line (record() stores the text).
      const after = Gamebox.applyResult(Gamebox.loadStats(), { mode: 'daily', won: true, value: secs, daily: Gamebox.today() });
      text = shareText(secs, Gamebox.currentDailyStreak(after.stats));
    }
    const rec = Gamebox.record({ mode: daily ? 'daily' : modeKey(game), won: true, value: secs, daily, text, noBest: hints > 0 });
    history = [];
    persist();
    let far = 0;
    for (const d of dist.values()) far = Math.max(far, d);
    const wave = Math.min(far * WAVE_STEP_MS, WAVE_MAX_MS);
    // Let the water arrive, then pulse across the board, then show the card.
    els.board.classList.add('won');
    Gamebox.sound('win');
    render();
    showEnd(rec, Gamebox.reducedMotion ? 0 : wave + 700);
  }

  function shareText(secs, streak) {
    return `Pipes #${Gamebox.dayNumber(dailyDate)} 🚰 ${Gamebox.formatTime(secs)}${hints ? ' 💡' : ''}${streak ? ` 🔥${streak}` : ''}`;
  }

  /** The result card; `rec` is the record() result, or null when shown again after a reload. */
  function showEnd(rec, delay = 0) {
    const secs = Math.floor(timer.seconds());
    const daily = mode === 'daily';
    const lines = [`${game.moves} moves in ${Gamebox.formatTime(secs)}`];
    if (hints) lines.push(`${hints} hint${hints === 1 ? '' : 's'} used, so no best time`);
    if (daily) lines.push('A new puzzle arrives tomorrow.');
    const actions = daily
      ? [{ label: 'Play practice', primary: true, onClick: () => setMode('practice') }]
      : [{ label: 'New game', primary: true, onClick: () => newPractice() }];
    actions.push({ label: 'View board', onClick: () => hideResult() });
    const today = daily && Gamebox.dailyToday();
    hideResult = Gamebox.showResult(els.result, {
      badge: '🚰',
      title: 'All connected!',
      lines,
      newBest: !!(rec && rec.newBest),
      newBestText: 'New best time!',
      share: daily ? (today && today.text) || shareText(secs, 0) : null,
      actions,
      delay,
    });
  }

  // ---------- games and modes

  function load(g, h = [], secs = 0, usedHints = 0) {
    game = g;
    history = h;
    hints = usedHints;
    timer.reset(secs);
    build();
    if (game.status === 'won') els.board.classList.add('won');
    render();
  }

  function fromSave(s) {
    const g = Pipes.validGame(s);
    if (!g) return null;
    const { n, wrap, source, solution, tiles, locked } = g;
    const game = { n, wrap: !!wrap, source, solution, tiles, locked: locked.map(Boolean), moves: Number(g.moves) || 0, status: 'playing' };
    if (Pipes.isSolved(game)) game.status = 'won';
    return game;
  }

  async function newPractice() {
    if (mode === 'practice' && started()) {
      const ok = await Gamebox.confirm({ title: 'Start a new game?', message: 'Your current game will be lost.', ok: 'New game' });
      if (!ok) {
        els.size.value = String(game.n);
        els.edges.value = game.wrap ? 'wrap' : 'walled';
        return;
      }
    }
    store.set('size', Number(els.size.value));
    store.set('edges', els.edges.value);
    load(Pipes.newGame(Number(els.size.value), { wrap: els.edges.value === 'wrap' }));
    persist();
  }

  function loadDaily() {
    const today = Gamebox.today();
    dailyDate = today;
    const saved = store.get('daily');
    const g = saved && saved.date === today && fromSave(saved);
    if (g) {
      load(g, Array.isArray(saved.history) ? saved.history : [], saved.secs || 0, saved.hints || 0);
      if (g.status === 'won') showEnd(null);
      return;
    }
    load(Pipes.daily(Gamebox.weekday(today), Gamebox.rng(Gamebox.dailySeed('pipes', today))));
    persist();
  }

  function loadPractice() {
    const saved = store.get('game');
    const g = saved && fromSave(saved);
    if (g && g.status === 'playing') {
      els.size.value = String(g.n);
      els.edges.value = g.wrap ? 'wrap' : 'walled';
      load(g, Array.isArray(saved.history) ? saved.history : [], saved.secs || 0, saved.hints || 0);
      return;
    }
    load(Pipes.newGame(Number(els.size.value), { wrap: els.edges.value === 'wrap' }));
    persist();
  }

  function setMode(m) {
    if (game) persist();
    mode = m;
    store.set('mode', m);
    for (const t of els.tabs) t.setAttribute('aria-pressed', String(t.dataset.mode === m));
    els.sizeLabel.hidden = m === 'daily';
    els.edgesLabel.hidden = m === 'daily';
    els.newGame.hidden = m === 'daily';
    if (m === 'daily') loadDaily(); else loadPractice();
  }

  function setFocus(i) {
    cellEls[focus].tabIndex = -1;
    focus = i;
    cellEls[focus].tabIndex = 0;
    cellEls[focus].focus();
  }

  function cellIndex(target) {
    const cell = target.closest('.cell');
    return cell ? Number(cell.dataset.i) : -1;
  }

  // ---------- input

  els.board.addEventListener('click', (e) => {
    const i = cellIndex(e.target);
    if (i < 0) return;
    // The click that ends a long press must not also turn the tile.
    if (longPressed) {
      longPressed = false;
      return;
    }
    if (focus !== i) setFocus(i);
    if (locking) lock(i);
    else turn(i, e.shiftKey ? -1 : 1);
  });

  els.board.addEventListener('contextmenu', (e) => {
    const i = cellIndex(e.target);
    if (i < 0) return;
    e.preventDefault();
    // Touch browsers also fire contextmenu on a long press, which already locked the tile.
    if (longPressed) return;
    if (locking) lock(i);
    else turn(i, -1);
  });

  // Touch: a long press locks or unlocks the tile.
  els.board.addEventListener('pointerdown', (e) => {
    longPressed = false;
    const i = cellIndex(e.target);
    if (i < 0 || e.pointerType === 'mouse') return;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      longPressed = true;
      lock(i);
    }, LONG_PRESS_MS);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    els.board.addEventListener(type, () => clearTimeout(pressTimer));
  }

  els.board.addEventListener('keydown', (e) => {
    const i = cellIndex(e.target);
    if (i < 0 || Gamebox.ignoreKey(e)) return;
    const n = game.n;
    const r = Math.floor(i / n);
    const c = i % n;
    const moves = {
      ArrowUp: [r - 1, c], ArrowDown: [r + 1, c], ArrowLeft: [r, c - 1], ArrowRight: [r, c + 1],
    };
    if (moves[e.key]) {
      e.preventDefault();
      const [nr, nc] = moves[e.key];
      setFocus(((nr + n) % n) * n + ((nc + n) % n));
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault(); // handled here, not as a button click
      turn(i, e.shiftKey ? -1 : 1);
    } else if (e.key === 'l' || e.key === 'L') {
      lock(i);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.altKey) { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'u' || k === 'z') undo();
    else if (k === 'h') hint();
    else if (k === 'n' && mode === 'practice') newPractice();
  });

  els.newGame.addEventListener('click', newPractice);
  els.size.addEventListener('change', newPractice);
  els.edges.addEventListener('change', newPractice);
  els.undo.addEventListener('click', undo);
  els.hint.addEventListener('click', hint);
  els.lockMode.addEventListener('click', () => {
    locking = !locking;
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

  const savedSize = store.get('size');
  if (SIZES.includes(savedSize)) els.size.value = String(savedSize);
  if (store.get('edges') === 'wrap') els.edges.value = 'wrap';
  const param = Gamebox.param('mode');
  setMode(param === 'daily' || param === 'practice' ? param : (store.get('mode') === 'daily' ? 'daily' : 'practice'));
})();
