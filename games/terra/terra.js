/* Terra: the rules, without any page. The map is a grid of cells (fog, land, reef);
 * the boat follows a route, leaves a line in the fog and closes it at the next coast.
 * Everything that matters is in one plain state object, moved on by step(). */
(function () {
  'use strict';

  const { SEAS, LEVELS } = typeof module !== 'undefined' && module.exports ? require('./levels.js') : window.TerraLevels;

  const WIDTH = 360;
  const HEIGHT = 500;
  const CELL = 2;
  const COLS = WIDTH / CELL;
  const ROWS = HEIGHT / CELL;
  const SIZE = COLS * ROWS;
  const FOG = 0;
  const LAND = 1;
  const REEF = 2;

  const BOAT_SPEED = 120;
  const LAND_SPEED = 420;
  const REEF_SPEED = 75;
  const EDGE = 8; // the strip of land around every map
  const STROKE = 3; // half the width of the land a line turns into
  const SHORT = 30; // a shorter line is taken back instead of used up
  const HULL = { rx: 23, ry: 9 }; // what tears a line
  const KEEL = 9; // what bumps into the coast
  const TOP_SPEED = 1.8; // times the ship's normal speed, in a chase
  const TOP_ANGER = 1.45; // times the normal speed, from waiting alone
  const FADE = { every: 8, hidden: 3.2 };

  // ---------- small helpers

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const cellOf = (x, y) => clamp(Math.floor(y / CELL), 0, ROWS - 1) * COLS + clamp(Math.floor(x / CELL), 0, COLS - 1);
  const turn = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  function hash(x, y, seed) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 982451653);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  /** Smooth noise between 0 and 1. */
  function noise(x, y, seed) {
    const i = Math.floor(x);
    const j = Math.floor(y);
    let u = x - i;
    let v = y - j;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    const a = hash(i, j, seed);
    const b = hash(i + 1, j, seed);
    const c = hash(i, j + 1, seed);
    const d = hash(i + 1, j + 1, seed);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  /** The state's own random numbers, so that a game can be repeated exactly. */
  function random(s) {
    s.seed = (s.seed + 0x6d2b79f5) >>> 0;
    let t = s.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // ---------- maps

  function inBlobs(blobs, x, y, seed) {
    return blobs.some(([cx, cy, rx, ry], i) => {
      const d = Math.hypot((x - cx) / rx, (y - cy) / ry);
      return d < 0.82 + 0.36 * noise(x / 17, y / 17, seed + i);
    });
  }

  /** The cells of a level before the first line. */
  function buildGrid(index) {
    const L = LEVELS[index];
    const grid = new Uint8Array(SIZE);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = (c + 0.5) * CELL;
        const y = (r + 0.5) * CELL;
        const rim = Math.min(x, y, WIDTH - x, HEIGHT - y);
        const seed = index * 40 + 1;
        grid[r * COLS + c] = rim < EDGE || inBlobs(L.land, x, y, seed) || inBlobs(L.isles, x, y, seed + 10) ? LAND
          : inBlobs(L.reefs, x, y, seed + 20) ? REEF : FOG;
      }
    }
    return grid;
  }

  const open = (grid) => { let n = 0; for (let i = 0; i < SIZE; i++) if (grid[i] !== LAND) n++; return n; };

  /** Parts of the fog that hang together: { label per cell (0 = land), sizes }. */
  function regions(grid) {
    const label = new Uint16Array(SIZE);
    const sizes = [0];
    const stack = new Int32Array(SIZE);
    for (let i = 0; i < SIZE; i++) {
      if (grid[i] === LAND || label[i]) continue;
      const id = sizes.length;
      let n = 0;
      let top = 0;
      stack[top++] = i;
      label[i] = id;
      while (top) {
        const k = stack[--top];
        n++;
        const c = k % COLS;
        if (c > 0 && grid[k - 1] !== LAND && !label[k - 1]) { label[k - 1] = id; stack[top++] = k - 1; }
        if (c < COLS - 1 && grid[k + 1] !== LAND && !label[k + 1]) { label[k + 1] = id; stack[top++] = k + 1; }
        if (k >= COLS && grid[k - COLS] !== LAND && !label[k - COLS]) { label[k - COLS] = id; stack[top++] = k - COLS; }
        if (k < SIZE - COLS && grid[k + COLS] !== LAND && !label[k + COLS]) { label[k + COLS] = id; stack[top++] = k + COLS; }
      }
      sizes.push(n);
    }
    return { label, sizes };
  }

  /** The nearest cell to (x, y) that passes the test, as a point, or null. */
  function nearest(grid, x, y, test, within = 999) {
    const c0 = clamp(Math.floor(x / CELL), 0, COLS - 1);
    const r0 = clamp(Math.floor(y / CELL), 0, ROWS - 1);
    let best = null;
    let min = within * within;
    for (let d = 0; d <= ROWS; d++) {
      if (d > 1 && (d - 1) * CELL * (d - 1) * CELL > min) break;
      for (let r = Math.max(0, r0 - d); r <= Math.min(ROWS - 1, r0 + d); r++) {
        const step = Math.abs(r - r0) === d ? 1 : 2 * d || 1;
        for (let c = c0 - d; c <= c0 + d; c += step) {
          if (c < 0 || c >= COLS || !test(grid[r * COLS + c])) continue;
          const px = (c + 0.5) * CELL;
          const py = (r + 0.5) * CELL;
          const q = (px - x) ** 2 + (py - y) ** 2;
          if (q < min) { min = q; best = { x: px, y: py }; }
        }
      }
    }
    return best;
  }

  const isLand = (v) => v === LAND;
  const isOpen = (v) => v !== LAND;

  /** A line turns into a strip of land. */
  function stamp(grid, points) {
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[Math.min(i + 1, points.length - 1)];
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / CELL));
      for (let k = 0; k < n; k++) {
        const x = a.x + ((b.x - a.x) * k) / n;
        const y = a.y + ((b.y - a.y) * k) / n;
        for (let r = Math.max(0, Math.floor((y - STROKE) / CELL)); r <= Math.min(ROWS - 1, Math.floor((y + STROKE) / CELL)); r++) {
          for (let c = Math.max(0, Math.floor((x - STROKE) / CELL)); c <= Math.min(COLS - 1, Math.floor((x + STROKE) / CELL)); c++) {
            const px = (c + 0.5) * CELL - x;
            const py = (r + 0.5) * CELL - y;
            if (px * px + py * py <= STROKE * STROKE) grid[r * COLS + c] = LAND;
          }
        }
      }
    }
  }

  /** What a line would do: { grid after it, gained cells, parted: each ship in a part of its own }. */
  function survey(grid, points, ships) {
    const next = grid.slice();
    stamp(next, points);
    const { label, sizes } = regions(next);
    const held = ships.map((g) => {
      const at = nearest(next, g.x, g.y, isOpen);
      return at ? label[cellOf(at.x, at.y)] : 0;
    });
    const parted = ships.length > 1 && new Set(held).size === ships.length;
    if (sizes.length > 2) for (let i = 0; i < SIZE; i++) if (label[i] && !held.includes(label[i])) next[i] = LAND;
    let gained = 0;
    for (let i = 0; i < SIZE; i++) if (grid[i] !== next[i]) gained++;
    return { grid: next, gained, parted };
  }

  // ---------- the game

  function create(index, seed = 1) {
    const L = LEVELS[index];
    const grid = buildGrid(index);
    const s = {
      level: index, seed: (seed * 7919 + index * 104729) >>> 0, phase: 'play', time: 0,
      grid, total: open(grid), charted: 0, lines: L.lines, score: 0, parted: false,
      boat: { x: WIDTH / 2, y: HEIGHT - 4, a: -Math.PI / 2 },
      route: [], hop: null, line: null, openFor: 0, ships: [],
    };
    const coast = nearest(grid, WIDTH / 2, HEIGHT - 40, isLand);
    s.boat.x = coast.x;
    s.boat.y = coast.y;
    for (let i = 0; i < L.ships; i++) {
      // Somewhere in open water, well off the coast and the other ship.
      let spot = { x: WIDTH / 2, y: HEIGHT / 2 };
      for (let k = 0; k < 200; k++) {
        const p = { x: 60 + random(s) * (WIDTH - 120), y: 60 + random(s) * (HEIGHT - 190) };
        if (nearest(grid, p.x, p.y, isLand, 30) || s.ships.some((g) => Math.hypot(g.x - p.x, g.y - p.y) < 60)) continue;
        spot = p;
        break;
      }
      s.ships.push({ ...spot, a: random(s) * Math.PI * 2, bend: 0, phase: i * 3.7 });
    }
    return s;
  }

  const percent = (s) => (100 * s.charted) / s.total;
  const sailing = (s) => !!s.line;

  /** Points for a piece of p percent: twice as big is worth much more than twice as much. */
  const points = (p) => Math.round((p * p * 2 + p * 10) / 10) * 10;

  /** 0–1: how well a ship can be seen. */
  function visible(s, g) {
    if (!LEVELS[s.level].fade || s.phase !== 'play') return 1;
    const t = (s.time + g.phase) % FADE.every;
    const start = FADE.every - FADE.hidden;
    return t < start ? Math.min(1, t / 0.6 + (s.time < 1 ? 1 : 0)) : Math.max(0, 1 - (t - start) / 0.6);
  }

  function shipSpeed(s) {
    const L = LEVELS[s.level];
    const angry = Math.min(TOP_ANGER, 1 + (L.rage * s.time) / 60);
    const chase = s.line ? 1 + L.hunt * s.openFor * 0.35 : 1;
    return L.speed * Math.min(TOP_SPEED, angry * chase);
  }

  // ---------- steering

  /**
   * A finger goes down at (x, y). In the harbour the boat hops to the coast next to it,
   * on the water it heads straight there.
   */
  function press(s, x, y) {
    if (s.phase !== 'play') return;
    s.route = [];
    if (!s.line) {
      const from = nearest(s.grid, x, y, isLand);
      const far = Math.hypot(from.x - s.boat.x, from.y - s.boat.y);
      if (far > 6) s.hop = { x0: s.boat.x, y0: s.boat.y, x: from.x, y: from.y, t: 0, time: Math.min(0.22, far / 900) };
    }
    drag(s, x, y);
  }

  /** The finger moves on: the boat will come the same way. */
  function drag(s, x, y) {
    if (s.phase !== 'play') return;
    x = clamp(x, 1, WIDTH - 1);
    y = clamp(y, 1, HEIGHT - 1);
    const end = s.route[s.route.length - 1];
    if (end && Math.hypot(end.x - x, end.y - y) < 2) return;
    s.route.push({ x, y });
  }

  /** The finger lifts: a route that ends just off a coast goes on to it. */
  function release(s) {
    const end = s.route[s.route.length - 1];
    if (!end || s.grid[cellOf(end.x, end.y)] === LAND) return;
    let long = s.line ? length(s.line) : 0;
    let at = s.hop || s.boat;
    for (const p of s.route) { long += Math.hypot(p.x - at.x, p.y - at.y); at = p; }
    const coast = nearest(s.grid, end.x, end.y, isLand, 20);
    if (coast && long > SHORT * 1.6) s.route.push(coast);
  }

  function length(line) {
    let n = 0;
    for (let i = 1; i < line.length; i++) n += Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y);
    return n;
  }

  /** Crossing the own line drops the loop; going back along it winds it in. */
  function unloop(line) {
    const p = line[line.length - 1];
    let gone = 0;
    for (let i = line.length - 2; i >= 0; i--) {
      gone += Math.hypot(line[i + 1].x - line[i].x, line[i + 1].y - line[i].y);
      if (gone > 7 && Math.hypot(line[i].x - p.x, line[i].y - p.y) < 3) { line.splice(i + 1); return; }
    }
  }

  // ---------- what a line does

  function close(s, events) {
    const line = s.line;
    s.line = null;
    s.route = [];
    s.openFor = 0;
    if (length(line) < SHORT) { events.push({ type: 'back' }); return; }
    const before = s.charted;
    const out = survey(s.grid, line, s.ships);
    s.grid = out.grid;
    s.charted += out.gained;
    s.lines -= 1;
    const p = (100 * (s.charted - before)) / s.total;
    const gain = points(p);
    s.score += gain;
    const end = line[line.length - 1];
    events.push({ type: 'claim', percent: p, score: gain, x: end.x, y: end.y });
    if (out.parted || percent(s) >= LEVELS[s.level].target) {
      s.phase = 'won';
      s.parted = out.parted;
      const bonus = s.lines * 500 + (out.parted ? 1500 : 0);
      s.score += bonus;
      events.push({ type: 'won', parted: out.parted, bonus });
    } else if (!s.lines) {
      s.phase = 'over';
      events.push({ type: 'over' });
    }
  }

  function tear(s, x, y, events) {
    const line = s.line;
    s.line = null;
    s.route = [];
    s.openFor = 0;
    s.lines -= 1;
    events.push({ type: 'torn', x, y, line });
    Object.assign(s.boat, { x: line[0].x, y: line[0].y });
    if (!s.lines) { s.phase = 'over'; events.push({ type: 'over' }); }
  }

  /** One star for the chart, one more for each line left, up to three. */
  function stars(s) {
    if (s.phase !== 'won') return 0;
    return Math.min(3, 1 + s.lines);
  }

  // ---------- time

  function moveBoat(s, dt, events) {
    const b = s.boat;
    if (s.hop) {
      const h = s.hop;
      h.t += dt / h.time;
      const k = Math.min(1, h.t);
      b.x = h.x0 + (h.x - h.x0) * k;
      b.y = h.y0 + (h.y - h.y0) * k;
      b.a = Math.atan2(h.y - h.y0, h.x - h.x0);
      if (k === 1) s.hop = null;
      return;
    }
    let left = dt;
    while (left > 1e-6 && s.route.length) {
      const to = s.route[0];
      const far = Math.hypot(to.x - b.x, to.y - b.y);
      if (far < 0.01) { s.route.shift(); continue; }
      const here = s.grid[cellOf(b.x, b.y)];
      const speed = here === LAND && !s.line ? LAND_SPEED : here === REEF ? REEF_SPEED : BOAT_SPEED;
      const go = Math.min(far, 1, speed * left);
      left -= go / speed;
      const was = { x: b.x, y: b.y };
      b.a = Math.atan2(to.y - b.y, to.x - b.x);
      b.x += Math.cos(b.a) * go;
      b.y += Math.sin(b.a) * go;
      const now = s.grid[cellOf(b.x, b.y)];
      if (!s.line) {
        if (now !== LAND) { s.line = [was, { x: b.x, y: b.y }]; s.openFor = 0; events.push({ type: 'launch' }); }
        continue;
      }
      s.line.push({ x: b.x, y: b.y });
      if (now === LAND) { close(s, events); return; }
      unloop(s.line);
    }
  }

  /** Which way the coast pushes a hull at (x, y), or null in open water. */
  function shore(grid, x, y) {
    let nx = 0;
    let ny = 0;
    let hit = 0;
    for (let i = 0; i < 16; i++) {
      const c = Math.cos((i * Math.PI) / 8);
      const q = Math.sin((i * Math.PI) / 8);
      if (grid[cellOf(x + c * KEEL, y + q * KEEL)] === LAND) { nx -= c; ny -= q; hit++; }
    }
    const n = Math.hypot(nx, ny);
    return hit ? (n > 0.01 ? { x: nx / n, y: ny / n } : { x: 0, y: 0 }) : null;
  }

  function moveShip(s, g, dt) {
    const L = LEVELS[s.level];
    const speed = shipSpeed(s);
    g.bend = clamp(g.bend + (random(s) - 0.5) * dt * 14, -0.9, 0.9);
    let steer = g.bend;
    const mate = s.ships.find((o) => o !== g && Math.hypot(o.x - g.x, o.y - g.y) > 230);
    if (s.line && L.hunt && s.openFor > 1.1 - L.hunt) {
      let aim = s.boat;
      let min = Infinity;
      for (let i = 0; i < s.line.length; i += 4) {
        const q = (s.line[i].x - g.x) ** 2 + (s.line[i].y - g.y) ** 2;
        if (q < min) { min = q; aim = s.line[i]; }
      }
      const most = 0.5 + L.hunt * 2.6;
      steer = clamp(turn(Math.atan2(aim.y - g.y, aim.x - g.x) - g.a) * 4, -most, most);
    } else if (mate) {
      steer = clamp(turn(Math.atan2(mate.y - g.y, mate.x - g.x) - g.a) * 2, -1.1, 1.1);
    }
    g.a = turn(g.a + steer * dt);
    g.x += Math.cos(g.a) * speed * dt;
    g.y += Math.sin(g.a) * speed * dt;
    const n = shore(s.grid, g.x, g.y);
    if (!n) return;
    const into = Math.cos(g.a) * n.x + Math.sin(g.a) * n.y;
    if (into < 0) {
      g.a = turn(Math.atan2(Math.sin(g.a) - 2 * into * n.y, Math.cos(g.a) - 2 * into * n.x) + (random(s) - 0.5) * 0.5);
      g.bend *= 0.3;
    }
    const x = g.x + n.x * speed * dt * 1.5;
    const y = g.y + n.y * speed * dt * 1.5;
    if (s.grid[cellOf(x, y)] !== LAND) { g.x = x; g.y = y; }
    if (s.grid[cellOf(g.x, g.y)] === LAND) Object.assign(g, nearest(s.grid, g.x, g.y, isOpen));
  }

  /** The first point of the open line under a ship's hull, or null. */
  function crossed(s) {
    for (const g of s.ships) {
      for (const p of s.line) {
        const x = (p.x - g.x) / HULL.rx;
        const y = (p.y - g.y) / HULL.ry;
        if (x * x + y * y < 1 && s.grid[cellOf(p.x, p.y)] !== LAND) return p;
      }
    }
    return null;
  }

  /** Move everything on by dt seconds (at most 1/30). Returns what happened. */
  function step(s, dt) {
    const events = [];
    if (s.phase !== 'play') return events;
    s.time += dt;
    moveBoat(s, dt, events);
    if (s.phase !== 'play') return events;
    if (s.line) s.openFor += dt;
    for (const g of s.ships) moveShip(s, g, dt);
    const hit = s.line && crossed(s);
    if (hit) tear(s, hit.x, hit.y, events);
    return events;
  }

  // ---------- saving

  /** A game between two lines as plain JSON: the grid as run lengths. An open line is given back. */
  function pack(s) {
    const runs = [];
    let from = 0;
    for (let i = 1; i <= SIZE; i++) {
      if (i < SIZE && s.grid[i] === s.grid[from]) continue;
      runs.push(s.grid[from], i - from);
      from = i;
    }
    const boat = s.line ? { ...s.boat, x: s.line[0].x, y: s.line[0].y } : s.hop ? { ...s.boat, x: s.hop.x, y: s.hop.y } : s.boat;
    return { ...s, id: LEVELS[s.level].id, grid: runs, boat, line: null, hop: null, route: [], openFor: 0 };
  }

  function unpack(saved) {
    try {
      const level = LEVELS.findIndex((l) => l.id === saved.id);
      const grid = new Uint8Array(SIZE);
      let at = 0;
      for (let i = 0; i < saved.grid.length; i += 2) { grid.fill(saved.grid[i], at, at + saved.grid[i + 1]); at += saved.grid[i + 1]; }
      const { id, ...rest } = saved;
      const sound = [saved.time, saved.charted, saved.lines, saved.score, saved.total, saved.boat.x, saved.boat.y].every(Number.isFinite);
      if (!id || level < 0 || at !== SIZE || !sound || saved.ships.length !== LEVELS[level].ships) return null;
      return { ...rest, level, grid };
    } catch (_) {
      return null;
    }
  }

  // ---------- a small copy of a finished map, for the list of charts

  const SKETCH = { k: 5, cols: WIDTH / 5, rows: HEIGHT / 5 };

  /** Land and sea as run lengths, starting with sea. */
  function sketch(grid) {
    const runs = [];
    let land = false;
    let n = 0;
    for (let r = 0; r < SKETCH.rows; r++) {
      for (let c = 0; c < SKETCH.cols; c++) {
        const v = grid[cellOf((c + 0.5) * SKETCH.k, (r + 0.5) * SKETCH.k)] === LAND;
        if (v !== land) { runs.push(n.toString(36)); n = 0; land = v; }
        n++;
      }
    }
    runs.push(n.toString(36));
    return runs.join('.');
  }

  /** The cells of a sketch (1 = land), or null if it is no good. */
  function unsketch(text) {
    if (typeof text !== 'string') return null;
    const cells = new Uint8Array(SKETCH.cols * SKETCH.rows);
    let at = 0;
    for (const [i, run] of text.split('.').entries()) {
      const n = parseInt(run, 36);
      if (!(n >= 0)) return null;
      if (i % 2) cells.fill(1, at, at + n);
      at += n;
    }
    return at === cells.length ? cells : null;
  }

  const Terra = {
    SEAS, LEVELS, WIDTH, HEIGHT, CELL, COLS, ROWS, SIZE, FOG, LAND, REEF, HULL, BOAT_SPEED, REEF_SPEED, SHORT,
    noise, cellOf, buildGrid, regions, nearest, isLand, isOpen, survey, length, create, percent, sailing, points, visible,
    shipSpeed, press, drag, release, stars, step, pack, unpack, SKETCH, sketch, unsketch,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Terra;
  if (typeof window !== 'undefined') window.Terra = Terra;
})();
