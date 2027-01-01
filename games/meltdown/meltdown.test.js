const assert = require('node:assert');
const { test } = require('node:test');
const M = require('./meltdown.js');

const DT = 1 / 60;

/** A game in the middle of a wave with nothing on the channel but what a test adds. */
function still(map = 0) {
  const s = M.create(map);
  s.heat = 10000;
  s.phase = 'wave';
  s.wave = 1;
  s.queue = [{ kind: 'crystal', t: 1e9, lane: 0, wave: 1 }];
  return s;
}

function run(s, seconds) {
  const events = [];
  for (let t = 0; t < seconds && s.phase === 'wave'; t += DT) events.push(...M.step(s, DT));
  return events;
}

/** How far along lane 0 a tower at (c, r) first has ice within d units. */
function nearest(s, t) {
  const path = M.geometry[s.map].paths[0];
  let best = 0;
  let min = Infinity;
  for (let d = 0; d < path.length; d += 2) {
    const p = M.along(path, d);
    const q = Math.hypot(p.x - t.x, p.y - t.y);
    if (q < min) { min = q; best = d; }
  }
  return best;
}

/** Spend the heat as a sensible player would: tiles that see most of the channel, and upgrades. */
function play(map, plan) {
  const s = M.create(map);
  const sees = (c, r, range) => {
    let n = 0;
    for (const p of M.geometry[map].paths) {
      for (let d = 0; d < p.length; d += 10) {
        const q = M.along(p, d);
        if (Math.hypot(q.x - M.mid(c), q.y - M.mid(r)) <= range) n++;
      }
    }
    return n;
  };
  let i = 0;
  const spend = () => {
    while (i < 200) {
      const want = s.towers.length < 14 ? plan[i % plan.length] : 'up';
      if (want === 'up') {
        const up = s.towers.filter((t) => t.level < 3).sort((a, b) => M.upgradeCost(a) - M.upgradeCost(b))[0];
        if (up && !M.upgrade(s, up, 0)) return;
        if (!up && s.towers.length >= 14) return;
      } else {
        const L = M.TOWERS[want].levels[0];
        if (s.heat < L.cost) return;
        let best = null;
        for (let c = 0; c < M.COLS; c++) {
          for (let r = 0; r < M.ROWS; r++) {
            if (M.blocked(s, c, r)) continue;
            const n = sees(c, r, L.range);
            if (!best || n > best.n) best = { c, r, n };
          }
        }
        M.build(s, want, best.c, best.r);
      }
      i++;
    }
  };
  while (s.phase === 'build') {
    spend();
    M.callWave(s);
    while (s.phase === 'wave') M.step(s, 1 / 30);
  }
  return s;
}

test('maps: lanes enter from outside, end at the fire and leave scenery alone', () => {
  M.MAPS.forEach((map, i) => {
    const g = M.geometry[i];
    for (const p of g.paths) {
      const [x, y] = p.pts[0];
      assert.ok(x < 0 || y < 0 || x > M.WIDTH || y > M.HEIGHT, `${map.id} starts off the map`);
      assert.deepStrictEqual(M.along(p, p.length), { x: g.fire.x, y: g.fire.y });
      for (let k = 1; k < p.tiles.length; k++) {
        assert.ok(p.tiles[k][0] === p.tiles[k - 1][0] || p.tiles[k][1] === p.tiles[k - 1][1], `${map.id} runs straight`);
      }
    }
    for (const tile of g.scenery) assert.ok(!g.channel.has(tile), `${map.id} ${tile}`);
    assert.strictEqual(g.scenery.size, map.scenery.length);
  });
});

test('building takes heat and needs a free tile', () => {
  const s = M.create(0);
  const before = s.heat;
  assert.strictEqual(M.build(s, 'brazier', 7, 1), null); // channel
  assert.strictEqual(M.build(s, 'brazier', 0, 0), null); // a tree
  assert.strictEqual(M.build(s, 'brazier', 9, 3), null); // outside
  const t = M.build(s, 'brazier', 6, 3);
  assert.ok(t);
  assert.strictEqual(s.heat, before - 40);
  assert.strictEqual(M.build(s, 'salt', 6, 3), null); // taken
  s.heat = 39;
  assert.strictEqual(M.build(s, 'brazier', 5, 3), null); // too dear
});

