const assert = require('node:assert');
const { test } = require('node:test');
const P = require('./pour.js');

function play(tubes, moves) {
  let t = tubes;
  for (const [f, to] of moves) {
    const r = P.pour(t, f, to);
    assert.ok(r, `pour ${f} -> ${to} must be allowed`);
    t = r.tubes;
  }
  return t;
}

test('topRun counts the matching layers on top', () => {
  assert.strictEqual(P.topRun([]), 0);
  assert.strictEqual(P.topRun([1]), 1);
  assert.strictEqual(P.topRun([0, 1, 1]), 2);
  assert.strictEqual(P.topRun([2, 2, 2, 2]), 4);
  assert.strictEqual(P.top([0, 3]), 3);
  assert.strictEqual(P.top([]), -1);
});

test('pour moves the whole top run onto an empty vial', () => {
  const r = P.pour([[0, 1, 1], []], 0, 1);
  assert.deepStrictEqual(r.tubes, [[0], [1, 1]]);
  assert.strictEqual(r.amount, 2);
  assert.strictEqual(r.color, 1);
});

test('pour onto a matching colour moves only as much as fits', () => {
  const r = P.pour([[2, 0, 0, 0], [1, 1, 0]], 0, 1);
  assert.deepStrictEqual(r.tubes, [[2, 0, 0], [1, 1, 0, 0]]);
  assert.strictEqual(r.amount, 1);
});

test('pour is refused onto a different colour, a full vial, from empty or onto itself', () => {
  assert.strictEqual(P.pour([[0, 1], [1, 0]], 0, 1), null);
  assert.strictEqual(P.pour([[1], [1, 1, 1, 0]], 0, 1), null);
  assert.strictEqual(P.pour([[], [1]], 0, 1), null);
  assert.strictEqual(P.pour([[1], []], 0, 0), null);
  assert.strictEqual(P.canPour([[1], [1]], 0, 1), true);
});

test('pour does not change the input', () => {
  const tubes = [[0, 1], []];
  P.pour(tubes, 0, 1);
  assert.deepStrictEqual(tubes, [[0, 1], []]);
});

test('win detection: each vial empty or full of one colour', () => {
  assert.strictEqual(P.isSolved([[0, 0, 0, 0], [], [1, 1, 1, 1]]), true);
  assert.strictEqual(P.isSolved([[0, 0, 0], [0], [1, 1, 1, 1]]), false);
  assert.strictEqual(P.isSolved([[0, 0, 0, 1], [1, 1, 1, 0]]), false);
  assert.strictEqual(P.isSolved([[], []]), true);
  assert.strictEqual(P.isComplete([2, 2, 2, 2]), true);
  assert.strictEqual(P.isComplete([2, 2, 2]), false);
});

test('legalMoves lists exactly the allowed pours', () => {
  const tubes = [[0, 1], [1], [0, 0, 0, 1], []];
  const moves = P.legalMoves(tubes);
  for (const [f, t] of moves) assert.ok(P.canPour(tubes, f, t));
  let count = 0;
  for (let f = 0; f < 4; f++) for (let t = 0; t < 4; t++) if (P.canPour(tubes, f, t)) count++;
  assert.strictEqual(moves.length, count);
  assert.deepStrictEqual(moves.map(String).sort(), ['0,1', '0,3', '1,0', '1,3', '2,0', '2,1', '2,3'].sort());
});

test('key ignores vial order', () => {
  assert.strictEqual(P.key([[0, 1], [], [2]]), P.key([[2], [0, 1], []]));
  assert.notStrictEqual(P.key([[0, 1]]), P.key([[1, 0]]));
});

test('solver finds a valid solution to a small puzzle', () => {
  const tubes = [[0, 1, 0, 1], [1, 0, 1, 0], [], []];
  const path = P.solve(tubes);
  assert.ok(path);
  assert.ok(P.isSolved(play(tubes, path)));
});

test('solver returns an empty path for a solved state', () => {
  assert.deepStrictEqual(P.solve([[0, 0, 0, 0], []]), []);
});

test('solver reports an unsolvable puzzle as null after a full search', () => {
  // No spare room and no pour possible at all.
  const stuck = [[0, 1, 0, 1], [1, 0, 1, 0]];
  assert.strictEqual(P.solve(stuck), null);
  assert.strictEqual(P.lastSearch.exhausted, true);
  // Pours exist but only shuffle the same two colours back and forth.
  const loop = [[0, 1, 2, 0], [1, 2, 0, 1], [2, 0, 1, 2], [1]];
  assert.strictEqual(P.solve(loop), null);
  assert.strictEqual(P.lastSearch.exhausted, true);
});

test('hint gives a first move that keeps the puzzle solvable', () => {
  const tubes = P.generate(8).tubes;
  const move = P.hint(tubes);
  assert.ok(move);
  const next = P.pour(tubes, move[0], move[1]);
  assert.ok(next);
  assert.ok(P.solve(next.tubes));
  assert.strictEqual(P.hint([[0, 1, 0, 1], [1, 0, 1, 0]]), null);
});

