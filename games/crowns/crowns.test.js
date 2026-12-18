const assert = require('node:assert');
const { test } = require('node:test');
const C = require('./crowns.js');

const { EMPTY, CROSS, CROWN } = C;

// A small generated puzzle, frozen. Solution columns per row: 2, 0, 3, 5, 1, 4.
const SMALL = {
  n: 6,
  regions: [
    2, 3, 3, 4, 4, 4,
    2, 3, 3, 4, 4, 4,
    2, 1, 1, 1, 4, 4,
    0, 0, 1, 4, 4, 4,
    0, 0, 0, 4, 5, 4,
    0, 0, 0, 4, 5, 4,
  ],
  solution: [2, 0, 3, 5, 1, 4],
};

function marksOf(n, sol) {
  const m = new Array(n * n).fill(EMPTY);
  sol.forEach((c, r) => { m[r * n + c] = CROWN; });
  return m;
}

function isValidSolution(n, regions, sol) {
  const cols = new Set(sol);
  const regs = new Set(sol.map((c, r) => regions[r * n + c]));
  if (cols.size !== n || regs.size !== n) return false;
  for (let r = 1; r < n; r++) if (Math.abs(sol[r] - sol[r - 1]) <= 1) return false;
  return true;
}

test('neighbors covers diagonals and stays on the board', () => {
  assert.deepStrictEqual(C.neighbors(3, 0).sort((a, b) => a - b), [1, 3, 4]);
  assert.strictEqual(C.neighbors(3, 4).length, 8);
  assert.strictEqual(C.neighbors(5, 24).length, 3);
});

test('units: rows, columns and regions each cover every cell once', () => {
  const us = C.units(SMALL.n, SMALL.regions);
  assert.strictEqual(us.length, 18);
  for (const type of ['row', 'col', 'region']) {
    const cells = us.filter((u) => u.type === type).flatMap((u) => u.cells).sort((a, b) => a - b);
    assert.deepStrictEqual(cells, [...Array(36).keys()]);
  }
});

test('cycle goes empty -> cross -> crown -> empty', () => {
  assert.strictEqual(C.cycle(EMPTY), CROSS);
  assert.strictEqual(C.cycle(CROSS), CROWN);
  assert.strictEqual(C.cycle(CROWN), EMPTY);
});

test('conflicts flag shared rows, columns, regions and touching crowns', () => {
  const { n, regions } = SMALL;
  const m = new Array(n * n).fill(EMPTY);
  m[0] = CROWN; m[5] = CROWN; // same row
  let c = C.conflicts(n, regions, m);
  assert.deepStrictEqual([...c.crowns].sort((a, b) => a - b), [0, 5]);
  for (let k = 0; k < 6; k++) assert.ok(c.cells.has(k));

  const d = new Array(n * n).fill(EMPTY);
  d[7] = CROWN; d[14] = CROWN; // diagonal touch, different row/col; regions 2 and 2 -> also region clash
  c = C.conflicts(n, regions, d);
  assert.strictEqual(c.crowns.size, 2);

  const e = new Array(n * n).fill(EMPTY);
  e[1] = CROWN; e[6] = CROWN; // touch diagonally, regions 3 and 2, different row and column
  c = C.conflicts(n, regions, e);
  assert.deepStrictEqual([...c.crowns].sort((a, b) => a - b), [1, 6]);
  assert.ok(!c.cells.has(0));

  const ok = new Array(n * n).fill(EMPTY);
  ok[1] = CROWN; ok[9] = CROWN;
  assert.strictEqual(C.conflicts(n, regions, ok).crowns.size, 0);
});

test('isSolved accepts the solution and rejects incomplete or broken boards', () => {
  const { n, regions, solution } = SMALL;
  assert.ok(isValidSolution(n, regions, solution));
  const m = marksOf(n, solution);
  assert.ok(C.isSolved(n, regions, m));
  m[0] = CROSS; // crosses do not matter
  assert.ok(C.isSolved(n, regions, m));
  const missing = marksOf(n, solution);
  missing[2] = EMPTY;
  assert.ok(!C.isSolved(n, regions, missing));
});

test('blocked greys out what a crown rules out', () => {
  const { n, regions } = SMALL;
  const m = new Array(n * n).fill(EMPTY);
  m[2] = CROWN;
  const b = C.blocked(n, regions, m);
  assert.ok(b[0] && b[5] && b[32] && b[9] && b[7] && b[8]); // row, column, neighbours, region
  assert.ok(!b[2] && !b[6] && !b[35]);
});

