/* Meltdown: everything that is drawn. Flat, faceted shapes on a canvas; no state
 * of its own, so the towers in the shop and on the map come from the same code. */
(function () {
  'use strict';

  const M = window.Meltdown;
  const { TILE, WIDTH, HEIGHT } = M;
  const TAU = Math.PI * 2;

  // The land changes with the theme: a winter day or a winter night.
  const LAND = {
    light: {
      snow: '#dde8ef', snowHi: '#e9f1f6', snowLo: '#d1dfe8', bank: '#a9bfcc', edge: '#7fa5ba', ice: '#9cc3d6',
      crack: 'rgba(255,255,255,0.55)', melt: '#c5cdb4', grass: '#9cb270', grassLo: '#86a05a', blade: '#6c8a48', water: '#5aa6c8',
      flake: 'rgba(255,255,255,0.9)', glow: 0.55, spot: 'rgba(60,90,110,0.16)', spotLine: 'rgba(60,90,110,0.3)',
    },
    dark: {
      snow: '#2c3b4d', snowHi: '#33445a', snowLo: '#263444', bank: '#1d2937', edge: '#1f3a4e', ice: '#3d6a84',
      crack: 'rgba(190,225,245,0.3)', melt: '#465244', grass: '#536b3c', grassLo: '#445a30', blade: '#7b9a52', water: '#2f7ea3',
      flake: 'rgba(220,235,250,0.6)', glow: 0.9, spot: 'rgba(200,225,245,0.1)', spotLine: 'rgba(200,225,245,0.25)',
    },
  };

  // Each region has its own weather: a tint over the snow, by theme.
  const TINT = {
    light: [null, 'rgba(150,200,235,0.28)', 'rgba(170,170,215,0.34)', 'rgba(105,125,150,0.38)'],
    dark: [null, 'rgba(30,90,140,0.25)', 'rgba(90,80,150,0.25)', 'rgba(5,10,20,0.4)'],
  };

  const FACETS = ['#f2fbff', '#bfe3f2', '#8cc4de', '#5fa0c4', '#3f7ca3'];
  const DARK_FACETS = ['#8492a8', '#56647c', '#3b475d', '#2a3447', '#1c2433'];
  const GEODE_FACETS = ['#eef0ff', '#c9cdf4', '#9aa2e0', '#6f78c4', '#4d55a0'];
  const CORE_FACETS = ['#ffffff', '#d5f5ff', '#7fd8f5', '#22a3dc', '#0f6fae'];
  const FOG_FACETS = ['#ffffff', '#eef3f8', '#d3dde8', '#b3c1d2', '#93a4ba'];
  const EMBER = '#e8622c';

  /** A small repeatable random source, so the land looks the same every time. */
  function seeded(seed) {
    let s = seed;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
  }

  // ---------- shapes

  function poly(c, pts, color) {
    c.fillStyle = color;
    c.beginPath();
    for (let i = 0; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.closePath();
    c.fill();
    // A hairline in the same colour closes the seams between facets.
    c.strokeStyle = color;
    c.lineWidth = 0.5;
    c.stroke();
  }

  function oval(c, x, y, a, b, color) {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, Math.max(0, a), Math.max(0, b), 0, 0, TAU);
    c.fill();
  }

  function box(c, x, y, w, h, color) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }

  function line(c, pts, width, color) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    for (const [x, y] of pts) c.lineTo(x, y);
    c.stroke();
  }

  function flame(c, x, y, s, t = 0) {
    const layer = (k, color, sway) => {
      const w = Math.sin(t * 7 + k * 5) * sway;
      const h = 1 + Math.sin(t * 9 + k * 9) * 0.06;
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(x - 6 * s * k, y);
      c.quadraticCurveTo(x - 8 * s * k, y - 8 * s * k, x - 2 * s * k + w, y - 12 * s * k * h);
      c.quadraticCurveTo(x - s * k + w, y - 16 * s * k * h, x + s * k + w * 2, y - 20 * s * k * h);
      c.quadraticCurveTo(x + 3 * s * k + w, y - 13 * s * k, x + 6 * s * k, y - 9 * s * k);
      c.quadraticCurveTo(x + 8 * s * k, y - 3 * s * k, x + 6 * s * k, y);
      c.closePath();
      c.fill();
    };
    layer(1, '#e8522a', s * 1.1);
    layer(0.72, '#f78d2d', s * 0.9);
    layer(0.42, '#ffd866', s * 0.6);
  }

  // ---------- towers
  // Each is drawn around (0, 0), about 30 wide, standing on y = 14.
  // o: { t: clock, level, form, spin, heat }

  const TOWER_ART = {
    brazier(c, o) {
      const s = 0.85 + o.level * 0.1;
      for (const x of [-1, 1]) line(c, [[x * 7, 2], [x * 10, 13]], 2.6, '#3b3f48');
      line(c, [[0, 3], [0, 14]], 2.6, '#2c3038');
      if (o.form === 0) { flame(c, -7, 0, s * 0.6, o.t + 1); flame(c, 7, 0, s * 0.6, o.t + 2); }
      flame(c, 0, 0, o.form === 1 ? s * 1.15 : s, o.t);
      const metal = o.form === 1 ? ['#8a4630', '#6b3322', '#b8613f'] : ['#4c525e', '#3b3f48', '#6b7280'];
      poly(c, [[-12, -3], [12, -3], [7, 5], [-7, 5]], metal[0]);
      poly(c, [[0, -3], [12, -3], [7, 5], [0, 5]], metal[1]);
      box(c, -12.5, -4, 25, 2, metal[2]);
    },
    lens(c, o) {
      poly(c, [[-8, 14], [8, 14], [4, 6], [-4, 6]], '#5d4636');
      poly(c, [[0, 14], [8, 14], [4, 6], [0, 6]], '#4a372b');
      line(c, [[0, 7], [0, 2]], 3, '#b8853a');
      if (o.form === 1) {
        poly(c, [[-13, 3], [0, -20], [13, 3]], '#b8853a');
        poly(c, [[-9, 1], [0, -15.5], [0, 1]], '#eaf8fc');
        poly(c, [[9, 1], [0, -15.5], [0, 1]], '#a9d6e6');
        poly(c, [[0, 1], [4, 1], [0, -15.5]], '#ffd9a0');
        return;
      }
      const r = o.form === 0 ? 13 : 12;
      oval(c, 0, -6, r, r, o.level > 1 ? '#d09a45' : '#b8853a');
      oval(c, 0, -6, r - 2.6, r - 2.6, o.form === 0 ? '#ffe7b0' : '#cdeaf2');
      c.save();
      c.beginPath();
      c.arc(0, -6, r - 2.6, 0, TAU);
      c.clip();
      poly(c, [[-10, -2], [2, -18], [7, -18], [-7, 4]], 'rgba(255,255,255,0.7)');
      c.restore();
      oval(c, 0, -7 - r, 2, 2, '#e0ad5c');
    },
    steam(c, o) {
      const organ = o.form === 1;
      poly(c, [[-11, 13], [-9, -1], [9, -1], [11, 13]], '#c5713f');
      poly(c, [[1, 13], [1, -1], [9, -1], [11, 13]], '#a3562c');
      box(c, -10, 3, 20, 2, '#e29a66');
      const pipes = organ ? [[-6, 7], [0, 11], [6, 8]] : [[0, o.form === 0 ? 12 : 8]];
      const w = o.form === 0 ? 5.5 : organ ? 2.4 : 3.6;
      for (const [x, h] of pipes) {
        poly(c, [[x - w, -1], [x - w * 0.8, -1 - h], [x + w * 0.8, -1 - h], [x + w, -1]], '#7d4023');
        oval(c, x, -1 - h, w * 0.9, 1.5, '#4a2413');
        const k = (o.t * 0.7 + x * 0.13 + 1) % 1;
        oval(c, x + Math.sin(k * 5) * 1.5, -3 - h - k * 9, 1.5 + k * 3.5, 1.4 + k * 3, `rgba(255,255,255,${0.8 * (1 - k)})`);
      }
      oval(c, -4, 8, 2.6, 2.6, '#f4efe4');
      line(c, [[-4, 8], [-4 + Math.cos(-2.4 + o.level * 0.7) * 1.7, 8 + Math.sin(-2.4 + o.level * 0.7) * 1.7]], 0.9, '#aa3333');
    },
    salt(c, o) {
      for (const x of [-1, 1]) line(c, [[x * 7, 0], [x * 9, 14]], 2.2, '#5d4636');
      poly(c, [[-12, -12], [12, -12], [3, 4], [-3, 4]], '#8a98a8');
      poly(c, [[1, -12], [12, -12], [3, 4], [1, 4]], '#6b7988');
      const pile = o.form === 0 ? '#f6c9c4' : o.form === 1 ? '#c8b48c' : '#ffffff';
      const h = 3 + o.level * 2;
      poly(c, [[-10, -12], [-3, -12 - h], [4, -11 - h], [10, -12]], pile);
      for (let i = 0; i < 6; i++) {
        const k = (o.t * 1.1 + i / 6) % 1;
        const x = ((i * 37) % 11) - 5;
        box(c, x * k - 1, 4 + k * 10 - 1, 2, 2, pile);
      }
    },
    wind(c, o) {
      const warm = o.form === 1;
      poly(c, [[-7, 14], [-4, -6], [4, -6], [7, 14]], '#e7dcc8');
      poly(c, [[1, 14], [1, -6], [4, -6], [7, 14]], '#c9baa0');
      poly(c, [[-5, -6], [0, -12], [5, -6]], '#a3432c');
      if (warm) poly(c, [[-2.5, 14], [-2.5, 8], [0, 6], [2.5, 8], [2.5, 14]], '#ffb13d');
      c.save();
      c.translate(0, -6);
      c.rotate(o.spin || 0);
      const n = o.form === 0 ? 6 : 4;
      const len = 13 + Math.min(3, o.level);
      for (let i = 0; i < n; i++) {
        c.rotate(TAU / n);
        poly(c, [[-0.8, 0], [-0.8, -len], [4.5, -len], [3.4, -3]], warm ? '#d9803f' : '#5f7f95');
        line(c, [[0, 0], [0, -len]], 1.2, warm ? '#8a4a22' : '#3b4d5a');
      }
      c.restore();
      oval(c, 0, -6, 1.8, 1.8, '#2c3038');
    },
    furnace(c, o) {
      box(c, -11, -3, 22, 17, '#a3432c');
      box(c, 2, -3, 9, 17, '#843421');
      for (const [x, y] of [[-10, 0], [-3, 0], [4, 0], [-7, 10], [1, 10]]) box(c, x, y, 5, 1, '#c76a50');
      const stacks = o.form === 0 ? [[-9, 11], [3, 14]] : [[3, o.form === 1 ? 19 : 14]];
      for (const [x, h] of stacks) {
        box(c, x, -3 - h, 6, h, '#843421');
        box(c, x - 1, -4 - h, 8, 3, '#5d2416');
        const k = (o.t * 0.5 + x * 0.1 + 1) % 1;
        oval(c, x + 3 + k * 4, -6 - h - k * 8, 1.5 + k * 3, 1.4 + k * 2.6, `rgba(120,120,130,${0.5 * (1 - k)})`);
      }
      poly(c, [[-6, 14], [-6, 6], [-3, 4], [0, 6], [0, 14]], '#ffb13d');
      poly(c, [[-5, 14], [-3 + Math.sin(o.t * 8) * 0.8, 7.5], [-1, 14]], '#fff0b8');
      line(c, [[-11, 1], [-15, 1], [-15, 12]], 2.4, '#b8853a');
      line(c, [[11, 5], [15, 5], [15, 12]], 2.4, '#b8853a');
    },
  };

  function tower(c, kind, x, y, o = {}) {
    const opts = Object.assign({ t: 0, level: 1, form: null, spin: 0.5 }, o);
    c.save();
    c.translate(x, y);
    if (o.scale) c.scale(o.scale, o.scale);
    TOWER_ART[kind](c, opts);
    c.restore();
  }

  // ---------- ice

  function gem(c, x, y, r, tones, h) {
    oval(c, x, y + r * 0.55, r * 1.1, r * 0.4, 'rgba(20,50,80,0.28)');
    const b = [[-1, 0.15], [-0.45, 0.6], [0.5, 0.6], [1, 0.1]].map(([a, d]) => [x + a * r, y + d * r]);
    const s = [[-0.72, -0.55], [-0.3, -0.25], [0.35, -0.3], [0.7, -0.65]].map(([a, d]) => [x + a * r, y + d * r * h * 0.75]);
    const top = [x + 0.08 * r, y - r * h];
    poly(c, [b[0], b[1], s[1], s[0]], tones[2]);
    poly(c, [b[1], b[2], s[2], s[1]], tones[1]);
    poly(c, [b[2], b[3], s[3], s[2]], tones[4]);
    poly(c, [s[0], s[1], top], tones[1]);
    poly(c, [s[1], s[2], top], tones[0]);
    poly(c, [s[2], s[3], top], tones[3]);
  }

  const ICE_ART = {
    crystal: (c, x, y, r) => gem(c, x, y, r, FACETS, 1.5),
    shard: (c, x, y, r) => gem(c, x, y, r, FACETS, 2.1),
    chip: (c, x, y, r) => gem(c, x, y, r, GEODE_FACETS, 1.2),
    black: (c, x, y, r) => gem(c, x, y, r, DARK_FACETS, 1.5),
    fog: (c, x, y, r) => gem(c, x, y, r, FOG_FACETS, 1.1),
    core(c, x, y, r) {
      gem(c, x, y, r, CORE_FACETS, 1.9);
      for (const k of [-1, 1]) poly(c, [[x + k * r * 0.9, y + r * 0.5], [x + k * r * 1.5, y - r * 0.5], [x + k * r * 0.6, y + r * 0.1]], CORE_FACETS[k < 0 ? 1 : 3]);
    },
    hail(c, x, y, r) {
      // In the air: the shadow stays on the ground.
      oval(c, x, y + 10, r * 0.9, r * 0.35, 'rgba(20,50,80,0.25)');
      const pts = Array.from({ length: 6 }, (_, i) => [x + Math.cos(i * 1.047 + 0.4) * r, y - 8 + Math.sin(i * 1.047 + 0.4) * r]);
      for (let i = 0; i < 6; i++) poly(c, [[x - r * 0.15, y - 8 - r * 0.15], pts[i], pts[(i + 1) % 6]], FACETS[[3, 2, 1, 0, 1, 4][i]]);
    },
    geode(c, x, y, r) {
      gem(c, x - r * 0.45, y + r * 0.1, r * 0.62, GEODE_FACETS, 1.3);
      gem(c, x + r * 0.5, y + r * 0.1, r * 0.58, GEODE_FACETS, 1.2);
      gem(c, x, y + r * 0.2, r * 0.72, GEODE_FACETS, 2);
    },
    block(c, x, y, r) {
      const q = (a, d) => [x + a * r, y + d * r];
      oval(c, x, y + r * 0.7, r * 1.2, r * 0.42, 'rgba(20,50,80,0.28)');
      poly(c, [q(-1, -0.5), q(0, -1), q(1, -0.5), q(0, 0)], FACETS[0]);
      poly(c, [q(-1, -0.5), q(0, 0), q(0, 1), q(-1, 0.5)], FACETS[1]);
      poly(c, [q(1, -0.5), q(0, 0), q(0, 1), q(1, 0.5)], FACETS[3]);
      line(c, [q(-0.7, -0.1), q(-0.35, 0.3), q(-0.5, 0.5)], 1.2, FACETS[0]);
      line(c, [q(0.4, 0.1), q(0.6, 0.35)], 1.2, FACETS[2]);
    },
    snowball(c, x, y, r, roll = 0) {
      oval(c, x, y + r * 0.9, r, r * 0.3, 'rgba(20,50,80,0.28)');
      const p = (a, k) => [x + Math.cos(a) * r * k, y + Math.sin(a) * r * k];
      const step = TAU / 8;
      for (let i = 0; i < 8; i++) {
        const a = i * step + (roll % step);
        const lit = Math.cos(a + step / 2 + 2.3); // light from the upper left
        poly(c, [p(a, 1), p(a + step, 1), p(a + step, 0.5), p(a, 0.5)],
          lit > 0.5 ? '#ffffff' : lit > -0.2 ? '#e6eff5' : lit > -0.7 ? '#c9dae5' : '#aec5d4');
      }
      poly(c, Array.from({ length: 8 }, (_, i) => p(i * step + (roll % step), 0.5)), '#f6fafd');
    },
    iceberg(c, x, y, r) {
      gem(c, x - r * 0.55, y + r * 0.05, r * 0.6, FACETS, 1.3);
      gem(c, x + r * 0.6, y, r * 0.55, FACETS, 1.1);
      gem(c, x + r * 0.02, y + r * 0.15, r * 0.85, FACETS, 1.75);
    },
  };

  function ice(c, kind, x, y, r, roll) {
    ICE_ART[kind](c, x, y, r, roll);
  }

  // ---------- land

  function pine(c, x, y, s, snow) {
    oval(c, x, y + 1, 7 * s, 2.4 * s, 'rgba(40,60,80,0.2)');
    box(c, x - 1.3 * s, y - 4 * s, 2.6 * s, 5 * s, '#5d4636');
    for (const [o, q] of [[-3, 9], [-9, 7], [-15, 5]]) {
      poly(c, [[x - q * s, y + o * s], [x, y + (o - 10) * s], [x, y + o * s]], '#3f6b62');
      poly(c, [[x + q * s, y + o * s], [x, y + (o - 10) * s], [x, y + o * s]], '#2f544f');
      if (snow) {
        poly(c, [[x - q * 0.55 * s, y + (o - 4.5) * s], [x, y + (o - 10) * s], [x + q * 0.5 * s, y + (o - 5) * s], [x, y + (o - 6) * s]], '#f4f9fc');
      }
    }
  }

  function rock(c, x, y, s, snow) {
    poly(c, [[x - 9 * s, y + 3 * s], [x - 6 * s, y - 6 * s], [x + s, y - 9 * s], [x, y + 4 * s]], '#8c98a3');
    poly(c, [[x + s, y - 9 * s], [x + 9 * s, y - 2 * s], [x + 8 * s, y + 3 * s], [x, y + 4 * s]], '#6c7883');
    if (snow) poly(c, [[x - 6 * s, y - 6 * s], [x + s, y - 9 * s], [x + 6 * s, y - 5 * s], [x, y - 4 * s]], '#f4f9fc');
  }

  /** Cold mist around frost fog. */
  function fog(c, x, y, r, t) {
    const g = c.createRadialGradient(x, y, 4, x, y, r);
    g.addColorStop(0, 'rgba(225,238,250,0.6)');
    g.addColorStop(0.7, 'rgba(215,230,246,0.32)');
    g.addColorStop(1, 'rgba(215,230,246,0)');
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
    for (let i = 0; i < 4; i++) {
      const a = t * 0.5 + i * 1.57;
      oval(c, x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.32, 13, 4.5, 'rgba(255,255,255,0.28)');
    }
  }

  /** The pull of a glacier core: a ring that closes in, again and again. */
  function coreRing(c, x, y, r, k) {
    c.strokeStyle = `rgba(90,200,245,${0.15 + 0.5 * k})`;
    c.lineWidth = 1.8;
    c.beginPath();
    c.arc(x, y, r * (1 - k * 0.8), 0, TAU);
    c.stroke();
  }

  function pond(c, x, y, s, theme) {
    oval(c, x, y - 2, 14 * s, 8 * s, LAND[theme].bank);
    oval(c, x, y - 1, 12.5 * s, 6.8 * s, LAND[theme].ice);
    line(c, [[x - 6, y - 3], [x - 1, y], [x + 5, y - 2]], 1, LAND[theme].crack);
  }

  function spire(c, x, y, s) {
    gem(c, x - 4 * s, y - 3 * s, 6 * s, GEODE_FACETS, 2.4);
    gem(c, x + 5 * s, y - 1 * s, 4.5 * s, GEODE_FACETS, 1.7);
  }

  function cliff(c, x, y, s, snow) {
    poly(c, [[x - 13 * s, y + 3 * s], [x - 8 * s, y - 13 * s], [x - 1 * s, y - 20 * s], [x, y + 4 * s]], '#5f6b78');
    poly(c, [[x - 1 * s, y - 20 * s], [x + 8 * s, y - 9 * s], [x + 13 * s, y + 3 * s], [x, y + 4 * s]], '#424d59');
    if (snow) poly(c, [[x - 6.5 * s, y - 14.5 * s], [x - 1 * s, y - 20 * s], [x + 5 * s, y - 13 * s], [x, y - 11 * s]], '#f4f9fc');
  }

  /** A patch of thawed ground; the seed keeps its outline still while it grows. */
  function thaw(c, x, y, r, seed, color) {
    const rnd = seeded(seed * 7919 + 13);
    const pts = [];
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * TAU;
      const q = r * (0.88 + rnd() * 0.2);
      pts.push([x + Math.cos(a) * q, y + Math.sin(a) * q]);
    }
    poly(c, pts, color);
  }

  /**
   * The whole ground: snow, thawed patches, channel, trees.
   * patches: [{ x, y, r, seed }]; spring: 0 to 1, how far the final thaw has spread;
   * wave: decides which channels are open; plain: leave out trees, for thumbnails.
   */
  function land(c, map, theme, patches, { spring = 0, wave = 1, plain = false } = {}) {
    const L = LAND[theme];
    const g = M.geometry[map];
    const rnd = seeded(11 + map * 97);
    box(c, 0, 0, WIDTH, HEIGHT, L.snow);
    for (let i = 0; i < 60; i++) {
      const x = rnd() * WIDTH;
      const y = rnd() * HEIGHT;
      const s = 12 + rnd() * 30;
      poly(c, [[x, y], [x + s, y - s * 0.25], [x + s * 1.5, y + s * 0.2], [x + s * 0.5, y + s * 0.35]], rnd() < 0.5 ? L.snowHi : L.snowLo);
    }
    const tint = TINT[theme][M.LEVELS[map].region];
    if (tint) box(c, 0, 0, WIDTH, HEIGHT, tint);
    const all = spring ? [...patches, { x: g.fire.x, y: g.fire.y, r: spring * 620, seed: 5 }] : patches;
    for (const p of all) thaw(c, p.x, p.y, p.r * 1.22, p.seed, L.melt);
    for (const p of all) thaw(c, p.x, p.y, p.r, p.seed, L.grass);
    for (const p of all) thaw(c, p.x, p.y, p.r * 0.6, p.seed, L.grassLo);
    for (const p of all) {
      const q = seeded(p.seed * 31 + 7);
      const n = p.r > 100 ? 90 : 7;
      for (let i = 0; i < n; i++) {
        const a = q() * TAU;
        const d = p.r * (p.r > 100 ? Math.sqrt(q()) * 0.95 : 0.5 + q() * 0.4);
        const x = p.x + Math.cos(a) * d;
        const y = p.y + Math.sin(a) * d;
        line(c, [[x - 2, y - 4], [x, y], [x + 2, y - 4]], 1, L.blade);
      }
    }

    const river = (paths, width, color, dy = 0) => {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.beginPath();
      for (const p of paths) p.pts.forEach(([x, y], i) => (i ? c.lineTo(x, y + dy) : c.moveTo(x, y + dy)));
      c.stroke();
    };
    const open = g.paths.filter((p) => p.from <= wave && p.until >= wave);
    const shut = g.paths.filter((p) => p.from > wave || p.until < wave);
    // Channels that are not in use lie under snow; those that will open show cracks.
    if (shut.length) {
      c.globalAlpha = 0.5;
      river(shut, 33, L.bank);
      river(shut, 28, L.snowHi, 1);
      c.globalAlpha = 1;
      for (const p of shut) {
        if (p.from <= wave) continue;
        const zig = [];
        for (let d = 0; d < p.length - 16; d += 9) {
          const q = M.along(p, d);
          zig.push([q.x + rnd() * 12 - 6, q.y + rnd() * 12 - 6]);
        }
        line(c, zig, 3.2, L.edge);
      }
    }
    river(open, 36, L.bank);
    river(open, 31, L.edge, 1);
    river(open, 30, L.ice, 3);
    if (spring) { c.globalAlpha = spring; river(open, 30, L.water, 3); c.globalAlpha = 1; }
    if (plain) return;
    for (const p of open) {
      for (let d = 8; d < p.length - 20; d += 24) {
        const q = M.along(p, d);
        const x = q.x + rnd() * 16 - 8;
        const y = q.y + rnd() * 14 - 5;
        line(c, [[x - 5, y + 2], [x, y - 1], [x + 5, y + rnd() * 3]], 1, L.crack);
      }
    }
    for (const [kind, col, row] of g.items) {
      const x = M.mid(col) + rnd() * 10 - 5;
      const y = M.mid(row) + 12 + rnd() * 4;
      const s = 0.95 + rnd() * 0.25;
      const snow = spring < 0.5;
      if (kind === 'pine') pine(c, x, y, s, snow);
      else if (kind === 'pond') pond(c, x, y - 8, s, theme);
      else if (kind === 'spire') spire(c, x, y - 2, s);
      else if (kind === 'cliff') cliff(c, x, y - 2, s, snow);
      else rock(c, x, y - 4, s, snow);
    }
  }

  /** The fire to protect; power 0 to 1. */
  function bonfire(c, x, y, power, t, theme) {
    const glow = 34 + power * 34 + Math.sin(t * 5) * 2;
    if (power > 0) {
      const g = c.createRadialGradient(x, y - 12, 4, x, y - 12, glow);
      g.addColorStop(0, `rgba(255,190,80,${0.35 + LAND[theme].glow * 0.5 * power})`);
      g.addColorStop(1, 'rgba(255,190,80,0)');
      c.fillStyle = g;
      c.fillRect(x - glow, y - 12 - glow, glow * 2, glow * 2);
    }
    const stones = Array.from({ length: 9 }, (_, i) => (i / 9) * TAU);
    for (const a of stones) if (Math.sin(a) < 0.1) oval(c, x + Math.cos(a) * 21, y + 6 + Math.sin(a) * 8, 4.6, 3.7, '#7a848e');
    line(c, [[x - 15, y + 8], [x + 11, y - 2]], 5.5, '#5d4636');
    line(c, [[x + 15, y + 8], [x - 11, y - 2]], 5.5, '#7a5b45');
    if (power > 0) flame(c, x, y + 5, 0.75 + power * 1.15, t);
    for (const a of stones) {
      if (Math.sin(a) < 0.1) continue;
      const sx = x + Math.cos(a) * 21;
      const sy = y + 6 + Math.sin(a) * 8;
      oval(c, sx, sy, 5, 4, '#5f6973');
      oval(c, sx - 1, sy - 1.2, 3.5, 2.3, '#8c98a3');
    }
  }

  window.MeltdownArt = { LAND, EMBER, poly, oval, box, line, flame, tower, ice, fog, coreRing, land, bonfire, seeded };
})();
