const assert = require('node:assert');
const { test } = require('node:test');
const B = require('./blocks.js');

const { SIZE, SHAPES } = B;

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const empty = () => new Array(SIZE * SIZE).fill(0);
const shapeOf = (pat) => {
  const cells = B.variants(B.parse(pat), false)[0];
  return SHAPES.find((s) => JSON.stringify(s.cells) === JSON.stringify(cells));
};
/** A board from 8 strings, '#' = filled (colour 1). */
const boardOf = (rows) => rows.join('').split('').map((ch) => (ch === '#' ? 1 : 0));
const state = (board, tray, extra = {}) => ({ board, tray, score: 0, streak: 0, misses: 0, moves: 0, over: false, ...extra });
const piece = (pat, color = 2) => ({ shape: shapeOf(pat).id, color });

test('shape set covers sizes 1-5 plus the 3x3 square, with no duplicates', () => {
  const keys = new Set(SHAPES.map((s) => JSON.stringify(s.cells)));
  assert.strictEqual(keys.size, SHAPES.length);
  const sizes = new Set(SHAPES.map((s) => s.cells.length));
  for (const n of [1, 2, 3, 4, 5, 9]) assert.ok(sizes.has(n), `size ${n}`);
  for (const s of SHAPES) {
    assert.ok(s.h <= 5 && s.w <= 5);
    assert.ok(s.weight > 0);
  }
  // L tetromino: 4 rotations x 2 mirrors; line: 2 orientations; square: 1.
  assert.strictEqual(SHAPES.filter((s) => s.family === 'ell').length, 8);
  assert.strictEqual(SHAPES.filter((s) => s.family === 'quint').length, 2);
  assert.strictEqual(SHAPES.filter((s) => s.family === 'big').length, 1);
  assert.strictEqual(SHAPES.filter((s) => s.family === 'corner').length, 4);
});

test('fits respects bounds and filled cells', () => {
  const sq = shapeOf('XX/XX');
  const b = empty();
  assert.ok(B.fits(b, sq.cells, 0, 0));
  assert.ok(B.fits(b, sq.cells, 6, 6));
  assert.ok(!B.fits(b, sq.cells, 7, 0));
  assert.ok(!B.fits(b, sq.cells, 0, -1));
  b[1 * SIZE + 1] = 3;
  assert.ok(!B.fits(b, sq.cells, 0, 0));
  assert.ok(B.fits(b, sq.cells, 0, 2));
  // A corner fits around a single filled cell.
  const corner = shapeOf('XX/X.');
  assert.ok(B.fits(b, corner.cells, 0, 0));
});

test('place writes the colour and does not mutate the input', () => {
  const b = empty();
  const t = shapeOf('XXX/.X.');
  const next = B.place(b, t.cells, 2, 3, 5);
  assert.deepStrictEqual(b, empty());
  assert.deepStrictEqual(
    next.map((v, i) => (v ? i : -1)).filter((i) => i >= 0),
    [2 * 8 + 3, 2 * 8 + 4, 2 * 8 + 5, 3 * 8 + 4],
  );
  assert.ok(next.every((v) => v === 0 || v === 5));
});

test('clearLines empties full rows and columns, counting crossings once', () => {
  const b = boardOf([
    '########',
    '#.......',
    '#.......',
    '#.......',
    '#.......',
    '#.......',
    '#.......',
    '#......#',
  ]);
  const res = B.clearLines(b);
  assert.deepStrictEqual(res.rows, [0]);
  assert.deepStrictEqual(res.cols, [0]);
  assert.strictEqual(res.cells.length, 15);
  assert.strictEqual(res.board.filter(Boolean).length, 1);
  assert.strictEqual(res.board[63], 1);
  assert.deepStrictEqual(B.clearLines(empty()).cells, []);
});

test('linePoints grows faster than the number of lines', () => {
  assert.strictEqual(B.linePoints(0), 0);
  assert.strictEqual(B.linePoints(1), 10);
  assert.strictEqual(B.linePoints(2), 30);
  assert.strictEqual(B.linePoints(3), 60);
});

test('applyMove scores placed cells and rejects bad moves', () => {
  const s = state(empty(), [piece('XX/XX'), piece('X'), piece('XXX')]);
  assert.strictEqual(B.applyMove(s, 0, 7, 7), null);
  assert.strictEqual(B.applyMove(s, 5, 0, 0), null);
  const { state: n, events } = B.applyMove(s, 0, 0, 0);
  assert.strictEqual(n.score, 4);
  assert.strictEqual(events.lines, 0);
  assert.strictEqual(n.tray[0], null);
  assert.strictEqual(n.moves, 1);
  assert.strictEqual(B.applyMove(n, 0, 4, 4), null, 'slot already used');
  assert.strictEqual(B.applyMove(n, 1, 0, 0), null, 'cell taken');
});

