const assert = require('node:assert');
const { test } = require('node:test');
const G = require('./gamebox.js');

function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    map: m,
  };
}

test('store namespaces keys and round-trips JSON', () => {
  const s = fakeStorage();
  G._setStorage(s);
  const st = G.store('demo');
  st.set('x', { a: 1 });
  assert.deepStrictEqual(st.get('x'), { a: 1 });
  assert.ok(s.map.has('gamebox:demo:x'));
  assert.strictEqual(st.get('missing', 5), 5);
});

test('migrate moves an old key once and removes it', () => {
  const s = fakeStorage();
  G._setStorage(s);
  s.setItem('old-best', '123');
  const st = G.store('demo');
  st.migrate('old-best', 'best', Number);
  assert.strictEqual(st.get('best'), 123);
  assert.strictEqual(s.getItem('old-best'), null);
  // An existing new value is not overwritten.
  s.setItem('old-best', '5');
  st.migrate('old-best', 'best', Number);
  assert.strictEqual(st.get('best'), 123);
});

test('dates: addDays, dayNumber, weekday', () => {
  assert.strictEqual(G.addDays('2026-03-01', -1), '2026-02-28');
  assert.strictEqual(G.addDays('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(G.dayNumber('2026-01-01'), 1);
  assert.strictEqual(G.dayNumber('2026-12-18'), 352);
  assert.strictEqual(G.weekday('2026-12-18'), 5); // a Friday
});

test('rng and dailySeed are deterministic', () => {
  const a = G.rng(42), b = G.rng(42);
  for (let i = 0; i < 5; i++) assert.strictEqual(a(), b());
  assert.strictEqual(G.dailySeed('x', '2026-01-01'), G.dailySeed('x', '2026-01-01'));
  assert.notStrictEqual(G.dailySeed('x', '2026-01-01'), G.dailySeed('y', '2026-01-01'));
  assert.notStrictEqual(G.dailySeed('x', '2026-01-01'), G.dailySeed('x', '2026-01-02'));
});

test('formatTime', () => {
  assert.strictEqual(G.formatTime(0), '0:00');
  assert.strictEqual(G.formatTime(75.9), '1:15');
  assert.strictEqual(G.formatTime(3725), '1:02:05');
});

test('applyResult tracks played, wins, streaks and low bests', () => {
  let s = G.emptyStats();
  let r = G.applyResult(s, { mode: 'easy', won: true, value: 90 });
  assert.strictEqual(r.newBest, false); // first result is not "new"
  assert.strictEqual(r.best, 90);
  r = G.applyResult(r.stats, { mode: 'easy', won: true, value: 80 });
  assert.strictEqual(r.newBest, true);
  r = G.applyResult(r.stats, { mode: 'easy', won: false, value: 10 });
  assert.strictEqual(r.best, 80); // a loss never sets a low best
  const m = r.stats.modes.easy;
  assert.deepStrictEqual([m.played, m.won, m.streak, m.maxStreak], [3, 2, 0, 2]);
});

test('applyResult: high scores count without a win, noBest skips', () => {
  let r = G.applyResult(null, { won: false, value: 500, better: 'high' });
  r = G.applyResult(r.stats, { won: false, value: 700, better: 'high' });
  assert.strictEqual(r.best, 700);
  assert.strictEqual(r.newBest, true);
  r = G.applyResult(r.stats, { won: true, value: 900, better: 'high', noBest: true });
  assert.strictEqual(r.best, 700);
});

test('daily streak counts consecutive solved days and records once per day', () => {
  let s = null;
  for (const d of ['2026-01-01', '2026-01-02', '2026-01-03']) {
    s = G.applyResult(s, { mode: 'daily', won: true, value: 1, daily: d }).stats;
  }
  assert.strictEqual(s.daily.streak, 3);
  s = G.applyResult(s, { mode: 'daily', won: true, value: 1, daily: '2026-01-03' }).stats;
  assert.strictEqual(s.daily.played, 3); // a replay of the same day is not counted again
  assert.strictEqual(s.modes.daily.played, 3);
  s = G.applyResult(s, { mode: 'daily', won: true, value: 1, daily: '2026-01-05' }).stats;
  assert.strictEqual(s.daily.streak, 1);
  assert.strictEqual(s.daily.maxStreak, 3);
  assert.strictEqual(G.currentDailyStreak(s, '2026-01-06'), 1);
  assert.strictEqual(G.currentDailyStreak(s, '2026-01-07'), 0);
  assert.ok(G.dailyResult(s, '2026-01-05').won);
});

test('daily variants: each counts once, the day once for the streak', () => {
  const G = require('./gamebox.js');
  let st = G.emptyStats();
  const rec = (r) => { const o = G.applyResult(st, r, r.daily); st = o.stats; return o; };
  rec({ mode: 'daily-hard', daily: '2026-12-17', variant: 'hard', won: true, value: 300 });
  rec({ mode: 'daily-easy', daily: '2026-12-18', variant: 'easy', won: false, value: 50 });
  assert.equal(st.daily.streak, 1); // another daily of the day can still keep it
  rec({ mode: 'daily-hard', daily: '2026-12-18', variant: 'hard', won: true, value: 400 });
  assert.equal(st.daily.streak, 2);
  assert.equal(st.daily.played, 2);
  assert.equal(st.daily.won, 2);
  rec({ mode: 'daily-medium', daily: '2026-12-18', variant: 'medium', won: true, value: 200 });
  assert.equal(st.daily.streak, 2);
  assert.equal(st.daily.won, 2);
  assert.deepEqual(Object.keys(st.daily.days['2026-12-18'].variants).sort(), ['easy', 'hard', 'medium']);
  assert.equal(st.modes['daily-medium'].played, 1);
  // Replaying a variant already recorded changes nothing.
  rec({ mode: 'daily-medium', daily: '2026-12-18', variant: 'medium', won: true, value: 100 });
  assert.equal(st.modes['daily-medium'].played, 1);
  assert.equal(st.modes['daily-medium'].best, 200);
});
