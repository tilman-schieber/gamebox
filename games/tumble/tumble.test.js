const assert = require('node:assert');
const { test } = require('node:test');
const T = require('./tumble.js');
const Gamebox = require('../shared/gamebox.js');

const { LEVELS } = T;
const tables = {};
const tableOf = (name) => (tables[name] = tables[name] || T.table(LEVELS[name]));

// Blocks never rise, so a colour needs blocks at least at heights per-1, per-2, ... 0
// to ever make its column. Boards failing that are dead ends for the reference search.
function canStack(cols, per) {
  const heights = {};
  cols.forEach((col) => col.forEach((v, h) => (heights[v] = heights[v] || []).push(h)));
  return Object.values(heights).every((hs) => hs.sort((a, b) => b - a).every((h, i) => i >= per || h >= per - 1 - i));
}

// Plain forward breadth-first search: the reference the table must agree with.
function bfsPar(cols, k) {
  const per = cols.reduce((n, c) => n + c.length, 0) / k;
  if (T.isSolved(cols, k)) return 0;
  const seen = new Set([T.key(cols)]);
  let frontier = [cols];
  for (let d = 1; frontier.length; d++) {
    const next = [];
    for (const s of frontier) {
      for (const [r, dir] of T.moves(s)) {
        const t = T.slide(s, r, dir);
        const key = T.key(t);
        if (seen.has(key)) continue;
        seen.add(key);
        if (T.isSolved(t, k)) return d;
        if (canStack(t, per)) next.push(t);
      }
    }
    frontier = next;
  }
  return -1;
}

function randomBoard(level, rng) {
  const blocks = [];
  for (let c = 1; c <= level.k; c++) for (let i = 0; i < level.per; i++) blocks.push(c);
  const cols = Array.from({ length: level.w }, () => []);
  for (const b of blocks) {
    let c;
    do c = Math.floor(rng() * level.w); while (cols[c].length >= level.h);
    cols[c].push(b);
  }
  return cols;
}

test('a slide wraps round and blocks fall into gaps', () => {
  // Row 1 slides right: the 2 lands on column 1, the 3 falls into empty column 3,
  // and the 4 that stood on the 3 drops into its place.
  const cols = [[1, 2], [1], [1, 3, 4], []];
  assert.deepStrictEqual(T.slide(cols, 1, 1), [[1], [1, 2], [1, 4], [3]]);
  // Wrapping: the last column's block comes back in on the left.
  assert.deepStrictEqual(T.slide([[1, 5], [1], [1], [1, 2]], 1, 1), [[1, 2], [1, 5], [1], [1]]);
  // Bottom row left: every column shifts its base; stacks above ride along.
  assert.deepStrictEqual(T.slide([[1, 2], [3], [4]], 0, -1), [[3, 2], [4], [1]]);
  // A block sliding over an empty column falls to the floor.
  assert.deepStrictEqual(T.slide([[1, 1, 2], [], []], 2, 1), [[1, 1], [2], []]);
});

test('slides that change nothing are not moves', () => {
  assert.strictEqual(T.slide([[1], [2]], 3, 1), null); // empty row
  assert.strictEqual(T.slide([[1], [1], [1]], 0, 1), null); // a full row of one colour
  assert.deepStrictEqual(T.moves([[1], [1], [1]]), []);
  assert.strictEqual(T.moves([[1, 2], [], []]).length, 4);
});

test('solved means one colour per column, each colour in one column', () => {
  assert.ok(T.isSolved([[1, 1], [], [2, 2]], 2));
  assert.ok(!T.isSolved([[1], [1], [2, 2]], 2));
  assert.ok(!T.isSolved([[1, 2], [1], [2]], 2));
});

test('canon is the same for turned, mirrored and recoloured copies', () => {
  const a = [[1, 2], [3], [], [2, 2, 1], [3, 1]];
  const turned = [a[3], a[4], a[0], a[1], a[2]];
  const mirrored = a.slice().reverse();
  const recoloured = a.map((c) => c.map((v) => [0, 3, 1, 2][v]));
  for (const b of [turned, mirrored, recoloured]) assert.strictEqual(T.canon(b), T.canon(a));
  assert.notStrictEqual(T.canon([[1, 2], [], []]), T.canon([[2, 1, 1], [], []]));
});