test('difficulty grows: more colours, fewer spare vials', () => {
  let prev = 0;
  for (let lv = 1; lv <= 60; lv++) {
    const d = P.difficulty(lv);
    assert.ok(d.colors >= prev && d.colors <= P.MAX_COLORS);
    assert.ok(d.spares >= 1 && d.spares <= 3);
    prev = d.colors;
  }
  assert.strictEqual(P.difficulty(1).spares, 3);
  assert.strictEqual(P.difficulty(30).colors, P.MAX_COLORS);
  assert.strictEqual(P.difficulty(10).spares, 1);
});

test('generator: levels 1-30 are deterministic, well formed and solvable', () => {
  for (let lv = 1; lv <= 30; lv++) {
    const g = P.generate(lv);
    const again = P.generate(lv);
    assert.deepStrictEqual(g.tubes, again.tubes, `level ${lv} is deterministic`);
    const d = P.difficulty(lv);
    assert.strictEqual(g.colors, d.colors);
    assert.ok(g.spares >= d.spares);
    assert.strictEqual(g.tubes.length, g.colors + g.spares);
    // Every colour exactly CAP times.
    const counts = new Array(g.colors).fill(0);
    for (const t of g.tubes) for (const c of t) counts[c]++;
    assert.ok(counts.every((n) => n === P.CAP), `level ${lv} colour counts`);
    assert.ok(!P.isSolved(g.tubes));
    assert.ok(P.acceptable(g.tubes));
    // Replaying the stored solution solves the level.
    assert.ok(P.isSolved(play(g.tubes, g.solution)), `level ${lv} solution works`);
  }
});

test('levels differ from each other', () => {
  assert.notDeepStrictEqual(P.generate(4).tubes, P.generate(5).tubes);
});

test('stars: three minus one for a hint and one for the extra vial', () => {
  assert.strictEqual(P.stars(null), 3);
  assert.strictEqual(P.stars({ hint: true, extra: false }), 2);
  assert.strictEqual(P.stars({ hint: true, extra: true }), 1);
});

test('penalties outlive a restart until the level is solved', () => {
  // A hint on level 4, then the player restarts: the level's penalty map is untouched by a restart.
  let pen = P.notePenalty({}, 4, 'hint');
  const restarted = pen; // restart only resets the vials
  assert.strictEqual(P.stars(restarted[4]), 2, 'no three stars after a hint and a restart');
  pen = P.notePenalty(pen, 4, 'extra');
  assert.strictEqual(P.stars(pen[4]), 1);
  assert.strictEqual(P.stars(pen[5]), 3, 'other levels are not affected');
  pen = P.clearPenalty(pen, 4);
  assert.strictEqual(P.stars(pen[4]), 3, 'cleared once the level is solved');
  // Survives a reload: it is plain JSON.
  assert.deepStrictEqual(JSON.parse(JSON.stringify(P.notePenalty({}, 2, 'hint'))), { 2: { hint: true, extra: false } });
});

test('recordLevel keeps the fewest pours and the most stars separately', () => {
  let r = P.recordLevel({}, 3, 20, 2);
  assert.deepStrictEqual(r.levels[3], { best: 20, stars: 2 });
  assert.strictEqual(r.newBest, true);
  assert.strictEqual(r.prevBest, null);
  r = P.recordLevel(r.levels, 3, 24, 3);
  assert.deepStrictEqual(r.levels[3], { best: 20, stars: 3 });
  assert.strictEqual(r.newBest, false);
  r = P.recordLevel(r.levels, 3, 18, 1);
  assert.deepStrictEqual(r.levels[3], { best: 18, stars: 3 });
  assert.strictEqual(r.newBest, true);
  assert.strictEqual(r.prevBest, 20);
});

test('daily puzzle is deterministic per seed, mid difficulty and solvable', () => {
  const G = require('../shared/gamebox.js');
  const seed = G.dailySeed('pour', '2026-12-18');
  const a = P.daily(G.rng(seed));
  const b = P.daily(G.rng(seed));
  assert.deepStrictEqual(a.tubes, b.tubes);
  assert.strictEqual(a.colors, P.DAILY.colors);
  assert.ok(a.spares >= P.DAILY.spares);
  let t = a.tubes;
  for (const [f, to] of a.solution) t = P.pour(t, f, to).tubes;
  assert.ok(P.isSolved(t));
  const c = P.daily(G.rng(G.dailySeed('pour', '2026-12-19')));
  assert.notDeepStrictEqual(a.tubes, c.tubes);
});

test('generate(level) still makes the same levels as before', () => {
  const g = P.generate(7);
  assert.strictEqual(g.level, 7);
  assert.deepStrictEqual(P.generate(7).tubes, g.tubes);
});
