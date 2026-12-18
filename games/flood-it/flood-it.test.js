const assert = require('node:assert');
const { test } = require('node:test');
const F = require('./flood-it.js');

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('region finds the connected same-colour cells', () => {
  const g = [
    [0, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
  ];
  const cells = F.region(g, 0, 0).map(([r, c]) => r + ',' + c).sort();
  // (0,0), (0,1) and (1,1) are connected through zeros; (1,0) is a 1.
  assert.deepStrictEqual(cells, ['0,0', '0,1', '1,1']);
});

test('flood recolours the top-left region and merges with neighbours', () => {
  const g = [
    [0, 1],
    [1, 1],
  ];
  const next = F.flood(g, 1);
  assert.deepStrictEqual(next, [[1, 1], [1, 1]]);
  assert.strictEqual(F.flood(g, 0), null, 'same colour is not a move');
  assert.deepStrictEqual(g, [[0, 1], [1, 1]], 'input not mutated');
});

test('play counts moves and detects win and loss', () => {
  const state = { grid: [[0, 1], [1, 1]], colors: 2, maxMoves: 2, movesLeft: 2, status: 'playing' };
  const won = F.play(state, 1);
  assert.strictEqual(won.status, 'won');
  assert.strictEqual(won.movesLeft, 1);
  assert.strictEqual(F.play(won, 0), won, 'no moves after the game is over');

  const lost = F.play({ grid: [[0, 1], [2, 1]], colors: 3, maxMoves: 1, movesLeft: 1, status: 'playing' }, 1);
  assert.strictEqual(lost.status, 'lost');
});

test('newGame uses the difficulty colour count and a limit of par plus slack', () => {
  const g = F.newGame(12, 'hard', seeded(5));
  assert.strictEqual(g.colors, 6);
  assert.strictEqual(g.par, F.par(g.grid, 6));
  assert.strictEqual(g.maxMoves, g.par + F.SETTINGS.hard.slack);
  assert.strictEqual(g.movesLeft, g.maxMoves);
  assert.strictEqual(g.grid.length, 12);
  for (const v of g.grid.flat()) assert.ok(v >= 0 && v < 6);
  const e = F.newGame(12, 'easy', seeded(5));
  assert.strictEqual(e.maxMoves, e.par + F.SETTINGS.easy.slack);
});

function replay(grid, moves) {
  let g = grid;
  for (const c of moves) {
    const next = F.flood(g, c);
    assert.ok(next, 'every solver move changes the board');
    g = next;
  }
  return g;
}

test('greedy solvers really flood the board', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const grid = F.randomBoard(12, 5, seeded(seed));
    for (const strategy of [1, 2, 'elim']) {
      const moves = F.greedy(grid, 5, strategy);
      assert.ok(F.isDone(replay(grid, moves)), `strategy ${strategy} seed ${seed}`);
    }
  }
});

test('par is the best of the greedy runs and the limit is always reachable', () => {
  for (let seed = 1; seed <= 6; seed++) {
    for (const diff of ['easy', 'medium', 'hard']) {
      const g = F.newGame(12, diff, seeded(seed * 7));
      const runs = [1, 2, 'elim'].map((s) => F.greedy(g.grid, g.colors, s).length);
      assert.strictEqual(g.par, Math.min(...runs));
      assert.ok(g.maxMoves >= g.par);
    }
  }
});

test('par is consistent: two boards of a difficulty are close in moves per size', () => {
  const pars = [];
  for (let seed = 1; seed <= 8; seed++) pars.push(F.newGame(12, 'medium', seeded(seed)).par);
  assert.ok(Math.max(...pars) - Math.min(...pars) <= 8, `pars ${pars}`);
});

test('daily board is deterministic for a seed and uses the daily settings', () => {
  const G = require('../shared/gamebox.js');
  const seed = G.dailySeed('flood-it', '2026-12-18');
  const a = F.daily(G.rng(seed));
  const b = F.daily(G.rng(seed));
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.size, F.DAILY.size);
  assert.strictEqual(a.difficulty, F.DAILY.difficulty);
  const c = F.daily(G.rng(G.dailySeed('flood-it', '2026-12-19')));
  assert.notDeepStrictEqual(a.grid, c.grid);
});

test('validState accepts a real game and rejects junk', () => {
  const g = F.newGame(8, 'easy', seeded(3));
  assert.strictEqual(F.validState(g), g);
  assert.strictEqual(F.validState(null), null);
  assert.strictEqual(F.validState({ ...g, size: 9 }), null);
  assert.strictEqual(F.validState({ ...g, grid: g.grid.slice(1) }), null);
  assert.strictEqual(F.validState({ ...g, movesLeft: g.maxMoves + 1 }), null);
});

test('a board can be flooded to one colour by always playing the neighbour colour', () => {
  let state = F.newGame(8, 'easy', seeded(11));
  // Greedy strategy: flood with the colour of an adjacent region each time.
  let guard = 0;
  while (state.status === 'playing' && guard++ < 1000) {
    const [r, c] = [0, 0];
    const region = F.region(state.grid, r, c);
    const neighbour = region
      .flatMap(([y, x]) => [[y + 1, x], [y - 1, x], [y, x + 1], [y, x - 1]])
      .filter(([y, x]) => y >= 0 && x >= 0 && y < 8 && x < 8)
      .map(([y, x]) => state.grid[y][x])
      .find((v) => v !== state.grid[0][0]);
    state = F.play(state, neighbour);
  }
  assert.ok(['won', 'lost'].includes(state.status));
});

console.log('flood-it tests done');