test('preds lists exactly the boards that slide into a board', () => {
  const L = LEVELS.medium;
  const rng = Gamebox.rng(5);
  for (let n = 0; n < 150; n++) {
    const s = randomBoard(L, rng);
    for (const [r, d] of T.moves(s)) {
      const t = T.slide(s, r, d);
      const ps = T.preds(t, r, d, L.h);
      assert.ok(ps.some((p) => T.key(p) === T.key(s)), 'the board itself is a predecessor');
      for (const p of ps) assert.strictEqual(T.key(T.slide(p, r, d)), T.key(t));
    }
  }
});

test('the table agrees with a forward search, solvable or not', () => {
  for (const name of ['easy', 'easy-pairs', 'medium']) {
    const L = LEVELS[name];
    const table = tableOf(name);
    const rng = Gamebox.rng(17);
    // Unsolvable medium boards make the reference search exhaust everything: keep those few.
    for (let n = 0; n < (name === 'medium' ? 25 : 150); n++) {
      const s = randomBoard(L, rng);
      const par = bfsPar(s, L.k);
      assert.strictEqual(T.par(table, s), par);
    }
    // Sampled from the table itself, so solvable boards are checked too.
    const keys = [...table.keys()];
    for (let n = 0; n < 40; n++) {
      const s = T.fromKey(keys[Math.floor(rng() * keys.length)]);
      assert.strictEqual(bfsPar(s, L.k), T.par(table, s));
    }
  }
});

test('hints follow a shortest solution to the end', () => {
  for (const name of Object.keys(LEVELS)) {
    const L = LEVELS[name];
    const table = tableOf(name);
    const rng = Gamebox.rng(99);
    for (let n = 0; n < 15; n++) {
      const { cols, par } = T.generate(table, L, rng);
      const path = T.solve(table, cols);
      assert.ok(path, 'solvable');
      assert.strictEqual(path.length, par);
      let s = cols;
      for (const [r, d] of path) s = T.slide(s, r, d);
      assert.ok(T.isSolved(s, L.k));
    }
  }
});

test('a stuck board has no hint', () => {
  const L = LEVELS.easy;
  const table = tableOf('easy');
  // Low and spread out: no colour has a block high enough to top a stack of three.
  const stuck = [[1, 2], [3, 1], [2, 3], [1, 2, 3]];
  assert.strictEqual(T.par(table, stuck), -1);
  assert.strictEqual(bfsPar(stuck, L.k), -1);
  assert.strictEqual(T.hint(table, stuck), null);
});

test('generated puzzles are valid, in their par range and seeded', () => {
  for (const name of Object.keys(LEVELS)) {
    const L = LEVELS[name];
    const table = tableOf(name);
    for (let seed = 1; seed <= 25; seed++) {
      const a = T.generate(table, L, Gamebox.rng(seed));
      const b = T.generate(table, L, Gamebox.rng(seed));
      assert.deepStrictEqual(a, b);
      assert.ok(T.validBoard(a.cols, L));
      assert.ok(a.par >= L.min && a.par <= L.max, `${name} par ${a.par}`);
      assert.strictEqual(T.doneColours(a.cols, L.per), 0);
    }
    assert.ok(T.candidates(table, L).length >= 80, `${name} has enough puzzles`);
  }
});

test('the daily is the same for everyone on a date', () => {
  const L = LEVELS[T.DAILY_LEVEL];
  const table = tableOf(T.DAILY_LEVEL);
  const day = (key) => T.generate(table, L, Gamebox.rng(Gamebox.dailySeed('tumble', key)));
  assert.deepStrictEqual(day('2026-12-19'), day('2026-12-19'));
  assert.notDeepStrictEqual(day('2026-12-19').cols, day('2026-12-20').cols);
});

test('the table builds in steps to the same result', () => {
  const b = T.tableBuilder(LEVELS.medium);
  let rounds = 0;
  while (!b.step(50)) rounds++;
  assert.ok(rounds > 10);
  assert.deepStrictEqual([...b.dist.entries()].sort(), [...tableOf('medium').entries()].sort());
});

