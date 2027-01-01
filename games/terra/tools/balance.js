#!/usr/bin/env node
/* Plays every chart with simulated players, to set how many lines each one gets.
 *   node tools/balance.js [games per level] [first] [last] [players]
 * A player looks at a few dozen possible lines, weighs what each would gain against how
 * near the ship is, and sails the best one through the real rules.
 *   timid   takes only small, safe pieces: must not get through
 *   fair    a decent player with slow reactions
 *   good    picks bigger pieces and waits for a good moment
 *   sharp   like good, but also foresees where the ship may go, as people do after a few
 *           charts: the line limits are set for this one */
'use strict';
const T = require('../terra.js');

const DT = 1 / 30;
const PLAYERS = {
  timid: { looks: 24, greed: 0, max: 5, margin: 1.5, wait: 4 },
  fair: { looks: 14, greed: 1, max: 100, margin: 0.75, wait: 2 },
  good: { looks: 36, greed: 1, max: 100, margin: 1.05, wait: 7 },
  sharp: { looks: 60, greed: 1, max: 100, margin: 0.45, wait: 5, foresee: 4 },
};

/** Points on the coast, where land meets fog. */
function coast(grid) {
  const out = [];
  for (let i = T.COLS; i < T.SIZE - T.COLS; i++) {
    if (grid[i] !== T.LAND) continue;
    if (grid[i - 1] !== T.LAND || grid[i + 1] !== T.LAND || grid[i - T.COLS] !== T.LAND || grid[i + T.COLS] !== T.LAND) {
      out.push({ x: ((i % T.COLS) + 0.5) * T.CELL, y: (Math.floor(i / T.COLS) + 0.5) * T.CELL });
    }
  }
  return out;
}

/** A straight or bent route from a to b through fog only, or null. */
function route(grid, a, b, bend) {
  const mid = { x: (a.x + b.x) / 2 + bend * (b.y - a.y), y: (a.y + b.y) / 2 - bend * (b.x - a.x) };
  const pts = [a];
  let time = 0;
  for (const to of [mid, b]) {
    const from = pts[pts.length - 1];
    const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 4));
    for (let k = 1; k <= n; k++) {
      const p = { x: from.x + ((to.x - from.x) * k) / n, y: from.y + ((to.y - from.y) * k) / n };
      if (p.x < 1 || p.y < 1 || p.x > T.WIDTH - 1 || p.y > T.HEIGHT - 1) return null;
      const v = grid[T.cellOf(p.x, p.y)];
      if (v === T.LAND && Math.hypot(p.x - a.x, p.y - a.y) > 7) {
        if (Math.hypot(p.x - b.x, p.y - b.y) > 7) return null;
        pts.push(p);
        return { pts, time };
      }
      time += 4 / (v === T.REEF ? T.REEF_SPEED : T.BOAT_SPEED);
      pts.push(p);
    }
  }
  return { pts, time };
}

function danger(s, r) {
  let near = Infinity;
  for (const g of s.ships) for (const p of r.pts) near = Math.min(near, Math.hypot(p.x - g.x, p.y - g.y) - 16);
  return near / (T.shipSpeed(s) * r.time); // above 1: the ship cannot get there in time
}

/** Would this line get through? Sails it a few times, each time with other luck. */
function foreseen(s, pts, times, salt) {
  for (let k = 0; k < times; k++) {
    const c = { ...s, seed: (s.seed + (k + 1) * 977 + salt) >>> 0, boat: { ...s.boat }, route: [], hop: null, line: null, ships: s.ships.map((g) => ({ ...g })) };
    const { lines } = c;
    steer(c, pts);
    for (let t = 0; t < 12 && c.phase === 'play'; t += DT) {
      if (T.step(c, DT).some((e) => e.type === 'torn')) return false;
      if (c.lines < lines || (!c.line && !c.route.length && !c.hop)) break;
    }
  }
  return true;
}

function steer(s, pts) {
  T.press(s, pts[0].x, pts[0].y);
  for (const p of pts) T.drag(s, p.x, p.y);
  T.release(s);
}

