const assert = require('node:assert');
const { test } = require('node:test');
const L = require('./links.js');

// 4 x 4 board with three pairs:
//  A . . A      0  1  2  3
//  B . . B      4  5  6  7
//  C . . .      8  9 10 11
//  C . . .     12 13 14 15
const tiny = { n: 4, pairs: [[0, 3], [4, 7], [8, 12]] };
const C_FULL = [8, 9, 10, 11, 15, 14, 13, 12];

function drawn(game, color, cells) {
  let drag = L.beginDrag(game, cells[0]);
  assert.ok(drag, 'drag starts');
  for (const c of cells.slice(1)) drag = L.stepDrag(game, drag, c);
  return L.applyDrag(game, drag);
}

test('neighbors and adjacency stay on the board', () => {
  assert.deepStrictEqual(L.neighbors(4, 0), [1, 4]);
  assert.deepStrictEqual(L.neighbors(4, 5).sort((a, b) => a - b), [1, 4, 6, 9]);
  assert.ok(L.adjacent(4, 3, 7));
  assert.ok(!L.adjacent(4, 3, 4), 'row ends do not wrap');
});

test('a line grows through neighbours and stops at its partner', () => {
  let g = L.newGame(tiny);
  let drag = L.beginDrag(g, 0);
  assert.deepStrictEqual(drag, { color: 0, path: [0] });
  assert.strictEqual(L.stepDrag(g, drag, 2), drag, 'no jumps');
  drag = L.stepDrag(g, drag, 1);
  drag = L.stepDrag(g, drag, 2);
  drag = L.stepDrag(g, drag, 3);
  assert.deepStrictEqual(drag.path, [0, 1, 2, 3]);
  assert.strictEqual(L.stepDrag(g, drag, 7), drag, 'cannot run past the partner');
  g = L.applyDrag(g, drag);
  assert.ok(L.isConnected(g, 0));
  assert.strictEqual(L.connectedCount(g), 1);
  assert.strictEqual(L.filledCount(g), 4);
});

test('a line cannot enter another pair\'s dot, and backs up over itself', () => {
  const g = L.newGame(tiny);
  let drag = L.beginDrag(g, 0);
  drag = L.stepDrag(g, drag, 1);
  assert.strictEqual(L.stepDrag(g, drag, 0).path.length, 1, 'stepping back shortens');
  drag = L.stepDrag(g, drag, 5);
  assert.strictEqual(L.stepDrag(g, drag, 4), drag, 'dot of pair B is blocked');
  drag = L.stepDrag(g, drag, 6);
  drag = L.stepDrag(g, drag, 2);
  drag = L.stepDrag(g, drag, 1);
  assert.deepStrictEqual(drag.path, [0, 1], 'crossing its own line cuts back to that cell');
});

test('drawing over another line cuts it back', () => {
  let g = L.newGame(tiny);
  g = drawn(g, 2, C_FULL);
  assert.ok(L.isConnected(g, 2));
  g = drawn(g, 1, [4, 5, 9, 13]);
  assert.deepStrictEqual(g.paths[2], [8], 'C is cut where B crossed it');
  assert.ok(!L.isConnected(g, 2));
  assert.strictEqual(L.filledCount(g), 4, 'a lone dot is not a filled line');
});

test('picking up a line in the middle or at its loose end carries on from there', () => {
  let g = L.newGame(tiny);
  g = drawn(g, 2, [8, 9, 10, 11]);
  assert.deepStrictEqual(L.beginDrag(g, 10), { color: 2, path: [8, 9, 10] });
  assert.deepStrictEqual(L.beginDrag(g, 11).path, [8, 9, 10, 11]);
  assert.deepStrictEqual(L.beginDrag(g, 8).path, [8], 'its own start dot starts over');
  assert.deepStrictEqual(L.beginDrag(g, 12).path, [12], 'the partner dot starts a new line');
  assert.strictEqual(L.beginDrag(g, 13), null, 'empty cell');
});

test('solved only when every pair is linked and every cell filled', () => {
  let g = L.newGame(tiny);
  g = drawn(g, 0, [0, 1, 2, 3]);
  g = drawn(g, 1, [4, 5, 6, 7]);
  g = drawn(g, 2, [8, 12]);
  assert.strictEqual(L.connectedCount(g), 3);
  assert.strictEqual(L.filledCount(g), 10);
  assert.ok(!L.isSolved(g), 'six cells still empty');
  g = drawn(g, 2, C_FULL);
  assert.strictEqual(L.filledCount(g), 16);
  assert.ok(L.isSolved(g));
  g = drawn(g, 1, [4, 5, 6]);
  assert.ok(!L.isSolved(g), 'a loose line is not solved');
});

