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

    formatTime(seconds) {
      const s = Math.max(0, Math.floor(seconds));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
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

  const els = {
    board: document.getElementById('board'),
    size: document.getElementById('size'),
    mode: document.getElementById('mode'),
    newGame: document.getElementById('new-game'),
    lockMode: document.getElementById('lock-mode'),
    moves: document.getElementById('moves'),
    time: document.getElementById('time'),
    best: document.getElementById('best'),
    bestStat: document.getElementById('best-stat'),
  };

  let game = null;
  let cellEls = [];
  let angles = [];
  let resultEl = null;
  let focus = 0;
  let locking = false;
  let startedAt = 0;
  let elapsed = 0;
  let ticker = null;
  let newBest = false;
  let pressTimer = null;
  let longPressed = false;
  let resultTimer = null;

  // ---------- storage

  function load(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function save(key, value) {
    try { localStorage.setItem(key, value); } catch { /* storage unavailable: not kept */ }
  }

  function bestKey() {
    return `pipes-best-${game.n}${game.wrap ? '-wrap' : ''}`;
  }

  function loadBest() {
    const v = parseInt(load(bestKey()), 10);
    return Number.isFinite(v) ? v : null;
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
    cellEls = [];
    angles = new Array(n * n).fill(0);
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
    resultEl = document.createElement('div');
    resultEl.className = 'result-card';
    resultEl.setAttribute('role', 'status');
    resultEl.hidden = true;
    els.board.appendChild(resultEl);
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
    renderTime();
    const best = loadBest();
    els.bestStat.hidden = best === null;
    if (best !== null) els.best.textContent = Pipes.formatTime(best);
    els.lockMode.setAttribute('aria-pressed', String(locking));
    els.lockMode.classList.toggle('active', locking);
    return dist;
  }

  function renderTime() {
    const secs = game.status === 'playing' && ticker ? (Date.now() - startedAt) / 1000 : elapsed;
    els.time.textContent = Pipes.formatTime(secs);
  }

  function stopTimer() {
    clearInterval(ticker);
    ticker = null;
  }

  function turn(i, dir) {
    if (game.status !== 'playing' || game.locked[i]) return;
    if (!ticker && game.moves === 0) {
      startedAt = Date.now();
      ticker = setInterval(renderTime, 250);
    }
    game = Pipes.turn(game, i, dir);
    angles[i] += dir * 90;
    const dist = render();
    if (game.status === 'won') finish(dist);
  }

  function lock(i) {
    game = Pipes.toggleLock(game, i);
    render();
  }

  function finish(dist) {
    elapsed = Math.floor((Date.now() - startedAt) / 1000);
    stopTimer();
    const best = loadBest();
    newBest = best === null || elapsed < best;
    if (newBest) save(bestKey(), String(elapsed));
    let far = 0;
    for (const d of dist.values()) far = Math.max(far, d);
    const wave = Math.min(far * WAVE_STEP_MS, WAVE_MAX_MS);
    // Let the water arrive, then pulse across the board, then show the card.
    els.board.classList.add('won');
    resultTimer = setTimeout(showResult, wave + 700);
    render();
  }

  function showResult() {
    const best = loadBest();
    resultEl.innerHTML = '';
    const h = document.createElement('h2');
    h.textContent = 'All connected!';
    const p = document.createElement('p');
    p.textContent = `${game.moves} moves in ${Pipes.formatTime(elapsed)}`;
    const p2 = document.createElement('p');
    p2.className = 'result-best';
    p2.textContent = newBest ? 'New best time!' : `Best ${Pipes.formatTime(best)}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.textContent = 'New puzzle';
    btn.addEventListener('click', newGame);
    resultEl.append(h, p, p2, btn);
    resultEl.hidden = false;
    btn.focus();
  }

  function newGame() {
    stopTimer();
    clearTimeout(pressTimer);
    clearTimeout(resultTimer);
    elapsed = 0;
    newBest = false;
    const n = Number(els.size.value);
    const wrap = els.mode.value === 'wrap';
    save('pipes-size', String(n));
    save('pipes-mode', els.mode.value);
    game = Pipes.newGame(n, { wrap });
    focus = Math.min(focus, n * n - 1);
    build();
    els.board.classList.toggle('wrap', wrap);
    render();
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
    if (i < 0 || e.metaKey || e.ctrlKey || e.altKey) return;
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

  els.newGame.addEventListener('click', newGame);
  els.size.addEventListener('change', newGame);
  els.mode.addEventListener('change', newGame);
  els.lockMode.addEventListener('click', () => {
    locking = !locking;
    render();
  });

  const savedSize = load('pipes-size');
  if (savedSize && SIZES.includes(Number(savedSize))) els.size.value = savedSize;
  if (load('pipes-mode') === 'wrap') els.mode.value = 'wrap';

  newGame();
})();