test('selling: full price until the next wave, a share of it afterwards', () => {
  const s = M.create(0);
  const before = s.heat;
  const t = M.build(s, 'brazier', 6, 3);
  M.upgrade(s, t);
  M.sell(s, t);
  assert.strictEqual(s.heat, before);
  const u = M.build(s, 'brazier', 6, 3);
  M.callWave(s);
  assert.strictEqual(M.sellValue(u), 28);
});

test('upgrades: two levels, then one of two forms, then no more', () => {
  const s = still();
  for (const kind of M.TOWER_IDS) {
    for (const form of [0, 1]) {
      const t = M.build(s, kind, 6, 3);
      assert.ok(M.upgrade(s, t));
      assert.strictEqual(M.TOWERS[kind].forms[0].cost, M.TOWERS[kind].forms[1].cost);
      assert.ok(M.upgrade(s, t, form));
      assert.strictEqual(M.spec(t), M.TOWERS[kind].forms[form]);
      assert.strictEqual(M.upgrade(s, t), false);
      M.sell(s, t);
    }
  }
});

test('a brazier melts ice next to it, and melted ice pays', () => {
  const s = still();
  const t = M.build(s, 'brazier', 6, 3);
  const e = M.addIce(s, 'crystal', 0, nearest(s, t), 1);
  e.mass = 5;
  const before = s.heat;
  const events = run(s, 1);
  assert.ok(events.some((ev) => ev.type === 'melt'));
  assert.strictEqual(s.heat, before + M.ICE.crystal.pay);
  assert.strictEqual(s.ice.length, 0);
});

test('a lens gets hotter on one target but never touches black ice', () => {
  const s = still();
  const t = M.build(s, 'lens', 5, 3);
  const d = nearest(s, t) - 30;
  const black = M.addIce(s, 'black', 0, d + 20, 1);
  const block = M.addIce(s, 'block', 0, d, 1);
  block.mass = block.full = 1e6;
  run(s, 0.5);
  const early = 1e6 - block.mass;
  const m = block.mass;
  run(s, 1);
  run(s, 0.5);
  assert.ok((m - block.mass) / 1.5 > (early / 0.5) * 1.2);
  assert.strictEqual(black.mass, black.full);
});

test('steam hits a whole group', () => {
  const s = still();
  const t = M.build(s, 'steam', 5, 3);
  const d = nearest(s, t) - 40;
  const pack = [0, 8, 16].map((k) => M.addIce(s, 'block', 0, d + k, 1));
  run(s, 1);
  for (const e of pack) assert.ok(e.mass < e.full);
});

test('salt makes heat count for more and wears off', () => {
  const s = still();
  const e = M.addIce(s, 'block', 0, 200, 1);
  const salt = M.build(s, 'salt', 6, 3);
  e.d = nearest(s, salt);
  run(s, 0.1);
  assert.strictEqual(e.brittle, 0.35);
  const before = e.mass;
  M.melt(s, e, 10);
  assert.ok(Math.abs(before - e.mass - 13.5) < 1e-9);
  M.sell(s, salt);
  run(s, 2);
  assert.strictEqual(e.brittle, 0);
});

test('a windmill blows ice back, but not the same ice again at once', () => {
  const s = still();
  const t = M.build(s, 'wind', 6, 3);
  const d = nearest(s, t);
  const e = M.addIce(s, 'crystal', 0, d, 1);
  run(s, 0.46);
  assert.ok(e.d < d - 30, `${e.d} of ${d}`);
  t.wait = 0;
  const at = e.d;
  run(s, 0.3);
  assert.ok(e.d > at);
});

test('a furnace strengthens its neighbours; two do not add up', () => {
  const s = still();
  const t = M.build(s, 'brazier', 4, 5);
  const far = M.build(s, 'brazier', 6, 3);
  M.build(s, 'furnace', 3, 5);
  M.build(s, 'furnace', 5, 5);
  assert.strictEqual(M.boost(s, t).power, 0.25);
  assert.strictEqual(M.boost(s, far).power, 0);
});