test('a line clear scores and starts a combo; consecutive clears multiply', () => {
  const b = boardOf([
    '#######.',
    '#######.',
    '........',
    '........',
    '........',
    '........',
    '........',
    '.......#',
  ]);
  const s = state(b, [piece('X'), piece('X'), piece('XX/XX')]);
  const r1 = B.applyMove(s, 0, 0, 7);
  assert.strictEqual(r1.events.lines, 1);
  assert.strictEqual(r1.events.multiplier, 1);
  assert.strictEqual(r1.state.streak, 1);
  assert.strictEqual(r1.state.score, 1 + 10);
  const r2 = B.applyMove(r1.state, 1, 1, 7);
  assert.strictEqual(r2.events.multiplier, 2);
  assert.strictEqual(r2.state.streak, 2);
  assert.strictEqual(r2.events.points, 1 + 10 * 2);
  assert.ok(!r2.events.perfect, 'one block is left');
});

test('a combo survives a few misses, then breaks', () => {
  const s = state(empty(), [piece('X'), piece('X'), piece('X')], { streak: 3 });
  const a = B.applyMove(s, 0, 0, 0).state;
  assert.strictEqual(a.streak, 3);
  assert.strictEqual(a.misses, 1);
  const b2 = B.applyMove(a, 1, 2, 2).state;
  assert.strictEqual(b2.misses, 2);
  const c = B.applyMove(b2, 2, 4, 4, seeded(1)).state;
  assert.strictEqual(c.streak, 0);
  assert.strictEqual(c.misses, 0);
});

test('clearing a row and a column together scores both, and a clean board gives the bonus', () => {
  const b = boardOf([
    '...#####',
    '...#####',
    '...#####',
    '........',
    '........',
    '........',
    '........',
    '........',
  ]);
  // Make rows 0-2 complete with the 3x3: three lines, everything left is gone.
  const s = state(b, [piece('XXX/XXX/XXX'), piece('X'), piece('X')]);
  const { state: n, events } = B.applyMove(s, 0, 0, 0);
  assert.deepStrictEqual(events.rows, [0, 1, 2]);
  assert.strictEqual(events.lines, 3);
  assert.ok(events.perfect);
  assert.strictEqual(events.points, 9 + 60 + B.PERFECT_BONUS);
  assert.ok(n.board.every((v) => v === 0));

  const cross = boardOf([
    '#######.',
    '.......#',
    '.......#',
    '.......#',
    '.......#',
    '.......#',
    '.......#',
    '.......#',
  ]);
  const r = B.applyMove(state(cross, [piece('X'), piece('X'), piece('X')]), 0, 0, 7);
  assert.deepStrictEqual(r.events.rows, [0]);
  assert.deepStrictEqual(r.events.cols, [7]);
  assert.strictEqual(r.events.cleared.length, 15);
  assert.ok(r.events.perfect);
});

test('a new tray is dealt once all three pieces are placed', () => {
  const rng = seeded(7);
  const s = state(empty(), [piece('X'), piece('X'), piece('X')]);
  const a = B.applyMove(s, 0, 0, 0, rng);
  assert.ok(!a.events.dealt);
  const b2 = B.applyMove(a.state, 2, 0, 2, rng);
  const c = B.applyMove(b2.state, 1, 0, 4, rng);
  assert.ok(c.events.dealt);
  assert.ok(c.state.tray.every(Boolean));
  const colors = c.state.tray.map((p) => p.color);
  assert.strictEqual(new Set(colors).size, 3);
});

test('canPlaceAny and game over', () => {
  // A checkerboard leaves only single holes.
  const checker = empty().map((_, i) => ((Math.floor(i / 8) + i) % 2 ? 1 : 0));
  assert.ok(!B.canPlaceAny(checker, [piece('XX'), piece('XX/XX'), null]));
  assert.ok(B.canPlaceAny(checker, [piece('XX'), piece('X'), null]));
  assert.ok(!B.canPlaceAny(checker, [null, null, null]));

  // Placing the dot leaves only pieces that cannot fit: game over.
  const s = state(checker, [piece('X'), piece('XXX'), null]);
  const r = B.applyMove(s, 0, 0, 0);
  assert.ok(r.state.over);
  assert.strictEqual(B.applyMove(r.state, 1, 0, 0), null);
});

test('dealTray on a crowded board always offers a piece that fits', () => {
  // Only one empty cell: only the dot can go anywhere.
  const b = new Array(64).fill(1);
  b[27] = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const tray = B.dealTray(b, seeded(seed));
    assert.strictEqual(tray.length, 3);
    assert.ok(B.canPlaceAny(b, tray), `seed ${seed}`);
  }
});