test('countSolutions and otherSolution on the hand-made puzzle', () => {
  const { n, regions, solution } = SMALL;
  const out = [];
  assert.strictEqual(C.countSolutions(n, regions, 5, out), 1);
  assert.deepStrictEqual(out, solution);
  assert.strictEqual(C.otherSolution(n, regions, solution), null);
});

test('a board with two solutions is detected', () => {
  // 4 x 4: rows as regions have two non-touching permutations (1,3,0,2) and (2,0,3,1).
  const n = 4;
  const regions = [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3];
  assert.strictEqual(C.countSolutions(n, regions, 5), 2);
  const other = C.otherSolution(n, regions, [1, 3, 0, 2]);
  assert.deepStrictEqual(other, [2, 0, 3, 1]);
  assert.ok(!C.solveLogically(n, regions).solved);
});

test('logic solver solves the hand-made puzzle to its solution', () => {
  const { n, regions, solution } = SMALL;
  const res = C.solveLogically(n, regions);
  assert.ok(res.solved);
  const crowns = C.crowns(res.cand);
  assert.deepStrictEqual(crowns, solution.map((c, r) => r * n + c));
});

test('generated puzzles are valid, unique and logic-solvable for many seeds and sizes', () => {
  for (const n of C.SIZES) {
    const count = n >= 9 ? 12 : 20;
    for (let s = 1; s <= count; s++) {
      const p = C.generate(n, s * 104729 + n);
      assert.strictEqual(p.regions.length, n * n);
      assert.deepStrictEqual([...new Set(p.regions)].sort((a, b) => a - b), [...Array(n).keys()]);
      assert.ok(isValidSolution(n, p.regions, p.solution), `valid solution n=${n} s=${s}`);
      assert.strictEqual(C.countSolutions(n, p.regions, 2), 1, `unique n=${n} s=${s}`);
      assert.ok(C.solveLogically(n, p.regions).solved, `logic n=${n} s=${s}`);
      // Every region is connected.
      for (let g = 0; g < n; g++) {
        const cells = p.regions.map((v, i) => (v === g ? i : -1)).filter((i) => i >= 0);
        const seen = new Set([cells[0]]);
        const q = [cells[0]];
        while (q.length) {
          const i = q.pop();
          for (const j of [i - n, i + n, i % n ? i - 1 : -1, i % n < n - 1 ? i + 1 : -1]) {
            if (j >= 0 && j < n * n && p.regions[j] === g && !seen.has(j)) { seen.add(j); q.push(j); }
          }
        }
        assert.strictEqual(seen.size, cells.length, `region ${g} connected n=${n} s=${s}`);
      }
    }
  }
});

test('generate is deterministic per seed', () => {
  const a = C.generate(8, 12345);
  const b = C.generate(8, 12345);
  assert.deepStrictEqual(a.regions, b.regions);
  assert.deepStrictEqual(a.solution, b.solution);
  const c = C.generate(8, 54321);
  assert.notDeepStrictEqual(a.regions, c.regions);
});

test('daily puzzle is the same for a date and differs between dates', () => {
  const a = C.daily('2026-12-16');
  const b = C.daily('2026-12-16');
  assert.deepStrictEqual(a.regions, b.regions);
  assert.strictEqual(a.n, C.dailySize('2026-12-16'));
  assert.strictEqual(a.daily, '2026-12-16');
  const c = C.daily('2026-12-17');
  assert.notDeepStrictEqual(a.regions, c.regions);
  assert.strictEqual(C.dailySeed('2026-12-16'), C.dailySeed('2026-12-16'));
  assert.notStrictEqual(C.dailySeed('2026-12-16'), C.dailySeed('2026-12-17'));
});

test('daily sizes follow the weekday and stay in range', () => {
  assert.strictEqual(C.dailySize('2026-12-14'), 6); // Monday
  assert.strictEqual(C.dailySize('2026-12-20'), 9); // Sunday
  for (let d = 1; d <= 31; d++) {
    const n = C.dailySize(`2026-01-${String(d).padStart(2, '0')}`);
    assert.ok(n >= 6 && n <= 9);
  }
});

test('daily puzzles are unchanged by the move to the shared module', () => {
  // Fingerprints taken before the switch: existing players see the same dailies.
  const known = {
    '2026-01-01': [2093379322, '4366666143333001433330004333330044433000244450004444500077775555'],
    '2026-12-16': [4270247982, '0002226000022631106663111664514444451144445554444'],
    '2026-12-18': [4169582268, '3332265533222255002222550222225522222557111447771111777711777777'],
  };
  for (const [key, [seed, regions]] of Object.entries(known)) {
    assert.strictEqual(C.dailySeed(key), seed);
    assert.strictEqual(C.daily(key).regions.join(''), regions);
  }
});

