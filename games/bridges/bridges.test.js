const assert = require('node:assert');
const { test } = require('node:test');
const B = require('./bridges.js');

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 1 - 3 - 2 in a row, with a 2 under the middle: a small known puzzle.
//   1 . 3 . 2
//   . . . . .
//   . . 2 . .
const SMALL = { n: 5, islands: [{ r: 0, c: 0, v: 1 }, { r: 0, c: 2, v: 3 }, { r: 0, c: 4, v: 2 }, { r: 2, c: 2, v: 2 }] };

test('analyze finds neighbour links and crossings', () => {
  const P = B.analyze(SMALL);
  assert.strictEqual(P.edges.length, 3);
  const pairs = P.edges.map((E) => `${E.a}-${E.b}`).sort();
  assert.deepStrictEqual(pairs, ['0-1', '1-2', '1-3']);
  // A plus shape: the horizontal link crosses the vertical one.
  const plus = B.analyze({ n: 5, islands: [{ r: 2, c: 0, v: 1 }, { r: 2, c: 4, v: 1 }, { r: 0, c: 2, v: 1 }, { r: 4, c: 2, v: 1 }] });
  assert.strictEqual(plus.edges.length, 2);
  assert.deepStrictEqual(plus.edges[0].cross, [1]);
  assert.deepStrictEqual(plus.edges[1].cross, [0]);
});

test('isSolved checks counts, crossings and connection', () => {
  const P = B.analyze(SMALL);
  const idx = (a, b) => P.edges.findIndex((E) => E.a === a && E.b === b);
  const sol = new Array(3).fill(0);
  sol[idx(0, 1)] = 1;
  sol[idx(1, 2)] = 0;
  sol[idx(1, 3)] = 2;
  assert.strictEqual(B.isSolved(P, sol), false); // island 2 has none
  // Counts right but split into two groups.
  const split = B.analyze({ n: 5, islands: [{ r: 0, c: 0, v: 1 }, { r: 0, c: 2, v: 1 }, { r: 2, c: 0, v: 1 }, { r: 2, c: 2, v: 1 }] });
  const b = split.edges.map((E) => (split.islands[E.a].r === split.islands[E.b].r ? 1 : 0));
  assert.deepStrictEqual(B.degrees(split, b), [1, 1, 1, 1]);
  assert.strictEqual(B.isSolved(split, b), false);
  // Crossing bridges are never a solution.
  const plus = B.analyze({ n: 5, islands: [{ r: 2, c: 0, v: 1 }, { r: 2, c: 4, v: 1 }, { r: 0, c: 2, v: 1 }, { r: 4, c: 2, v: 1 }] });
  assert.strictEqual(B.isSolved(plus, [1, 1]), false);
});

test('solver solves a small puzzle and counts solutions', () => {
  const p = { n: 5, islands: [{ r: 0, c: 0, v: 1 }, { r: 0, c: 2, v: 2 }, { r: 0, c: 4, v: 1 }] };
  const P = B.analyze(p);
  const res = B.deduce(P);
  assert.ok(res.solved);
  assert.deepStrictEqual(Array.from(res.lo), [1, 1]);
  assert.strictEqual(B.countSolutions(P), 1);
  // A square of 2s has two solutions (double bridges on either pair of sides
  // would split it, so: all four single... plus none else) — check a truly
  // ambiguous one: four islands of 3 in a square.
  const sq = B.analyze({ n: 5, islands: [{ r: 0, c: 0, v: 3 }, { r: 0, c: 2, v: 3 }, { r: 2, c: 0, v: 3 }, { r: 2, c: 2, v: 3 }] });
  assert.strictEqual(B.countSolutions(sq), 2);
  assert.strictEqual(B.deduce(sq, { trial: true }).solved, false);
});

test('cycleValue goes 0, 1, 2, 0 and refuses crossings', () => {
  const plus = B.analyze({ n: 5, islands: [{ r: 2, c: 0, v: 1 }, { r: 2, c: 4, v: 1 }, { r: 0, c: 2, v: 1 }, { r: 4, c: 2, v: 1 }] });
  const b = [0, 0];
  assert.strictEqual(B.cycleValue(plus, b, 0), 1);
  b[0] = 1;
  assert.strictEqual(B.cycleValue(plus, b, 0), 2);
  b[0] = 2;
  assert.strictEqual(B.cycleValue(plus, b, 0), 0);
  assert.strictEqual(B.cycleValue(plus, b, 1), null);
  assert.deepStrictEqual(B.blockedBy(plus, b, 1), [0]);
});

test('generator is deterministic for a seed', () => {
  for (const level of B.LEVEL_IDS) {
    const a = B.generate(level, seeded(42));
    const b = B.generate(level, seeded(42));
    assert.deepStrictEqual(a, b);
    assert.notDeepStrictEqual(a, B.generate(level, seeded(43)));
  }
});

test('generated puzzles are valid, unique and the right size', () => {
  for (const level of B.LEVEL_IDS) {
    const L = B.LEVELS[level];
    for (let s = 1; s <= 8; s++) {
      const p = B.generate(level, seeded(s * 101 + level.length));
      assert.strictEqual(p.n, L.n);
      assert.strictEqual(p.level, level);
      assert.ok(p.islands.length >= L.islands[0] && p.islands.length <= L.islands[1]);
      assert.ok(p.islands.every((i) => i.v >= 1 && i.v <= 8));
      const P = B.analyze(p);
      assert.ok(B.isSolved(P, p.solution), `${level} ${s} solution valid`);
      assert.strictEqual(B.countSolutions(P, 2), 1, `${level} ${s} unique`);
      assert.ok(B.validPuzzle(p));
      // No two islands side by side: every bridge has room to show.
      for (const E of P.edges) {
        const a = P.islands[E.a];
        const b = P.islands[E.b];
        assert.ok(Math.abs(a.r - b.r) + Math.abs(a.c - b.c) >= 2);
      }
    }
  }
});

