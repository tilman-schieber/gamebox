const assert = require('node:assert');
const { test } = require('node:test');
const S = require('./sokoban.js');
const LEVELS = require('./levels.js');

function replay(level, moves) {
  let state = { player: level.player, boxes: level.boxes };
  for (const dir of moves) {
    state = S.step(level, state, dir);
    if (!state) return null;
  }
  return state;
}

test('parse and toLines round-trip a level', () => {
  const lines = ['#####', '#.$@#', '#####'];
  assert.deepStrictEqual(S.toLines(S.parse(lines)), lines);
});

test('a box cannot be pushed into a wall or another box', () => {
  const level = S.parse(['#####', '#$$@#', '#####']);
  // Player pushes left: the box at (1,2) would have to go into the box at (1,1).
  assert.strictEqual(S.step(level, { player: [1, 3], boxes: level.boxes }, 'left'), null);
});

test('walking into a wall is blocked', () => {
  const level = S.parse(['###', '#@#', '###']);
  assert.strictEqual(S.step(level, { player: [1, 1], boxes: [] }, 'up'), null);
});

test('pushing moves the box and the player', () => {
  const level = S.parse(['#####', '#.$@#', '#####']);
  const next = S.step(level, { player: [1, 3], boxes: level.boxes }, 'left');
  assert.deepStrictEqual(next.player, [1, 2]);
  assert.deepStrictEqual(next.boxes, [[1, 1]]);
  assert.ok(S.isWon(level, next.boxes));
});

test('solver finds a short solution for a one-push level', () => {
  const level = S.parse(['#####', '#.$@#', '#####']);
  assert.deepStrictEqual(S.solve(level), ['left']);
});

test('solver returns the right moves for a two-box level', () => {
  const level = S.parse(['#######', '#  .  #', '# $@$ #', '#  .  #', '#######']);
  const moves = S.solve(level);
  assert.ok(moves, 'solvable');
  const end = replay(level, moves);
  assert.ok(end && S.isWon(level, end.boxes));
});

test('every built-in level is solvable and its par matches the solver', () => {
  for (const lvl of LEVELS) {
    const level = S.parse(lvl.lines);
    const moves = S.solve(level, 2000000);
    assert.ok(moves, `${lvl.name} has no solution`);
    const end = replay(level, moves);
    assert.ok(end && S.isWon(level, end.boxes), `${lvl.name} solution does not win`);
    assert.strictEqual(moves.length, lvl.par, `${lvl.name} par is ${lvl.par}, solver found ${moves.length}`);
  }
});

test('level set has names, pars and sensible size', () => {
  assert.ok(LEVELS.length >= 20, `only ${LEVELS.length} levels`);
  const names = new Set(LEVELS.map((l) => l.name));
  assert.strictEqual(names.size, LEVELS.length, 'names are unique');
  for (const l of LEVELS) {
    assert.ok(l.par > 0, `${l.name} par`);
    const boxes = l.lines.join('').split('').filter((ch) => ch === '$' || ch === '*').length;
    const targets = l.lines.join('').split('').filter((ch) => ch === '.' || ch === '*' || ch === '+').length;
    assert.strictEqual(boxes, targets, `${l.name} box and target count`);
  }
});

console.log('sokoban tests done');
