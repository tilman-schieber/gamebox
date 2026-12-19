const assert = require('node:assert');
const { test } = require('node:test');
const B = require('./beams.js');
const G = require('../shared/gamebox.js');

const empty = (p) => new Array(p.n * p.n).fill('');
const withMirrors = (p, list) => {
  const placed = empty(p);
  for (const [i, m] of list) placed[i] = m;
  return placed;
};

// 4 × 4, red emitter on the left of row 0 shooting right; a red crystal at
// (2, 2); a red socket below column 2. One '\' at (0, 2) turns the beam down
// through the crystal and out at the bottom.
const small = {
  n: 4,
  board: '....' + '....' + '..0.' + '....',
  emitters: [{ slot: [1, 0], color: 0 }],
  receivers: [{ slot: [5, 3], color: 0 }],
  supply: 2, par: 1, solution: [[2, '\\']],
};

test('mirrors reflect beams the right way', () => {
  assert.deepStrictEqual(B.REFLECT['/'], [1, 0, 3, 2]);
  assert.deepStrictEqual(B.REFLECT['\\'], [3, 2, 1, 0]);
  assert.strictEqual(B.cycle(''), '/');
  assert.strictEqual(B.cycle('/'), '\\');
  assert.strictEqual(B.cycle('\\'), '');
});

test('a beam with no mirrors runs straight through and leaves the grid', () => {
  const t = B.trace(small, empty(small));
  assert.strictEqual(t.beams[0].end, 'exit');
  assert.deepStrictEqual(t.beams[0].points, [[1, 0], [1, 5]]);
  const ev = B.evaluate(small, empty(small));
  assert.strictEqual(ev.lit, 0);
  assert.strictEqual(ev.solved, false);
});

test('the right mirror solves the small puzzle', () => {
  const ev = B.evaluate(small, withMirrors(small, [[2, '\\']]));
  assert.strictEqual(ev.status.get('c10'), 'lit');
  assert.strictEqual(ev.status.get('r5,3'), 'lit');
  assert.strictEqual(ev.solved, true);
  // The other mirror sends the beam up and out: nothing lit.
  assert.strictEqual(B.evaluate(small, withMirrors(small, [[2, '/']])).solved, false);
});

test('walls stop beams and fixed mirrors turn them', () => {
  const p = { ...small, board: '..#.' + '....' + '..0.' + '....' };
  const t = B.trace(p, empty(p));
  assert.strictEqual(t.beams[0].end, 'wall');
  assert.deepStrictEqual(t.beams[0].points.at(-1), [1, 2.5]);
  const q = { ...small, board: '..\\.' + '....' + '..0.' + '....' };
  assert.strictEqual(B.evaluate(q, empty(q)).solved, true);
  assert.strictEqual(B.placeable(q, 2), false);
  assert.strictEqual(B.placeable(q, 10), false);
  assert.strictEqual(B.placeable(q, 0), true);
});

test('a beam of another colour turns a target into an error', () => {
  const p = {
    ...small,
    emitters: [{ slot: [1, 0], color: 0 }, { slot: [3, 0], color: 1 }],
    receivers: [{ slot: [5, 3], color: 0 }],
  };
  // The yellow beam on row 2 runs straight through the red crystal.
  const ev = B.evaluate(p, withMirrors(p, [[2, '\\']]));
  assert.strictEqual(ev.status.get('c10'), 'error');
  assert.strictEqual(ev.solved, false);
  // Turning the yellow beam away before the crystal fixes it.
  const ok = B.evaluate(p, withMirrors(p, [[2, '\\'], [9, '/']]));
  assert.strictEqual(ok.status.get('c10'), 'lit');
  assert.strictEqual(ok.solved, true);
});

test('the solver finds the fewest mirrors', () => {
  const r = B.minimal(small, 4);
  assert.strictEqual(r.count, 1);
  assert.deepStrictEqual(r.mirrors, [[2, '\\']]);
  assert.strictEqual(B.solve(small, { budget: 0 }), null);
  // Forced mirrors are kept and counted.
  const f = B.solve(small, { budget: 2, forced: new Map([[15, '/']]) });
  assert.ok(f);
  assert.strictEqual(f.count, 2);
});

