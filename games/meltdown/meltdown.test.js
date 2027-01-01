const assert = require('node:assert');
const { test } = require('node:test');
const M = require('./meltdown.js');
const { play } = require('./tools/balance.js');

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

/** Shopping lists that win each level, found by tools/balance.js. */
const KINDS = { b: 'brazier', l: 'lens', t: 'steam', s: 'salt', w: 'wind', f: 'furnace', 0: 'up0', 1: 'up1' };
const WINNING = [
  'b11b1sft10011b1010',
  'b1lb1l100s1t1l111b',
  'bl111f0010ll0011ll',
  'lt0l10111w0t1t00s1',
  'b0l0s1s11flwl010lt',
  'b0tlw1t01101s1sl0t',
  'ttf0lt1f001wtt101t',
  't01f11w01ts100l1l1',
  'l0tl01bf0tbtwbbwsb',
  't01s1b1f111sl011f0',
  'b0tfs0s00t11f1s11ws',
  'l1111tw0t00000ss1f',
  'b0010010bb01ws0110',
  'btb011001f0w1s00lw',
  't100101wt11111fw0w',
  'bt1111s11wf1010011',
  'bb00l1lt101f1fl1bs',
  'l11010t000000s1f00',
  't1b10ts011wws1ff1',
  't01lfws011011s0011',
];

test('levels: lanes enter from outside, run straight and end at one fire', () => {
  assert.strictEqual(M.LEVELS.length, 20);
  assert.strictEqual(new Set(M.LEVELS.map((l) => l.id)).size, 20);
  M.LEVELS.forEach((level, i) => {
    const g = M.geometry[i];
    for (const p of [...g.paths, ...g.air]) {
      const [x, y] = p.pts[0];
      assert.ok(x < 0 || y < 0 || x > M.WIDTH || y > M.HEIGHT, `${level.name} starts off the map`);
      const end = M.along(p, p.length);
      assert.ok(Math.hypot(end.x - g.fire.x, end.y - g.fire.y) < 1e-9, level.name);
    }
    for (const p of g.paths) {
      for (let k = 1; k < p.tiles.length; k++) {
        assert.ok(p.tiles[k][0] === p.tiles[k - 1][0] || p.tiles[k][1] === p.tiles[k - 1][1], `${level.name} runs straight`);
      }
    }
    for (const tile of g.scenery) assert.ok(!g.channel.has(tile), `${level.name} ${tile}`);
    assert.ok(M.COLS * M.ROWS - g.channel.size - g.scenery.size >= 14, `${level.name} has room to build`);
    for (let n = 1; n <= level.waves + 10; n++) {
      assert.ok(M.openLanes(i, n).length, `${level.name} has a way in wave ${n}`);
    }
  });
});

test('every kind of ice in a level appears before its last wave', () => {
  M.LEVELS.forEach((level, i) => {
    const seen = new Set();
    for (let n = 1; n <= level.waves; n++) for (const g of M.waveGroups(i, n)) seen.add(g.kind);
    for (const kind of level.kinds) assert.ok(seen.has(kind), `${level.name}: ${kind}`);
    assert.strictEqual(seen.has('iceberg'), !!level.boss, level.name);
  });
});

test('building takes heat and needs a free tile', () => {
  const s = M.create(0);
  const before = s.heat;
  assert.strictEqual(M.build(s, 'brazier', 7, 1), null); // channel
  const [, tc, tr] = M.geometry[0].items[0];
  assert.strictEqual(M.build(s, 'brazier', tc, tr), null); // a tree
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
  assert.ok(s.wave <= 2);
  assert.strictEqual(M.build(s, 'brazier', 6, 3), null);
});

test('every tower makes the next of its kind dearer', () => {
  const s = still();
  const first = M.price(s, 'brazier');
  M.build(s, 'brazier', 6, 3);
  assert.ok(M.price(s, 'brazier') > first);
  assert.strictEqual(M.price(s, 'lens'), M.TOWERS.lens.levels[0].cost);
});

test('orders: banned towers, a limit on towers, a small fire, no rest', () => {
  const find = (rule) => M.LEVELS.findIndex((l) => l.rules[rule]);
  const free = (s) => {
    for (let c = 0; c < M.COLS; c++) for (let r = 0; r < M.ROWS; r++) if (!M.blocked(s, c, r)) return [c, r];
    return null;
  };
  let s = still(find('ban'));
  assert.strictEqual(M.build(s, 'lens', ...free(s)), null);
  assert.ok(M.build(s, 'steam', ...free(s)));
  s = still(find('towers'));
  const most = M.LEVELS[s.map].rules.towers;
  for (let i = 0; i < most; i++) assert.ok(M.build(s, 'brazier', ...free(s)));
  assert.strictEqual(M.build(s, 'salt', ...free(s)), null);
  s = M.create(find('fire'));
  assert.strictEqual(s.fire, 3);
  assert.strictEqual(M.stars(3, 3), 3);
  s = M.create(find('rush'));
  assert.strictEqual(M.counting(s), false); // the first wave waits for the player
  M.callWave(s);
  s.queue = [];
  M.step(s, DT);
  assert.ok(M.counting(s));
  for (let t = 0; t < M.LEVELS[s.map].rules.rush + 0.1; t += DT) M.step(s, DT);
  assert.strictEqual(s.wave, 2);
});

