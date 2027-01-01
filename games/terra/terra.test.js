const assert = require('node:assert');
const { test } = require('node:test');
const T = require('./terra.js');
const { play } = require('./tools/balance.js');

const DT = 1 / 60;

/** The open bay with the ships where a test wants them, standing still. */
function bay(ships = [{ x: 300, y: 420 }], level = 5) {
  const s = T.create(level);
  s.ships = ships.map((g) => ({ a: 0, bend: 0, phase: 0, ...g }));
  return s;
}

/** Draw a route and sail it, with the ships held in place. */
function sail(s, points, seconds = 12) {
  const [a, ...rest] = points;
  const ships = s.ships.map((g) => ({ ...g }));
  const events = [];
  T.press(s, a[0], a[1]);
  for (const p of rest) T.drag(s, p[0], p[1]);
  T.release(s);
  for (let t = 0; t < seconds; t += DT) {
    events.push(...T.step(s, DT));
    s.ships.forEach((g, i) => Object.assign(g, ships[i]));
    if (!s.line && !s.hop && !s.route.length) break;
  }
  return events;
}

const types = (events) => events.map((e) => e.type);

test('levels: thirty charts with sane numbers and unique ids', () => {
  assert.strictEqual(T.LEVELS.length, 30);
  assert.strictEqual(new Set(T.LEVELS.map((l) => l.id)).size, 30);
  for (let k = 0; k < T.SEAS.length; k++) assert.strictEqual(T.LEVELS.filter((l) => l.sea === k).length, 6);
  for (const l of T.LEVELS) assert.ok(l.target >= 70 && l.target <= 82 && l.lines >= 5 && l.lines <= 20, l.id);
});

test('every chart is one stretch of fog with the ships in it', () => {
  T.LEVELS.forEach((l, i) => {
    const s = T.create(i, 3);
    const { sizes, label } = T.regions(s.grid);
    const main = sizes.indexOf(Math.max(...sizes));
    assert.ok(sizes[main] / s.total > 0.995, `${l.id} falls apart`);
    assert.strictEqual(s.ships.length, l.ships);
    for (const g of s.ships) assert.strictEqual(label[T.cellOf(g.x, g.y)], main, l.id);
    assert.strictEqual(s.grid[T.cellOf(s.boat.x, s.boat.y)], T.LAND);
  });
});

test('a closed line turns the side without the ship into land', () => {
  const s = bay();
  const events = sail(s, [[120, 2], [120, 250], [120, 498]]);
  assert.deepStrictEqual(types(events), ['launch', 'claim']);
  assert.ok(T.percent(s) > 30 && T.percent(s) < 36, String(T.percent(s)));
  assert.strictEqual(s.grid[T.cellOf(60, 250)], T.LAND);
  assert.strictEqual(s.grid[T.cellOf(240, 250)], T.FOG);
  assert.strictEqual(s.lines, T.LEVELS[5].lines - 1);
});

test('with the ship on the small side, the big side is charted', () => {
  const s = bay([{ x: 60, y: 250 }]);
  const events = sail(s, [[120, 2], [120, 250], [120, 498]]);
  assert.ok(T.percent(s) > 60);
  assert.strictEqual(s.grid[T.cellOf(60, 250)], T.FOG);
  assert.ok(events.find((e) => e.type === 'claim').score > 5000);
});

test('a ship on the line tears it: a line is gone, nothing is charted, the boat is back', () => {
  const s = bay([{ x: 120, y: 250 }]);
  const events = sail(s, [[120, 2], [120, 498]]);
  assert.deepStrictEqual(types(events), ['launch', 'torn']);
  assert.strictEqual(s.charted, 0);
  assert.strictEqual(s.lines, T.LEVELS[5].lines - 1);
  assert.strictEqual(s.grid[T.cellOf(s.boat.x, s.boat.y)], T.LAND);
});

test('a line that parts two ships wins at once', () => {
  const s = bay([{ x: 60, y: 250 }, { x: 300, y: 250 }], 12);
  const events = sail(s, [[180, 2], [180, 498]]);
  assert.deepStrictEqual(types(events), ['launch', 'claim', 'won']);
  assert.ok(s.parted);
});

test('two ships on the same side do not count as parted', () => {
  const s = bay([{ x: 280, y: 200 }, { x: 300, y: 300 }], 12);
  sail(s, [[150, 2], [150, 498]]);
  assert.strictEqual(s.phase, 'play');
});

test('an isle ends the line; from there a second line closes the ring', () => {
  const s = bay([{ x: 300, y: 430 }], 7); // isle in the middle
  sail(s, [[2, 250], [180, 250]]);
  const small = T.percent(s);
  assert.ok(small > 0 && small < 3);
  sail(s, [[180, 245], [180, 2]]);
  assert.ok(T.percent(s) > 12, String(T.percent(s)));
  assert.strictEqual(s.lines, T.LEVELS[7].lines - 2);
});