test('validBoard rejects broken saves', () => {
  const L = LEVELS.easy;
  assert.ok(T.validBoard([[1, 1, 1], [2, 2, 2], [3, 3, 3], []], L));
  assert.ok(!T.validBoard([[1, 1, 1], [2, 2, 2], [3, 3], [3]].concat([[]]), L));
  assert.ok(!T.validBoard([[1, 1, 1], [2, 2, 2], [3, 3, 4], []], L));
  assert.ok(!T.validBoard([[1, 1, 1, 2, 2, 2], [], [3, 3, 3], []], L));
  assert.ok(!T.validBoard(null, L));
});

test('stars: three at par, fewer with spare moves', () => {
  assert.strictEqual(T.stars(6, 6), 3);
  assert.strictEqual(T.stars(8, 6), 2);
  assert.strictEqual(T.stars(9, 6), 1);
  assert.strictEqual(T.stars(14, 12), 2);
  assert.strictEqual(T.stars(17, 12), 1);
});

test('each level deals from its own shapes, easy from several', () => {
  for (const [name, shapes] of Object.entries(T.SHAPES)) {
    for (const s of shapes) assert.ok(LEVELS[s], s);
    const rng = Gamebox.rng(3);
    for (let i = 0; i < 20; i++) assert.ok(shapes.includes(T.pickShape(name, rng)));
  }
  const seen = new Set();
  const rng = Gamebox.rng(8);
  for (let i = 0; i < 60; i++) seen.add(T.pickShape('easy', rng));
  assert.strictEqual(seen.size, T.SHAPES.easy.length);
  const boards = T.SHAPES.easy.reduce((n, s) => n + T.candidates(tableOf(s), LEVELS[s]).length, 0);
  assert.ok(boards >= 400, `easy has ${boards} boards`);
});

test('dead moves are exactly the slides into unsolvable boards', () => {
  const L = LEVELS.easy;
  const table = tableOf('easy');
  const rng = Gamebox.rng(21);
  let some = 0;
  for (let n = 0; n < 30; n++) {
    const { cols } = T.generate(table, L, rng);
    const dead = T.deadMoves(table, cols).map(String);
    some += dead.length;
    for (const [r, d] of T.moves(cols)) {
      assert.strictEqual(dead.includes(String([r, d])), T.par(table, T.slide(cols, r, d)) < 0);
    }
    // A hint is never a dead move.
    assert.ok(!dead.includes(String(T.hint(table, cols))));
  }
  assert.ok(some > 0);
});

test('stepsBack finds the last board that can still be sorted', () => {
  const table = tableOf('easy');
  const { cols } = T.generate(table, LEVELS.easy, Gamebox.rng(4));
  assert.strictEqual(T.stepsBack(table, cols, []), 0);
  const [r, d] = T.deadMoves(table, cols)[0];
  const bad = T.slide(cols, r, d);
  const history = [{ cols, moves: 0 }];
  assert.strictEqual(T.stepsBack(table, bad, history), 1);
  const worse = T.slide(bad, ...T.moves(bad)[0]) || bad;
  assert.strictEqual(T.stepsBack(table, worse, [...history, { cols: bad, moves: 1 }]), 2);
  assert.strictEqual(T.stepsBack(table, bad, []), -1);
});

test('a packed table comes back the same, and stale or broken data is refused', () => {
  const L = LEVELS.medium;
  const table = tableOf('medium');
  const data = JSON.parse(JSON.stringify(T.packTable(table, L)));
  assert.deepStrictEqual([...T.unpackTable(data, L).entries()].sort(), [...table.entries()].sort());
  assert.strictEqual(T.unpackTable(data, LEVELS.hard), null);
  assert.strictEqual(T.unpackTable({ ...data, v: 'old' }, L), null);
  assert.strictEqual(T.unpackTable({ ...data, d: data.d.slice(0, -1) }, L), null);
  assert.strictEqual(T.unpackTable(null, L), null);
});