test('generation is fast', () => {
  for (const level of B.LEVEL_IDS) {
    const t = Date.now();
    B.generate(level, seeded(7));
    assert.ok(Date.now() - t < 1000, `${level} took ${Date.now() - t} ms`);
  }
});

test('hints lead to the solution', () => {
  const p = B.generate('medium', seeded(5));
  const P = B.analyze(p);
  const b = new Array(P.edges.length).fill(0);
  // A wrong bridge is pointed out first.
  const wrong = p.solution.findIndex((x) => x < 2);
  b[wrong] = p.solution[wrong] + 1;
  let h = B.hint(P, p.solution, b);
  assert.strictEqual(h.kind, 'wrong');
  assert.strictEqual(h.e, wrong);
  b[wrong] = p.solution[wrong];
  for (const e of b.keys()) b[e] = 0;
  let steps = 0;
  while ((h = B.hint(P, p.solution, b))) {
    assert.strictEqual(h.kind, 'add');
    assert.ok(h.value > b[h.e]);
    b[h.e] = h.value;
    assert.ok(++steps <= P.edges.length);
  }
  assert.ok(B.isSolved(P, b));
});

test('validPuzzle rejects broken saves', () => {
  const p = B.generate('easy', seeded(9));
  assert.ok(B.validPuzzle(p));
  assert.strictEqual(B.validPuzzle(null), null);
  assert.strictEqual(B.validPuzzle({ ...p, solution: p.solution.slice(1) }), null);
  assert.strictEqual(B.validPuzzle({ ...p, islands: p.islands.map((s, i) => (i ? s : { ...s, v: s.v + 1 })) }), null);
  assert.strictEqual(B.validPuzzle({ ...p, islands: [...p.islands, { ...p.islands[0] }] }), null);
});

test('countSolutions gives up past its budget', () => {
  const sq = B.analyze({ n: 5, islands: [{ r: 0, c: 0, v: 3 }, { r: 0, c: 2, v: 3 }, { r: 2, c: 0, v: 3 }, { r: 2, c: 2, v: 3 }] });
  assert.strictEqual(B.countSolutions(sq, 2, 1), -1);
  assert.strictEqual(B.countSolutions(sq, 2, 1000), 2);
});

test('Medium and Hard puzzles need look-ahead, Hard several times', () => {
  let medium = 0;
  let hard = 0;
  const N = 12;
  for (let s = 1; s <= N; s++) {
    const pm = B.analyze(B.generate('medium', seeded(s * 31)));
    if (!B.deduce(pm).solved) medium++;
    const ph = B.analyze(B.generate('hard', seeded(s * 37)));
    const res = B.deduce(ph, { trial: true });
    assert.ok(res.solved);
    if (res.trials >= 2) hard++;
    // Easy stays solvable by the basic rules alone.
    assert.ok(B.deduce(B.analyze(B.generate('easy', seeded(s)))).solved);
  }
  assert.ok(medium >= N - 1, `medium needing look-ahead: ${medium}/${N}`);
  assert.ok(hard >= N - 2, `hard needing two or more: ${hard}/${N}`);
});

test('validHistory keeps only steps that undo cleanly', () => {
  const p = B.generate('easy', seeded(9));
  const P = B.analyze(p);
  const b = new Array(P.edges.length).fill(0);
  b[0] = 1;
  const h = [{ e: 0, from: 0, to: 1 }];
  assert.deepStrictEqual(B.validHistory(P, h, b), h);
  // A wrong `to`, bad values or an index out of range drop the step and all before it.
  assert.deepStrictEqual(B.validHistory(P, [{ e: 0, from: 0, to: 2 }], b), []);
  assert.deepStrictEqual(B.validHistory(P, [{ e: 0, from: 5, to: 1 }], b), []);
  assert.deepStrictEqual(B.validHistory(P, [{ e: 0, from: 0, to: 1 }, { e: 99, from: 0, to: 1 }], b), []);
  assert.deepStrictEqual(B.validHistory(P, [{ e: 1, from: 0, to: 1 }, ...h], b), h);
  // A restart: the board must be empty after it, and the saved board valid.
  const empty = b.map(() => 0);
  const clear = [...h, { clear: b.slice() }];
  assert.deepStrictEqual(B.validHistory(P, clear, empty), clear);
  assert.deepStrictEqual(B.validHistory(P, [{ clear: b.slice() }], b), []);
  assert.deepStrictEqual(B.validHistory(P, [{ clear: [7] }], empty), []);
  assert.deepStrictEqual(B.validHistory(P, 'junk', b), []);
  // Hint steps keep their flag; unknown fields are dropped.
  assert.deepStrictEqual(B.validHistory(P, [{ e: 0, from: 0, to: 1, hint: true, x: 1 }], b), [{ e: 0, from: 0, to: 1, hint: true }]);
});

test('describeChange tells a screen reader what happened', () => {
  const P = B.analyze({ n: 5, islands: [{ r: 0, c: 0, v: 1 }, { r: 0, c: 2, v: 2 }, { r: 0, c: 4, v: 1 }] });
  assert.strictEqual(B.describeChange(P, [1, 0], 0),
    'Bridge between 1 (row 1, column 1) and 2 (row 1, column 3): 1 bridge. Island 1 complete.');
  assert.match(B.describeChange(P, [2, 0], 0), /2 bridges\. Island 1 has too many\. Island 2 complete\./);
  assert.match(B.describeChange(P, [0, 0], 0), /: none\.$/);
});