test('dealTray favours fitting pieces when the board is crowded', () => {
  // Rows 0-5 full except a 2-wide gap: few large shapes fit.
  const b = boardOf([
    '######..',
    '######..',
    '######..',
    '######..',
    '######..',
    '######..',
    '#.#.#.#.',
    '.#.#.#.#',
  ]);
  const rng = seeded(3);
  let fit = 0;
  let total = 0;
  for (let k = 0; k < 200; k++) {
    for (const p of B.dealTray(b, rng)) {
      total++;
      if (B.fitsAnywhere(b, SHAPES[p.shape])) fit++;
    }
  }
  const baseShare = SHAPES.filter((s) => B.fitsAnywhere(b, s)).reduce((a, s) => a + s.weight, 0) /
    SHAPES.reduce((a, s) => a + s.weight, 0);
  assert.ok(fit / total > baseShare + 0.15, `${fit / total} vs ${baseShare}`);
});

test('newGame and isValidState', () => {
  const g = B.newGame(seeded(9));
  assert.ok(B.isValidState(g));
  assert.ok(B.isValidState(JSON.parse(JSON.stringify(g))));
  assert.ok(!B.isValidState(null));
  assert.ok(!B.isValidState({ ...g, board: [1, 2] }));
  assert.ok(!B.isValidState({ ...g, tray: [null, null, null] }));
  assert.ok(!B.isValidState({ ...g, tray: [{ shape: 9999, color: 1 }, null, null] }));
});

test('random games run to completion with consistent scores', () => {
  const rng = seeded(42);
  for (let game = 0; game < 20; game++) {
    let s = B.newGame(rng);
    let guard = 0;
    while (!s.over && guard++ < 2000) {
      let moved = false;
      for (let k = 0; k < 3 && !moved; k++) {
        const p = s.tray[k];
        if (!p) continue;
        const sh = SHAPES[p.shape];
        for (let r = 0; r <= 8 - sh.h && !moved; r++) {
          for (let c = 0; c <= 8 - sh.w && !moved; c++) {
            const res = B.applyMove(s, k, r, c, rng);
            if (res) {
              assert.strictEqual(res.state.score, s.score + res.events.points);
              assert.strictEqual(B.fullLines(res.state.board).rows.length, 0);
              s = res.state;
              moved = true;
            }
          }
        }
      }
      assert.ok(moved, 'a move was available while not over');
    }
    assert.ok(s.over);
  }
});

test('daily trays come from per-deal seeds: same for everyone, same after a resume', () => {
  const Gamebox = require('../shared/gamebox.js');
  const seed = Gamebox.dailySeed('blocks', '2026-12-18');
  const rngFor = (s) => Gamebox.rng(B.dealSeed(seed, (s ? s.deals : 0) + 1));
  // Greedy play: first piece at the first spot it fits.
  const play = (s, n) => {
    for (let k = 0; k < n && !s.over; k++) {
      let done = false;
      for (let slot = 0; slot < B.TRAY && !done; slot++) {
        if (!s.tray[slot]) continue;
        for (let i = 0; i < B.SIZE * B.SIZE && !done; i++) {
          const res = B.applyMove(s, slot, Math.floor(i / B.SIZE), i % B.SIZE, rngFor(s));
          if (res) { s = res.state; done = true; }
        }
      }
    }
    return s;
  };
  const a = play(B.newGame(rngFor(null)), 20);
  const b = play(B.newGame(rngFor(null)), 20);
  assert.deepStrictEqual(a.tray, b.tray);
  assert.deepStrictEqual(a.board, b.board);
  assert.ok(a.deals > 3, 'several trays were dealt');
  // Resume from saved JSON halfway: the rest is the same.
  const half = JSON.parse(JSON.stringify(play(B.newGame(rngFor(null)), 10)));
  assert.deepStrictEqual(play(half, 10).board, a.board);
  // Another day deals something else.
  const other = Gamebox.dailySeed('blocks', '2026-12-19');
  assert.notDeepStrictEqual(B.newGame(Gamebox.rng(B.dealSeed(other, 1))).tray, B.newGame(rngFor(null)).tray);
});

test('undo flag carries through moves, share text', () => {
  const Gamebox = require('../shared/gamebox.js');
  const s = Object.assign(B.newGame(Gamebox.rng(7)), { undoUsed: true });
  const slot = s.tray.findIndex(Boolean);
  let res = null;
  for (let i = 0; i < 64 && !res; i++) res = B.applyMove(s, slot, Math.floor(i / 8), i % 8, Gamebox.rng(8));
  assert.strictEqual(res.state.undoUsed, true);
  assert.strictEqual(B.shareText(352, 980), 'Popgrid #352 🟪 980');
  assert.strictEqual(B.shareText(352, 980, 2), 'Popgrid #352 🟪 980 🔥2');
});