test('going back along the line winds it in and costs nothing', () => {
  const s = bay();
  const events = sail(s, [[120, 2], [120, 100], [120, 2]]);
  assert.deepStrictEqual(types(events), ['launch', 'back']);
  assert.strictEqual(s.lines, T.LEVELS[5].lines);
  assert.strictEqual(s.charted, 0);
});

test('a loop in the line is dropped', () => {
  const s = bay();
  T.press(s, 100, 2);
  for (const [x, y] of [[100, 120], [160, 120], [160, 70], [60, 70]]) T.drag(s, x, y);
  for (let t = 0; t < 4; t += DT) { T.step(s, DT); s.ships[0].x = 300; s.ships[0].y = 420; }
  assert.ok(s.line);
  assert.ok(s.line.every((p) => p.y < 80), 'the loop is still there');
});

test('a finger lifted just short of the coast still lands', () => {
  const s = bay();
  assert.ok(types(sail(s, [[120, 2], [120, 478]])).includes('claim'));
});

test('a touch in the fog starts from the nearest coast', () => {
  const s = bay();
  T.press(s, 60, 250);
  for (let t = 0; t < 0.5; t += DT) T.step(s, DT);
  assert.ok(s.line && s.line[0].x < 12 && Math.abs(s.line[0].y - 250) < 6);
});

test('reefs slow the boat down', () => {
  const time = (level, y) => {
    const s = bay([{ x: 300, y: 430 }], level);
    sail(s, [[2, y], [358, y]], 20);
    return s.time;
  };
  assert.ok(time(18, 250) > time(5, 250) + 0.8);
});

test('the last line decides', () => {
  const s = bay();
  s.lines = 1;
  const events = sail(s, [[2, 40], [40, 2]]);
  assert.deepStrictEqual(types(events), ['launch', 'claim', 'over']);
  assert.strictEqual(T.stars(s), 0);
});

test('ships stay in the fog, whatever is charted around them', () => {
  for (const level of [0, 11, 17, 29]) {
    const s = T.create(level, 9);
    for (let t = 0; t < 60; t += DT) {
      T.step(s, DT);
      for (const g of s.ships) assert.notStrictEqual(s.grid[T.cellOf(g.x, g.y)], T.LAND, `${level} at ${t}`);
    }
  }
});

test('a hunting ship finds a line that stays open', () => {
  const s = T.create(23, 4);
  T.press(s, 180, 2);
  T.drag(s, 180, 120);
  const events = [];
  for (let t = 0; t < 30 && s.lines === T.LEVELS[23].lines; t += DT) events.push(...T.step(s, DT));
  assert.ok(types(events).includes('torn'));
});

test('ships get faster where the chart says so, but only up to a point', () => {
  const s = T.create(9);
  const calm = T.shipSpeed(s);
  s.time = 30;
  assert.ok(T.shipSpeed(s) > calm);
  s.time = 6000;
  assert.ok(T.shipSpeed(s) < calm * 1.5);
});

test('big pieces are worth more than the same land in small ones', () => {
  assert.ok(T.points(40) > 3 * 4 * T.points(10) / 4);
  assert.ok(T.points(40) > 4 * T.points(10));
});

test('a saved game comes back the same; broken saves do not', () => {
  const s = bay();
  sail(s, [[120, 2], [120, 498]]);
  const back = T.unpack(JSON.parse(JSON.stringify(T.pack(s))));
  assert.deepStrictEqual(back.grid, s.grid);
  assert.strictEqual(back.charted, s.charted);
  assert.ok(Math.abs(back.boat.x - s.boat.x) < 1e-9);
  T.press(back, 60, 250);
  T.step(back, DT);
  assert.strictEqual(T.unpack(null), null);
  assert.strictEqual(T.unpack({ ...T.pack(s), grid: [0, 5] }), null);
  assert.strictEqual(T.unpack({ ...T.pack(s), id: 'nowhere' }), null);
});

test('small safe pieces do not get through a chart, bold ones do', () => {
  for (const level of [0, 9, 20]) {
    const { lines } = T.LEVELS[level];
    for (let seed = 1; seed <= 2; seed++) assert.ok(!play(level, 'timid', seed, lines).won, `timid wins ${level}`);
    assert.ok([1, 2, 3, 4, 5, 6].some((seed) => play(level, 'sharp', seed, lines).won), `nobody wins ${level}`);
  }
});

test('the sketch of a finished map keeps its coast; broken ones are refused', () => {
  const s = bay();
  sail(s, [[120, 2], [120, 498]]);
  const cells = T.unsketch(T.sketch(s.grid));
  const at = (x, y) => cells[Math.floor(y / T.SKETCH.k) * T.SKETCH.cols + Math.floor(x / T.SKETCH.k)];
  assert.strictEqual(at(60, 250), 1);
  assert.strictEqual(at(240, 250), 0);
  assert.strictEqual(T.unsketch(undefined), null);
  assert.strictEqual(T.unsketch('1.2.x'), null);
});

test('stars count the lines left', () => {
  const s = bay();
  s.phase = 'won';
  assert.deepStrictEqual([0, 1, 2, 5].map((n) => { s.lines = n; return T.stars(s); }), [1, 2, 3, 3]);
});
