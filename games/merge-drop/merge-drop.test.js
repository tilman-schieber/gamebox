const assert = require('node:assert');
const { test } = require('node:test');
const M = require('./merge-drop.js');

const DT = 1 / 60;

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function run(state, seconds) {
  const events = [];
  for (let t = 0; t < seconds; t += DT) events.push(...M.step(state, DT));
  return events;
}

function inside(state) {
  for (const b of state.bodies) {
    assert.ok(Number.isFinite(b.x) && Number.isFinite(b.y), `body ${b.id} has a finite position`);
    assert.ok(b.x >= b.r - 1e-6 && b.x <= state.width - b.r + 1e-6, `body ${b.id} inside side walls (x=${b.x})`);
    assert.ok(b.y <= state.height - b.r + 1e-6, `body ${b.id} above the floor (y=${b.y})`);
  }
}

test('tiers grow in size and points', () => {
  assert.strictEqual(M.TIERS.length, 11);
  for (let t = 1; t < M.TIERS.length; t++) {
    assert.ok(M.TIERS[t].r > M.TIERS[t - 1].r);
    assert.ok(M.TIERS[t].points > M.TIERS[t - 1].points);
  }
  // The biggest body still fits in the jar.
  assert.ok(M.TIERS[M.MAX_TIER].r * 2 < M.WIDTH);
});

test('only the small tiers are dropped, and the queue moves on', () => {
  const rng = seeded(1);
  for (let i = 0; i < 2000; i++) {
    const t = M.randomDropTier(rng);
    assert.ok(t >= 0 && t < M.DROP_WEIGHTS.length);
  }
  const s = M.create({ rng: seeded(2) });
  const next = s.next;
  const b = M.drop(s, 180);
  assert.ok(b);
  assert.strictEqual(s.current, next);
  assert.strictEqual(M.drop(s, 180), null, 'cooldown blocks a second drop');
  run(s, M.DROP_COOLDOWN + 0.05);
  assert.ok(M.drop(s, 100));
  assert.strictEqual(s.drops, 2);
});

test('drop position is clamped inside the walls', () => {
  const s = M.create({ rng: seeded(3) });
  s.current = 4;
  const b = M.drop(s, -500);
  assert.strictEqual(b.x, M.TIERS[4].r);
});

test('a dropped piece comes to rest on the floor', () => {
  const s = M.create({ rng: seeded(4) });
  s.current = 3;
  const b = M.drop(s, 120);
  run(s, 3);
  assert.ok(Math.abs(b.y - (s.height - b.r)) < 0.5, `rests on floor, y=${b.y}`);
  assert.ok(M.maxSpeed(s) < 1, `at rest, speed ${M.maxSpeed(s)}`);
  assert.ok(Math.abs(b.x - 120) < 1, 'falls straight down');
});

test('a small piece rests on top of a bigger one', () => {
  const s = M.create({ rng: seeded(5) });
  const big = M.addBody(s, 6, M.TIERS[6].r, s.height - M.TIERS[6].r);
  // Wedge the small one between the big one and the wall so it cannot roll off.
  const small = M.addBody(s, 0, 13, 100);
  run(s, 4);
  assert.ok(small.y < big.y, 'small piece stays above');
  assert.ok(M.maxSpeed(s) < 2);
  inside(s);
});

test('two same-tier pieces touching merge at their midpoint into the next tier', () => {
  const s = M.create({ rng: seeded(6) });
  const r = M.TIERS[2].r;
  const y = s.height - r;
  M.addBody(s, 2, 100, y);
  M.addBody(s, 2, 100 + 2 * r, y);
  const events = M.step(s, DT);
  const merges = events.filter((e) => e.type === 'merge');
  assert.strictEqual(merges.length, 1);
  assert.strictEqual(s.bodies.length, 1);
  assert.strictEqual(s.bodies[0].tier, 3);
  assert.ok(Math.abs(merges[0].x - (100 + r)) < 1, 'at the midpoint');
  assert.strictEqual(s.score, M.TIERS[3].points);
  assert.strictEqual(s.maxTier, 3);
  // The new body grows to full size.
  run(s, 0.5);
  assert.strictEqual(s.bodies[0].r, M.TIERS[3].r);
});