test('share text has the day number, time, hints and streak', () => {
  assert.strictEqual(C.shareText('2026-01-01', 161, 0, 0), 'Crowns #1 👑 2:41');
  assert.strictEqual(C.shareText('2026-12-18', 61, 1, 4), 'Crowns #352 👑 1:01 · 1 hint 🔥4');
  assert.strictEqual(C.shareText('2026-12-18', 61, 3, 0), 'Crowns #352 👑 1:01 · 3 hints');
});

test('archive lists the past 30 dailies with solves from stats and the archive', () => {
  const stats = { modes: {}, daily: { days: { '2026-12-17': { won: true, value: 95 }, '2026-12-16': { won: false, value: null } } } };
  const days = C.archiveDays('2026-12-18', 30, stats, { '2026-12-15': 200 });
  assert.strictEqual(days.length, 30);
  assert.deepStrictEqual(days[0], { key: '2026-12-17', number: 351, n: C.dailySize('2026-12-17'), solved: true, value: 95 });
  assert.strictEqual(days[1].solved, false);
  assert.strictEqual(days[2].value, 200);
  assert.strictEqual(days[29].key, '2026-11-18');
  // Nothing before daily #1.
  assert.strictEqual(C.archiveDays('2026-01-03', 30, null, null).length, 2);
});

test('old bests, streak and a solved daily fold into the stats', () => {
  const s = C.foldOldStats(null, { 6: 80, 8: 200 }, { last: '2026-12-17', streak: 5 }, { key: '2026-12-17', done: true, elapsed: 123.4 });
  assert.strictEqual(s.modes['6'].best, 80);
  assert.strictEqual(s.modes['8'].best, 200);
  assert.strictEqual(s.daily.last, '2026-12-17');
  assert.strictEqual(s.daily.streak, 5);
  assert.strictEqual(s.daily.maxStreak, 5);
  assert.deepStrictEqual(s.daily.days['2026-12-17'], { won: true, value: 123, text: null });
  assert.strictEqual(s.daily.won, 1);
  // Existing better bests and newer streaks win.
  const t = C.foldOldStats({ modes: { 6: { best: 50 } }, daily: { last: '2026-12-18', streak: 6, maxStreak: 6, days: {} } }, { 6: 80 }, { last: '2026-12-10', streak: 2 }, null);
  assert.strictEqual(t.modes['6'].best, 50);
  assert.strictEqual(t.daily.last, '2026-12-18');
  assert.strictEqual(t.daily.streak, 6);
  // Nothing old: stats unchanged.
  assert.deepStrictEqual(C.foldOldStats(null, {}, null, null), { modes: {}, daily: null });
});

test('hints walk a generated puzzle to the solution', () => {
  for (const n of [6, 8, 9]) {
    const p = C.generate(n, 777 + n);
    const marks = new Array(n * n).fill(EMPTY);
    for (let k = 0; k < 200 && !C.isSolved(n, p.regions, marks); k++) {
      const h = C.hint(p, marks);
      assert.ok(h && typeof h.text === 'string' && h.text.length > 10);
      assert.ok(h.type === 'place' || h.type === 'eliminate', h.text);
      if (h.type === 'place') {
        assert.strictEqual(p.solution[Math.floor(h.cell / n)], h.cell % n, 'hinted crown is right');
        marks[h.cell] = CROWN;
      } else {
        for (const i of h.cells) {
          assert.notStrictEqual(p.solution[Math.floor(i / n)], i % n, 'never crosses out a crown');
          marks[i] = CROSS;
        }
      }
    }
    assert.ok(C.isSolved(n, p.regions, marks));
  }
});

test('hint points out wrong marks first', () => {
  const p = C.generate(7, 99);
  const n = p.n;
  const marks = new Array(n * n).fill(EMPTY);
  const wrong = p.solution[0] === 0 ? 1 : 0;
  marks[wrong] = CROWN;
  let h = C.hint(p, marks);
  assert.strictEqual(h.type, 'mistake');
  assert.deepStrictEqual(h.cells, [wrong]);
  marks[wrong] = EMPTY;
  marks[p.solution[0]] = CROSS;
  h = C.hint(p, marks);
  assert.strictEqual(h.type, 'mistake');
  assert.deepStrictEqual(h.cells, [p.solution[0]]);
});
