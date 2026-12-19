const assert = require('node:assert');
const { test } = require('node:test');
const L = require('./lanterns.js');

const { WHITE: o, WALL: X, EMPTY, LANTERN, DOT } = L;

// 4 x 4:      . 1 . .
//             . . . X
//             X . 2 .
//             . . . .
const tiny = {
  n: 4,
  level: 'easy',
  cells: [
    o, 1, o, o,
    o, o, o, X,
    X, o, 2, o,
    o, o, o, o,
  ],
};

function marksFrom(puzzle, lamps) {
  const m = new Array(puzzle.n * puzzle.n).fill(EMPTY);
  for (const i of lamps) m[i] = LANTERN;
  return m;
}

test('check lights rows and columns up to walls', () => {
  const r = L.check(tiny, marksFrom(tiny, [4]));
  // Lantern at row 1, col 0 lights row 1 up to the wall and column 0 up to the wall.
  for (const i of [4, 5, 6]) assert.ok(r.litH[i], `row ${i}`);
  for (const i of [0, 4]) assert.ok(r.litV[i], `col ${i}`);
  assert.ok(!r.litH[7] && !r.litV[8] && !r.litV[12]);
  assert.strictEqual(r.lanterns, 1);
  assert.strictEqual(r.solved, false);
});

test('check reports lanterns that see each other and wall counts', () => {
  const r = L.check(tiny, marksFrom(tiny, [0, 2, 6, 11]));
  assert.deepStrictEqual([...r.conflicts].sort((a, b) => a - b), [2, 6]);
  assert.strictEqual(r.walls[1], 'over');
  assert.strictEqual(r.walls[10], 'ok');
  const r2 = L.check(tiny, marksFrom(tiny, []));
  assert.strictEqual(r2.walls[1], 'under');
});

// Every lantern subset of the white cells that check() accepts.
function bruteForce(puzzle) {
  const whites = puzzle.cells.map((v, i) => (v === o ? i : -1)).filter((i) => i >= 0);
  const out = [];
  for (let mask = 0; mask < 1 << whites.length; mask++) {
    const lamps = whites.filter((_, k) => mask & (1 << k));
    if (L.check(puzzle, marksFrom(puzzle, lamps)).solved) out.push(lamps);
  }
  return out;
}

const key = (sols) => sols.map((s) => s.join(',')).sort();

test('solver finds exactly the solutions brute force finds', () => {
  assert.deepStrictEqual(key(L.solve(tiny, 100)), key(bruteForce(tiny)));
  // Random small boards with walls and numbers.
  const rand = L.rng(5);
  for (let k = 0; k < 40; k++) {
    const cells = Array.from({ length: 16 }, () => {
      const x = rand();
      return x < 0.7 ? o : x < 0.8 ? X : Math.floor(rand() * 3);
    });
    const p = { n: 4, level: 'easy', cells };
    const brute = bruteForce(p);
    assert.deepStrictEqual(key(L.solve(p, 1000)), key(brute), JSON.stringify(cells));
    for (const s of brute) assert.strictEqual(L.check(p, marksFrom(p, s)).unlit, 0);
  }
});

test('solver sees more than one solution on an open board', () => {
  const open = { n: 3, level: 'easy', cells: new Array(9).fill(o) };
  assert.strictEqual(L.solve(open, 2).length, 2);
  // Every found solution is valid.
  for (const s of L.solve(open, 10)) assert.ok(L.check(open, marksFrom(open, s)).solved);
});

test('a 0 wall rules out its neighbours; an impossible number has no solution', () => {
  const zero = { n: 3, level: 'easy', cells: [o, o, o, o, 0, o, o, o, o] };
  for (const s of L.solve(zero, 10)) for (const i of [1, 3, 5, 7]) assert.ok(!s.includes(i));
  const bad = { n: 3, level: 'easy', cells: [X, o, X, o, 4, o, X, 4, X] };
  assert.strictEqual(L.solve(bad, 2).length, 0);
});

test('generator is deterministic for a seed', () => {
  for (const level of ['easy', 'medium', 'hard']) {
    const a = L.generate(level, 1234);
    const b = L.generate(level, 1234);
    assert.deepStrictEqual(a, b);
    assert.strictEqual(a.n, L.LEVELS[level].n);
    assert.notDeepStrictEqual(L.generate(level, 99).cells, a.cells);
  }
});

test('generated puzzles have one solution, solvable by logic for their level', () => {
  for (const level of ['easy', 'medium', 'hard']) {
    for (let seed = 1; seed <= 8; seed++) {
      const p = L.generate(level, seed * 7919);
      const sols = L.solve(p, 2);
      assert.strictEqual(sols.length, 1, `${level} ${seed}`);
      const lamps = p.solution.map((b, i) => (b ? i : -1)).filter((i) => i >= 0);
      assert.deepStrictEqual(sols[0], lamps);
      assert.ok(L.check(p, marksFrom(p, lamps)).solved);
      assert.ok(L.solvableBy(p, L.LEVELS[level].depth));
      // Wall pattern is point-symmetric.
      const t = p.n * p.n;
      for (let i = 0; i < t; i++) assert.strictEqual(p.cells[i] === o, p.cells[t - 1 - i] === o);
      assert.ok(p.cells.some((v) => v >= 0), 'some numbers');
    }
  }
});

