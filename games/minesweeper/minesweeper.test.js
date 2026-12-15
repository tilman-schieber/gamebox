const assert = require('node:assert');
const { test } = require('node:test');
const M = require('./minesweeper.js');

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function boardWithMines(rows, cols, mines) {
  const b = M.create(rows, cols);
  for (const [r, c] of mines) b.mine[r][c] = true;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      b.count[r][c] = M.neighbors(b, r, c).filter(([y, x]) => b.mine[y][x]).length;
    }
  }
  return b;
}

test('counts adjacent mines', () => {
  const b = boardWithMines(3, 3, [[0, 0], [2, 2]]);
  assert.strictEqual(b.count[1][1], 2);
  assert.strictEqual(b.count[0][1], 1);
  assert.strictEqual(b.count[0][2], 0);
});

test('first open is always safe and mines are placed exactly', () => {
  for (const level of Object.keys(M.LEVELS)) {
    for (let seed = 1; seed <= 20; seed++) {
      const { rows, cols, mines } = M.LEVELS[level];
      const b = M.create(rows, cols);
      const r = seed % rows;
      const c = (seed * 3) % cols;
      M.place(b, mines, r, c, seeded(seed));
      assert.strictEqual(b.mine.flat().filter(Boolean).length, mines);
      assert.strictEqual(b.mine[r][c], false);
      for (const [y, x] of M.neighbors(b, r, c)) assert.strictEqual(b.mine[y][x], false);
    }
  }
});

test('reveal of a zero cell opens the connected area', () => {
  // A single mine in the bottom-right corner of a 4x4 board.
  const b = boardWithMines(4, 4, [[3, 3]]);
  assert.strictEqual(M.reveal(b, 0, 0), 'ok');
  assert.ok(b.open.flat().filter(Boolean).length >= 12, 'most of the board opens');
  assert.strictEqual(b.open[3][3], false, 'mine stays closed');
});

test('revealing a mine returns mine', () => {
  const b = boardWithMines(2, 2, [[1, 1]]);
  assert.strictEqual(M.reveal(b, 1, 1), 'mine');
});

test('flags block opening and can be toggled off', () => {
  const b = boardWithMines(2, 2, []);
  M.toggleFlag(b, 0, 0);
  assert.strictEqual(M.reveal(b, 0, 0), 'ok');
  assert.strictEqual(b.open[0][0], false);
  M.toggleFlag(b, 0, 0);
  assert.strictEqual(b.flag[0][0], false);
});

test('game flow: first open starts play, a mine loses, clearing wins', () => {
  const lost = M.newGame('small', seeded(3));
  assert.strictEqual(lost.status, 'ready');
  M.open(lost, 0, 0);
  assert.strictEqual(lost.status, 'playing');
  const mine = lost.board.mine.flat().findIndex(Boolean);
  const [mr, mc] = [Math.floor(mine / lost.board.cols), mine % lost.board.cols];
  M.open(lost, mr, mc);
  assert.strictEqual(lost.status, 'lost');

  const won = M.newGame('small', seeded(4));
  M.open(won, 4, 4);
  for (let r = 0; r < won.board.rows; r++) {
    for (let c = 0; c < won.board.cols; c++) {
      if (!won.board.mine[r][c] && won.status === 'playing') M.open(won, r, c);
    }
  }
  assert.strictEqual(won.status, 'won');
});

test('mines left counts flags', () => {
  const b = boardWithMines(3, 3, [[0, 0]]);
  M.toggleFlag(b, 2, 2);
  assert.strictEqual(M.flagCount(b), 1);
});

console.log('minesweeper tests done');
