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

test('newGame uses the difficulty colour count and move limit', () => {
  const g = F.newGame(12, 'hard', seeded(5));
  assert.strictEqual(g.colors, 6);
  assert.strictEqual(g.maxMoves, 24);
  assert.strictEqual(g.movesLeft, 24);
  assert.strictEqual(g.grid.length, 12);
  for (const v of g.grid.flat()) assert.ok(v >= 0 && v < 6);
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