test('a channel breaks open in the middle of a level', () => {
  const map = M.LEVELS.findIndex((l) => l.name === 'Thin Ice');
  assert.deepStrictEqual(M.openLanes(map, 6), [0]);
  assert.deepStrictEqual(M.openLanes(map, 7), [1]);
  assert.ok(M.breaksOpen(map, 7) && !M.breaksOpen(map, 6) && !M.breaksOpen(map, 1));
});

test('frost fog weakens towers near it', () => {
  const heat = (fog) => {
    const s = still();
    const t = M.build(s, 'brazier', 6, 3);
    const e = M.addIce(s, 'block', 0, nearest(s, t), 1);
    if (fog) M.addIce(s, 'fog', 0, nearest(s, t), 1);
    run(s, 0.5);
    return e.full - e.mass;
  };
  assert.ok(Math.abs(heat(true) / heat(false) - (1 - M.CHILL)) < 1e-6);
});

test('a glacier core mends ice around it, but not itself', () => {
  const s = still();
  const e = M.addIce(s, 'block', 0, 100, 1);
  const core = M.addIce(s, 'core', 0, 100, 1);
  e.mass *= 0.5;
  core.mass *= 0.5;
  run(s, 1);
  assert.ok(e.mass > e.full * 0.55);
  assert.strictEqual(core.mass, core.full * 0.5);
});

test('hail flies straight to the fire', () => {
  const s = still();
  const e = M.addIce(s, 'hail', 0, 0, 1);
  const path = M.pathOf(s, e);
  assert.strictEqual(path.pts.length, 2);
  const events = run(s, path.length / M.ICE.hail.speed + 1);
  assert.ok(events.some((ev) => ev.type === 'bite'));
});

test('wind alone cannot hold ice for ever', () => {
  const s = still();
  for (const c of [3, 4, 5, 6]) { const t = M.build(s, 'wind', c, 3); M.upgrade(s, t); M.upgrade(s, t, 0); }
  M.addIce(s, 'crystal', 0, 0, 1);
  run(s, 180);
  assert.strictEqual(s.ice.length, 0);
});

test('the next wave can be called early, for heat, once all ice is on the channel', () => {
  const s = M.create(0);
  M.callWave(s);
  assert.strictEqual(M.callWave(s), false);
  while (s.queue.length) run(s, 0.5);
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
  const spots = [[6, 3], [5, 4], [3, 3], [4, 6]].filter(([c, r]) => !M.blocked(s, c, r));
  assert.ok(M.build(s, 'brazier', ...spots[0]));
  M.callWave(s);
  run(s, 7);
  const copy = JSON.parse(JSON.stringify(s));
  run(s, 10);
  run(copy, 10);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(copy)), JSON.parse(JSON.stringify(s)));
});

test('endless waves stay valid and keep getting heavier', () => {
  for (let map = 0; map < M.LEVELS.length; map++) {
    for (let n = 1; n <= 60; n++) {
      const groups = M.waveGroups(map, n);
      assert.ok(groups.length);
      for (const g of groups) assert.ok(M.ICE[g.kind] && g.count > 0 && g.gap > 0 && g.start >= 0, `${map} wave ${n}`);
      assert.ok(M.waveMass(map, n + 1) > M.waveMass(map, n));
    }
  }
});

test('stars', () => {
  assert.deepStrictEqual([10, 9, 6, 5, 1, 0].map((f) => M.stars(f)), [3, 2, 2, 1, 1, 0]);
});

test('every level can be won', () => {
  M.LEVELS.forEach((level, map) => {
    const s = play(map, [...WINNING[map]].map((k) => KINDS[k]));
    assert.strictEqual(s.phase, 'won', `${level.name}: wave ${s.wave}`);
  });
});

test('after the first region one kind of tower alone never gives three stars', () => {
  M.LEVELS.forEach((level, map) => {
    if (!level.region) return;
    for (const kind of ['brazier', 'lens', 'steam']) {
      if (M.forbidden(M.create(map), kind)) continue;
      const s = play(map, [kind, 'up0', 'up1']);
      assert.ok(s.phase === 'over' || M.stars(s.fire, M.fireMax(s)) < 3, `${level.name} with ${kind} only`);
    }
  });
});

test('the last wave is won, endless goes on', () => {
  const s = still();
  s.wave = M.lastWave(s);
  s.queue = [];
  run(s, 1);
  assert.strictEqual(s.phase, 'won');
  assert.strictEqual(M.canCall(s), false);
  assert.ok(M.goEndless(s));
  assert.ok(M.callWave(s));
  assert.strictEqual(s.wave, M.lastWave(s) + 1);
});
