const assert = require('node:assert');
const { test } = require('node:test');
const S = require('./sudoku.js');

// Small deterministic generator so failures are reproducible.
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('candidates respect row, column and box', () => {
  const g = S.empty(9);
  g[0][0] = 1; // same box as (1,1)
  g[0][5] = 2; // same row as (0,8)
  g[7][1] = 3; // same column as (0,1)
  const cands = S.candidates(g, 1, 1);
  assert.ok(!cands.includes(1), 'box value excluded');
  assert.ok(!cands.includes(3), 'column value excluded');
  assert.ok(cands.includes(2), 'other values allowed');
  assert.deepStrictEqual(S.candidates(g, 0, 8).includes(2), false, 'row value excluded');
});

test('conflicts flags repeats in row, column and box only', () => {
  const g = S.empty(4);
  g[0][0] = 1;
  g[0][3] = 1; // same row
  g[2][0] = 2;
  g[3][1] = 2; // same 2x2 box as (2,0), not in its row or column
  g[1][2] = 4;
  g[2][3] = 4; // same row/col? (1,2) and (2,3) share neither: no conflict
  const bad = S.conflicts(g);
  assert.strictEqual(bad[0][0], true);
  assert.strictEqual(bad[0][3], true);
  assert.strictEqual(bad[2][0], true);
  assert.strictEqual(bad[3][1], true);
  assert.strictEqual(bad[1][2], false);
  assert.strictEqual(bad[2][3], false);
});

for (const n of [4, 6, 9]) {
  test(`generate makes a valid full ${n}x${n} grid`, () => {
    const g = S.generate(n, seeded(n));
    assert.ok(S.isSolved(g));
    for (const v of g.flat()) assert.ok(v >= 1 && v <= n);
  });

  for (const difficulty of ['easy', 'medium', 'hard']) {
    test(`makePuzzle ${n}x${n} ${difficulty} has a unique solution`, () => {
      const { puzzle, solution, clues } = S.makePuzzle(n, difficulty, seeded(n * 31 + difficulty.length));
      assert.strictEqual(S.countSolutions(S.clone(puzzle), 2), 1);
      assert.ok(S.isSolved(solution));
      assert.ok(clues <= S.CLUES[n][difficulty] + (n === 9 ? 3 : 0), `clues=${clues}`);
      assert.strictEqual(puzzle.flat().filter((v) => v !== 0).length, clues);
      puzzle.forEach((row, r) => row.forEach((v, c) => {
        if (v) assert.strictEqual(v, solution[r][c]);
      }));
      assert.ok(!S.conflicts(puzzle).flat().some(Boolean));
    });
  }
}

test('harder difficulty leaves fewer clues', () => {
  const clues = (d) => S.makePuzzle(9, d, seeded(7)).clues;
  assert.ok(clues('easy') > clues('medium'));
  assert.ok(clues('medium') > clues('hard'));
});

test('isSolved rejects empty and conflicting grids', () => {
  const full = S.generate(4, seeded(1));
  assert.ok(S.isSolved(full));
  const holey = S.clone(full);
  holey[0][0] = 0;
  assert.strictEqual(S.isSolved(holey), false);
  const wrong = S.clone(full);
  wrong[0][0] = wrong[0][1];
  assert.strictEqual(S.isSolved(wrong), false);
});

console.log('sudoku tests done');