test('snowballs grow on new ground only, up to a limit', () => {
  const s = still();
  const e = M.addIce(s, 'snowball', 0, 0, 1);
  run(s, 5);
  assert.ok(e.mass > e.base * 1.3);
  const m = e.mass;
  e.d -= 100;
  run(s, 1);
  assert.strictEqual(e.mass, m);
  e.d = e.far;
  run(s, 25);
  assert.ok(e.mass <= e.base * 3.5 + 1e-6);
});

test('a geode bursts into four chips', () => {
  const s = still();
  const e = M.addIce(s, 'geode', 0, 300, 1);
  M.melt(s, e, 1e6);
  run(s, DT);
  assert.deepStrictEqual(s.ice.map((i) => i.kind), ['chip', 'chip', 'chip', 'chip']);
});

test('ice that gets through puts the fire out', () => {
  const s = M.create(0);
  while (s.phase === 'build') {
    M.callWave(s);
    run(s, 600);
  }
  assert.strictEqual(s.phase, 'over');
  assert.strictEqual(s.fire, 0);
  assert.strictEqual(s.wave, 2); // 7 crystals, then 11: nobody gets far without building
  assert.strictEqual(M.build(s, 'brazier', 6, 3), null);
});

test('the next wave can be called early, for heat, once all ice is on the channel', () => {
  const s = M.create(0);
  M.callWave(s);
  assert.strictEqual(M.callWave(s), false);
  run(s, 12);
  assert.ok(M.canCall(s));
  const before = s.heat;
  const bonus = M.earlyBonus(s);
  assert.ok(bonus > 0);
  assert.ok(M.callWave(s));
  assert.strictEqual(s.wave, 2);
  assert.strictEqual(s.heat, before + bonus + M.waveBonus(1));
});

test('a saved game carries on exactly', () => {
  const s = M.create(2);
  M.build(s, 'brazier', 2, 2);
  M.build(s, 'lens', 4, 4);
  M.callWave(s);
  run(s, 7);
  const copy = JSON.parse(JSON.stringify(s));
  run(s, 10);
  run(copy, 10);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(copy)), JSON.parse(JSON.stringify(s)));
});

test('endless waves stay valid and keep getting heavier', () => {
  for (let n = 1; n <= 80; n++) {
    const groups = M.waveGroups(n);
    assert.ok(groups.length);
    for (const [kind, count, gap] of groups) assert.ok(M.ICE[kind] && count > 0 && gap > 0, `wave ${n}`);
    assert.ok(M.waveMass(n + 1) > M.waveMass(n));
  }
});

test('stars', () => {
  assert.deepStrictEqual([10, 9, 6, 5, 1, 0].map(M.stars), [3, 2, 2, 1, 1, 0]);
});

test('a mixed defence wins every map, one kind of tower alone does not get three stars', () => {
  const mix = ['brazier', 'brazier', 'lens', 'up', 'steam', 'up', 'up', 'brazier', 'lens', 'up'];
  // Two rivers need more close-range heat.
  const plans = [mix, mix, ['brazier', 'brazier', 'brazier', 'up', 'steam', 'up', 'lens', 'up', 'up', 'brazier']];
  for (let map = 0; map < M.MAPS.length; map++) {
    const s = play(map, plans[map]);
    assert.strictEqual(s.phase, 'won', `${M.MAPS[map].id}: wave ${s.wave}`);
    for (const kind of ['brazier', 'lens']) {
      const solo = play(map, [kind, 'up']);
      assert.ok(solo.phase === 'over' || solo.fire < M.FIRE_MAX, `${M.MAPS[map].id} with ${kind} only`);
    }
  }
});

test('the last wave is won, endless goes on', () => {
  const s = still();
  s.wave = M.LAST_WAVE;
  s.queue = [];
  run(s, 1);
  assert.strictEqual(s.phase, 'won');
  assert.strictEqual(M.canCall(s), false);
  assert.ok(M.goEndless(s));
  assert.ok(M.callWave(s));
  assert.strictEqual(s.wave, 16);
});
