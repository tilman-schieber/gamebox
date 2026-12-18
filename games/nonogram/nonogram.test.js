const assert = require('node:assert');
const { test } = require('node:test');
const N = require('./nonogram.js');
const PUZZLES = require('./puzzles.js');

// Small deterministic generator so failures are reproducible.
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const U = N.UNKNOWN;

test('lineClue and clues count runs of filled cells', () => {
  assert.deepStrictEqual(N.lineClue([0, 1, 1, 0, 1, 0, 0, 1, 1, 1]), [2, 1, 3]);
  assert.deepStrictEqual(N.lineClue([0, 0, 0]), []);
  assert.deepStrictEqual(N.lineClue([1, 1, 1]), [3]);
  // Crosses (2) count as empty.
  assert.deepStrictEqual(N.lineClue([1, 2, 1]), [1, 1]);
  const g = N.parse(['#.#', '###', '...']);
  assert.deepStrictEqual(N.clues(g), { rows: [[1, 1], [3], []], cols: [[2], [1], [2]] });
});

test('solveLine finds the overlap of all placements', () => {
  // Block of 4 in 6 cells: the middle two are certain.
  assert.deepStrictEqual(N.solveLine(Array(6).fill(U), [4]), [U, U, 1, 1, U, U]);
  // Exact fit.
  assert.deepStrictEqual(N.solveLine(Array(5).fill(U), [2, 2]), [1, 1, 0, 1, 1]);
  // Empty clue empties the line.
  assert.deepStrictEqual(N.solveLine([U, U, U], []), [0, 0, 0]);
  // Known cells narrow it down: a filled cell at the edge anchors the block.
  assert.deepStrictEqual(N.solveLine([1, U, U, U, U], [2]), [1, 1, 0, 0, 0]);
  // An empty cell splits the line so a 3 only fits on the right.
  assert.deepStrictEqual(N.solveLine([U, U, 0, U, U, U], [3]), [0, 0, 0, 1, 1, 1]);
  // Nothing can be said.
  assert.deepStrictEqual(N.solveLine(Array(5).fill(U), [1]), Array(5).fill(U));
});

test('solveLine agrees with brute force on random short lines', () => {
  const rng = seeded(7);
  for (let t = 0; t < 2000; t++) {
    const n = 1 + Math.floor(rng() * 8);
    const clue = N.lineClue(Array.from({ length: n }, () => (rng() < 0.5 ? 1 : 0)));
    const line = Array.from({ length: n }, () => [U, U, 0, 1][Math.floor(rng() * 4)]);
    // Every full line that fits both the clue and the known cells.
    const fits = [];
    for (let m = 0; m < 1 << n; m++) {
      const cand = Array.from({ length: n }, (_, i) => (m >> i) & 1);
      if (N.sameClue(N.lineClue(cand), clue) && line.every((v, i) => v === U || v === cand[i])) fits.push(cand);
    }
    const expected = fits.length
      ? line.map((_, i) => (fits.every((f) => f[i] === 1) ? 1 : fits.every((f) => f[i] === 0) ? 0 : U))
      : null;
    assert.deepStrictEqual(N.solveLine(line, clue), expected, `line ${line} clue ${clue}`);
  }
});

test('solveLine reports contradictions', () => {
  assert.strictEqual(N.solveLine([1, 1, 1], [2]), null);
  assert.strictEqual(N.solveLine([U, 0, U], [2]), null);
  assert.strictEqual(N.solveLine([1, U, U], []), null);
});

test('solve completes a simple picture and stops on ambiguous ones', () => {
  const heart = N.parse(['.#.#.', '#####', '#####', '.###.', '..#..']);
  const { rows, cols } = N.clues(heart);
  const res = N.solve(rows, cols);
  assert.ok(res.solved);
  assert.deepStrictEqual(res.grid, heart);
  // A 2x2 diagonal has two solutions: line logic cannot decide any cell.
  const diag = N.clues(N.parse(['#.', '.#']));
  const amb = N.solve(diag.rows, diag.cols);
  assert.strictEqual(amb.solved, false);
  assert.ok(amb.grid.flat().every((v) => v === U));
  assert.strictEqual(N.isLineSolvable(N.parse(['#.', '.#'])), false);
});

test('isSolved accepts any board whose filled cells match the clues', () => {
  const sol = N.parse(['##.', '..#', '#.#']);
  const { rows, cols } = N.clues(sol);
  assert.ok(N.isSolved(sol, rows, cols));
  // Crosses on empty cells don't matter.
  const withCrosses = sol.map((row) => row.map((v) => (v ? 1 : 2)));
  assert.ok(N.isSolved(withCrosses, rows, cols));
  const wrong = N.parse(['##.', '..#', '#..']);
  assert.ok(!N.isSolved(wrong, rows, cols));
});