test('different tiers touching do not merge', () => {
  const s = M.create({ rng: seeded(7) });
  M.addBody(s, 1, 100, s.height - M.TIERS[1].r);
  M.addBody(s, 2, 100 + M.TIERS[1].r + M.TIERS[2].r, s.height - M.TIERS[2].r);
  run(s, 1);
  assert.strictEqual(s.bodies.length, 2);
  assert.strictEqual(s.score, 0);
});

test('same-tier pieces apart do not merge', () => {
  const s = M.create({ rng: seeded(8) });
  M.addBody(s, 0, 40, s.height - 13);
  M.addBody(s, 0, 300, s.height - 13);
  run(s, 1);
  assert.strictEqual(s.bodies.length, 2);
});

test('a dropped piece falls onto its twin and merges', () => {
  const s = M.create({ rng: seeded(9) });
  M.addBody(s, 1, 180, s.height - M.TIERS[1].r);
  s.current = 1;
  M.drop(s, 182);
  const events = run(s, 2);
  assert.ok(events.some((e) => e.type === 'merge' && e.tier === 2));
  assert.strictEqual(s.bodies.length, 1);
});

test('quick merges build a combo multiplier', () => {
  const s = M.create({ rng: seeded(10) });
  const y = s.height - 13;
  M.addBody(s, 0, 30, y);
  M.addBody(s, 0, 56, y);
  M.addBody(s, 0, 250, y);
  M.addBody(s, 0, 276, y);
  M.step(s, DT);
  assert.strictEqual(s.combo, 2);
  assert.strictEqual(s.score, M.TIERS[1].points * 1 + M.TIERS[1].points * 2);
  run(s, 2);
  assert.strictEqual(s.combo, 0, 'combo ends after a quiet moment');
});

test('two of the biggest tier vanish in a supernova', () => {
  const s = M.create({ rng: seeded(11) });
  const r = M.TIERS[M.MAX_TIER].r;
  M.addBody(s, M.MAX_TIER, r, s.height - r);
  M.addBody(s, M.MAX_TIER, 3 * r, s.height - r);
  const events = M.step(s, DT);
  assert.ok(events.some((e) => e.type === 'supernova'));
  assert.strictEqual(s.bodies.length, 0);
  assert.strictEqual(s.score, M.SUPERNOVA_POINTS);
});

test('overlapping pieces are pushed apart, heavier ones move less', () => {
  const s = M.create({ rng: seeded(12) });
  const big = M.addBody(s, 7, 180, s.height - M.TIERS[7].r);
  const small = M.addBody(s, 0, 180 + 30, s.height - 13);
  const bx = big.x;
  M.step(s, DT);
  const d = Math.hypot(big.x - small.x, big.y - small.y);
  assert.ok(d >= big.r + small.r - 1, 'no longer overlapping');
  assert.ok(Math.abs(big.x - bx) < Math.abs(small.x - 210) + 1, 'the big one barely moves');
});

test('game over only after the pile stays over the line long enough', () => {
  // A line near the floor puts any resting piece over it.
  const s = M.create({ rng: seeded(13), dangerY: 590 });
  M.addBody(s, 0, 60, s.height - 13);
  run(s, M.DANGER_GRACE + M.DANGER_LIMIT - 0.3);
  assert.strictEqual(s.over, false);
  const events = run(s, 0.5);
  assert.ok(events.some((e) => e.type === 'over'));
  assert.strictEqual(s.over, true);
  assert.strictEqual(M.drop(s, 100), null, 'no drops after game over');
});

test('a piece that leaves the danger zone resets the countdown', () => {
  const s = M.create({ rng: seeded(14), dangerY: 590 });
  const b = M.addBody(s, 0, 60, s.height - 13);
  run(s, M.DANGER_GRACE + 1.5);
  assert.ok(s.dangerTime > 1);
  s.bodies = [];
  run(s, 1);
  assert.strictEqual(s.dangerTime, 0);
  assert.strictEqual(s.over, false);
  assert.ok(b);
});

