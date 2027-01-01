/* Meltdown: the campaign. Twenty levels in four regions, and the waves they send.
 *
 * Lanes are lists of corner tiles [column, row] on a 9 x 12 map. The first lies
 * outside the map, the last is the fire. A lane is { path, from, until }: it is
 * used from wave `from` on and up to wave `until`, so channels can break open
 * in the middle of a level. Its tiles are never free to build on.
 *
 * `power` scales how much heat the ice of a level takes. tools/balance.js finds
 * it by playing each level many times; run that after changing anything here.
 */
(function () {
  'use strict';

  const REGIONS = [
    { id: 'valley', name: 'Pine Valley' },
    { id: 'lakes', name: 'Frozen Lakes' },
    { id: 'glacier', name: 'Fog Glacier' },
    { id: 'peak', name: 'Storm Peak' },
  ];

  const lane = (path, from = 1, until = Infinity) => ({ path, from, until });

  // kinds: the ice of a level, in the order in which its waves bring it in.
  // trees: share of the free tiles that are taken by trees and rocks.
  // rules: { towers: most towers at once, ban: [tower], fire: size of the fire, rush: seconds between waves }
  const LEVELS = [
    // ---------- Pine Valley
    {
      name: 'Pine Pass', region: 0, waves: 10, heat: 130, power: 1.14, trees: 0.16,
      kinds: ['crystal', 'shard', 'block'],
      lanes: [lane([[7, -1], [7, 2], [2, 2], [2, 4], [7, 4], [7, 7], [1, 7], [1, 10], [5, 10]])],
    },
    {
      name: 'Long Bend', region: 0, waves: 10, heat: 130, power: 0.84, trees: 0.16,
      kinds: ['crystal', 'snowball', 'shard', 'block'],
      lanes: [lane([[1, -1], [1, 9], [4, 9], [4, 2], [7, 2], [7, 10]])],
    },
    {
      name: 'Mirror Lake', region: 0, waves: 11, heat: 130, power: 0.84, trees: 0.2,
      kinds: ['crystal', 'shard', 'block', 'snowball'],
      lanes: [lane([[-1, 1], [4, 1], [4, 5], [1, 5], [1, 8], [7, 8], [7, 3], [6, 3]])],
    },
    {
      name: 'Six Hearths', region: 0, waves: 11, heat: 150, power: 0.79, trees: 0.16, rules: { towers: 6 },
      kinds: ['crystal', 'block', 'snowball', 'shard'],
      lanes: [lane([[-1, 1], [7, 1], [7, 10], [1, 10], [1, 4], [4, 4], [4, 7]])],
    },
    {
      name: 'Twin Rivers', region: 0, waves: 12, heat: 200, power: 0.45, trees: 0.16, boss: 1,
      kinds: ['crystal', 'shard', 'snowball', 'block'],
      lanes: [
        lane([[1, -1], [1, 3], [3, 3], [3, 6], [1, 6], [1, 9], [4, 9], [4, 11]]),
        lane([[7, -1], [7, 3], [5, 3], [5, 6], [7, 6], [7, 9], [4, 9], [4, 11]]),
      ],
    },
    // ---------- Frozen Lakes
    {
      name: 'Crossroads', region: 1, waves: 12, heat: 140, power: 1, trees: 0.16,
      kinds: ['crystal', 'black', 'shard', 'block'],
      lanes: [lane([[4, -1], [4, 8], [1, 8], [1, 4], [7, 4], [7, 10], [4, 10]])],
    },
    {
      name: 'Two Doors', region: 1, waves: 12, heat: 200, power: 0.34, trees: 0.16,
      kinds: ['crystal', 'geode', 'shard', 'snowball', 'black'],
      lanes: [
        lane([[7, -1], [7, 2], [1, 2], [1, 6], [4, 6]]),
        lane([[1, 12], [1, 9], [7, 9], [7, 6], [4, 6]]),
      ],
    },
    {
      name: 'Thin Ice', region: 1, waves: 12, heat: 150, power: 0.7, trees: 0.18,
      kinds: ['crystal', 'shard', 'black', 'geode', 'block'],
      lanes: [
        lane([[1, -1], [1, 2], [7, 2], [7, 5], [1, 5], [1, 8], [7, 8], [7, 10], [4, 10]], 1, 6),
        lane([[1, -1], [1, 2], [4, 2], [4, 10]], 7),
      ],
    },
    {
      name: 'Cloud Cover', region: 1, waves: 12, heat: 150, power: 0.9, trees: 0.2, rules: { ban: ['lens'] },
      kinds: ['crystal', 'snowball', 'geode', 'block', 'shard'],
      lanes: [lane([[-1, 9], [2, 9], [2, 2], [5, 2], [5, 9], [7, 9], [7, 4]])],
    },
    {
      name: 'The Knot', region: 1, waves: 13, heat: 150, power: 0.77, trees: 0.18, boss: 1,
      kinds: ['crystal', 'black', 'geode', 'snowball', 'block', 'shard'],
      lanes: [lane([[1, -1], [1, 7], [7, 7], [7, 2], [4, 2], [4, 10]])],
    },
    // ---------- Fog Glacier
    {
      name: 'First Fog', region: 2, waves: 13, heat: 150, power: 0.75, trees: 0.18,
      kinds: ['crystal', 'shard', 'fog', 'block', 'black'],
      lanes: [lane([[7, -1], [7, 9], [1, 9], [1, 2], [4, 2], [4, 6]])],
    },
    {
      name: 'The Narrows', region: 2, waves: 13, heat: 150, power: 0.49, trees: 0.58,
      kinds: ['crystal', 'snowball', 'core', 'geode', 'fog'],
      lanes: [lane([[4, -1], [4, 2], [1, 2], [1, 6], [7, 6], [7, 10], [3, 10]])],
    },
    {
      name: 'Three Springs', region: 2, waves: 13, heat: 210, power: 0.44, trees: 0.16,
      kinds: ['crystal', 'shard', 'core', 'black', 'fog', 'snowball'],
      lanes: [
        lane([[-1, 2], [2, 2], [2, 6], [4, 6], [4, 10]]),
        lane([[9, 2], [6, 2], [6, 6], [4, 6], [4, 10]]),
        lane([[8, 12], [8, 8], [4, 8], [4, 10]], 5),
      ],
    },
    {
      name: 'Eight Hearths', region: 2, waves: 13, heat: 170, power: 0.77, trees: 0.2, rules: { towers: 8 },
      kinds: ['crystal', 'geode', 'core', 'shard', 'fog', 'block'],
      lanes: [lane([[-1, 1], [7, 1], [7, 4], [1, 4], [1, 7], [7, 7], [7, 10], [2, 10]])],
    },
    {
      name: 'Glacier Heart', region: 2, waves: 14, heat: 160, power: 0.37, trees: 0.18, boss: 1,
      kinds: ['crystal', 'black', 'core', 'snowball', 'fog', 'shard', 'block'],
      lanes: [
        lane([[1, -1], [1, 10], [7, 10], [7, 1], [4, 1], [4, 7]], 1, 7),
        lane([[1, -1], [1, 10], [7, 10], [7, 7], [4, 7]], 8),
      ],
    },
    // ---------- Storm Peak
    {
      name: 'Hailstorm', region: 3, waves: 14, heat: 160, power: 0.82, trees: 0.2,
      kinds: ['crystal', 'hail', 'block', 'core', 'geode'],
      lanes: [lane([[4, -1], [4, 2], [7, 2], [7, 6], [2, 6], [2, 10], [6, 10]])],
    },
    {
      name: 'Three Embers', region: 3, waves: 14, heat: 160, power: 0.53, trees: 0.2, rules: { fire: 3 },
      kinds: ['crystal', 'snowball', 'hail', 'fog', 'shard', 'black'],
      lanes: [lane([[-1, 10], [7, 10], [7, 7], [1, 7], [1, 4], [7, 4], [7, 1], [3, 1]])],
    },
    {
      name: 'No Rest', region: 3, waves: 14, heat: 220, power: 0.43, trees: 0.18, rules: { rush: 6 },
      kinds: ['crystal', 'hail', 'geode', 'shard', 'core', 'block'],
      lanes: [
        lane([[1, -1], [1, 4], [7, 4], [7, 9], [4, 9]]),
        lane([[9, 1], [4, 1], [4, 9]]),
      ],
    },
    {
      name: 'Broken River', region: 3, waves: 15, heat: 220, power: 0.48, trees: 0.2,
      kinds: ['crystal', 'black', 'hail', 'snowball', 'fog', 'core', 'shard'],
      lanes: [
        lane([[-1, 1], [3, 1], [3, 4], [1, 4], [1, 8], [4, 8], [4, 11]], 1, 7),
        lane([[9, 1], [5, 1], [5, 4], [7, 4], [7, 8], [4, 8], [4, 11]]),
        lane([[-1, 1], [3, 1], [3, 8], [4, 8], [4, 11]], 8),
      ],
    },
    {
      name: 'The Summit', region: 3, waves: 15, heat: 170, power: 0.57, trees: 0.22, boss: 2,
      kinds: ['crystal', 'shard', 'fog', 'hail', 'core', 'black', 'geode', 'block', 'snowball'],
      lanes: [
        lane([[1, -1], [1, 9], [7, 9], [7, 3], [4, 3], [4, 6]]),
        lane([[9, 1], [1, 1], [1, 9], [7, 9], [7, 3], [4, 3], [4, 6]], 6),
      ],
    },
  ];
  LEVELS.forEach((l, i) => { l.id = `level-${i + 1}`; l.rules = l.rules || {}; });

  // ---------- waves

  // What one piece of each kind uses up of a wave's budget.
  const PRICE = {
    crystal: 42, shard: 24, block: 150, snowball: 62, black: 92, geode: 118, fog: 120, core: 190, hail: 34,
  };
  const SUPPORT = { fog: 3, core: 2 }; // these only help others, so a wave holds few

  function seeded(seed) {
    let s = (seed * 48271 + 11) % 2147483647;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
  }

  /**
   * Wave n (from 1) of a level: groups { kind, count, gap, start }, which overlap.
   * Later waves are bigger and mix more kinds; waves after the last go on for ever.
   */
  function waveGroups(level, n) {
    const L = LEVELS[level];
    const rnd = seeded(level * 131 + n * 17 + 5);
    for (let i = 0; i < 3; i++) rnd();
    const size = Math.min(n, L.waves + 6);
    const budget = 240 * Math.pow(1.16, size - 1) * (L.lanes.length > 1 ? 1.1 : 1);
    const known = L.kinds.slice(0, 1 + Math.floor(n * 0.6));
    // A new kind leads the wave it first appears in.
    const before = n > 1 ? 1 + Math.floor((n - 1) * 0.6) : 0;
    const fresh = n > 1 && known.length > before ? known[known.length - 1] : null;
    const pool = known.filter((k) => k !== fresh);
    const picks = fresh ? [fresh] : [];
    const want = n < 3 ? 1 : n < 7 ? 2 : 3;
    while (picks.length < want && pool.length) picks.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
    // Helpers need somebody to help.
    if (picks.every((k) => SUPPORT[k])) picks.push('crystal');
    const fighters = picks.filter((k) => !SUPPORT[k]);
    const shares = [1, 0.6, 0.45];
    const sum = fighters.reduce((a, _, i) => a + shares[i], 0);
    const groups = [];
    let start = 0;
    fighters.forEach((kind, i) => {
      const count = Math.max(1, Math.min(44, Math.round((budget * shares[i]) / sum / PRICE[kind])));
      const span = Math.min(count * 1.15, 6 + size * 0.45);
      const gap = Math.max(0.26, span / count);
      groups.push({ kind, count, gap, start });
      start += gap * count * 0.45;
    });
    picks.filter((k) => SUPPORT[k]).forEach((kind, i) => {
      const count = Math.min(SUPPORT[kind] + Math.floor(n / 5), Math.max(1, Math.round((budget * 0.3) / PRICE[kind])));
      groups.push({ kind, count, gap: 2.4, start: 1.2 + i * 1.5 });
    });
    const bosses = n === L.waves ? L.boss || 0 : n > L.waves && (n - L.waves) % 5 === 0 ? 1 + Math.floor((n - L.waves) / 10) : 0;
    if (bosses) groups.push({ kind: 'iceberg', count: bosses, gap: 7, start: 2 });
    return groups;
  }

  /** How much heavier ice is in wave n than in wave 1. */
  function waveMass(level, n) {
    return LEVELS[level].power * Math.pow(1.235, Math.min(n, 15) - 1) * Math.pow(1.15, Math.max(0, n - 15));
  }

  const api = { REGIONS, LEVELS, waveGroups, waveMass };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.MeltdownLevels = api;
})();
