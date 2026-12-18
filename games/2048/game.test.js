const assert = require('assert');
const L = require('./game.js');

// slideLine: classic cases
const sl = (line) => { const r = L.slideLine(line); return [r.line, r.score]; };
assert.deepStrictEqual(sl([2, 2, 2, 2]), [[4, 4, 0, 0], 8]);
assert.deepStrictEqual(sl([2, 2, 4, 0]), [[4, 4, 0, 0], 4]);
assert.deepStrictEqual(sl([4, 2, 2, 0]), [[4, 4, 0, 0], 4]);
assert.deepStrictEqual(sl([0, 2, 0, 2]), [[4, 0, 0, 0], 4]);
assert.deepStrictEqual(sl([2, 4, 8, 16]), [[2, 4, 8, 16], 0]);
assert.deepStrictEqual(sl([4, 4, 4, 0]), [[8, 4, 0, 0], 8]);

// move trace: sources of each destination, including merges
let tr = L.move([[2, 0, 0, 2], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], 'left');
assert.deepStrictEqual(tr.moves, [{ to: [0, 0], from: [[0, 0], [0, 3]] }]);
tr = L.move([[0, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], 'right');
assert.deepStrictEqual(tr.moves, [{ to: [0, 3], from: [[0, 1]] }]);
tr = L.move([[2, 0, 0, 0], [2, 0, 0, 0], [4, 0, 0, 0], [0, 0, 0, 0]], 'down');
assert.deepStrictEqual(tr.moves, [
  { to: [3, 0], from: [[2, 0]] },
  { to: [2, 0], from: [[1, 0], [0, 0]] },
]);
// every occupied source cell is used exactly once in the trace
for (let k = 0; k < 500; k++) {
  const g = L.addRandomTile(L.addRandomTile(L.emptyGrid(), () => (k % 7) / 7).grid, () => ((k * 13) % 17) / 17).grid;
  const t = L.move(g, ['left', 'right', 'up', 'down'][k % 4]);
  const srcs = t.moves.flatMap((m) => m.from.map(([r, c]) => r * 4 + c)).sort((a, b) => a - b);
  const occupied = g.flat().map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  assert.deepStrictEqual(srcs, occupied);
}

// move directions
const g = [
  [2, 0, 0, 2],
  [0, 0, 0, 0],
  [0, 4, 0, 4],
  [0, 0, 0, 0],
];
let r = L.move(g, 'left');
assert.deepStrictEqual(r.grid, [[4, 0, 0, 0], [0, 0, 0, 0], [8, 0, 0, 0], [0, 0, 0, 0]]);
assert.strictEqual(r.score, 4 + 8);
assert.strictEqual(r.moved, true);

r = L.move(g, 'right');
assert.deepStrictEqual(r.grid, [[0, 0, 0, 4], [0, 0, 0, 0], [0, 0, 0, 8], [0, 0, 0, 0]]);

r = L.move(g, 'up');
assert.deepStrictEqual(r.grid, [[2, 4, 0, 2], [0, 0, 0, 4], [0, 0, 0, 0], [0, 0, 0, 0]]);

r = L.move(g, 'down');
assert.deepStrictEqual(r.grid, [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 2], [2, 4, 0, 4]]);

// no-op move is reported as not moved and input is not mutated
const snapshot = JSON.stringify(g);
r = L.move(g, 'down');
assert.strictEqual(JSON.stringify(g), snapshot);
const stuck = [[2, 4, 2, 4], [4, 2, 4, 2], [2, 4, 2, 4], [4, 2, 4, 2]];
assert.strictEqual(L.move(stuck, 'left').moved, false);
assert.strictEqual(L.canMove(stuck), false);
assert.strictEqual(L.canMove([[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]), true);

// applyMove: no-op does not spawn a tile
const st = { grid: stuck, score: 0, won: false, keepGoing: false, over: false, placed: null };
assert.strictEqual(L.applyMove(st, 'up'), st);

// win detection and keep-going gating
const won = { grid: [[2048, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], score: 0, won: true, keepGoing: false, over: false, placed: null };
assert.strictEqual(L.applyMove(won, 'left'), won);
const kg = { ...won, keepGoing: true };
const after = L.applyMove(kg, 'left', () => 0.5);
assert.strictEqual(after.grid[0][0], 2048);

// spawn is 2 or 4 in an empty cell
const seeded = L.addRandomTile(L.emptyGrid(), () => 0.95);
assert.strictEqual(seeded.grid.flat().filter((v) => v !== 0).length, 1);
assert.strictEqual(seeded.grid[seeded.placed[0]][seeded.placed[1]], 4);

// newGame has exactly 2 tiles
const ng = L.newGame(() => 0.1);
assert.strictEqual(ng.grid.flat().filter((v) => v !== 0).length, 2);

// Random play never produces invalid states and always terminates
let seed = 42;
const rng = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
for (let game = 0; game < 200; game++) {
  let s = L.newGame(rng);
  let guard = 0;
  while (!s.over && guard++ < 10000) {
    const dirs = ['left', 'right', 'up', 'down'];
    s = L.applyMove(s, dirs[Math.floor(rng() * 4)], rng);
    for (const row of s.grid) for (const v of row) {
      assert.ok(v === 0 || (v & (v - 1)) === 0, 'non power of two: ' + v);
    }
  }
  assert.ok(s.over, 'game did not end');
  assert.ok(!L.canMove(s.grid));
}

// maxTile and share text
assert.strictEqual(L.maxTile([[2, 0, 0, 0], [0, 512, 0, 0], [0, 0, 4, 0], [0, 0, 0, 0]]), 512);
assert.strictEqual(L.shareText(12, 3456, 256), '2048 #12 🧱 3456 (best tile 256)');
assert.strictEqual(L.shareText(12, 3456, 256, 3), '2048 #12 🧱 3456 (best tile 256) 🔥3');

// Daily: the seeded spawns are the same for everyone, and a resumed game
// (replaying the draw count) continues with the same spawns.
const Gamebox = require('../shared/gamebox.js');
const seedA = Gamebox.dailySeed('2048', '2026-12-18');
const playDaily = (dirs, rngFn) => {
  let s = L.newGame(rngFn);
  for (const d of dirs) s = L.applyMove(s, d, rngFn);
  return s;
};
const dirs = ['left', 'up', 'right', 'down', 'left', 'left', 'up', 'down', 'right', 'up'];
const one = playDaily(dirs, L.counted(Gamebox.rng(seedA)));
const two = playDaily(dirs, L.counted(Gamebox.rng(seedA)));
assert.deepStrictEqual(one.grid, two.grid);
assert.notDeepStrictEqual(L.newGame(Gamebox.rng(Gamebox.dailySeed('2048', '2026-12-19'))).grid, L.newGame(Gamebox.rng(seedA)).grid);
const half = L.counted(Gamebox.rng(seedA));
let mid = playDaily(dirs.slice(0, 5), half);
const resumed = L.counted(Gamebox.rng(seedA), half.count());
for (const d of dirs.slice(5)) mid = L.applyMove(mid, d, resumed);
assert.deepStrictEqual(mid.grid, one.grid);

console.log('all logic tests passed');
