/* Crowns — rules, generator, solver and browser UI.
 *
 * An n x n board is split into n coloured regions. Place one crown in every
 * row, every column and every region, and no two crowns may touch, not even
 * at a corner. Cells are numbered row by row, i = r * n + c. A region map is
 * an array of region ids 0..n-1, one per cell. Player marks are 0 (empty),
 * 1 (cross) and 2 (crown).
 */
(function () {
  'use strict';

  const EMPTY = 0;
  const CROSS = 1;
  const CROWN = 2;

  const SIZES = [6, 7, 8, 9];
  const COLOR_NAMES = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'grey'];
  // Daily size by weekday, Sunday first: small early in the week, big at the weekend.
  const DAILY_SIZES = [9, 6, 7, 7, 8, 8, 9];

  // ---------- small helpers

  // The shared module: a global in the browser, required in Node tests.
  const GB = typeof Gamebox !== 'undefined' ? Gamebox : require('../shared/gamebox.js');

  // Same mulberry32 and FNV-1a as before the shared module existed, so seeds
  // (and with them every daily puzzle) are unchanged.
  const rng = GB.rng;
  const hashString = GB.hash;

  function shuffle(arr, rand) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  function listJoin(items) {
    if (items.length <= 1) return items.join('');
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
  }

  function popcount(m) {
    let c = 0;
    while (m) { m &= m - 1; c++; }
    return c;
  }

  // ---------- geometry

  /** The up to 8 cells touching cell i. */
  function neighbors(n, i) {
    const r = Math.floor(i / n);
    const c = i % n;
    const out = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const rr = r + dr;
        const cc = c + dc;
        if (rr >= 0 && cc >= 0 && rr < n && cc < n) out.push(rr * n + cc);
      }
    }
    return out;
  }

  /** Rows, columns and regions as units: { type, idx, cells }. Units 0..n-1 rows, n..2n-1 columns, 2n..3n-1 regions. */
  function units(n, regions) {
    const out = [];
    for (let r = 0; r < n; r++) out.push({ type: 'row', idx: r, cells: Array.from({ length: n }, (_, c) => r * n + c) });
    for (let c = 0; c < n; c++) out.push({ type: 'col', idx: c, cells: Array.from({ length: n }, (_, r) => r * n + c) });
    for (let k = 0; k < n; k++) out.push({ type: 'region', idx: k, cells: [] });
    for (let i = 0; i < n * n; i++) out[2 * n + regions[i]].cells.push(i);
    return out;
  }

  function unitName(u) {
    if (u.type === 'row') return `row ${u.idx + 1}`;
    if (u.type === 'col') return `column ${u.idx + 1}`;
    return `the ${COLOR_NAMES[u.idx]} region`;
  }

  /** Cells a crown on i rules out: same row, column, region, and its neighbours. */
  function ruledOut(n, regions, i) {
    const r = Math.floor(i / n);
    const c = i % n;
    const set = new Set(neighbors(n, i));
    for (let k = 0; k < n; k++) {
      set.add(r * n + k);
      set.add(k * n + c);
    }
    for (let j = 0; j < n * n; j++) if (regions[j] === regions[i]) set.add(j);
    set.delete(i);
    return set;
  }

  // ---------- solving by search

  /**
   * Count solutions up to `limit` by backtracking row by row.
   * If `out` is an array, the first solution's columns per row are pushed into it.
   */
  function countSolutions(n, regions, limit = 2, out = null) {
    const colUsed = new Array(n).fill(false);
    const regUsed = new Array(n).fill(false);
    const sol = new Array(n);
    let count = 0;
    function rec(r, prev) {
      if (r === n) {
        count++;
        if (out && count === 1) out.push(...sol);
        return count >= limit;
      }
      for (let c = 0; c < n; c++) {
        const g = regions[r * n + c];
        if (colUsed[c] || regUsed[g] || (prev >= 0 && Math.abs(c - prev) <= 1)) continue;
        colUsed[c] = regUsed[g] = true;
        sol[r] = c;
        if (rec(r + 1, c)) return true;
        colUsed[c] = regUsed[g] = false;
      }
      return false;
    }
    rec(0, -1);
    return count;
  }

  // ---------- solving by deduction

  /**
   * Candidate state: per cell 0 = still possible, 1 = ruled out, 2 = crown.
   * sweep() rules out everything the crowns see; returns true if anything changed.
   */
  function sweep(n, regions, cand) {
    let changed = false;
    for (let i = 0; i < n * n; i++) {
      if (cand[i] !== CROWN) continue;
      for (const j of ruledOut(n, regions, i)) {
        if (cand[j] === EMPTY) { cand[j] = CROSS; changed = true; }
      }
    }
    return changed;
  }

  /** Precomputed lookups for one region map. */
  function context(n, regions) {
    const us = units(n, regions);
    const ruled = [];
    const ruledSet = [];
    for (let i = 0; i < n * n; i++) {
      const list = [...ruledOut(n, regions, i)];
      const set = new Uint8Array(n * n);
      for (const j of list) set[j] = 1;
      ruled.push(list);
      ruledSet.push(set);
    }
    return { n, regions, us, ruled, ruledSet };
  }

  /**
   * Find the simplest next deduction on a swept candidate state.
   * Returns { type: 'place', cell, focus, text } | { type: 'eliminate', cells, focus, text }
   * | { type: 'stuck', focus, text } (a unit has no room: a mistake) | null (nothing found).
   */
  function deduce(ctx, cand) {
    const { n, us, ruledSet } = ctx;
    const free = us.map((u) => u.cells.filter((i) => cand[i] === EMPTY));
    const done = us.map((u) => u.cells.some((i) => cand[i] === CROWN));

    // 1. A unit with no crown and no room left, or exactly one free cell.
    for (let k = 0; k < us.length; k++) {
      if (!done[k] && free[k].length === 0) {
        return { type: 'stuck', focus: us[k].cells, text: `${cap(unitName(us[k]))} has no room left for a crown. Something is wrong: try Undo.` };
      }
    }
    // Regions first: they read most naturally.
    for (const k of REGIONS_FIRST(n)) {
      if (!done[k] && free[k].length === 1) {
        return { type: 'place', cell: free[k][0], focus: us[k].cells, text: `${cap(unitName(us[k]))} has only one free cell left, so its crown goes there.` };
      }
    }

    // 2. k lines whose free cells lie in only k regions (or k regions inside k lines):
    // those crowns are spoken for, so everything else in the other units is out.
    const found = confinement(ctx, free, done, cand);
    if (found) return found;

    // 3. A cell whose crown would block every free cell of some unit.
    for (let k = 0; k < us.length; k++) {
      if (done[k]) continue;
      const hits = [];
      for (let i = 0; i < n * n; i++) {
        if (cand[i] !== EMPTY || free[k].includes(i)) continue;
        const set = ruledSet[i];
        if (free[k].every((j) => set[j])) hits.push(i);
      }
      if (hits.length) {
        const name = unitName(us[k]);
        const many = hits.length > 1;
        return {
          type: 'eliminate', cells: hits, focus: free[k],
          text: `A crown on the marked ${many ? 'cells' : 'cell'} would block every free cell of ${name}, so ${many ? 'they' : 'it'} can be crossed out.`,
        };
      }
    }
    return null;
  }

  function REGIONS_FIRST(n) {
    const out = [];
    for (let k = 2 * n; k < 3 * n; k++) out.push(k);
    for (let k = 0; k < 2 * n; k++) out.push(k);
    return out;
  }

  const SUBSETS = {};
  function subsetsBySize(n) {
    if (!SUBSETS[n]) {
      const s = [];
      for (let m = 1; m < (1 << n); m++) s.push(m);
      s.sort((a, b) => popcount(a) - popcount(b) || a - b);
      SUBSETS[n] = s;
    }
    return SUBSETS[n];
  }

  const KIND_PLURAL = { row: 'rows', col: 'columns', region: 'regions' };

  function shortName(u) {
    return u.type === 'region' ? COLOR_NAMES[u.idx] : String(u.idx + 1);
  }

  function groupName(list) {
    const kind = KIND_PLURAL[list[0].type];
    if (list.length === 1) return unitName(list[0]);
    const names = listJoin(list.map(shortName));
    return kind === 'regions' ? `the ${names} regions` : `${kind} ${names}`;
  }

  function confinement(ctx, free, done, cand) {
    const { n, us, regions } = ctx;
    // [from, to] unit offsets: lines into regions and regions into lines.
    const pairs = [[0, 2 * n], [n, 2 * n], [2 * n, 0], [2 * n, n]];
    const target = (to, i) => (to === 2 * n ? regions[i] : to === 0 ? Math.floor(i / n) : i % n);
    const info = pairs.map(([from, to]) => {
      const masks = [];
      let doneMask = 0;
      let open = 0;
      for (let a = 0; a < n; a++) {
        let m = 0;
        for (const i of free[from + a]) m |= 1 << target(to, i);
        masks.push(m);
        if (done[from + a]) doneMask |= 1 << a; else open++;
      }
      return { from, to, masks, doneMask, open };
    });
    for (const s of subsetsBySize(n)) {
      const k = popcount(s);
      for (const { from, to, masks, doneMask, open } of info) {
        if (k >= open || (s & doneMask)) continue;
        let union = 0;
        for (let a = 0; a < n; a++) if ((s >> a) & 1) union |= masks[a];
        if (popcount(union) !== k) continue;
        const inside = new Uint8Array(n * n);
        const srcUnits = [];
        const focus = [];
        for (let a = 0; a < n; a++) {
          if (!((s >> a) & 1)) continue;
          srcUnits.push(us[from + a]);
          for (const i of us[from + a].cells) inside[i] = 1;
          focus.push(...free[from + a]);
        }
        const dstUnits = [];
        const cells = [];
        for (let b = 0; b < n; b++) {
          if (!((union >> b) & 1)) continue;
          dstUnits.push(us[to + b]);
          for (const i of us[to + b].cells) if (cand[i] === EMPTY && !inside[i]) cells.push(i);
        }
        if (!cells.length) continue;
        const src = groupName(srcUnits);
        const dst = groupName(dstUnits);
        const text = k === 1
          ? `${cap(src)} can only get its crown in ${dst}, so ${dst} has no room for another. Cross out the rest of ${dst}.`
          : `${cap(src)} only have room in ${dst}. That is ${k} crowns for ${k} ${KIND_PLURAL[dstUnits[0].type]}, so cross out the rest of ${dst}.`;
        return { type: 'eliminate', cells, focus, text };
      }
    }
    return null;
  }

  /** Solve by deductions only. Returns { solved, steps, cand }. */
  function solveLogically(n, regions) {
    const ctx = context(n, regions);
    const cand = new Array(n * n).fill(EMPTY);
    let steps = 0;
    for (;;) {
      sweep(n, regions, cand);
      if (cand.filter((v) => v === CROWN).length === n) return { solved: true, steps, cand };
      const step = deduce(ctx, cand);
      if (!step || step.type === 'stuck') return { solved: false, steps, cand };
      steps++;
      if (step.type === 'place') cand[step.cell] = CROWN;
      else for (const i of step.cells) cand[i] = CROSS;
    }
  }

  // ---------- generation

  /** A random crown layout: one per row and column, none touching. Columns per row. */
  function randomSolution(n, rand) {
    const used = new Array(n).fill(false);
    const sol = [];
    function rec(r) {
      if (r === n) return true;
      const cols = shuffle([...Array(n).keys()], rand);
      for (const c of cols) {
        if (used[c] || (r > 0 && Math.abs(c - sol[r - 1]) <= 1)) continue;
        used[c] = true;
        sol[r] = c;
        if (rec(r + 1)) return true;
        used[c] = false;
      }
      return false;
    }
    rec(0);
    return sol;
  }

  /** Grow n regions out from the crowns by random flood fill. */
  function growRegions(n, sol, rand) {
    const regions = new Array(n * n).fill(-1);
    const ids = shuffle([...Array(n).keys()], rand);
    const frontier = [];
    for (let r = 0; r < n; r++) {
      regions[r * n + sol[r]] = ids[r];
      frontier.push(r * n + sol[r]);
    }
    let left = n * n - n;
    // Pick a random cell already assigned and grow into a random free neighbour.
    // Orthogonal growth keeps regions connected.
    while (left > 0) {
      const fi = Math.floor(rand() * frontier.length);
      const i = frontier[fi];
      const r = Math.floor(i / n);
      const c = i % n;
      const opts = [];
      if (r > 0 && regions[i - n] < 0) opts.push(i - n);
      if (r < n - 1 && regions[i + n] < 0) opts.push(i + n);
      if (c > 0 && regions[i - 1] < 0) opts.push(i - 1);
      if (c < n - 1 && regions[i + 1] < 0) opts.push(i + 1);
      if (!opts.length) {
        frontier.splice(fi, 1);
        continue;
      }
      const j = opts[Math.floor(rand() * opts.length)];
      regions[j] = regions[i];
      frontier.push(j);
      left--;
    }
    return regions;
  }

  /** A solution other than `sol` (columns per row), or null if `sol` is the only one. */
  function otherSolution(n, regions, sol) {
    const colUsed = new Array(n).fill(false);
    const regUsed = new Array(n).fill(false);
    const cur = new Array(n);
    let found = null;
    function rec(r, prev, same) {
      if (r === n) {
        if (!same) found = cur.slice();
        return !same;
      }
      for (let c = 0; c < n; c++) {
        const g = regions[r * n + c];
        if (colUsed[c] || regUsed[g] || (prev >= 0 && Math.abs(c - prev) <= 1)) continue;
        colUsed[c] = regUsed[g] = true;
        cur[r] = c;
        if (rec(r + 1, c, same && c === sol[r])) return true;
        colUsed[c] = regUsed[g] = false;
      }
      return false;
    }
    rec(0, -1, true);
    return found;
  }

  /** Is region g still connected without cell skip? */
  function connectedWithout(n, regions, g, skip) {
    const cells = [];
    for (let i = 0; i < n * n; i++) if (regions[i] === g && i !== skip) cells.push(i);
    if (!cells.length) return false;
    const seen = new Set([cells[0]]);
    const queue = [cells[0]];
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      const r = Math.floor(i / n);
      const c = i % n;
      const next = [];
      if (r > 0) next.push(i - n);
      if (r < n - 1) next.push(i + n);
      if (c > 0) next.push(i - 1);
      if (c < n - 1) next.push(i + 1);
      for (const j of next) {
        if (j !== skip && regions[j] === g && !seen.has(j)) { seen.add(j); queue.push(j); }
      }
    }
    return seen.size === cells.length;
  }

  /**
   * Break other solutions: move a cell an alternative crown would use into a
   * neighbouring region, keeping every region connected. Returns true once unique.
   */
  function repair(n, regions, sol, rand, maxSteps) {
    for (let step = 0; step < maxSteps; step++) {
      const alt = otherSolution(n, regions, sol);
      if (!alt) return true;
      const rows = shuffle([...Array(n).keys()].filter((r) => alt[r] !== sol[r]), rand);
      let moved = false;
      for (const r of rows) {
        const x = r * n + alt[r];
        const c = alt[r];
        const opts = [];
        if (r > 0) opts.push(x - n);
        if (r < n - 1) opts.push(x + n);
        if (c > 0) opts.push(x - 1);
        if (c < n - 1) opts.push(x + 1);
        const targets = shuffle(opts.map((j) => regions[j]).filter((g, k, a) => g !== regions[x] && a.indexOf(g) === k), rand);
        const size = regions.filter((g) => g === regions[x]).length;
        if (!targets.length || size <= 2 || !connectedWithout(n, regions, regions[x], x)) continue;
        regions[x] = targets[0];
        moved = true;
        break;
      }
      if (!moved) return false;
    }
    return !otherSolution(n, regions, sol);
  }

  /** No tiny or sprawling regions: at most one single cell, none over 2.5n cells. */
  function balanced(n, regions) {
    const size = new Array(n).fill(0);
    for (const g of regions) size[g]++;
    return size.filter((v) => v === 1).length <= 1 && Math.max(...size) <= 2.5 * n;
  }

  /**
   * A puzzle with a unique solution that deductions alone can solve.
   * Same (n, seed) always gives the same puzzle.
   */
  function generate(n, seed) {
    const rand = rng(seed);
    for (let attempt = 1; ; attempt++) {
      const sol = randomSolution(n, rand);
      const regions = growRegions(n, sol, rand);
      if (!repair(n, regions, sol, rand, 4 * n) || !balanced(n, regions)) continue;
      const logic = solveLogically(n, regions);
      if (!logic.solved) continue;
      return { n, regions, solution: sol, seed, attempts: attempt, steps: logic.steps };
    }
  }

  // ---------- daily

  function dailySize(key) { return DAILY_SIZES[GB.weekday(key)]; }

  // Crowns' own seed (it predates Gamebox.dailySeed): keeps every past daily the same.
  function dailySeed(key) { return hashString(`crowns-daily-${key}`); }

  function daily(key) { return { ...generate(dailySize(key), dailySeed(key)), daily: key }; }

  /** One-line result to share: "Crowns #352 👑 2:41 · 1 hint 🔥4". */
  function shareText(key, secs, hints, streak) {
    let t = `Crowns #${GB.dayNumber(key)} 👑 ${GB.formatTime(secs)}`;
    if (hints) t += ` · ${hints} ${hints === 1 ? 'hint' : 'hints'}`;
    if (streak) t += ` 🔥${streak}`;
    return t;
  }

  /**
   * The `count` dailies before `today`, newest first, for the archive:
   * { key, number, n, solved, value }. A day counts as solved if its daily was
   * won (stats) or it was played from the archive (`played`: { [key]: secs }).
   */
  function archiveDays(today, count, stats, played) {
    const days = (stats && stats.daily && stats.daily.days) || {};
    const out = [];
    for (let k = 1; k <= count; k++) {
      const key = GB.addDays(today, -k);
      if (GB.dayNumber(key) < 1) break;
      const d = days[key];
      const a = played && played[key];
      const value = d && d.won ? d.value : a != null ? a : null;
      out.push({ key, number: GB.dayNumber(key), n: dailySize(key), solved: !!((d && d.won) || a != null), value });
    }
    return out;
  }

  /**
   * Fold the pre-Gamebox storage into a stats object (returns a new one).
   * bests: { [n]: secs } — these were shared by daily and practice, so they
   * become the practice bests per size. streak: old { last, streak }.
   * progress: old daily progress; a solved one becomes that day's result.
   */
  function foldOldStats(stats, bests, streak, progress) {
    const s = stats ? JSON.parse(JSON.stringify(stats)) : { modes: {}, daily: null };
    if (!s.modes) s.modes = {};
    for (const [n, v] of Object.entries(bests || {})) {
      const m = Object.assign({ played: 0, won: 0, streak: 0, maxStreak: 0, best: null, total: 0, last: null }, s.modes[n]);
      if (m.best == null || v < m.best) m.best = v;
      s.modes[n] = m;
    }
    const solved = progress && progress.done && progress.key;
    if ((streak && streak.last) || solved) {
      const d = Object.assign({ last: null, streak: 0, maxStreak: 0, played: 0, won: 0, days: {} }, s.daily);
      if (streak && streak.last && (!d.last || streak.last > d.last)) {
        d.last = streak.last;
        d.streak = streak.streak || 0;
      }
      d.maxStreak = Math.max(d.maxStreak, (streak && streak.streak) || 0);
      if (solved && !d.days[progress.key]) {
        d.days[progress.key] = { won: true, value: Math.max(1, Math.round(progress.elapsed || 0)), text: null };
        d.played += 1;
        d.won += 1;
      }
      s.daily = d;
    }
    return s;
  }

  // ---------- play

  /** Tap cycle: empty -> cross -> crown -> empty. */
  function cycle(mark) { return (mark + 1) % 3; }

  function crowns(marks) {
    const out = [];
    for (let i = 0; i < marks.length; i++) if (marks[i] === CROWN) out.push(i);
    return out;
  }

  /**
   * Broken rules. cells: every cell of a row, column or region with two or more
   * crowns, plus touching crowns. crowns: the crowns involved.
   */
  function conflicts(n, regions, marks) {
    const cells = new Set();
    const bad = new Set();
    for (const u of units(n, regions)) {
      const cs = u.cells.filter((i) => marks[i] === CROWN);
      if (cs.length > 1) {
        for (const i of u.cells) cells.add(i);
        for (const i of cs) bad.add(i);
      }
    }
    for (const i of crowns(marks)) {
      for (const j of neighbors(n, i)) {
        if (marks[j] === CROWN) {
          cells.add(i); cells.add(j); bad.add(i); bad.add(j);
        }
      }
    }
    return { cells, crowns: bad };
  }

  function isSolved(n, regions, marks) {
    return crowns(marks).length === n && conflicts(n, regions, marks).crowns.size === 0;
  }

  /** Cells (not crowns) that some crown rules out: shown greyed with Auto-x. */
  function blocked(n, regions, marks) {
    const out = new Array(n * n).fill(false);
    for (const i of crowns(marks)) for (const j of ruledOut(n, regions, i)) if (marks[j] !== CROWN) out[j] = true;
    return out;
  }

  /**
   * One helpful step for the player's marks. First points out a wrong mark,
   * then explains the simplest deduction. Same shape as deduce(), plus
   * { type: 'mistake', cells, text }.
   */
  function hint(puzzle, marks) {
    const { n, regions, solution } = puzzle;
    const isSol = (i) => solution[Math.floor(i / n)] === i % n;
    for (let i = 0; i < n * n; i++) {
      if (marks[i] === CROWN && !isSol(i)) {
        return { type: 'mistake', cells: [i], focus: [i], text: `The crown in row ${Math.floor(i / n) + 1}, column ${i % n + 1} can't be right. Remove it.` };
      }
    }
    for (let i = 0; i < n * n; i++) {
      if (marks[i] === CROSS && isSol(i)) {
        return { type: 'mistake', cells: [i], focus: [i], text: `The × in row ${Math.floor(i / n) + 1}, column ${i % n + 1} hides a crown. Clear it.` };
      }
    }
    const cand = marks.map((m) => (m === CROWN ? CROWN : m === CROSS ? CROSS : EMPTY));
    sweep(n, regions, cand);
    const step = deduce(context(n, regions), cand);
    if (step && step.type !== 'stuck') return step;
    // Fallback (should not happen for generated puzzles): show a crown.
    for (let r = 0; r < n; r++) {
      const i = r * n + solution[r];
      if (marks[i] !== CROWN) return { type: 'place', cell: i, focus: [i], text: 'A crown belongs here.' };
    }
    return null;
  }

  const Crowns = {
    EMPTY, CROSS, CROWN, SIZES, COLOR_NAMES, DAILY_SIZES,
    rng, hashString, neighbors, units, unitName, ruledOut,
    countSolutions, sweep, context, deduce, solveLogically,
    randomSolution, growRegions, otherSolution, repair, generate,
    dailySize, dailySeed, daily, shareText, archiveDays, foldOldStats,
    cycle, crowns, conflicts, isSolved, blocked, hint,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Crowns;
  if (typeof document === 'undefined') return;


  // ======================================================================
  // Browser UI
  // ======================================================================

  const fmt = Gamebox.formatTime;
  const store = Gamebox.init({
    id: 'crowns',
    title: 'Crowns',
    metric: { label: 'Best time', better: 'low', format: fmt },
    // Stats modes: "daily", and one per practice size ("8" -> "8×8").
    modes: (id) => (id === 'daily' ? 'Daily' : `${id}×${id}`),
    daily: true,
  });

  const $ = (id) => document.getElementById(id);
  const els = {
    board: $('board'), wrap: $('board-wrap'), fx: $('fx'), result: $('result'),
    size: $('size'), sizeLabel: $('size-label'), newGame: $('new-game'), autoX: $('auto-x'),
    archive: $('archive'),
    name: $('puzzle-name'), time: $('time'), count: $('count'),
    best: $('best'), bestStat: $('best-stat'), streak: $('streak'), streakStat: $('streak-stat'),
    undo: $('undo'), clear: $('clear'), hint: $('hint'), status: $('status'),
    tabs: [...document.querySelectorAll('.tab')],
  };

  const reduceMotion = Gamebox.reducedMotion;
  const SVG_CROWN = '<svg class="crown" viewBox="0 0 100 100" aria-hidden="true">' +
    '<path class="body" d="M16 70 L10 32 L33 50 L50 18 L67 50 L90 32 L84 70 Z"/>' +
    '<path class="shine" d="M24 60 L21 44"/>' +
    '<rect class="band" x="15" y="68" width="70" height="15" rx="4"/>' +
    '<circle class="tip" cx="10" cy="30" r="6.5"/><circle class="tip" cx="50" cy="16" r="7"/><circle class="tip" cx="90" cy="30" r="6.5"/>' +
    '<circle class="gem" cx="50" cy="75.5" r="4.5"/></svg>';
  const SVG_X = '<svg class="x-mark" viewBox="0 0 100 100" aria-hidden="true"><line x1="24" y1="24" x2="76" y2="76"/><line x1="76" y1="24" x2="24" y2="76"/></svg>';
  const SVG_GHOST = SVG_X.replace('class="x-mark"', 'class="x-mark ghost"');

  let puzzle = null;
  let marks = [];
  let shown = []; // what each cell currently displays, to animate only changes
  let cellEls = [];
  let history = [];
  let mode = 'daily'; // 'daily' | 'practice' | 'archive' (a past daily)
  let autoX = true;
  let focus = 0;
  let finished = false;
  let hintsUsed = 0;
  let pendingHint = null;
  let hideResult = null;

  const clock = Gamebox.timer((secs) => { els.time.textContent = fmt(secs); });

  // ---------- storage

  /** Move the pre-Gamebox keys over once so nobody loses a streak or a best. */
  function migrate() {
    store.migrate('crowns-mode', 'mode', (raw) => raw);
    store.migrate('crowns-size', 'size', Number);
    store.migrate('crowns-autox', 'autoX', (raw) => raw !== '0');
    store.migrate('crowns-daily-progress', 'daily-progress');
    const bests = {};
    let found = false;
    for (const n of SIZES) {
      const raw = Gamebox.readRaw(`crowns-best-${n}`);
      if (raw == null) continue;
      found = true;
      const v = parseInt(raw, 10);
      if (Number.isFinite(v)) bests[n] = v;
    }
    const rawStreak = Gamebox.readRaw('crowns-streak');
    if (!found && rawStreak == null) return;
    let streak = null;
    try { streak = JSON.parse(rawStreak); } catch (_) { /* unreadable: start afresh */ }
    store.set('stats', Crowns.foldOldStats(store.get('stats'), bests, streak, store.get('daily-progress')));
    for (const n of SIZES) Gamebox.removeRaw(`crowns-best-${n}`);
    Gamebox.removeRaw('crowns-streak');
  }

  /** Each mode keeps its own puzzle in progress, so switching never loses one. */
  function saveProgress() {
    if (!puzzle) return;
    const data = {
      marks,
      elapsed: Math.round(clock.seconds() * 10) / 10,
      hints: hintsUsed,
      done: finished,
      history: history.slice(-100),
    };
    if (puzzle.daily) data.key = puzzle.daily;
    else { data.n = puzzle.n; data.seed = puzzle.seed; }
    store.set(`${mode}-progress`, data);
  }

  /** Started and not finished: leaving it needs a confirm (practice only, the rest resume). */
  function inProgress() {
    return !finished && (hintsUsed > 0 || marks.some((m) => m !== EMPTY));
  }

  function statsMode() { return mode === 'daily' ? 'daily' : String(puzzle.n); }

  // ---------- board

  function build() {
    const { n, regions } = puzzle;
    els.board.innerHTML = '';
    els.board.style.setProperty('--n', n);
    els.board.classList.remove('won');
    cellEls = [];
    shown = new Array(n * n).fill(-1);
    for (let i = 0; i < n * n; i++) {
      const r = Math.floor(i / n);
      const c = i % n;
      const g = regions[i];
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = `cell g${g}`;
      if (r === 0 || regions[i - n] !== g) cell.classList.add('et');
      if (r === n - 1 || regions[i + n] !== g) cell.classList.add('eb');
      if (c === 0 || regions[i - 1] !== g) cell.classList.add('el');
      if (c === n - 1 || regions[i + 1] !== g) cell.classList.add('er');
      if (i === 0) cell.classList.add('c-tl');
      if (i === n - 1) cell.classList.add('c-tr');
      if (i === n * (n - 1)) cell.classList.add('c-bl');
      if (i === n * n - 1) cell.classList.add('c-br');
      cell.dataset.i = i;
      cell.tabIndex = i === focus ? 0 : -1;
      cell.setAttribute('role', 'gridcell');
      const slot = document.createElement('span');
      slot.className = 'mark-slot';
      cell.appendChild(slot);
      els.board.appendChild(cell);
      cellEls.push(cell);
    }
  }

  function cellName(i) {
    const n = puzzle.n;
    return `row ${Math.floor(i / n) + 1}, column ${i % n + 1}, ${Crowns.COLOR_NAMES[puzzle.regions[i]]}`;
  }

  /** Redraw marks and overlays. `origin`: cell just changed, for ripple delays. */
  function render(origin = -1, animate = true) {
    const { n, regions } = puzzle;
    const conf = Crowns.conflicts(n, regions, marks);
    const block = autoX ? Crowns.blocked(n, regions, marks) : null;
    const hintFocus = new Set(pendingHint ? pendingHint.focus : []);
    const hintCells = new Set(pendingHint ? (pendingHint.type === 'place' ? [pendingHint.cell] : pendingHint.cells) : []);
    const or = origin >= 0 ? Math.floor(origin / n) : 0;
    const oc = origin >= 0 ? origin % n : 0;
    for (let i = 0; i < n * n; i++) {
      const cell = cellEls[i];
      const m = marks[i];
      const isBlocked = !!(block && block[i] && m === EMPTY);
      const look = m === CROWN ? 'crown' : m === CROSS ? 'x' : isBlocked ? 'ghost' : 'empty';
      if (shown[i] !== look) {
        const slot = cell.firstChild;
        slot.innerHTML = look === 'crown' ? SVG_CROWN : look === 'x' ? SVG_X : look === 'ghost' ? SVG_GHOST : '';
        const svg = slot.firstChild;
        if (animate && svg && !reduceMotion) {
          if (look === 'crown') svg.classList.add('pop-crown');
          else if (look === 'x') svg.classList.add('pop-x');
          else if (look === 'ghost') {
            svg.style.animation = `x-pop 0.25s ease-out ${cellDelay(i, or, oc, origin)} both`;
          }
        }
        shown[i] = look;
      }
      if (origin >= 0) cell.style.setProperty('--d', cellDelay(i, or, oc, origin));
      cell.classList.toggle('blocked', isBlocked);
      cell.classList.toggle('has-crown', m === CROWN);
      cell.classList.toggle('conflict', conf.cells.has(i));
      cell.classList.toggle('bad', conf.crowns.has(i));
      cell.classList.toggle('hint-focus', hintFocus.has(i));
      cell.classList.toggle('hint-target', hintCells.has(i));
      const what = m === CROWN ? 'crown' : m === CROSS ? 'cross' : isBlocked ? 'ruled out' : 'empty';
      cell.setAttribute('aria-label', `${cellName(i)}: ${what}`);
    }
    const count = Crowns.crowns(marks).length;
    els.count.textContent = `${count}/${n}`;
    els.undo.disabled = history.length === 0 || finished;
    els.clear.disabled = finished;
    els.hint.disabled = finished;
    els.time.textContent = fmt(clock.seconds());
    renderMeta();
  }

  function cellDelay(i, or, oc, origin) {
    if (origin < 0 || reduceMotion) return '0ms';
    const n = puzzle.n;
    const d = Math.max(Math.abs(Math.floor(i / n) - or), Math.abs(i % n - oc));
    return `${d * 35}ms`;
  }

  function renderMeta() {
    const n = puzzle.n;
    const best = mode === 'archive' ? null : Gamebox.best(statsMode());
    els.bestStat.hidden = best == null;
    if (best != null) els.best.textContent = fmt(best);
    const streak = mode === 'daily' ? Gamebox.currentDailyStreak(Gamebox.loadStats()) : 0;
    els.streakStat.hidden = streak === 0;
    els.streak.textContent = `${streak} ${streak === 1 ? 'day' : 'days'}`;
    if (mode === 'practice') els.name.textContent = `Practice ${n}×${n}`;
    else els.name.textContent = `${mode === 'archive' ? 'Archive' : 'Daily'} #${Gamebox.dayNumber(puzzle.daily)}`;
  }

  function setStatus(text, hinting = false) {
    els.status.textContent = text;
    els.status.classList.toggle('hinting', hinting);
  }

  // ---------- effects

  function cellCenter(i) {
    const cell = cellEls[i].getBoundingClientRect();
    const wrap = els.wrap.getBoundingClientRect();
    return { x: cell.left - wrap.left + cell.width / 2, y: cell.top - wrap.top + cell.height / 2, w: cell.width };
  }

  function burst(i, count = 10, spread = 1) {
    if (reduceMotion) return;
    const { x, y, w } = cellCenter(i);
    const ring = document.createElement('div');
    ring.className = 'ring';
    Object.assign(ring.style, { left: `${x - w / 2}px`, top: `${y - w / 2}px`, width: `${w}px`, height: `${w}px` });
    els.fx.appendChild(ring);
    ring.animate([{ transform: 'scale(0.4)', opacity: 0.9 }, { transform: 'scale(1.6)', opacity: 0 }], { duration: 500, easing: 'ease-out' })
      .onfinish = () => ring.remove();
    for (let k = 0; k < count; k++) {
      const s = document.createElement('div');
      s.className = 'spark';
      s.style.left = `${x}px`;
      s.style.top = `${y}px`;
      if (k % 3 === 1) s.style.background = 'var(--gold-hi)';
      if (k % 5 === 4) s.style.background = 'var(--gem)';
      els.fx.appendChild(s);
      const a = (k / count) * Math.PI * 2 + Math.random() * 0.5;
      const dist = w * (0.7 + Math.random() * 0.6) * spread;
      const dx = Math.cos(a) * dist;
      const dy = Math.sin(a) * dist;
      s.animate([
        { transform: 'translate(0,0) rotate(45deg) scale(1)', opacity: 1 },
        { transform: `translate(${dx}px, ${dy + w * 0.3}px) rotate(${225 + Math.random() * 180}deg) scale(0.2)`, opacity: 0 },
      ], { duration: 550 + Math.random() * 250, easing: 'cubic-bezier(0.2, 0.7, 0.4, 1)' }).onfinish = () => s.remove();
    }
  }

  function floatText(i, text) {
    if (reduceMotion) return;
    const { x, y } = cellCenter(i);
    const f = document.createElement('div');
    f.className = 'float';
    f.textContent = text;
    f.style.left = `${x}px`;
    f.style.top = `${y}px`;
    els.fx.appendChild(f);
    setTimeout(() => f.remove(), 950);
  }

  function bump(el) {
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  // ---------- actions

  function snapshot() {
    history.push(marks.slice());
    if (history.length > 500) history.shift();
  }

  /** Apply new marks (already snapshotted). `origin` drives effects. */
  function commit(origin = -1) {
    const before = shown.slice();
    pendingHint = null;
    setStatus('');
    if (!finished) clock.start();
    render(origin);
    const solved = Crowns.isSolved(puzzle.n, puzzle.regions, marks);
    if (origin >= 0 && marks[origin] === CROWN && before[origin] !== 'crown') {
      const conf = Crowns.conflicts(puzzle.n, puzzle.regions, marks);
      if (conf.crowns.has(origin)) {
        Gamebox.sound('error');
      } else {
        if (!solved) Gamebox.sound('place');
        burst(origin);
        floatText(origin, `${Crowns.crowns(marks).length}/${puzzle.n}`);
        bump(els.count);
      }
    } else if (origin >= 0 && marks[origin] === CROSS) {
      Gamebox.sound('tap');
    }
    if (solved) win();
    else saveProgress();
  }

  function setMark(i, value) {
    if (finished || marks[i] === value) return;
    snapshot();
    marks[i] = value;
    commit(i);
  }

  function undo() {
    if (!history.length || finished) return;
    marks = history.pop();
    Gamebox.sound('tap');
    pendingHint = null;
    setStatus('');
    render(-1, false);
    saveProgress();
  }

  function clearBoard() {
    if (finished || marks.every((m) => m === EMPTY)) return;
    snapshot();
    marks = marks.map(() => EMPTY);
    pendingHint = null;
    setStatus('Board cleared. Undo brings it back.');
    render(-1, false);
    saveProgress();
  }

  function useHint() {
    if (finished) return;
    if (pendingHint) {
      // Second press applies the hint.
      const h = pendingHint;
      snapshot();
      if (h.type === 'place') marks[h.cell] = CROWN;
      else if (h.type === 'mistake') for (const i of h.cells) marks[i] = EMPTY;
      else for (const i of h.cells) if (marks[i] === EMPTY) marks[i] = CROSS;
      commit(h.type === 'place' ? h.cell : -1);
      return;
    }
    const h = Crowns.hint(puzzle, marks);
    if (!h) return;
    hintsUsed++;
    clock.start();
    pendingHint = h;
    setStatus(`${h.text} Press Hint again to apply.`, true);
    render(-1, false);
    saveProgress();
  }

  function cancelHint() {
    if (!pendingHint) return;
    pendingHint = null;
    setStatus('');
    render(-1, false);
  }

  // ---------- win

  function win() {
    finished = true;
    clock.stop();
    const secs = Math.max(1, Math.round(clock.seconds()));
    clock.reset(secs);
    const n = puzzle.n;
    let res = { newBest: false, dailyStreak: 0 };
    let share = null;
    if (mode === 'archive') {
      // Past dailies never touch the streak or the stats; just remember the solve.
      const played = store.get('archive', {});
      if (played[puzzle.daily] == null || secs < played[puzzle.daily]) played[puzzle.daily] = secs;
      store.set('archive', played);
    } else {
      res = Gamebox.record({
        mode: statsMode(),
        won: true,
        value: secs,
        daily: mode === 'daily' ? puzzle.daily : null,
        noBest: hintsUsed > 0, // a hinted solve is no best time
      });
      if (mode === 'daily') {
        // The share line needs the streak, which record() just worked out.
        share = Crowns.shareText(puzzle.daily, secs, hintsUsed, res.dailyStreak);
        const stats = Gamebox.loadStats();
        const day = Gamebox.dailyResult(stats, puzzle.daily);
        if (day) { day.text = share; store.set('stats', stats); }
      }
    }
    saveProgress();
    Gamebox.sound('win');
    render(-1, false);
    setStatus('');
    const order = Crowns.crowns(marks);
    els.board.classList.add('won');
    if (!reduceMotion) {
      for (let i = 0; i < n * n; i++) {
        const r = Math.floor(i / n);
        const c = i % n;
        cellEls[i].style.setProperty('--w', `${(r + c) * 45}ms`);
      }
      order.forEach((i, k) => setTimeout(() => burst(i, 14, 1.4), ((Math.floor(i / n) + i % n) * 45) + 120 + k * 10));
    }
    showWin({ secs, newBest: res.newBest, streak: mode === 'daily' ? res.dailyStreak : 0, share, delay: (2 * n - 2) * 45 + 900 });
  }

  function showWin({ secs, newBest, streak, share, revisit, delay = 0 }) {
    const n = puzzle.n;
    const where = mode === 'practice'
      ? `Practice · ${n}×${n}`
      : `${mode === 'archive' ? 'Archive' : 'Daily'} #${Gamebox.dayNumber(puzzle.daily)} · ${n}×${n}`;
    const hints = hintsUsed ? ` · ${hintsUsed} ${hintsUsed === 1 ? 'hint' : 'hints'}` : '';
    const lines = [fmt(secs), where + hints];
    if (streak) lines.push(`Daily streak: ${streak} ${streak === 1 ? 'day' : 'days'}`);
    if (revisit) lines.push('Solved earlier today. A new daily arrives tomorrow.');
    const view = { label: 'View board', onClick: () => { hideResult(); setStatus('Solved. Every crown in its place.'); } };
    let actions;
    if (mode === 'daily') actions = [{ label: 'Play practice', primary: true, onClick: () => setMode('practice') }, { label: 'Past dailies', onClick: openArchive }, view];
    else if (mode === 'archive') actions = [{ label: 'Past dailies', primary: true, onClick: openArchive }, { label: 'Today’s daily', onClick: () => setMode('daily') }, view];
    else actions = [{ label: 'Next puzzle', primary: true, onClick: () => newPractice(false) }, view];
    const badge = document.createElement('div');
    badge.className = 'big-crown';
    badge.innerHTML = SVG_CROWN;
    hideResult = Gamebox.showResult(els.result, {
      title: 'Solved!',
      lines,
      newBest,
      newBestText: mode === 'daily' ? 'New best daily time!' : `New best for ${n}×${n}!`,
      share,
      actions,
      delay,
    });
    els.result.querySelector('.result-inner').prepend(badge);
  }

  // ---------- starting puzzles

  function start(p, saved) {
    if (hideResult) hideResult();
    hideResult = null;
    els.result.hidden = true;
    puzzle = p;
    const n2 = p.n * p.n;
    const ok = saved && Array.isArray(saved.marks) && saved.marks.length === n2;
    marks = ok ? saved.marks.slice() : new Array(n2).fill(EMPTY);
    history = ok && Array.isArray(saved.history) ? saved.history.filter((h) => Array.isArray(h) && h.length === n2) : [];
    finished = false;
    hintsUsed = ok ? saved.hints || 0 : 0;
    pendingHint = null;
    clock.reset(ok ? saved.elapsed || 0 : 0);
    focus = Math.min(focus, n2 - 1);
    els.fx.innerHTML = '';
    build();
    render(-1, false);
    if (ok && saved.done && Crowns.isSolved(p.n, p.regions, marks)) {
      finished = true;
      render(-1, false);
      els.board.classList.add('won');
      const day = mode === 'daily' ? Gamebox.dailyResult(Gamebox.loadStats(), p.daily) : null;
      const secs = day && day.value ? day.value : Math.round(clock.seconds());
      showWin({
        secs,
        streak: mode === 'daily' ? Gamebox.currentDailyStreak(Gamebox.loadStats()) : 0,
        share: mode === 'daily' ? (day && day.text) || Crowns.shareText(p.daily, secs, hintsUsed, 0) : null,
        revisit: mode === 'daily',
      });
      setStatus('');
    } else if (ok && (marks.some((m) => m !== EMPTY) || hintsUsed)) {
      setStatus('Welcome back. Your puzzle is as you left it.');
    } else {
      setStatus(mode === 'daily' ? 'Today’s puzzle is the same for everyone. Good luck!' : '');
    }
  }

  function newDaily() {
    const key = Gamebox.today();
    const saved = store.get('daily-progress');
    start(Crowns.daily(key), saved && saved.key === key ? saved : null);
  }

  /** A fresh practice puzzle of the selected size. Resolves false if the player kept the old one. */
  async function newPractice(ask = true) {
    if (ask && mode === 'practice' && inProgress()) {
      const ok = await Gamebox.confirm({ title: 'Start a new puzzle?', message: 'Your current puzzle will be lost.', ok: 'New puzzle' });
      if (!ok) return false;
    }
    const n = Number(els.size.value);
    store.set('size', n);
    start(Crowns.generate(n, (Math.random() * 4294967296) >>> 0), null);
    saveProgress();
    return true;
  }

  function resumePractice() {
    const saved = store.get('practice-progress');
    if (saved && !saved.done && SIZES.includes(saved.n) && Number.isFinite(saved.seed)) {
      els.size.value = String(saved.n);
      start(Crowns.generate(saved.n, saved.seed), saved);
    } else {
      newPractice(false);
    }
  }

  function playArchive(key) {
    const saved = store.get('archive-progress');
    start(Crowns.daily(key), saved && saved.key === key && !saved.done ? saved : null);
    if (!inProgress()) setStatus(`Daily #${Gamebox.dayNumber(key)} from the archive. It does not count for your streak.`);
  }

  function setMode(m, key) {
    if (puzzle && !finished) saveProgress();
    mode = m;
    if (m !== 'archive') store.set('mode', m);
    for (const t of els.tabs) t.setAttribute('aria-pressed', String(t.dataset.mode === m));
    els.sizeLabel.hidden = m !== 'practice';
    els.newGame.hidden = m !== 'practice';
    els.archive.hidden = m === 'practice';
    if (m === 'daily') newDaily();
    else if (m === 'practice') resumePractice();
    else playArchive(key);
  }

  // ---------- archive of past dailies

  function openArchive() {
    const days = Crowns.archiveDays(Gamebox.today(), 30, Gamebox.loadStats(), store.get('archive', {}));
    const list = document.createElement('div');
    list.className = 'archive-list';
    if (!days.length) {
      const p = document.createElement('p');
      p.className = 'gb-empty';
      p.textContent = 'No past dailies yet.';
      list.appendChild(p);
    }
    let close = null;
    for (const d of days) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'archive-day' + (d.solved ? ' solved' : '');
      const date = new Date(`${d.key}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
      const cells = [`#${d.number}`, date, `${d.n}×${d.n}`, d.solved ? `✓ ${d.value != null ? fmt(d.value) : ''}` : ''];
      for (const text of cells) {
        const s = document.createElement('span');
        s.textContent = text;
        b.appendChild(s);
      }
      b.setAttribute('aria-label', `Daily ${d.number}, ${date}, ${d.n} by ${d.n}${d.solved ? ', solved' : ''}`);
      b.addEventListener('click', () => { close(); setMode('archive', d.key); });
      list.appendChild(b);
    }
    close = Gamebox.modal('Past dailies', list, [{ label: 'Close' }]);
  }

  // ---------- input

  function cellAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const cell = el && el.closest && el.closest('.cell');
    return cell && els.board.contains(cell) ? Number(cell.dataset.i) : -1;
  }

  function setFocus(i, move = true) {
    if (cellEls[focus]) cellEls[focus].tabIndex = -1;
    focus = i;
    cellEls[focus].tabIndex = 0;
    if (move) cellEls[focus].focus();
  }

  let drag = null;

  els.board.addEventListener('pointerdown', (e) => {
    const i = cellAt(e.clientX, e.clientY);
    if (i < 0 || finished) return;
    setFocus(i, false);
    if (e.button === 2) {
      setMark(i, marks[i] === CROWN ? EMPTY : CROWN);
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    try { els.board.setPointerCapture(e.pointerId); } catch (_) { /* not supported */ }
    drag = { id: e.pointerId, start: i, last: i, painting: false, erase: marks[i] === CROSS };
  });

  function paint(i) {
    if (drag.erase ? marks[i] === CROSS : marks[i] === EMPTY) {
      marks[i] = drag.erase ? EMPTY : CROSS;
      return true;
    }
    return false;
  }

  els.board.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const i = cellAt(e.clientX, e.clientY);
    if (i < 0 || i === drag.last) return;
    if (!drag.painting) {
      drag.painting = true;
      snapshot();
      paint(drag.start);
    }
    // Fill in cells skipped by a fast drag.
    const n = puzzle.n;
    let r = Math.floor(drag.last / n);
    let c = drag.last % n;
    const tr = Math.floor(i / n);
    const tc = i % n;
    let changed = false;
    while (r !== tr || c !== tc) {
      r += Math.sign(tr - r);
      c += Math.sign(tc - c);
      changed = paint(r * n + c) || changed;
    }
    drag.last = i;
    pendingHint = null;
    setStatus('');
    clock.start();
    render(-1);
    if (changed) saveProgress();
  });

  function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (e.type === 'pointercancel') return;
    if (!d.painting) setMark(d.start, Crowns.cycle(marks[d.start]));
    else if (Crowns.isSolved(puzzle.n, puzzle.regions, marks)) win();
  }
  els.board.addEventListener('pointerup', endDrag);
  els.board.addEventListener('pointercancel', endDrag);
  els.board.addEventListener('contextmenu', (e) => e.preventDefault());

  els.board.addEventListener('keydown', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell || Gamebox.ignoreKey(e)) return;
    const i = Number(cell.dataset.i);
    const n = puzzle.n;
    const r = Math.floor(i / n);
    const c = i % n;
    const moves = { ArrowUp: [r - 1, c], ArrowDown: [r + 1, c], ArrowLeft: [r, c - 1], ArrowRight: [r, c + 1] };
    if (moves[e.key]) {
      e.preventDefault();
      const [nr, nc] = moves[e.key];
      setFocus(((nr + n) % n) * n + ((nc + n) % n));
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      setMark(i, Crowns.cycle(marks[i]));
    } else if (e.key === 'x' || e.key === 'X') {
      setMark(i, marks[i] === CROSS ? EMPTY : CROSS);
    } else if (e.key === 'c' || e.key === 'C') {
      setMark(i, marks[i] === CROWN ? EMPTY : CROWN);
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      setMark(i, EMPTY);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === 'z' && !e.altKey) { e.preventDefault(); undo(); }
      return;
    }
    if (e.altKey) return;
    if (k === 'u' || k === 'z') undo();
    else if (k === 'h') useHint();
    else if (k === 'n' && mode === 'practice') newPractice();
    else if (e.key === 'Escape') cancelHint();
  });

  els.undo.addEventListener('click', undo);
  els.clear.addEventListener('click', clearBoard);
  els.hint.addEventListener('click', useHint);
  els.newGame.addEventListener('click', () => newPractice());
  els.archive.addEventListener('click', openArchive);
  els.size.addEventListener('change', async () => {
    if (!(await newPractice())) els.size.value = String(puzzle.n);
  });
  for (const t of els.tabs) t.addEventListener('click', () => { if (t.dataset.mode !== mode || finished) setMode(t.dataset.mode); });
  els.autoX.addEventListener('click', () => {
    autoX = !autoX;
    store.set('autoX', autoX);
    els.autoX.setAttribute('aria-pressed', String(autoX));
    render(-1);
  });

  // The clock pauses itself while the page is hidden (Gamebox.timer). Save on the
  // way out; on the way back, a daily left untouched over midnight becomes today's.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { saveProgress(); return; }
    if (mode === 'daily' && puzzle && puzzle.daily !== Gamebox.today() && !inProgress()) newDaily();
  });
  window.addEventListener('pagehide', saveProgress);

  // ---------- boot

  migrate();
  autoX = store.get('autoX', true) !== false;
  els.autoX.setAttribute('aria-pressed', String(autoX));
  const savedSize = Number(store.get('size'));
  if (SIZES.includes(savedSize)) els.size.value = String(savedSize);
  const asked = Gamebox.param('mode');
  setMode(asked === 'daily' || asked === 'practice' ? asked : store.get('mode') === 'practice' ? 'practice' : 'daily');
})();