test('grade counts the depth-1 work; harder levels need more of it and few 0s', () => {
  // Easy puzzles need none.
  for (let seed = 1; seed <= 5; seed++) assert.deepStrictEqual(L.grade(L.generate('easy', seed)), { rounds: 0, steps: 0 });
  // An open board with no numbers cannot be solved by logic.
  assert.strictEqual(L.grade({ n: 3, level: 'easy', cells: new Array(9).fill(o) }), null);
  let hardSteps = 0;
  let medSteps = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const m = L.generate('medium', seed * 31);
    const h = L.generate('hard', seed * 31);
    const gm = L.grade(m);
    const gh = L.grade(h);
    assert.ok(gm.rounds >= 1 && gm.steps >= 1, `medium ${seed} needs depth 1`);
    assert.ok(gh.rounds >= 1, `hard ${seed} needs depth 1`);
    medSteps += gm.steps;
    hardSteps += gh.steps;
    assert.ok(m.cells.filter((v) => v === 0).length <= L.LEVELS.medium.zeros + 2);
  }
  assert.ok(hardSteps > medSteps * 1.5, `${hardSteps} vs ${medSteps}`);
  // Counting stops once enough is found.
  const p = L.generate('hard', 77);
  const g = L.grade(p, { rounds: 1, steps: 3 });
  assert.ok(g.rounds <= 1 && g.steps <= 3);
});

test('generation is quick', () => {
  const t0 = Date.now();
  for (let s = 0; s < 5; s++) L.generate('hard', 500 + s);
  assert.ok((Date.now() - t0) / 5 < 300);
});

test('cycle goes empty, lantern, dot, empty', () => {
  assert.strictEqual(L.cycle(EMPTY), LANTERN);
  assert.strictEqual(L.cycle(LANTERN), DOT);
  assert.strictEqual(L.cycle(DOT), EMPTY);
});

test('hint fixes mistakes first, then places lanterns until solved', () => {
  const p = L.generate('medium', 42);
  const marks = new Array(p.n * p.n).fill(EMPTY);
  const wrong = p.solution.findIndex((b, i) => !b && p.cells[i] === o);
  const missing = p.solution.findIndex((b) => b);
  marks[wrong] = LANTERN;
  marks[missing] = DOT;
  assert.deepStrictEqual(L.hint(p, marks), { i: wrong, mark: EMPTY, fix: true });
  marks[wrong] = EMPTY;
  assert.deepStrictEqual(L.hint(p, marks), { i: missing, mark: LANTERN, fix: true });
  marks[missing] = EMPTY;
  let steps = 0;
  for (let h = L.hint(p, marks); h; h = L.hint(p, marks)) {
    assert.strictEqual(h.fix, false);
    assert.ok(p.solution[h.i]);
    marks[h.i] = h.mark;
    assert.ok(++steps < 200);
  }
  assert.ok(L.check(p, marks).solved);
});

test('validPuzzle and validMarks accept saves and reject junk', () => {
  const p = L.generate('easy', 7);
  assert.deepStrictEqual(L.validPuzzle(JSON.parse(JSON.stringify(p))), p);
  assert.strictEqual(L.validPuzzle(null), null);
  assert.strictEqual(L.validPuzzle({ ...p, level: 'huge' }), null);
  assert.strictEqual(L.validPuzzle({ ...p, cells: p.cells.slice(1) }), null);
  assert.strictEqual(L.validPuzzle({ ...p, solution: p.solution.map(() => false) }), null);
  const marks = L.validMarks(p, p.cells.map((v) => (v === o ? DOT : LANTERN)));
  assert.ok(marks.every((m, i) => (p.cells[i] === o ? m === DOT : m === EMPTY)));
  assert.strictEqual(L.validMarks(p, [1, 2]), null);
});

test('validHistory keeps sound undo steps and rejects broken ones', () => {
  const p = L.generate('easy', 7);
  const white = p.cells.findIndex((v) => v === o);
  const wall = p.cells.findIndex((v) => v !== o);
  const board = p.cells.map(() => EMPTY);
  board[white] = LANTERN;
  const good = [{ i: white, prev: EMPTY }, { marks: board }, { i: white, prev: DOT }];
  assert.deepStrictEqual(L.validHistory(p, good), good);
  assert.deepStrictEqual(L.validHistory(p, []), []);
  for (const bad of [
    null, 'x', [null], [{}], [{ i: -1, prev: EMPTY }], [{ i: p.cells.length, prev: EMPTY }],
    [{ i: wall, prev: EMPTY }], [{ i: white, prev: 7 }], [{ i: '3', prev: EMPTY }],
    [{ marks: [1, 2] }], [{ marks: p.cells.map(() => 5) }], [{ marks: p.cells.map(() => LANTERN) }],
  ]) {
    assert.strictEqual(L.validHistory(p, bad), null, JSON.stringify(bad));
  }
});