function play(level, kind, seed, lines = 60) {
  const P = PLAYERS[kind];
  const s = T.create(level, seed);
  s.lines = lines;
  let rnd = (seed * 2654435761) >>> 0;
  const random = () => { rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0; return rnd / 4294967296; };
  let torn = 0;
  let waited = 0;
  while (s.phase === 'play' && s.time < 600) {
    const shore = coast(s.grid);
    let best = null;
    const list = [];
    for (let i = 0; i < P.looks; i++) {
      const a = shore[Math.floor(random() * shore.length)];
      const b = shore[Math.floor(random() * shore.length)];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 30) continue;
      const r = route(s.grid, a, b, [0, 0, 0.25, -0.25, 0.5, -0.5][Math.floor(random() * 6)]);
      if (!r) continue;
      const safe = danger(s, r);
      if (safe < P.margin * Math.max(0.5, 1 - waited * 0.05)) continue;
      const out = T.survey(s.grid, r.pts, s.ships);
      const gain = out.parted ? 100 : (100 * out.gained) / s.total;
      if (gain > P.max || gain < 1) continue;
      const value = P.greed ? gain * Math.min(1, safe) : safe;
      if (P.foresee) list.push({ r, value: gain, gain });
      else if (!best || value > best.value) best = { r, value, gain };
    }
    if (P.foresee) {
      list.sort((a, b) => b.value - a.value);
      best = list.slice(0, 6).find((o) => foreseen(s, o.r.pts, P.foresee, Math.floor(random() * 1e6))) || null;
    }
    // Poor pieces are worth waiting for a better moment.
    const want = P.greed ? (waited < P.wait ? 14 : waited < P.wait * 2 ? 7 : 1) : 0;
    if (!best || best.gain < want) {
      for (let t = 0; t < 0.4; t += DT) T.step(s, DT);
      waited += 0.4;
      continue;
    }
    waited = 0;
    steer(s, best.r.pts);
    for (let t = 0; t < 12 && s.phase === 'play'; t += DT) {
      const ev = T.step(s, DT);
      if (ev.some((e) => e.type === 'torn')) torn++;
      if (!s.line && !s.route.length && !s.hop) break;
    }
  }
  return { won: s.phase === 'won', used: lines - s.lines, torn, time: s.time, parted: s.parted };
}

module.exports = { play, PLAYERS };

const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

function report(i, n, only) {
  const q = (list, p) => list[Math.min(list.length - 1, Math.floor(p * list.length))];
  const row = [`${i + 1}`.padStart(2), T.LEVELS[i].id.padEnd(15), `lines ${T.LEVELS[i].lines}`];
  for (const kind of only || Object.keys(PLAYERS)) {
    const runs = Array.from({ length: kind === 'timid' ? Math.ceil(n / 5) : n }, (_, k) => play(i, kind, k + 1, 45));
    const used = runs.map((r) => (r.won ? r.used : 99)).sort((a, b) => a - b);
    const win = runs.filter((r) => r.won && r.used <= T.LEVELS[i].lines).length;
    const mean = (f) => (runs.reduce((a, r) => a + f(r), 0) / runs.length).toFixed(1);
    row.push(`${kind} ${Math.round((100 * win) / runs.length)}%, needs ${q(used, 0.25)}/${q(used, 0.5)}/${q(used, 0.75)}, torn ${mean((r) => r.torn)}, ${mean((r) => r.time)} s, parted ${runs.filter((r) => r.parted).length}`);
  }
  return row.join(' | ');
}

if (!isMainThread && workerData && workerData.balance) {
  parentPort.on('message', (i) => parentPort.postMessage({ i, text: report(i, workerData.n, workerData.only) }));
} else if (require.main === module) {
  const n = Number(process.argv[2]) || 20;
  const jobs = T.LEVELS.map((l, i) => i).slice((Number(process.argv[3]) || 1) - 1, Number(process.argv[4]) || T.LEVELS.length);
  const out = new Map();
  const order = [...jobs];
  for (let k = 0; k < Math.min(jobs.length, require('os').cpus().length); k++) {
    const w = new Worker(__filename, { workerData: { balance: true, n, only: process.argv[5] && process.argv[5].split(',') } });
    const next = () => (jobs.length ? w.postMessage(jobs.shift()) : w.terminate());
    w.on('message', ({ i, text }) => {
      out.set(i, text);
      while (order.length && out.has(order[0])) console.log(out.get(order.shift()));
      next();
    });
    next();
  }
}
