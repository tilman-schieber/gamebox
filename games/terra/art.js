/* Terra: everything that is drawn. The land of a level is painted once in full and then
 * shown wherever the map is charted; the fog is two drifting textures over dark water. */
(function () {
  'use strict';

  const T = window.Terra;
  const { WIDTH, HEIGHT, CELL, COLS, ROWS, SIZE, LAND, REEF, noise } = T;

  // Each sea has its own land, from the shore up to the peaks.
  const LANDS = [
    [[126, 158, 122], [176, 181, 121], [222, 181, 106], [197, 113, 70], [240, 222, 190]],
    [[120, 168, 168], [214, 200, 178], [236, 214, 196], [214, 142, 130], [255, 240, 228]],
    [[92, 88, 92], [142, 84, 70], [198, 92, 54], [226, 142, 66], [252, 216, 140]],
    [[70, 130, 130], [112, 170, 142], [186, 196, 130], [150, 118, 156], [232, 214, 236]],
    [[74, 98, 134], [118, 124, 150], [186, 158, 120], [214, 176, 92], [255, 238, 186]],
  ];
  const WATER = ['#1b2a4e', '#173349', '#2a2442', '#12353f', '#1c1f47'];
  const MIST = ['150,172,206', '160,196,206', '186,164,196', '146,200,200', '164,168,220'];
  const CALM = [ // deep and shallow water
    [[36, 84, 128], [112, 184, 190]], [[34, 98, 122], [132, 200, 196]], [[48, 62, 104], [112, 142, 168]],
    [[20, 92, 104], [104, 196, 176]], [[42, 60, 124], [112, 150, 196]],
  ];
  const INK = '#ffe2a6';

  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function tint(sea, h) {
    const ramp = LANDS[sea];
    const t = clamp(h, 0, 0.9999) * (ramp.length - 1);
    return mix(ramp[Math.floor(t)], ramp[Math.floor(t) + 1], t % 1);
  }

  function layered(x, y, seed, octaves) {
    let sum = 0;
    let amp = 0.5;
    for (let i = 0; i < octaves; i++) {
      sum += amp * noise(x, y, seed + i);
      x *= 2.03;
      y *= 2.03;
      amp *= 0.5;
    }
    return sum;
  }

  const height = (level, x, y) => clamp((layered(x / 78, y / 78, level * 17 + 3, 5) - 0.17) * 1.6, 0, 1);

  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  /** A field of numbers per cell, read smoothly between the cells. */
  function sampler(field, x, y) {
    const u = clamp(x / CELL - 0.5, 0, COLS - 1.001);
    const v = clamp(y / CELL - 0.5, 0, ROWS - 1.001);
    const c = Math.floor(u);
    const r = Math.floor(v);
    const a = u - c;
    const b = v - r;
    const i = r * COLS + c;
    return (field[i] * (1 - a) + field[i + 1] * a) * (1 - b) + (field[i + COLS] * (1 - a) + field[i + COLS + 1] * a) * b;
  }

  /** The whole land of a level as pixels, px per map unit. */
  function paintLand(level, px) {
    const sea = T.LEVELS[level].sea;
    const w = WIDTH * px;
    const h = HEIGHT * px;
    const field = new Float32Array(SIZE);
    for (let i = 0; i < SIZE; i++) field[i] = height(level, ((i % COLS) + 0.5) * CELL, (Math.floor(i / COLS) + 0.5) * CELL);
    const up = new Float32Array(w * h);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) up[i] = sampler(field, x / px, y / px);
    const image = new ImageData(w, h);
    const cell = CELL * px;
    const line = [60, 40, 44];
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++) {
        const e = up[i];
        const right = x < w - 1 ? up[i + 1] : e;
        const down = y < h - 1 ? up[i + w] : e;
        let k = tint(sea, e);
        // The slope across one whole cell: from pixel to pixel the cells would show.
        const slope = up[y * w + Math.min(w - 1, x + cell)] + up[Math.min(h - 1, y + cell) * w + x] - e * 2;
        const light = 1 + clamp(slope * 4.5, -0.28, 0.28);
        const band = Math.floor(e * 13);
        if (band !== Math.floor(right * 13) || band !== Math.floor(down * 13)) k = mix(k, line, 0.42);
        image.data[i * 4] = k[0] * light;
        image.data[i * 4 + 1] = k[1] * light;
        image.data[i * 4 + 2] = k[2] * light;
        image.data[i * 4 + 3] = 255;
      }
    }
    return image;
  }

  /** How much land is around each cell, 0–1, with a ragged edge. */
  function soften(grid, level) {
    let a = new Float32Array(SIZE);
    for (let i = 0; i < SIZE; i++) a[i] = grid[i] === LAND ? 1 : 0;
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const b = new Float32Array(SIZE);
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          let sum = 0;
          for (let k = -2; k <= 2; k++) {
            const q = c + k * dx;
            const p = r + k * dy;
            sum += (q < 0 || p < 0 || q >= COLS || p >= ROWS ? 1 : a[p * COLS + q]) * (3 - Math.abs(k));
          }
          b[r * COLS + c] = sum / 9;
        }
      }
      a = b;
    }
    for (let i = 0; i < SIZE; i++) a[i] += (noise((i % COLS) / 2.3, Math.floor(i / COLS) / 2.3, level + 400) - 0.5) * 0.34 * (a[i] > 0.01 && a[i] < 0.99 ? 1 : 0);
    return a;
  }

  /** The charted part of the map: land, a bright coast, and a shadow on the water. */
  function paintChart(target, land, grid, level, px) {
    const w = target.width;
    const h = target.height;
    const field = soften(grid, level);
    const image = new ImageData(w, h);
    const d = image.data;
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i += 4) {
        const v = sampler(field, x / px, y / px);
        if (v < 0.04) continue;
        if (v < 0.44) {
          d[i] = 8; d[i + 1] = 12; d[i + 2] = 30;
          d[i + 3] = v * 260;
        } else {
          const k = v < 0.5 ? 1 : v < 0.62 ? 1 - (v - 0.5) / 0.12 : 0;
          d[i] = land.data[i] + (252 - land.data[i]) * k;
          d[i + 1] = land.data[i + 1] + (241 - land.data[i + 1]) * k;
          d[i + 2] = land.data[i + 2] + (212 - land.data[i + 2]) * k;
          d[i + 3] = 255;
        }
      }
    }
    target.getContext('2d').putImageData(image, 0, 0);
  }

  /** One fog texture that repeats without a seam. */
  function paintFog(sea, seed) {
    const n = 256;
    const c = canvas(n, n);
    const g = c.getContext('2d');
    const image = g.createImageData(n, n);
    const rgb = MIST[sea].split(',').map(Number);
    const at = (x, y) => {
      const wx = layered(x / 46, y / 30, seed + 7, 3);
      const wy = layered(x / 46 + 9, y / 30, seed + 9, 3);
      return layered(x / 62 + wx * 2, y / 28 + wy * 2, seed + 11, 5);
    };
    for (let y = 0, i = 0; y < n; y++) {
      for (let x = 0; x < n; x++, i += 4) {
        // Blend with the copies next door, so that the edges meet.
        const u = x / n;
        const v = y / n;
        const f = (at(x, y) * (1 - u) + at(x - n, y) * u) * (1 - v) + (at(x, y - n) * (1 - u) + at(x - n, y - n) * u) * v;
        const k = clamp((f - 0.36) * 3.4, 0, 1);
        image.data[i] = rgb[0];
        image.data[i + 1] = rgb[1];
        image.data[i + 2] = rgb[2];
        image.data[i + 3] = k * k * 185;
      }
    }
    g.putImageData(image, 0, 0);
    return c;
  }

  /** The open sea of a finished chart: shallow near the coast, deep further out. */
  function paintSea(grid, sea) {
    const c = canvas(COLS, ROWS);
    const g = c.getContext('2d');
    // How much land is around: the average over two wide boxes, one after the other.
    let a = Float32Array.from(grid, (v) => (v === LAND ? 1 : 0));
    for (let pass = 0; pass < 2; pass++) {
      for (const [n, m, step, jump] of [[ROWS, COLS, 1, COLS], [COLS, ROWS, COLS, 1]]) {
        const b = new Float32Array(SIZE);
        const reach = 8;
        for (let i = 0; i < n; i++) {
          const at = (k) => a[i * jump + clamp(k, 0, m - 1) * step];
          let sum = 0;
          for (let k = -reach; k <= reach; k++) sum += at(k);
          for (let k = 0; k < m; k++) {
            b[i * jump + k * step] = sum / (2 * reach + 1);
            sum += at(k + reach + 1) - at(k - reach);
          }
        }
        a = b;
      }
    }
    const image = g.createImageData(COLS, ROWS);
    const [deep, shallow] = CALM[sea];
    for (let i = 0; i < SIZE; i++) {
      const x = i % COLS;
      const y = Math.floor(i / COLS);
      const swell = (layered(x / 26, y / 9, 91, 3) - 0.44) * 0.3;
      image.data.set([...mix(deep, shallow, clamp(a[i] * 1.5 + swell, 0, 1)), 255], i * 4);
    }
    g.putImageData(image, 0, 0);
    return c;
  }

  /** calm: the open sea, once the fog lifts; lift: 0–1, how far it is gone. */
  function drawFog(g, fogs, sea, t, calm, lift = 0) {
    g.fillStyle = WATER[sea];
    g.fillRect(0, 0, WIDTH, HEIGHT);
    if (calm) { g.globalAlpha = lift; g.drawImage(calm, 0, 0, WIDTH, HEIGHT); g.globalAlpha = 1; }
    if (lift >= 1) return;
    fogs.forEach((f, i) => {
      const size = [460, 330][i];
      // A pattern, not single tiles: those would show their seams.
      const fill = g.createPattern(f, 'repeat');
      fill.setTransform(new DOMMatrix([size / f.width, 0, 0, size / f.height, (t * [5, -8][i]) % size, (t * [1.5, 2.2][i]) % size]));
      g.fillStyle = fill;
      g.globalAlpha = [0.9, 0.6][i] * (1 - lift);
      g.fillRect(0, 0, WIDTH, HEIGHT);
    });
    g.globalAlpha = 1;
  }

  /** Reefs as groups of rocks with a little surf, on a canvas of their own. */
  function paintReefs(target, grid, px) {
    const g = target.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, target.width, target.height);
    g.scale(px, px);
    for (let y = 6; y < HEIGHT; y += 12) {
      for (let x = 6; x < WIDTH; x += 13) {
        const a = x + (noise(x, y, 71) - 0.5) * 9;
        const b = y + (noise(x, y, 72) - 0.5) * 8;
        if (grid[T.cellOf(a, b)] !== REEF) continue;
        const r = 2.2 + noise(x, y, 73) * 3.4;
        g.strokeStyle = 'rgba(210,232,240,0.55)';
        g.lineWidth = 1;
        g.beginPath();
        g.ellipse(a, b + r * 0.5, r * 1.55, r * 0.75, 0, 0.1, Math.PI * 1.1);
        g.stroke();
        g.fillStyle = '#0d1527';
        g.beginPath();
        g.moveTo(a - r, b + r * 0.5);
        g.lineTo(a - r * 0.5, b - r * 0.6);
        g.lineTo(a + r * 0.15, b - r);
        g.lineTo(a + r, b + r * 0.5);
        g.fill();
        g.fillStyle = '#5d6f8b';
        g.beginPath();
        g.moveTo(a + r * 0.15, b - r);
        g.lineTo(a + r, b + r * 0.5);
        g.lineTo(a + r * 0.1, b + r * 0.3);
        g.fill();
      }
    }
  }

  function glow(g, x, y, r, rgb, alpha) {
    const q = g.createRadialGradient(x, y, 0, x, y, r);
    q.addColorStop(0, `rgba(${rgb},${alpha})`);
    q.addColorStop(0.35, `rgba(${rgb},${alpha * 0.4})`);
    q.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = q;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }

  const PALE = '#c9fbe6';
  const DIM = '#8fd9c2';
  const DARK = '#0c1a26';
  const SAILS = [
    [DIM, 'M-42 -60Q-28 -56 -15 -60Q-8 -46 -14 -34L-19 -38L-23 -31L-28 -37L-34 -30L-37 -36L-42 -32Q-36 -46 -42 -60Z'],
    [PALE, 'M-43 -28Q-28 -24 -14 -28Q-8 -16 -14 -5L-20 -9L-26 -3L-31 -8L-43 -4Q-37 -16 -43 -28Z'],
    [PALE, 'M-13 -76Q2 -71 17 -76Q24 -61 18 -47L12 -52L7 -44L1 -50L-5 -45L-13 -48Q-7 -62 -13 -76Z'],
    [DIM, 'M-14 -41Q2 -36 19 -41Q27 -24 20 -6L14 -12L9 -4L3 -10L-4 -4L-8 -10L-14 -6Q-7 -24 -14 -41Z'],
    [PALE, 'M18 -53Q30 -49 42 -53Q48 -42 43 -31L37 -35L32 -29L27 -34L18 -31Q23 -42 18 -53Z'],
    [DIM, 'M18 -26Q30 -22 43 -26Q49 -15 44 -5L38 -9L32 -3L26 -8L18 -5Q23 -15 18 -26Z'],
    [PALE, 'M48 -5L68 -17L50 -30Q53 -16 48 -5Z'],
  ];

  /** The ghost ship, sailing right. The origin is the middle of the hull. */
  function paintShip(px) {
    const scale = 0.46;
    const c = canvas(Math.ceil(76 * px), Math.ceil(66 * px));
    const g = c.getContext('2d');
    g.scale(px, px);
    g.translate(36, 49);
    g.scale(scale, scale);
    const stroke = (d, color, w) => { g.strokeStyle = color; g.lineWidth = w; g.stroke(new Path2D(d)); };
    stroke('M-28 4V-66M2 4V-82M30 4V-58M46 -2L74 -20', DARK, 3.4);
    stroke('M2 -80L70 -18M30 -56L70 -18M-28 -64L-50 -6M2 -80L-28 -30', DARK, 1.2);
    for (const [color, d] of SAILS) { g.fillStyle = color; g.fill(new Path2D(d)); }
    g.fillStyle = DARK;
    g.fill(new Path2D('M-56 -14L-42 -12L-40 -1L46 -1L58 -6Q52 18 36 24L-38 24Q-52 16 -56 -14Z'));
    stroke('M-52 2Q-30 7 -38 6L40 6L52 2', DIM, 1.8);
    g.fillStyle = '#d8ffef';
    for (let i = -32; i < 40; i += 13) g.fillRect(i, 11, 5, 5);
    return c;
  }

  /** face: −1 left … 1 right; seen: 0–1; anger: 0–1 turns the light redder. */
  function drawShip(g, sprite, px, x, y, face, seen, anger, bob, lamp = 1) {
    const light = anger > 0.01 ? mix([120, 240, 205], [255, 120, 96], anger).map(Math.round).join(',') : '120,240,205';
    const flip = Math.abs(face) < 0.15 ? 0.15 * (face < 0 ? -1 : 1) : face;
    if (seen > 0.01) {
      glow(g, x, y - 12, 56, light, 0.5 * seen);
      g.save();
      g.globalAlpha = seen;
      g.translate(x, y + bob);
      g.scale(flip, 1);
      g.drawImage(sprite, -36, -52, sprite.width / px, sprite.height / px);
      g.restore();
      for (let i = -3; i <= 3; i++) glow(g, x + i * 8, y + 10 + (i & 1) * 2, 13, '150,178,196', 0.34 * seen);
    }
    glow(g, x - 24 * flip, y - 11 + bob, 13 + 3 * (1 - seen), anger > 0.5 ? '255,190,170' : '200,255,230', lamp);
  }

  function drawLine(g, line, color) {
    if (!line || line.length < 2) return;
    g.beginPath();
    g.moveTo(line[0].x, line[0].y);
    for (let i = 2; i < line.length - 1; i += 2) g.lineTo(line[i].x, line[i].y);
    const end = line[line.length - 1];
    g.lineTo(end.x, end.y);
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = 'rgba(8,12,30,0.6)';
    g.lineWidth = 6.5;
    g.stroke();
    g.strokeStyle = color || INK;
    g.lineWidth = 2.8;
    g.stroke();
  }

  function drawBoat(g, b, size = 1) {
    glow(g, b.x, b.y, 30 * size, '255,196,110', 0.8);
    g.save();
    g.translate(b.x, b.y);
    g.rotate(b.a);
    g.scale(0.72 * size, 0.72 * size);
    for (const [color, k] of [['#3a1d16', 1], ['#e06a3a', 0.68]]) {
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(17 * k, 0);
      g.quadraticCurveTo(6 * k, -10 * k, -13 * k, -7 * k);
      g.lineTo(-13 * k, 7 * k);
      g.quadraticCurveTo(6 * k, 10 * k, 17 * k, 0);
      g.fill();
    }
    g.fillStyle = '#fff3d0';
    g.beginPath();
    g.arc(0, 0, 3.4, 0, 7);
    g.fill();
    g.restore();
  }

  /** A small map for the list of charts; done: the player's own coast (see Terra.sketch), or null. */
  function thumbnail(level, done) {
    const { k } = T.SKETCH;
    const c = canvas(WIDTH / k, HEIGHT / k);
    const g = c.getContext('2d');
    const image = g.createImageData(c.width, c.height);
    const grid = T.buildGrid(level);
    const { sea } = T.LEVELS[level];
    const water = [1, 3, 5].map((i) => parseInt(WATER[sea].slice(i, i + 2), 16));
    for (let y = 0, i = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++, i += 4) {
        const v = done ? (done[i / 4] ? LAND : T.FOG) : grid[T.cellOf((x + 0.5) * k, (y + 0.5) * k)];
        const rgb = v === LAND ? tint(sea, height(level, x * k, y * k)) : v === REEF ? [94, 112, 140]
          : done ? mix(CALM[sea][0], CALM[sea][1], 0.35) : mix(water, MIST[sea].split(',').map(Number), 0.35 * noise(x / 14, y / 7, 5));
        image.data.set([...rgb, 255], i);
      }
    }
    g.putImageData(image, 0, 0);
    return c;
  }

  window.TerraArt = {
    INK, canvas, paintLand, paintChart, paintFog, paintSea, drawFog, paintReefs, glow, paintShip, drawShip, drawLine, drawBoat, thumbnail,
  };
})();
