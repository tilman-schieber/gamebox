/* Sokoban — rules, solver and browser UI.
 *
 * Push every box onto a target. The rules live in `Sokoban` (pure functions,
 * no DOM) so they can be tested and used by the level generator.
 */
(function () {
  'use strict';

  const DIRS = {
    up: [-1, 0],
    down: [1, 0],
    left: [0, -1],
    right: [0, 1],
  };

  const Sokoban = {
    DIRS,

    /**
     * Parse a level from text lines.
     * # wall, space floor, . target, $ box, * box on target, @ player, + player on target.
     */
    parse(lines) {
      const h = lines.length;
      const w = Math.max(...lines.map((l) => l.length));
      const level = {
        h,
        w,
        wall: [],
        target: [],
        player: null,
        boxes: [],
      };
      for (let r = 0; r < h; r++) {
        level.wall.push([]);
        level.target.push([]);
        for (let c = 0; c < w; c++) {
          const ch = lines[r][c] || ' ';
          level.wall[r].push(ch === '#');
          level.target[r].push(ch === '.' || ch === '*' || ch === '+');
          if (ch === '$' || ch === '*') level.boxes.push([r, c]);
          if (ch === '@' || ch === '+') level.player = [r, c];
        }
      }
      return level;
    },

    /** The same level written back as text lines (for generated levels and tests). */
    toLines(level) {
      const out = [];
      for (let r = 0; r < level.h; r++) {
        let line = '';
        for (let c = 0; c < level.w; c++) {
          const box = level.boxes.some(([y, x]) => y === r && x === c);
          const player = level.player[0] === r && level.player[1] === c;
          const target = level.target[r][c];
          if (level.wall[r][c]) line += '#';
          else if (player) line += target ? '+' : '@';
          else if (box) line += target ? '*' : '$';
          else line += target ? '.' : ' ';
        }
        out.push(line);
      }
      return out;
    },

    isWall(level, r, c) {
      return r < 0 || c < 0 || r >= level.h || c >= level.w || level.wall[r][c];
    },

    boxAt(boxes, r, c) {
      return boxes.findIndex(([y, x]) => y === r && x === c);
    },

    isWon(level, boxes) {
      return boxes.every(([r, c]) => level.target[r][c]);
    },

    /** New state after moving in `dir`, or null if the move is blocked. States are never mutated. */
    step(level, state, dir) {
      const [dr, dc] = DIRS[dir];
      const [pr, pc] = state.player;
      const nr = pr + dr;
      const nc = pc + dc;
      if (Sokoban.isWall(level, nr, nc)) return null;
      const i = Sokoban.boxAt(state.boxes, nr, nc);
      if (i < 0) return { player: [nr, nc], boxes: state.boxes };
      const br = nr + dr;
      const bc = nc + dc;
      if (Sokoban.isWall(level, br, bc) || Sokoban.boxAt(state.boxes, br, bc) >= 0) return null;
      const boxes = state.boxes.map((b) => b.slice());
      boxes[i] = [br, bc];
      return { player: [nr, nc], boxes };
    },

    /** Key that treats all player positions reachable without pushing as the same. */
    canonicalKey(level, state) {
      const { player, boxes } = state;
      const seen = new Set([player.join(',')]);
      const stack = [player];
      let min = player;
      while (stack.length) {
        const [r, c] = stack.pop();
        if (r < min[0] || (r === min[0] && c < min[1])) min = [r, c];
        for (const [dr, dc] of Object.values(DIRS)) {
          const nr = r + dr;
          const nc = c + dc;
          const k = nr + ',' + nc;
          if (seen.has(k) || Sokoban.isWall(level, nr, nc) || Sokoban.boxAt(boxes, nr, nc) >= 0) continue;
          seen.add(k);
          stack.push([nr, nc]);
        }
      }
      const sorted = boxes.map((b) => b.join(',')).sort();
      return min.join(',') + '|' + sorted.join(';');
    },

    /**
     * Shortest solution as a list of directions, or null if none exists within
     * `maxStates` explored states. Searches over pushes: from each state every
     * push reachable by walking is tried, and the walk to it is recorded.
     * The result is push-optimal, which is what decides how hard a level is.
     */
    solve(level, maxStates = 300000, from = null) {
      const start = { player: (from || level).player, boxes: (from || level).boxes, walk: [] };
      if (Sokoban.isWon(level, start.boxes)) return [];
      const nodes = [start];
      const seen = new Set([Sokoban.canonicalKey(level, start)]);
      for (let head = 0; head < nodes.length && nodes.length < maxStates; head++) {
        const node = nodes[head];
        for (const { cell, path } of Sokoban.reachable(level, node.player, node.boxes)) {
          for (const dir of Object.keys(DIRS)) {
            const [dr, dc] = DIRS[dir];
            const bi = Sokoban.boxAt(node.boxes, cell[0] + dr, cell[1] + dc);
            if (bi < 0) continue;
            const br = cell[0] + 2 * dr;
            const bc = cell[1] + 2 * dc;
            if (Sokoban.isWall(level, br, bc) || Sokoban.boxAt(node.boxes, br, bc) >= 0) continue;
            const boxes = node.boxes.map((b) => b.slice());
            boxes[bi] = [br, bc];
            const child = {
              player: [cell[0] + dr, cell[1] + dc],
              boxes,
              parent: head,
              walk: [...path, dir],
            };
            if (Sokoban.isWon(level, boxes)) {
              nodes.push(child);
              return Sokoban.fullPath(nodes, nodes.length - 1);
            }
            const key = Sokoban.canonicalKey(level, child);
            if (seen.has(key)) continue;
            seen.add(key);
            nodes.push(child);
          }
        }
      }
      return null;
    },

    /** Cells the player can walk to without pushing, each with the walk that reaches it. */
    reachable(level, from, boxes) {
      const key = (r, c) => r + ',' + c;
      const info = new Map([[key(...from), { cell: from, path: [] }]]);
      const queue = [from];
      for (let i = 0; i < queue.length; i++) {
        const [r, c] = queue[i];
        for (const [dir, [dr, dc]] of Object.entries(DIRS)) {
          const nr = r + dr;
          const nc = c + dc;
          const k = key(nr, nc);
          if (info.has(k) || Sokoban.isWall(level, nr, nc) || Sokoban.boxAt(boxes, nr, nc) >= 0) continue;
          info.set(k, { cell: [nr, nc], path: [...info.get(key(r, c)).path, dir] });
          queue.push([nr, nc]);
        }
      }
      return [...info.values()];
    },

    /** Concatenated walk and push directions from the start to nodes[index]. */
    fullPath(nodes, index) {
      const segments = [];
      for (let i = index; i > 0; i = nodes[i].parent) segments.push(nodes[i].walk);
      return segments.reverse().flat();
    },

    /**
     * Cells where a box can never reach a target ("dead squares"): found by
     * pulling a box backwards from every target. A box pushed onto one of these
     * can never be solved, so the move solver skips such states.
     */
    deadCells(level) {
      const alive = new Set();
      const stack = [];
      for (let r = 0; r < level.h; r++) {
        for (let c = 0; c < level.w; c++) {
          if (level.target[r][c]) { alive.add(r * level.w + c); stack.push([r, c]); }
        }
      }
      while (stack.length) {
        const [r, c] = stack.pop();
        for (const [dr, dc] of Object.values(DIRS)) {
          // A push in this direction would bring the box here from (br, bc), with the player behind it at (pr, pc).
          const br = r - dr;
          const bc = c - dc;
          const pr = r - 2 * dr;
          const pc = c - 2 * dc;
          if (Sokoban.isWall(level, br, bc) || Sokoban.isWall(level, pr, pc)) continue;
          const k = br * level.w + bc;
          if (alive.has(k)) continue;
          alive.add(k);
          stack.push([br, bc]);
        }
      }
      const dead = new Set();
      for (let r = 0; r < level.h; r++) {
        for (let c = 0; c < level.w; c++) {
          if (!level.wall[r][c] && !alive.has(r * level.w + c)) dead.add(r * level.w + c);
        }
      }
      return dead;
    },

    /**
     * Index of a box that is stuck in a corner (walls on two sides at right
     * angles, not on a target), or -1. The simplest deadlock to explain to a player.
     */
    cornerDeadlock(level, boxes) {
      return boxes.findIndex(([r, c]) => {
        if (level.target[r][c]) return false;
        const up = Sokoban.isWall(level, r - 1, c);
        const down = Sokoban.isWall(level, r + 1, c);
        const left = Sokoban.isWall(level, r, c - 1);
        const right = Sokoban.isWall(level, r, c + 1);
        return (up || down) && (left || right);
      });
    },

    /**
     * Fewest-moves solution from `from` ({ player, boxes }, default the level's
     * start) by breadth-first search over (player, boxes) states, or null if
     * none is found within `maxStates`. Slower than `solve`, but its result is
     * move-optimal, so it gives an honest par and the hint's next step.
     */
    solveMoves(level, from = null, maxStates = 400000) {
      const w = level.w;
      const start = from || { player: level.player, boxes: level.boxes };
      const dead = Sokoban.deadCells(level);
      const enc = (p, boxes) => p + ':' + boxes.join(',');
      const startBoxes = start.boxes.map(([r, c]) => r * w + c).sort((a, b) => a - b);
      const isWon = (boxes) => boxes.every((b) => level.target[Math.floor(b / w)][b % w]);
      if (isWon(startBoxes)) return [];
      const dirs = Object.entries(DIRS);
      const startKey = enc(start.player[0] * w + start.player[1], startBoxes);
      const parent = new Map([[startKey, null]]);
      let frontier = [[start.player[0] * w + start.player[1], startBoxes, startKey]];
      while (frontier.length) {
        const next = [];
        for (const [p, boxes, key] of frontier) {
          const pr = Math.floor(p / w);
          const pc = p % w;
          for (const [dir, [dr, dc]] of dirs) {
            const nr = pr + dr;
            const nc = pc + dc;
            if (Sokoban.isWall(level, nr, nc)) continue;
            const np = nr * w + nc;
            let nb = boxes;
            const bi = boxes.indexOf(np);
            if (bi >= 0) {
              const br = nr + dr;
              const bc = nc + dc;
              const bp = br * w + bc;
              if (Sokoban.isWall(level, br, bc) || boxes.includes(bp) || dead.has(bp)) continue;
              nb = boxes.slice();
              nb[bi] = bp;
              nb.sort((a, b) => a - b);
            }
            const k = enc(np, nb);
            if (parent.has(k)) continue;
            parent.set(k, [key, dir]);
            if (nb !== boxes && isWon(nb)) {
              const path = [];
              for (let at = k; parent.get(at); at = parent.get(at)[0]) path.push(parent.get(at)[1]);
              return path.reverse();
            }
            if (parent.size >= maxStates) return null;
            next.push([np, nb, k]);
          }
        }
        frontier = next;
      }
      return null;
    },

    /** Number of pushes in a list of moves from a state (for showing "moves · pushes"). */
    countPushes(level, state, moves) {
      let s = state;
      let pushes = 0;
      for (const dir of moves) {
        const n = Sokoban.step(level, s, dir);
        if (!n) break;
        if (n.boxes !== s.boxes) pushes++;
        s = n;
      }
      return pushes;
    },

    /** Level group from its name: "Medium 4" → "medium". */
    group(lvl) {
      return lvl.name.split(' ')[0].toLowerCase();
    },

    /**
     * Index of the level of the day: chosen from the Medium and Hard levels by
     * `random` (a seeded rng), so everyone gets the same level on a date.
     */
    dailyIndex(levels, random) {
      const pool = [];
      levels.forEach((lvl, i) => {
        const g = Sokoban.group(lvl);
        if (g === 'medium' || g === 'hard') pool.push(i);
      });
      return pool[Math.floor(random() * pool.length)];
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Sokoban;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const levels = window.SOKOBAN_LEVELS;
  const GROUPS = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
  const store = Gamebox.init({
    id: 'sokoban',
    title: 'Sokoban',
    metric: { label: 'Fewest moves', better: 'low', format: (v) => String(v) },
    modes: Object.assign({ daily: 'Daily' }, GROUPS),
    daily: true,
    // One best across a whole group compares different levels; per-level bests show in the game.
    hideMetric: Object.keys(GROUPS),
  });

  const WALK_STEP = 110;             // ms per step when walking to a tapped cell
  const HINT_STATES = 150000;        // state cap for the hint solver: keeps it under a few hundred ms
  const KEY_TO_DIR = {
    ArrowUp: 'up', w: 'up', W: 'up',
    ArrowDown: 'down', s: 'down', S: 'down',
    ArrowLeft: 'left', a: 'left', A: 'left',
    ArrowRight: 'right', d: 'right', D: 'right',
  };

  // A level is identified by its layout, so best scores survive renaming or reordering.
  const levelId = (lvl) => lvl.lines.join('/');

  // ---- storage: migrate the old keys once

  store.migrate('sokoban-level', 'level', (raw) => Number(raw) || 0);
  store.migrate('sokoban-best', 'bests'); // { levelId: fewest moves }
  (function foldOldBests() {
    // Players with old bests get them in the stats too: each solved level counts as one won game.
    const bests = store.get('bests', {});
    if (store.get('stats') || !Object.keys(bests).length) return;
    const stats = { modes: {}, daily: null };
    for (const lvl of levels) {
      const v = bests[levelId(lvl)];
      if (v == null) continue;
      const g = Sokoban.group(lvl);
      const m = stats.modes[g] || (stats.modes[g] = { played: 0, won: 0, streak: 0, maxStreak: 0, best: null, total: 0, last: null });
      m.played++; m.won++; m.streak++; m.maxStreak = m.streak; m.total += v; m.last = v;
      m.best = m.best == null ? v : Math.min(m.best, v);
    }
    store.set('stats', stats);
  })();

  const loadBests = () => store.get('bests', {});
  // Solved levels, including hinted solves (which set no best).
  const isSolved = (lvl) => loadBests()[levelId(lvl)] != null || store.get('solved', []).includes(levelId(lvl));

  const els = {
    board: document.getElementById('board'),
    result: document.getElementById('result'),
    picker: document.getElementById('level-picker'),
    level: document.getElementById('level'),
    prev: document.getElementById('prev'),
    next: document.getElementById('next'),
    name: document.getElementById('name'),
    moves: document.getElementById('moves'),
    pushes: document.getElementById('pushes'),
    crates: document.getElementById('crates'),
    par: document.getElementById('par'),
    bestStat: document.getElementById('best-stat'),
    best: document.getElementById('best'),
    undo: document.getElementById('undo'),
    restart: document.getElementById('restart'),
    hint: document.getElementById('hint'),
    status: document.getElementById('status'),
    tabs: [...document.querySelectorAll('.tab')],
  };

  let mode = 'levels';  // 'levels' or 'daily'
  let dailyDate = null; // date of the daily being shown
  let index = 0;
  let level = null;     // parsed static layout
  let state = null;     // { player, boxes, moves, pushes }
  let history = [];     // earlier states, for undo (a restart is one of them)
  let hinted = false;   // a hint was used on this attempt: no best
  let finished = false; // solved and recorded
  let crateEls = [];
  let spriteEl = null;
  let hideResult = () => { els.result.hidden = true; };
  let walkQueue = [];   // steps left of a walk to a tapped cell
  let walkTimer = null;

  const dailyDone = () => Gamebox.dailyResult(Gamebox.loadStats(), dailyDate);
  const startState = () => ({ player: level.player, boxes: level.boxes, moves: 0, pushes: 0 });
  const progressKey = () => (mode === 'daily' ? 'daily-progress' : 'progress');

  // ---- saving and resuming

  function save() {
    const data = { index, state, history, hinted, finished };
    if (mode === 'daily') data.date = dailyDate;
    store.set(progressKey(), data);
  }

  /** A saved game for the current mode and level, if it fits the level. */
  function loadProgress() {
    const p = store.get(progressKey());
    if (!p || p.index !== index || !p.state) return null;
    if (mode === 'daily' && p.date !== dailyDate) return null;
    const ok = (s) => s && Array.isArray(s.player) && Array.isArray(s.boxes) && s.boxes.length === level.boxes.length;
    if (!ok(p.state) || !(p.history || []).every(ok)) return null;
    return p;
  }

  // ---- loading levels

  function loadDaily() {
    dailyDate = Gamebox.today();
    const i = Sokoban.dailyIndex(levels, Gamebox.rng(Gamebox.dailySeed('sokoban', dailyDate)));
    loadIndex(i);
  }

  function loadIndex(i, fresh = false) {
    stopWalk();
    index = Math.max(0, Math.min(levels.length - 1, i));
    if (mode === 'levels') store.set('level', index);
    level = Sokoban.parse(levels[index].lines);
    const saved = fresh ? null : loadProgress();
    state = saved ? saved.state : startState();
    history = saved ? saved.history || [] : [];
    hinted = saved ? !!saved.hinted : false;
    finished = saved ? !!saved.finished : false;
    // A solved daily stays solved for the day, even if its board was not saved.
    if (mode === 'daily' && dailyDone()) finished = true;
    if (!saved) save();
    setStatus('');
    build();
    render();
    populateLevels();
    if (finished) showWin(null);
  }

  function setMode(m) {
    stopWalk();
    mode = m === 'daily' ? 'daily' : 'levels';
    store.set('mode', mode);
    for (const t of els.tabs) t.setAttribute('aria-pressed', String(t.dataset.mode === mode));
    els.picker.hidden = mode === 'daily';
    if (mode === 'daily') loadDaily();
    else loadIndex(store.get('level', 0));
  }

  /** True when leaving would lose moves the player made. */
  const inProgress = () => !finished && (state.moves > 0 || history.length > 0);

  async function goTo(i) {
    if (i === index) return;
    if (inProgress()) {
      const ok = await Gamebox.confirm({ title: 'Leave this level?', message: 'Your moves on this level will be lost.', ok: 'Leave' });
      if (!ok) { els.level.value = String(index); return; }
    }
    loadIndex(i, true);
  }

  // A little worker in a hard hat, in three-quarter view facing right (flipped to face left).
  // Limbs are groups so the CSS can swing them around the hip and shoulder.
  const SPRITE_SVG = `
    <svg viewBox="0 0 40 40" aria-hidden="true">
      <ellipse class="shadow" cx="20" cy="37.2" rx="10" ry="2" />
      <g class="leg leg-l"><path d="M16.8 28 L16.2 34.5" /><ellipse class="boot" cx="16.9" cy="35.4" rx="2.9" ry="1.7" /></g>
      <g class="leg leg-r"><path d="M23.2 28 L23.8 34.5" /><ellipse class="boot" cx="24.5" cy="35.4" rx="2.9" ry="1.7" /></g>
      <g class="arm arm-l"><path d="M13.2 21 L10.6 27.2" /><circle class="hand" cx="10.3" cy="28" r="2.1" /></g>
      <path class="shirt" d="M12 23 Q12 19 16 19 L24 19 Q28 19 28 23 L28 26 L12 26 Z" />
      <path class="overalls" d="M13.5 22 L26.5 22 L26.5 30 Q26.5 31.5 25 31.5 L15 31.5 Q13.5 31.5 13.5 30 Z" />
      <circle class="button" cx="15.8" cy="23.6" r="0.9" />
      <circle class="button" cx="24.2" cy="23.6" r="0.9" />
      <g class="arm arm-r"><path d="M26.8 21 L29.4 27.2" /><circle class="hand" cx="29.7" cy="28" r="2.1" /></g>
      <circle class="head" cx="20" cy="12.6" r="7.6" />
      <ellipse class="cheek" cx="16.6" cy="15.4" rx="1.3" ry="0.8" />
      <ellipse class="cheek" cx="25.4" cy="15.4" rx="1.3" ry="0.8" />
      <ellipse class="eye" cx="18.4" cy="12.6" rx="1.05" ry="1.45" />
      <ellipse class="eye" cx="23.4" cy="12.6" rx="1.05" ry="1.45" />
      <path class="mouth" d="M19.6 16 Q21.2 17.3 22.8 16" />
      <path class="hat" d="M12 9.6 Q12.2 2.6 20 2.6 Q27.8 2.6 28 9.6 Z" />
      <rect class="hat" x="10.8" y="8.6" width="20.4" height="2.6" rx="1.3" />
      <rect class="hat-ridge" x="18.8" y="2.8" width="2.4" height="6" rx="1" />
    </svg>`;
  /** Position an element on the board grid, using its --r and --c. */
  function place(el, r, c) {
    el.style.setProperty('--r', r);
    el.style.setProperty('--c', c);
  }

  function restartAnimation(el, cls) {
    el.classList.remove('walking', 'pushing');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add(cls);
  }

  function build() {
    hideResult();
    els.board.innerHTML = '';
    els.board.style.setProperty('--cols', level.w);
    els.board.style.setProperty('--rows', level.h);
    // Floor the player can never reach (outside the room) is drawn as empty space.
    const inside = new Set(Sokoban.reachable(level, level.player, []).map(({ cell }) => cell.join(',')));
    for (let r = 0; r < level.h; r++) {
      for (let c = 0; c < level.w; c++) {
        const el = document.createElement('div');
        el.className = 'cell';
        el.dataset.r = r;
        el.dataset.c = c;
        if (level.wall[r][c]) {
          // A wall touching no room floor (not even diagonally) is left out, so the room has a shape.
          let touches = false;
          for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
            if (inside.has(`${r + dr},${c + dc}`)) touches = true;
          }
          el.classList.add(touches ? 'wall' : 'void');
        } else if (inside.has(`${r},${c}`)) {
          el.classList.add('floor');
          if (level.target[r][c]) el.classList.add('target');
        } else {
          el.classList.add('void');
        }
        els.board.appendChild(el);
      }
    }
    // Crates and the worker are placed before they are shown, so they don't slide in from the corner.
    crateEls = state.boxes.map(([r, c]) => {
      const el = document.createElement('div');
      el.className = 'crate';
      place(el, r, c);
      els.board.appendChild(el);
      return el;
    });
    spriteEl = document.createElement('div');
    spriteEl.className = 'sprite';
    spriteEl.dataset.facing = 'right';
    spriteEl.innerHTML = SPRITE_SVG;
    place(spriteEl, state.player[0], state.player[1]);
    els.board.appendChild(spriteEl);
  }

  /** Solved: record it once (`rec` is null when showing an earlier result again) and show the card. */
  function showWin(rec) {
    const lvl = levels[index];
    const daily = mode === 'daily';
    const { moves, pushes } = state;
    const won = Sokoban.isWon(level, state.boxes);
    const prior = daily ? dailyDone() : null;
    const shownMoves = won ? moves : prior && prior.value;
    const lines = [];
    if (shownMoves != null) lines.push(won ? `${moves} moves · ${pushes} pushes` : `${shownMoves} moves`);
    lines.push(`Par ${lvl.par}` + (hinted ? ' · hint used' : ''));
    const actions = [];
    let share = null;
    if (daily) {
      actions.push({ label: 'Play levels', primary: true, onClick: () => setMode('levels') });
      actions.push({ label: 'View board', onClick: () => hideResult() });
      const streak = Gamebox.currentDailyStreak(Gamebox.loadStats());
      if (shownMoves != null) share = `Sokoban #${Gamebox.dayNumber(dailyDate)} 📦 ${shownMoves} moves` + (streak > 1 ? ` 🔥${streak}` : '');
    } else {
      const last = index === levels.length - 1;
      actions.push({ label: last ? 'Play again' : 'Next level', primary: true, onClick: () => loadIndex(last ? index : index + 1, true) });
      actions.push({ label: 'Replay', onClick: () => restart() });
    }
    hideResult = Gamebox.showResult(els.result, {
      badge: won && moves <= lvl.par ? '★' : null,
      title: won && moves <= lvl.par ? 'Perfect!' : 'Solved!',
      lines,
      newBest: !!(rec && rec.levelBest),
      newBestText: 'New best for this level!',
      share,
      actions,
      delay: rec ? 450 : 0, // let the last crate settle before the card covers the board
    });
  }

  function finish() {
    finished = true;
    const lvl = levels[index];
    const id = levelId(lvl);
    let levelBest = false;
    if (!hinted) {
      const bests = loadBests();
      levelBest = bests[id] != null && state.moves < bests[id];
      if (bests[id] == null || state.moves < bests[id]) { bests[id] = state.moves; store.set('bests', bests); }
    }
    const solved = store.get('solved', []);
    if (!solved.includes(id)) { solved.push(id); store.set('solved', solved); }
    const daily = mode === 'daily';
    Gamebox.record({
      mode: daily ? 'daily' : Sokoban.group(lvl),
      won: true,
      value: state.moves,
      daily: daily ? dailyDate : null,
      noBest: hinted,
      text: daily ? `Sokoban #${Gamebox.dayNumber(dailyDate)} 📦 ${state.moves} moves` : null,
    });
    save();
    render();
    Gamebox.sound('win');
    showWin({ levelBest });
    populateLevels();
  }

  function setStatus(text) {
    els.status.textContent = text;
  }

  function clearHint() {
    for (const el of els.board.querySelectorAll('.hint')) el.classList.remove('hint', 'hint-push');
  }

  /** Show the current state. `anim` describes the last move, for the walk or push animation. */
  function render(anim = null) {
    const { player, boxes } = state;
    clearHint();
    place(spriteEl, player[0], player[1]);
    boxes.forEach(([r, c], i) => {
      place(crateEls[i], r, c);
      crateEls[i].classList.toggle('on', level.target[r][c]);
    });
    if (anim) {
      if (anim.dir === 'left' || anim.dir === 'right') spriteEl.dataset.facing = anim.dir;
      restartAnimation(spriteEl, anim.pushed ? 'pushing' : 'walking');
    }
    const won = Sokoban.isWon(level, boxes);
    els.board.classList.toggle('won', won);
    if (!finished) hideResult();
    const lvl = levels[index];
    const done = boxes.filter(([r, c]) => level.target[r][c]).length;
    els.name.hidden = mode !== 'daily';
    els.name.textContent = `Daily #${Gamebox.dayNumber(dailyDate || Gamebox.today())}`;
    els.moves.textContent = state.moves;
    els.pushes.textContent = state.pushes;
    els.crates.textContent = `${done}/${boxes.length}`;
    els.par.textContent = lvl.par;
    const best = loadBests()[levelId(lvl)];
    els.bestStat.hidden = best == null;
    els.best.textContent = best == null ? '' : best;
    const locked = finished;
    els.undo.disabled = locked || history.length === 0;
    els.restart.disabled = locked && mode === 'daily';
    els.hint.disabled = locked;
    els.prev.disabled = index === 0;
    els.next.disabled = index === levels.length - 1;
    els.level.value = String(index);
  }

  function move(dir) {
    if (finished) return false;
    const next = Sokoban.step(level, state, dir);
    if (!next) return false;
    const pushed = next.boxes !== state.boxes;
    history.push(state);
    state = { player: next.player, boxes: next.boxes, moves: state.moves + 1, pushes: state.pushes + (pushed ? 1 : 0) };
    setStatus('');
    render({ dir, pushed });
    if (Sokoban.isWon(level, state.boxes)) { finish(); return true; }
    const [r, c] = state.player.map((v, k) => v + Sokoban.DIRS[dir][k]);
    Gamebox.sound(!pushed ? 'step' : level.target[r][c] ? 'place' : 'push');
    save();
    return true;
  }

  function undo() {
    stopWalk();
    if (finished || !history.length) return;
    state = history.pop();
    setStatus('');
    render();
    Gamebox.sound('tap');
    save();
  }

  /** Back to the start; the old position goes on the undo stack, so nothing is lost. */
  function restart() {
    stopWalk();
    if (finished) {
      if (mode === 'daily') return;
      loadIndex(index, true); // replay a solved level from scratch
      return;
    }
    if (state.moves === 0) return;
    history.push(state);
    state = startState();
    setStatus('Restarted — Undo brings your moves back.');
    render();
    save();
  }

  /** H: show the next step of a solution from here, or say why there is none. */
  function hint() {
    stopWalk();
    if (finished) return;
    const stuck = Sokoban.cornerDeadlock(level, state.boxes);
    if (stuck >= 0) {
      setStatus('A crate is stuck in a corner — undo a few moves.');
      crateEls[stuck].classList.add('hint');
      Gamebox.sound('error');
      return;
    }
    const path = Sokoban.solveMoves(level, state, HINT_STATES) || Sokoban.solve(level, HINT_STATES, state);
    if (!path) {
      setStatus('No solution from here — undo a few moves.');
      Gamebox.sound('error');
      return;
    }
    hinted = true;
    save();
    // Mark the walk up to the next push, and the crate it pushes.
    let s = state;
    let pushDir = null;
    for (const dir of path) {
      const n = Sokoban.step(level, s, dir);
      if (n.boxes !== s.boxes) {
        pushDir = dir;
        const bi = n.boxes.findIndex((b, k) => b !== s.boxes[k]);
        crateEls[bi].classList.add('hint', 'hint-push');
        break;
      }
      s = n;
      const cell = els.board.children[s.player[0] * level.w + s.player[1]];
      cell.classList.add('hint');
    }
    setStatus(pushDir ? `Next: push the crate ${pushDir}.` : 'Next: walk to the marked cell.');
  }

  function stopWalk() {
    walkQueue = [];
    if (walkTimer) clearTimeout(walkTimer);
    walkTimer = null;
  }

  function walk() {
    walkTimer = null;
    const dir = walkQueue.shift();
    if (!dir || !move(dir)) return stopWalk();
    if (walkQueue.length) walkTimer = setTimeout(walk, WALK_STEP);
  }

  /** Tap a cell: walk there if it can be reached, or push a crate next to the worker. */
  function tapCell(r, c) {
    stopWalk();
    const [pr, pc] = state.player;
    const box = Sokoban.boxAt(state.boxes, r, c);
    if (box >= 0) {
      // A crate next to the worker: push it away from the worker.
      const dir = Object.keys(Sokoban.DIRS).find((d) => {
        const [dr, dc] = Sokoban.DIRS[d];
        return pr + dr === r && pc + dc === c;
      });
      if (dir) move(dir);
      return;
    }
    const spot = Sokoban.reachable(level, state.player, state.boxes)
      .find(({ cell }) => cell[0] === r && cell[1] === c);
    if (!spot || !spot.path.length) return;
    walkQueue = spot.path.slice();
    walk();
  }

  /** Level select grouped by difficulty, each group with its progress. */
  function populateLevels() {
    els.level.innerHTML = '';
    for (const [g, label] of Object.entries(GROUPS)) {
      const inGroup = levels.map((lvl, i) => [lvl, i]).filter(([lvl]) => Sokoban.group(lvl) === g);
      const solvedCount = inGroup.filter(([lvl]) => isSolved(lvl)).length;
      const og = document.createElement('optgroup');
      og.label = `${label} · ${solvedCount}/${inGroup.length} solved`;
      for (const [lvl, i] of inGroup) {
        const o = document.createElement('option');
        o.value = String(i);
        o.textContent = (isSolved(lvl) ? '✓ ' : '   ') + lvl.name;
        og.appendChild(o);
      }
      els.level.appendChild(og);
    }
    els.level.value = String(index);
  }

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === 'z' && !e.altKey) { e.preventDefault(); undo(); }
      return;
    }
    if (e.altKey) return;
    if (KEY_TO_DIR[e.key]) {
      e.preventDefault();
      stopWalk();
      move(KEY_TO_DIR[e.key]);
    } else if (k === 'u' || k === 'z' || e.key === 'Backspace') {
      e.preventDefault();
      undo();
    } else if (k === 'r') {
      restart();
    } else if (k === 'h') {
      hint();
    } else if (k === 'n' && finished && mode === 'levels' && index < levels.length - 1) {
      loadIndex(index + 1, true);
    } else if (e.key === 'Escape') {
      stopWalk();
      clearHint();
    }
  });

  // Touch and mouse: a swipe moves one step, a tap walks to the tapped cell.
  let pointerStart = null;
  els.board.addEventListener('pointerdown', (e) => {
    pointerStart = { x: e.clientX, y: e.clientY };
  });
  els.board.addEventListener('pointerup', (e) => {
    if (!pointerStart) return;
    const dx = e.clientX - pointerStart.x;
    const dy = e.clientY - pointerStart.y;
    pointerStart = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > 24) {
      stopWalk();
      move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
      return;
    }
    // Find the cell under the pointer from the board's geometry (crates and the worker cover cells).
    const rect = els.board.getBoundingClientRect();
    const c = Math.floor(((e.clientX - rect.left) / rect.width) * level.w);
    const r = Math.floor(((e.clientY - rect.top) / rect.height) * level.h);
    tapCell(r, c);
  });
  els.board.addEventListener('pointercancel', () => { pointerStart = null; });

  els.prev.addEventListener('click', () => goTo(index - 1));
  els.next.addEventListener('click', () => goTo(index + 1));
  els.undo.addEventListener('click', undo);
  els.restart.addEventListener('click', restart);
  els.hint.addEventListener('click', hint);
  els.level.addEventListener('change', () => goTo(Number(els.level.value)));
  for (const t of els.tabs) {
    t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); });
  }

  // Midnight: a page left open on a finished (or untouched) daily moves on to the new day's level.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || mode !== 'daily' || dailyDate === Gamebox.today()) return;
    if (!inProgress()) loadDaily();
  });

  const urlMode = Gamebox.param('mode');
  setMode(urlMode === 'daily' || urlMode === 'levels' ? urlMode : store.get('mode', 'levels'));
})();
