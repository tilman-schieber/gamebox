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

test('isPeer covers row, column and box only', () => {
  assert.ok(S.isPeer(9, 4, 4, 4, 0), 'row');
  assert.ok(S.isPeer(9, 4, 4, 8, 4), 'column');
  assert.ok(S.isPeer(9, 4, 4, 3, 5), 'box');
  assert.ok(!S.isPeer(9, 4, 4, 0, 0));
  // 6x6 boxes are 2 rows by 3 columns.
  assert.ok(S.isPeer(6, 0, 0, 1, 2));
  assert.ok(!S.isPeer(6, 0, 0, 2, 1));
});

test('toggleNote adds sorted and removes, without changing the input', () => {
  const notes = S.emptyNotes(4);
  const a = S.toggleNote(notes, 1, 2, 3);
  const b = S.toggleNote(a, 1, 2, 1);
  assert.deepStrictEqual(b[1][2], [1, 3]);
  assert.deepStrictEqual(S.toggleNote(b, 1, 2, 3)[1][2], [1]);
  assert.deepStrictEqual(notes[1][2], [], 'input untouched');
  assert.deepStrictEqual(a[1][2], [3], 'input untouched');
});

test('placeValue clears the cell notes and removes the value from peer notes', () => {
  const grid = S.empty(9);
  let notes = S.emptyNotes(9);
  notes[4][4] = [2, 5];  // the target cell
  notes[4][0] = [5, 7];  // same row
  notes[8][4] = [5];     // same column
  notes[3][5] = [1, 5];  // same box
  notes[0][0] = [5, 6];  // not a peer
  const before = JSON.stringify({ grid, notes });

  const out = S.placeValue(grid, notes, 4, 4, 5);
  assert.strictEqual(out.grid[4][4], 5);
  assert.deepStrictEqual(out.notes[4][4], []);
  assert.deepStrictEqual(out.notes[4][0], [7]);
  assert.deepStrictEqual(out.notes[8][4], []);
  assert.deepStrictEqual(out.notes[3][5], [1]);
  assert.deepStrictEqual(out.notes[0][0], [5, 6]);
  assert.strictEqual(JSON.stringify({ grid, notes }), before, 'inputs untouched');
});

test('placeValue with 0 clears value and notes but leaves peers alone', () => {
  const grid = S.empty(4);
  grid[0][0] = 2;
  const notes = S.emptyNotes(4);
  notes[0][1] = [2];
  const out = S.placeValue(grid, notes, 0, 0, 0);
  assert.strictEqual(out.grid[0][0], 0);
  assert.deepStrictEqual(out.notes[0][0], []);
  assert.deepStrictEqual(out.notes[0][1], [2]);
});

test('countValues counts each number on the board', () => {
  const g = S.generate(4, seeded(3));
  g[0][0] = 0;
  const counts = S.countValues(g);
  assert.strictEqual(counts.length, 5);
  assert.strictEqual(counts.slice(1).reduce((a, b) => a + b), 15);
  assert.ok(counts.slice(1).every((k) => k === 4 || k === 3));
});

test('formatTime shows m:ss', () => {
  assert.strictEqual(S.formatTime(0), '0:00');
  assert.strictEqual(S.formatTime(9999), '0:09');
  assert.strictEqual(S.formatTime(754000), '12:34');
});

console.log('sudoku tests done');
