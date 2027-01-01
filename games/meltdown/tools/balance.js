#!/usr/bin/env node
/* Finds how strong the ice of each Meltdown level has to be (`power` in levels.js).
 *
 * A simple player builds towers from a random shopping list on the tiles that see
 * most of the channel. Every level is played with many lists; its power is set so
 * that only a small, shrinking share of them wins. Then a search improves the best
 * lists to prove that the level can be won.
 *
 *   node games/meltdown/tools/balance.js           all levels, prints the powers
 *   node games/meltdown/tools/balance.js 3 7       only levels 3 to 7
 *   add --check to test the powers that are in levels.js now
 */
'use strict';
const M = require('../meltdown.js');

function rng(seed) {
  let s = seed;
  for (let i = 0; i < 3; i++) s = (s * 16807) % 2147483647;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const seen = new Map();
/**
 * How much of the channels a tower at (c, r) reaches. A player sees the cracks where a
 * channel will break open, so the lanes of the last wave count too, and so does the way
 * hail takes. Tiles near the fire count a little less.
 */
function sees(map, n, c, r, range) {
  const now = M.openLanes(map, n);
  const id = `${map}|${now}|${c}|${r}|${range}`;
  if (seen.has(id)) return seen.get(id);
  const g = M.geometry[map];
  const L = M.LEVELS[map];
  const over = (path, step) => {
    let sum = 0;
    for (let d = 20; d < path.length - 14; d += step) {
      const q = M.along(path, d);
      if (Math.hypot(q.x - M.mid(c), q.y - M.mid(r)) <= range) sum += 1.1 - 0.3 * (d / path.length);
    }
    return sum;
  };
  let sum = 0;
  for (const i of now) sum += over(g.paths[i], 10);
  for (const i of M.openLanes(map, L.waves)) {
    sum += over(g.paths[i], 10);
    if (L.kinds.includes('hail')) sum += over(g.air[i], 10) * 1.2;
  }
  seen.set(id, sum);
  return sum;
}

function bestTile(s, kind) {
  let best = null;
  for (let c = 0; c < M.COLS; c++) {
    for (let r = 0; r < M.ROWS; r++) {
      if (M.blocked(s, c, r)) continue;
      const near = s.towers.filter((t) => t.kind !== 'furnace' && Math.abs(t.c - c) < 2 && Math.abs(t.r - r) < 2);
      let v;
      if (kind === 'furnace') v = near.reduce((a, t) => a + t.paid, 0);
      else {
        v = sees(s.map, s.wave + 1, c, r, M.TOWERS[kind].levels[0].range);
        if (s.towers.some((t) => t.kind === 'furnace' && Math.abs(t.c - c) < 2 && Math.abs(t.r - r) < 2)) v *= 1.3;
        if (kind === 'salt' || kind === 'wind') v *= 1 + 0.15 * near.length;
        // Two of the same helper on one spot are wasted.
        if (kind === 'salt' && near.some((t) => t.kind === 'salt')) v *= 0.3;
      }
      if (!best || v > best.v) best = { c, r, v };
    }
  }
  return best;
}

/**
 * Play a level with a shopping list: tower kinds, or 'up0' / 'up1' to upgrade
 * the dearest tower that is not finished (and which form it takes). The list repeats.
 */
function play(map, list) {
  const s = M.create(map);
  let i = 0;
  const spend = () => {
    for (let guard = 0; guard < 80; guard++) {
      const open = s.towers.filter((t) => t.level < 3);
      let want = list[i % list.length];
      if (!want.startsWith('up') && M.forbidden(s, want)) {
        if (M.forbidden(s, want) === 'ban') { i++; continue; }
        want = 'up0';
      }
      if (want.startsWith('up')) {
        if (!open.length) { i++; if (list.every((w) => w.startsWith('up') || M.forbidden(s, w))) return; continue; }
        open.sort((a, b) => b.paid - a.paid || a.id - b.id);
        if (!M.upgrade(s, open[0], want === 'up1' ? 1 : 0)) return;
      } else {
        if (s.heat < M.price(s, want)) return;
        const at = bestTile(s, want);
        if (!at) { i++; continue; }
        M.build(s, want, at.c, at.r);
      }
      i++;
    }
  };
  while (s.phase === 'build') {
    spend();
    M.callWave(s);
    let k = 0;
    while (s.phase === 'wave') {
      M.step(s, 1 / 20);
      if (++k % 60 === 0) spend(); // also while a wave is running
    }
  }
  return s;
}

const score = (s) => (s.phase === 'won' ? 1000 + s.fire / M.fireMax(s) : s.wave / M.lastWave(s));

function randomList(rnd) {
  const list = [rnd() < 0.7 ? 'brazier' : rnd() < 0.5 ? 'lens' : 'steam'];
  const weight = M.TOWER_IDS.map(() => rnd() * rnd());
  const sum = weight.reduce((a, b) => a + b, 0);
  const ups = 0.35 + rnd() * 0.3;
  for (let j = 0; j < 17; j++) {
    if (rnd() < ups) { list.push(rnd() < 0.5 ? 'up0' : 'up1'); continue; }
    let x = rnd() * sum;
    let k = 0;
    while (k < weight.length - 1 && (x -= weight[k]) > 0) k++;
    list.push(M.TOWER_IDS[k]);
  }
  return list;
}

/** Share of random lists that should win level n (from 0). */
const target = (n) => 0.5 * Math.pow(0.03 / 0.5, n / (M.LEVELS.length - 1));

const LISTS = 90;

function rate(map, lists) {
  const results = lists.map((list) => ({ list, s: play(map, list) })).sort((a, b) => score(b.s) - score(a.s));
  return { results, won: results.filter((r) => r.s.phase === 'won').length / lists.length };
}

function improve(map, pool, rnd, rounds) {
  let top = pool.slice(0, 6).map((r) => ({ list: r.list, v: score(r.s), s: r.s }));
  for (let i = 0; i < rounds && top[0].v < 1001; i++) {
    const base = top[Math.floor(rnd() * top.length)];
    const list = [...base.list];
    for (let k = 0; k < 1 + rnd() * 3; k++) {
      const all = [...M.TOWER_IDS, 'up0', 'up1', 'up0', 'up1'];
      const at = Math.floor(rnd() * list.length);
      if (rnd() < 0.3) list.splice(at, 1); else if (rnd() < 0.5) list.splice(at, 0, all[Math.floor(rnd() * all.length)]); else list[at] = all[Math.floor(rnd() * all.length)];
    }
    if (!list.length || list.every((w) => w.startsWith('up'))) continue;
    const s = play(map, list);
    top = [...top, { list, v: score(s), s }].sort((a, b) => b.v - a.v).slice(0, 6);
  }
  return top[0];
}

module.exports = { play, randomList, rng };

if (require.main === module) {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--')).map(Number);
  const check = process.argv.includes('--check');
  for (let map = (args[0] || 1) - 1; map < (args[1] || args[0] || M.LEVELS.length); map++) {
    const L = M.LEVELS[map];
    const rnd = rng(map * 101 + 7);
    const lists = Array.from({ length: LISTS }, () => randomList(rnd));
    if (!check) {
      let lo = 0.15;
      let hi = 4;
      for (let k = 0; k < 7; k++) {
        L.power = Math.sqrt(lo * hi);
        if (rate(map, lists).won > target(map)) lo = L.power; else hi = L.power;
      }
      L.power = Math.round(lo * 100) / 100;
    }
    const { results, won } = rate(map, lists);
    const best = improve(map, results, rnd, 150);
    const solo = M.TOWER_IDS.slice(0, 3).filter((k) => !M.forbidden(M.create(map), k))
      .map((k) => { const s = play(map, [k, 'up0', 'up1']); return `${k} ${s.phase === 'won' ? `won ${s.fire}` : `lost ${s.wave}`}`; });
    console.log(`${map + 1} ${L.name}: power ${L.power}, ${Math.round(won * 100)}% of lists win (want ${Math.round(target(map) * 100)}%), `
      + `median wave ${results[LISTS >> 1].s.wave}/${L.waves}, best ${best.s.phase} ${best.s.fire}/${M.fireMax(best.s)}; alone: ${solo.join(', ')}; ${Math.round(best.s.time)} s`);
    console.log(`   ${best.list.join(' ')}`);
  }
}