test('generation is deterministic for a seed', () => {
  for (const level of B.LEVEL_IDS) {
    const a = B.generate(level, G.rng(1234));
    const b = B.generate(level, G.rng(1234));
    assert.deepStrictEqual(a, b);
  }
  const d1 = B.daily(G.rng(G.dailySeed('beams', '2026-12-19')));
  const d2 = B.daily(G.rng(G.dailySeed('beams', '2026-12-19')));
  assert.deepStrictEqual(d1, d2);
  assert.strictEqual(d1.n, 8);
});

test('generated puzzles are solvable within supply, at par, and fit their level', () => {
  for (const level of B.LEVEL_IDS) {
    const cfg = B.LEVELS[level];
    for (let s = 1; s <= 12; s++) {
      const p = B.generate(level, G.rng(s * 101 + level.length));
      assert.ok(B.validPuzzle(p), `${level} ${s} valid`);
      assert.strictEqual(p.n, cfg.n);
      assert.ok(p.emitters.length >= cfg.colors[0] && p.emitters.length <= cfg.colors[1]);
      assert.strictEqual(p.supply, p.par + cfg.slack);
      assert.ok(p.par >= cfg.minPar && p.par <= cfg.maxPar, `${level} ${s} par ${p.par}`);
      assert.strictEqual(p.solution.length, p.par);
      assert.ok(B.evaluate(p, withMirrors(p, p.solution)).solved, `${level} ${s} solution works`);
      assert.strictEqual(B.evaluate(p, empty(p)).solved, false);
      assert.strictEqual(B.evaluate(p, empty(p)).errors, 0, `${level} ${s} no wrong-colour hit on an empty board`);
      assert.ok(p.solution.every(([i]) => B.placeable(p, i)));
      if (level === 'hard') assert.ok(/[/\\]/.test(p.board), 'hard has fixed mirrors');
    }
  }
});

test('hints lead to a solution, fixing wrong mirrors first', () => {
  const p = B.generate('medium', G.rng(77));
  let placed = empty(p);
  // Put a mirror somewhere useless first.
  const junk = [...p.board].findIndex((ch, i) => ch === '.' && !p.solution.some(([j]) => j === i));
  placed[junk] = '/';
  for (let k = 0; k < p.supply + 3 && !B.evaluate(p, placed).solved; k++) {
    const h = B.hint(p, placed);
    assert.ok(h);
    placed = placed.slice();
    placed[h.cell] = h.mirror;
    assert.ok(B.countPlaced(placed) <= p.supply);
  }
  assert.ok(B.evaluate(p, placed).solved);
});

test('following hints after a useless mirror still ends on par', () => {
  for (const level of B.LEVEL_IDS) {
    for (let s = 1; s <= 6; s++) {
      const p = B.generate(level, G.rng(s * 31 + 5));
      let placed = empty(p);
      // A mirror off every beam's path (with no mirrors placed) and off the solution.
      const reached = new Set();
      for (const b of B.trace(p, placed).beams) for (const [R, C] of b.points) reached.add(B.cellOf(p.n, R, C));
      const junk = [...p.board].findIndex((ch, i) => ch === '.' && !reached.has(i) && !p.solution.some(([j]) => j === i));
      placed[junk] = '/';
      for (let k = 0; k < p.supply + 4 && !B.evaluate(p, placed).solved; k++) {
        const h = B.hint(p, placed);
        assert.ok(h, `${level} ${s} hint ${k}`);
        placed = placed.slice();
        placed[h.cell] = h.mirror;
      }
      assert.ok(B.evaluate(p, placed).solved, `${level} ${s} solved`);
      assert.ok(B.countPlaced(placed) <= p.par, `${level} ${s}: ${B.countPlaced(placed)} mirrors, par ${p.par}`);
    }
  }
});

test('the sliced generator gives the same puzzle as generate', () => {
  const a = B.generate('hard', G.rng(99));
  const g = B.generator('hard', G.rng(99));
  let r;
  let slices = 0;
  while ((r = g.step(2)) === undefined) slices++;
  assert.deepStrictEqual(r, a);
  assert.strictEqual(g.step(2), r);
});

test('easy puzzles need at least three mirrors', () => {
  for (let s = 1; s <= 30; s++) assert.ok(B.generate('easy', G.rng(s)).par >= 3);
});

test('validPuzzle rejects junk', () => {
  assert.strictEqual(B.validPuzzle(null), null);
  assert.strictEqual(B.validPuzzle({ n: 4, board: 'xx' }), null);
  assert.ok(B.validPuzzle(small));
});