test('solver counts solutions', () => {
  // B may also dive into the bottom half: four fillings in all.
  assert.strictEqual(L.solve(tiny, 10).count, 4);
  assert.strictEqual(L.solve(tiny, 2).count, 2, 'stops at the limit');
  // Corners of a 2 x 4 strip have the same chequer colour: no path fills it.
  assert.strictEqual(L.solve({ n: 4, pairs: [[0, 3], [4, 7], [8, 15]] }, 2).count, 0);
  // One pair in a 3x3 corner to corner: many Hamiltonian paths.
  assert.strictEqual(L.solve({ n: 3, pairs: [[0, 8]] }, 2).count, 2);
  // Rows of a 3x3 board, each pair at its row ends: only straight rows fill it.
  const rows = { n: 3, pairs: [[0, 2], [3, 5], [6, 8]] };
  const res = L.solve(rows, 2);
  assert.strictEqual(res.count, 1);
  assert.deepStrictEqual(res.solutions[0], [[0, 1, 2], [3, 4, 5], [6, 7, 8]]);
  // Unsolvable: a pair walled in by others.
  assert.strictEqual(L.solve({ n: 3, pairs: [[0, 8], [2, 6]] }, 2).count, 0);
});

test('generated levels have exactly one solution that fills the board', () => {
  for (const n of L.SIZES) {
    for (const level of [0, 1, 2, 17]) {
      const p = L.level(n, level);
      const [lo, hi] = L.PAIRS[n];
      assert.ok(p.pairs.length >= lo && p.pairs.length <= hi + 2, `${n}:${level} pair count`);
      const seen = new Set();
      p.solution.forEach((line, k) => {
        assert.ok(line.length >= 3);
        assert.strictEqual(line[0], p.pairs[k][0]);
        assert.strictEqual(line[line.length - 1], p.pairs[k][1]);
        for (let i = 1; i < line.length; i++) assert.ok(L.adjacent(n, line[i - 1], line[i]));
        for (const c of line) {
          assert.ok(!seen.has(c), 'lines do not overlap');
          seen.add(c);
        }
      });
      assert.strictEqual(seen.size, n * n);
      const res = L.solve({ n, pairs: p.pairs }, 2, 1e6);
      assert.ok(!res.aborted);
      assert.strictEqual(res.count, 1, `${n}:${level} unique`);
      // The solution, drawn by hand, wins.
      let g = L.newGame(p);
      p.solution.forEach((line, k) => { g = drawn(g, k, line); });
      assert.ok(L.isSolved(g));
    }
  }
});

test('levels are the same every time and differ between numbers', () => {
  const a = L.generate(6, L.rng(L.levelSeed(6, 4)));
  const b = L.generate(6, L.rng(L.levelSeed(6, 4)));
  assert.deepStrictEqual(a, b);
  assert.notDeepStrictEqual(L.level(6, 4).pairs, L.level(6, 5).pairs);
});

test('hints lay solution lines until the level is solved', () => {
  const p = L.level(7, 3);
  let g = L.newGame(p);
  g = drawn(g, 0, [p.pairs[0][0]].concat(L.neighbors(7, p.pairs[0][0]).slice(0, 1)));
  let hints = 0;
  while (!L.isSolved(g)) {
    const h = L.hint(g);
    assert.ok(h);
    assert.ok(L.isConnected(h.game, h.color));
    g = h.game;
    assert.ok(++hints <= p.pairs.length + 1);
  }
  assert.strictEqual(L.hint(g), null);
});

test('the daily is the same for a seed, sized by weekday', () => {
  const G = require('../shared/gamebox.js');
  const key = '2026-12-18';
  const wd = G.weekday(key);
  const a = L.dailyPuzzle(wd, G.rng(G.dailySeed('links', key)));
  const b = L.dailyPuzzle(wd, G.rng(G.dailySeed('links', key)));
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.n, L.dailySize(wd));
  const c = L.dailyPuzzle(wd, G.rng(G.dailySeed('links', '2026-12-25')));
  assert.notDeepStrictEqual(a.pairs, c.pairs);
  for (let d = 0; d < 7; d++) assert.ok(L.SIZES.includes(L.dailySize(d)));
});

test('next unsolved skips solved levels and wraps', () => {
  assert.strictEqual(L.nextUnsolved(0, new Set(), 5), 1);
  assert.strictEqual(L.nextUnsolved(0, new Set([1, 2]), 5), 3);
  assert.strictEqual(L.nextUnsolved(3, new Set([4, 1]), 5), 0);
  assert.strictEqual(L.nextUnsolved(2, new Set([0, 1, 2, 3, 4]), 5), 3, 'all solved: just the next one');
});

test('symbols and path comparison', () => {
  assert.strictEqual(L.symbol(0), 'A');
  assert.strictEqual(L.symbol(13), 'N');
  assert.ok(L.samePaths([[1, 2], []], [[1, 2], []]));
  assert.ok(!L.samePaths([[1, 2], []], [[1], []]));
});
