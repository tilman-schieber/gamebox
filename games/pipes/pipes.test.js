const assert = require('node:assert');
const { test } = require('node:test');
const P = require('./pipes.js');

const { N, E, S, W } = P;

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function solved(game) {
  return { ...game, tiles: game.solution.slice() };
}

test('rotate turns masks clockwise and back', () => {
  assert.strictEqual(P.rotate(N), E);
  assert.strictEqual(P.rotate(W), N);
  assert.strictEqual(P.rotate(N | E), E | S);
  assert.strictEqual(P.rotate(N | E | S, 2), S | W | N);
  assert.strictEqual(P.rotate(N | S), E | W);
  assert.strictEqual(P.rotate(N | E, -1), W | N);
  for (let m = 0; m < 16; m++) {
    assert.strictEqual(P.rotate(m, 4), m);
    assert.strictEqual(P.rotate(P.rotate(m, 1), -1), m);
    assert.strictEqual(P.degree(P.rotate(m, 3)), P.degree(m));
  }
});

test('kind names the tile shapes', () => {
  assert.strictEqual(P.kind(S), 'end');
  assert.strictEqual(P.kind(E | W), 'straight');
  assert.strictEqual(P.kind(S | W), 'corner');
  assert.strictEqual(P.kind(N | E | W), 'tee');
  assert.strictEqual(P.kind(15), 'cross');
});

test('neighbor stops at walls and wraps when asked', () => {
  assert.strictEqual(P.neighbor(3, false, 0, N), -1);
  assert.strictEqual(P.neighbor(3, false, 0, E), 1);
  assert.strictEqual(P.neighbor(3, false, 4, S), 7);
  assert.strictEqual(P.neighbor(3, false, 2, E), -1);
  assert.strictEqual(P.neighbor(3, true, 0, N), 6);
  assert.strictEqual(P.neighbor(3, true, 2, E), 0);
  assert.strictEqual(P.neighbor(3, true, 3, W), 5);
});

test('connected follows matching pipes only, with BFS distances', () => {
  // 2x2: source at 0 joins 1 (E/W); 1 points S into 3, which points N back; 2 points away.
  const game = { n: 2, wrap: false, source: 0, tiles: [E, W | S, E, N] };
  const dist = P.connected(game);
  assert.deepStrictEqual([...dist.entries()].sort(), [[0, 0], [1, 1], [3, 2]]);
  // Tile 2 points E into 3, which does not point W: an open end.
  assert.deepStrictEqual(P.openEnds(game), [{ cell: 2, dir: E }]);
  assert.strictEqual(P.isSolved(game), false);
});

test('open ends include pipes running off the board, but not with wrap', () => {
  const game = { n: 2, wrap: false, source: 0, tiles: [W | E, W | E, W | E, W | E] };
  assert.strictEqual(P.openEnds(game).length, 4);
  // With wrap a 2-wide row joins itself both ways: no open ends, but the rows stay apart.
  const wrapped = { ...game, wrap: true };
  assert.strictEqual(P.openEnds(wrapped).length, 0);
  assert.strictEqual(P.isSolved(wrapped), false);
});

test('a tiny hand-made puzzle is solved only when everything connects', () => {
  // Source 0 (E|S), 1 (W|S), 2 (N), 3 (N): a U shape.
  const game = { n: 2, wrap: false, source: 0, tiles: [E | S, W | S, N, N], locked: [false, false, false, false], moves: 0, status: 'playing' };
  assert.strictEqual(P.isSolved(game), true);
  assert.strictEqual(P.isTree(game), true);
  const off = { ...game, tiles: [E | S, W | S, E, N] };
  assert.strictEqual(P.isSolved(off), false);
  const fixed = P.turn(P.turn(P.turn(off, 2), 2), 2);
  assert.strictEqual(fixed.tiles[2], N);
  assert.strictEqual(fixed.status, 'won');
  assert.strictEqual(fixed.moves, 3);
});

test('generator makes spanning trees without crosses, source in the middle', () => {
  for (const wrap of [false, true]) {
    for (const n of P.SIZES) {
      for (let seed = 1; seed <= 15; seed++) {
        const { tiles, source } = P.generate(n, wrap, seeded(seed * 31 + n));
        const game = { n, wrap, source, tiles };
        assert.strictEqual(source, Math.floor(n / 2) * n + Math.floor(n / 2));
        assert.strictEqual(P.edgeCount(game), n * n - 1, 'n-1 edges');
        assert.strictEqual(P.connected(game).size, n * n, 'every cell reachable');
        assert.strictEqual(P.openEnds(game).length, 0, 'no dangling pipes');
        assert.ok(P.isTree(game));
        for (const m of tiles) {
          assert.ok(P.degree(m) >= 1 && P.degree(m) <= 3, `tile ${m} is an end, straight, corner or tee`);
        }
      }
    }
  }
});

test('generator prefers bends over long straight runs', () => {
  let straights = 0;
  let twos = 0;
  for (let seed = 1; seed <= 20; seed++) {
    for (const m of P.generate(9, false, seeded(seed)).tiles) {
      if (P.degree(m) === 2) twos++;
      if (P.kind(m) === 'straight') straights++;
    }
  }
  assert.ok(straights / twos < 0.4, `straight share ${straights / twos}`);
});

