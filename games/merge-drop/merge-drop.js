/* Plopnova — rules, physics and browser UI.
 *
 * Drop little space bodies into a tall jar. They fall, roll and stack; two of
 * the same kind that touch fuse into the next, bigger body. Keep the pile below
 * the dashed line. World units: the jar is WIDTH x HEIGHT, y grows downwards.
 */
(function () {
  'use strict';

  // ---------- rules (pure, no DOM)

  // Tier colours are the same in both themes so every body is always recognisable.
  const TIERS = [
    { name: 'Spark', r: 13, color: '#ff8fb1', deep: '#e0517f', points: 1, kind: 'spark' },
    { name: 'Pebble', r: 17, color: '#b89dff', deep: '#7e5be0', points: 3, kind: 'speckle' },
    { name: 'Moonlet', r: 22, color: '#cfd6e2', deep: '#8a95a8', points: 6, kind: 'craters' },
    { name: 'Comet', r: 27, color: '#5fd6e8', deep: '#2497b3', points: 10, kind: 'ice' },
    { name: 'Ember', r: 33, color: '#ff7f50', deep: '#c9442a', points: 15, kind: 'craters' },
    { name: 'Bloom', r: 40, color: '#4fb3ee', deep: '#2468b8', points: 21, kind: 'continents' },
    { name: 'Ringo', r: 47, color: '#f6c86e', deep: '#c98b35', points: 28, kind: 'ring' },
    { name: 'Frost', r: 55, color: '#8d97ff', deep: '#4d50cf', points: 36, kind: 'bands' },
    { name: 'Jumbo', r: 63, color: '#f39a62', deep: '#b9572f', points: 45, kind: 'spot' },
    { name: 'Sol', r: 72, color: '#ffd84a', deep: '#f0921a', points: 55, kind: 'star' },
    { name: 'Nova', r: 81, color: '#fff0fb', deep: '#b98cff', points: 66, kind: 'nova' },
  ];
  const MAX_TIER = TIERS.length - 1;
  const SUPERNOVA_POINTS = 150;

  const WIDTH = 360;
  const HEIGHT = 600;
  const DROP_Y = 46;
  const DANGER_Y = 112;

  const GRAVITY = 1700;
  const SUBSTEPS = 8;
  const ITERATIONS = 4;
  const AIR = 0.9996; // per substep
  const CONTACT_FRICTION = 0.025; // share of sliding speed removed per substep
  const FLOOR_FRICTION = 0.03;
  const STATIC_GRIP = 0.6; // slip speed removed outright per substep
  const MAX_SPEED = 1500;
  const MERGE_SLOP = 1.0;
  const GROW_TIME = 0.14;
  const DROP_COOLDOWN = 0.45;
  const DANGER_GRACE = 1.0; // a fresh body may poke over the line this long
  const DANGER_LIMIT = 2.0; // seconds over the line before the jar is full
  const COMBO_WINDOW = 1.1;
  const DROP_WEIGHTS = [32, 27, 20, 13, 8]; // only the five smallest tiers are dropped
  const IMPACT_MIN = 240;

  function randomDropTier(rng) {
    const total = DROP_WEIGHTS.reduce((a, b) => a + b, 0);
    let x = rng() * total;
    for (let t = 0; t < DROP_WEIGHTS.length; t++) {
      x -= DROP_WEIGHTS[t];
      if (x < 0) return t;
    }
    return 0;
  }

  const MergeDrop = {
    TIERS, MAX_TIER, WIDTH, HEIGHT, DROP_Y, DANGER_Y, DANGER_LIMIT, DANGER_GRACE,
    DROP_COOLDOWN, SUPERNOVA_POINTS, DROP_WEIGHTS,

    randomDropTier,

    create(opts = {}) {
      const rng = opts.rng || Math.random;
      const state = {
        width: opts.width || WIDTH,
        height: opts.height || HEIGHT,
        dropY: DROP_Y,
        dangerY: opts.dangerY === undefined ? DANGER_Y : opts.dangerY,
        rng,
        bodies: [],
        nextId: 1,
        score: 0,
        current: 0,
        next: 0,
        time: 0,
        cooldown: 0,
        dangerTime: 0,
        over: false,
        combo: 0,
        comboTimer: 0,
        bestCombo: 0,
        maxTier: 0,
        merges: 0,
        drops: 0,
      };
      // The first two pieces are small so the opening is gentle.
      state.current = Math.min(randomDropTier(rng), 1);
      state.next = Math.min(randomDropTier(rng), 2);
      return state;
    },

    addBody(state, tier, x, y, vx = 0, vy = 0) {
      const r = TIERS[tier].r;
      const b = {
        id: state.nextId++, tier, x, y, px: x, py: y, vx, vy,
        r, r0: r, grow: 1, age: 0, a: 0, hitT: 1, dead: false,
      };
      state.bodies.push(b);
      return b;
    },

    /** Where a piece of radius r can be dropped: x clamped inside the walls. */
    clampX(state, x, r) {
      return Math.max(r, Math.min(state.width - r, x));
    },

    canDrop(state) {
      return !state.over && state.cooldown <= 0;
    },

    /** Drops the current piece at x. Returns the new body, or null if not allowed yet. */
    drop(state, x) {
      if (!MergeDrop.canDrop(state)) return null;
      const tier = state.current;
      const b = MergeDrop.addBody(state, tier, MergeDrop.clampX(state, x, TIERS[tier].r), state.dropY);
      b.vy = 60;
      state.current = state.next;
      state.next = randomDropTier(state.rng);
      state.cooldown = DROP_COOLDOWN;
      state.drops++;
      if (tier > state.maxTier) state.maxTier = tier;
      return b;
    },

    /** One physics substep: integrate, resolve overlaps and walls, then friction. */
    substep(state, h, events) {
      const bodies = state.bodies;
      const n = bodies.length;
      const W = state.width;
      const H = state.height;
      for (let i = 0; i < n; i++) {
        const b = bodies[i];
        b.px = b.x;
        b.py = b.y;
        b.vy += GRAVITY * h;
        b.vx *= AIR;
        b.vy *= AIR;
        b.x += b.vx * h;
        b.y += b.vy * h;
      }
      const contacts = [];
      for (let it = 0; it < ITERATIONS; it++) {
        const last = it === ITERATIONS - 1;
        for (let i = 0; i < n; i++) {
          const a = bodies[i];
          for (let j = i + 1; j < n; j++) {
            const b = bodies[j];
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            const rs = a.r + b.r;
            if (dx > rs || dx < -rs || dy > rs || dy < -rs) continue;
            let d2 = dx * dx + dy * dy;
            if (d2 >= rs * rs) continue;
            if (d2 < 1e-8) { dx = (a.id < b.id ? 0.01 : -0.01); dy = 0; d2 = 1e-4; }
            const d = Math.sqrt(d2);
            const nx = dx / d;
            const ny = dy / d;
            const pen = rs - d;
            const ma = a.r * a.r;
            const mb = b.r * b.r;
            const wa = mb / (ma + mb);
            const wb = ma / (ma + mb);
            a.x -= nx * pen * wa;
            a.y -= ny * pen * wa;
            b.x += nx * pen * wb;
            b.y += ny * pen * wb;
            if (last) contacts.push(a, b, nx, ny);
          }
        }
        for (let i = 0; i < n; i++) {
          const b = bodies[i];
          if (b.x < b.r) b.x = b.r;
          else if (b.x > W - b.r) b.x = W - b.r;
          if (b.y > H - b.r) b.y = H - b.r;
        }
      }
      // Velocities follow from how far each body really moved.
      for (let i = 0; i < n; i++) {
        const b = bodies[i];
        const preVx = b.vx;
        const preVy = b.vy;
        b.vx = (b.x - b.px) / h;
        b.vy = (b.y - b.py) / h;
        if (b.y >= H - b.r - 0.01) {
          // Floor friction with a little static grip so piles do not creep.
          const slow = Math.abs(b.vx) * FLOOR_FRICTION + STATIC_GRIP;
          b.vx = Math.abs(b.vx) <= slow ? 0 : b.vx - Math.sign(b.vx) * slow;
        }
        const sp2 = b.vx * b.vx + b.vy * b.vy;
        if (sp2 > MAX_SPEED * MAX_SPEED) {
          const k = MAX_SPEED / Math.sqrt(sp2);
          b.vx *= k;
          b.vy *= k;
        }
        const dvx = b.vx - preVx;
        const dvy = b.vy - preVy;
        const dv = Math.sqrt(dvx * dvx + dvy * dvy);
        if (dv > IMPACT_MIN && b.hitT > 0.15 && events) {
          b.hitT = 0;
          events.push({ type: 'impact', id: b.id, x: b.x, y: b.y, strength: Math.min(1, dv / 1000) });
        }
        // Rolling look: turn with the sideways motion.
        b.a += (b.vx * h) / b.r;
      }
      // Friction between touching bodies: damp their sliding speed.
      for (let k = 0; k < contacts.length; k += 4) {
        const a = contacts[k];
        const b = contacts[k + 1];
        const nx = contacts[k + 2];
        const ny = contacts[k + 3];
        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const vn = rvx * nx + rvy * ny;
        const tx = rvx - vn * nx;
        const ty = rvy - vn * ny;
        const vt = Math.sqrt(tx * tx + ty * ty);
        if (vt < 1e-9) continue;
        // Damp the slip; tiny slips stop outright so resting piles hold still.
        const f = Math.min(1, CONTACT_FRICTION + STATIC_GRIP / vt);
        const ma = a.r * a.r;
        const mb = b.r * b.r;
        const wa = mb / (ma + mb);
        const wb = ma / (ma + mb);
        a.vx += tx * f * wa;
        a.vy += ty * f * wa;
        b.vx -= tx * f * wb;
        b.vy -= ty * f * wb;
      }
    },

    /** Fuses touching pairs of the same tier. Pushes merge events; returns how many merged. */
    merge(state, events) {
      const bodies = state.bodies;
      let count = 0;
      for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i];
        if (a.dead) continue;
        for (let j = i + 1; j < bodies.length; j++) {
          const b = bodies[j];
          if (b.dead || b.tier !== a.tier) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const reach = a.r + b.r + MERGE_SLOP;
          if (dx * dx + dy * dy > reach * reach) continue;
          a.dead = true;
          b.dead = true;
          count++;
          state.merges++;
          state.combo = state.comboTimer > 0 ? state.combo + 1 : 1;
          state.comboTimer = COMBO_WINDOW;
          if (state.combo > state.bestCombo) state.bestCombo = state.combo;
          const x = (a.x + b.x) / 2;
          const y = (a.y + b.y) / 2;
          if (a.tier === MAX_TIER) {
            const points = SUPERNOVA_POINTS * state.combo;
            state.score += points;
            if (events) events.push({ type: 'supernova', x, y, tier: MAX_TIER, points, combo: state.combo });
            break;
          }
          const tier = a.tier + 1;
          const nb = MergeDrop.addBody(state, tier, x, y, (a.vx + b.vx) / 2, (a.vy + b.vy) / 2);
          nb.r = nb.r0 = TIERS[a.tier].r * 1.05;
          nb.grow = 0;
          nb.x = MergeDrop.clampX(state, x, nb.r);
          nb.y = Math.min(y, state.height - nb.r);
          nb.px = nb.x;
          nb.py = nb.y;
          const points = TIERS[tier].points * state.combo;
          state.score += points;
          if (tier > state.maxTier) state.maxTier = tier;
          if (events) events.push({ type: 'merge', id: nb.id, x: nb.x, y: nb.y, tier, points, combo: state.combo });
          break;
        }
      }
      if (count) state.bodies = bodies.filter((b) => !b.dead);
      return count;
    },

    /** Is any settled body over the danger line? */
    overLine(state) {
      return state.bodies.some((b) => b.age > DANGER_GRACE && b.y - b.r < state.dangerY);
    },

    /** Advances the world by dt seconds. Returns the events that happened. */
    step(state, dt) {
      const events = [];
      if (state.over) return events;
      const h = dt / SUBSTEPS;
      for (let s = 0; s < SUBSTEPS; s++) {
        MergeDrop.substep(state, h, events);
        MergeDrop.merge(state, events);
      }
      state.time += dt;
      state.cooldown = Math.max(0, state.cooldown - dt);
      if (state.comboTimer > 0) {
        state.comboTimer -= dt;
        if (state.comboTimer <= 0) state.combo = 0;
      }
      for (const b of state.bodies) {
        b.age += dt;
        b.hitT += dt;
        if (b.grow < 1) {
          b.grow = Math.min(1, b.grow + dt / GROW_TIME);
          const e = 1 - (1 - b.grow) * (1 - b.grow);
          b.r = b.r0 + (TIERS[b.tier].r - b.r0) * e;
          // Growing must not push it through a wall.
          b.x = MergeDrop.clampX(state, b.x, b.r);
          if (b.y > state.height - b.r) b.y = state.height - b.r;
        }
      }
      if (MergeDrop.overLine(state)) {
        state.dangerTime += dt;
        if (state.dangerTime >= DANGER_LIMIT) {
          state.over = true;
          events.push({ type: 'over', score: state.score });
        }
      } else {
        state.dangerTime = Math.max(0, state.dangerTime - dt * 3);
      }
      return events;
    },

    /** Largest kinetic speed of any body (for tests and settling checks). */
    maxSpeed(state) {
      let m = 0;
      for (const b of state.bodies) m = Math.max(m, Math.hypot(b.vx, b.vy));
      return m;
    },

    /**
     * Wrap a PRNG so the number of draws is known. The daily queue comes from
     * the date's seed; a resumed jar replays the seed and skips as many draws.
     */
    counted(rng, skip = 0) {
      let n = 0;
      const f = () => { n++; return rng(); };
      while (n < skip) f();
      f.count = () => n;
      return f;
    },

    /** Plain data of a jar, for saving: everything but the random source. */
    snapshot(state) {
      const data = Object.assign({}, state);
      delete data.rng;
      return JSON.parse(JSON.stringify(data));
    },

    /** A jar from saved data, drawing future pieces from rng. */
    restore(data, rng) {
      return Object.assign(JSON.parse(JSON.stringify(data)), { rng });
    },

    /** Share line of a finished daily. */
    shareText(day, score, streak = 0) {
      return `Plopnova #${day} 🪐 ${score}` + (streak > 1 ? ` 🔥${streak}` : '');
    },

    /** The y where a piece of radius r dropped at x would first touch something. */
    landingY(state, x, r) {
      let y = state.height - r;
      for (const b of state.bodies) {
        const dx = Math.abs(b.x - x);
        const rs = b.r + r;
        if (dx >= rs) continue;
        const cy = b.y - Math.sqrt(rs * rs - dx * dx);
        if (cy < y) y = cy;
      }
      return Math.max(state.dropY, y);
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = MergeDrop;
  if (typeof document === 'undefined') return;

  // ---------- browser UI

  const store = Gamebox.init({
    id: 'merge-drop',
    title: 'Plopnova',
    metric: { label: 'Best score', better: 'high', noWins: true, format: String },
    modes: { free: 'Free play', daily: 'Daily' },
    daily: true,
    onReset: () => { storedBest = 0; showScores(); },
  });

  const STEP = 1 / 60;
  const AIM_SPEED = 330; // world units per second with the arrow keys
  const SAVE_EVERY = 2;  // seconds of play between saves of the jar

  const reduced = Gamebox.reducedMotion;

  const $ = (id) => document.getElementById(id);
  const els = {
    stage: $('stage'),
    canvas: $('jar'),
    score: $('score'),
    best: $('best'),
    name: $('mode-name'),
    next: $('next'),
    ladder: $('ladder'),
    newGame: $('new-game'),
    result: $('result'),
    tabs: [...document.querySelectorAll('.tab')],
  };
  const ctx = els.canvas.getContext('2d');
  const nextCtx = els.next.getContext('2d');
  const ladderCtx = els.ladder.getContext('2d');

  let game;
  let mode = 'free';
  let dailyKey = null;
  let rng = Math.random;
  let ended = false;      // the game is over and recorded
  let ending = null;      // what the result card shows, kept for a finished daily
  let storedBest = 0;
  let hideResult = null;
  let sinceSave = 0;
  let aimX = WIDTH / 2;
  let held = 0; // grows 0 -> 1 when a new piece appears at the top
  let particles = [];
  let rings = [];
  let popups = [];
  let banner = null;
  let shake = 0;
  let flash = 0;
  let overT = 0;
  let resultShown = false;
  let keys = { left: false, right: false };
  let pointerDown = false;
  let scale = 1;
  let dpr = 1;
  let colors = {};
  let lastFrame = 0;
  let acc = 0;
  let clock = 0;
  const stars = [];
  for (let i = 0; i < 46; i++) {
    stars.push({ x: Math.random() * WIDTH, y: Math.random() * HEIGHT, r: 0.6 + Math.random() * 1.4, p: Math.random() * 6.28 });
  }

  // ---------- storage

  // Old keys: the best score becomes the free-play best in the stats, once;
  // the kinds seen so far move into the store.
  (function migrate() {
    const raw = Gamebox.readRaw('merge-drop-best');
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
      Gamebox.removeRaw('merge-drop-best');
    }
    store.migrate('merge-drop-seen', 'seen', (v) => parseInt(v, 10) || 0);
  })();

  function loadSeen() {
    const v = Number(store.get('seen', 0));
    return Number.isFinite(v) ? Math.min(v, MAX_TIER) : 0;
  }

  /** Keep the jar so a reload carries on where the player left off. */
  function saveGame() {
    if (!game) return;
    sinceSave = 0;
    if (mode === 'daily') {
      store.set('daily', { date: dailyKey, jar: MergeDrop.snapshot(game), draws: rng.count(), done: ended, ending });
    } else if (ended || !game.drops) {
      store.remove('game');
    } else {
      store.set('game', { jar: MergeDrop.snapshot(game) });
    }
  }

  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (name) => cs.getPropertyValue(name).trim();
    colors = {
      skyTop: v('--md-sky-top'), skyBottom: v('--md-sky-bottom'), star: v('--md-star'),
      floor: v('--md-floor'), danger: v('--danger'), text: v('--text-strong'), muted: v('--text-muted'),
      ink: v('--md-ink'), line: v('--line'), surface: v('--surface'),
      guide: v('--md-guide'), guideRing: v('--md-guide-ring'),
    };
  }

  // ---------- sizing

  function fit() {
    const parentW = els.stage.parentElement.clientWidth;
    const top = els.stage.getBoundingClientRect().top + window.scrollY;
    const room = window.innerHeight - Math.min(top, 240) - 130;
    const h = Math.max(440, room);
    const cssW = Math.floor(Math.min(parentW, (h * WIDTH) / HEIGHT));
    const cssH = Math.round((cssW * HEIGHT) / WIDTH);
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    els.stage.style.width = `${cssW}px`;
    els.stage.style.height = `${cssH}px`;
    els.canvas.width = Math.round(cssW * dpr);
    els.canvas.height = Math.round(cssH * dpr);
    scale = cssW / WIDTH;
    const lw = cssW;
    els.ladder.style.width = `${lw}px`;
    els.ladder.width = Math.round(lw * dpr);
    els.ladder.height = Math.round(44 * dpr);
    els.next.width = Math.round(44 * dpr);
    els.next.height = Math.round(44 * dpr);
    drawNext();
    drawLadder();
    if (game) render(); // resizing clears the canvas: repaint at once
  }

  // ---------- body art

  function polar(angle, dist, r) {
    return [Math.cos(angle) * dist * r, Math.sin(angle) * dist * r];
  }

  const DETAILS = {
    craters: [[0.4, 0.45, 0.22], [2.5, 0.5, 0.16], [4.2, 0.35, 0.12], [5.4, 0.62, 0.1]],
    continents: [[0.3, 0.42, 0.34], [2.6, 0.5, 0.28], [4.4, 0.38, 0.22]],
    speckle: [[0.8, 0.5, 0.08], [2.2, 0.55, 0.07], [3.9, 0.45, 0.09], [5.2, 0.6, 0.06]],
  };

  function drawBody(c, tier, x, y, r, opts = {}) {
    const T = TIERS[tier];
    const ang = opts.angle || 0;
    c.save();
    c.translate(x, y);
    if (opts.alpha !== undefined) c.globalAlpha = opts.alpha;
    if (opts.sx) c.scale(opts.sx, opts.sy);

    // Glow behind the stars.
    if (T.kind === 'star' || T.kind === 'nova') {
      const g = c.createRadialGradient(0, 0, r * 0.8, 0, 0, r * 1.45);
      g.addColorStop(0, T.kind === 'star' ? 'rgba(255,200,60,0.55)' : 'rgba(210,150,255,0.55)');
      g.addColorStop(1, 'rgba(255,200,60,0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(0, 0, r * 1.45, 0, Math.PI * 2);
      c.fill();
      c.save();
      c.rotate(ang * 0.3 + clock * 0.4);
      c.fillStyle = T.kind === 'star' ? 'rgba(255,215,90,0.55)' : 'rgba(255,230,255,0.6)';
      const rays = T.kind === 'star' ? 12 : 8;
      for (let i = 0; i < rays; i++) {
        c.rotate((Math.PI * 2) / rays);
        c.beginPath();
        c.moveTo(-r * 0.12, -r * 0.92);
        c.lineTo(0, -r * (i % 2 ? 1.22 : 1.34));
        c.lineTo(r * 0.12, -r * 0.92);
        c.fill();
      }
      c.restore();
    }
    // Back half of the ring.
    if (T.kind === 'ring') {
      c.strokeStyle = '#e59a52';
      c.lineWidth = r * 0.12;
      c.beginPath();
      c.ellipse(0, 0, r * 1.32, r * 0.36, -0.32, Math.PI, Math.PI * 2);
      c.stroke();
    }

    // Body with a soft lit gradient.
    const base = c.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r);
    base.addColorStop(0, lighten(T.color));
    base.addColorStop(0.55, T.color);
    base.addColorStop(1, T.deep);
    c.fillStyle = base;
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.fill();

    // Surface detail, clipped to the body and turning as it rolls.
    c.save();
    c.beginPath();
    c.arc(0, 0, r * 0.98, 0, Math.PI * 2);
    c.clip();
    if (T.kind === 'craters' || T.kind === 'speckle') {
      c.fillStyle = T.kind === 'craters' ? 'rgba(60,40,80,0.18)' : 'rgba(255,255,255,0.35)';
      for (const [a, d, s] of DETAILS[T.kind]) {
        const [px, py] = polar(a + ang, d, r);
        c.beginPath();
        c.arc(px, py, s * r, 0, Math.PI * 2);
        c.fill();
      }
    } else if (T.kind === 'continents') {
      c.fillStyle = '#5fd08a';
      for (const [a, d, s] of DETAILS.continents) {
        const [px, py] = polar(a + ang, d, r);
        c.beginPath();
        c.ellipse(px, py, s * r, s * r * 0.7, a + ang, 0, Math.PI * 2);
        c.fill();
      }
    } else if (T.kind === 'ice') {
      c.strokeStyle = 'rgba(255,255,255,0.55)';
      c.lineWidth = r * 0.09;
      c.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        c.beginPath();
        c.arc(0, 0, r * (0.45 + i * 0.17), ang + i * 2.1, ang + i * 2.1 + 1.1);
        c.stroke();
      }
    } else if (T.kind === 'bands' || T.kind === 'spot') {
      c.fillStyle = T.kind === 'bands' ? 'rgba(255,255,255,0.22)' : 'rgba(120,50,20,0.2)';
      const shift = Math.sin(ang) * r * 0.06;
      for (const [yy, hh] of [[-0.62, 0.14], [-0.28, 0.18], [0.12, 0.12], [0.48, 0.2]]) {
        c.fillRect(-r, yy * r + shift, r * 2, hh * r);
      }
      if (T.kind === 'spot') {
        const sx = Math.cos(ang) * r * 0.55;
        c.fillStyle = 'rgba(190,70,40,0.5)';
        c.beginPath();
        c.ellipse(sx, r * 0.55, r * 0.2, r * 0.11, 0, 0, Math.PI * 2);
        c.fill();
      }
    } else if (T.kind === 'nova') {
      const g = c.createLinearGradient(-r, -r, r, r);
      g.addColorStop(0, 'rgba(255,140,200,0.35)');
      g.addColorStop(0.5, 'rgba(140,220,255,0.3)');
      g.addColorStop(1, 'rgba(190,140,255,0.45)');
      c.fillStyle = g;
      c.fillRect(-r, -r, r * 2, r * 2);
    }
    // Rim shade and a highlight.
    const shade = c.createRadialGradient(0, 0, r * 0.7, 0, 0, r);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(20,0,40,0.16)');
    c.fillStyle = shade;
    c.fillRect(-r, -r, r * 2, r * 2);
    c.restore();
    c.fillStyle = 'rgba(255,255,255,0.55)';
    c.beginPath();
    c.ellipse(-r * 0.38, -r * 0.5, r * 0.22, r * 0.12, -0.6, 0, Math.PI * 2);
    c.fill();

    // Front half of the ring.
    if (T.kind === 'ring') {
      c.strokeStyle = '#f9d58e';
      c.lineWidth = r * 0.12;
      c.beginPath();
      c.ellipse(0, 0, r * 1.32, r * 0.36, -0.32, 0, Math.PI);
      c.stroke();
    }

    if (opts.face !== false) drawFace(c, r, opts);
    c.restore();
  }

  function lighten(hex) {
    const n = parseInt(hex.slice(1), 16);
    const mix = (v) => Math.round(v + (255 - v) * 0.45);
    return `rgb(${mix(n >> 16)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
  }

  function drawFace(c, r, opts) {
    const mood = opts.mood || 'calm';
    const ink = '#2b2140';
    const eyeR = Math.max(1.5, r * 0.105);
    const ex = r * 0.3;
    const ey = r * (opts.ring ? -0.02 : -0.04);
    const look = opts.look || 0;
    c.fillStyle = 'rgba(255,110,150,0.38)';
    c.beginPath();
    c.ellipse(-r * 0.5, r * 0.16, r * 0.13, r * 0.08, 0, 0, Math.PI * 2);
    c.ellipse(r * 0.5, r * 0.16, r * 0.13, r * 0.08, 0, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = ink;
    c.fillStyle = ink;
    c.lineCap = 'round';
    c.lineWidth = Math.max(1.1, r * 0.06);
    if (mood === 'joy' || mood === 'sleep') {
      for (const s of [-1, 1]) {
        c.beginPath();
        if (mood === 'joy') c.arc(s * ex, ey + eyeR * 0.5, eyeR, Math.PI * 1.15, Math.PI * 1.85);
        else c.arc(s * ex, ey - eyeR * 0.3, eyeR, Math.PI * 0.15, Math.PI * 0.85);
        c.stroke();
      }
    } else {
      const sy = opts.blink ? 0.15 : 1;
      for (const s of [-1, 1]) {
        c.beginPath();
        c.ellipse(s * ex + look * r * 0.05, ey, eyeR * 0.9, eyeR * 1.15 * sy, 0, 0, Math.PI * 2);
        c.fill();
      }
      if (!opts.blink) {
        c.fillStyle = '#ffffff';
        for (const s of [-1, 1]) {
          c.beginPath();
          c.arc(s * ex + look * r * 0.05 - eyeR * 0.3, ey - eyeR * 0.4, eyeR * 0.38, 0, Math.PI * 2);
          c.fill();
        }
      }
    }
    c.fillStyle = ink;
    const my = r * 0.2;
    c.beginPath();
    if (mood === 'worried') {
      c.ellipse(0, my + r * 0.04, r * 0.07, r * 0.09, 0, 0, Math.PI * 2);
      c.fill();
    } else if (mood === 'joy') {
      c.arc(0, my - r * 0.02, r * 0.13, 0, Math.PI);
      c.closePath();
      c.fill();
    } else if (mood === 'sleep') {
      c.arc(0, my + r * 0.05, r * 0.05, 0, Math.PI * 2);
      c.fill();
    } else {
      c.arc(0, my - r * 0.06, r * 0.12, Math.PI * 0.2, Math.PI * 0.8);
      c.stroke();
    }
  }

  // ---------- effects

  function burst(x, y, tier, count, speed) {
    const T = TIERS[tier];
    const n = reduced ? Math.ceil(count / 3) : count;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.35 + Math.random() * 0.75);
      particles.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - speed * 0.25,
        life: 0, max: 0.45 + Math.random() * 0.45,
        size: 1.5 + Math.random() * (2 + tier * 0.35),
        color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? T.color : T.deep,
        star: i % 4 === 0,
      });
    }
  }

  function popup(x, y, text, color, size) {
    popups.push({ x, y, text, color, size, life: 0, max: 1.0 });
  }

  function handleEvents(events) {
    for (const ev of events) {
      if (ev.type === 'impact') {
        const b = game.bodies.find((o) => o.id === ev.id);
        if (b) {
          b.sq = Math.min(0.22, (b.sq || 0) + 0.1 + ev.strength * 0.2);
          b.sqv = 0;
        }
        if (ev.strength > 0.35) burst(ev.x, ev.y + (b ? b.r * 0.8 : 0), b ? b.tier : 0, 4, 90);
      } else if (ev.type === 'merge') {
        const b = game.bodies.find((o) => o.id === ev.id);
        if (b) { b.sq = -0.2; b.sqv = 0; b.joy = 0.9; }
        const r = TIERS[ev.tier].r;
        burst(ev.x, ev.y, ev.tier, 14 + ev.tier * 3, 160 + ev.tier * 22);
        rings.push({ x: ev.x, y: ev.y, r0: r * 0.7, r1: r * 2.1, life: 0, max: 0.45, color: TIERS[ev.tier].color });
        popup(ev.x, ev.y - r * 0.3, `+${ev.points}`, TIERS[ev.tier].deep, 15 + Math.min(ev.tier, 8) * 1.6);
        if (ev.combo >= 2) banner = { text: `Combo ×${ev.combo}`, life: 0, max: 1.1 };
        if (ev.tier >= 5) shake = Math.max(shake, 2 + ev.tier * 0.9);
        if (ev.tier >= 8) flash = 0.35;
        bumpScore();
        markSeen(ev.tier);
        Gamebox.sound('merge');
      } else if (ev.type === 'supernova') {
        burst(ev.x, ev.y, MAX_TIER, 90, 520);
        burst(ev.x, ev.y, 9, 50, 380);
        rings.push({ x: ev.x, y: ev.y, r0: 40, r1: 360, life: 0, max: 0.8, color: '#ffffff' });
        popup(ev.x, ev.y, `SUPERNOVA +${ev.points}`, '#b98cff', 22);
        banner = { text: 'Supernova!', life: 0, max: 1.6 };
        shake = 14;
        flash = 0.8;
        bumpScore();
        Gamebox.sound('clear');
      } else if (ev.type === 'over') {
        overT = 0;
        shake = Math.max(shake, 6);
        finish();
      }
    }
  }

  function markSeen(tier) {
    if (tier > loadSeen()) store.set('seen', tier);
    drawLadder();
  }

  /** Score and the best so far, which includes the game being played. */
  function showScores() {
    els.score.textContent = game.score;
    els.best.textContent = Math.max(storedBest, game.score);
  }

  function bumpScore() {
    showScores();
    els.score.classList.remove('bump');
    void els.score.offsetWidth;
    els.score.classList.add('bump');
  }

  // ---------- drawing

  function render() {
    const c = ctx;
    c.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    c.clearRect(0, 0, WIDTH, HEIGHT);
    c.save();
    if (shake > 0.2 && !reduced) c.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

    const sky = c.createLinearGradient(0, 0, 0, HEIGHT);
    sky.addColorStop(0, colors.skyTop);
    sky.addColorStop(1, colors.skyBottom);
    c.fillStyle = sky;
    c.fillRect(-20, -20, WIDTH + 40, HEIGHT + 40);
    c.fillStyle = colors.star;
    for (const s of stars) {
      c.globalAlpha = reduced ? 0.7 : 0.45 + 0.45 * Math.sin(clock * 1.6 + s.p);
      c.beginPath();
      c.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 1;
    const fl = c.createLinearGradient(0, HEIGHT - 50, 0, HEIGHT);
    fl.addColorStop(0, 'rgba(0,0,0,0)');
    fl.addColorStop(1, colors.floor);
    c.fillStyle = fl;
    c.fillRect(0, HEIGHT - 50, WIDTH, 50);

    // Danger line, red and pulsing while the pile is over it.
    const danger = Math.min(1, game.dangerTime / DANGER_LIMIT);
    if (danger > 0) {
      const g = c.createLinearGradient(0, 0, 0, game.dangerY + 30);
      g.addColorStop(0, hexA(colors.danger, 0.32 * danger + 0.08 * Math.sin(clock * 14) * danger));
      g.addColorStop(1, hexA(colors.danger, 0));
      c.fillStyle = g;
      c.fillRect(0, 0, WIDTH, game.dangerY + 30);
    }
    c.setLineDash([7, 7]);
    c.lineDashOffset = -clock * 12;
    c.lineWidth = 2;
    c.strokeStyle = danger > 0 ? colors.danger : hexA(colors.muted, 0.5);
    c.beginPath();
    c.moveTo(0, game.dangerY);
    c.lineTo(WIDTH, game.dangerY);
    c.stroke();
    c.setLineDash([]);

    // Aim guide and landing ghost.
    const ht = TIERS[game.current];
    const ax = MergeDrop.clampX(game, aimX, ht.r);
    const canShow = !game.over && game.cooldown <= 0;
    if (canShow) {
      const ly = MergeDrop.landingY(game, ax, ht.r);
      c.strokeStyle = colors.guide;
      c.lineWidth = 2.5;
      c.setLineDash([2, 8]);
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(ax, game.dropY + ht.r);
      c.lineTo(ax, ly);
      c.stroke();
      c.setLineDash([]);
      c.strokeStyle = colors.guideRing;
      c.beginPath();
      c.arc(ax, ly, ht.r, 0, Math.PI * 2);
      c.stroke();
    }

    // Bodies.
    const mood = game.over ? 'sleep' : danger > 0.05 ? 'worried' : 'calm';
    for (const b of game.bodies) {
      const sq = b.sq || 0;
      let m = mood;
      if (b.joy > 0 && !game.over) m = 'joy';
      if (danger > 0.05 && b.y - b.r < game.dangerY + 4 && !game.over) m = 'worried';
      const blink = ((clock + (b.id % 7) * 0.71) % 4.3) < 0.12;
      drawBody(c, b.tier, b.x, b.y + sq * b.r * 0.5, b.r, {
        angle: b.a, sx: 1 + sq, sy: 1 - sq, mood: m, blink, look: Math.max(-1, Math.min(1, (ax - b.x) / 120)),
      });
    }
    if (game.over) {
      c.fillStyle = hexA(colors.skyTop, Math.min(0.45, overT * 0.6));
      c.fillRect(0, 0, WIDTH, HEIGHT);
    }

    // Particles and rings.
    for (const r of rings) {
      const t = r.life / r.max;
      c.strokeStyle = r.color;
      c.globalAlpha = 1 - t;
      c.lineWidth = 6 * (1 - t) + 1;
      c.beginPath();
      c.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * (1 - (1 - t) * (1 - t)), 0, Math.PI * 2);
      c.stroke();
    }
    for (const p of particles) {
      const t = p.life / p.max;
      c.globalAlpha = 1 - t * t;
      c.fillStyle = p.color;
      const s = p.size * (1 - t * 0.5);
      if (p.star) {
        c.save();
        c.translate(p.x, p.y);
        c.rotate(p.life * 6);
        c.fillRect(-s * 1.4, -s * 0.3, s * 2.8, s * 0.6);
        c.fillRect(-s * 0.3, -s * 1.4, s * 0.6, s * 2.8);
        c.restore();
      } else {
        c.beginPath();
        c.arc(p.x, p.y, s, 0, Math.PI * 2);
        c.fill();
      }
    }
    c.globalAlpha = 1;

    // The piece waiting at the top.
    if (canShow) {
      const pop = held < 1 ? 1 - Math.pow(1 - held, 3) * Math.cos(held * 6) : 1;
      const bob = reduced ? 0 : Math.sin(clock * 3) * 2;
      drawBody(c, game.current, ax, game.dropY + bob, ht.r * Math.max(0.05, pop), { mood: 'calm', blink: (clock % 3.7) < 0.12 });
    }

    // Score pop-ups.
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const p of popups) {
      const t = p.life / p.max;
      const s = t < 0.15 ? 0.6 + (t / 0.15) * 0.6 : 1.2 - Math.min(0.2, (t - 0.15));
      c.globalAlpha = t > 0.6 ? 1 - (t - 0.6) / 0.4 : 1;
      c.font = `800 ${p.size * s}px system-ui, sans-serif`;
      c.lineWidth = 4;
      c.strokeStyle = 'rgba(255,255,255,0.9)';
      c.strokeText(p.text, p.x, p.y - t * 40);
      c.fillStyle = p.color;
      c.fillText(p.text, p.x, p.y - t * 40);
    }
    c.globalAlpha = 1;
    if (banner) {
      const t = banner.life / banner.max;
      const s = t < 0.12 ? 0.5 + (t / 0.12) * 0.7 : 1.2 - Math.min(0.2, (t - 0.12) * 1.5);
      c.globalAlpha = t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
      c.font = `900 ${30 * s}px system-ui, sans-serif`;
      c.lineWidth = 7;
      c.strokeStyle = colors.ink;
      c.strokeText(banner.text, WIDTH / 2, 170);
      c.fillStyle = '#ffd84a';
      c.fillText(banner.text, WIDTH / 2, 170);
      c.globalAlpha = 1;
    }
    if (game.drops === 0 && !game.bodies.length) {
      c.font = '700 17px system-ui, sans-serif';
      c.fillStyle = hexA(colors.muted, 0.75);
      c.fillText('Aim, then tap to drop', WIDTH / 2, HEIGHT * 0.5);
      c.font = '600 13px system-ui, sans-serif';
      c.fillText('Two of a kind fuse into something bigger', WIDTH / 2, HEIGHT * 0.5 + 24);
    }
    if (danger > 0 && !game.over) {
      c.font = '800 15px system-ui, sans-serif';
      c.fillStyle = colors.danger;
      c.fillText(`Overflow in ${Math.max(0, DANGER_LIMIT - game.dangerTime).toFixed(1)}s`, WIDTH / 2, game.dangerY + 18);
    }
    if (flash > 0) {
      c.fillStyle = `rgba(255,255,255,${flash})`;
      c.fillRect(-20, -20, WIDTH + 40, HEIGHT + 40);
    }
    c.restore();
  }

  function hexA(color, a) {
    if (color.startsWith('#')) {
      let h = color.slice(1);
      if (h.length === 3) h = h.split('').map((ch) => ch + ch).join('');
      const n = parseInt(h, 16);
      return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
    }
    return color;
  }

  function drawNext() {
    const c = nextCtx;
    if (!game) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, 44, 44);
    const r = 11 + game.next * 2.2;
    drawBody(c, game.next, 22, 22, r, { mood: 'calm' });
  }

  function drawLadder() {
    const c = ladderCtx;
    if (!game) return;
    const w = els.ladder.width / dpr;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, 44);
    const seen = Math.max(loadSeen(), game.maxTier);
    const gap = w / TIERS.length;
    for (let t = 0; t < TIERS.length; t++) {
      const x = gap * (t + 0.5);
      const r = Math.min(gap * 0.42, 8 + t * 1.1);
      if (t <= seen) {
        drawBody(c, t, x, 22, r, { mood: t <= game.maxTier ? 'calm' : 'sleep', alpha: t <= game.maxTier ? 1 : 0.45 });
      } else {
        c.fillStyle = hexA(colors.muted, 0.2);
        c.beginPath();
        c.arc(x, 22, r, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = colors.muted;
        c.font = `800 ${r * 1.1}px system-ui, sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('?', x, 23);
      }
    }
  }

  // ---------- loop

  function update(dt) {
    clock += dt;
    if (keys.left) aimX -= AIM_SPEED * dt;
    if (keys.right) aimX += AIM_SPEED * dt;
    aimX = MergeDrop.clampX(game, aimX, TIERS[game.current].r);
    const events = MergeDrop.step(game, dt);
    if (events.length) handleEvents(events);
    if (game.cooldown <= 0 && held < 1) held = Math.min(1, held + dt * 4);
    for (const b of game.bodies) {
      if (b.sq) {
        // A springy squash that wobbles back to round.
        b.sqv = (b.sqv || 0) + (-260 * b.sq - 11 * b.sqv) * dt;
        b.sq += b.sqv * dt;
        if (Math.abs(b.sq) < 0.002 && Math.abs(b.sqv) < 0.05) b.sq = 0;
      }
      if (b.joy > 0) b.joy -= dt;
    }
    for (const p of particles) {
      p.life += dt;
      p.vy += 500 * dt;
      p.vx *= 0.985;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    particles = particles.filter((p) => p.life < p.max);
    for (const r of rings) r.life += dt;
    rings = rings.filter((r) => r.life < r.max);
    for (const p of popups) p.life += dt;
    popups = popups.filter((p) => p.life < p.max);
    if (banner) {
      banner.life += dt;
      if (banner.life >= banner.max) banner = null;
    }
    shake *= Math.pow(0.02, dt);
    flash = Math.max(0, flash - dt * 1.6);
    if (game.over) {
      overT += dt;
    } else if (game.drops) {
      sinceSave += dt;
      if (sinceSave > SAVE_EVERY) saveGame();
    }
  }

  function frame(now) {
    // The jar stands still while the tab is hidden; no catching up afterwards.
    if (document.hidden) { lastFrame = 0; requestAnimationFrame(frame); return; }
    const dt = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : STEP;
    lastFrame = now;
    acc += dt;
    let steps = 0;
    while (acc >= STEP && steps < 6) {
      update(STEP);
      acc -= STEP;
      steps++;
    }
    if (steps === 6) acc = 0;
    render();
    requestAnimationFrame(frame);
  }

  // ---------- game flow

  function dropNow() {
    if (!game || !MergeDrop.canDrop(game)) return;
    const b = MergeDrop.drop(game, aimX);
    if (!b) return;
    b.sq = -0.15;
    b.sqv = 0;
    held = 0;
    drawNext();
    Gamebox.sound('place');
    saveGame();
  }

  /** The daily streak the stats will show once this daily is recorded. */
  function streakAfter(value) {
    const r = { mode: 'daily', won: true, value, better: 'high', daily: dailyKey };
    return Gamebox.currentDailyStreak(Gamebox.applyResult(Gamebox.loadStats(), r).stats, dailyKey);
  }

  /** The jar overflowed: record the game and show the card a moment later. */
  function finish() {
    if (ended) return;
    ended = true;
    let r;
    if (mode === 'daily') {
      const text = MergeDrop.shareText(Gamebox.dayNumber(dailyKey), game.score, streakAfter(game.score));
      // A finished daily counts as played and keeps the streak going.
      r = Gamebox.record({ mode: 'daily', won: true, value: game.score, daily: dailyKey, text });
      ending = { text };
    } else {
      r = Gamebox.record({ mode: 'free', won: false, value: game.score });
      ending = {};
    }
    Object.assign(ending, {
      score: game.score, best: r.best, newBest: r.newBest, maxTier: game.maxTier, combo: Math.max(1, game.bestCombo),
    });
    storedBest = Gamebox.best(mode) || 0;
    showScores();
    saveGame();
    Gamebox.sound('lose');
    showEnd(700);
  }

  function showEnd(delay) {
    const e = ending;
    const daily = mode === 'daily';
    resultShown = true;
    const art = document.createElement('canvas');
    art.className = 'result-art';
    art.width = 90 * dpr;
    art.height = 90 * dpr;
    const ac = art.getContext('2d');
    ac.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBody(ac, e.maxTier, 45, 45, 30, { mood: 'joy' });
    if (hideResult) hideResult();
    hideResult = Gamebox.showResult(els.result, {
      title: 'Jar overflow!',
      lines: [
        `${e.score} points`,
        e.newBest || e.best === e.score ? null : `Best ${e.best}`,
        `Biggest: ${TIERS[e.maxTier].name} · Best combo ×${e.combo}`,
        daily ? `Daily #${Gamebox.dayNumber(dailyKey)} is done. A new jar comes tomorrow.` : null,
      ],
      newBest: e.newBest,
      newBestText: 'New best score!',
      content: art,
      share: daily ? e.text : null,
      actions: daily
        ? [{ label: 'Free play', primary: true, onClick: () => setMode('free') }]
        : [{ label: 'New game', primary: true, onClick: startFree }],
      delay,
    });
    // The art sits above the title, like a badge.
    const inner = els.result.querySelector('.result-inner');
    inner.prepend(art);
  }

  /** Set up a jar: a fresh one, or one restored from a save. */
  function begin(jar, opts = {}) {
    game = jar;
    particles = [];
    rings = [];
    popups = [];
    banner = null;
    shake = 0;
    flash = 0;
    held = 0;
    overT = 0;
    resultShown = false;
    ended = !!opts.ended;
    ending = opts.ending || null;
    if (hideResult) hideResult();
    hideResult = null;
    storedBest = Gamebox.best(mode) || 0;
    showScores();
    drawNext();
    drawLadder();
    if (ended && ending) showEnd(0);
  }

  function startFree() {
    rng = Math.random;
    begin(MergeDrop.create({ rng }));
    saveGame();
  }

  function loadFree() {
    rng = Math.random;
    const saved = store.get('game');
    if (saved && saved.jar && !saved.jar.over) begin(MergeDrop.restore(saved.jar, rng));
    else startFree();
  }

  /** Today's daily: the same queue of pieces for everyone, one jar a day. */
  function loadDaily() {
    dailyKey = Gamebox.today();
    const seed = Gamebox.dailySeed('merge-drop', dailyKey);
    const saved = store.get('daily');
    if (saved && saved.date === dailyKey && saved.jar) {
      rng = MergeDrop.counted(Gamebox.rng(seed), saved.draws || 0);
      begin(MergeDrop.restore(saved.jar, rng), { ended: saved.done, ending: saved.ending });
    } else {
      rng = MergeDrop.counted(Gamebox.rng(seed));
      begin(MergeDrop.create({ rng }));
      saveGame();
    }
  }

  /** A started free-play jar the player walks away from still counts. */
  function abandon() {
    if (mode !== 'free' || ended || !game.drops) return;
    Gamebox.record({ mode: 'free', won: false, value: game.score });
    ended = true;
    store.remove('game');
  }

  async function requestNewGame() {
    if (mode === 'daily') return;
    if (game.drops && !ended) {
      const ok = await Gamebox.confirm({ title: 'Start a new game?', message: 'Your current game will be lost.', ok: 'New game' });
      if (!ok) return;
    }
    abandon();
    startFree();
  }

  function setMode(m) {
    if (game && !ended) saveGame();
    mode = m;
    store.set('mode', m);
    for (const t of els.tabs) t.setAttribute('aria-pressed', String(t.dataset.mode === m));
    els.newGame.hidden = m === 'daily';
    els.name.hidden = m !== 'daily';
    els.name.innerHTML = `<span class="wide">Daily </span>#${Gamebox.dayNumber()}`;
    if (m === 'daily') loadDaily(); else loadFree();
  }

  // ---------- input

  function aimFromEvent(e) {
    const rect = els.canvas.getBoundingClientRect();
    aimX = ((e.clientX - rect.left) / rect.width) * WIDTH;
  }

  els.canvas.addEventListener('pointerdown', (e) => {
    if (game.over || Gamebox.modalOpen()) return;
    pointerDown = true;
    aimFromEvent(e);
    try { els.canvas.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    e.preventDefault();
  });
  els.canvas.addEventListener('pointermove', (e) => {
    if (pointerDown || e.pointerType === 'mouse') aimFromEvent(e);
  });
  els.canvas.addEventListener('pointerup', (e) => {
    if (!pointerDown) return;
    pointerDown = false;
    aimFromEvent(e);
    dropNow();
  });
  els.canvas.addEventListener('pointercancel', () => { pointerDown = false; });

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e)) return;
    if (e.target.closest && e.target.closest('button, select, input, a')) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    }
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') { keys.left = true; e.preventDefault(); }
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') { keys.right = true; e.preventDefault(); }
    else if (k === ' ' || k === 'Enter' || k === 'ArrowDown' || k === 's' || k === 'S') {
      e.preventDefault();
      if (game.over) { if (resultShown && mode === 'free') startFree(); } else if (!e.repeat) dropNow();
    } else if (k === 'n' || k === 'N') requestNewGame();
  });
  document.addEventListener('keyup', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = false;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = false;
  });
  window.addEventListener('blur', () => { keys.left = keys.right = false; });

  els.newGame.addEventListener('click', async () => {
    await requestNewGame();
    els.newGame.blur();
  });
  for (const t of els.tabs) t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { keys.left = keys.right = false; pointerDown = false; if (!ended) saveGame(); return; }
    // A new day while the finished daily is open: bring in the new jar.
    if (mode === 'daily' && Gamebox.today() !== dailyKey && (ended || !game.drops)) setMode('daily');
  });
  window.addEventListener('pagehide', () => { if (!ended) saveGame(); });
  window.addEventListener('resize', fit);
  new MutationObserver(() => { readColors(); drawLadder(); }).observe(document.documentElement, {
    attributes: true, attributeFilter: ['data-theme'],
  });

  readColors();
  fit();
  const wanted = Gamebox.param('mode');
  setMode(wanted === 'daily' || wanted === 'free' ? wanted : store.get('mode') === 'daily' ? 'daily' : 'free');
  requestAnimationFrame(frame);
})();
