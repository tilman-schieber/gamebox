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

function playing(rows, cols, mines) {
  return { board: boardWithMines(rows, cols, mines), mines: mines.length, status: 'playing' };
}

test('chord opens the other neighbours when the flags match', () => {
  // Mine at (0,0); (1,1) shows 1. Opening (2,2), a zero, floods the rest.
  const s = playing(4, 4, [[0, 0]]);
  s.board.open[1][1] = true;
  M.toggleFlag(s.board, 0, 0);
  M.chord(s, 1, 1);
  for (const [y, x] of M.neighbors(s.board, 1, 1)) {
    assert.strictEqual(s.board.open[y][x], !(y === 0 && x === 0));
  }
  assert.strictEqual(s.status, 'won');
});

test('chord does nothing when the flags do not match', () => {
  const s = playing(3, 3, [[0, 0]]);
  s.board.open[1][1] = true;
  M.chord(s, 1, 1);
  assert.strictEqual(s.board.open.flat().filter(Boolean).length, 1);
  assert.strictEqual(s.status, 'playing');
});

test('chord with a wrong flag hits the mine and loses', () => {
  const s = playing(3, 3, [[0, 0]]);
  s.board.open[1][1] = true;
  M.toggleFlag(s.board, 2, 2);
  M.chord(s, 1, 1);
  assert.strictEqual(s.status, 'lost');
  assert.strictEqual(s.board.open[0][0], true);
});

const Gamebox = require('../shared/gamebox.js');

test('a lost game remembers the mine that was hit', () => {
  const s = { board: boardWithMines(3, 3, [[0, 0]]), mines: 1, status: 'playing' };
  M.open(s, 0, 0);
  assert.strictEqual(s.status, 'lost');
  assert.deepStrictEqual(s.hit, [0, 0]);

  const t = { board: boardWithMines(3, 3, [[0, 0]]), mines: 1, status: 'playing' };
  t.board.open[1][1] = true;
  M.toggleFlag(t.board, 2, 2);
  M.chord(t, 1, 1);
  assert.deepStrictEqual(t.hit, [0, 0]);
});

test('remaining goes negative with too many flags', () => {
  const s = { board: boardWithMines(3, 3, [[0, 0]]), mines: 1, status: 'playing' };
  M.toggleFlag(s.board, 1, 1);
  M.toggleFlag(s.board, 2, 2);
  assert.strictEqual(M.remaining(s), -1);
});

test('daily board is the same for a date and starts on an opened zero', () => {
  const make = (key) => M.daily(Gamebox.rng(Gamebox.dailySeed('minesweeper', key)));
  const a = make('2026-12-18');
  const b = make('2026-12-18');
  assert.deepStrictEqual(M.serialize(a), M.serialize(b));
  assert.notDeepStrictEqual(make('2026-12-19').board.mine, a.board.mine);
  const [r, c] = a.start;
  assert.strictEqual(a.status, 'playing');
  assert.strictEqual(a.board.count[r][c], 0);
  assert.strictEqual(a.board.mine[r][c], false);
  assert.strictEqual(a.board.open[r][c], true);
  assert.strictEqual(a.board.mine.flat().filter(Boolean).length, M.LEVELS.medium.mines);
  assert.ok(a.board.open.flat().filter(Boolean).length >= 9, 'the start opens an area');
});

test('serialize drops the rng and survives JSON', () => {
  const s = M.newGame('small', seeded(4));
  M.open(s, 4, 4);
  const copy = M.serialize(s);
  assert.strictEqual(copy.rng, undefined);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(copy)).board, s.board);
});

console.log('minesweeper tests done');
