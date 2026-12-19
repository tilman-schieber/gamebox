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

const Gamebox = require('../shared/gamebox.js');

// Arto Inkala's well-known very hard puzzle: far beyond pairs and pointing.
const VERY_HARD = [
  '800000000', '003600000', '070090200', '050007000', '000045700',
  '000100030', '001000068', '008500010', '090000400',
];

test('logicSolve finishes a singles puzzle and reports level 1', () => {
  const { puzzle, solution } = S.makePuzzle(9, 'easy', seeded(11));
  const out = S.logicSolve(puzzle, 1);
  assert.ok(out.solved);
  assert.strictEqual(out.level, 1);
  assert.deepStrictEqual(out.grid, solution);
});

test('logicSolve does not change its input and stops without guessing', () => {
  const g = S.empty(9);
  const before = JSON.stringify(g);
  const out = S.logicSolve(g, 2);
  assert.strictEqual(out.solved, false);
  assert.strictEqual(JSON.stringify(g), before);
});

test('grade ranks puzzles by the technique they need', () => {
  for (const d of ['easy', 'medium']) {
    assert.strictEqual(S.grade(S.makePuzzle(9, d, seeded(5)).puzzle), 1, d);
  }
  const hard = S.makePuzzle(9, 'hard', seeded(5));
  assert.strictEqual(hard.level, 2);
  assert.strictEqual(S.grade(hard.puzzle), 2);
  assert.strictEqual(S.logicSolve(hard.puzzle, 1).solved, false, 'singles alone are not enough');
  assert.deepStrictEqual(S.logicSolve(hard.puzzle, 2).grid, hard.solution);
  // A puzzle beyond pairs and pointing grades 3.
  const tough = VERY_HARD.map((row) => [...row].map(Number));
  assert.strictEqual(S.grade(tough), 3);
});

test('9×9 hard puzzles need pairs or pointing across many seeds', () => {
  for (let s = 1; s <= 8; s++) {
    const p = S.makePuzzle(9, 'hard', seeded(100 + s));
    assert.strictEqual(S.grade(p.puzzle), 2, `seed ${s}`);
    assert.strictEqual(S.countSolutions(S.clone(p.puzzle), 2), 1);
  }
});

test('9×9 generation is fast', () => {
  for (const d of ['easy', 'medium', 'hard']) {
    const t = Date.now();
    for (let i = 0; i < 5; i++) S.makePuzzle(9, d, seeded(200 + i));
    assert.ok((Date.now() - t) / 5 < 300, `${d} took ${(Date.now() - t) / 5}ms on average`);
  }
});

test('three dailies a day: each difficulty has its own deterministic puzzle', () => {
  const key = '2026-12-19';
  const make = (d, k = key) => S.daily(Gamebox.rng(Gamebox.dailySeed('sudoku', k, d)), d);
  const puzzles = {};
  for (const d of S.DAILY_LEVELS) {
    const a = make(d);
    assert.deepStrictEqual(make(d).puzzle, a.puzzle, `${d} is the same every time`);
    assert.strictEqual(a.difficulty, d);
    assert.strictEqual(a.puzzle.length, 9);
    assert.strictEqual(S.countSolutions(S.clone(a.puzzle), 2), 1);
    puzzles[d] = a;
  }
  assert.deepStrictEqual(S.DAILY_LEVELS, ['easy', 'medium', 'hard']);
  assert.notDeepStrictEqual(puzzles.easy.puzzle, puzzles.medium.puzzle);
  assert.notDeepStrictEqual(puzzles.medium.puzzle, puzzles.hard.puzzle);
  assert.ok(puzzles.easy.clues > puzzles.medium.clues && puzzles.medium.clues > puzzles.hard.clues);
  assert.strictEqual(S.grade(puzzles.hard.puzzle), 2);
  assert.notDeepStrictEqual(make('hard', '2026-12-20').puzzle, puzzles.hard.puzzle, 'a new puzzle each day');
});

test('each daily difficulty is recorded once; the day counts once for the streak', () => {
  let st = Gamebox.emptyStats();
  const solve = (d, day, secs) => {
    st = Gamebox.applyResult(st, { mode: `daily-${d}`, won: true, value: secs, daily: day, variant: d }, day).stats;
  };
  solve('hard', '2026-12-18', 400);
  solve('easy', '2026-12-19', 120);
  solve('hard', '2026-12-19', 500);
  solve('hard', '2026-12-19', 300); // a replay of a recorded daily changes nothing
  assert.strictEqual(st.modes['daily-hard'].played, 2);
  assert.strictEqual(st.modes['daily-hard'].best, 400);
  assert.strictEqual(st.modes['daily-easy'].played, 1);
  assert.strictEqual(st.daily.won, 2, 'one win per day');
  assert.strictEqual(st.daily.streak, 2);
  assert.deepStrictEqual(Object.keys(st.daily.days['2026-12-19'].variants).sort(), ['easy', 'hard']);
});

test('mistakes lists entries that differ from the solution', () => {
  const { puzzle, solution } = S.makePuzzle(4, 'easy', seeded(3));
  const g = S.clone(puzzle);
  const empty = [];
  g.forEach((row, r) => row.forEach((v, c) => { if (!v) empty.push([r, c]); }));
  const [r1, c1] = empty[0];
  const [r2, c2] = empty[1];
  g[r1][c1] = solution[r1][c1];
  g[r2][c2] = (solution[r2][c2] % 4) + 1;
  assert.deepStrictEqual(S.mistakes(g, solution), [[r2, c2]]);
});

test('hint fixes a wrong entry first, then gives a forced cell', () => {
  const { puzzle, solution } = S.makePuzzle(9, 'easy', seeded(21));
  let h = S.hint(puzzle, solution);
  assert.ok(['naked', 'hidden'].includes(h.kind), h.kind);
  assert.strictEqual(h.v, solution[h.r][h.c]);
  assert.strictEqual(puzzle[h.r][h.c], 0);

  const g = S.clone(puzzle);
  const [r, c] = [h.r, h.c];
  g[r][c] = (solution[r][c] % 9) + 1;
  h = S.hint(g, solution);
  assert.deepStrictEqual([h.kind, h.r, h.c, h.v], ['wrong', r, c, solution[r][c]]);

  assert.strictEqual(S.hint(solution, solution), null);
});

test('repeated hints solve a hard puzzle', () => {
  const { puzzle, solution } = S.makePuzzle(9, 'hard', seeded(31));
  const g = S.clone(puzzle);
  for (let k = 0; k < 81; k++) {
    const h = S.hint(g, solution);
    if (!h) break;
    assert.strictEqual(h.v, solution[h.r][h.c]);
    g[h.r][h.c] = h.v;
  }
  assert.deepStrictEqual(g, solution);
});

console.log('sudoku tests done');