test('newGame scrambles the solution by rotation only and is not already solved', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const game = P.newGame(5, { rng: seeded(seed) });
    assert.strictEqual(game.status, 'playing');
    assert.strictEqual(P.isSolved(game), false);
    assert.ok(P.isTree(solved(game)));
    for (let i = 0; i < 25; i++) {
      const k = P.turnsToSolve(game, i);
      assert.ok(k >= 0 && k < 4);
      assert.strictEqual(P.rotate(game.tiles[i], k), game.solution[i]);
    }
  }
});

test('turning every tile into place wins; locks and the finished game block turns', () => {
  let game = P.newGame(7, { wrap: true, rng: seeded(99) });
  const locked = P.toggleLock(game, 0);
  assert.strictEqual(P.turn(locked, 0), locked, 'a locked tile does not turn');
  assert.strictEqual(P.toggleLock(locked, 0).locked[0], false);
  let turns = 0;
  for (let i = 0; i < 49; i++) {
    for (let k = P.turnsToSolve(game, i); k > 0; k--) {
      game = P.turn(game, i, 1);
      turns++;
    }
  }
  assert.strictEqual(game.status, 'won');
  assert.strictEqual(game.moves, turns);
  assert.strictEqual(P.turn(game, 3), game, 'no turns after the win');
});

test('a win is judged by connection, not by matching the generated rotation', () => {
  // A straight turned half way round is still the same pipe.
  const g = P.newGame(5, { rng: seeded(7) });
  const tiles = g.solution.map((m) => (P.kind(m) === 'straight' ? P.rotate(m, 2) : m));
  assert.strictEqual(P.isSolved({ ...g, tiles }), true);
});

test('hintCell picks a wrong tile, wrongly locked ones first, else nearest the source', () => {
  const game = P.newGame(7, { rng: seeded(21) });
  const i = P.hintCell(game);
  assert.notStrictEqual(P.turnsToSolve(game, i), 0, 'the hinted tile is out of place');
  const dist = P.connected({ ...game, tiles: game.solution });
  for (let j = 0; j < 49; j++) {
    if (P.turnsToSolve(game, j) !== 0) assert.ok(dist.get(j) >= dist.get(i));
  }
  // A wrong tile the player locked is fixed first.
  const far = [...Array(49).keys()].filter((j) => P.turnsToSolve(game, j) !== 0).pop();
  const locked = P.toggleLock(game, far);
  assert.strictEqual(P.hintCell(locked), far);
  assert.strictEqual(P.hintCell(solved(game)), -1);
});

test('applyHint fixes and locks the tile; enough hints solve the puzzle', () => {
  let game = P.newGame(5, { rng: seeded(4) });
  const i = P.hintCell(game);
  const next = P.applyHint(game, i);
  assert.strictEqual(next.tiles[i], game.solution[i]);
  assert.strictEqual(next.locked[i], true);
  assert.strictEqual(next.moves, game.moves + 1);
  for (let k = 0; k < 25 && game.status === 'playing'; k++) game = P.applyHint(game, P.hintCell(game));
  assert.strictEqual(game.status, 'won');
});

test('undo takes back turns and hints', () => {
  const game = P.newGame(5, { rng: seeded(8) });
  const turned = P.turn(P.turn(game, 3, 1), 3, 1);
  const back = P.undo(P.undo(turned, { i: 3, dir: 1 }), { i: 3, dir: 1 });
  assert.deepStrictEqual(back.tiles, game.tiles);
  assert.strictEqual(back.moves, 0);
  const ccw = P.undo(P.turn(game, 4, -1), { i: 4, dir: -1 });
  assert.deepStrictEqual(ccw.tiles, game.tiles);
  const i = P.hintCell(game);
  const hinted = P.applyHint(game, i);
  const unhinted = P.undo(hinted, { i, prev: game.tiles[i], wasLocked: false });
  assert.deepStrictEqual(unhinted.tiles, game.tiles);
  assert.strictEqual(unhinted.locked[i], false);
});

test('daily puzzle is walled, sized by weekday and the same for the same seed', () => {
  const G = require('../shared/gamebox.js');
  const key = '2026-12-18';
  const seed = G.dailySeed('pipes', key);
  const a = P.daily(G.weekday(key), G.rng(seed));
  const b = P.daily(G.weekday(key), G.rng(seed));
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.wrap, false);
  assert.strictEqual(a.n, P.dailySize(G.weekday(key)));
  assert.ok(P.dailySize(1) < P.dailySize(6), 'Monday is smaller than Saturday');
  for (let d = 0; d < 7; d++) assert.ok(P.SIZES.includes(P.dailySize(d)));
  const other = P.daily(G.weekday(key), G.rng(G.dailySeed('pipes', '2026-12-25')));
  assert.notDeepStrictEqual(a.tiles, other.tiles);
});

test('validGame accepts a saved game and rejects junk', () => {
  const game = JSON.parse(JSON.stringify(P.newGame(7, { rng: seeded(2) })));
  assert.ok(P.validGame(game));
  assert.strictEqual(P.validGame(null), null);
  assert.strictEqual(P.validGame({ ...game, n: 6 }), null);
  assert.strictEqual(P.validGame({ ...game, tiles: game.tiles.slice(1) }), null);
  const bad = game.tiles.slice();
  bad[0] = bad[0] === 15 ? 1 : 15;
  assert.strictEqual(P.validGame({ ...game, tiles: bad }), null, 'a tile changed shape');
});