test('clueDone greys numbers placed at the ends of a line', () => {
  const X = N.CROSS;
  // Whole line matches: everything done, even without crosses.
  assert.deepStrictEqual(N.clueDone([1, 1, 0, 1, 0], [2, 1]), [true, true]);
  // First block closed by a cross: done. The rest is open.
  assert.deepStrictEqual(N.clueDone([1, 1, X, 0, 0, 0, 0], [2, 1, 1]), [true, false, false]);
  // A block touching blank cells could still grow: not done.
  assert.deepStrictEqual(N.clueDone([1, 1, 0, 0, 0, 0, 0], [2, 1, 1]), [false, false, false]);
  // From the right edge.
  assert.deepStrictEqual(N.clueDone([0, 0, 0, 0, X, 1, 1], [1, 2]), [false, true]);
  // Leading crosses are skipped; a wrong length stops the scan.
  assert.deepStrictEqual(N.clueDone([X, 1, X, 0, 0, 0], [2, 1]), [false, false]);
});

test('dragLine follows the locked axis in either direction', () => {
  assert.deepStrictEqual(N.dragLine(2, 1, 2, 4, 'row'), [[2, 1], [2, 2], [2, 3], [2, 4]]);
  assert.deepStrictEqual(N.dragLine(3, 2, 1, 2, 'col'), [[3, 2], [2, 2], [1, 2]]);
});

test('there are at least 8 built-in puzzles of each size, all well formed', () => {
  for (const n of [5, 10, 15]) {
    const list = PUZZLES.filter((p) => p.rows.length === n);
    assert.ok(list.length >= 8, `${list.length} puzzles of size ${n}`);
  }
  const names = new Set();
  for (const p of PUZZLES) {
    assert.ok(p.name && !names.has(p.name), `unique name ${p.name}`);
    names.add(p.name);
    for (const row of p.rows) assert.strictEqual(row.length, p.rows.length, `${p.name} is square`);
    const g = N.parse(p.rows);
    const { rows, cols } = N.clues(g);
    assert.ok(rows.every((cl) => cl.length) || cols.every((cl) => cl.length), `${p.name} is not empty`);
    for (const ch of new Set(p.rows.join('').replace(/[.#]/g, ''))) {
      assert.ok(p.palette && p.palette[ch], `${p.name} has a colour for '${ch}'`);
    }
  }
});

for (const p of PUZZLES) {
  test(`puzzle "${p.name}" solves uniquely by line logic`, () => {
    const g = N.parse(p.rows);
    const { rows, cols } = N.clues(g);
    const res = N.solve(rows, cols);
    assert.ok(res.solved, `${p.name}: line logic gets stuck`);
    assert.deepStrictEqual(res.grid, g);
  });
}

test('random puzzles are solvable by line logic and fairly dense', () => {
  const rng = seeded(42);
  for (const n of [5, 10, 15]) {
    for (let i = 0; i < 5; i++) {
      const g = N.randomPuzzle(n, rng);
      assert.ok(g, `generated a ${n}x${n} puzzle`);
      assert.strictEqual(g.length, n);
      assert.ok(N.isLineSolvable(g));
      const density = g.flat().reduce((a, b) => a + b, 0) / (n * n);
      assert.ok(density > 0.3 && density < 0.8, `density ${density}`);
    }
  }
});

const Gamebox = require('../shared/gamebox.js');

test('daily picture is the same for a date, 10×10 and line-solvable', () => {
  const make = (key) => N.daily(Gamebox.rng(Gamebox.dailySeed('nonogram', key)));
  const a = make('2026-12-18');
  assert.deepStrictEqual(a, make('2026-12-18'));
  assert.strictEqual(a.length, 10);
  assert.ok(N.isLineSolvable(a));
  assert.notDeepStrictEqual(make('2026-12-19'), a);
  for (let d = 1; d <= 28; d++) assert.ok(make(`2027-02-${String(d).padStart(2, '0')}`), `day ${d}`);
});

test('mistakes finds wrong fills and wrong crosses only', () => {
  const sol = N.parse(['#.', '.#']);
  const board = [[N.CROSS, N.FILLED], [0, N.CROSS]];
  assert.deepStrictEqual(N.mistakes(board, sol), [[0, 0], [0, 1], [1, 1]]);
  assert.deepStrictEqual(N.mistakes([[1, 0], [0, 0]], sol), []);
});

test('hint fixes a wrong cell first, then gives a line deduction', () => {
  const sol = N.parse(['#####', '#...#', '#...#', '#...#', '#####']);
  const blank = sol.map((row) => row.map(() => 0));
  const h = N.hint(blank, sol);
  assert.strictEqual(h.kind, 'line');
  assert.strictEqual(h.v, N.FILLED, 'a full row clue fills the cell');
  assert.strictEqual(sol[h.r][h.c], 1);

  const bad = blank.map((row) => row.slice());
  bad[2][2] = N.FILLED;
  assert.deepStrictEqual(N.hint(bad, sol), { r: 2, c: 2, v: N.CROSS, kind: 'wrong' });
});

test('repeated hints solve every built-in puzzle', () => {
  for (const p of PUZZLES) {
    const sol = N.parse(p.rows);
    const board = sol.map((row) => row.map(() => 0));
    const { rows, cols } = N.clues(sol);
    for (let k = 0; k < sol.length * sol.length && !N.isSolved(board, rows, cols); k++) {
      const h = N.hint(board, sol);
      assert.ok(h, p.name);
      assert.notStrictEqual(h.kind, 'wrong');
      board[h.r][h.c] = h.v;
    }
    assert.ok(N.isSolved(board, rows, cols), p.name);
  }
});
