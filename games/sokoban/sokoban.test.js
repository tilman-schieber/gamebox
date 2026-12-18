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

test('every built-in level is solvable within par, and par is the fewest moves', () => {
  for (const lvl of LEVELS) {
    const level = S.parse(lvl.lines);
    const moves = S.solveMoves(level, null, 3000000);
    assert.ok(moves, `${lvl.name} has no solution`);
    const end = replay(level, moves);
    assert.ok(end && S.isWon(level, end.boxes), `${lvl.name} solution does not win`);
    assert.strictEqual(moves.length, lvl.par, `${lvl.name} par is ${lvl.par}, fewest moves ${moves.length}`);
  }
});

test('the move solver beats or matches the push solver', () => {
  const level = S.parse(LEVELS.find((l) => l.name === 'Hard 2').lines);
  const byMoves = S.solveMoves(level);
  const byPushes = S.solve(level, 2000000);
  assert.ok(byMoves.length <= byPushes.length);
});

test('solvers start from a given state', () => {
  const level = S.parse(['#######', '#.$ @ #', '#######']);
  const from = { player: [1, 3], boxes: [[1, 2]] };
  assert.deepStrictEqual(S.solveMoves(level, from), ['left']);
  assert.deepStrictEqual(S.solve(level, 1000, from), ['left']);
});

test('the move solver gives up at its state cap', () => {
  const level = S.parse(LEVELS.find((l) => l.name === 'Hard 1').lines);
  assert.strictEqual(S.solveMoves(level, null, 50), null);
});

test('a crate in a corner off target is a deadlock; on a target it is not', () => {
  const level = S.parse(['#####', '#  .#', '# $@#', '#####']);
  assert.strictEqual(S.cornerDeadlock(level, [[2, 1]]), 0);
  assert.strictEqual(S.cornerDeadlock(level, [[1, 3]]), -1);
  assert.strictEqual(S.cornerDeadlock(level, [[2, 2]]), -1);
  assert.strictEqual(S.solveMoves(level, { player: [2, 3], boxes: [[2, 1]] }), null);
});

test('dead cells are the floor a crate can never leave for a target', () => {
  const level = S.parse(['#####', '#  .#', '# $@#', '#####']);
  const dead = S.deadCells(level);
  assert.ok(dead.has(2 * level.w + 1), 'bottom-left corner is dead');
  assert.ok(!dead.has(1 * level.w + 3), 'target is alive');
});

test('pushes are counted separately from moves', () => {
  const level = S.parse(['#######', '#.$  @#', '#######']);
  assert.strictEqual(S.countPushes(level, level, ['left', 'left', 'left']), 1);
});

test('groups come from level names', () => {
  assert.strictEqual(S.group({ name: 'Medium 4' }), 'medium');
  assert.deepStrictEqual([...new Set(LEVELS.map(S.group))], ['easy', 'medium', 'hard']);
});

test('the daily level is a Medium or Hard level and the same for a date', () => {
  const G = require('../shared/gamebox.js');
  const pick = (date) => S.dailyIndex(LEVELS, G.rng(G.dailySeed('sokoban', date)));
  assert.strictEqual(pick('2026-12-18'), pick('2026-12-18'));
  const seen = new Set();
  for (let d = 0; d < 60; d++) {
    const i = pick(G.addDays('2026-01-01', d));
    assert.ok(['medium', 'hard'].includes(S.group(LEVELS[i])));
    seen.add(i);
  }
  assert.ok(seen.size > 10, 'dailies vary');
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