test('a pile of drops settles without jitter', () => {
  const s = M.create({ rng: seeded(15), dangerY: -1000 });
  const rng = seeded(99);
  for (let i = 0; i < 22; i++) {
    s.current = Math.floor(rng() * 5);
    M.drop(s, 20 + rng() * 320);
    run(s, M.DROP_COOLDOWN + 0.02);
  }
  run(s, 5);
  inside(s);
  assert.ok(M.maxSpeed(s) < 3, `settled, max speed ${M.maxSpeed(s).toFixed(2)}`);
  const before = s.bodies.map((b) => [b.x, b.y]);
  run(s, 1);
  s.bodies.forEach((b, i) => {
    if (!before[i]) return;
    assert.ok(Math.hypot(b.x - before[i][0], b.y - before[i][1]) < 1, 'resting bodies stay put');
  });
});

test('no piece escapes the walls over a long random game', () => {
  for (const seed of [21, 22]) {
    const s = M.create({ rng: seeded(seed) });
    const rng = seeded(seed * 7);
    let drops = 0;
    while (!s.over && drops < 90) {
      if (M.drop(s, rng() * s.width)) drops++;
      M.step(s, DT);
      inside(s);
      for (const b of s.bodies) {
        assert.ok(Math.hypot(b.vx, b.vy) < 5000, 'speed stays bounded');
      }
    }
    assert.ok(s.merges > 5, 'random play makes merges');
    assert.ok(s.score > 0);
  }
});

test('landingY finds the top of the pile under the aim', () => {
  const s = M.create({ rng: seeded(23) });
  assert.strictEqual(M.landingY(s, 100, 13), s.height - 13);
  M.addBody(s, 5, 100, s.height - M.TIERS[5].r);
  const y = M.landingY(s, 100, 13);
  assert.ok(Math.abs(y - (s.height - 2 * M.TIERS[5].r - 13)) < 1e-6);
});

test('the daily queue is the same for everyone and survives a reload', () => {
  const Gamebox = require('../shared/gamebox.js');
  const seed = Gamebox.dailySeed('merge-drop', '2026-12-18');
  const queue = (rng, n) => {
    const s = M.create({ rng });
    const out = [s.current, s.next];
    for (let i = 0; i < n; i++) { s.cooldown = 0; M.drop(s, 180); out.push(s.next); }
    return out;
  };
  assert.deepStrictEqual(queue(Gamebox.rng(seed), 30), queue(Gamebox.rng(seed), 30));
  assert.notDeepStrictEqual(queue(Gamebox.rng(seed), 30), queue(Gamebox.rng(Gamebox.dailySeed('merge-drop', '2026-12-19')), 30));

  // Play a while, save, restore with a replayed rng: the rest goes the same.
  const play = (s, drops) => {
    for (let i = 0; i < drops && !s.over; i++) {
      M.drop(s, 60 + ((i * 97) % 240));
      for (let k = 0; k < 40; k++) M.step(s, DT);
    }
  };
  const a = M.create({ rng: M.counted(Gamebox.rng(seed)) });
  play(a, 8);
  const saved = JSON.parse(JSON.stringify({ jar: M.snapshot(a), draws: a.rng.count() }));
  assert.ok(!('rng' in saved.jar));
  const b = M.restore(saved.jar, M.counted(Gamebox.rng(seed), saved.draws));
  play(a, 8);
  play(b, 8);
  assert.strictEqual(b.score, a.score);
  assert.deepStrictEqual(b.bodies.map((o) => [o.tier, Math.round(o.x), Math.round(o.y)]), a.bodies.map((o) => [o.tier, Math.round(o.x), Math.round(o.y)]));
  assert.strictEqual(b.next, a.next);
});

test('share text of the daily', () => {
  assert.strictEqual(M.shareText(352, 1234), 'Plopnova #352 🪐 1234');
  assert.strictEqual(M.shareText(352, 1234, 4), 'Plopnova #352 🪐 1234 🔥4');
});
