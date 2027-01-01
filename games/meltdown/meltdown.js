/* Meltdown: the rules, without any DOM (the page is in ui.js, the drawing in art.js).
 *
 * Ice slides down a frozen channel towards the last fire. Towers along the
 * channel melt it. World units: a tile is TILE wide, the map COLS x ROWS tiles,
 * y grows downwards. Nothing is random, so a saved game replays exactly.
 */
(function () {
  'use strict';

  const { REGIONS, LEVELS, waveGroups, waveMass } = typeof require === 'function' ? require('./levels.js') : window.MeltdownLevels;

  const TILE = 40;
  const COLS = 9;
  const ROWS = 12;
  const WIDTH = COLS * TILE;
  const HEIGHT = ROWS * TILE;
  const FIRE_MAX = 10;
  const SAVE_VERSION = 2; // saves of an older campaign cannot be carried on
  const DEARER = 0.2; // each tower of a kind makes the next of that kind cost this much more
  const CHILL = 0.45; // share of its strength a tower loses in frost fog
  const FOG_REACH = 66;
  const CORE_REACH = 52;
  const REFREEZE = 0.07; // share of its full mass ice regains per second next to a core
  const SELL_SHARE = 0.7;
  const LINGER = 1.2; // seconds salt keeps working after the ice has left its range
  const PUSH_TIME = 0.45;
  const PUSH_REST = 4; // seconds before the same ice can be blown back again
  const STEAM_TIME = 0.45; // flight time of a steam puff
  const SNOW_GROWTH = 1 / 420; // share of its starting mass a snowball gains per unit rolled
  const SNOW_CAP = 3.5;

  // ---------- towers
  // levels: what each level costs and does. The third level is one of two forms.
  const TOWERS = {
    brazier: {
      name: 'Brazier', short: 'Brazier', text: 'Melts everything close by.',
      levels: [{ cost: 40, range: 58, heat: 9 }, { cost: 45, range: 64, heat: 15 }],
      forms: [
        { name: 'Fire pit', text: 'Much wider', cost: 95, range: 84, heat: 22 },
        { name: 'Forge', text: 'Much hotter', cost: 95, range: 62, heat: 36 },
      ],
    },
    lens: {
      name: 'Burning lens', short: 'Lens', text: 'A beam that gets hotter the longer it holds one target.',
      levels: [{ cost: 70, range: 104, heat: 9, peak: 36, beams: 1 }, { cost: 65, range: 112, heat: 15, peak: 62, beams: 1 }],
      forms: [
        { name: 'Focus', text: 'One fierce beam', cost: 130, range: 124, heat: 26, peak: 150, beams: 1 },
        { name: 'Prism', text: 'Three beams', cost: 130, range: 116, heat: 17, peak: 62, beams: 3 },
      ],
    },
    steam: {
      name: 'Steam boiler', short: 'Steam', text: 'Hits whole groups from far away.',
      levels: [{ cost: 90, range: 124, heat: 26, every: 2.2, blast: 34 }, { cost: 80, range: 132, heat: 46, every: 2.1, blast: 37 }],
      forms: [
        { name: 'Geyser', text: 'Huge blasts', cost: 145, range: 140, heat: 102, every: 2.4, blast: 54 },
        { name: 'Steam organ', text: 'Three times as fast', cost: 145, range: 136, heat: 50, every: 0.75, blast: 34 },
      ],
    },
    salt: {
      name: 'Salt spreader', short: 'Salt', text: 'Makes ice brittle, so all heat works better.',
      levels: [{ cost: 50, range: 62, brittle: 0.35 }, { cost: 50, range: 70, brittle: 0.55 }],
      forms: [
        { name: 'Rock salt', text: 'Very brittle', cost: 90, range: 78, brittle: 0.95 },
        { name: 'Grit', text: 'Also slows ice', cost: 90, range: 78, brittle: 0.55, slow: 0.35 },
      ],
    },
    wind: {
      name: 'Windmill', short: 'Wind', text: 'Blows ice back up the channel.',
      levels: [{ cost: 60, range: 66, push: 46, every: 4.5 }, { cost: 55, range: 74, push: 66, every: 3.8 }],
      forms: [
        { name: 'Gale', text: 'Blows much further', cost: 95, range: 86, push: 112, every: 3.4 },
        { name: 'Warm wind', text: 'Gusts melt ice too', cost: 95, range: 82, push: 70, every: 2.6, heat: 48 },
      ],
    },
    furnace: {
      name: 'Furnace', short: 'Furnace', text: 'Makes the eight tiles around it stronger.',
      levels: [{ cost: 80, boost: 0.25 }, { cost: 75, boost: 0.4 }],
      forms: [
        { name: 'Blast furnace', text: 'Strongest boost', cost: 120, boost: 0.7 },
        { name: 'Flue', text: 'Also adds range', cost: 120, boost: 0.4, reach: 0.25 },
      ],
    },
  };
  const TOWER_IDS = Object.keys(TOWERS);

  // ---------- ice
  // mass: how much heat it takes; bite: how much fire it puts out;
  // weight: share of a gust that moves it.
  const ICE = {
    crystal: { name: 'Crystal', mass: 42, speed: 35, r: 12, pay: 5, bite: 1, weight: 1, text: 'Plain ice.' },
    shard: { name: 'Shard', mass: 22, speed: 66, r: 8, pay: 3, bite: 1, weight: 1.3, text: 'Small and fast.' },
    block: { name: 'Ice block', mass: 150, speed: 24, r: 14, pay: 12, bite: 2, weight: 0.5, text: 'Slow, but takes a lot of heat.' },
    snowball: { name: 'Snowball', mass: 42, speed: 37, r: 9, pay: 7, bite: 1, weight: 1, text: 'Grows as it rolls. Catch it early.' },
    black: { name: 'Black ice', mass: 88, speed: 31, r: 12, pay: 9, bite: 1, weight: 0.7, text: 'The lens bounces right off.' },
    geode: { name: 'Geode', mass: 72, speed: 31, r: 13, pay: 5, bite: 1, weight: 0.8, text: 'Bursts into four chips.' },
    chip: { name: 'Chip', mass: 14, speed: 50, r: 6, pay: 1, bite: 1, weight: 1.3, text: 'A piece of a geode.' },
    fog: { name: 'Frost fog', mass: 64, speed: 30, r: 11, pay: 9, bite: 1, weight: 0.8, text: 'Chills towers near it, so they give less heat.' },
    core: { name: 'Glacier core', mass: 120, speed: 27, r: 12, pay: 13, bite: 1, weight: 0.5, text: 'Freezes the ice around it back to size.' },
    hail: { name: 'Hail', mass: 20, speed: 40, r: 8, pay: 3, bite: 1, weight: 1.2, air: true, text: 'Flies straight at the fire, past the channel.' },
    iceberg: { name: 'Iceberg', mass: 700, speed: 15, r: 23, pay: 90, bite: 6, weight: 0.08, text: 'Sheds crystals all the way.' },
  };

  // ---------- geometry

  const mid = (i) => i * TILE + TILE / 2;
  const key = (c, r) => `${c},${r}`;
  const inside = (c, r) => c >= 0 && r >= 0 && c < COLS && r < ROWS;

  /** A walkable line through points: where each corner lies, and how long it is. */
  function line(pts) {
    const at = [0];
    for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, at, length: at[at.length - 1] };
  }

  /** Every tile a lane runs over. */
  function laneTiles(path) {
    const tiles = [];
    for (let i = 1; i < path.length; i++) {
      let [c, r] = path[i - 1];
      const [c2, r2] = path[i];
      if (i === 1) tiles.push(key(c, r));
      while (c !== c2 || r !== r2) {
        c += Math.sign(c2 - c);
        r += Math.sign(r2 - r);
        tiles.push(key(c, r));
      }
    }
    return tiles;
  }

  const SCENERY = [['pine', 'pine', 'rock'], ['pine', 'pond', 'rock'], ['spire', 'rock', 'spire'], ['cliff', 'rock', 'pine']];

  const geometry = LEVELS.map((level, n) => {
    const paths = level.lanes.map((l) => Object.assign(line(l.path.map(([c, r]) => [mid(c), mid(r)])), { tiles: l.path, from: l.from, until: l.until }));
    const channel = new Set(level.lanes.flatMap((l) => laneTiles(l.path)));
    const last = level.lanes[0].path[level.lanes[0].path.length - 1];
    const fire = { c: last[0], r: last[1], x: mid(last[0]), y: mid(last[1]) };
    // Hail takes the straight way.
    const air = paths.map((p) => line([p.pts[0], [fire.x, fire.y]]));
    // Trees and rocks, scattered the same way every time.
    let seed = n * 7907 + 4243;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const items = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const edge = c === 0 || r === 0 || c === COLS - 1 || r === ROWS - 1;
        const taken = rnd() < level.trees * (edge ? 1.4 : 0.8);
        const kind = SCENERY[level.region][Math.floor(rnd() * 3)];
        if (taken && !channel.has(key(c, r))) items.push([kind, c, r]);
      }
    }
    return { paths, air, channel, items, scenery: new Set(items.map(([, c, r]) => key(c, r))), fire };
  });

  /** The point d units along a lane. */
  function along(path, d) {
    const { pts, at } = path;
    if (d <= 0) {
      const [x0, y0] = pts[0];
      const k = d / at[1];
      return { x: x0 + (pts[1][0] - x0) * k, y: y0 + (pts[1][1] - y0) * k };
    }
    for (let i = 1; i < pts.length; i++) {
      if (d <= at[i]) {
        const t = (d - at[i - 1]) / (at[i] - at[i - 1]);
        return { x: pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, y: pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t };
      }
    }
    const end = pts[pts.length - 1];
    return { x: end[0], y: end[1] };
  }

  // ---------- towers

  /** The numbers of a tower at its level, before any furnace. */
  function spec(tower) {
    const T = TOWERS[tower.kind];
    return tower.level < 3 ? T.levels[tower.level - 1] : T.forms[tower.form];
  }

  const dist2 = (a, b) => (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);

  const Meltdown = {
    TILE, COLS, ROWS, WIDTH, HEIGHT, FIRE_MAX, SAVE_VERSION, CHILL, FOG_REACH, CORE_REACH, SELL_SHARE, REGIONS, LEVELS, TOWERS, TOWER_IDS, ICE,
    waveGroups, waveMass, geometry, along, spec, mid,

    create(map = 0) {
      return {
        v: SAVE_VERSION, map, heat: LEVELS[map].heat, fire: LEVELS[map].rules.fire || FIRE_MAX, rest: 0, wave: 0, time: 0,
        phase: 'build', // build | wave | won | over
        endless: false,
        queue: [], // ice still to come: { kind, t, lane }
        clock: 0, // seconds since the wave was called
        ice: [], towers: [], puffs: [], nextId: 1, melted: 0,
      };
    },

    /** The fire a level starts with. */
    fireMax(s) {
      return LEVELS[s.map].rules.fire || FIRE_MAX;
    },

    lastWave(s) {
      return LEVELS[s.map].waves;
    },

    /** The path of a piece of ice: its lane, or the straight line for hail. */
    pathOf(s, e) {
      const g = geometry[s.map];
      return ICE[e.kind].air ? g.air[e.lane] : g.paths[e.lane];
    },

    /** Lanes that are open in wave n. */
    openLanes(map, n) {
      return LEVELS[map].lanes.map((l, i) => i).filter((i) => LEVELS[map].lanes[i].from <= n && LEVELS[map].lanes[i].until >= n);
    },

    /** Does a channel break open with wave n? */
    breaksOpen(map, n) {
      return n > 1 && LEVELS[map].lanes.some((l) => l.from === n);
    },

    /** What the next tower of a kind costs: more for every one that stands. */
    price(s, kind) {
      const n = s.towers.filter((t) => t.kind === kind).length;
      return Math.round(TOWERS[kind].levels[0].cost * (1 + DEARER * n));
    },

    /** Why the rules of the level forbid another tower of this kind, or null. */
    forbidden(s, kind) {
      const { ban, towers } = LEVELS[s.map].rules;
      if (ban && ban.includes(kind)) return 'ban';
      if (towers && s.towers.length >= towers) return 'full';
      return null;
    },

    /** Why a tower cannot stand on this tile, or null if it can. */
    blocked(s, c, r) {
      const g = geometry[s.map];
      if (!inside(c, r)) return 'outside';
      if (g.channel.has(key(c, r))) return 'channel';
      if (g.scenery.has(key(c, r))) return 'scenery';
      if (s.towers.some((t) => t.c === c && t.r === r)) return 'tower';
      return null;
    },

    towerAt(s, c, r) {
      return s.towers.find((t) => t.c === c && t.r === r) || null;
    },

    build(s, kind, c, r) {
      const cost = Meltdown.price(s, kind);
      if (s.phase === 'over' || s.heat < cost || Meltdown.forbidden(s, kind) || Meltdown.blocked(s, c, r)) return null;
      const t = {
        id: s.nextId++, kind, c, r, x: mid(c), y: mid(r), level: 1, form: null,
        paid: cost, wait: 0, aim: 'first', targets: [], fresh: s.phase !== 'wave',
      };
      s.heat -= cost;
      s.towers.push(t);
      return t;
    },

    /** What the next level costs; null at the top. Level 3 costs the same in both forms. */
    upgradeCost(t) {
      const T = TOWERS[t.kind];
      if (t.level === 1) return T.levels[1].cost;
      if (t.level === 2) return T.forms[0].cost;
      return null;
    },

    upgrade(s, t, form = 0) {
      const cost = Meltdown.upgradeCost(t);
      if (cost == null || s.heat < cost || s.phase === 'over') return false;
      s.heat -= cost;
      t.paid += cost;
      t.level += 1;
      if (t.level === 3) t.form = form ? 1 : 0;
      return true;
    },

    /** Towers built since the last wave are taken back at full price. */
    sellValue(t) {
      return t.fresh ? t.paid : Math.floor(t.paid * SELL_SHARE);
    },

    sell(s, t) {
      const i = s.towers.indexOf(t);
      if (i < 0) return 0;
      const value = Meltdown.sellValue(t);
      s.towers.splice(i, 1);
      s.heat += value;
      return value;
    },

    /** The boost a tower gets: the best furnace next to it counts, they do not add up. */
    boost(s, t) {
      let power = 0;
      let reach = 0;
      if (t.kind !== 'furnace') {
        for (const f of s.towers) {
          if (f.kind !== 'furnace' || Math.abs(f.c - t.c) > 1 || Math.abs(f.r - t.r) > 1) continue;
          const p = spec(f);
          power = Math.max(power, p.boost);
          reach = Math.max(reach, p.reach || 0);
        }
      }
      return { power, reach };
    },

    range(s, t) {
      return (spec(t).range || 0) * (1 + Meltdown.boost(s, t).reach);
    },

    // ---------- waves

    /** All ice of the wave that was called has appeared, so the next may be called. */
    canCall(s) {
      if (s.phase === 'build') return true;
      return s.phase === 'wave' && !s.queue.length && (s.endless || s.wave < Meltdown.lastWave(s));
    },

    /** Heat paid for calling a wave while ice is still on the channel. */
    earlyBonus(s) {
      return s.phase === 'wave' && Meltdown.canCall(s) ? Math.min(15, 3 + s.ice.length) : 0;
    },

    callWave(s) {
      if (!Meltdown.canCall(s)) return false;
      const early = Meltdown.earlyBonus(s);
      if (s.phase === 'wave') s.heat += early + Meltdown.waveBonus(s.wave);
      s.wave += 1;
      s.phase = 'wave';
      s.clock = 0;
      const lanes = Meltdown.openLanes(s.map, s.wave);
      let i = 0;
      for (const g of waveGroups(s.map, s.wave)) {
        for (let k = 0; k < g.count; k++) {
          s.queue.push({ kind: g.kind, t: 0.3 + g.start + k * g.gap, lane: lanes[i++ % lanes.length], wave: s.wave });
        }
      }
      s.queue.sort((a, b) => a.t - b.t);
      for (const tower of s.towers) tower.fresh = false;
      return true;
    },

    waveBonus(n) {
      return 14 + 2 * Math.min(n, 15);
    },

    /** Carry on after the last wave. */
    goEndless(s) {
      if (s.phase !== 'won') return false;
      s.endless = true;
      s.phase = 'build';
      return true;
    },

    /** 3 stars for an untouched fire, 2 for more than half of it. */
    stars(fire, max = FIRE_MAX) {
      return fire >= max ? 3 : fire > max / 2 ? 2 : fire > 0 ? 1 : 0;
    },

    addIce(s, kind, lane, d, wave) {
      const I = ICE[kind];
      const mass = I.mass * waveMass(s.map, wave);
      const g = geometry[s.map];
      const p = along((I.air ? g.air : g.paths)[lane], d);
      const e = {
        id: s.nextId++, kind, lane, d, far: d, x: p.x, y: p.y, mass, full: mass, base: mass, wave,
        brittle: 0, brittleT: 0, slow: 0, slowT: 0, push: 0, rest: 0, blown: 0, shed: 4, hot: 0,
      };
      s.ice.push(e);
      return e;
    },

    /** Radius as drawn: ice shrinks as it melts, snowballs grow with their mass. */
    radius(e) {
      const I = ICE[e.kind];
      if (e.kind === 'snowball') return I.r * Math.sqrt(Math.max(0.3, e.mass / e.base));
      return I.r * (0.5 + 0.5 * Math.sqrt(Math.max(0, e.mass / e.full)));
    },

    /** Heat one piece of ice. */
    melt(s, e, heat, events) {
      if (e.gone) return;
      e.mass -= heat * (1 + e.brittle);
      e.hot = 0.15;
      if (e.mass > 0) return;
      e.gone = true;
      s.heat += ICE[e.kind].pay;
      s.melted += 1;
      if (events) events.push({ type: 'melt', kind: e.kind, x: e.x, y: e.y, pay: ICE[e.kind].pay });
      if (e.kind === 'geode') {
        for (let i = 0; i < 4; i++) Meltdown.addIce(s, 'chip', e.lane, Math.max(0, e.d - 16 + i * 11), e.wave);
      }
    },

    /** Ice in reach of a tower, the one to hit first at the front. */
    inReach(s, t, range) {
      const r2 = range * range;
      const list = s.ice.filter((e) => !e.gone && e.d > -TILE / 2 && dist2(e, t) <= r2);
      const left = (e) => Meltdown.pathOf(s, e).length - e.d;
      if (t.aim === 'strong') list.sort((a, b) => b.mass - a.mass || left(a) - left(b));
      else list.sort((a, b) => left(a) - left(b));
      return list;
    },

    work(s, t, dt, events) {
      const p = spec(t);
      const { power, reach } = Meltdown.boost(s, t);
      const range = (p.range || 0) * (1 + reach);
      const k = (1 + power) * (1 - (t.chill || 0));
      t.wait = Math.max(0, t.wait - dt);
      if (t.kind === 'furnace') return;

      if (t.kind === 'brazier') {
        const near = Meltdown.inReach(s, t, range);
        for (const e of near) Meltdown.melt(s, e, p.heat * k * dt, events);
      } else if (t.kind === 'lens') {
        // A beam stays on its ice until that melts or leaves; black ice is never a target.
        const near = Meltdown.inReach(s, t, range).filter((e) => e.kind !== 'black');
        t.targets = t.targets.filter((b) => near.some((e) => e.id === b.id)).slice(0, p.beams);
        for (const e of near) {
          if (t.targets.length >= p.beams) break;
          if (!t.targets.some((b) => b.id === e.id)) t.targets.push({ id: e.id, held: 0 });
        }
        for (const b of t.targets) {
          b.held += dt;
          const hot = p.heat + (p.peak - p.heat) * Math.min(1, b.held / 3);
          Meltdown.melt(s, near.find((e) => e.id === b.id), hot * k * dt, events);
        }
      } else if (t.kind === 'steam') {
        if (t.wait > 0) return;
        const e = Meltdown.inReach(s, t, range)[0];
        if (!e) return;
        t.wait = p.every;
        s.puffs.push({ id: s.nextId++, x0: t.x, y0: t.y - 14, x: e.x, y: e.y, target: e.id, t: 0, heat: p.heat * k, blast: p.blast });
        if (events) events.push({ type: 'puff', x: t.x, y: t.y });
      } else if (t.kind === 'salt') {
        for (const e of Meltdown.inReach(s, t, range)) {
          const b = p.brittle * k;
          if (b >= e.brittle) { e.brittle = b; e.brittleT = LINGER; }
          if (p.slow && p.slow >= e.slow) { e.slow = p.slow; e.slowT = LINGER; }
        }
      } else if (t.kind === 'wind') {
        if (t.wait > 0) return;
        const near = Meltdown.inReach(s, t, range).filter((e) => e.rest <= 0 && e.d > 20);
        if (!near.length) return;
        t.wait = p.every;
        for (const e of near) {
          // Every gust moves the same ice less, so wind can only win time.
          e.push = p.push * k * ICE[e.kind].weight * Math.pow(0.75, e.blown);
          e.blown += 1;
          e.pushV = e.push / PUSH_TIME;
          e.rest = PUSH_REST;
          if (p.heat) Meltdown.melt(s, e, p.heat * k, events);
        }
        if (events) events.push({ type: 'gust', x: t.x, y: t.y, range });
      }
    },

    move(s, e, dt, events) {
      const path = Meltdown.pathOf(s, e);
      if (e.push > 0) {
        const back = Math.min(e.push, e.pushV * dt);
        e.push -= back;
        e.d = Math.max(0, e.d - back);
      } else {
        e.d += ICE[e.kind].speed * (1 - e.slow) * dt;
      }
      if (e.d > e.far) {
        if (e.kind === 'snowball') {
          const grown = Math.min(e.base * SNOW_CAP - e.mass, e.base * SNOW_GROWTH * (e.d - e.far));
          if (grown > 0) e.mass += grown;
          e.full = Math.max(e.full, e.mass);
        }
        e.far = e.d;
      }
      e.rest = Math.max(0, e.rest - dt);
      e.hot = Math.max(0, e.hot - dt);
      if (e.mended > 0) e.mended -= dt;
      e.brittleT -= dt;
      if (e.brittleT <= 0) e.brittle = 0;
      e.slowT -= dt;
      if (e.slowT <= 0) e.slow = 0;
      const p = along(path, e.d);
      e.x = p.x;
      e.y = p.y;
      if (e.kind === 'iceberg') {
        e.shed -= dt;
        if (e.shed <= 0) {
          e.shed = 5;
          Meltdown.addIce(s, 'crystal', e.lane, e.d + 20, e.wave);
        }
      }
      if (e.d >= path.length - 14) {
        e.gone = true;
        s.fire = Math.max(0, s.fire - ICE[e.kind].bite);
        if (events) events.push({ type: 'bite', x: e.x, y: e.y, bite: ICE[e.kind].bite });
      }
    },

    /** Is the next wave coming by itself? */
    counting(s) {
      return s.phase === 'build' && s.wave > 0 && !!LEVELS[s.map].rules.rush;
    },

    /** Fog weakens towers, cores mend the ice around them. */
    helpers(s, dt) {
      const fogs = s.ice.filter((e) => e.kind === 'fog');
      for (const t of s.towers) t.chill = fogs.some((f) => dist2(f, t) <= FOG_REACH * FOG_REACH) ? CHILL : 0;
      for (const core of s.ice) {
        if (core.kind !== 'core') continue;
        for (const e of s.ice) {
          if (e.kind === 'core' || e.mass >= e.full || dist2(core, e) > CORE_REACH * CORE_REACH) continue;
          e.mass = Math.min(e.full, e.mass + e.full * REFREEZE * dt);
          e.mended = 0.2;
        }
      }
    },

    /** Advance the game by dt seconds. Returns what happened. */
    step(s, dt) {
      const events = [];
      if (Meltdown.counting(s)) {
        // Some levels do not wait between waves.
        s.rest -= dt;
        if (s.rest <= 0) { Meltdown.callWave(s); events.push({ type: 'called' }); }
        return events;
      }
      if (s.phase !== 'wave') return events;
      s.time += dt;
      s.clock += dt;
      while (s.queue.length && s.queue[0].t <= s.clock) {
        const q = s.queue.shift();
        Meltdown.addIce(s, q.kind, q.lane, 0, q.wave);
      }
      for (const e of [...s.ice]) if (!e.gone) Meltdown.move(s, e, dt, events);
      Meltdown.helpers(s, dt);
      for (const t of s.towers) Meltdown.work(s, t, dt, events);
      for (const p of s.puffs) {
        p.t += dt / STEAM_TIME;
        const e = s.ice.find((i) => i.id === p.target);
        if (e) { p.x = e.x; p.y = e.y; }
        if (p.t < 1) continue;
        for (const i of [...s.ice]) {
          if (!i.gone && dist2(i, p) <= p.blast * p.blast) Meltdown.melt(s, i, p.heat, events);
        }
        events.push({ type: 'blast', x: p.x, y: p.y, blast: p.blast });
      }
      s.puffs = s.puffs.filter((p) => p.t < 1);
      s.ice = s.ice.filter((e) => !e.gone);

      if (s.fire <= 0) {
        s.phase = 'over';
        events.push({ type: 'over' });
      } else if (!s.queue.length && !s.ice.length) {
        s.heat += Meltdown.waveBonus(s.wave);
        s.puffs = [];
        for (const t of s.towers) { t.targets = []; t.wait = 0; t.chill = 0; }
        s.rest = LEVELS[s.map].rules.rush || 0;
        s.phase = s.wave === Meltdown.lastWave(s) && !s.endless ? 'won' : 'build';
        events.push({ type: s.phase === 'won' ? 'won' : 'cleared', wave: s.wave, bonus: Meltdown.waveBonus(s.wave) });
      }
      return events;
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Meltdown;
  if (typeof window !== 'undefined') window.Meltdown = Meltdown;
})();
